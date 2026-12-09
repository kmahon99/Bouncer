create extension if not exists pgcrypto with schema extensions;

create table public.workstation_device_credentials (
  installation_id uuid primary key
    references public.device_installations(id) on delete restrict,
  credential_hash text not null unique check (credential_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= issued_at)
);

create table public.workstation_credential_events (
  id bigint generated always as identity primary key,
  installation_id uuid not null references public.device_installations(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('issued', 'rotated', 'revoked')),
  occurred_at timestamptz not null default now()
);

alter table public.workstation_device_credentials enable row level security;
alter table public.workstation_credential_events enable row level security;
revoke all on public.workstation_device_credentials, public.workstation_credential_events
  from public, anon, authenticated;
grant all on public.workstation_device_credentials, public.workstation_credential_events to service_role;
revoke all on sequence public.workstation_credential_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.workstation_credential_events_id_seq to service_role;

create or replace function public.issue_employee_workstation_credential(
  p_request_id uuid,
  p_rotate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  installation public.device_installations%rowtype;
  existing_credential public.workstation_device_credentials%rowtype;
  credential_value text;
  credential_digest text;
  event_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select di.* into installation
  from public.device_installations di
  join public.employees e on e.id = di.employee_id and e.customer_id = di.customer_id
  join public.customer_memberships cm
    on cm.customer_id = di.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where di.registration_request_id = p_request_id
    and di.device_kind = 'workstation'
    and di.platform = 'windows'
    and di.active
    and e.auth_user_id = auth.uid()
    and e.active
  for update of di;

  if not found then
    return pg_catalog.jsonb_build_object('state', 'not_eligible', 'credential', null);
  end if;

  if not exists (
    select 1 from public.workstation_site_enrollments wse
    where wse.installation_id = installation.id
      and wse.customer_id = installation.customer_id
      and wse.employee_id = installation.employee_id
      and wse.status = 'approved'
  ) then
    return pg_catalog.jsonb_build_object('state', 'not_eligible', 'credential', null);
  end if;

  select * into existing_credential
  from public.workstation_device_credentials c
  where c.installation_id = installation.id
  for update;

  if found and existing_credential.revoked_at is null and not coalesce(p_rotate, false) then
    return pg_catalog.jsonb_build_object('state', 'already_issued', 'credential', null);
  end if;

  credential_value := 'bwc1_' || pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  credential_digest := pg_catalog.encode(extensions.digest(credential_value, 'sha256'), 'hex');
  event_name := case when found then 'rotated' else 'issued' end;

  insert into public.workstation_device_credentials (
    installation_id, credential_hash, issued_at, last_used_at, revoked_at
  ) values (
    installation.id, credential_digest, pg_catalog.now(), null, null
  )
  on conflict (installation_id) do update
    set credential_hash = excluded.credential_hash,
        issued_at = excluded.issued_at,
        last_used_at = null,
        revoked_at = null;

  insert into public.workstation_credential_events (installation_id, actor_user_id, event_type)
  values (installation.id, auth.uid(), event_name);

  return pg_catalog.jsonb_build_object('state', event_name, 'credential', credential_value);
end;
$$;

create or replace function public.revoke_employee_workstation_credential(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_installation_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select di.id into target_installation_id
  from public.device_installations di
  join public.employees e on e.id = di.employee_id and e.customer_id = di.customer_id
  join public.customer_memberships cm
    on cm.customer_id = di.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where di.registration_request_id = p_request_id
    and di.device_kind = 'workstation'
    and di.platform = 'windows'
    and e.auth_user_id = auth.uid()
  for update of di;

  if not found then
    return false;
  end if;

  update public.workstation_device_credentials
  set revoked_at = coalesce(revoked_at, pg_catalog.now())
  where workstation_device_credentials.installation_id = target_installation_id
    and revoked_at is null;

  if not found then
    return false;
  end if;

  insert into public.workstation_credential_events (installation_id, actor_user_id, event_type)
  values (target_installation_id, auth.uid(), 'revoked');
  return true;
end;
$$;

create or replace function public.check_workstation_credential(p_credential_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  installation public.device_installations%rowtype;
  checked_at timestamptz := pg_catalog.now();
begin
  if p_credential_hash is null or p_credential_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  select di.* into installation
  from public.workstation_device_credentials c
  join public.device_installations di on di.id = c.installation_id
  join public.employees e on e.id = di.employee_id and e.customer_id = di.customer_id
  where c.credential_hash = p_credential_hash
    and c.revoked_at is null
    and di.active
    and di.device_kind = 'workstation'
    and di.platform = 'windows'
    and di.enrollment_status = 'approved'
    and e.active
    and exists (
      select 1 from public.workstation_site_enrollments wse
      where wse.installation_id = di.id
        and wse.customer_id = di.customer_id
        and wse.employee_id = di.employee_id
        and wse.status = 'approved'
    );

  if not found then
    return null;
  end if;

  update public.workstation_device_credentials
  set last_used_at = checked_at
  where credential_hash = p_credential_hash;
  update public.device_installations set last_seen_at = checked_at where id = installation.id;

  return pg_catalog.jsonb_build_object(
    'installation_id', installation.id,
    'state', 'active',
    'checked_in_at', checked_at
  );
end;
$$;

revoke all on function public.issue_employee_workstation_credential(uuid, boolean) from public, anon, authenticated;
grant execute on function public.issue_employee_workstation_credential(uuid, boolean) to authenticated;
revoke all on function public.revoke_employee_workstation_credential(uuid) from public, anon, authenticated;
grant execute on function public.revoke_employee_workstation_credential(uuid) to authenticated;
revoke all on function public.check_workstation_credential(text) from public, anon, authenticated;
grant execute on function public.check_workstation_credential(text) to service_role;

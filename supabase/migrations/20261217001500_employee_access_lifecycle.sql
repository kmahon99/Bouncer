alter table public.customer_memberships
  drop constraint customer_memberships_role_check,
  add constraint customer_memberships_role_check check (role in ('owner', 'admin', 'employee'));

alter table public.employees
  add column android_recovery_required boolean not null default false,
  add column android_session_after timestamptz;

create table public.employee_access_events (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  employee_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('departure', 'phone_reset', 'recovery_confirmed')),
  reason text not null,
  occurred_at timestamptz not null default clock_timestamp(),
  affected_installations uuid[] not null,
  foreign key (employee_id, customer_id) references public.employees(id, customer_id)
);
alter table public.employee_access_events enable row level security;
revoke all on public.employee_access_events from anon, authenticated;

create function public.manage_employee_access(p_employee_id uuid, p_action text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.employees%rowtype;
  affected uuid[] := '{}';
  changed_at timestamptz := pg_catalog.clock_timestamp();
  reason_input text := pg_catalog.btrim(p_reason);
begin
  select e.* into target from public.employees e
  join public.customer_memberships cm on cm.customer_id = e.customer_id
    and cm.user_id = auth.uid() and cm.role = 'owner'
  where e.id = p_employee_id
  for update of e;
  if not found then
    raise exception 'Organization owner access is required.' using errcode = '42501';
  end if;
  if reason_input is null or pg_catalog.length(reason_input) not between 1 and 500
    or p_action is null or p_action not in ('departure', 'phone_reset', 'recovery_confirmed') then
    raise exception 'Choose an access action and enter a reason of 1 to 500 characters.' using errcode = '22023';
  end if;
  if not target.active or (p_action <> 'departure' and target.auth_user_id is null)
    or (p_action = 'recovery_confirmed' and not target.android_recovery_required) then
    raise exception 'This employee is not eligible for that access action.' using errcode = '23514';
  end if;
  if p_action = 'departure' then
    if exists (select 1 from public.customer_memberships
       where customer_id = target.customer_id and user_id = target.auth_user_id and role <> 'employee') then
      raise exception 'Remove privileged organization access before recording departure.' using errcode = '23514';
    end if;
    update public.employees set active = false where id = target.id;
    update public.employee_invitations
      set superseded_at = changed_at, revoked_at = changed_at, revoked_by = auth.uid()
      where employee_id = target.id and accepted_at is null and superseded_at is null and expires_at > changed_at;
    delete from public.customer_memberships
      where customer_id = target.customer_id and user_id = target.auth_user_id and role = 'employee';
  elsif p_action = 'phone_reset' then
    update public.employees set android_recovery_required = true where id = target.id;
  else
    update public.employees set android_recovery_required = false, android_session_after = changed_at
      where id = target.id;
  end if;

  if p_action in ('departure', 'phone_reset') then
    with disabled as (
      update public.device_installations
        set active = false, expo_push_token = null
        where employee_id = target.id and customer_id = target.customer_id and active
          and (p_action = 'departure' or (device_kind = 'employee_phone' and platform = 'android'))
        returning id
    )
    select coalesce(pg_catalog.array_agg(id), '{}'::uuid[]) into affected from disabled;
  end if;
  if p_action = 'departure' then
    update public.workstation_device_credentials c set revoked_at = changed_at
      where c.revoked_at is null and exists (
        select 1 from public.device_installations di
        where di.id = c.installation_id and di.employee_id = target.id and di.customer_id = target.customer_id
      );
  end if;

  insert into public.employee_access_events (customer_id, employee_id, actor_id, action, reason, affected_installations)
    values (target.customer_id, target.id, auth.uid(), p_action, reason_input, affected);
  return pg_catalog.cardinality(affected);
end;
$$;
revoke all on function public.manage_employee_access(uuid, text, text) from public, anon;
grant execute on function public.manage_employee_access(uuid, text, text) to authenticated;

create function public.get_owned_employee_access_roster()
returns table (employee_id uuid, organization_name text, full_name text, work_email text,
  linked boolean, recovery_required boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, c.name, e.full_name, e.work_email, e.auth_user_id is not null, e.android_recovery_required
  from public.customer_memberships cm
  join public.customers c on c.id = cm.customer_id
  join public.employees e on e.customer_id = cm.customer_id
  where cm.user_id = auth.uid() and cm.role = 'owner' and e.active
  order by c.name, e.full_name, e.id;
$$;
revoke all on function public.get_owned_employee_access_roster() from public, anon;
grant execute on function public.get_owned_employee_access_roster() to authenticated;

create or replace function public.register_employee_device(
  p_expo_push_token text,
  p_device_name text default null,
  p_platform text default 'android'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_employee record;
  installation_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_platform <> 'android' then
    raise exception 'Only Android employee phones can be registered in this MVP slice.' using errcode = '22023';
  end if;

  if p_expo_push_token is null
    or length(p_expo_push_token) > 255
    or p_expo_push_token !~ '^ExponentPushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'A valid Expo push token is required.' using errcode = '22023';
  end if;

  if p_device_name is not null and length(p_device_name) > 120 then
    raise exception 'Device name must be 120 characters or fewer.' using errcode = '22023';
  end if;

  select e.id, e.customer_id, e.android_recovery_required, e.android_session_after into linked_employee
  from public.employees e
  join public.employee_workplaces ew on ew.employee_id = e.id and ew.customer_id = e.customer_id
  join public.customer_memberships cm on cm.customer_id = e.customer_id and cm.user_id = auth.uid()
  where e.auth_user_id = auth.uid()
    and e.active
    and cm.role = 'employee'
  order by ew.created_at
  limit 1
  for update of e;

  if not found then
    raise exception 'No active employee account is linked to this user.' using errcode = '42501';
  end if;

  if linked_employee.android_recovery_required or (
    linked_employee.android_session_after is not null and not exists (
      select 1 from auth.sessions s
      where s.id::text = auth.jwt()->>'session_id' and s.user_id = auth.uid()
        and s.created_at > linked_employee.android_session_after
    )
  ) then
    raise exception 'Android enrollment requires account recovery and a new sign-in.' using errcode = '42501';
  end if;

  insert into public.device_installations (
    customer_id, employee_id, device_kind, platform, device_name,
    expo_push_token, active, enrollment_status, last_seen_at
  ) values (
    linked_employee.customer_id, linked_employee.id, 'employee_phone', p_platform,
    nullif(trim(p_device_name), ''), p_expo_push_token, true, 'approved', pg_catalog.now()
  )
  on conflict (expo_push_token) do update
    set device_name = excluded.device_name,
        active = true,
        enrollment_status = 'approved',
        last_seen_at = pg_catalog.now()
    where public.device_installations.employee_id = excluded.employee_id
      and public.device_installations.customer_id = excluded.customer_id
  returning id into installation_id;

  if installation_id is null then
    raise exception 'Push token is already registered to another employee.' using errcode = '23505';
  end if;

  return installation_id;
end;
$$;

revoke all on function public.register_employee_device(text, text, text) from public, anon, authenticated;
grant execute on function public.register_employee_device(text, text, text) to authenticated;


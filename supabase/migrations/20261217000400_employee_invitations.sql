create table public.employee_invitations (
  token_hash bytea primary key,
  customer_id uuid not null,
  workplace_id uuid not null,
  employee_id uuid not null,
  invited_email text not null,
  issued_by uuid not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  superseded_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid,
  foreign key (customer_id, issued_by) references public.customer_memberships(customer_id, user_id),
  foreign key (employee_id, customer_id) references public.employees(id, customer_id) on delete cascade,
  foreign key (workplace_id, customer_id) references public.workplaces(id, customer_id) on delete cascade,
  check (expires_at > issued_at),
  check ((accepted_at is null) = (accepted_by is null)),
  check (accepted_at is null or superseded_at is null)
);

create unique index employee_invitations_one_outstanding
  on public.employee_invitations (employee_id)
  where accepted_at is null and superseded_at is null;

alter table public.employee_invitations enable row level security;
revoke all on public.employee_invitations from public, anon, authenticated;

create function public.issue_employee_invitation(p_workplace_id uuid, p_employee_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  employee public.employees%rowtype;
  invitation_token uuid := pg_catalog.gen_random_uuid();
begin
  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Workplace administrator access is required.' using errcode = '42501';
  end if;

  select e.* into employee
  from public.employees e
  join public.employee_workplaces ew on ew.employee_id = e.id and ew.customer_id = e.customer_id
  where e.id = p_employee_id and ew.workplace_id = p_workplace_id
    and e.active and e.auth_user_id is null
  for update of e;
  if not found or exists (
    select 1 from public.employee_workplaces ew
    where ew.employee_id = p_employee_id and ew.workplace_id <> p_workplace_id
  ) then
    raise exception 'An active, unlinked employee assigned only to this workplace is required.' using errcode = '42501';
  end if;

  update public.employee_invitations set superseded_at = now()
  where employee_id = p_employee_id and accepted_at is null and superseded_at is null;

  insert into public.employee_invitations
    (token_hash, customer_id, workplace_id, employee_id, invited_email, issued_by, expires_at)
  values (pg_catalog.sha256(pg_catalog.uuid_send(invitation_token)), employee.customer_id,
    p_workplace_id, p_employee_id, employee.work_email, auth.uid(), now() + interval '24 hours');
  return invitation_token;
end;
$$;

create function public.accept_employee_invitation(p_token uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation_hash bytea := pg_catalog.sha256(pg_catalog.uuid_send(p_token));
  invitation public.employee_invitations%rowtype;
  employee public.employees%rowtype;
  accepting_user uuid := auth.uid();
begin
  -- Lock the same employee row first in both issuance and acceptance.
  select e.* into employee
  from public.employee_invitations i
  join public.employees e on e.id = i.employee_id and e.customer_id = i.customer_id
  where i.token_hash = invitation_hash
  for update of e;

  select i.* into invitation from public.employee_invitations i
  where i.token_hash = invitation_hash and i.accepted_at is null
    and i.superseded_at is null and i.expires_at > pg_catalog.clock_timestamp()
  for update;

  if not found or employee.id is null or not employee.active or employee.auth_user_id is not null
    or employee.work_email <> invitation.invited_email
    or not exists (
      select 1 from auth.users u where u.id = accepting_user
        and u.email_confirmed_at is not null and lower(u.email) = invitation.invited_email
    )
    or not exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = employee.id and ew.workplace_id = invitation.workplace_id
    )
    or exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = employee.id and ew.workplace_id <> invitation.workplace_id
    ) then
    raise exception 'Invitation cannot be accepted.' using errcode = '42501';
  end if;

  insert into public.customer_memberships (customer_id, user_id, role)
  values (employee.customer_id, accepting_user, 'employee')
  on conflict (customer_id, user_id) do nothing;

  perform 1 from public.customer_memberships cm
  where cm.customer_id = employee.customer_id and cm.user_id = accepting_user and cm.role = 'employee'
  for update;
  if not found then
    raise exception 'Invitation cannot be accepted.' using errcode = '42501';
  end if;

  update public.employees set auth_user_id = accepting_user where id = employee.id;
  update public.employee_invitations set accepted_at = now(), accepted_by = accepting_user
  where token_hash = invitation_hash;
  return employee.id;
end;
$$;

revoke all on function public.issue_employee_invitation(uuid, uuid) from public, anon;
revoke all on function public.accept_employee_invitation(uuid) from public, anon;
grant execute on function public.issue_employee_invitation(uuid, uuid) to authenticated;
grant execute on function public.accept_employee_invitation(uuid) to authenticated;

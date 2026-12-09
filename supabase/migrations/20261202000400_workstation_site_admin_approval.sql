alter table public.device_installations
  add constraint device_installations_id_customer_employee_key
  unique (id, customer_id, employee_id);

create table public.workstation_site_enrollments (
  installation_id uuid not null,
  customer_id uuid not null,
  employee_id uuid not null,
  workplace_id uuid not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_reason text,
  primary key (installation_id, workplace_id),
  foreign key (installation_id, customer_id, employee_id)
    references public.device_installations(id, customer_id, employee_id) on delete restrict,
  foreign key (workplace_id, customer_id)
    references public.workplaces(id, customer_id) on delete restrict,
  foreign key (customer_id, requested_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  foreign key (customer_id, reviewed_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  check (
    (status = 'pending' and reviewed_by is null and reviewed_at is null and review_reason is null)
    or (status in ('approved', 'rejected') and reviewed_by is not null
      and reviewed_at is not null and length(trim(review_reason)) between 1 and 500)
  )
);

create index workstation_site_enrollments_pending_scope
  on public.workstation_site_enrollments (customer_id, workplace_id, requested_at)
  where status = 'pending';

create table public.workstation_enrollment_events (
  id bigint generated always as identity primary key,
  installation_id uuid not null,
  customer_id uuid not null,
  employee_id uuid not null,
  workplace_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('requested', 'approved', 'rejected', 'revoked')),
  reason text,
  occurred_at timestamptz not null default now(),
  foreign key (installation_id, workplace_id)
    references public.workstation_site_enrollments(installation_id, workplace_id) on delete restrict,
  foreign key (workplace_id, customer_id)
    references public.workplaces(id, customer_id) on delete restrict,
  foreign key (employee_id, customer_id)
    references public.employees(id, customer_id) on delete restrict,
  check (reason is null or length(trim(reason)) between 1 and 500)
);

alter table public.workstation_site_enrollments enable row level security;
alter table public.workstation_enrollment_events enable row level security;
revoke all on public.workstation_site_enrollments, public.workstation_enrollment_events
  from public, anon, authenticated;
grant select on public.workstation_site_enrollments, public.workstation_enrollment_events to authenticated;
grant all on public.workstation_site_enrollments, public.workstation_enrollment_events to service_role;
revoke all on sequence public.workstation_enrollment_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.workstation_enrollment_events_id_seq to service_role;

create policy workstation_site_enrollments_read_site_admins
  on public.workstation_site_enrollments for select to authenticated
  using (public.can_manage_workplace(workplace_id));
create policy workstation_enrollment_events_read_site_admins
  on public.workstation_enrollment_events for select to authenticated
  using (public.can_manage_workplace(workplace_id));

create or replace function public.register_employee_workstation(
  p_device_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  eligible_employee_count integer;
  linked_employee record;
  installation_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_device_name is not null and length(p_device_name) > 120 then
    raise exception 'Device name must be 120 characters or fewer.' using errcode = '22023';
  end if;

  select count(*)::integer into eligible_employee_count
  from public.employees e
  join public.customer_memberships cm
    on cm.customer_id = e.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where e.auth_user_id = auth.uid()
    and e.active
    and exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = e.id and ew.customer_id = e.customer_id
    );

  if eligible_employee_count = 0 then
    raise exception 'No active employee account is linked to this user.' using errcode = '42501';
  end if;

  if eligible_employee_count <> 1 then
    raise exception 'Employee account must be linked to exactly one active employee record.' using errcode = '22023';
  end if;

  select e.id, e.customer_id into linked_employee
  from public.employees e
  join public.customer_memberships cm
    on cm.customer_id = e.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where e.auth_user_id = auth.uid()
    and e.active
    and exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = e.id and ew.customer_id = e.customer_id
    );

  insert into public.device_installations (
    customer_id, employee_id, device_kind, platform, device_name,
    active, enrollment_status, last_seen_at
  ) values (
    linked_employee.customer_id, linked_employee.id, 'workstation', 'windows',
    nullif(trim(p_device_name), ''), true, 'pending', pg_catalog.now()
  )
  returning id into installation_id;

  insert into public.workstation_site_enrollments (
    installation_id, customer_id, employee_id, workplace_id, requested_by
  )
  select installation_id, linked_employee.customer_id, linked_employee.id, ew.workplace_id, auth.uid()
  from public.employee_workplaces ew
  where ew.employee_id = linked_employee.id and ew.customer_id = linked_employee.customer_id;

  insert into public.workstation_enrollment_events (
    installation_id, customer_id, employee_id, workplace_id, actor_user_id, event_type
  )
  select wse.installation_id, wse.customer_id, wse.employee_id, wse.workplace_id,
    auth.uid(), 'requested'
  from public.workstation_site_enrollments wse
  where wse.installation_id = installation_id;

  return installation_id;
end;
$$;

create or replace function public.review_workstation_enrollment(
  p_installation_id uuid,
  p_workplace_id uuid,
  p_decision text,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  enrollment public.workstation_site_enrollments%rowtype;
  resulting_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.' using errcode = '22023';
  end if;

  if p_reason is null or length(trim(p_reason)) not between 1 and 500 then
    raise exception 'A non-empty review reason of 500 characters or fewer is required.' using errcode = '22023';
  end if;

  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Only an admin assigned to this workplace may review workstation enrollment.'
      using errcode = '42501';
  end if;

  select * into enrollment
  from public.workstation_site_enrollments wse
  where wse.installation_id = p_installation_id
    and wse.workplace_id = p_workplace_id
  for update;

  if not found then
    raise exception 'No workstation enrollment exists for this workplace.' using errcode = 'P0002';
  end if;

  if enrollment.status <> 'pending' then
    if enrollment.status = p_decision then
      return enrollment.status;
    end if;
    raise exception 'A workstation enrollment decision is final.' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.device_installations di
    where di.id = p_installation_id and di.active
      and di.device_kind = 'workstation' and di.platform = 'windows'
  ) then
    raise exception 'The workstation installation is inactive or invalid.' using errcode = '23514';
  end if;

  update public.workstation_site_enrollments
  set status = p_decision,
      reviewed_by = auth.uid(),
      reviewed_at = pg_catalog.now(),
      review_reason = trim(p_reason)
  where installation_id = p_installation_id and workplace_id = p_workplace_id;

  insert into public.workstation_enrollment_events (
    installation_id, customer_id, employee_id, workplace_id,
    actor_user_id, event_type, reason
  ) values (
    enrollment.installation_id, enrollment.customer_id, enrollment.employee_id,
    enrollment.workplace_id, auth.uid(), p_decision, trim(p_reason)
  );

  if exists (
    select 1 from public.workstation_site_enrollments wse
    where wse.installation_id = p_installation_id and wse.status = 'approved'
  ) then
    resulting_status := 'approved';
  elsif exists (
    select 1 from public.workstation_site_enrollments wse
    where wse.installation_id = p_installation_id and wse.status = 'pending'
  ) then
    resulting_status := 'pending';
  else
    resulting_status := 'rejected';
  end if;

  update public.device_installations
  set enrollment_status = resulting_status
  where id = p_installation_id;

  return p_decision;
end;
$$;

revoke all on function public.register_employee_workstation(text) from public, anon, authenticated;
grant execute on function public.register_employee_workstation(text) to authenticated;
revoke all on function public.review_workstation_enrollment(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.review_workstation_enrollment(uuid, uuid, text, text) to authenticated;

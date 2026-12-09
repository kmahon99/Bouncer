alter table public.device_installations
  add column registration_request_id uuid;

alter table public.device_installations
  add constraint device_installations_employee_registration_request_key
  unique (employee_id, registration_request_id);

comment on column public.device_installations.registration_request_id is
  'Non-secret client idempotency identifier for employee workstation enrollment retries; scoped by employee and never authorizes device access.';

drop function public.register_employee_workstation(text);

create function public.register_employee_workstation(
  p_device_name text,
  p_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  eligible_employee_count integer;
  linked_employee record;
  workstation_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_request_id is null then
    raise exception 'A workstation request identifier is required.' using errcode = '22023';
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
    active, enrollment_status, last_seen_at, registration_request_id
  ) values (
    linked_employee.customer_id, linked_employee.id, 'workstation', 'windows',
    nullif(trim(p_device_name), ''), true, 'pending', pg_catalog.now(), p_request_id
  )
  on conflict (employee_id, registration_request_id) do nothing
  returning id into workstation_id;

  if workstation_id is null then
    select di.id into workstation_id
    from public.device_installations di
    where di.employee_id = linked_employee.id
      and di.registration_request_id = p_request_id
      and di.device_kind = 'workstation'
      and di.platform = 'windows'
    for update;

    if workstation_id is null then
      raise exception 'The workstation request could not be recovered.' using errcode = 'P0002';
    end if;
  end if;

  if exists (
    select 1 from public.device_installations di
    where di.id = workstation_id and di.active
  ) then
    with new_site_requests as (
      insert into public.workstation_site_enrollments (
        installation_id, customer_id, employee_id, workplace_id, requested_by
      )
      select workstation_id, linked_employee.customer_id, linked_employee.id, ew.workplace_id, auth.uid()
      from public.employee_workplaces ew
      where ew.employee_id = linked_employee.id
        and ew.customer_id = linked_employee.customer_id
      on conflict (installation_id, workplace_id) do nothing
      returning installation_id, customer_id, employee_id, workplace_id
    )
    insert into public.workstation_enrollment_events (
      installation_id, customer_id, employee_id, workplace_id,
      actor_user_id, event_type
    )
    select nsr.installation_id, nsr.customer_id, nsr.employee_id, nsr.workplace_id,
      auth.uid(), 'requested'
    from new_site_requests nsr;

    update public.device_installations di
    set enrollment_status = case
      when exists (
        select 1 from public.workstation_site_enrollments wse
        where wse.installation_id = di.id and wse.status = 'approved'
      ) then 'approved'
      when exists (
        select 1 from public.workstation_site_enrollments wse
        where wse.installation_id = di.id and wse.status = 'pending'
      ) then 'pending'
      else 'rejected'
    end
    where di.id = workstation_id;
  end if;

  return workstation_id;
end;
$$;

create or replace function public.get_employee_workstation_enrollment(
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  eligible_employee_count integer;
  linked_employee_id uuid;
  enrollment_status jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select count(*)::integer into eligible_employee_count
  from public.employees e
  join public.customer_memberships cm
    on cm.customer_id = e.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where e.auth_user_id = auth.uid() and e.active;

  if eligible_employee_count = 0 then
    raise exception 'No active employee account is linked to this user.' using errcode = '42501';
  end if;

  if eligible_employee_count <> 1 then
    raise exception 'Employee account must be linked to exactly one active employee record.' using errcode = '22023';
  end if;

  select e.id into linked_employee_id
  from public.employees e
  join public.customer_memberships cm
    on cm.customer_id = e.customer_id and cm.user_id = auth.uid() and cm.role = 'employee'
  where e.auth_user_id = auth.uid() and e.active;

  select pg_catalog.jsonb_build_object(
    'installation_id', di.id,
    'active', di.active,
    'enrollment_status', di.enrollment_status,
    'site_reviews', coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'workplace_id', wse.workplace_id,
          'workplace_name', w.name,
          'status', wse.status
        ) order by w.name, wse.workplace_id
      ), '[]'::jsonb
    )
  ) into enrollment_status
  from public.device_installations di
  left join public.workstation_site_enrollments wse on wse.installation_id = di.id
  left join public.workplaces w on w.id = wse.workplace_id and w.customer_id = wse.customer_id
  where di.employee_id = linked_employee_id
    and di.registration_request_id = p_request_id
    and di.device_kind = 'workstation'
    and di.platform = 'windows'
  group by di.id;

  return enrollment_status;
end;
$$;

revoke all on function public.register_employee_workstation(text, uuid) from public, anon, authenticated;
grant execute on function public.register_employee_workstation(text, uuid) to authenticated;
revoke all on function public.get_employee_workstation_enrollment(uuid) from public, anon, authenticated;
grant execute on function public.get_employee_workstation_enrollment(uuid) to authenticated;

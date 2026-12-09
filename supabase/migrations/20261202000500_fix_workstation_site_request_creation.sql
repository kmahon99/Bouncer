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
  created_installation_id uuid;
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
  returning id into created_installation_id;

  insert into public.workstation_site_enrollments (
    installation_id, customer_id, employee_id, workplace_id, requested_by
  )
  select created_installation_id, linked_employee.customer_id, linked_employee.id, ew.workplace_id, auth.uid()
  from public.employee_workplaces ew
  where ew.employee_id = linked_employee.id and ew.customer_id = linked_employee.customer_id;

  insert into public.workstation_enrollment_events (
    installation_id, customer_id, employee_id, workplace_id, actor_user_id, event_type
  )
  select wse.installation_id, wse.customer_id, wse.employee_id, wse.workplace_id,
    auth.uid(), 'requested'
  from public.workstation_site_enrollments wse
  where wse.installation_id = created_installation_id;

  return created_installation_id;
end;
$$;

revoke all on function public.register_employee_workstation(text) from public, anon, authenticated;
grant execute on function public.register_employee_workstation(text) to authenticated;

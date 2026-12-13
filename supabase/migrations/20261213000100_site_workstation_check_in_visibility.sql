-- View current credential check-ins without granting access to the credentials table.
create function public.get_site_workstation_check_ins(p_workplace_id uuid)
returns table (installation_id uuid, last_checked_in_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;

  return query
  select di.id, c.last_used_at
  from public.workstation_site_enrollments wse
  join public.device_installations di on di.id = wse.installation_id
    and di.customer_id = wse.customer_id and di.employee_id = wse.employee_id
  join public.employees e on e.id = di.employee_id and e.customer_id = di.customer_id
  left join public.workstation_device_credentials c
    on c.installation_id = di.id and c.revoked_at is null
  where wse.workplace_id = p_workplace_id and wse.status = 'approved'
    and di.device_kind = 'workstation' and di.platform = 'windows'
    and di.active and e.active;
end;
$$;

revoke all on function public.get_site_workstation_check_ins(uuid) from public, anon, authenticated;
grant execute on function public.get_site_workstation_check_ins(uuid) to authenticated;

create or replace function public.get_my_active_incidents()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'incidentId', i.id,
      'workplaceId', i.workplace_id,
      'title', i.policy_snapshot ->> 'incidentTypeName',
      'protocol', i.policy_snapshot ->> 'instructions',
      'policyVersion', i.policy_snapshot -> 'version',
      'assemblyPoints', i.policy_snapshot -> 'assemblyPoints',
      'declaredAt', i.declared_at,
      'acknowledgedAt', r.acknowledged_at,
      'employeeReportedSafeAt', case when r.safety_status = 'employee_reported_safe' then r.safety_checked_at end
    ) order by i.declared_at
  ), '[]'::jsonb)
  into result
  from public.incidents i
  join public.incident_roster r
    on r.incident_id = i.id and r.customer_id = i.customer_id
    and r.workplace_id = i.workplace_id
  join public.employees e
    on e.id = r.employee_id and e.customer_id = r.customer_id
  where i.status = 'active'
    and r.response_status <> 'denied_access'
    and e.active
    and e.auth_user_id = auth.uid();

  return result;
end;
$$;

revoke all on function public.get_my_active_incidents() from public, anon;
grant execute on function public.get_my_active_incidents() to authenticated;

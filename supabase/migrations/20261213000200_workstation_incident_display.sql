-- Authenticated read-only incident instructions. No workstation commands are issued.
create function public.check_workstation_incidents(p_credential_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  installation public.device_installations%rowtype;
  check_in jsonb;
  active_incidents jsonb;
begin
  -- Use the same installation-first lock order as credential rotation and revocation.
  select di.* into installation
  from public.device_installations di
  join public.workstation_device_credentials c on c.installation_id = di.id
  where c.credential_hash = p_credential_hash and c.revoked_at is null
  for update of di;
  if not found then return null; end if;

  check_in := public.check_workstation_credential(p_credential_hash);
  if check_in is null then return null; end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'incident_id', i.id, 'workplace_id', i.workplace_id,
      'workplace_name', w.name, 'title', i.policy_snapshot ->> 'incidentTypeName',
      'instructions', i.policy_snapshot ->> 'instructions'
    ) order by i.declared_at desc, i.id), '[]'::jsonb)
  into active_incidents
  from public.workstation_site_enrollments wse
  join public.workplaces w on w.id = wse.workplace_id and w.customer_id = wse.customer_id
  join public.incidents i on i.workplace_id = w.id and i.customer_id = w.customer_id
  where wse.installation_id = installation.id and wse.customer_id = installation.customer_id
    and wse.employee_id = installation.employee_id and wse.status = 'approved'
    and i.status = 'active';

  return check_in || pg_catalog.jsonb_build_object('active_incidents', active_incidents);
end;
$$;

revoke all on function public.check_workstation_incidents(text) from public, anon, authenticated;
grant execute on function public.check_workstation_incidents(text) to service_role;

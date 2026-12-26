-- Validate the submitted fix against the immutable incident policy.
-- Store the accepted result and evidence metadata without the submitted coordinates.
create function public.report_my_incident_safe(
  p_incident_id uuid,
  p_device_installation_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision,
  p_captured_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  incident_row public.incidents%rowtype;
  roster_row public.incident_roster%rowtype;
  checked_at timestamptz;
  assembly_points jsonb;
  matched_area_index integer;
begin
  -- Lock the incident before its roster row, in the same order as manager actions.
  select i.* into incident_row
  from public.incidents i
  where i.id = p_incident_id
    and exists (
      select 1
      from public.incident_roster r
      join public.employees e on e.id = r.employee_id and e.customer_id = r.customer_id
      where r.incident_id = i.id and e.auth_user_id = actor_id and e.active
    )
  for update;
  if not found then
    raise exception 'This incident is not assigned to the employee.' using errcode = '42501';
  end if;

  select r.* into roster_row
  from public.incident_roster r
  join public.employees e on e.id = r.employee_id and e.customer_id = r.customer_id
  where r.incident_id = incident_row.id and e.auth_user_id = actor_id and e.active
  for update of r;
  if not found then
    raise exception 'This incident is not assigned to the employee.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.device_installations d
    where d.id = p_device_installation_id
      and d.customer_id = roster_row.customer_id and d.employee_id = roster_row.employee_id
      and d.device_kind = 'employee_phone' and d.platform = 'android' and d.active
  ) then
    raise exception 'This phone is not registered to the incident employee.' using errcode = '42501';
  end if;

  if incident_row.status <> 'active' then
    return pg_catalog.jsonb_build_object('status', 'incident_not_active');
  end if;
  if roster_row.acknowledged_at is null then
    return pg_catalog.jsonb_build_object('status', 'acknowledgement_required');
  end if;
  if roster_row.safety_status = 'employee_reported_safe' then
    return pg_catalog.jsonb_build_object('status', 'already_reported', 'reportedAt', roster_row.safety_checked_at);
  end if;
  if roster_row.safety_status <> 'unconfirmed' then
    return pg_catalog.jsonb_build_object('status', 'manager_outcome_recorded');
  end if;

  checked_at := pg_catalog.clock_timestamp();
  if p_captured_at is null or p_captured_at > checked_at
    or p_captured_at < checked_at - interval '15 seconds' then
    return pg_catalog.jsonb_build_object('status', 'location_stale');
  end if;
  if (p_latitude between -90 and 90 and p_longitude between -180 and 180
    and p_accuracy_meters >= 0 and p_accuracy_meters < 'Infinity'::double precision) is not true then
    return pg_catalog.jsonb_build_object('status', 'location_uncertain');
  end if;

  assembly_points := incident_row.policy_snapshot -> 'assemblyPoints';
  if pg_catalog.jsonb_typeof(assembly_points) is distinct from 'array' then
    return pg_catalog.jsonb_build_object('status', 'assembly_area_unconfigured');
  end if;
  if pg_catalog.jsonb_array_length(assembly_points) = 0 then
    return pg_catalog.jsonb_build_object('status', 'assembly_area_unconfigured');
  end if;

  -- Haversine distance using the same earth radius as the local prototype.
  -- Record a zero-based reference into the immutable assembly-point snapshot.
  select (area.position - 1)::integer into matched_area_index
  from pg_catalog.jsonb_array_elements(assembly_points) with ordinality as area(point, position)
  cross join lateral (
    select pg_catalog.radians((area.point ->> 'latitude')::double precision) as latitude,
           pg_catalog.radians((area.point ->> 'longitude')::double precision) as longitude
  ) center
  cross join lateral (
    select pg_catalog.power(pg_catalog.sin((pg_catalog.radians(p_latitude) - center.latitude) / 2), 2)
      + pg_catalog.cos(pg_catalog.radians(p_latitude)) * pg_catalog.cos(center.latitude)
        * pg_catalog.power(pg_catalog.sin((pg_catalog.radians(p_longitude) - center.longitude) / 2), 2) as haversine
  ) distance
  where distance.haversine is not null
    and 12742000 * pg_catalog.asin(pg_catalog.sqrt(least(1, greatest(0, distance.haversine))))
    + p_accuracy_meters <= (area.point ->> 'radiusMeters')::double precision
  order by area.position
  limit 1;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'outside_or_uncertain');
  end if;

  update public.incident_roster
  set safety_status = 'employee_reported_safe', safety_checked_by = actor_id, safety_checked_at = checked_at
  where id = roster_row.id;

  insert into public.incident_events (
    customer_id, workplace_id, incident_id, employee_id, device_installation_id,
    actor_user_id, event_type, occurred_at, details
  ) values (
    roster_row.customer_id, roster_row.workplace_id, roster_row.incident_id, roster_row.employee_id,
    p_device_installation_id, actor_id, 'employee_reported_safe', checked_at,
    pg_catalog.jsonb_build_object(
      'captured_at', p_captured_at, 'accuracy_meters', p_accuracy_meters,
      'assembly_area_index', matched_area_index, 'validation_rule', 'assembly_circle_v1', 'result', 'inside'
    )
  );
  return pg_catalog.jsonb_build_object('status', 'accepted', 'reportedAt', checked_at);
end;
$$;

revoke all on function public.report_my_incident_safe(uuid, uuid, double precision, double precision, double precision, timestamptz)
  from public, anon, authenticated;
grant execute on function public.report_my_incident_safe(uuid, uuid, double precision, double precision, double precision, timestamptz)
  to authenticated;

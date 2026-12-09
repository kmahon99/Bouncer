-- BOU-033 foundation: give authenticated employees a private incident-only
-- retrieval and acknowledgement path. Presence remains unknown until checked.

create or replace function public.snapshot_incident_employee_roster()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.incident_roster (
    customer_id, workplace_id, incident_id, employee_id,
    response_status, presence_status, safety_status
  )
  select new.customer_id, new.workplace_id, new.id, e.id,
    'unacknowledged', 'manual_check', 'unconfirmed'
  from public.employee_workplaces ew
  join public.employees e
    on e.id = ew.employee_id and e.customer_id = ew.customer_id and e.active
  where ew.customer_id = new.customer_id
    and ew.workplace_id = new.workplace_id
  on conflict (incident_id, employee_id) do nothing;
  return new;
end;
$$;

revoke all on function public.snapshot_incident_employee_roster() from public, anon, authenticated;

create trigger snapshot_incident_employee_roster
after insert on public.incidents
for each row execute function public.snapshot_incident_employee_roster();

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
      'assemblyPoints', i.policy_snapshot -> 'assemblyPoints',
      'declaredAt', i.declared_at,
      'acknowledgedAt', r.acknowledged_at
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

create or replace function public.acknowledge_my_incident(
  p_incident_id uuid,
  p_device_installation_id uuid
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  roster_entry public.incident_roster%rowtype;
  acknowledged_time timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select r.* into roster_entry
  from public.incident_roster r
  join public.incidents i
    on i.id = r.incident_id and i.customer_id = r.customer_id
    and i.workplace_id = r.workplace_id and i.status = 'active'
  join public.employees e
    on e.id = r.employee_id and e.customer_id = r.customer_id
  where r.incident_id = p_incident_id
    and e.auth_user_id = auth.uid()
    and e.active
  for update of r;

  if not found then
    raise exception 'This active incident is not assigned to the employee.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.device_installations d
    where d.id = p_device_installation_id
      and d.employee_id = roster_entry.employee_id
      and d.customer_id = roster_entry.customer_id
      and d.device_kind = 'employee_phone'
      and d.active
  ) then
    raise exception 'This phone is not registered to the incident employee.' using errcode = '42501';
  end if;

  acknowledged_time := coalesce(roster_entry.acknowledged_at, pg_catalog.now());
  if roster_entry.acknowledged_at is null then
    update public.incident_roster
    set response_status = 'acknowledged', acknowledged_at = acknowledged_time
    where id = roster_entry.id;

    insert into public.incident_events (
      customer_id, workplace_id, incident_id, employee_id, device_installation_id, actor_user_id,
      event_type, details
    ) values (
      roster_entry.customer_id, roster_entry.workplace_id,
      roster_entry.incident_id, roster_entry.employee_id, p_device_installation_id, auth.uid(),
      'employee_acknowledged',
      pg_catalog.jsonb_build_object(
        'old_state', roster_entry.response_status,
        'new_state', 'acknowledged'
      )
    );
  end if;

  return acknowledged_time;
end;
$$;

revoke all on function public.acknowledge_my_incident(uuid, uuid) from public, anon;
grant execute on function public.acknowledge_my_incident(uuid, uuid) to authenticated;

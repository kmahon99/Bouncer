-- BOU-043 foundation: explicit, audited manager accountability and terminal
-- incident transitions. This does not dispatch phone or workstation commands.
alter table public.incidents
  drop constraint if exists incidents_status_check,
  drop constraint if exists incidents_check,
  add constraint incidents_status_check check (status in ('active', 'resolved', 'aborted')),
  add column aborted_by uuid references auth.users(id) on delete set null,
  add column aborted_at timestamptz,
  add column end_reason text,
  add column hazard_cleared_by uuid references auth.users(id) on delete set null,
  add column hazard_cleared_at timestamptz,
  add constraint incidents_terminal_timestamps_check check (
    (status = 'active' and resolved_at is null and aborted_at is null)
    or (status = 'resolved' and resolved_at is not null and aborted_at is null)
    or (status = 'aborted' and resolved_at is null and aborted_at is not null)
  );

alter table public.incident_roster
  drop constraint if exists incident_roster_safety_status_check,
  add constraint incident_roster_safety_status_check check (safety_status in (
    'unconfirmed', 'employee_reported_safe', 'manager_marked_safe', 'manager_exception'
  ));

create or replace function public.record_manager_accountability(
  p_incident_id uuid,
  p_employee_id uuid,
  p_outcome text,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  incident_row public.incidents%rowtype;
  roster_row public.incident_roster%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if p_outcome not in ('manager_marked_safe', 'manager_exception') then
    raise exception 'Unsupported manual accountability outcome.' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(trim(p_reason)) > 500 then
    raise exception 'A reason between 5 and 500 characters is required.' using errcode = '22023';
  end if;

  select i.* into incident_row
  from public.incidents i
  where i.id = p_incident_id
  for update;
  if not found or not public.can_manage_workplace(incident_row.workplace_id) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;
  if incident_row.status <> 'active' then
    raise exception 'Accountability can only be changed for an active incident.' using errcode = '42501';
  end if;

  select r.* into roster_row
  from public.incident_roster r
  where r.incident_id = p_incident_id and r.employee_id = p_employee_id
  for update;
  if not found then
    raise exception 'Employee is not included in this incident roster.' using errcode = '22023';
  end if;
  if roster_row.safety_status = p_outcome then return false; end if;

  update public.incident_roster
  set safety_status = p_outcome,
      safety_checked_by = auth.uid(), safety_checked_at = pg_catalog.now()
  where id = roster_row.id;

  insert into public.incident_events (
    customer_id, workplace_id, incident_id, employee_id, actor_user_id,
    event_type, details
  ) values (
    incident_row.customer_id, incident_row.workplace_id, incident_row.id,
    p_employee_id, auth.uid(), 'manager_accountability_recorded',
    pg_catalog.jsonb_build_object(
      'old_state', roster_row.safety_status,
      'new_state', p_outcome,
      'reason', trim(p_reason)
    )
  );
  return true;
end;
$$;

create or replace function public.end_workplace_incident(
  p_incident_id uuid,
  p_outcome text,
  p_reason text,
  p_hazard_cleared boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  incident_row public.incidents%rowtype;
  accountability jsonb;
  pending_delivery record;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if p_outcome not in ('resolved', 'aborted') then
    raise exception 'Unsupported incident terminal state.' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 or length(trim(p_reason)) > 500 then
    raise exception 'A reason between 5 and 500 characters is required.' using errcode = '22023';
  end if;

  select i.* into incident_row
  from public.incidents i
  where i.id = p_incident_id
  for update;
  if not found or not public.can_manage_workplace(incident_row.workplace_id) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;
  if incident_row.status <> 'active' then return false; end if;

  if p_outcome = 'resolved' then
    if p_hazard_cleared is distinct from true then
      raise exception 'Hazard clearance must be explicitly confirmed to resolve an incident.' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.incident_roster r
      where r.incident_id = p_incident_id and r.safety_status = 'unconfirmed'
    ) then
      raise exception 'Every roster member needs an accountable outcome before resolution.' using errcode = '23514';
    end if;

    select pg_catalog.jsonb_build_object(
      'roster_total', count(*),
      'employee_reported_safe', count(*) filter (where r.safety_status = 'employee_reported_safe'),
      'manager_marked_safe', count(*) filter (where r.safety_status = 'manager_marked_safe'),
      'manager_exception', count(*) filter (where r.safety_status = 'manager_exception')
    ) into accountability
    from public.incident_roster r where r.incident_id = p_incident_id;

    update public.incidents
    set status = 'resolved', resolved_by = auth.uid(), resolved_at = pg_catalog.now(),
        end_reason = trim(p_reason), hazard_cleared_by = auth.uid(), hazard_cleared_at = pg_catalog.now()
    where id = p_incident_id;
    insert into public.incident_events (
      customer_id, workplace_id, incident_id, actor_user_id, event_type, details
    ) values (
      incident_row.customer_id, incident_row.workplace_id, incident_row.id,
      auth.uid(), 'incident_resolved', pg_catalog.jsonb_build_object(
        'old_state', 'active', 'new_state', 'resolved',
        'reason', trim(p_reason), 'hazard_clearance_confirmed', true,
        'hazard_clearance_reason', trim(p_reason), 'accountability', accountability
      )
    );
  else
    update public.incidents
    set status = 'aborted', aborted_by = auth.uid(), aborted_at = pg_catalog.now(), end_reason = trim(p_reason)
    where id = p_incident_id;
    insert into public.incident_events (
      customer_id, workplace_id, incident_id, actor_user_id, event_type, details
    ) values (
      incident_row.customer_id, incident_row.workplace_id, incident_row.id,
      auth.uid(), 'incident_aborted', pg_catalog.jsonb_build_object(
        'old_state', 'active', 'new_state', 'aborted', 'reason', trim(p_reason)
      )
    );
  end if;

  -- Prevent already queued incident prompts from being sent after the
  -- terminal decision. A request already in flight is retained as unknown.
  for pending_delivery in
    update public.push_deliveries d
    set state = case when d.state = 'queued' then 'stopped' else 'provider_unknown' end,
        provider_error = case when d.state = 'queued' then 'incident_ended_before_send' else 'incident_ended_during_send' end,
        lease_expires_at = null
    where d.incident_id = p_incident_id and d.notification_kind = 'incident'
      and d.state in ('queued', 'sending')
    returning d.id, d.state, d.customer_id, d.workplace_id, d.incident_id,
      d.employee_id, d.device_installation_id
  loop
    insert into public.incident_events (
      customer_id, workplace_id, incident_id, employee_id,
      device_installation_id, actor_user_id, event_type, details
    ) values (
      pending_delivery.customer_id, pending_delivery.workplace_id,
      pending_delivery.incident_id, pending_delivery.employee_id,
      pending_delivery.device_installation_id, auth.uid(),
      case when pending_delivery.state = 'stopped'
        then 'notification_stopped' else 'notification_provider_unknown' end,
      pg_catalog.jsonb_build_object(
        'delivery_id', pending_delivery.id,
        'reason', case when pending_delivery.state = 'stopped'
          then 'incident_ended_before_send' else 'incident_ended_during_send' end
      )
    );
  end loop;
  return true;
end;
$$;

revoke all on function public.record_manager_accountability(uuid, uuid, text, text) from public, anon;
revoke all on function public.end_workplace_incident(uuid, text, text, boolean) from public, anon;
grant execute on function public.record_manager_accountability(uuid, uuid, text, text) to authenticated;
grant execute on function public.end_workplace_incident(uuid, text, text, boolean) to authenticated;

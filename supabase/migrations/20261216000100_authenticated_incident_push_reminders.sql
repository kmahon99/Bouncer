-- Schedule up to two follow-ups after an attempted alert while the employee remains unacknowledged.
create or replace function public.claim_queued_incident_push_deliveries()
returns table (
  delivery_id uuid,
  expo_push_token text,
  incident_id uuid,
  notification_kind text,
  incident_status text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  with reminders as (
    insert into public.push_deliveries (
      customer_id, workplace_id, incident_id, employee_id, device_installation_id,
      attempt_number, notification_kind, state, next_attempt_at
    )
    select d.customer_id, d.workplace_id, d.incident_id, d.employee_id, d.device_installation_id,
      d.attempt_number + 1, 'incident', 'queued', pg_catalog.now()
    from public.push_deliveries d
    join public.incidents i on i.id = d.incident_id
      and i.customer_id = d.customer_id and i.workplace_id = d.workplace_id
    join public.incident_roster r on r.incident_id = d.incident_id and r.employee_id = d.employee_id
    join public.device_installations di on di.id = d.device_installation_id
      and di.customer_id = d.customer_id and di.employee_id = d.employee_id
    join public.employees e on e.id = d.employee_id and e.customer_id = d.customer_id
    join public.employee_workplaces ew on ew.employee_id = d.employee_id
      and ew.customer_id = d.customer_id and ew.workplace_id = d.workplace_id
    where i.status = 'active' and r.acknowledged_at is null
      and d.notification_kind = 'incident' and d.attempt_number in (1, 2)
      and d.state in ('provider_accepted', 'provider_failed', 'provider_unknown')
      and d.attempted_at + case d.attempt_number when 1 then interval '30 seconds' else interval '60 seconds' end <= pg_catalog.now()
      and e.active and di.active and di.device_kind = 'employee_phone' and di.expo_push_token is not null
    on conflict do nothing
    returning *
  )
  insert into public.incident_events (
    customer_id, workplace_id, incident_id, employee_id, device_installation_id, event_type, details
  )
  select r.customer_id, r.workplace_id, r.incident_id, r.employee_id, r.device_installation_id,
    'notification_queued', pg_catalog.jsonb_build_object(
      'delivery_id', r.id, 'attempt_number', r.attempt_number, 'notification_kind', r.notification_kind
    )
  from reminders r;

  return query
  with expired as (
    select d.id
    from public.push_deliveries d
    where d.state = 'sending' and d.lease_expires_at <= pg_catalog.now()
    order by d.lease_expires_at, d.id
    limit 100
    for update of d skip locked
  ), expired_deliveries as (
    update public.push_deliveries d
    set state = 'provider_unknown', provider_error = 'delivery_result_unknown', lease_expires_at = null
    from expired x
    where d.id = x.id
    returning d.*
  ), expiry_events as (
    insert into public.incident_events (
      customer_id, workplace_id, incident_id, employee_id, device_installation_id,
      actor_user_id, event_type, details
    )
    select x.customer_id, x.workplace_id, x.incident_id, x.employee_id, x.device_installation_id,
      x.requested_by, 'notification_provider_unknown',
      pg_catalog.jsonb_build_object('delivery_id', x.id, 'reason', 'lease_expired')
    from expired_deliveries x
  ), candidates as (
    select d.id, di.expo_push_token, i.status
    from public.push_deliveries d
    join public.incidents i on i.id = d.incident_id
      and i.customer_id = d.customer_id and i.workplace_id = d.workplace_id
    join public.device_installations di on di.id = d.device_installation_id
      and di.customer_id = d.customer_id and di.employee_id = d.employee_id
    join public.employees e on e.id = d.employee_id and e.customer_id = d.customer_id
    join public.employee_workplaces ew on ew.employee_id = d.employee_id
      and ew.customer_id = d.customer_id and ew.workplace_id = d.workplace_id
    where d.state = 'queued' and (d.next_attempt_at is null or d.next_attempt_at <= pg_catalog.now())
      and (d.notification_kind <> 'incident' or d.attempt_number = 1 or exists (
        select 1 from public.incident_roster r
        where r.incident_id = d.incident_id and r.employee_id = d.employee_id and r.acknowledged_at is null
      ))
      and ((d.notification_kind = 'incident' and i.status = 'active')
        or (d.notification_kind = 'resolution' and i.status in ('resolved', 'aborted')))
      and di.active and di.device_kind = 'employee_phone' and di.expo_push_token is not null
      and e.active
    order by d.created_at, d.id
    limit 100
    for update of d skip locked
  )
  update public.push_deliveries d
  set state = 'sending', attempted_at = pg_catalog.now(),
    lease_expires_at = pg_catalog.now() + interval '2 minutes', requested_by = null
  from candidates c
  where d.id = c.id
  returning d.id, c.expo_push_token, d.incident_id, d.notification_kind, c.status;
end;
$$;

revoke all on function public.claim_queued_incident_push_deliveries() from public, anon, authenticated;
grant execute on function public.claim_queued_incident_push_deliveries() to service_role;

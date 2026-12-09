-- BOU-034: server-only, site-authorized claims for incident push delivery.
-- A provider acceptance is not device delivery. Interrupted requests are unknown
-- and are deliberately not retried automatically to avoid duplicate alarms.
alter table public.push_deliveries
  drop constraint if exists push_deliveries_state_check,
  add column requested_by uuid references auth.users(id) on delete set null,
  add column lease_expires_at timestamptz,
  add constraint push_deliveries_state_check check (state in (
    'queued', 'sending', 'provider_accepted', 'provider_failed',
    'provider_unknown', 'provider_delivered', 'acknowledged', 'stopped'
  )),
  add constraint push_deliveries_sending_lease_check check (
    (state = 'sending') = (lease_expires_at is not null)
  );

create or replace function public.claim_incident_push_deliveries(
  p_incident_id uuid,
  p_actor_user_id uuid
)
returns table (delivery_id uuid, expo_push_token text, incident_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  incident_row public.incidents%rowtype;
  expired_row record;
begin
  select * into incident_row
  from public.incidents i
  where i.id = p_incident_id and i.status = 'active';
  if not found then
    raise exception 'Active incident was not found.' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.customer_memberships cm
    join public.workplace_admin_assignments wa
      on wa.customer_id = cm.customer_id and wa.user_id = cm.user_id
    where cm.customer_id = incident_row.customer_id
      and cm.user_id = p_actor_user_id and cm.role = 'admin'
      and wa.workplace_id = incident_row.workplace_id and wa.revoked_at is null
  ) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;

  for expired_row in
    update public.push_deliveries d
    set state = 'provider_unknown',
        provider_error = 'delivery_result_unknown',
        lease_expires_at = null
    where d.incident_id = p_incident_id and d.notification_kind = 'incident'
      and d.state = 'sending' and d.lease_expires_at <= pg_catalog.now()
    returning d.id, d.customer_id, d.workplace_id, d.incident_id,
      d.employee_id, d.device_installation_id, d.requested_by
  loop
    insert into public.incident_events (
      customer_id, workplace_id, incident_id, employee_id,
      device_installation_id, actor_user_id, event_type, details
    ) values (
      expired_row.customer_id, expired_row.workplace_id, expired_row.incident_id,
      expired_row.employee_id, expired_row.device_installation_id,
      expired_row.requested_by, 'notification_provider_unknown',
      pg_catalog.jsonb_build_object('delivery_id', expired_row.id, 'reason', 'lease_expired')
    );
  end loop;

  return query
  with candidates as (
    select d.id
    from public.push_deliveries d
    join public.device_installations di
      on di.id = d.device_installation_id and di.customer_id = d.customer_id
    join public.employees e
      on e.id = d.employee_id and e.customer_id = d.customer_id
    join public.employee_workplaces ew
      on ew.employee_id = e.id and ew.customer_id = e.customer_id
        and ew.workplace_id = d.workplace_id
    where d.incident_id = p_incident_id and d.notification_kind = 'incident'
      and d.state = 'queued' and d.next_attempt_at is null
      and di.active and di.device_kind = 'employee_phone' and di.expo_push_token is not null
      and e.active
    order by d.created_at, d.id
    for update of d skip locked
    limit 100
  ), claimed as (
    update public.push_deliveries d
    set state = 'sending', attempted_at = pg_catalog.now(),
        lease_expires_at = pg_catalog.now() + interval '2 minutes',
        requested_by = p_actor_user_id
    from candidates c
    where d.id = c.id
    returning d.id, d.incident_id, d.device_installation_id
  )
  select c.id, di.expo_push_token, c.incident_id
  from claimed c
  join public.device_installations di on di.id = c.device_installation_id;
end;
$$;

create or replace function public.complete_incident_push_delivery(
  p_delivery_id uuid,
  p_state text,
  p_ticket_id text,
  p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  delivery_row public.push_deliveries%rowtype;
  event_name text;
  safe_error text;
begin
  if p_state not in ('provider_accepted', 'provider_failed', 'provider_unknown') then
    raise exception 'Unsupported provider outcome.' using errcode = '22023';
  end if;
  if p_ticket_id is not null and (length(p_ticket_id) = 0 or length(p_ticket_id) > 200) then
    raise exception 'Invalid provider ticket identifier.' using errcode = '22023';
  end if;
  safe_error := case
    when p_error_code is null then null
    when p_error_code ~ '^[A-Za-z][A-Za-z0-9_]{0,63}$' then p_error_code
    else 'provider_error'
  end;

  update public.push_deliveries d
  set state = p_state, provider_ticket_id = p_ticket_id,
      provider_error = safe_error, lease_expires_at = null
  where d.id = p_delivery_id and d.state = 'sending'
  returning d.* into delivery_row;
  if not found then return false; end if;

  if p_state = 'provider_accepted' then
    event_name := 'notification_provider_accepted';
  elsif p_state = 'provider_failed' then
    event_name := 'notification_provider_failed';
  else
    event_name := 'notification_provider_unknown';
  end if;

  if safe_error = 'DeviceNotRegistered' then
    update public.device_installations di
    set active = false
    where di.id = delivery_row.device_installation_id
      and di.customer_id = delivery_row.customer_id;
  end if;

  insert into public.incident_events (
    customer_id, workplace_id, incident_id, employee_id,
    device_installation_id, actor_user_id, event_type, details
  ) values (
    delivery_row.customer_id, delivery_row.workplace_id, delivery_row.incident_id,
    delivery_row.employee_id, delivery_row.device_installation_id,
    delivery_row.requested_by, event_name,
    pg_catalog.jsonb_build_object('delivery_id', delivery_row.id, 'error_code', safe_error)
  );
  return true;
end;
$$;

revoke all on function public.claim_incident_push_deliveries(uuid, uuid) from public, anon, authenticated;
revoke all on function public.complete_incident_push_delivery(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_incident_push_deliveries(uuid, uuid) to service_role;
grant execute on function public.complete_incident_push_delivery(uuid, text, text, text) to service_role;

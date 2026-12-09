-- Queue an end-state push to each active phone associated with the incident
-- roster. This remains best-effort transport; it is not proof of attention.
create or replace function public.enqueue_terminal_incident_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  phone_row record;
  delivery_id uuid;
  actor_id uuid;
begin
  if old.status <> 'active' or new.status not in ('resolved', 'aborted') then
    return new;
  end if;
  actor_id := coalesce(new.resolved_by, new.aborted_by);

  for phone_row in
    select r.customer_id, r.workplace_id, r.incident_id, r.employee_id,
      d.id as device_installation_id
    from public.incident_roster r
    join public.device_installations d
      on d.customer_id = r.customer_id and d.employee_id = r.employee_id
    where r.incident_id = new.id and d.active and d.device_kind = 'employee_phone'
      and d.expo_push_token is not null
    order by r.employee_id, d.id
  loop
    insert into public.push_deliveries (
      customer_id, workplace_id, incident_id, employee_id,
      device_installation_id, attempt_number, notification_kind, state
    ) values (
      phone_row.customer_id, phone_row.workplace_id, phone_row.incident_id,
      phone_row.employee_id, phone_row.device_installation_id, 1, 'resolution', 'queued'
    ) on conflict (incident_id, device_installation_id, notification_kind, attempt_number) do nothing
    returning id into delivery_id;

    if delivery_id is not null then
      insert into public.incident_events (
        customer_id, workplace_id, incident_id, employee_id, device_installation_id,
        actor_user_id, event_type, details
      ) values (
        phone_row.customer_id, phone_row.workplace_id, phone_row.incident_id,
        phone_row.employee_id, phone_row.device_installation_id, actor_id,
        'notification_queued', pg_catalog.jsonb_build_object(
          'delivery_id', delivery_id, 'notification_kind', 'resolution',
          'incident_terminal_state', new.status
        )
      );
    end if;
    delivery_id := null;
  end loop;
  return new;
end;
$$;

revoke all on function public.enqueue_terminal_incident_notifications() from public, anon, authenticated;
create trigger enqueue_terminal_incident_notifications
after update of status on public.incidents
for each row execute function public.enqueue_terminal_incident_notifications();

drop function public.claim_incident_push_deliveries(uuid, uuid);

create function public.claim_incident_push_deliveries(
  p_incident_id uuid,
  p_actor_user_id uuid,
  p_notification_kind text
)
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
declare
  incident_row public.incidents%rowtype;
  expired_row record;
begin
  if p_notification_kind not in ('incident', 'resolution') then
    raise exception 'Unsupported notification kind.' using errcode = '22023';
  end if;

  select * into incident_row
  from public.incidents i
  where i.id = p_incident_id
    and ((p_notification_kind = 'incident' and i.status = 'active')
      or (p_notification_kind = 'resolution' and i.status in ('resolved', 'aborted')));
  if not found then
    raise exception 'Incident state does not allow this notification.' using errcode = '22023';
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
    set state = 'provider_unknown', provider_error = 'delivery_result_unknown', lease_expires_at = null
    where d.incident_id = p_incident_id and d.notification_kind = p_notification_kind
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
    where d.incident_id = p_incident_id and d.notification_kind = p_notification_kind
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
    returning d.id, d.incident_id, d.device_installation_id,
      d.notification_kind
  )
  select c.id, di.expo_push_token, c.incident_id, c.notification_kind, incident_row.status
  from claimed c
  join public.device_installations di on di.id = c.device_installation_id;
end;
$$;

revoke all on function public.claim_incident_push_deliveries(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_incident_push_deliveries(uuid, uuid, text) to service_role;

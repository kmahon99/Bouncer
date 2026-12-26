begin;
create extension if not exists pgtap with schema extensions;
select plan(41);
create temporary table test_incident_ids (id uuid);
create temporary table claimed_deliveries (
  delivery_id uuid, expo_push_token text, incident_id uuid,
  notification_kind text, incident_status text
);
grant select, insert on pg_temp.test_incident_ids to authenticated, service_role;
grant select, insert on pg_temp.claimed_deliveries to service_role;

insert into auth.users (id, email) values
  ('d4000000-0000-4000-8000-000000000001', 'dispatch-admin@example.test'),
  ('d4000000-0000-4000-8000-000000000002', 'dispatch-employee@example.test'),
  ('d4000000-0000-4000-8000-000000000003', 'dispatch-other-admin@example.test');
insert into public.customers (id, name, slug) values
  ('d5000000-0000-4000-8000-000000000001', 'Dispatch Test Customer', 'dispatch-test');
insert into public.workplaces (id, customer_id, name) values
  ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'Dispatch Test Office'),
  ('d6000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', 'Other Dispatch Office');
insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies) values
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'admin', true),
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'employee', false),
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000003', 'admin', false);
insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'Dispatch test administrator'),
  ('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000001', 'Other site administrator');
insert into public.workplace_policy_owner_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('d5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'Dispatch test policy owner');
insert into public.incident_types (id, customer_id, workplace_id, name) values
  ('d8000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001', 'Fire evacuation');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('d7000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'Dispatch Employee', 'dispatch-employee@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('d5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001');
insert into public.device_installations
  (id, customer_id, employee_id, device_kind, platform, expo_push_token, active) values
  ('d9000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[dispatch-phone-a]', true),
  ('d9000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[dispatch-phone-b]', true),
  ('d9000000-0000-4000-8000-000000000003', 'd5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[dispatch-phone-c]', true);

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select public.publish_workplace_policy(
  'd8000000-0000-4000-8000-000000000001', 'Evacuate by the east exit.',
  '[{"name":"Courtyard","latitude":51.5,"longitude":-0.1,"radiusMeters":25}]'::jsonb
);
insert into pg_temp.test_incident_ids (id)
select public.declare_workplace_incident(
  'd6000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'd8000000-0000-4000-8000-000000000001' order by version desc limit 1)
);
reset role;

select ok(not has_function_privilege('authenticated', 'public.claim_incident_push_deliveries(uuid,uuid,text)', 'execute'),
  'authenticated clients cannot claim push tokens directly');
select ok(not has_function_privilege('authenticated', 'public.complete_incident_push_delivery(uuid,text,text,text)', 'execute'),
  'authenticated clients cannot set provider delivery outcomes');
select ok(has_function_privilege('service_role', 'public.claim_incident_push_deliveries(uuid,uuid,text)', 'execute'),
  'only the server service role can claim deliveries');
select is((select count(*)::integer from public.push_deliveries d
  join public.incidents i on i.id = d.incident_id
  where i.workplace_id = 'd6000000-0000-4000-8000-000000000001'
    and d.state = 'queued'), 3, 'declaration queues every active registered phone for the assigned site');
select is((select count(*)::integer from public.push_deliveries d
  join public.incidents i on i.id = d.incident_id
  where d.device_installation_id = 'd9000000-0000-4000-8000-000000000003'
    and i.workplace_id = 'd6000000-0000-4000-8000-000000000002'), 0,
  'the incident queue contains no cross-site device deliveries');

set local role service_role;
insert into pg_temp.claimed_deliveries
select * from public.claim_incident_push_deliveries(
  (select id from pg_temp.test_incident_ids), 'd4000000-0000-4000-8000-000000000001', 'incident'
);
select is((select count(*)::integer from pg_temp.claimed_deliveries), 3,
  'assigned site admin can claim all queued site deliveries through the service function');
select is((select count(*)::integer from public.push_deliveries d
  join pg_temp.claimed_deliveries c on c.delivery_id = d.id where d.state = 'sending'), 3,
  'claimed deliveries receive a sending lease before provider requests');
select is((select count(*)::integer from public.claim_incident_push_deliveries(
  (select id from pg_temp.test_incident_ids), 'd4000000-0000-4000-8000-000000000001', 'incident'
)), 0, 'a concurrent repeat claim cannot claim already leased deliveries');
select throws_ok($$select * from public.claim_incident_push_deliveries(
  (select id from pg_temp.test_incident_ids), 'd4000000-0000-4000-8000-000000000001', 'resolution')$$,
  '22023', 'Incident state does not allow this notification.',
  'server cannot send a terminal notification while the incident remains active');
select throws_ok($$select * from public.claim_incident_push_deliveries(
  (select id from pg_temp.test_incident_ids), 'd4000000-0000-4000-8000-000000000003', 'incident')$$,
  '42501', 'Administrator is not assigned to this workplace.',
  'an admin assigned to another site cannot claim the incident deliveries');
select is(public.complete_incident_push_delivery(
  (select delivery_id from pg_temp.claimed_deliveries where expo_push_token = 'ExponentPushToken[dispatch-phone-a]'),
  'provider_accepted', 'ticket-a', null), true,
  'server can record an Expo accepted ticket');
reset role;

select is((select state from public.push_deliveries
  where device_installation_id = 'd9000000-0000-4000-8000-000000000001'
    and incident_id = (select id from pg_temp.test_incident_ids)),
  'provider_accepted', 'ticket accepted is stored as provider accepted');
select is((select count(*)::integer from public.incident_events
  where incident_id = (select id from pg_temp.test_incident_ids)
    and event_type = 'notification_provider_accepted'
    and actor_user_id = 'd4000000-0000-4000-8000-000000000001'), 1,
  'provider acceptance appends an audit event attributed to the requesting admin');
set local role service_role;
select is(public.complete_incident_push_delivery(
  (select delivery_id from pg_temp.claimed_deliveries where expo_push_token = 'ExponentPushToken[dispatch-phone-a]'),
  'provider_accepted', 'ticket-a', null), false,
  'duplicate provider completion is idempotently rejected');
select is(public.complete_incident_push_delivery(
  (select delivery_id from pg_temp.claimed_deliveries where expo_push_token = 'ExponentPushToken[dispatch-phone-b]'),
  'provider_failed', null, 'DeviceNotRegistered'), true,
  'server can record a sanitized provider error');
select ok(not (select active from public.device_installations
  where id = 'd9000000-0000-4000-8000-000000000002'),
  'DeviceNotRegistered disables that push installation');
reset role;
select is((select provider_error from public.push_deliveries
  where device_installation_id = 'd9000000-0000-4000-8000-000000000002'
    and incident_id = (select id from pg_temp.test_incident_ids)),
  'DeviceNotRegistered', 'only the provider error code is persisted');
update public.push_deliveries set lease_expires_at = now() - interval '1 second'
where device_installation_id = 'd9000000-0000-4000-8000-000000000003'
  and incident_id = (select id from pg_temp.test_incident_ids);
select ok(not has_function_privilege('authenticated', 'public.claim_queued_incident_push_deliveries()', 'execute'),
  'authenticated clients cannot run the queue worker');
select ok(not has_function_privilege('anon', 'public.claim_queued_incident_push_deliveries()', 'execute'),
  'anonymous clients cannot run the queue worker');
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)), 0,
  'expired sending lease becomes unknown and is not automatically resent');
reset role;
select is((select state from public.push_deliveries
  where device_installation_id = 'd9000000-0000-4000-8000-000000000003'
    and incident_id = (select id from pg_temp.test_incident_ids)),
  'provider_unknown', 'an interrupted provider request remains visibly unknown');
select is((select count(*)::integer from public.incident_events
  where incident_id = (select id from pg_temp.test_incident_ids)
    and event_type = 'notification_provider_unknown'), 1,
  'expired lease adds an auditable unknown delivery outcome');

set local role authenticated;
select public.end_workplace_incident(
  (select id from pg_temp.test_incident_ids), 'aborted', 'Synthetic exercise ended', false
);
reset role;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)
    and notification_kind = 'resolution' and incident_status = 'aborted'), 2,
  'the worker claims terminal notices for active phones without a manager session');
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)), 0,
  'the worker cannot claim leased terminal notices again');
reset role;
select is((select count(*)::integer from public.push_deliveries
  where incident_id = (select id from pg_temp.test_incident_ids)
    and notification_kind = 'resolution' and state = 'sending' and requested_by is null), 2,
  'worker dispatch does not impersonate a manager');

delete from pg_temp.test_incident_ids;
set local role authenticated;
insert into pg_temp.test_incident_ids (id)
select public.declare_workplace_incident(
  'd6000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'd8000000-0000-4000-8000-000000000001' order by version desc limit 1)
);
reset role;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)
    and notification_kind = 'incident' and incident_status = 'active'), 2,
  'the worker claims initial alerts for the new active incident');
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()), 0,
  'the worker does not claim reminders immediately after the first alert');
reset role;

update public.push_deliveries
set state = 'provider_accepted', lease_expires_at = null, attempted_at = now() - interval '31 seconds'
where incident_id = (select id from pg_temp.test_incident_ids) and notification_kind = 'incident';
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)), 2,
  'due follow-ups are claimed for unacknowledged phones');
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()), 0,
  'claiming again does not duplicate the first follow-up');
reset role;

savepoint before_second_reminder;
update public.push_deliveries
set state = 'provider_accepted', lease_expires_at = null, attempted_at = now() - interval '61 seconds'
where incident_id = (select id from pg_temp.test_incident_ids) and attempt_number = 2;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)), 2,
  'employees who still have not acknowledged receive a second follow-up');
reset role;
update public.push_deliveries
set state = 'provider_accepted', lease_expires_at = null, attempted_at = now() - interval '10 minutes'
where incident_id = (select id from pg_temp.test_incident_ids) and attempt_number = 3;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()), 0,
  'two follow-ups is the maximum');
reset role;
rollback to savepoint before_second_reminder;

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(public.get_my_active_incidents() -> 0 ->> 'incidentId',
  (select id::text from pg_temp.test_incident_ids), 'the linked employee retrieves the automatically dispatched incident');
select ok(public.acknowledge_my_incident(
  (select id from pg_temp.test_incident_ids), 'd9000000-0000-4000-8000-000000000001'
) is not null, 'the employee acknowledges through their phone installation without submitting location');
select ok(public.get_my_active_incidents() -> 0 ->> 'acknowledgedAt' is not null,
  'the employee sees server-confirmed acknowledgement on a later refresh');
reset role;
select is((select count(*)::integer from public.location_observations l
  join public.incident_roster r on r.id = l.incident_roster_id
  where r.incident_id = (select id from pg_temp.test_incident_ids)), 0,
  'acknowledgement records no location observation');

update public.push_deliveries
set state = 'provider_accepted', lease_expires_at = null, attempted_at = now() - interval '61 seconds'
where incident_id = (select id from pg_temp.test_incident_ids) and attempt_number = 2;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)), 0,
  'employee acknowledgement suppresses the next follow-up on all of their phones');
reset role;

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(public.record_manager_accountability(
  (select id from pg_temp.test_incident_ids), 'd7000000-0000-4000-8000-000000000001',
  'manager_marked_safe', 'Confirmed by the floor warden'
), true, 'the manager records manual accountability independently of the acknowledgement');
select is(public.end_workplace_incident(
  (select id from pg_temp.test_incident_ids), 'resolved', 'Hazard clearance confirmed by the fire warden', true
), true, 'the manager resolves the incident after explicit hazard clearance');
reset role;
set local role service_role;
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()
  where incident_id = (select id from pg_temp.test_incident_ids)
    and notification_kind = 'resolution' and incident_status = 'resolved'), 2,
  'the automatic worker claims the resolved notice for each eligible phone');
select is((select count(*)::integer from public.claim_queued_incident_push_deliveries()), 0,
  'a resolved incident never claims additional alerts');
reset role;

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(public.get_my_active_incidents(), '[]'::jsonb,
  'the employee sees no active incident after reconnecting even without opening the end notice');
reset role;

select * from finish();
rollback;

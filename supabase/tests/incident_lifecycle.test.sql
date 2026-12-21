begin;
create extension if not exists pgtap with schema extensions;
select plan(27);
create temporary table lifecycle_incidents (id uuid);
create temporary table aborted_incident (id uuid);
create temporary table terminal_claims (
  delivery_id uuid, expo_push_token text, incident_id uuid,
  notification_kind text, incident_status text
);
grant select, insert on pg_temp.lifecycle_incidents, pg_temp.aborted_incident to authenticated;
grant select on pg_temp.lifecycle_incidents to service_role;
grant select, insert on pg_temp.terminal_claims to service_role;

insert into auth.users (id, email) values
  ('e4000000-0000-4000-8000-000000000001', 'lifecycle-admin@example.test'),
  ('e4000000-0000-4000-8000-000000000002', 'lifecycle-employee-a@example.test'),
  ('e4000000-0000-4000-8000-000000000003', 'lifecycle-employee-b@example.test'),
  ('e4000000-0000-4000-8000-000000000004', 'lifecycle-unassigned@example.test');
insert into public.customers (id, name, slug) values
  ('e5000000-0000-4000-8000-000000000001', 'Lifecycle Test Customer', 'lifecycle-test');
insert into public.workplaces (id, customer_id, name) values
  ('e6000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'Lifecycle Test Office');
insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies) values
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'admin', true),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', 'employee', false),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003', 'employee', false),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000004', 'admin', false);
insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'Lifecycle test admin');
insert into public.workplace_policy_owner_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'Lifecycle test policy owner');
insert into public.incident_types (id, customer_id, workplace_id, name) values
  ('e8000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'Fire evacuation');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('e7000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', 'Lifecycle Employee A', 'lifecycle-a@example.test'),
  ('e7000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003', 'Lifecycle Employee B', 'lifecycle-b@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001'),
  ('e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000002', 'e6000000-0000-4000-8000-000000000001');
insert into public.device_installations
  (id, customer_id, employee_id, device_kind, platform, expo_push_token, active) values
  ('e9000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[lifecycle-test-a]', true),
  ('e9000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000002', 'employee_phone', 'android', 'ExponentPushToken[lifecycle-test-b]', true);

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select public.publish_workplace_policy('e8000000-0000-4000-8000-000000000001',
  'Evacuate to the north assembly point.',
  '[{"name":"North assembly","latitude":51.5,"longitude":-0.1,"radiusMeters":25}]'::jsonb);
insert into pg_temp.lifecycle_incidents (id)
select public.declare_workplace_incident('e6000000-0000-4000-8000-000000000001', 'e8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'e8000000-0000-4000-8000-000000000001' order by version desc limit 1));
reset role;
update public.push_deliveries set state = 'sending', lease_expires_at = now() + interval '2 minutes'
where incident_id = (select id from pg_temp.lifecycle_incidents)
  and device_installation_id = 'e9000000-0000-4000-8000-000000000002';
set local role authenticated;

select ok(not has_function_privilege('anon', 'public.record_manager_accountability(uuid,uuid,text,text)', 'execute'),
  'anonymous users cannot record accountability outcomes');
select is(public.record_manager_accountability((select id from pg_temp.lifecycle_incidents),
  'e7000000-0000-4000-8000-000000000001', 'manager_marked_safe', 'Seen at the assembly point'), true,
  'assigned site admin can record a manager-marked-safe outcome');
select is((select safety_status from public.incident_roster where incident_id = (select id from pg_temp.lifecycle_incidents)
  and employee_id = 'e7000000-0000-4000-8000-000000000001'), 'manager_marked_safe',
  'manager safe outcome is distinct from employee reported safe');
select is((select details ->> 'reason' from public.incident_events where incident_id = (select id from pg_temp.lifecycle_incidents)
  and event_type = 'manager_accountability_recorded' limit 1), 'Seen at the assembly point',
  'manual accountability reason is retained in audit history');
select is(public.record_manager_accountability((select id from pg_temp.lifecycle_incidents),
  'e7000000-0000-4000-8000-000000000001', 'manager_marked_safe', 'Repeated click'), false,
  'repeating the same accountability outcome is idempotent');
select throws_ok($$select public.record_manager_accountability((select id from pg_temp.lifecycle_incidents),
  'e7000000-0000-4000-8000-000000000002', 'manager_exception', '   ')$$,
  '22023', 'A reason between 5 and 500 characters is required.', 'exception requires a meaningful reason');
select throws_ok($$select public.end_workplace_incident((select id from pg_temp.lifecycle_incidents), 'resolved', 'Hazard cleared', true)$$,
  '23514', 'Every roster member needs an accountable outcome before resolution.',
  'resolution is rejected while an employee remains unaccounted for');
select throws_ok($$select public.end_workplace_incident((select id from pg_temp.lifecycle_incidents), 'resolved', 'Hazard cleared', false)$$,
  '22023', 'Hazard clearance must be explicitly confirmed to resolve an incident.',
  'resolution requires an explicit hazard-clear decision');
select is(public.record_manager_accountability((select id from pg_temp.lifecycle_incidents),
  'e7000000-0000-4000-8000-000000000002', 'manager_exception', 'Confirmed safe by floor warden'), true,
  'assigned admin can record a reasoned manual exception');
select is(public.end_workplace_incident((select id from pg_temp.lifecycle_incidents), 'resolved',
  'Fire service confirmed area is clear.', true), true, 'site admin can resolve after accountability and hazard clearance');
reset role;

select is((select status from public.incidents where id = (select id from pg_temp.lifecycle_incidents)), 'resolved',
  'resolution updates the incident terminal state');
select is((select hazard_cleared_by from public.incidents where id = (select id from pg_temp.lifecycle_incidents)),
  'e4000000-0000-4000-8000-000000000001'::uuid, 'hazard clearance records the responsible manager');
select is((select count(*)::integer from public.incident_events where incident_id = (select id from pg_temp.lifecycle_incidents)
  and event_type = 'incident_resolved' and actor_user_id = 'e4000000-0000-4000-8000-000000000001'
  and details ->> 'hazard_clearance_reason' = 'Fire service confirmed area is clear.'), 1,
  'resolution actor, explicit hazard clearance, and reason are auditable');
select is((select details -> 'accountability' ->> 'manager_marked_safe' from public.incident_events
  where incident_id = (select id from pg_temp.lifecycle_incidents) and event_type = 'incident_resolved'), '1',
  'resolution audit records the outcome summary');
select is((select count(*)::integer from public.push_deliveries where incident_id = (select id from pg_temp.lifecycle_incidents)
  and notification_kind = 'incident' and state = 'stopped'), 1, 'resolution stops any incident alert still queued for delivery');
select is((select count(*)::integer from public.push_deliveries where incident_id = (select id from pg_temp.lifecycle_incidents)
  and notification_kind = 'incident' and state = 'provider_unknown'
  and provider_error = 'incident_ended_during_send'), 1, 'resolution preserves the uncertainty of an in-flight alert');
select is((select count(*)::integer from public.incident_events where incident_id = (select id from pg_temp.lifecycle_incidents)
  and event_type = 'notification_stopped' and actor_user_id = 'e4000000-0000-4000-8000-000000000001'), 1,
  'stopping queued alert is recorded with the manager actor');
select is((select count(*)::integer from public.incident_events where incident_id = (select id from pg_temp.lifecycle_incidents)
  and event_type = 'notification_provider_unknown' and details ->> 'reason' = 'incident_ended_during_send'), 1,
  'in-flight alert transition to unknown is audited');
select is((select count(*)::integer from public.push_deliveries where incident_id = (select id from pg_temp.lifecycle_incidents)
  and notification_kind = 'resolution' and state = 'queued'), 2,
  'terminal transition queues an end notice to each active registered phone');
select is((select count(*)::integer from public.incident_events where incident_id = (select id from pg_temp.lifecycle_incidents)
  and event_type = 'notification_queued' and details ->> 'notification_kind' = 'resolution'), 2,
  'each end notice queue entry is audited');
set local role service_role;
insert into pg_temp.terminal_claims
select * from public.claim_incident_push_deliveries(
  (select id from pg_temp.lifecycle_incidents), 'e4000000-0000-4000-8000-000000000001', 'resolution'
);
reset role;
select is((select count(*)::integer from pg_temp.terminal_claims), 2,
  'server can claim terminal notices for an ended incident');
select is((select count(*)::integer from pg_temp.terminal_claims
  where notification_kind = 'resolution' and incident_status = 'resolved'), 2,
  'terminal claim carries server-derived notification kind and incident status');
set local role authenticated;
select is(public.end_workplace_incident((select id from pg_temp.lifecycle_incidents), 'resolved', 'Duplicate', true), false,
  'repeated terminal transition is idempotently rejected');
select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000004', true);
select throws_ok($$select public.end_workplace_incident((select id from pg_temp.lifecycle_incidents), 'aborted', 'Wrong', false)$$,
  '42501', 'Administrator is not assigned to this workplace.', 'unassigned admin cannot end an incident');
reset role;
select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
insert into pg_temp.aborted_incident (id)
select public.declare_workplace_incident('e6000000-0000-4000-8000-000000000001', 'e8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'e8000000-0000-4000-8000-000000000001' order by version desc limit 1));
select is(public.end_workplace_incident((select id from pg_temp.aborted_incident), 'aborted', 'Mistaken alarm', false), true,
  'assigned site admin can abort a mistaken incident without safety clearance');
reset role;
select is((select status from public.incidents where id = (select id from pg_temp.aborted_incident)), 'aborted',
  'abort is stored separately from hazard-cleared resolution');
select is((select count(*)::integer from public.push_deliveries where incident_id = (select id from pg_temp.aborted_incident)
  and notification_kind = 'incident' and state = 'stopped'), 2, 'abort stops incident alerts still queued for delivery');
select * from finish();
rollback;

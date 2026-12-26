begin;
create extension if not exists pgtap with schema extensions;
select plan(39);
create temporary table test_incident_ids (id uuid);
grant select, insert on pg_temp.test_incident_ids to authenticated;

insert into auth.users (id, email) values
  ('c4000000-0000-4000-8000-000000000001', 'incident-admin@example.test'),
  ('c4000000-0000-4000-8000-000000000002', 'other-admin@example.test'),
  ('c4000000-0000-4000-8000-000000000003', 'employee-one@example.test'),
  ('c4000000-0000-4000-8000-000000000004', 'employee-two@example.test');
insert into public.customers (id, name, slug) values
  ('c5000000-0000-4000-8000-000000000001', 'Incident Test Customer', 'incident-test');
insert into public.workplaces (id, customer_id, name) values
  ('c6000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'Incident Test Office'),
  ('c6000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'Other Office');
insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies) values
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'admin', true),
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000002', 'admin', false),
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000003', 'employee', false),
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000004', 'employee', false);
insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'Test incident admin'),
  ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000002', 'c4000000-0000-4000-8000-000000000002', 'c4000000-0000-4000-8000-000000000001', 'Other site admin');
insert into public.workplace_policy_owner_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'Test owner');
insert into public.incident_types (id, customer_id, workplace_id, name) values
  ('c8000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'Fire evacuation'),
  ('c8000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'Unpublished procedure');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('c7000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000003', 'Site One Employee', 'site-one@example.test'),
  ('c7000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000004', 'Site Two Employee', 'site-two@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001'),
  ('c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000002', 'c6000000-0000-4000-8000-000000000002');
insert into public.device_installations
  (id, customer_id, employee_id, device_kind, platform, expo_push_token, active) values
  ('c9000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[site-one-device-a]', true),
  ('c9000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'employee_phone', 'android', 'ExponentPushToken[site-one-device-b]', true),
  ('c9000000-0000-4000-8000-000000000003', 'c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000002', 'employee_phone', 'android', 'ExponentPushToken[site-two-device]', true);

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select public.publish_workplace_policy(
  'c8000000-0000-4000-8000-000000000001', 'Use the east exit and meet at the courtyard.',
  '[{"name":"Courtyard","latitude":51.5,"longitude":-0.1,"radiusMeters":25}]'::jsonb
);
insert into pg_temp.test_incident_ids (id)
select public.declare_workplace_incident(
  'c6000000-0000-4000-8000-000000000001', 'c8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'c8000000-0000-4000-8000-000000000001' order by version desc limit 1)
);
select isnt((select id from pg_temp.test_incident_ids), null,
  'assigned administrator can declare using a published policy');
select is((select count(*)::integer from public.incidents
  where workplace_id = 'c6000000-0000-4000-8000-000000000001' and status = 'active'),
  1, 'declaration creates one active site incident');
select is((select count(*)::integer from public.incident_roster r
  join public.incidents i on i.id = r.incident_id
  where i.workplace_id = 'c6000000-0000-4000-8000-000000000001'),
  1, 'declaration snapshots the active site employee into the incident roster');
select is((select count(*)::integer from public.push_deliveries d
  join public.incidents i on i.id = d.incident_id
  where i.workplace_id = 'c6000000-0000-4000-8000-000000000001'
    and d.notification_kind = 'incident' and d.state = 'queued'),
  2, 'declaration queues every active registered site phone regardless of location availability');
select is((select count(*)::integer from public.push_deliveries d
  join public.incidents i on i.id = d.incident_id
  where d.device_installation_id = 'c9000000-0000-4000-8000-000000000003'),
  0, 'notification queue contains no cross-site device deliveries');
select is((select policy_snapshot ->> 'instructions' from public.incidents
  where workplace_id = 'c6000000-0000-4000-8000-000000000001'),
  'Use the east exit and meet at the courtyard.', 'incident stores exact published instructions as a snapshot');
select is((select policy_snapshot -> 'assemblyPoints' -> 0 ->> 'name' from public.incidents
  where workplace_id = 'c6000000-0000-4000-8000-000000000001'),
  'Courtyard', 'incident snapshot includes its assembly point configuration');
select is((select count(*)::integer from public.incident_events e
  join public.incidents i on i.id = e.incident_id
  where i.workplace_id = 'c6000000-0000-4000-8000-000000000001'
    and e.event_type = 'incident_declared'
    and e.actor_user_id = 'c4000000-0000-4000-8000-000000000001'),
  1, 'declaration appends an event with the authenticated actor');
select isnt(public.publish_workplace_policy(
  'c8000000-0000-4000-8000-000000000001', 'Use the west exit and meet at the garden.',
  '[{"name":"Garden","latitude":51.51,"longitude":-0.11,"radiusMeters":30}]'::jsonb
), null, 'policy owner can publish a later version');
select throws_ok($$select public.declare_workplace_incident(
  'c6000000-0000-4000-8000-000000000001', 'c8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'c8000000-0000-4000-8000-000000000001' order by version asc limit 1)
)$$, '40001', 'The published policy changed after review. Reload it and confirm the current version.',
  'declaration rejects a policy version that changed after manager confirmation');
select is((select policy_snapshot ->> 'version' from public.incidents
  where workplace_id = 'c6000000-0000-4000-8000-000000000001'),
  '1', 'later policy publication does not change the active incident snapshot');
reset role;
select throws_ok($$update public.incidents
  set policy_snapshot = jsonb_set(policy_snapshot, '{instructions}', '"rewritten"')
  where workplace_id = 'c6000000-0000-4000-8000-000000000001'$$,
  '23514', 'Incident procedure snapshots and identity are immutable.',
  'database prevents rewriting an incident policy snapshot');

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select throws_ok($$select public.declare_workplace_incident(
  'c6000000-0000-4000-8000-000000000001', 'c8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'c8000000-0000-4000-8000-000000000001' order by version desc limit 1)
)$$, '42501', 'Administrator is not assigned to this workplace.',
  'administrator cannot declare for an unassigned site');
reset role;

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.declare_workplace_incident(
  'c6000000-0000-4000-8000-000000000001', 'c8000000-0000-4000-8000-000000000002',
  'c8000000-0000-4000-8000-000000000099'
)$$, '22023', 'No published policy exists for this incident type.',
  'incident cannot start without a published policy');
select throws_ok($$select public.declare_workplace_incident(
  'c6000000-0000-4000-8000-000000000001', 'c8000000-0000-4000-8000-000000000001',
  (select id from public.incident_protocol_versions where incident_type_id = 'c8000000-0000-4000-8000-000000000001' order by version desc limit 1)
)$$, '23505', 'An active incident already exists for this workplace.',
  'duplicate active site incident is rejected');
reset role;

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.get_my_active_incidents() -> 0 ->> 'protocol',
  'Use the east exit and meet at the courtyard.',
  'employee can retrieve the active incident policy for their own roster entry');
select is(public.get_my_active_incidents() -> 0 ->> 'policyVersion', '1',
  'employee sees the version saved at declaration after a later publication');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 5, now()) ->> 'status',
  'acknowledgement_required', 'Report safe requires an employee acknowledgement');
select isnt(public.acknowledge_my_incident((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001'), null,
  'employee can acknowledge without location data');
reset role;
select is((select response_status from public.incident_roster r
  join public.incidents i on i.id = r.incident_id
  where i.workplace_id = 'c6000000-0000-4000-8000-000000000001'),
  'acknowledged', 'acknowledgement updates the employee response state');
set local role authenticated;
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 5, now() - interval '16 seconds') ->> 'status',
  'location_stale', 'a stale fix cannot record safety');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 'NaN', now()) ->> 'status',
  'location_uncertain', 'non-finite accuracy cannot record safety');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 100, now()) ->> 'status',
  'outside_or_uncertain', 'accuracy bounds must fit inside the assembly area');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.51, -0.11, 5, now()) ->> 'status',
  'outside_or_uncertain', 'a newly published assembly area does not replace the incident snapshot');
select throws_ok($$select public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000003', 51.5, -0.1, 5, now())$$,
  '42501', 'This phone is not registered to the incident employee.', 'another employee phone cannot report safety');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.50001, -0.10001, 5, now()) ->> 'status',
  'accepted', 'an acknowledged employee can report safe inside the saved assembly area');
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.50001, -0.10001, 5, now()) ->> 'status',
  'already_reported', 'repeating an accepted report is idempotent');
select ok((public.get_my_active_incidents() -> 0 ->> 'employeeReportedSafeAt') is not null,
  'the employee can restore accepted Report safe state after reopening the app');
reset role;
select is((select count(*)::integer from public.incident_events
  where incident_id = (select id from pg_temp.test_incident_ids) and event_type = 'employee_reported_safe'
    and details = jsonb_build_object('captured_at', now(), 'accuracy_meters', 5, 'assembly_area_index', 0,
      'validation_rule', 'assembly_circle_v1', 'result', 'inside')),
  1, 'only the approved evidence fields are persisted in the accepted audit event');
select is((select count(*)::integer from public.location_observations l
  join public.incident_roster r on r.id = l.incident_roster_id where r.incident_id = (select id from pg_temp.test_incident_ids)),
  0, 'Report safe stores no precise location observation');
select is((select safety_status from public.incident_roster where incident_id = (select id from pg_temp.test_incident_ids)),
  'employee_reported_safe', 'the accepted result updates roster accountability');
set local role authenticated;
select public.acknowledge_my_incident((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001');
reset role;
select is((select count(*)::integer from public.incident_events e
  where e.incident_id = (select id from pg_temp.test_incident_ids)
    and e.event_type = 'employee_acknowledged'),
  1, 'repeated acknowledgement does not create duplicate history events');
set local role authenticated;
select throws_ok($$select public.acknowledge_my_incident((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000003')$$,
  '42501', 'This phone is not registered to the incident employee.',
  'employee cannot acknowledge from another employee phone');
reset role;

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select throws_ok($$select public.acknowledge_my_incident((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001')$$,
  '42501', 'This active incident is not assigned to the employee.',
  'employee cannot retrieve or acknowledge an incident outside their roster');
select throws_ok($$select public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 5, now())$$,
  '42501', 'This incident is not assigned to the employee.', 'another employee cannot report against this roster');
select ok(not has_function_privilege('anon',
  'public.report_my_incident_safe(uuid,uuid,double precision,double precision,double precision,timestamptz)', 'execute'),
  'anonymous clients cannot report safety');
reset role;

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select public.record_manager_accountability((select id from pg_temp.test_incident_ids),
  (select employee_id from public.incident_roster where incident_id = (select id from pg_temp.test_incident_ids)),
  'manager_marked_safe', 'Confirmed by test floor warden');
reset role;
select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 5, now()) ->> 'status',
  'manager_outcome_recorded', 'employee reports cannot overwrite manager accountability');
reset role;
select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(public.end_workplace_incident((select id from pg_temp.test_incident_ids),
  'resolved', 'Confirmed by test floor warden', true), true, 'the incident resolves through the existing terminal guard');
reset role;
select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.report_my_incident_safe((select id from pg_temp.test_incident_ids),
  'c9000000-0000-4000-8000-000000000001', 51.5, -0.1, 5, now()) ->> 'status',
  'incident_not_active', 'a terminal incident never accepts another employee report');
reset role;

select * from finish();
rollback;

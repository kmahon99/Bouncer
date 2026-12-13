begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

select ok(not has_function_privilege('anon', 'public.get_site_workstation_check_ins(uuid)', 'execute'),
  'anonymous callers cannot read check-in data');
select ok(not has_function_privilege('authenticated', 'public.check_workstation_incidents(text)', 'execute'),
  'employee and manager sessions cannot call the workstation credential RPC directly');

insert into auth.users (id, email) values
  ('e4000000-0000-4000-8000-000000000001', 'credential-employee@example.test'),
  ('e4000000-0000-4000-8000-000000000002', 'credential-pending@example.test'),
  ('e4000000-0000-4000-8000-000000000003', 'credential-admin@example.test');
insert into public.customers (id, name, slug) values
  ('e5000000-0000-4000-8000-000000000001', 'Credential Customer', 'credential-customer');
insert into public.workplaces (id, customer_id, name) values
  ('e6000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'Credential Site A'),
  ('e6000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000001', 'Credential Site B');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'employee'),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', 'employee'),
  ('e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003', 'admin');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('e7000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', 'Credential Employee', 'credential-employee@example.test'),
  ('e7000000-0000-4000-8000-000000000002', 'e5000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', 'Pending Employee', 'credential-pending@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001'),
  ('e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000002'),
  ('e5000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000002', 'e6000000-0000-4000-8000-000000000001');
insert into public.workplace_admin_assignments (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('e5000000-0000-4000-8000-000000000001', 'e6000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000003', 'e4000000-0000-4000-8000-000000000003', 'Credential test');

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.approved_request_id', 'e8000000-0000-4000-8000-000000000001', true);
select set_config('test.approved_installation_id', public.register_employee_workstation(
  'Credential laptop A', current_setting('test.approved_request_id')::uuid)::text, true);
select set_config('test.pending_request_id', 'e8000000-0000-4000-8000-000000000002', true);
select set_config('test.pending_installation_id', public.register_employee_workstation(
  'Credential laptop B', current_setting('test.pending_request_id')::uuid)::text, true);
reset role;

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select public.review_workstation_enrollment(current_setting('test.approved_installation_id')::uuid,
  'e6000000-0000-4000-8000-000000000001', 'approved', 'Verified for credential tests');
reset role;

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.initial_credential',
  (public.issue_employee_workstation_credential(current_setting('test.approved_request_id')::uuid)->>'credential'), true);
select ok(current_setting('test.initial_credential') like 'bwc1_%', 'issued credential has a versioned prefix');
select is(length(current_setting('test.initial_credential')), 69, 'credential contains 256 random bits encoded as hex');
select is((public.issue_employee_workstation_credential(current_setting('test.approved_request_id')::uuid)->>'state'),
  'already_issued', 'repeated issuance does not rotate or reveal the existing credential');
select is((public.issue_employee_workstation_credential(current_setting('test.pending_request_id')::uuid)->>'state'),
  'not_eligible', 'a pending workstation cannot receive a credential');
reset role;
select is((select count(*)::integer from public.workstation_device_credentials
  where installation_id = current_setting('test.approved_installation_id')::uuid),
  1, 'only one credential record exists for the installation');
select ok((select credential_hash <> current_setting('test.initial_credential')
  from public.workstation_device_credentials
  where installation_id = current_setting('test.approved_installation_id')::uuid),
  'the raw credential is not stored');
select is((select count(*)::integer from public.workstation_credential_events
  where installation_id = current_setting('test.approved_installation_id')::uuid and event_type = 'issued'),
  1, 'credential issuance is audited');

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select ok((select last_checked_in_at is null from public.get_site_workstation_check_ins('e6000000-0000-4000-8000-000000000001')
  where installation_id = current_setting('test.approved_installation_id')::uuid),
  'an enrollment timestamp does not count as an authenticated check-in');
select throws_ok($$select public.get_site_workstation_check_ins('e6000000-0000-4000-8000-000000000002')$$,
  '42501', 'Administrator is not assigned to this workplace.', 'an unassigned site cannot be queried');
reset role;

select set_config('test.initial_hash', encode(extensions.digest(current_setting('test.initial_credential'), 'sha256'), 'hex'), true);
reset role;
set local role service_role;
select is((public.check_workstation_credential(current_setting('test.initial_hash'))->>'state'),
  'active', 'the server accepts a valid installation credential');
select ok((public.check_workstation_credential(repeat('0', 64)) is null),
  'an unknown credential is rejected without installation details');
reset role;
set local role authenticated;
select is((select last_checked_in_at from public.get_site_workstation_check_ins('e6000000-0000-4000-8000-000000000001')
  where installation_id = current_setting('test.approved_installation_id')::uuid),
  now(), 'assigned administrators see the authenticated check-in for the approved installation');
reset role;

select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.rotated_credential',
  (public.issue_employee_workstation_credential(current_setting('test.approved_request_id')::uuid, true)->>'credential'), true);
select ok(current_setting('test.rotated_credential') <> current_setting('test.initial_credential'),
  'an explicit rotation returns a new credential');
select set_config('test.rotated_hash', encode(extensions.digest(current_setting('test.rotated_credential'), 'sha256'), 'hex'), true);
reset role;
select set_config('request.jwt.claim.sub', 'e4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select ok((select last_checked_in_at is null from public.get_site_workstation_check_ins('e6000000-0000-4000-8000-000000000001')
  where installation_id = current_setting('test.approved_installation_id')::uuid),
  'rotating the credential leaves its check-in unknown until the replacement authenticates');
reset role;
set local role service_role;
select ok(public.check_workstation_credential(current_setting('test.initial_hash')) is null,
  'the old credential stops authenticating after rotation');
select is((public.check_workstation_credential(current_setting('test.rotated_hash'))->>'state'),
  'active', 'the replacement credential authenticates');
reset role;

with types as (
  insert into public.incident_types(customer_id, workplace_id, name)
  select customer_id, id, 'Synthetic fire drill' from public.workplaces
  where customer_id = 'e5000000-0000-4000-8000-000000000001'
  returning customer_id, workplace_id, id
), versions as (
  insert into public.incident_protocol_versions(customer_id, workplace_id, incident_type_id, version, instructions)
  select customer_id, workplace_id, id, 1, 'Follow the synthetic drill instructions.' from types
  returning customer_id, workplace_id, incident_type_id, id
)
insert into public.incidents(customer_id, workplace_id, incident_type_id, protocol_version_id, policy_snapshot)
select customer_id, workplace_id, incident_type_id, id,
  '{"incidentTypeName":"Synthetic fire drill","instructions":"Follow the synthetic drill instructions."}'::jsonb
from versions;
set local role service_role;
select is((public.check_workstation_incidents(current_setting('test.rotated_hash'))->'active_incidents'->0->>'workplace_id'),
  'e6000000-0000-4000-8000-000000000001', 'credential receives instructions for the approved site');
select is(jsonb_array_length(public.check_workstation_incidents(current_setting('test.rotated_hash'))->'active_incidents'),
  1, 'an active incident at a pending site is excluded');
reset role;
update public.incidents set status = 'resolved', resolved_at = now()
where workplace_id = 'e6000000-0000-4000-8000-000000000001';
set local role service_role;
select is(public.check_workstation_incidents(current_setting('test.rotated_hash'))->'active_incidents',
  '[]'::jsonb, 'resolved instructions clear on a successful check-in while the pending site remains active');
reset role;

select * from finish();
rollback;

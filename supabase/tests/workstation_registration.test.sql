begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email) values
  ('b4000000-0000-4000-8000-000000000001', 'workstation-one@example.test'),
  ('b4000000-0000-4000-8000-000000000002', 'unlinked-workstation@example.test');
insert into public.customers (id, name, slug) values
  ('b5000000-0000-4000-8000-000000000001', 'Workstation Test Customer', 'workstation-test');
insert into public.workplaces (id, customer_id, name) values
  ('b6000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', 'Workstation Test Office');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'employee');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('b7000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'Workstation One', 'workstation-one@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('b5000000-0000-4000-8000-000000000001', 'b7000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000001');

select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.request_id', 'b8000000-0000-4000-8000-000000000001', true);
select set_config('test.workstation_id', public.register_employee_workstation(
    'Test company laptop', current_setting('test.request_id')::uuid)::text, true);
select ok(current_setting('test.workstation_id') is not null,
  'a linked employee can request workstation enrollment');
reset role;
select is((select count(*)::integer from public.device_installations
    where employee_id = 'b7000000-0000-4000-8000-000000000001'
      and device_kind = 'workstation' and platform = 'windows' and active
      and enrollment_status = 'pending'),
  1, 'a new workstation is pending and cannot be treated as approved');
select is((select count(*)::integer from public.device_installations
    where employee_id = 'b7000000-0000-4000-8000-000000000001'
      and device_kind = 'workstation' and expo_push_token is not null),
  0, 'workstation enrollment does not create a phone push token');
set local role authenticated;
select is(public.register_employee_workstation('Test company laptop', current_setting('test.request_id')::uuid)::text,
  current_setting('test.workstation_id'), 'retrying with the same request ID returns the same installation');
reset role;
select is((select count(*)::integer from public.workstation_enrollment_events
    where installation_id = current_setting('test.workstation_id')::uuid and event_type = 'requested'),
  1, 'an idempotent retry does not duplicate request audit events');
set local role authenticated;
select ok(public.register_employee_workstation('Replacement workstation',
    'b8000000-0000-4000-8000-000000000002') <> current_setting('test.workstation_id')::uuid,
  'a different request ID creates a distinct workstation registration');
reset role;

select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select throws_ok($$select public.register_employee_workstation(
    'Unlinked laptop', 'b8000000-0000-4000-8000-000000000004')$$,
  '42501', 'No active employee account is linked to this user.', 'an unlinked identity cannot enroll a workstation');
reset role;
select ok(not has_function_privilege('anon', 'public.register_employee_workstation(text,uuid)', 'EXECUTE'),
  'anonymous callers cannot request workstation enrollment');

select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.register_employee_workstation(repeat('x', 121), 'b8000000-0000-4000-8000-000000000003')$$,
  '22023', 'Device name must be 120 characters or fewer.', 'oversized workstation names are rejected');

select * from finish();
rollback;

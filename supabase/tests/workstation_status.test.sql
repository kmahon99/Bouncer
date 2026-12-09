begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, email) values
  ('d4000000-0000-4000-8000-000000000001', 'status-one@example.test'),
  ('d4000000-0000-4000-8000-000000000002', 'status-two@example.test'),
  ('d4000000-0000-4000-8000-000000000003', 'status-admin@example.test');
insert into public.customers (id, name, slug) values
  ('d5000000-0000-4000-8000-000000000001', 'Workstation Status Customer', 'workstation-status');
insert into public.workplaces (id, customer_id, name) values
  ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'Alpha Office'),
  ('d6000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', 'Beta Office');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'employee'),
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'employee'),
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000003', 'admin');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('d7000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'Status Employee One', 'status-one@example.test'),
  ('d7000000-0000-4000-8000-000000000002', 'd5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000002', 'Status Employee Two', 'status-two@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('d5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001'),
  ('d5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000002'),
  ('d5000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000002', 'd6000000-0000-4000-8000-000000000001');
insert into public.workplace_admin_assignments (
  customer_id, workplace_id, user_id, assigned_by, reason
) values (
  'd5000000-0000-4000-8000-000000000001', 'd6000000-0000-4000-8000-000000000001',
  'd4000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000003', 'Status test admin'
);

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.request_id', 'd8000000-0000-4000-8000-000000000001', true);
select set_config('test.installation_id', public.register_employee_workstation(
  'Status laptop', current_setting('test.request_id')::uuid)::text, true);
reset role;
select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.review_workstation_enrollment(current_setting('test.installation_id')::uuid,
  'd6000000-0000-4000-8000-000000000001', 'approved', 'Approved for test'),
  'approved', 'site admin can change the site review status');
reset role;
select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is((public.get_employee_workstation_enrollment(current_setting('test.request_id')::uuid)->>'installation_id'),
  current_setting('test.installation_id'), 'an employee can read their own workstation enrollment');
select is(jsonb_array_length(public.get_employee_workstation_enrollment(
  current_setting('test.request_id')::uuid)->'site_reviews'), 2,
  'the status response includes each assigned site review');
select is((public.get_employee_workstation_enrollment(current_setting('test.request_id')::uuid)
  ->'site_reviews'->0->>'workplace_name'), 'Alpha Office', 'site reviews have stable readable names');
select is((public.get_employee_workstation_enrollment(current_setting('test.request_id')::uuid)
  ->'site_reviews'->0->>'status'), 'approved', 'the employee sees the current decision for each site');
select ok(not (public.get_employee_workstation_enrollment(current_setting('test.request_id')::uuid)) ? 'review_reason',
  'the employee response does not expose admin review reasons');
reset role;

select set_config('request.jwt.claim.sub', 'd4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select ok(public.get_employee_workstation_enrollment(current_setting('test.request_id')::uuid) is null,
  'another employee cannot read the enrollment');
reset role;
select ok(not has_function_privilege('anon',
  'public.get_employee_workstation_enrollment(uuid)', 'EXECUTE'),
  'anonymous callers cannot read workstation enrollment status');

select * from finish();
rollback;

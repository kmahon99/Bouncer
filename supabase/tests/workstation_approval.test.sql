begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values
  ('c4000000-0000-4000-8000-000000000001', 'workstation-employee@example.test'),
  ('c4000000-0000-4000-8000-000000000002', 'site-a-admin@example.test'),
  ('c4000000-0000-4000-8000-000000000003', 'site-b-admin@example.test');
insert into public.customers (id, name, slug) values
  ('c5000000-0000-4000-8000-000000000001', 'Workstation Approval Customer', 'workstation-approval');
insert into public.workplaces (id, customer_id, name) values
  ('c6000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'Approval Site A'),
  ('c6000000-0000-4000-8000-000000000002', 'c5000000-0000-4000-8000-000000000001', 'Approval Site B');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'employee'),
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000002', 'admin'),
  ('c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000003', 'admin');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('c7000000-0000-4000-8000-000000000001', 'c5000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000001', 'Workstation Employee', 'workstation-employee@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001'),
  ('c5000000-0000-4000-8000-000000000001', 'c7000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000002');
insert into public.workplace_admin_assignments (
  customer_id, workplace_id, user_id, assigned_by, reason
) values
  ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000001', 'c4000000-0000-4000-8000-000000000002', 'c4000000-0000-4000-8000-000000000002', 'Test site admin'),
  ('c5000000-0000-4000-8000-000000000001', 'c6000000-0000-4000-8000-000000000002', 'c4000000-0000-4000-8000-000000000003', 'c4000000-0000-4000-8000-000000000003', 'Test site admin');

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select set_config('test.workstation_id', public.register_employee_workstation(
    'Two-site laptop', 'c8000000-0000-4000-8000-000000000001')::text, true);
reset role;
select is((select count(*)::integer from public.workstation_site_enrollments
    where installation_id = current_setting('test.workstation_id')::uuid and status = 'pending'),
  2, 'registration requests approval separately at each assigned site');

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(public.review_workstation_enrollment(
    current_setting('test.workstation_id')::uuid,
    'c6000000-0000-4000-8000-000000000001', 'approved', 'Company asset verified'),
  'approved', 'an admin assigned to the site can approve its pending workstation');
select is(public.review_workstation_enrollment(
    current_setting('test.workstation_id')::uuid,
    'c6000000-0000-4000-8000-000000000001', 'approved', 'Company asset verified'),
  'approved', 'repeating the same approval is idempotent');
select is((select count(*)::integer from public.workstation_site_enrollments
    where installation_id = current_setting('test.workstation_id')::uuid),
  1, 'site admins can see only the enrollment request for their assigned site');
select throws_ok($$select public.review_workstation_enrollment(
    current_setting('test.workstation_id')::uuid,
    'c6000000-0000-4000-8000-000000000002', 'approved', 'Wrong site')$$,
  '42501', 'Only an admin assigned to this workplace may review workstation enrollment.',
  'a site admin cannot approve an enrollment for another site');
select throws_ok($$select public.review_workstation_enrollment(
    current_setting('test.workstation_id')::uuid,
    'c6000000-0000-4000-8000-000000000001', 'approved', ' ')$$,
  '22023', 'A non-empty review reason of 500 characters or fewer is required.',
  'review decisions require a reason');
reset role;

select is((select status from public.workstation_site_enrollments
    where installation_id = current_setting('test.workstation_id')::uuid
      and workplace_id = 'c6000000-0000-4000-8000-000000000002'),
  'pending', 'approval for one site does not approve another site');
select is((select count(*)::integer from public.workstation_enrollment_events
    where installation_id = current_setting('test.workstation_id')::uuid
      and workplace_id = 'c6000000-0000-4000-8000-000000000001' and event_type = 'approved'),
  1, 'an idempotent decision produces only one approval audit event');
select is((select enrollment_status from public.device_installations
    where id = current_setting('test.workstation_id')::uuid),
  'approved', 'the installation is globally approved after its first site approval');

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is((select count(*)::integer from public.workstation_site_enrollments
    where installation_id = current_setting('test.workstation_id')::uuid),
  0, 'employees cannot read the site-admin review queue');
reset role;
select ok(not has_table_privilege('authenticated', 'public.workstation_site_enrollments', 'UPDATE'),
  'authenticated clients cannot directly modify review decisions');

select set_config('request.jwt.claim.sub', 'c4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.review_workstation_enrollment(
    current_setting('test.workstation_id')::uuid,
    'c6000000-0000-4000-8000-000000000002', 'rejected', 'Asset not verified'),
  'rejected', 'a site admin can reject a workstation for their assigned site');
reset role;
select is((select status from public.workstation_site_enrollments
    where installation_id = current_setting('test.workstation_id')::uuid
      and workplace_id = 'c6000000-0000-4000-8000-000000000002'),
  'rejected', 'rejection is stored only for the reviewed site');

select * from finish();
rollback;

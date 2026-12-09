begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

insert into auth.users (id, email) values
  ('94000000-0000-4000-8000-000000000001', 'admin-one@example.test'),
  ('94000000-0000-4000-8000-000000000002', 'admin-two@example.test'),
  ('94000000-0000-4000-8000-000000000003', 'employee@example.test'),
  ('94000000-0000-4000-8000-000000000004', 'other-tenant-admin@example.test');

insert into public.customers (id, name, slug) values
  ('95000000-0000-4000-8000-000000000001', 'Authorization Customer One', 'authorization-customer-one'),
  ('95000000-0000-4000-8000-000000000002', 'Authorization Customer Two', 'authorization-customer-two');

insert into public.workplaces (id, customer_id, name) values
  ('96000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000001', 'Site One'),
  ('96000000-0000-4000-8000-000000000002', '95000000-0000-4000-8000-000000000001', 'Site Two'),
  ('96000000-0000-4000-8000-000000000003', '95000000-0000-4000-8000-000000000002', 'Other Tenant Site');

insert into public.customer_memberships (customer_id, user_id, role) values
  ('95000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', 'admin'),
  ('95000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000002', 'admin'),
  ('95000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000003', 'employee'),
  ('95000000-0000-4000-8000-000000000002', '94000000-0000-4000-8000-000000000004', 'admin');

insert into public.employees (id, customer_id, full_name, work_email, auth_user_id) values
  ('97000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000001', 'Site One Employee', 'site-one-employee@example.test', '94000000-0000-4000-8000-000000000003'),
  ('97000000-0000-4000-8000-000000000002', '95000000-0000-4000-8000-000000000001', 'Site Two Employee', 'site-two-employee@example.test', null);

insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('95000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001'),
  ('95000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000002', '96000000-0000-4000-8000-000000000002');

insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', 'Test site-one scope'),
  ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000002', '94000000-0000-4000-8000-000000000002', '94000000-0000-4000-8000-000000000001', 'Test site-two scope'),
  ('95000000-0000-4000-8000-000000000002', '96000000-0000-4000-8000-000000000003', '94000000-0000-4000-8000-000000000004', '94000000-0000-4000-8000-000000000004', 'Test other-tenant scope');

select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000001'), true, 'admin can manage an assigned site');
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000002'), false, 'admin cannot manage an unassigned site in the same tenant');
select is((select count(*) from public.workplaces), 1::bigint, 'RLS returns only assigned workplaces');
select is((select count(*) from public.employees), 1::bigint, 'RLS returns only employees assigned to the admin site');
select is((select count(*) from public.customer_memberships where customer_id = '95000000-0000-4000-8000-000000000001'), 2::bigint, 'membership RLS hides users assigned only to another site');
select is(public.can_manage_incidents('95000000-0000-4000-8000-000000000001'), true, 'legacy manager predicate is constrained to an assigned site');

reset role;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000002'), true, 'second admin can manage their assigned site');
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000001'), false, 'second admin cannot cross the site boundary');
select is((select count(*) from public.workplaces), 1::bigint, 'second admin receives only their assigned workplace');

reset role;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000001'), false, 'employee membership does not grant admin scope');
select is((select count(*) from public.workplaces), 0::bigint, 'employee cannot read the admin workplace roster');
select is(public.can_manage_incidents('95000000-0000-4000-8000-000000000001'), false, 'employee cannot manage incidents');

reset role;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000004', true);
set local role authenticated;
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000003'), true, 'other-tenant admin can manage their assigned site');
select is(public.can_manage_workplace('96000000-0000-4000-8000-000000000001'), false, 'other-tenant admin cannot cross tenant boundaries');

reset role;
select ok(not has_function_privilege('anon', 'public.can_manage_workplace(uuid)', 'EXECUTE'), 'anonymous clients cannot call the site authorization helper');
select ok(not has_table_privilege('authenticated', 'public.incidents', 'INSERT'), 'authenticated clients cannot write incidents directly');
select ok(not has_table_privilege('anon', 'public.incidents', 'SELECT'), 'anonymous clients cannot read incident data');

select throws_ok($$
  insert into public.workplace_admin_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001',
     '94000000-0000-4000-8000-000000000003', '94000000-0000-4000-8000-000000000001', 'Employee must not be admin')
$$, '23514', null, 'employee cannot be assigned site administrator access');
select throws_ok($$
  insert into public.workplace_admin_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001',
     '94000000-0000-4000-8000-000000000002', '94000000-0000-4000-8000-000000000002', 'Cross-site self-assignment')
$$, '23514', null, 'an admin assigned to another site cannot grant themselves access here');
select throws_ok($$
  insert into public.workplace_admin_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000003',
     '94000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', 'Cross-tenant admin assignment')
$$, '23514', null, 'cross-tenant admin site assignment is rejected');
select throws_ok($$
  insert into public.workplace_admin_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('95000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-000000000001',
     '94000000-0000-4000-8000-000000000001', '94000000-0000-4000-8000-000000000001', 'Duplicate active assignment')
$$, '23505', null, 'a site admin cannot be assigned twice while already active');
select throws_ok($$
  update public.customer_memberships set role = 'employee'
  where customer_id = '95000000-0000-4000-8000-000000000001'
    and user_id = '94000000-0000-4000-8000-000000000001'
$$, '23514', null, 'assigned site administrator cannot be demoted before revocation');

select * from finish();
rollback;

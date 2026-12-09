begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values
  ('90000000-0000-4000-8000-000000000001', 'admin@example.test'),
  ('90000000-0000-4000-8000-000000000002', 'policy-owner@example.test'),
  ('90000000-0000-4000-8000-000000000003', 'employee@example.test'),
  ('90000000-0000-4000-8000-000000000004', 'support@example.test');

insert into public.customers (id, name, slug) values
  ('91000000-0000-4000-8000-000000000001', 'Test Company One', 'test-company-one'),
  ('91000000-0000-4000-8000-000000000002', 'Test Company Two', 'test-company-two');

insert into public.workplaces (id, customer_id, name) values
  ('92000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', 'Office One'),
  ('92000000-0000-4000-8000-000000000002', '91000000-0000-4000-8000-000000000002', 'Office Two');

insert into public.employees (id, customer_id, full_name, work_email) values
  ('93000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', 'Synthetic Employee', 'employee@example.test');

insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies) values
  ('91000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 'admin', false),
  ('91000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000002', 'admin', true),
  ('91000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000003', 'employee', false);

insert into public.support_identities (user_id)
values ('90000000-0000-4000-8000-000000000004');

select has_table('public', 'workplace_policy_owner_assignments', 'site policy owners are modeled separately');
select has_table('public', 'support_identities', 'support identities are outside customer memberships');
select throws_ok($$
  insert into public.employee_workplaces (customer_id, employee_id, workplace_id)
  values ('91000000-0000-4000-8000-000000000001', '93000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000002')
$$, '23503', null, 'an employee cannot be linked to a workplace in another customer');
select is_empty($$
  select 1 from public.customer_memberships
  where user_id = '90000000-0000-4000-8000-000000000004'
$$, 'support users are not represented as customer members');
select throws_ok($$
  insert into public.customer_memberships (customer_id, user_id, role)
  values ('91000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000004', 'incident_manager')
$$, '23514', null, 'the legacy incident_manager role is replaced by the single admin role');
select throws_ok($$
  insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies)
  values ('91000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000003', 'employee', true)
$$, '23514', null, 'employees cannot receive policy publication permission');
select throws_ok($$
  insert into public.workplace_policy_owner_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001',
     '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'Unscoped policy owner')
$$, '23514', null, 'policy publisher must also be assigned to manage the workplace');
insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 'Initial site admin'),
  ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'Policy publisher site access');
select lives_ok($$
  insert into public.workplace_policy_owner_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001',
     '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'Initial designation')
$$, 'a policy-enabled admin can be designated for the site');
select throws_ok($$
  update public.workplace_admin_assignments
  set revoked_by = '90000000-0000-4000-8000-000000000001',
      revoked_at = now(),
      revocation_reason = 'Attempted removal while policy ownership is active'
  where customer_id = '91000000-0000-4000-8000-000000000001'
    and workplace_id = '92000000-0000-4000-8000-000000000001'
    and user_id = '90000000-0000-4000-8000-000000000002'
    and revoked_at is null
$$, '23514', null, 'active policy owner must keep site-admin access until ownership is transferred');
select throws_ok($$
  insert into public.workplace_policy_owner_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001',
     '90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 'Unauthorized designation')
$$, '23514', null, 'an admin without policy publication permission cannot own the site policy');
select throws_ok($$
  insert into public.workplace_policy_owner_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000002',
     '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'Cross-tenant designation')
$$, '23514', null, 'a customer admin cannot own another customer site policy');
select throws_ok($$
  insert into public.workplace_policy_owner_assignments
    (customer_id, workplace_id, user_id, assigned_by, reason)
  values
    ('91000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001',
     '90000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'Duplicate designation')
$$, '23505', null, 'a workplace has no more than one active policy owner');
select throws_ok($$
  update public.customer_memberships
  set can_publish_policies = false
  where customer_id = '91000000-0000-4000-8000-000000000001'
    and user_id = '90000000-0000-4000-8000-000000000002'
$$, '23514', null, 'publication permission cannot be revoked while the user owns an active site policy');

select * from finish();
rollback;

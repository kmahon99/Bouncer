begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (id, email) values
  ('b4000000-0000-4000-8000-000000000001', 'policy-publisher@example.test'),
  ('b4000000-0000-4000-8000-000000000002', 'site-admin@example.test');
insert into public.customers (id, name, slug) values
  ('b5000000-0000-4000-8000-000000000001', 'Policy Test Customer', 'policy-test');
insert into public.workplaces (id, customer_id, name) values
  ('b6000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', 'Policy Test Office');
insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies) values
  ('b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'admin', true),
  ('b5000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000002', 'admin', false);
insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('b5000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'Test policy publisher site access'),
  ('b5000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000002', 'b4000000-0000-4000-8000-000000000001', 'Test site admin access');
insert into public.workplace_policy_owner_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason) values
  ('b5000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000001', 'Test site policy owner');
insert into public.incident_types (id, customer_id, workplace_id, name) values
  ('b8000000-0000-4000-8000-000000000001', 'b5000000-0000-4000-8000-000000000001', 'b6000000-0000-4000-8000-000000000001', 'Fire evacuation');

select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok(public.publish_workplace_policy(
  'b8000000-0000-4000-8000-000000000001',
  'Leave using the nearest safe exit and meet at the assembly point.',
  '[{"name":"North car park","latitude":51.5,"longitude":-0.1,"radiusMeters":20}]'::jsonb
) is not null, 'the designated site policy owner can publish a valid fire evacuation version');
select is((select count(*)::integer from public.incident_protocol_versions
  where incident_type_id = 'b8000000-0000-4000-8000-000000000001' and published_at is not null),
  1, 'publication creates a versioned published procedure');
select is((select count(*)::integer from public.workplace_policy_events
  where workplace_id = 'b6000000-0000-4000-8000-000000000001' and event_type = 'policy_published'),
  1, 'policy publication creates a site-scoped audit event');
reset role;
select throws_ok($$
  update public.incident_protocol_versions
  set instructions = 'Changed after publication'
  where incident_type_id = 'b8000000-0000-4000-8000-000000000001'
$$, '23514', 'Published policy versions are immutable.', 'published procedure history cannot be edited');

select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select throws_ok($$select public.publish_workplace_policy(
  'b8000000-0000-4000-8000-000000000001',
  'Instructions',
  '[{"name":"Assembly","latitude":51.5,"longitude":-0.1,"radiusMeters":20}]'::jsonb
)$$, '42501', 'Only the designated workplace policy owner may publish a policy.',
  'site admin without policy ownership cannot publish');

reset role;
select set_config('request.jwt.claim.sub', 'b4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select throws_ok($$select public.publish_workplace_policy(
  'b8000000-0000-4000-8000-000000000001',
  'Instructions',
  '[{"name":"Assembly","latitude":91,"longitude":-0.1,"radiusMeters":20}]'::jsonb
)$$, '22023', 'Each assembly point must have a name, valid coordinates, and positive radius.',
  'invalid coordinates cannot be published');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

insert into auth.users (id, email) values
  ('a4000000-0000-4000-8000-000000000001', 'device-one@example.test'),
  ('a4000000-0000-4000-8000-000000000002', 'device-two@example.test'),
  ('a4000000-0000-4000-8000-000000000003', 'unlinked@example.test');
insert into public.customers (id, name, slug) values
  ('a5000000-0000-4000-8000-000000000001', 'Device Test Customer', 'device-test');
insert into public.workplaces (id, customer_id, name) values
  ('a6000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'Device Test Office');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'employee'),
  ('a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'employee');
insert into public.employees (id, customer_id, auth_user_id, full_name, work_email) values
  ('a7000000-0000-4000-8000-000000000001', 'a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001', 'Device One', 'device-one@example.test'),
  ('a7000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', 'Device Two', 'device-two@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('a5000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000001', 'a6000000-0000-4000-8000-000000000001'),
  ('a5000000-0000-4000-8000-000000000001', 'a7000000-0000-4000-8000-000000000002', 'a6000000-0000-4000-8000-000000000001');

select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok(public.register_employee_device('ExponentPushToken[device-one-token]', 'Test phone', 'android') is not null,
  'a linked, active employee can register an Android push device');
reset role;
select is((select enrollment_status from public.device_installations
    where employee_id = 'a7000000-0000-4000-8000-000000000001'
      and expo_push_token = 'ExponentPushToken[device-one-token]'),
  'approved', 'Android phone registration remains approved by its existing account-linking flow');
select is((select count(*)::integer from public.device_installations where employee_id = 'a7000000-0000-4000-8000-000000000001' and active),
  1, 'the registered installation belongs to the linked employee');
select set_config('test.phone_id', (select id::text from public.device_installations
  where expo_push_token = 'ExponentPushToken[device-one-token]'), true);
select ok(not has_function_privilege('anon', 'public.report_android_notification_permission(uuid,boolean)', 'EXECUTE'),
  'anonymous callers cannot report permission');
set local role authenticated;
select ok(public.report_android_notification_permission(current_setting('test.phone_id')::uuid, false),
  'the employee can report disabled permission for their registered phone');
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000002', true);
select is(public.report_android_notification_permission(current_setting('test.phone_id')::uuid, true), false,
  'another employee cannot overwrite permission evidence');
reset role;
select ok((select notification_permission_granted = false and notification_permission_checked_at is not null
  from public.device_installations where id = current_setting('test.phone_id')::uuid),
  'permission evidence has a server timestamp independent of registration');
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok(public.register_employee_device('ExponentPushToken[device-one-token]', 'Updated phone name', 'android') is not null,
  'the same employee can safely register the same token again');
reset role;
select is((select count(*)::integer from public.device_installations where employee_id = 'a7000000-0000-4000-8000-000000000001' and active),
  1, 'repeated registration remains idempotent');
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select throws_ok($$select public.register_employee_device('ExponentPushToken[device-one-token]', 'Other phone', 'android')$$,
  '23505', 'Push token is already registered to another employee.', 'another employee cannot take over an active push registration');

select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
select ok(public.unregister_employee_device('ExponentPushToken[device-one-token]'),
  'a linked employee can revoke their own phone registration');
reset role;
select is((select count(*)::integer from public.device_installations where employee_id = 'a7000000-0000-4000-8000-000000000001' and active),
  0, 'revocation disables the token for future incident delivery');
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select ok(not has_function_privilege('anon', 'public.register_employee_device(text,text,text)', 'EXECUTE'),
  'anonymous callers cannot register employee devices');

reset role;
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000002', true);
set local role authenticated;
select ok(public.register_employee_device('ExponentPushToken[device-one-token]', 'Same phone after sign-out', 'android') is not null,
  'a different employee can register the phone after the original owner signs out');

reset role;
select is((select employee_id from public.device_installations where expo_push_token = 'ExponentPushToken[device-one-token]'),
  'a7000000-0000-4000-8000-000000000002'::uuid, 'the token belongs only to the new employee registration');
select is((select count(*)::integer from public.device_installations
    where employee_id = 'a7000000-0000-4000-8000-000000000001' and not active and expo_push_token is null),
  1, 'the old installation remains in history without the released token');
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000001', true);
set local role authenticated;
select is(public.unregister_employee_device('ExponentPushToken[device-one-token]'), false,
  'the previous employee cannot revoke the new registration');

reset role;
select set_config('request.jwt.claim.sub', 'a4000000-0000-4000-8000-000000000003', true);
set local role authenticated;
select throws_ok($$select public.register_employee_device('ExponentPushToken[unlinked-token]', null, 'android')$$,
  '42501', 'No active employee account is linked to this user.', 'an unlinked account cannot register a device');

select * from finish();
rollback;

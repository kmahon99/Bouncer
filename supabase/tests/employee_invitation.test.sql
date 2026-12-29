begin;
create extension if not exists pgtap with schema extensions;
select plan(58);

insert into auth.users (id, email, email_confirmed_at) values
  ('41000000-0000-4000-8000-000000000001', 'invite-admin@example.test', now()),
  ('41000000-0000-4000-8000-000000000002', 'invite-employee@example.test', now()),
  ('41000000-0000-4000-8000-000000000003', 'invite-other@example.test', now()),
  ('41000000-0000-4000-8000-000000000004', 'new@example.test', now());
insert into public.customers (id, name, slug) values
  ('42000000-0000-4000-8000-000000000001', 'Invitation test', 'invitation-test');
insert into public.workplaces (id, customer_id, name) values
  ('43000000-0000-4000-8000-000000000001', '42000000-0000-4000-8000-000000000001', 'Assigned office'),
  ('43000000-0000-4000-8000-000000000002', '42000000-0000-4000-8000-000000000001', 'Other office');
insert into public.customer_memberships (customer_id, user_id, role) values
  ('42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001', 'admin');
insert into public.workplace_admin_assignments (customer_id, workplace_id, user_id, assigned_by, reason)
values ('42000000-0000-4000-8000-000000000001', '43000000-0000-4000-8000-000000000001',
  '41000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001', 'Test');
insert into public.employees (id, customer_id, full_name, work_email) values
  ('44000000-0000-4000-8000-000000000001', '42000000-0000-4000-8000-000000000001', 'Invite employee', 'invite-employee@example.test');
insert into public.employee_workplaces (customer_id, employee_id, workplace_id) values
  ('42000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001', '43000000-0000-4000-8000-000000000001');

select ok(not has_function_privilege('anon', 'public.accept_employee_invitation(uuid)', 'EXECUTE'), 'anonymous acceptance is forbidden');
select ok(not has_table_privilege('authenticated', 'public.employee_invitations', 'SELECT'), 'clients cannot read invitation records directly');

set local role authenticated;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000001', true);
select throws_ok($$select public.issue_employee_invitation('43000000-0000-4000-8000-000000000002', '44000000-0000-4000-8000-000000000001')$$,
  '42501', 'Workplace administrator access is required.', 'unassigned site is rejected');
select throws_ok($$select public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000002')$$,
  '42501', 'Workplace administrator access is required.', 'unassigned onboarding status is rejected');
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')),
  'not_invited', 'an unlinked employee starts with no invitation');
do $$
declare
  payload jsonb;
begin
  payload := public.prepare_employee_invitation_email(
    '43000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001');
  perform set_config('test.invite', payload ->> 'token', true);
  perform set_config('test.invited_email', payload ->> 'email', true);
end;
$$;
select is(current_setting('test.invited_email'), 'invite-employee@example.test',
  'email recipient comes from the authorized roster record');
set local role anon;
select ok(public.is_employee_invitation_pending(current_setting('test.invite')::uuid),
  'a valid invitation can be checked before account setup');
select is(public.is_employee_invitation_pending('12345678-1234-4234-8234-123456789012'), false,
  'an unknown token yields only a negative result');
set local role authenticated;
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')),
  'awaiting_acceptance', 'issued invitation is awaiting acceptance');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000003', true);
select throws_ok($$select public.accept_employee_invitation(current_setting('test.invite')::uuid)$$,
  '42501', 'Invitation cannot be accepted.', 'different verified email is rejected');

reset role;
update public.employee_invitations set issued_at = now() - interval '2 days', expires_at = now() - interval '1 day';
set local role anon;
select is(public.is_employee_invitation_pending(current_setting('test.invite')::uuid), false,
  'an expired link fails the preflight');
set local role authenticated;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000001', true);
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')),
  'expired', 'manager can identify an expired invitation');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.accept_employee_invitation(current_setting('test.invite')::uuid)$$,
  '42501', 'Invitation cannot be accepted.', 'expired invitation is rejected');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000001', true);
do $$begin
  perform set_config('test.invite', public.issue_employee_invitation(
    '43000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001')::text, true);
end$$;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000002', true);
select is(public.accept_employee_invitation(current_setting('test.invite')::uuid),
  '44000000-0000-4000-8000-000000000001'::uuid, 'verified employee accepts the invitation');
select throws_ok($$select public.accept_employee_invitation(current_setting('test.invite')::uuid)$$,
  '42501', 'Invitation cannot be accepted.', 'accepted invitation cannot be replayed');
reset role;
select is((select role from public.customer_memberships where user_id = '41000000-0000-4000-8000-000000000002'),
  'employee', 'acceptance creates employee membership');
select is((select auth_user_id from public.employees where id = '44000000-0000-4000-8000-000000000001'),
  '41000000-0000-4000-8000-000000000002'::uuid, 'acceptance links the roster identity');
select is((select count(*)::integer from public.employee_invitations where accepted_at is not null), 1, 'acceptance is recorded once');
set local role authenticated;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000001', true);
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')),
  'accepted', 'manager can see acceptance independently of phone registration');
select ok(not has_function_privilege('anon', 'public.add_workplace_employee(uuid,text,text)', 'EXECUTE'),
  'anonymous callers cannot add employees');
select throws_ok($$select public.add_workplace_employee('43000000-0000-4000-8000-000000000002', 'New Employee', 'new@example.test')$$,
  '42501', 'Workplace administrator access is required.', 'unassigned workplace cannot be changed');
select throws_ok($$select public.add_workplace_employee('43000000-0000-4000-8000-000000000001', 'New Employee', 'invalid')$$,
  '22023', 'Enter a valid work email address.', 'invalid email is rejected');
select set_config('test.new_employee', public.add_workplace_employee(
  '43000000-0000-4000-8000-000000000001', ' New Employee ', ' New@Example.Test ')::text, true);
select throws_ok($$select public.add_workplace_employee('43000000-0000-4000-8000-000000000001', 'Duplicate', 'NEW@EXAMPLE.TEST')$$,
  '23505', 'This work email is already on the organization roster.', 'normalized duplicates are rejected');
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')
  where employee_id = current_setting('test.new_employee')::uuid), 'not_invited', 'new roster entry is visible before an invite is sent');
do $$
declare
  payload jsonb;
begin
  payload := public.prepare_employee_invitation_email('43000000-0000-4000-8000-000000000001',
    current_setting('test.new_employee')::uuid);
  perform set_config('test.new_invite', payload ->> 'token', true);
  perform set_config('test.new_invited_email', payload ->> 'email', true);
end;
$$;
select is(current_setting('test.new_invited_email'), 'new@example.test', 'existing invitation flow accepts the new roster entry');
reset role;
select ok((select full_name = 'New Employee' and work_email = 'new@example.test' and auth_user_id is null
  from public.employees where id = current_setting('test.new_employee')::uuid),
  'roster creation normalizes fields and does not provision an Auth account');
select ok(not has_function_privilege('authenticated', 'public.record_employee_invitation_email(uuid,text)', 'EXECUTE'),
  'browser users cannot record email send results');
set local role service_role;
select ok(public.record_employee_invitation_email(current_setting('test.invite')::uuid, 'accepted'),
  'the sender can save an email send result');
select is(public.record_employee_invitation_email(current_setting('test.invite')::uuid, 'failed'), false,
  'a saved send result cannot be overwritten');
reset role;
set local role authenticated;
select is((select email_status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')
  where employee_id = '44000000-0000-4000-8000-000000000001'), 'accepted', 'manager can see email status after refreshing');
select ok(not has_function_privilege('anon', 'public.revoke_workplace_employee_invitation(uuid,uuid,uuid)', 'EXECUTE'),
  'anonymous callers cannot revoke invitations');
select set_config('test.pending_invitation_id', (select invitation_id::text
  from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')
  where employee_id = current_setting('test.new_employee')::uuid), true);
select throws_ok($$select public.revoke_workplace_employee_invitation(
  '43000000-0000-4000-8000-000000000002', current_setting('test.new_employee')::uuid,
  current_setting('test.pending_invitation_id')::uuid)$$,
  '42501', 'Workplace administrator access is required.', 'revocation is limited to the assigned workplace');
select ok(public.revoke_workplace_employee_invitation(
  '43000000-0000-4000-8000-000000000001', current_setting('test.new_employee')::uuid,
  current_setting('test.pending_invitation_id')::uuid), 'an assigned manager can revoke the pending invitation');
select is((select status from public.get_workplace_employee_onboarding('43000000-0000-4000-8000-000000000001')
  where employee_id = current_setting('test.new_employee')::uuid), 'revoked', 'refreshed roster shows revocation');
select ok(not public.revoke_workplace_employee_invitation(
  '43000000-0000-4000-8000-000000000001', current_setting('test.new_employee')::uuid,
  current_setting('test.pending_invitation_id')::uuid), 'repeat revocation cannot change the audit record');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000004', true);
select throws_ok($$select public.accept_employee_invitation(current_setting('test.new_invite')::uuid)$$,
  '42501', 'Invitation cannot be accepted.', 'revoked link cannot enroll the verified recipient');
reset role;
select ok((select revoked_by = '41000000-0000-4000-8000-000000000001'::uuid and revoked_at is not null
  from public.employee_invitations where id = current_setting('test.pending_invitation_id')::uuid),
  'revocation retains the acting admin and timestamp');
set local role anon;
select is(public.is_employee_invitation_pending(current_setting('test.new_invite')::uuid), false,
  'a revoked link fails the preflight without signing in');
reset role;
select ok(not has_function_privilege('anon', 'public.get_workplace_employee_invitation_history(uuid,uuid)', 'EXECUTE'),
  'anonymous callers cannot read invitation history');
set local role authenticated;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000001', true);
select throws_ok($$select public.get_workplace_employee_invitation_history(
  '43000000-0000-4000-8000-000000000002', '44000000-0000-4000-8000-000000000001')$$,
  '42501', 'Workplace administrator access is required.', 'history is limited to assigned workplaces');
select is((select count(*)::integer from public.get_workplace_employee_invitation_history(
  '43000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001')),
  2, 'history includes both the replaced and accepted invitation');
select throws_ok($$select public.update_unlinked_workplace_employee(
  '43000000-0000-4000-8000-000000000001', '44000000-0000-4000-8000-000000000001', 'Updated', 'updated@example.test')$$,
  '42501', 'Choose an active, unlinked employee assigned only to this workplace.', 'a linked identity cannot be edited through onboarding');
select throws_ok($$select public.update_unlinked_workplace_employee(
  '43000000-0000-4000-8000-000000000002', current_setting('test.new_employee')::uuid, 'Updated', 'updated@example.test')$$,
  '42501', 'Workplace administrator access is required.', 'an unassigned site cannot update roster details');
select is(public.update_unlinked_workplace_employee('43000000-0000-4000-8000-000000000001',
  current_setting('test.new_employee')::uuid, ' Corrected Employee ', ' CORRECTED@example.test '),
  current_setting('test.new_employee')::uuid, 'an unlinked employee can be corrected after revocation');
select is(public.prepare_employee_invitation_email('43000000-0000-4000-8000-000000000001',
  current_setting('test.new_employee')::uuid) ->> 'email', 'corrected@example.test', 'a new invitation uses the corrected email');
select throws_ok($$select public.update_unlinked_workplace_employee(
  '43000000-0000-4000-8000-000000000001', current_setting('test.new_employee')::uuid, 'Changed again', 'changed@example.test')$$,
  '23514', 'Revoke the pending invitation before editing this employee.', 'editing cannot silently invalidate a pending invitation');
select ok(exists (select 1 from public.get_workplace_employee_invitation_history(
  '43000000-0000-4000-8000-000000000001', current_setting('test.new_employee')::uuid)
  where revoked_at is not null),
  'history includes the recorded revocation timestamp');
reset role;
set local role authenticated;
select throws_ok($$select public.manage_employee_access(
  '44000000-0000-4000-8000-000000000001', 'departure', 'Test departure')$$,
  '42501', 'Organization owner access is required.', 'a workplace administrator cannot offboard an employee');
reset role;
insert into public.customer_memberships (customer_id, user_id, role)
values ('42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000003', 'owner');
insert into auth.sessions (id, user_id, created_at)
values ('45000000-0000-4000-8000-000000000002', '41000000-0000-4000-8000-000000000002', clock_timestamp());
set local role authenticated;
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000003', true);
select is((select count(*)::integer from public.get_owned_employee_access_roster()), 2,
  'the owner can select active employees for organization access changes');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"session_id":"45000000-0000-4000-8000-000000000002"}', true);
select ok(public.register_employee_device('ExponentPushToken[old_phone]') is not null, 'the old phone starts registered');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000003', true);
select is(public.manage_employee_access(
  '44000000-0000-4000-8000-000000000001', 'phone_reset', 'Lost phone'), 1,
  'a lost-phone reset disables the old registration');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.register_employee_device('ExponentPushToken[old_phone]')$$,
  '42501', 'Android enrollment requires account recovery and a new sign-in.', 'registration is blocked during recovery');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000003', true);
select is(public.manage_employee_access(
  '44000000-0000-4000-8000-000000000001', 'recovery_confirmed', 'Credential recovery verified'), 0,
  'an owner can confirm recovery');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.register_employee_device('ExponentPushToken[old_phone]')$$,
  '42501', 'Android enrollment requires account recovery and a new sign-in.', 'the prior session remains blocked after recovery');
reset role;
insert into auth.sessions (id, user_id, created_at)
values ('45000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000002', clock_timestamp());
set local role authenticated;
select set_config('request.jwt.claims', '{"session_id":"45000000-0000-4000-8000-000000000001"}', true);
select ok(public.register_employee_device('ExponentPushToken[replacement_phone]') is not null,
  'a new session can enroll a replacement after confirmed recovery');
select set_config('request.jwt.claim.sub', '41000000-0000-4000-8000-000000000003', true);
select is(public.manage_employee_access(
  '44000000-0000-4000-8000-000000000001', 'departure', 'Test departure'), 1,
  'an owner can deactivate the employee across the organization');
reset role;
select ok((select not active from public.employees where id = '44000000-0000-4000-8000-000000000001'),
  'departure preserves the roster identity as inactive');
select is((select count(*)::integer from public.employee_access_events
  where employee_id = '44000000-0000-4000-8000-000000000001'), 3, 'each access change is audited');
select * from finish();
rollback;

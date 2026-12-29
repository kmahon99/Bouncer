import test from 'node:test';
import assert from 'node:assert/strict';
import { canManagerMarkSafe, canManagerRecordException, filterIncidentRoster, getWorkplaceOnboardingFollowUp, groupIncidentRoster, searchWorkplaceEmployees } from './manifestActions.mjs';

test('searches only the supplied workplace rows by name or work email', () => {
  const employee = { name: 'Replacement Confirmed', email: 'replacement-confirmed@example.test' };
  const pending = { name: 'Replacement Test', email: 'replacement-test@example.test' };
  assert.deepEqual(searchWorkplaceEmployees([employee, pending], '  REPLACEMENT  TEST '), [pending]);
  assert.deepEqual(searchWorkplaceEmployees([employee, pending], 'confirmed@example'), [employee]);
  assert.deepEqual(searchWorkplaceEmployees([pending], 'confirmed@example'), []);
  assert.deepEqual(searchWorkplaceEmployees([employee, pending], '   '), [employee, pending]);
});

test('roster groups keep follow-up separate from acknowledgement and recorded outcomes', () => {
  const safe = { accountabilityStatus: 'employee_reported_safe', responseStatus: 'unacknowledged' };
  const unresolved = { accountabilityStatus: 'unconfirmed', responseStatus: 'acknowledged' };
  const exception = { accountabilityStatus: 'manager_exception', responseStatus: 'unacknowledged' };
  assert.deepEqual(groupIncidentRoster([safe, unresolved, exception]), {
    followUp: [unresolved], recorded: [safe, exception], acknowledgedCount: 1,
  });
});

test('roster follow-up and acknowledgement filters use their own facts and keep exceptions visible by default', () => {
  const rows = [
    { employeeId: 'one', responseStatus: 'acknowledged', accountabilityStatus: 'unconfirmed' },
    { employeeId: 'two', responseStatus: 'unacknowledged', accountabilityStatus: 'manager_exception' },
    { employeeId: 'three', responseStatus: 'unreachable', accountabilityStatus: 'manager_marked_safe' },
    { employeeId: 'four', responseStatus: 'acknowledged', accountabilityStatus: 'unknown' },
  ];
  assert.deepEqual(filterIncidentRoster(rows, 'all'), rows);
  assert.deepEqual(filterIncidentRoster(rows, 'follow_up'), [rows[0], rows[3]]);
  assert.deepEqual(filterIncidentRoster(rows, 'no_acknowledgement'), [rows[1], rows[2]]);
  assert.deepEqual(filterIncidentRoster(rows, 'manager_exceptions'), [rows[1]]);
});

test('manager mark-safe action is unavailable after an employee reports safe', () => {
  assert.equal(canManagerMarkSafe({ safetyReport: { status: 'employee_reported_safe' } }), false);
});

test('manager mark-safe action is unavailable after a manager marks safe', () => {
  assert.equal(canManagerMarkSafe({ managerSafety: { status: 'manager_marked_safe' } }), false);
});

test('manager mark-safe action remains available when no safe outcome is recorded', () => {
  assert.equal(canManagerMarkSafe({ safetyReport: { status: 'not_confirmed' } }), true);
  assert.equal(canManagerMarkSafe({}), true);
});

test('authenticated roster hides Mark safe only when a safe outcome is already recorded', () => {
  assert.equal(canManagerMarkSafe({ accountabilityStatus: 'manager_marked_safe' }), false);
  assert.equal(canManagerMarkSafe({ accountabilityStatus: 'employee_reported_safe' }), false);
  assert.equal(canManagerMarkSafe({ accountabilityStatus: 'unconfirmed' }), true);
  assert.equal(canManagerMarkSafe({ accountabilityStatus: 'manager_exception' }), true);
});

test('a recorded accountability outcome removes the exception action', () => {
  for (const accountabilityStatus of ['employee_reported_safe', 'manager_marked_safe', 'manager_exception']) {
    assert.equal(canManagerRecordException({ accountabilityStatus }), false);
  }
  assert.equal(canManagerRecordException({ accountabilityStatus: 'unconfirmed' }), true);
});
test('flags active employees who still need an invitation, phone setup or permission follow-up', () => {
  const checkedAt = '2026-12-28T12:00:00Z';
  const now = Date.parse(checkedAt);
  const ready = {
    active: true,
    onboarding: { status: 'accepted' },
    androidRegistration: { status: 'active', permission: { granted: true, at: checkedAt } },
  };
  assert.equal(getWorkplaceOnboardingFollowUp(ready, now), null);
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, onboarding: { status: 'account_linked' } }, now), null);
  assert.equal(getWorkplaceOnboardingFollowUp(ready, now + 86_399_999), null);
  assert.equal(getWorkplaceOnboardingFollowUp(ready, now + 86_400_000), 'Ask the employee to reopen Bouncer for a fresh permission report.');
  assert.equal(getWorkplaceOnboardingFollowUp(ready, now - 1), 'Ask the employee to open Bouncer so it can report notification permission.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, onboarding: { status: 'awaiting_acceptance' } }, now),
    'Ask the employee to accept their invitation.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, onboarding: { status: 'awaiting_acceptance', email: { status: 'failed' } }, androidRegistration: { status: 'none' } }, now),
    'Retry the invitation email.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, androidRegistration: { status: 'none' } }, now),
    'Ask the employee to sign in to Bouncer on Android and register their phone.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, androidRegistration: { status: 'active', permission: null } }, now),
    'Ask the employee to open Bouncer so it can report notification permission.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, androidRegistration: { status: 'active', permission: { granted: false, at: checkedAt } } }, now),
    'Ask the employee to enable Bouncer notifications in Android settings and reopen the app.');
  assert.equal(getWorkplaceOnboardingFollowUp({ ...ready, active: false, onboarding: { status: 'not_invited' } }, now), null);
});

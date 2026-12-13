import test from 'node:test';
import assert from 'node:assert/strict';
import { canManagerMarkSafe, filterIncidentRoster } from './manifestActions.mjs';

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

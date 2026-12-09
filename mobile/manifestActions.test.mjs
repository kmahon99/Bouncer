import test from 'node:test';
import assert from 'node:assert/strict';
import { canManagerMarkSafe } from './manifestActions.mjs';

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

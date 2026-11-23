import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceIncidentEscalation } from './incidentEscalation.mjs';

function incident({ status = 'active', responses = ['unacknowledged', 'unacknowledged'], nextStage = 0 } = {}) {
  return {
    status,
    declaredAt: new Date(0).toISOString(),
    escalation: { nextStage },
    employees: responses.map((response, index) => ({ employeeId: `employee-${index + 1}`, response, notificationFollowUpRequired: false })),
  };
}

test('retries only for employees still unacknowledged at the 30 and 90 second marks', () => {
  const value = incident({ responses: ['unacknowledged', 'acknowledged'] });

  assert.deepEqual(advanceIncidentEscalation(value, 29_999).actions, []);
  const first = advanceIncidentEscalation(value, 30_000);
  assert.deepEqual(first.actions, [{ type: 'retry', employeeIds: ['employee-1'], attempt: 2 }]);

  value.employees[0].response = 'acknowledged';
  const second = advanceIncidentEscalation(value, 90_000);
  assert.deepEqual(second.actions, []);
  assert.equal(value.escalation.nextStage, 2);
});

test('does not schedule actions for malformed incident timestamps', () => {
  const value = incident();
  value.declaredAt = 'not-a-timestamp';

  assert.deepEqual(advanceIncidentEscalation(value, 120_000).actions, []);
  assert.equal(value.escalation.nextStage, 0);
});

test('marks remaining unacknowledged employees for manual follow-up at two minutes', () => {
  const value = incident();

  const result = advanceIncidentEscalation(value, 120_000);

  assert.deepEqual(result.actions, [
    { type: 'retry', employeeIds: ['employee-1', 'employee-2'], attempt: 2 },
    { type: 'retry', employeeIds: ['employee-1', 'employee-2'], attempt: 3 },
    { type: 'manual_follow_up', employeeIds: ['employee-1', 'employee-2'] },
  ]);
  assert.deepEqual(value.employees.map((employee) => employee.notificationFollowUpRequired), [true, true]);
});

test('advancing escalation is idempotent and does not run for a terminal incident', () => {
  const active = incident();
  advanceIncidentEscalation(active, 30_000);
  assert.deepEqual(advanceIncidentEscalation(active, 30_000).actions, []);

  const resolved = incident({ status: 'resolved' });
  assert.deepEqual(advanceIncidentEscalation(resolved, 120_000).actions, []);
  assert.equal(resolved.escalation.nextStage, 0);
});

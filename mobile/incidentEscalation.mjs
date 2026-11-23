const escalationStages = [
  { afterMs: 30_000, type: 'retry' },
  { afterMs: 90_000, type: 'retry' },
  { afterMs: 120_000, type: 'manual_follow_up' },
];

/** Advances the local prototype's incident escalation schedule. */
export function advanceIncidentEscalation(incident, nowMs = Date.now()) {
  if (!incident || incident.status !== 'active' || !Array.isArray(incident.employees)) {
    return { actions: [] };
  }

  const declaredAtMs = Date.parse(incident.declaredAt);
  if (!Number.isFinite(declaredAtMs) || !Number.isFinite(nowMs)) return { actions: [] };

  incident.escalation ??= { nextStage: 0 };
  const actions = [];
  const elapsedMs = Math.max(0, nowMs - declaredAtMs);

  while (incident.escalation.nextStage < escalationStages.length) {
    const stage = escalationStages[incident.escalation.nextStage];
    if (elapsedMs < stage.afterMs) break;

    const employeeIds = incident.employees
      .filter((employee) => employee.response !== 'acknowledged')
      .map((employee) => employee.employeeId);

    if (stage.type === 'manual_follow_up') {
      for (const employee of incident.employees) {
        if (employee.response !== 'acknowledged') employee.notificationFollowUpRequired = true;
      }
      if (employeeIds.length > 0) actions.push({ type: stage.type, employeeIds });
    } else if (employeeIds.length > 0) {
      actions.push({ type: stage.type, employeeIds, attempt: incident.escalation.nextStage + 2 });
    }

    incident.escalation.nextStage += 1;
  }

  return { actions };
}

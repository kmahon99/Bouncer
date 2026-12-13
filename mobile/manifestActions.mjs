export function canManagerMarkSafe(employee) {
  return employee?.safetyReport?.status !== 'employee_reported_safe' &&
    employee?.managerSafety?.status !== 'manager_marked_safe';
}

const recordedOutcomes = new Set(['safe', 'employee_reported_safe', 'manager_marked_safe', 'manager_exception']);

export function filterIncidentRoster(roster, filter) {
  switch (filter) {
    case 'follow_up':
      return roster.filter((employee) => !recordedOutcomes.has(employee.accountabilityStatus));
    case 'no_acknowledgement':
      return roster.filter((employee) => employee.responseStatus !== 'acknowledged');
    case 'manager_exceptions':
      return roster.filter((employee) => employee.accountabilityStatus === 'manager_exception');
    default:
      return roster;
  }
}

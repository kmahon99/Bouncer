export function canManagerMarkSafe(employee) {
  if (employee?.accountabilityStatus) {
    return !['safe', 'employee_reported_safe', 'manager_marked_safe'].includes(employee.accountabilityStatus);
  }
  return employee?.safetyReport?.status !== 'employee_reported_safe' &&
    employee?.managerSafety?.status !== 'manager_marked_safe';
}

const recordedOutcomes = new Set(['safe', 'employee_reported_safe', 'manager_marked_safe', 'manager_exception']);

export function canManagerRecordException(employee) {
  return !recordedOutcomes.has(employee.accountabilityStatus);
}

/** @template {{accountabilityStatus: string, responseStatus: string}} Employee @param {Employee[]} roster */
export function groupIncidentRoster(roster) {
  return {
    followUp: roster.filter(canManagerRecordException),
    recorded: roster.filter((row) => !canManagerRecordException(row)),
    acknowledgedCount: roster.filter((row) => row.responseStatus === 'acknowledged').length,
  };
}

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

const notificationPermissionMaxAgeMs = 24 * 60 * 60 * 1000;

export function getNotificationPermissionFreshness(permission, asOf) {
  const age = asOf - Date.parse(permission?.at ?? '');
  if (typeof permission?.granted !== 'boolean' || !Number.isFinite(age) || age < 0) return 'unknown';
  return age >= notificationPermissionMaxAgeMs ? 'stale' : 'recent';
}

export function needsWorkplaceOnboardingFollowUp(employee, asOf) {
  return employee.active && (
    !['accepted', 'account_linked'].includes(employee.onboarding.status) ||
    employee.androidRegistration.status !== 'active' ||
    employee.androidRegistration.permission?.granted !== true ||
    getNotificationPermissionFreshness(employee.androidRegistration.permission, asOf) !== 'recent'
  );
}

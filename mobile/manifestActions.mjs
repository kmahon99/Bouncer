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

export function searchWorkplaceEmployees(employees, query) {
  const search = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!search) return employees;
  return employees.filter(({ name, email }) =>
    name.toLowerCase().replace(/\s+/g, ' ').includes(search) || email.toLowerCase().includes(search));
}

const notificationPermissionMaxAgeMs = 24 * 60 * 60 * 1000;

export function getNotificationPermissionFreshness(permission, asOf) {
  const age = asOf - Date.parse(permission?.at ?? '');
  if (typeof permission?.granted !== 'boolean' || !Number.isFinite(age) || age < 0) return 'unknown';
  return age >= notificationPermissionMaxAgeMs ? 'stale' : 'recent';
}

const invitationFollowUp = {
  not_invited: 'Send the employee an invitation.',
  awaiting_acceptance: 'Ask the employee to accept their invitation.',
  revoked: 'Send a new invitation if this employee still needs access.',
  expired: 'Send the employee a new invitation.',
  invalidated: 'Verify the work email and send a new invitation.',
};

export function getWorkplaceOnboardingFollowUp(employee, asOf) {
  if (!employee.active) return null;
  const { onboarding, androidRegistration } = employee;
  if (!['accepted', 'account_linked'].includes(onboarding.status)) {
    if (onboarding.status === 'awaiting_acceptance' && onboarding.email?.status === 'failed') {
      return 'Retry the invitation email.';
    }
    return invitationFollowUp[onboarding.status] ?? 'Refresh the roster to check the invitation status.';
  }
  if (androidRegistration.status === 'unknown') return 'Refresh the roster to check phone registration.';
  if (androidRegistration.status !== 'active') return 'Ask the employee to sign in to Bouncer on Android and register their phone.';

  const freshness = getNotificationPermissionFreshness(androidRegistration.permission, asOf);
  if (freshness === 'unknown') return 'Ask the employee to open Bouncer so it can report notification permission.';
  if (freshness === 'stale') return 'Ask the employee to reopen Bouncer for a fresh permission report.';
  if (!androidRegistration.permission.granted) return 'Ask the employee to enable Bouncer notifications in Android settings and reopen the app.';
  return null;
}

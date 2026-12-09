export function canManagerMarkSafe(employee) {
  return employee?.safetyReport?.status !== 'employee_reported_safe' &&
    employee?.managerSafety?.status !== 'manager_marked_safe';
}

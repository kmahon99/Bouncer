export function normalizeEmployeeIncident(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      typeof record.incidentId !== 'string' || !record.incidentId ||
      typeof record.title !== 'string' || !record.title ||
      typeof record.protocol !== 'string' || !record.protocol) {
    throw new Error('The employee incident response was incomplete. Ask management for instructions.');
  }

  const firstPoint = Array.isArray(record.assemblyPoints) ? record.assemblyPoints[0] : null;
  const assemblyArea = firstPoint &&
    Number.isFinite(firstPoint.latitude) && firstPoint.latitude >= -90 && firstPoint.latitude <= 90 &&
    Number.isFinite(firstPoint.longitude) && firstPoint.longitude >= -180 && firstPoint.longitude <= 180 &&
    Number.isFinite(firstPoint.radiusMeters) && firstPoint.radiusMeters > 0
    ? {
        name: typeof firstPoint.name === 'string' ? firstPoint.name : 'Assembly point',
        latitude: firstPoint.latitude,
        longitude: firstPoint.longitude,
        radiusMeters: firstPoint.radiusMeters,
      }
    : null;

  return {
    id: record.incidentId,
    workplaceId: typeof record.workplaceId === 'string' ? record.workplaceId : null,
    title: record.title,
    protocol: record.protocol,
    assemblyArea,
    source: /** @type {'supabase'} */ ('supabase'),
    acknowledgedAt: typeof record.acknowledgedAt === 'string' ? record.acknowledgedAt : null,
    ...(Number.isInteger(record.policyVersion) && record.policyVersion > 0 ? { policyVersion: record.policyVersion } : {}),
    ...(typeof record.employeeReportedSafeAt === 'string' ? { employeeReportedSafeAt: record.employeeReportedSafeAt } : {}),
  };
}

export function normalizeEmployeeIncidents(records) {
  if (!Array.isArray(records)) throw new Error('The active incident response was invalid.');
  return records.map(normalizeEmployeeIncident);
}

export function getSupabaseTerminalAction(data) {
  if (data?.source !== 'supabase') return null;
  return data.action === 'resolved' || data.action === 'aborted' ? data.action : null;
}

/**
 * @template Permission
 * @param {{acknowledged: boolean, acknowledge: () => Promise<boolean>, isCurrent: () => boolean,
 * requestPermission: () => Promise<Permission>}} options
 */
export async function requestReportSafePermission({ acknowledged, acknowledge, isCurrent, requestPermission }) {
  if (!isCurrent() || (!acknowledged && !await acknowledge()) || !isCurrent()) return null;
  return requestPermission();
}

export const INCIDENT_LOCATION_TASK_NAME = 'bouncer-incident-location';
export const ACTIVE_INCIDENT_LOCATION_KEY = 'bouncer.incident.location.activeIncidentId';

export function isLocationTaskForActiveIncident(result, incidentId) {
  return result?.ok === true && result.incident?.id === incidentId && typeof result.acknowledgedAt === 'string';
}

export function createLocationReport(location, serverNow, localNow = Date.now()) {
  if (!location?.coords || !Number.isFinite(location.timestamp)) return null;
  const serverTimestamp = Date.parse(serverNow ?? '');
  const offset = Number.isFinite(serverTimestamp) ? serverTimestamp - localNow : 0;
  const { latitude, longitude, accuracy } = location.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(accuracy)) return null;
  return {
    latitude,
    longitude,
    accuracyMeters: accuracy,
    capturedAt: new Date(location.timestamp + offset).toISOString(),
  };
}

export async function requestLocationPermissionIfAvailable(permission, request) {
  if (permission.granted || !permission.canAskAgain) return permission;
  return request();
}

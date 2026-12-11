import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { ACTIVE_INCIDENT_LOCATION_KEY, createLocationReport, INCIDENT_LOCATION_TASK_NAME, isLocationTaskForActiveIncident, requestLocationPermissionIfAvailable } from './incidentLocation.mjs';
import { INCIDENT_API_URL_KEY, INCIDENT_PUSH_TOKEN_KEY, getActiveIncident, normalizeApiUrl } from './incidentSession.mjs';

TaskManager.defineTask(INCIDENT_LOCATION_TASK_NAME, async ({ data, error }) => {
  const apiUrl = normalizeApiUrl(await SecureStore.getItemAsync(INCIDENT_API_URL_KEY));
  const device = await SecureStore.getItemAsync(INCIDENT_PUSH_TOKEN_KEY);
  const incidentId = await SecureStore.getItemAsync(ACTIVE_INCIDENT_LOCATION_KEY);
  if (!apiUrl || !device || !incidentId) {
    await stopLocationTask();
    return;
  }

  if (error) return;
  const active = await getActiveIncident({ apiUrl, device });
  if (!isLocationTaskForActiveIncident(active, incidentId)) {
    if (active.ok || active.error?.includes('404')) await stopLocationTask();
    return;
  }

  const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
  const latest = locations?.at(-1);
  const report = createLocationReport(latest ?? null, active.serverNow ?? null);
  if (!report) return;

  try {
    const response = await fetch(`${apiUrl}/api/incidents/${encodeURIComponent(incidentId)}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device, locationStatus: 'available', location: report, reportKind: 'incident_tracking' }),
    });
    if (response.status === 409) await stopLocationTask();
  } catch {
    // Keep the task active during transient network loss; the admin will see the last report's age.
  }
});

export async function startIncidentLocationTask(incidentId: string, apiUrlValue: string, device: string) {
  if (Platform.OS !== 'android') throw new Error('Background incident location is supported only on Android in this prototype.');
  const apiUrl = normalizeApiUrl(apiUrlValue);
  const active = await getActiveIncident({ apiUrl, device });
  if (!active.ok) throw new Error(active.error);
  if (active.incident?.id !== incidentId || !active.acknowledgedAt) {
    throw new Error('Bouncer could not confirm this acknowledged incident is still active.');
  }

  const foreground = await Location.getForegroundPermissionsAsync();
  const foregroundPermission = await requestLocationPermissionIfAvailable(foreground, Location.requestForegroundPermissionsAsync);
  if (!foregroundPermission.granted) return { status: 'permission_denied' as const };

  const background = await Location.getBackgroundPermissionsAsync();
  const backgroundPermission = await requestLocationPermissionIfAvailable(background, Location.requestBackgroundPermissionsAsync);
  if (!backgroundPermission.granted) return { status: 'permission_denied' as const };

  const previousIncident = await SecureStore.getItemAsync(ACTIVE_INCIDENT_LOCATION_KEY);
  if (previousIncident && previousIncident !== incidentId) await stopLocationTask();
  await SecureStore.setItemAsync(ACTIVE_INCIDENT_LOCATION_KEY, incidentId);
  try {
    if (!(await Location.hasStartedLocationUpdatesAsync(INCIDENT_LOCATION_TASK_NAME))) {
      await Location.startLocationUpdatesAsync(INCIDENT_LOCATION_TASK_NAME, {
        accuracy: Location.Accuracy.High,
        timeInterval: 5_000,
        distanceInterval: 0,
        deferredUpdatesInterval: 0,
        foregroundService: {
          notificationTitle: 'Bouncer incident response',
          notificationBody: 'Location sharing is active for this incident.',
          killServiceOnDestroy: false,
        },
      });
    }
    await postTrackingState(apiUrl, incidentId, device, 'active');
  } catch (error) {
    await stopLocationTask();
    throw error;
  }
  return { status: 'active' as const };
}

export async function stopIncidentLocationTask(incidentId?: string, apiUrlValue?: string, device?: string | null) {
  const savedIncidentId = await SecureStore.getItemAsync(ACTIVE_INCIDENT_LOCATION_KEY);
  if (incidentId && savedIncidentId && savedIncidentId !== incidentId) return;
  const apiUrl = normalizeApiUrl(apiUrlValue ?? await SecureStore.getItemAsync(INCIDENT_API_URL_KEY));
  const savedDevice = device ?? await SecureStore.getItemAsync(INCIDENT_PUSH_TOKEN_KEY);
  try {
    if (apiUrl && savedDevice && savedIncidentId) await postTrackingState(apiUrl, savedIncidentId, savedDevice, 'stopped');
  } catch {
    // Stop the on-device service even when the local API cannot be reached.
  } finally {
    await stopLocationTask();
  }
}

export async function isIncidentLocationTaskRunning(incidentId?: string) {
  const storedIncidentId = await SecureStore.getItemAsync(ACTIVE_INCIDENT_LOCATION_KEY);
  return (!incidentId || storedIncidentId === incidentId) && Location.hasStartedLocationUpdatesAsync(INCIDENT_LOCATION_TASK_NAME);
}

async function postTrackingState(apiUrl: string, incidentId: string, device: string, trackingStatus: string) {
  const response = await fetch(`${apiUrl}/api/incidents/${encodeURIComponent(incidentId)}/location`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device, trackingStatus }),
  });
  if (!response.ok && response.status !== 409) throw new Error(`Server returned ${response.status}.`);
}

async function stopLocationTask() {
  if (await Location.hasStartedLocationUpdatesAsync(INCIDENT_LOCATION_TASK_NAME)) {
    await Location.stopLocationUpdatesAsync(INCIDENT_LOCATION_TASK_NAME);
  }
  await SecureStore.deleteItemAsync(ACTIVE_INCIDENT_LOCATION_KEY);
}

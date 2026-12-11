export const INCIDENT_LOCATION_TASK_NAME: string;
export const ACTIVE_INCIDENT_LOCATION_KEY: string;
export function requestLocationPermissionIfAvailable<T extends { granted: boolean; canAskAgain: boolean }>(permission: T, request: () => Promise<T>): Promise<T>;
export function isLocationTaskForActiveIncident(result: { ok: boolean; incident?: { id?: string } | null; acknowledgedAt?: string | null }, incidentId: string): boolean;
export function createLocationReport(location: { timestamp: number; coords: { latitude: number; longitude: number; accuracy: number | null } } | null, serverNow: string | null, localNow?: number): { latitude: number; longitude: number; accuracyMeters: number; capturedAt: string } | null;

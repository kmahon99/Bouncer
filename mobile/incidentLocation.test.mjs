import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocationReport, isLocationTaskForActiveIncident, requestLocationPermissionIfAvailable } from './incidentLocation.mjs';

test('only requests location permission when Android can show the prompt', async () => {
  const granted = { granted: true, canAskAgain: true };
  const blocked = { granted: false, canAskAgain: false };
  const askable = { granted: false, canAskAgain: true };
  let requests = 0;
  const request = async () => {
    requests += 1;
    return granted;
  };
  assert.equal(await requestLocationPermissionIfAvailable(granted, request), granted);
  assert.equal(await requestLocationPermissionIfAvailable(blocked, request), blocked);
  assert.equal(requests, 0);
  assert.equal(await requestLocationPermissionIfAvailable(askable, request), granted);
  assert.equal(requests, 1);
});

test('location task continues only for the same server-confirmed active incident', () => {
  assert.equal(isLocationTaskForActiveIncident({ ok: true, incident: { id: 'inc-1' }, acknowledgedAt: new Date().toISOString() }, 'inc-1'), true);
  assert.equal(isLocationTaskForActiveIncident({ ok: true, incident: { id: 'inc-1' }, acknowledgedAt: null }, 'inc-1'), false);
  assert.equal(isLocationTaskForActiveIncident({ ok: true, incident: { id: 'inc-2' }, acknowledgedAt: new Date().toISOString() }, 'inc-1'), false);
  assert.equal(isLocationTaskForActiveIncident({ ok: true, incident: null }, 'inc-1'), false);
  assert.equal(isLocationTaskForActiveIncident({ ok: false, incident: { id: 'inc-1' }, acknowledgedAt: new Date().toISOString() }, 'inc-1'), false);
});

test('location report includes accuracy and a timestamp adjusted to the server clock', () => {
  const report = createLocationReport({
    timestamp: 1_000,
    coords: { latitude: 53.3, longitude: -6.2, accuracy: 7 },
  }, new Date(102_000).toISOString(), 2_000);
  assert.deepEqual(report, {
    latitude: 53.3,
    longitude: -6.2,
    accuracyMeters: 7,
    capturedAt: new Date(101_000).toISOString(),
  });
});

test('invalid location samples are not serialized for upload', () => {
  assert.equal(createLocationReport(null, new Date().toISOString()), null);
  assert.equal(createLocationReport({ timestamp: 1, coords: { latitude: 0, longitude: 0, accuracy: null } }, null), null);
});

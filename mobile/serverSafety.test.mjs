import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function unusedPort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  return port;
}

test('local incident service records only accepted employee safe reports and exposes the outcome', async (t) => {
  const port = await unusedPort();
  const serverUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [
    '--import', pathToFileURL(fileURLToPath(new URL('./mockPushForTest.mjs', import.meta.url))).href,
    fileURLToPath(new URL('./dev-server.mjs', import.meta.url)),
  ], { env: {
    ...process.env,
    PORT: String(port),
    BOUNCER_DEV_HOST: '127.0.0.1',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-must-never-be-exposed',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  let startupError = '';
  let startupOutput = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { startupOutput += chunk; });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { startupError += chunk; });
  t.after(() => child.kill());

  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const health = await fetch(`${serverUrl}/health`);
      if (health.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, `local API should start. ${startupError}`);
  assert.match(startupOutput, /listening on http:\/\/127\.0\.0\.1:/);

  const adminConfigResponse = await fetch(`${serverUrl}/api/admin/config`);
  const adminConfig = await adminConfigResponse.json();
  assert.equal(adminConfig.enabled, true);
  assert.equal(adminConfig.url, 'http://127.0.0.1:54321');
  assert.equal(adminConfig.publicKey, 'sb_publishable_test-key');
  assert.equal(JSON.stringify(adminConfig).includes('service-role-key'), false);
  const adminPage = await (await fetch(`${serverUrl}/admin`)).text();
  assert.match(adminPage, /Administrator access/);
  assert.match(adminPage, /Refresh employee roster/);
  assert.match(adminPage, /Refresh workstations/);
  assert.match(adminPage, /id="workstation-refresh-time"/);
  assert.match(adminPage, /id="workstation-check-in-freshness-note"/);
  assert.match(adminPage, /Local synthetic test controls/);
  assert.match(adminPage, /Declare a local demo incident/);
  assert.match(adminPage, /Local demo employee manifest/);
  assert.match(adminPage, /Supabase incidents/);
  assert.match(adminPage, /Declare a Supabase incident/);
  assert.match(adminPage, /Review incident declaration/);
  assert.match(adminPage, /id="policy-use-current-location" type="button"/);
  assert.match(adminPage, /Resolve or abort incident/);
  assert.match(adminPage, /I have assessed the hazard and confirm it is clear/);
  assert.match(adminPage, /This prototype does not lock or release Windows workstations/);
  assert.match(adminPage, /local demo controls below remain separate/);
  assert.match(adminPage, /Refresh incident status/);
  assert.match(adminPage, /Active rosters refresh automatically every 10 seconds/);
  assert.match(adminPage, /aria-label="Supabase incident roster"/);
  assert.match(adminPage, /<th scope="col">Phone delivery<\/th>/);
  assert.match(adminPage, /<dialog id="accountability-dialog"/);
  assert.match(adminPage, /Incident audit history/);
  assert.match(adminPage, /Accountability follow-up needed/);
  assert.match(adminPage, /No acknowledgement recorded/);
  assert.match(adminPage, /Manager exceptions recorded/);
  assert.match(adminPage, /name="reason" minlength="5" maxlength="500" required/);
  const authScript = await fetch(`${serverUrl}/admin-auth.mjs`);
  assert.equal(authScript.status, 200);
  assert.match(authScript.headers.get('content-type'), /javascript/);
  assert.match(await authScript.text(), /geolocation\.getCurrentPosition/);
  const authClient = await fetch(`${serverUrl}/supabaseManager.mjs`);
  assert.equal(authClient.status, 200);
  const manifestActions = await fetch(`${serverUrl}/manifestActions.mjs`);
  assert.equal(manifestActions.status, 200);
  assert.match(manifestActions.headers.get('content-type'), /javascript/);
  const incidentDeclaration = await fetch(`${serverUrl}/incidentDeclaration.mjs`);
  assert.equal(incidentDeclaration.status, 200);
  assert.match(incidentDeclaration.headers.get('content-type'), /javascript/);

  const employeeDevice = 'ExponentPushToken[employee-one]';
  const registerResponse = await fetch(`${serverUrl}/api/devices/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: employeeDevice, platform: 'android', deviceName: 'test phone' }),
  });
  assert.equal(registerResponse.status, 201);

  const center = { latitude: 53.3498, longitude: -6.2603 };
  const createResponse = await fetch(`${serverUrl}/api/incidents`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Test evacuation', protocol: 'Go to the assembly point.',
      assemblyArea: { ...center, radiusMeters: 20 },
    }),
  });
  assert.equal(createResponse.status, 201);
  const { incidentId } = await createResponse.json();

  const activeResponse = await fetch(`${serverUrl}/api/incidents/active?device=${encodeURIComponent(employeeDevice)}`);
  const activeBody = await activeResponse.json();
  assert.equal(activeBody.incident.id, incidentId);
  assert.equal(activeBody.acknowledgedAt, null);
  assert.equal(typeof activeBody.serverNow, 'string');

  const acknowledgedAt = new Date().toISOString();
  const acknowledgeResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/acknowledge`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, acknowledgedAt }),
  });
  assert.equal(acknowledgeResponse.status, 200);
  const acknowledgementBody = await acknowledgeResponse.json();
  assert.equal(typeof acknowledgementBody.serverNow, 'string');

  const initialLocation = {
    latitude: center.latitude,
    longitude: center.longitude,
    accuracyMeters: 12,
    capturedAt: new Date().toISOString(),
  };
  const initialLocationResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, locationStatus: 'available', location: initialLocation, reportKind: 'acknowledgement' }),
  });
  assert.equal(initialLocationResponse.status, 200);
  const initialLocationManifest = await (await fetch(`${serverUrl}/api/incidents/${incidentId}/manifest`)).json();
  assert.equal(initialLocationManifest.manifest[0].locationSource, 'acknowledgement');

  const activeAfterAck = await fetch(`${serverUrl}/api/incidents/active?device=${encodeURIComponent(employeeDevice)}`);
  const activeAfterAckBody = await activeAfterAck.json();
  assert.equal(activeAfterAckBody.acknowledgedAt, acknowledgedAt);

  const trackingStart = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, trackingStatus: 'active' }),
  });
  assert.equal(trackingStart.status, 200);

  const deniedTracking = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, trackingStatus: 'permission_denied' }),
  });
  assert.equal(deniedTracking.status, 200);
  const deniedTrackingManifest = await (await fetch(`${serverUrl}/api/incidents/${incidentId}/manifest`)).json();
  assert.equal(deniedTrackingManifest.manifest[0].locationSource, 'acknowledgement');
  assert.equal(deniedTrackingManifest.manifest[0].trackingStatus, 'permission_denied');
  const trackingRestart = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, trackingStatus: 'active' }),
  });
  assert.equal(trackingRestart.status, 200);

  const latestLocation = {
    latitude: center.latitude + 0.0001,
    longitude: center.longitude - 0.0001,
    accuracyMeters: 6,
    capturedAt: new Date().toISOString(),
  };
  const locationResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, locationStatus: 'available', location: latestLocation, reportKind: 'incident_tracking' }),
  });
  assert.equal(locationResponse.status, 200);
  const locationManifestResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/manifest`);
  const locationManifest = await locationManifestResponse.json();
  assert.deepEqual(locationManifest.manifest[0].location, {
    ...latestLocation,
    receivedAt: locationManifest.manifest[0].location.receivedAt,
    source: 'incident_tracking',
  });
  assert.equal(Number.isFinite(Date.parse(locationManifest.manifest[0].location.receivedAt)), true);
  assert.equal(locationManifest.manifest[0].trackingStatus, 'active');
  assert.equal(locationManifest.manifest[0].locationSource, 'incident_tracking');

  const reportResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/report-safe`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device: employeeDevice, locationPermissionGranted: true,
      location: { ...center, accuracyMeters: 4, capturedAt: new Date().toISOString() },
    }),
  });
  const reportBody = await reportResponse.json();
  assert.equal(reportBody.report.status, 'employee_reported_safe');
  assert.equal(typeof reportBody.report.reportedAt, 'string');

  const manifestResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/manifest`);
  const manifestBody = await manifestResponse.json();
  assert.equal(manifestBody.manifest[0].safetyReport.status, 'employee_reported_safe');
  assert.equal('latitude' in manifestBody.manifest[0].safetyReport, false);

  const secondDevice = 'ExponentPushToken[employee-two]';
  await fetch(`${serverUrl}/api/devices/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: secondDevice, platform: 'android', deviceName: 'second test phone' }),
  });
  await fetch(`${serverUrl}/api/incidents/${incidentId}/acknowledge`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: secondDevice, acknowledgedAt: new Date().toISOString() }),
  });
  const outsideResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/report-safe`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device: secondDevice, locationPermissionGranted: true,
      location: { latitude: 53.351, longitude: -6.2603, accuracyMeters: 4, capturedAt: new Date().toISOString() },
    }),
  });
  const outsideBody = await outsideResponse.json();
  assert.deepEqual(
    { status: outsideBody.report.status, reason: outsideBody.report.reason },
    { status: 'not_confirmed', reason: 'outside_assembly_area' },
  );

  const noPermissionResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/report-safe`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: secondDevice, locationPermissionGranted: false, location: null }),
  });
  const noPermissionBody = await noPermissionResponse.json();
  assert.deepEqual(
    { status: noPermissionBody.report.status, reason: noPermissionBody.report.reason },
    { status: 'not_confirmed', reason: 'location_unavailable' },
  );

  const resolveResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/resolve`, { method: 'POST' });
  assert.equal(resolveResponse.status, 200);
  const resolvedManifestResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/manifest`);
  const resolvedManifest = await resolvedManifestResponse.json();
  assert.equal(resolvedManifest.manifest[0].trackingStatus, 'stopped');
  assert.equal(resolvedManifest.manifest[0].location.latitude, latestLocation.latitude);
  const lateLocationResponse = await fetch(`${serverUrl}/api/incidents/${incidentId}/location`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device: employeeDevice, locationStatus: 'available', location: latestLocation }),
  });
  assert.equal(lateLocationResponse.status, 409);
});

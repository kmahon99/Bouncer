import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmployeeDeviceRegistrar, resolveSupabaseUrlForDevice } from './employeeDeviceRegistration.mjs';

const config = { url: 'http://127.0.0.1:54521', publicKey: 'sb_publishable_test-key' };

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function memoryStore() {
  const values = new Map();
  return {
    async getItemAsync(key) { return values.get(key) ?? null; },
    async setItemAsync(key, value) { values.set(key, value); },
    async deleteItemAsync(key) { values.delete(key); },
  };
}

test('signs in the employee and registers their push token through the authenticated database function', async () => {
  const requests = [];
  const registrar = createEmployeeDeviceRegistrar({
    ...config,
    sessionStore: memoryStore(),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/rpc/register_employee_device')) return response(200, 'device-installation-id');
      throw new Error(`Unexpected request ${url}`);
    },
  });

  const identity = await registrar.signIn({ email: 'EMPLOYEE@example.test', password: 'password' });
  const registration = await registrar.registerDevice({
    expoPushToken: 'ExponentPushToken[test-phone]', platform: 'android', deviceName: 'Test phone',
  });

  assert.deepEqual(identity, { id: 'employee-user', email: 'employee@example.test' });
  assert.equal(registration, 'device-installation-id');
  assert.equal(requests[0].options.body, JSON.stringify({ email: 'employee@example.test', password: 'password' }));
  assert.equal(requests[1].options.headers.Authorization, 'Bearer employee-access');
  assert.equal(requests[1].options.body, JSON.stringify({
    p_expo_push_token: 'ExponentPushToken[test-phone]', p_platform: 'android', p_device_name: 'Test phone',
  }));
});

test('loads only the signed-in employee active incident instructions through an authenticated RPC', async () => {
  const requests = [];
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore: memoryStore(),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/rpc/get_my_active_incidents')) return response(200, [{
        incidentId: 'c9000000-0000-4000-8000-000000000010', title: 'Fire evacuation',
        protocol: 'Use the east exit.', assemblyPoints: [{ name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 }],
        declaredAt: '2026-11-30T09:00:00Z', acknowledgedAt: null,
      }]);
      throw new Error(`Unexpected request ${url}`);
    },
  });
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });

  const incidents = await registrar.getActiveIncidents();

  assert.equal(incidents[0].incidentId, 'c9000000-0000-4000-8000-000000000010');
  assert.equal(incidents[0].protocol, 'Use the east exit.');
  assert.equal(requests[1].options.headers.Authorization, 'Bearer employee-access');
});

test('reports only the linked phone permission and shares session refresh with the foreground incident check', async () => {
  let now = 0;
  let refreshes = 0;
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore: memoryStore(), now: () => now,
    fetchImpl: async (url, options) => {
      const path = String(url);
      if (path.includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (path.includes('grant_type=refresh_token')) {
        refreshes += 1;
        return response(200, { access_token: 'refreshed-access', refresh_token: 'new-refresh', expires_in: 3600 });
      }
      if (path.endsWith('/register_employee_device')) return response(200, 'linked-phone-id');
      assert.equal(options.headers.Authorization, 'Bearer refreshed-access');
      if (path.endsWith('/get_my_active_incidents')) return response(200, []);
      assert.match(path, /\/rpc\/report_android_notification_permission$/);
      assert.deepEqual(JSON.parse(options.body), { p_installation_id: 'linked-phone-id', p_granted: false });
      return response(200, true);
    },
  });
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });
  const notificationsDisabled = { status: 'denied', granted: true };
  assert.equal(await registrar.reportNotificationPermission(notificationsDisabled), false);
  await registrar.registerDevice({ expoPushToken: 'ExponentPushToken[test-phone]', platform: 'android' });
  now = 3_600_000;
  assert.deepEqual(await Promise.all([
    registrar.getActiveIncidents(), registrar.reportNotificationPermission(notificationsDisabled),
  ]), [[], true]);
  assert.equal(refreshes, 1);
});

test('acknowledges an active incident without requesting or submitting location', async () => {
  const requests = [];
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore: memoryStore(),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/rpc/register_employee_device')) return response(200, 'c9000000-0000-4000-8000-000000000001');
      if (String(url).includes('/rpc/acknowledge_my_incident')) return response(200, '2026-11-30T09:01:00Z');
      throw new Error(`Unexpected request ${url}`);
    },
  });
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });
  await registrar.registerDevice({ expoPushToken: 'ExponentPushToken[test-phone]', platform: 'android' });

  const acknowledgedAt = await registrar.acknowledgeIncident('c9000000-0000-4000-8000-000000000010');

  assert.equal(acknowledgedAt, '2026-11-30T09:01:00Z');
  assert.equal(requests[2].options.body, JSON.stringify({
    p_incident_id: 'c9000000-0000-4000-8000-000000000010',
    p_device_installation_id: 'c9000000-0000-4000-8000-000000000001',
  }));
  assert.equal(requests[2].options.headers.Authorization, 'Bearer employee-access');
});

test('does not register a device without an employee session', async () => {
  const registrar = createEmployeeDeviceRegistrar({ ...config, sessionStore: memoryStore(), fetchImpl: async () => { throw new Error('should not fetch'); } });
  await assert.rejects(() => registrar.registerDevice({ expoPushToken: 'ExponentPushToken[test]', platform: 'android' }), /sign in/i);
});

test('Report safe sends a fresh fix only to the authenticated RPC and keeps it out of session storage', async () => {
  const sessionStore = memoryStore();
  const requests = [];
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore,
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/rpc/register_employee_device')) return response(200, 'c9000000-0000-4000-8000-000000000001');
      return response(200, { status: 'accepted', reportedAt: '2026-11-30T09:01:00Z' });
    },
  });
  const id = 'c9000000-0000-4000-8000-000000000010';
  const fix = { latitude: 51.50001, longitude: -0.10001, accuracyMeters: 5, capturedAt: '2026-11-30T09:00:59Z' };
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });
  await assert.rejects(() => registrar.reportSafe(id, fix), /register this phone/i);
  await registrar.registerDevice({ expoPushToken: 'ExponentPushToken[test-phone]', platform: 'android' });
  const stored = await sessionStore.getItemAsync('bouncer.employee-session.v1');
  assert.deepEqual(await registrar.reportSafe(id, fix), { status: 'accepted', reportedAt: '2026-11-30T09:01:00Z' });
  assert.match(requests.at(-1).url, /\/rpc\/report_my_incident_safe$/);
  assert.equal(requests.at(-1).options.headers.Authorization, 'Bearer employee-access');
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    p_incident_id: id, p_device_installation_id: 'c9000000-0000-4000-8000-000000000001',
    p_latitude: 51.50001, p_longitude: -0.10001, p_accuracy_meters: 5, p_captured_at: fix.capturedAt,
  });
  assert.equal(await sessionStore.getItemAsync('bouncer.employee-session.v1'), stored);
});

test('rejects invalid push tokens and unsupported platforms before making a request', async () => {
  const requests = [];
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore: memoryStore(),
    fetchImpl: async (url) => {
      requests.push(String(url));
      return response(200, { access_token: 'access', refresh_token: 'refresh', expires_in: 3600, user: { id: 'employee-user' } });
    },
  });
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });
  await assert.rejects(() => registrar.registerDevice({ expoPushToken: 'not-a-token', platform: 'android' }), /valid expo push token/i);
  await assert.rejects(() => registrar.registerDevice({ expoPushToken: 'ExponentPushToken[valid]', platform: 'ios' }), /only android/i);
  assert.equal(requests.length, 1);
});

test('uses the phone-reachable host for a local Supabase endpoint during LAN testing', () => {
  assert.equal(
    resolveSupabaseUrlForDevice('http://127.0.0.1:54521', 'http://192.168.1.112:3000'),
    'http://192.168.1.112:54521',
  );
  assert.equal(
    resolveSupabaseUrlForDevice('https://project.supabase.co', 'https://api.example.test'),
    'https://project.supabase.co',
  );
});

for (const revocation of [true, false, 'failed']) {
  test(`sign-out handles device revocation result: ${revocation}`, async () => {
    const requests = [];
    const sessionStore = memoryStore();
    const fetchImpl = async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'access', refresh_token: 'refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/rpc/unregister_employee_device')) {
        return revocation === 'failed' ? response(503, { message: 'Unavailable' }) : response(200, revocation);
      }
      if (String(url).endsWith('/auth/v1/logout')) return new Response(null, { status: 204 });
      throw new Error(`Unexpected request ${url}`);
    };
    const registrar = createEmployeeDeviceRegistrar({ ...config, sessionStore, fetchImpl });
    await registrar.signIn({ email: 'employee@example.test', password: 'password' });
    if (revocation === 'failed') {
      await assert.rejects(registrar.signOut({ expoPushToken: 'ExponentPushToken[test-phone]' }), /Unavailable/);
      assert.equal((await registrar.loadSession()).id, 'employee-user');
      return;
    }
    await registrar.signOut({ expoPushToken: 'ExponentPushToken[test-phone]' });

    assert.match(requests[1].url, /rpc\/unregister_employee_device/);
    assert.match(requests[2].url, /auth\/v1\/logout/);
    assert.equal(await registrar.loadSession(), null);
  });
}

test('restores employee session and refreshes it before registering a device', async () => {
  const requests = [];
  let now = 1000;
  const sessionStore = memoryStore();
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('grant_type=password')) return response(200, {
      access_token: 'old', refresh_token: 'refresh', expires_in: 1,
      user: { id: 'employee-user', email: 'employee@example.test' },
    });
    if (String(url).includes('grant_type=refresh_token')) return response(200, {
      access_token: 'new', refresh_token: 'new-refresh', expires_in: 3600,
    });
    if (String(url).includes('/rpc/register_employee_device')) return response(200, 'device-id');
    throw new Error(`Unexpected request ${url}`);
  };
  const registrar = createEmployeeDeviceRegistrar({
    ...config, sessionStore, now: () => now, fetchImpl,
  });
  await registrar.signIn({ email: 'employee@example.test', password: 'password' });
  now += 2000;
  const restored = createEmployeeDeviceRegistrar({ ...config, sessionStore, fetchImpl, now: () => now });
  await restored.loadSession();
  await restored.registerDevice({ expoPushToken: 'ExponentPushToken[test]', platform: 'android' });

  assert.match(requests[1].url, /grant_type=refresh_token/);
  assert.equal(requests[2].options.headers.Authorization, 'Bearer new');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createIncidentSessionStore, getActiveIncident, loadActiveIncidentForSession, postIncidentAcknowledgement, refreshIncidentOnForeground, withIncidentCheckDeadline } from './incidentSession.mjs';

test('checks once more when the first foreground read predates a hosted declaration', async () => {
  const results = ['hosted-empty', 'found'];
  await refreshIncidentOnForeground(async () => results.shift(), () => true, 0);
  assert.deepEqual(results, []);
});

test('does not repeat a foreground check for a known incident or after leaving the app', async () => {
  for (const [result, isForeground] of [['found', true], ['hosted-empty', false]]) {
    let calls = 0;
    await refreshIncidentOnForeground(async () => { calls += 1; return result; }, () => isForeground, 0);
    assert.equal(calls, 1);
  }
  let foregroundChecks = 0;
  let calls = 0;
  await refreshIncidentOnForeground(async () => { calls += 1; return 'hosted-empty'; }, () => foregroundChecks++ === 0, 0);
  assert.equal(calls, 1);
});

test('incident startup checks can recover from a request that never finishes', async () => {
  await assert.rejects(withIncidentCheckDeadline(new Promise(() => {}), 5), /did not respond in time/);
  assert.equal(await withIncidentCheckDeadline(Promise.resolve('available')), 'available');
  await assert.rejects(withIncidentCheckDeadline(Promise.reject(new Error('offline'))), /offline/);
});

test('a newly signed-in employee can recover an active registered-device demo incident', async () => {
  const demo = { ok: true, incident: { id: 'demo-drill' }, acknowledgedAt: '2026-12-11T09:00:00Z' };
  assert.deepEqual(await loadActiveIncidentForSession(async () => [], async () => demo), {
    source: 'local', result: demo,
  });
});

test('authenticated incident results take precedence and auth failures do not fall back', async () => {
  const incidents = [{ id: 'authenticated-drill' }];
  const unexpectedDemo = async () => assert.fail('local demo should not be queried');
  assert.deepEqual(await loadActiveIncidentForSession(async () => incidents, unexpectedDemo), {
    source: 'supabase', incidents,
  });
  await assert.rejects(loadActiveIncidentForSession(async () => { throw new Error('auth unavailable'); }, unexpectedDemo), /auth unavailable/);
});

function createMemorySecureStore() {
  const values = new Map();
  return {
    values,
    getItemAsync: async (key) => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); },
    deleteItemAsync: async (key) => { values.delete(key); },
  };
}

test('restores the saved API address and push token on a fresh app start', async () => {
  const secureStore = createMemorySecureStore();
  const firstRun = createIncidentSessionStore(secureStore);
  await firstRun.saveApiUrl(' http://127.0.0.1:3000/ ');
  await firstRun.savePushToken('ExponentPushToken[test-device]');

  const afterRestart = createIncidentSessionStore(secureStore);
  assert.deepEqual(await afterRestart.load(), {
    apiUrl: 'http://127.0.0.1:3000',
    pushToken: 'ExponentPushToken[test-device]',
  });
});

test('uses the configured API URL when no saved URL exists', async () => {
  const session = createIncidentSessionStore(createMemorySecureStore());
  assert.deepEqual(await session.load(' http://example.test:3000/ '), {
    apiUrl: 'http://example.test:3000',
    pushToken: null,
  });
});

test('requires a restored device token before sending a server acknowledgement', async () => {
  let fetchCalled = false;
  const result = await postIncidentAcknowledgement({
    apiUrl: 'http://127.0.0.1:3000',
    incidentId: 'incident-1',
    device: null,
    fetchImpl: async () => { fetchCalled = true; return { ok: true }; },
  });

  assert.equal(fetchCalled, false);
  assert.deepEqual(result, { ok: false, error: 'Device registration was not restored.' });
});

test('marks acknowledgement confirmed only after the server accepts it', async () => {
  const result = await postIncidentAcknowledgement({
    apiUrl: 'http://127.0.0.1:3000/',
    incidentId: 'incident-1',
    device: 'ExponentPushToken[test-device]',
    acknowledgedAt: '2026-11-09T10:00:00.000Z',
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:3000/api/incidents/incident-1/acknowledge');
      assert.equal(JSON.parse(options.body).device, 'ExponentPushToken[test-device]');
      return { ok: true, status: 200, json: async () => ({ serverNow: '2026-11-09T10:00:01.000Z' }) };
    },
  });

  assert.deepEqual(result, { ok: true, acknowledgedAt: '2026-11-09T10:00:00.000Z', serverNow: '2026-11-09T10:00:01.000Z' });
});

test('loads the active incident and existing acknowledgement for a directly opened app', async () => {
  const active = {
    id: 'incident-active', title: 'Fire evacuation', protocol: 'Use the nearest exit.',
    assemblyArea: { latitude: 53.3, longitude: -6.2, radiusMeters: 20 },
  };
  const result = await getActiveIncident({
    apiUrl: 'http://127.0.0.1:3000/',
    device: 'ExponentPushToken[registered]',
    fetchImpl: async (url) => {
      assert.equal(url, 'http://127.0.0.1:3000/api/incidents/active?device=ExponentPushToken%5Bregistered%5D');
      return { ok: true, json: async () => ({ incident: active, acknowledgedAt: '2026-11-18T10:00:00.000Z', serverNow: '2026-11-18T10:00:01.000Z' }) };
    },
  });

  assert.deepEqual(result, {
    ok: true, incident: active, acknowledgedAt: '2026-11-18T10:00:00.000Z', serverNow: '2026-11-18T10:00:01.000Z',
  });
});

test('reports no active incident without treating it as an error', async () => {
  const result = await getActiveIncident({
    apiUrl: 'http://127.0.0.1:3000',
    device: 'ExponentPushToken[registered]',
    fetchImpl: async () => ({ ok: true, json: async () => ({ incident: null, acknowledgedAt: null, serverNow: '2026-11-18T10:00:01.000Z' }) }),
  });

  assert.deepEqual(result, { ok: true, incident: null, acknowledgedAt: null, serverNow: '2026-11-18T10:00:01.000Z' });
});

test('does not mark an HTTP or network failure as acknowledged', async () => {
  const httpFailure = await postIncidentAcknowledgement({
    apiUrl: 'http://127.0.0.1:3000',
    incidentId: 'incident-1',
    device: 'ExponentPushToken[test-device]',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  const networkFailure = await postIncidentAcknowledgement({
    apiUrl: 'http://127.0.0.1:3000',
    incidentId: 'incident-1',
    device: 'ExponentPushToken[test-device]',
    fetchImpl: async () => { throw new Error('Network unavailable'); },
  });

  assert.deepEqual(httpFailure, { ok: false, error: 'Server returned 503.' });
  assert.deepEqual(networkFailure, { ok: false, error: 'Network unavailable' });
});

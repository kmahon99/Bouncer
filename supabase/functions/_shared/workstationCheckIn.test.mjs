import assert from 'node:assert/strict';
import test from 'node:test';
import { handleWorkstationCheckIn } from './workstationCheckIn.mjs';

const credential = `bwc1_${'ab'.repeat(32)}`;

test('workstation check-in rejects missing or malformed credentials without contacting Supabase', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('unexpected fetch'); };
  const env = { SUPABASE_URL: 'http://localhost:54521', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };

  const missing = await handleWorkstationCheckIn(new Request('http://local/check-in', { method: 'POST' }), { env, fetchImpl });
  const malformed = await handleWorkstationCheckIn(new Request('http://local/check-in', {
    method: 'POST', headers: { 'x-workstation-credential': 'not-a-device-token' },
  }), { env, fetchImpl });

  assert.equal(missing.status, 401);
  assert.equal(malformed.status, 401);
  assert.equal(calls, 0);
});

test('workstation check-in hashes the credential and forwards only the approved incident fields', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return Response.json({
      installation_id: '9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2', state: 'active', checked_in_at: '2026-12-08T12:00:00Z',
      active_incidents: [{ incident_id: 'incident', workplace_id: 'site', workplace_name: 'Demo Office',
        title: 'Fire drill', instructions: 'Use the east exit.', internal_field: 'do not forward' }],
    });
  };
  const env = { SUPABASE_URL: 'http://localhost:54521/', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };
  const request = new Request('http://local/check-in', {
    method: 'POST', headers: { 'x-workstation-credential': credential },
  });

  const response = await handleWorkstationCheckIn(request, { env, fetchImpl });
  const body = await response.json();
  const expectedHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential))))
    .map((value) => value.toString(16).padStart(2, '0')).join('');

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(body, {
    installationId: '9b78d11a-18ce-4a8c-9d55-6ae5f18f03e2', state: 'active', checkedInAt: '2026-12-08T12:00:00Z',
    activeIncidents: [{ incidentId: 'incident', workplaceId: 'site', workplaceName: 'Demo Office',
      title: 'Fire drill', instructions: 'Use the east exit.' }],
  });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/rest\/v1\/rpc\/check_workstation_incidents$/);
  assert.equal(requests[0].options.headers.authorization, 'Bearer server-only');
  assert.equal(JSON.parse(requests[0].options.body).p_credential_hash, expectedHash);
  assert.equal(requests[0].options.body.includes(credential), false);
  assert.equal(JSON.stringify(body).includes(credential), false);
});

test('an incomplete incident lookup does not appear as a confirmed empty snapshot', async () => {
  const env = { SUPABASE_URL: 'http://localhost:54521', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };
  const response = await handleWorkstationCheckIn(new Request('http://local/check-in', {
    method: 'POST', headers: { 'x-workstation-credential': credential },
  }), { env, fetchImpl: async () => Response.json({
    installation_id: 'installation', state: 'active', checked_in_at: '2026-12-13T10:00:00Z',
    active_incidents: [{ incident_id: 'incident' }],
  }) });
  assert.equal(response.status, 503);
});

test('workstation check-in returns a generic unauthorized response for unknown credentials', async () => {
  const fetchImpl = async () => Response.json(null);
  const env = { SUPABASE_URL: 'http://localhost:54521', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };
  const response = await handleWorkstationCheckIn(new Request('http://local/check-in', {
    method: 'POST', headers: { 'x-workstation-credential': credential },
  }), { env, fetchImpl });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'unauthorized' });
});

test('workstation check-in does not reveal database failures or credential values', async () => {
  const env = { SUPABASE_URL: 'http://localhost:54521', SUPABASE_SERVICE_ROLE_KEY: 'server-only' };
  const response = await handleWorkstationCheckIn(new Request('http://local/check-in', {
    method: 'POST', headers: { 'x-workstation-credential': credential },
  }), { env, fetchImpl: async () => new Response('secret database error', { status: 500 }) });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'temporarily_unavailable' });
});

test('workstation check-in supports preflight and rejects other methods', async () => {
  const options = await handleWorkstationCheckIn(new Request('http://local/check-in', { method: 'OPTIONS' }), { env: {} });
  const get = await handleWorkstationCheckIn(new Request('http://local/check-in', { method: 'GET' }), { env: {} });
  assert.equal(options.status, 200);
  assert.match(options.headers.get('access-control-allow-headers'), /x-workstation-credential/);
  assert.equal(get.status, 405);
});

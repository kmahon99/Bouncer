import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIncidentPushMessage, classifyExpoBatch } from '../supabase/functions/_shared/expoPush.mjs';
import { handleDispatchRequest } from '../supabase/functions/_shared/dispatchIncidentPush.mjs';

const incidentId = '30000000-0000-4000-8000-000000000001';
const userId = '30000000-0000-4000-8000-000000000002';
const deliveryId = '30000000-0000-4000-8000-000000000003';
const env = {
  SUPABASE_URL: 'https://local.supabase.test',
  SUPABASE_ANON_KEY: 'publishable-test-key',
  SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
  EXPO_ACCESS_TOKEN: 'expo-test-token',
};

test('builds a generic incident notification with only the incident ID for authenticated retrieval', () => {
  const message = buildIncidentPushMessage({
    token: 'ExponentPushToken[synthetic]',
    incidentId: '30000000-0000-4000-8000-000000000001',
  });

  assert.deepEqual(message, {
    to: 'ExponentPushToken[synthetic]', sound: 'default', title: 'Bouncer incident',
    body: 'Open Bouncer now and follow the incident instructions.', priority: 'high',
    channelId: 'incidents', data: {
      source: 'supabase', incidentId: '30000000-0000-4000-8000-000000000001',
    },
  });
});

test('builds a minimal end-of-incident notification with a terminal action', () => {
  const message = buildIncidentPushMessage({
    token: 'ExponentPushToken[synthetic]',
    incidentId,
    notificationKind: 'resolution',
    incidentStatus: 'aborted',
  });
  assert.equal(message.title, 'Bouncer incident ended');
  assert.deepEqual(message.data, { source: 'supabase', incidentId, action: 'aborted' });
});

test('classifies Expo accepted tickets as provider accepted, never device delivered', () => {
  assert.deepEqual(classifyExpoBatch([{ status: 'ok', id: 'ticket-1' }], 1), [
    { state: 'provider_accepted', ticketId: 'ticket-1', errorCode: null },
  ]);
});

test('keeps provider errors sanitized and preserves device registration errors for revocation', () => {
  assert.deepEqual(classifyExpoBatch([{
    status: 'error', message: 'token=secret', details: { error: 'DeviceNotRegistered' },
  }], 1), [
    { state: 'provider_failed', ticketId: null, errorCode: 'DeviceNotRegistered' },
  ]);
  assert.deepEqual(classifyExpoBatch([{
    status: 'error', message: 'sensitive provider text', details: { error: 'unknown provider detail' },
  }], 1), [
    { state: 'provider_failed', ticketId: null, errorCode: 'expo_ticket_error' },
  ]);
});

test('marks malformed or incomplete batch responses unknown rather than claiming delivery', () => {
  assert.deepEqual(classifyExpoBatch(null, 2), [
    { state: 'provider_unknown', ticketId: null, errorCode: 'expo_response_invalid' },
    { state: 'provider_unknown', ticketId: null, errorCode: 'expo_response_invalid' },
  ]);
  assert.deepEqual(classifyExpoBatch([{ status: 'ok', id: 'ticket-1' }], 2), [
    { state: 'provider_unknown', ticketId: null, errorCode: 'expo_response_count_mismatch' },
    { state: 'provider_unknown', ticketId: null, errorCode: 'expo_response_count_mismatch' },
  ]);
});

test('authenticates manager, claims only server-scoped deliveries, then records Expo acceptance', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/v1/user')) return response({ id: userId });
    if (url.endsWith('/rpc/claim_incident_push_deliveries')) return response([{
      delivery_id: deliveryId, expo_push_token: 'ExponentPushToken[synthetic]', incident_id: incidentId,
    }]);
    if (url === 'https://exp.host/--/api/v2/push/send') return response({ data: [{ status: 'ok', id: 'ticket-test' }] });
    if (url.endsWith('/rpc/complete_incident_push_delivery')) return response(true);
    throw new Error('unexpected request');
  };

  const result = await handleDispatchRequest(request({ incidentId }), { env, fetchImpl });

  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { claimed: 1, acceptedByExpo: 1, failed: 0, unknown: 0 });
  assert.equal(calls.length, 4);
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    p_incident_id: incidentId, p_actor_user_id: userId, p_notification_kind: 'incident',
  });
  assert.deepEqual(JSON.parse(calls[2].init.body)[0].data, { source: 'supabase', incidentId });
  assert.equal(calls[2].init.headers.authorization, 'Bearer expo-test-token');
  assert.deepEqual(JSON.parse(calls[3].init.body), {
    p_delivery_id: deliveryId, p_state: 'provider_accepted', p_ticket_id: 'ticket-test', p_error_code: null,
  });
});

test('rejects unauthenticated requests without querying for tokens', async () => {
  let calls = 0;
  const result = await handleDispatchRequest(request({ incidentId }, false), {
    env, fetchImpl: async () => { calls += 1; return response({}); },
  });
  assert.equal(result.status, 401);
  assert.equal(calls, 0);
});

test('records a failed upstream network outcome as unknown and does not retry', async () => {
  const completionBodies = [];
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/auth/v1/user')) return response({ id: userId });
    if (url.endsWith('/rpc/claim_incident_push_deliveries')) return response([{
      delivery_id: deliveryId, expo_push_token: 'ExponentPushToken[synthetic]', incident_id: incidentId,
    }]);
    if (url === 'https://exp.host/--/api/v2/push/send') throw new Error('network unavailable');
    if (url.endsWith('/rpc/complete_incident_push_delivery')) {
      completionBodies.push(JSON.parse(init.body));
      return response(true);
    }
    throw new Error('unexpected request');
  };
  const result = await handleDispatchRequest(request({ incidentId }), { env, fetchImpl });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { claimed: 1, acceptedByExpo: 0, failed: 0, unknown: 1 });
  assert.deepEqual(completionBodies, [{
    p_delivery_id: deliveryId, p_state: 'provider_unknown', p_ticket_id: null,
    p_error_code: 'expo_request_result_unknown',
  }]);
});

test('dispatches terminal notices only for a server-claimed resolution delivery', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/auth/v1/user')) return response({ id: userId });
    if (url.endsWith('/rpc/claim_incident_push_deliveries')) return response([{
      delivery_id: deliveryId, expo_push_token: 'ExponentPushToken[synthetic]',
      incident_id: incidentId, notification_kind: 'resolution', incident_status: 'aborted',
    }]);
    if (url === 'https://exp.host/--/api/v2/push/send') return response({ data: [{ status: 'ok', id: 'end-ticket' }] });
    if (url.endsWith('/rpc/complete_incident_push_delivery')) return response(true);
    throw new Error('unexpected request');
  };
  const result = await handleDispatchRequest(request({ incidentId, notificationKind: 'resolution' }), { env, fetchImpl });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { claimed: 1, acceptedByExpo: 1, failed: 0, unknown: 0 });
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    p_incident_id: incidentId, p_actor_user_id: userId, p_notification_kind: 'resolution',
  });
  assert.deepEqual(JSON.parse(calls[2].init.body)[0].data, { source: 'supabase', incidentId, action: 'aborted' });
});

function request(body, authenticated = true) {
  return new Request('https://function.test/dispatch', {
    method: 'POST',
    headers: authenticated ? { authorization: 'Bearer user-jwt', 'content-type': 'application/json' } : { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchQueuedIncidentPush } from '../supabase/functions/_shared/dispatchIncidentPush.mjs';

test('a service worker dispatches queued alerts and terminal notices without a manager session', async () => {
  const calls = [];
  const incidentId = 'c0d91111-1111-4111-8111-111111111111';
  const deliveries = [
    { delivery_id: 'alert', incident_id: incidentId, notification_kind: 'incident', incident_status: 'active' },
    { delivery_id: 'end', incident_id: incidentId, notification_kind: 'resolution', incident_status: 'resolved' },
  ].map((row) => ({ ...row, expo_push_token: 'ExponentPushToken[synthetic]' }));
  const result = await dispatchQueuedIncidentPush({
    env: { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service', EXPO_ACCESS_TOKEN: 'expo' },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/claim_queued_incident_push_deliveries')) {
        assert.equal(init.headers.authorization, 'Bearer service');
        assert.deepEqual(JSON.parse(init.body), {});
        return Response.json(deliveries);
      }
      if (url.startsWith('https://exp.host/')) {
        assert.equal(init.headers.authorization, 'Bearer expo');
        return Response.json({ data: [{ status: 'ok', id: 'one' }, { status: 'ok', id: 'two' }] });
      }
      assert.match(url, /\/complete_incident_push_delivery$/);
      return Response.json(true);
    },
  });
  assert.deepEqual(await result.json(), { claimed: 2, acceptedByExpo: 2, failed: 0, unknown: 0 });
  assert.equal(calls.length, 4);
  assert.deepEqual(JSON.parse(calls[1].init.body).map(({ data }) => data), [
    { source: 'supabase', incidentId },
    { source: 'supabase', incidentId, action: 'resolved' },
  ]);
});

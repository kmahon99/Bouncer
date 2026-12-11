import { buildIncidentPushMessage, classifyExpoBatch } from './expoPush.mjs';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function handleDispatchRequest(request, { env, fetchImpl = fetch }) {
  if (request.method === 'OPTIONS') return json({ ok: true });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authorization = request.headers.get('authorization');
  const supabaseUrl = env.SUPABASE_URL;
  const publicKey = env.SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const expoAccessToken = env.EXPO_ACCESS_TOKEN;
  if (!authorization?.startsWith('Bearer ') || !supabaseUrl || !publicKey) {
    return json({ error: 'configuration_or_authentication_unavailable' }, authorization ? 503 : 401);
  }
  if (!serviceKey || !expoAccessToken) return json({ error: 'sender_not_configured' }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  if (typeof body?.incidentId !== 'string' || !uuidPattern.test(body.incidentId)) {
    return json({ error: 'invalid_incident_id' }, 400);
  }
  const notificationKind = body.notificationKind ?? 'incident';
  if (!['incident', 'resolution'].includes(notificationKind)) {
    return json({ error: 'invalid_notification_kind' }, 400);
  }

  const authResponse = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: publicKey, authorization },
  }).catch(() => null);
  if (!authResponse?.ok) return json({ error: 'unauthorized' }, 401);
  const user = await authResponse.json().catch(() => null);
  if (typeof user?.id !== 'string' || !uuidPattern.test(user.id)) return json({ error: 'unauthorized' }, 401);

  return dispatchBatch({
    env, fetchImpl, claimRpc: 'claim_incident_push_deliveries',
    claimArgs: {
      p_incident_id: body.incidentId,
      p_actor_user_id: user.id,
      p_notification_kind: notificationKind,
    },
  });
}

export function dispatchQueuedIncidentPush({ env, fetchImpl = fetch }) {
  return dispatchBatch({ env, fetchImpl, claimRpc: 'claim_queued_incident_push_deliveries', claimArgs: {} });
}

async function dispatchBatch({ env, fetchImpl, claimRpc, claimArgs }) {
  const { SUPABASE_URL: supabaseUrl, SUPABASE_SERVICE_ROLE_KEY: serviceKey, EXPO_ACCESS_TOKEN: expoAccessToken } = env;
  if (!supabaseUrl || !serviceKey || !expoAccessToken) return json({ error: 'sender_not_configured' }, 503);

  const supabaseHeaders = {
    apikey: serviceKey,
    authorization: `Bearer ${serviceKey}`,
    'content-type': 'application/json',
  };
  const claimResponse = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/${claimRpc}`, {
    method: 'POST', headers: supabaseHeaders,
    body: JSON.stringify(claimArgs),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!claimResponse?.ok) {
    const forbidden = claimResponse?.status === 400 || claimResponse?.status === 403;
    return json({ error: forbidden ? 'forbidden_or_inactive' : 'claim_failed' }, forbidden ? 403 : 502);
  }
  const deliveries = await claimResponse.json().catch(() => null);
  if (!Array.isArray(deliveries)) return json({ error: 'claim_response_invalid' }, 502);
  if (deliveries.length === 0) return json({ claimed: 0, acceptedByExpo: 0, failed: 0, unknown: 0 });

  let outcomes;
  try {
    const messages = deliveries.map((delivery) => buildIncidentPushMessage({
      token: delivery.expo_push_token,
      incidentId: delivery.incident_id,
      notificationKind: delivery.notification_kind,
      incidentStatus: delivery.incident_status,
    }));
    const expoResponse = await fetchImpl('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        accept: 'application/json', 'content-type': 'application/json',
        authorization: `Bearer ${expoAccessToken}`,
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(30_000),
    });
    if (!expoResponse.ok) {
      outcomes = deliveries.map(() => ({ state: 'provider_unknown', ticketId: null, errorCode: `expo_http_${expoResponse.status}` }));
    } else {
      const payload = await expoResponse.json().catch(() => null);
      outcomes = classifyExpoBatch(payload?.data, deliveries.length);
    }
  } catch {
    outcomes = deliveries.map(() => ({ state: 'provider_unknown', ticketId: null, errorCode: 'expo_request_result_unknown' }));
  }

  const completions = await Promise.all(deliveries.map(async (delivery, index) => {
    const outcome = outcomes[index];
    const response = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/complete_incident_push_delivery`, {
      method: 'POST', headers: supabaseHeaders,
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        p_delivery_id: delivery.delivery_id,
        p_state: outcome.state,
        p_ticket_id: outcome.ticketId,
        p_error_code: outcome.errorCode,
      }),
    }).catch(() => null);
    return response?.ok === true;
  }));
  if (completions.some((ok) => !ok)) return json({ error: 'completion_recording_incomplete' }, 502);

  return json({
    claimed: deliveries.length,
    acceptedByExpo: outcomes.filter((item) => item.state === 'provider_accepted').length,
    failed: outcomes.filter((item) => item.state === 'provider_failed').length,
    unknown: outcomes.filter((item) => item.state === 'provider_unknown').length,
  });
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json' },
  });
}

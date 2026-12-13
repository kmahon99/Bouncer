const corsHeaders = {
  'Access-Control-Allow-Headers': 'content-type, x-workstation-credential',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
};
const credentialPattern = /^bwc1_[0-9a-f]{64}$/;

export async function handleWorkstationCheckIn(request, { env, fetchImpl = fetch }) {
  if (request.method === 'OPTIONS') return json({ ok: true });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const credential = request.headers.get('x-workstation-credential');
  if (!credentialPattern.test(credential ?? '')) return json({ error: 'unauthorized' }, 401);

  const supabaseUrl = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return json({ error: 'temporarily_unavailable' }, 503);

  const hash = await sha256Hex(credential);
  const response = await fetchImpl(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/check_workstation_incidents`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ p_credential_hash: hash }),
  }).catch(() => null);

  if (!response?.ok) return json({ error: 'temporarily_unavailable' }, 503);
  const identity = await response.json().catch(() => null);
  if (!identity || typeof identity.installation_id !== 'string' || identity.state !== 'active' ||
      typeof identity.checked_in_at !== 'string') {
    return json({ error: 'unauthorized' }, 401);
  }
  if (!Array.isArray(identity.active_incidents) || identity.active_incidents.some((incident) =>
    !incident || !['incident_id', 'workplace_id', 'workplace_name', 'title', 'instructions']
      .every((field) => typeof incident[field] === 'string' && incident[field].trim()))) {
    return json({ error: 'temporarily_unavailable' }, 503);
  }

  return json({
    installationId: identity.installation_id,
    state: identity.state,
    checkedInAt: identity.checked_in_at,
    activeIncidents: identity.active_incidents.map((incident) => ({
      incidentId: incident.incident_id,
      workplaceId: incident.workplace_id,
      workplaceName: incident.workplace_name,
      title: incident.title,
      instructions: incident.instructions,
    })),
  });
}

async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

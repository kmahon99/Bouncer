export const INCIDENT_API_URL_KEY = 'bouncer.incident.apiUrl';
export const INCIDENT_PUSH_TOKEN_KEY = 'bouncer.incident.pushToken';

/** @template T @param {Promise<T>} operation */
export async function withIncidentCheckDeadline(operation, timeoutMs = 8_000) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Bouncer did not respond in time.')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** @param {() => Promise<string | void>} refresh @param {() => boolean} isForeground */
export async function refreshIncidentOnForeground(refresh, isForeground, retryDelayMs = 1_500) {
  if (await refresh() !== 'hosted-empty' || !isForeground()) return;
  await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  if (isForeground()) await refresh();
}

export function normalizeApiUrl(value) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

export function createIncidentSessionStore(secureStore) {
  return {
    async load(apiUrlFallback = '') {
      const [savedApiUrl, pushToken] = await Promise.all([
        secureStore.getItemAsync(INCIDENT_API_URL_KEY),
        secureStore.getItemAsync(INCIDENT_PUSH_TOKEN_KEY),
      ]);
      return {
        apiUrl: normalizeApiUrl(savedApiUrl) || normalizeApiUrl(apiUrlFallback),
        pushToken: typeof pushToken === 'string' && pushToken.length > 0 ? pushToken : null,
      };
    },

    async saveApiUrl(value) {
      const apiUrl = normalizeApiUrl(value);
      if (apiUrl) await secureStore.setItemAsync(INCIDENT_API_URL_KEY, apiUrl);
      else await secureStore.deleteItemAsync(INCIDENT_API_URL_KEY);
      return apiUrl;
    },

    async savePushToken(value) {
      if (typeof value !== 'string' || value.length === 0) {
        await secureStore.deleteItemAsync(INCIDENT_PUSH_TOKEN_KEY);
        return null;
      }
      await secureStore.setItemAsync(INCIDENT_PUSH_TOKEN_KEY, value);
      return value;
    },
  };
}

/** Fetches server truth so launching the app directly still opens an active incident. */
export async function getActiveIncident({ apiUrl, device, fetchImpl = globalThis.fetch }) {
  const normalizedApiUrl = normalizeApiUrl(apiUrl);
  if (!normalizedApiUrl) return { ok: false, error: 'Local server address is not configured.' };
  if (typeof device !== 'string' || device.length === 0) return { ok: false, error: 'Device registration was not restored.' };

  try {
    const query = new URLSearchParams({ device });
    const response = await fetchImpl(`${normalizedApiUrl}/api/incidents/active?${query}`);
    if (!response.ok) return { ok: false, error: `Server returned ${response.status}.` };
    const body = await response.json();
    if (body.incident !== null && (!body.incident || typeof body.incident !== 'object')) {
      return { ok: false, error: 'Server returned an invalid active incident.' };
    }
    return {
      ok: true,
      incident: body.incident,
      acknowledgedAt: typeof body.acknowledgedAt === 'string' ? body.acknowledgedAt : null,
      serverNow: typeof body.serverNow === 'string' ? body.serverNow : null,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Network request failed.' };
  }
}

/**
 * @template Incident, LocalResult
 * @param {(() => Promise<Incident[]>) | null} loadAuthenticated
 * @param {(() => Promise<LocalResult>) | null} loadLocal
 * @returns {Promise<{ source: 'supabase', incidents: Incident[] } | { source: 'local', result: LocalResult }>}
 */
export async function loadActiveIncidentForSession(loadAuthenticated, loadLocal) {
  if (loadAuthenticated) {
    const incidents = await loadAuthenticated();
    if (incidents.length || !loadLocal) return { source: 'supabase', incidents };
  }
  if (!loadLocal) return { source: 'supabase', incidents: [] };
  return { source: 'local', result: await loadLocal() };
}

/**
 * @param {{ apiUrl: string, incidentId: string, device: string | null, acknowledgedAt?: string, fetchImpl?: typeof fetch }} options
 * @returns {Promise<{ ok: true, acknowledgedAt: string, serverNow?: string } | { ok: false, error: string }>}
 */
export async function postIncidentAcknowledgement({
  apiUrl,
  incidentId,
  device,
  acknowledgedAt = new Date().toISOString(),
  fetchImpl = globalThis.fetch,
}) {
  const normalizedApiUrl = normalizeApiUrl(apiUrl);
  if (!normalizedApiUrl) return { ok: false, error: 'Local server address is not configured.' };
  if (typeof device !== 'string' || device.length === 0) {
    return { ok: false, error: 'Device registration was not restored.' };
  }

  try {
    const response = await fetchImpl(`${normalizedApiUrl}/api/incidents/${encodeURIComponent(incidentId)}/acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acknowledgedAt, device, locationStatus: 'pending' }),
    });
    if (!response.ok) return { ok: false, error: `Server returned ${response.status}.` };
    const result = { ok: true, acknowledgedAt };
    try {
      const body = await response.json();
      if (typeof body.serverNow === 'string') result.serverNow = body.serverNow;
    } catch {}
    return result;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Network request failed.' };
  }
}

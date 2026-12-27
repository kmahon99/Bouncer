const SESSION_KEY = 'bouncer.employee-session.v1';
const REFRESH_EARLY_MS = 60_000;

export function createEmployeeDeviceRegistrar({ url, publicKey, sessionStore, fetchImpl = fetch, now = Date.now, sessionKey = SESSION_KEY }) {
  const baseUrl = String(url ?? '').replace(/\/+$/, '');
  if (!baseUrl || typeof publicKey !== 'string' ||
      !(publicKey.startsWith('sb_publishable_') || isAnonKey(publicKey))) {
    throw new Error('Configure a Supabase URL and publishable or anon key.');
  }
  if (!sessionStore?.getItemAsync || !sessionStore?.setItemAsync || !sessionStore?.deleteItemAsync) {
    throw new Error('Secure session storage is unavailable.');
  }

  let session = null;
  let deviceInstallationId = null;
  let sessionRefresh = null;

  async function request(path, { method = 'GET', body, authenticated = false } = {}) {
    const headers = { apikey: publicKey, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated) {
      await ensureFreshSession();
      if (!session?.accessToken) throw new Error('Please sign in with your employee account first.');
      headers.Authorization = `Bearer ${session.accessToken}`;
    }
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && authenticated) await clearSession();
      const message = typeof payload?.msg === 'string' ? payload.msg
        : typeof payload?.message === 'string' ? payload.message
          : typeof payload?.error_description === 'string' ? payload.error_description
            : 'The request could not be completed.';
      throw new Error(response.status === 401 ? 'Your employee session expired. Sign in again.' : message);
    }
    return payload;
  }

  async function ensureFreshSession() {
    if (!session) throw new Error('Please sign in with your employee account first.');
    if (session.expiresAt - now() > REFRESH_EARLY_MS) return;
    if (!sessionRefresh) {
      const previous = session;
      sessionRefresh = request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: previous.refreshToken },
      }).then(async (refreshed) => {
        if (session !== previous) return;
        session = normalizeSession(refreshed, now, previous.user);
        await saveSession();
      }).finally(() => {
        sessionRefresh = null;
      });
    }
    await sessionRefresh;
  }

  async function saveSession() {
    await sessionStore.setItemAsync(sessionKey, JSON.stringify({ ...session, deviceInstallationId }));
  }

  async function clearSession() {
    session = null;
    deviceInstallationId = null;
    await sessionStore.deleteItemAsync(sessionKey);
  }

  return {
    async loadSession() {
      const saved = await sessionStore.getItemAsync(sessionKey);
      if (!saved) return null;
      try {
        const parsed = JSON.parse(saved);
        if (!parsed?.accessToken || !parsed?.refreshToken || !parsed?.user?.id || !Number.isFinite(parsed.expiresAt)) {
          await clearSession();
          return null;
        }
        session = parsed;
        deviceInstallationId = typeof parsed.deviceInstallationId === 'string' ? parsed.deviceInstallationId : null;
        await ensureFreshSession();
        return { id: session.user.id, email: session.user.email ?? '' };
      } catch {
        await clearSession();
        return null;
      }
    },

    async signIn({ email, password }) {
      await clearSession();
      if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
        throw new Error('Enter your employee email and password.');
      }
      const result = await request('/auth/v1/token?grant_type=password', {
        method: 'POST',
        body: { email: email.trim().toLowerCase(), password },
      });
      session = normalizeSession(result, now, { id: result.user?.id, email: result.user?.email ?? email.trim().toLowerCase() });
      if (!session.user.id) {
        await clearSession();
        throw new Error('Supabase returned no employee account identity.');
      }
      await saveSession();
      return { id: session.user.id, email: session.user.email };
    },

    /** @param {{ expoPushToken: string, platform: string, deviceName?: string | null }} options */
    async registerDevice({ expoPushToken, platform, deviceName = null }) {
      if (typeof expoPushToken !== 'string' || !/^ExponentPushToken\[[A-Za-z0-9_-]+\]$/.test(expoPushToken)) {
        throw new Error('A valid Expo push token is required.');
      }
      if (platform !== 'android') throw new Error('Only Android employee phones can be registered in this MVP slice.');
      if (deviceName !== null && (typeof deviceName !== 'string' || deviceName.length > 120)) {
        throw new Error('Device name must be 120 characters or fewer.');
      }
      const result = await request('/rest/v1/rpc/register_employee_device', {
        method: 'POST', authenticated: true,
        body: { p_expo_push_token: expoPushToken, p_platform: platform, p_device_name: deviceName },
      });
      if (typeof result !== 'string' || !result) throw new Error('The device registration did not return an installation ID.');
      deviceInstallationId = result;
      await saveSession();
      return result;
    },

    /** @param {{status: string}} permission */
    async reportNotificationPermission(permission) {
      if (!deviceInstallationId) return false;
      return request('/rest/v1/rpc/report_android_notification_permission', {
        method: 'POST', authenticated: true,
        body: { p_installation_id: deviceInstallationId, p_granted: permission.status === 'granted' },
      });
    },

    async unregisterDevice(expoPushToken) {
      if (typeof expoPushToken !== 'string' || !expoPushToken) throw new Error('Registered push token is required.');
      const result = await request('/rest/v1/rpc/unregister_employee_device', {
        method: 'POST', authenticated: true, body: { p_expo_push_token: expoPushToken },
      });
      if (result !== true) throw new Error('This phone is not registered to the signed-in employee account.');
    },

    async getActiveIncidents() {
      const result = await request('/rest/v1/rpc/get_my_active_incidents', {
        method: 'POST', authenticated: true, body: {},
      });
      if (!Array.isArray(result)) throw new Error('The active incident response was invalid.');
      return result;
    },

    /** @param {{latitude: number, longitude: number, accuracyMeters: number, capturedAt: string}} fix */
    async reportSafe(incidentId, fix) {
      if (!deviceInstallationId) throw new Error('Register this phone before reporting safe.');
      const result = await request('/rest/v1/rpc/report_my_incident_safe', {
        method: 'POST',
        authenticated: true,
        body: {
          p_incident_id: incidentId,
          p_device_installation_id: deviceInstallationId,
          p_latitude: fix.latitude,
          p_longitude: fix.longitude,
          p_accuracy_meters: fix.accuracyMeters,
          p_captured_at: fix.capturedAt,
        },
      });
      if (typeof result?.status !== 'string') throw new Error('Bouncer could not confirm the report.');
      return result;
    },

    async acknowledgeIncident(incidentId) {
      if (typeof incidentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(incidentId)) {
        throw new Error('A valid incident ID is required.');
      }
      if (!deviceInstallationId) throw new Error('Register this phone before acknowledging an incident.');
      const result = await request('/rest/v1/rpc/acknowledge_my_incident', {
        method: 'POST', authenticated: true,
        body: { p_incident_id: incidentId, p_device_installation_id: deviceInstallationId },
      });
      if (typeof result !== 'string' || !Number.isFinite(Date.parse(result))) {
        throw new Error('The incident acknowledgement response was invalid.');
      }
      return result;
    },

    async signOut({ expoPushToken } = {}) {
      if (session?.accessToken) {
        if (expoPushToken) await this.unregisterDevice(expoPushToken);
        try {
          await fetchImpl(`${baseUrl}/auth/v1/logout`, {
            method: 'POST', headers: { apikey: publicKey, Authorization: `Bearer ${session.accessToken}` },
          });
        } catch { /* Local credentials still need clearing when offline. */ }
      }
      await clearSession();
    },
  };
}

export function resolveSupabaseUrlForDevice(configuredUrl, localServerUrl) {
  const supabase = new URL(configuredUrl);
  const server = new URL(localServerUrl);
  if (['localhost', '127.0.0.1', '[::1]'].includes(supabase.hostname) &&
      !['localhost', '127.0.0.1', '[::1]'].includes(server.hostname)) {
    supabase.hostname = server.hostname;
  }
  return supabase.toString().replace(/\/$/, '');
}

function normalizeSession(result, now, user) {
  if (typeof result?.access_token !== 'string' || !result.access_token ||
      typeof result?.refresh_token !== 'string' || !result.refresh_token ||
      !Number.isFinite(result?.expires_in)) {
    throw new Error('Supabase returned an incomplete employee session.');
  }
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    expiresAt: now() + result.expires_in * 1000,
    user: { id: user?.id ?? result.user?.id ?? '', email: user?.email ?? result.user?.email ?? '' },
  };
}

function isAnonKey(key) {
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'anon';
  } catch {
    return false;
  }
}

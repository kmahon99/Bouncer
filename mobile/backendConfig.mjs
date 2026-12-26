import { resolveSupabaseUrlForDevice } from './employeeDeviceRegistration.mjs';
import { isPublicKey } from './supabaseManager.mjs';

export async function loadBackendConfig({
  hostedUrl = '', hostedKey = '', localApiUrl = '', allowLocal = false, fetchImpl = fetch,
}) {
  if (hostedUrl || hostedKey) {
    let url;
    try {
      url = new URL(hostedUrl);
    } catch {
      throw new Error('Configure an HTTPS Supabase project URL.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('Configure an HTTPS Supabase project URL without a path or credentials.');
    }
    if (!isPublicKey(hostedKey)) throw new Error('Configure a Supabase publishable key.');
    return { url: url.origin, publicKey: hostedKey };
  }
  if (!allowLocal || !localApiUrl) throw new Error('Bouncer is not configured for this build.');
  const response = await fetchImpl(`${localApiUrl}/api/admin/config`, { cache: 'no-store' });
  const config = await response.json();
  if (!response.ok || !config.enabled || !isPublicKey(config.publicKey)) {
    throw new Error('Bouncer sign-in is not configured on the development server.');
  }
  return { url: resolveSupabaseUrlForDevice(config.url, localApiUrl), publicKey: config.publicKey };
}

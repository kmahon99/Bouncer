export function getSupabasePublicConfig(environment = process.env) {
  const rawUrl = environment.SUPABASE_URL?.trim();
  const publicKey = (environment.SUPABASE_PUBLISHABLE_KEY ?? environment.SUPABASE_ANON_KEY)?.trim();
  if (!rawUrl || !isSafePublicKey(publicKey)) return { enabled: false };

  try {
    const url = new URL(rawUrl);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !localHttp) return { enabled: false };
    return { enabled: true, url: url.toString().replace(/\/$/, ''), publicKey };
  } catch {
    return { enabled: false };
  }
}

function isSafePublicKey(key) {
  if (typeof key !== 'string') return false;
  if (key.startsWith('sb_publishable_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded));
    return payload.role === 'anon';
  } catch {
    return false;
  }
}

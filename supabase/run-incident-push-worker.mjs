import { setTimeout as delay } from 'node:timers/promises';
import { dispatchQueuedIncidentPush } from './functions/_shared/dispatchIncidentPush.mjs';

const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'EXPO_ACCESS_TOKEN'];
const env = process.env;
const missing = required.filter((name) => !env[name]);
if (missing.length) {
  console.error('Missing worker environment variables:', missing.join(', '));
  process.exitCode = 1;
} else {
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { stopping = true; });
  }
  console.info('Incident push worker started.');
  while (!stopping) {
    const response = await dispatchQueuedIncidentPush({ env });
    const result = await response.json();
    if (!response.ok) console.error('Incident push worker:', result.error);
    else if (result.claimed) console.info('Incident push batch:', result);
    if (!stopping) await delay(5000);
  }
}

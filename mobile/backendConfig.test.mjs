import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from './backendConfig.mjs';
import { loadActiveIncidentForSession } from './incidentSession.mjs';

test('hosted demo resolves its HTTPS project without requesting local configuration', async () => {
  const config = await loadBackendConfig({
    hostedUrl: 'https://demo.supabase.co/',
    hostedKey: 'sb_publishable_demo',
    localApiUrl: 'http://127.0.0.1:3000',
    allowLocal: true,
    fetchImpl: async () => assert.fail('The hosted build contacted the development server'),
  });
  assert.deepEqual(config, { url: 'https://demo.supabase.co', publicKey: 'sb_publishable_demo' });
});

test('invalid hosted configuration and an unconfigured release fail closed', async () => {
  const fetchImpl = async () => assert.fail('Unexpected local fallback');
  await assert.rejects(loadBackendConfig({
    hostedUrl: 'http://demo.supabase.co', hostedKey: 'sb_publishable_demo', allowLocal: true, fetchImpl,
  }), /HTTPS/);
  await assert.rejects(loadBackendConfig({
    hostedUrl: 'https://demo.supabase.co', hostedKey: 'sb_secret_demo', allowLocal: true, fetchImpl,
  }), /publishable/);
  await assert.rejects(loadBackendConfig({ allowLocal: false, fetchImpl }), /not configured/);
});

test('an empty hosted incident lookup does not require a local fallback', async () => {
  assert.deepEqual(await loadActiveIncidentForSession(async () => [], null), { source: 'supabase', incidents: [] });
});

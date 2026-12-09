import test from 'node:test';
import assert from 'node:assert/strict';
import { getSupabasePublicConfig } from './supabaseManagerConfig.mjs';

test('returns the Supabase URL and publishable client key without exposing server credentials', () => {
  assert.deepEqual(getSupabasePublicConfig({
    SUPABASE_URL: 'http://127.0.0.1:54321/',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local-example',
    SUPABASE_SERVICE_ROLE_KEY: 'must-never-be-returned',
  }), { enabled: true, url: 'http://127.0.0.1:54321', publicKey: 'sb_publishable_local-example' });
});

test('accepts the legacy anon JWT key but refuses to publish service-role credentials', () => {
  const anon = `header.${encodeJwtPayload({ role: 'anon' })}.signature`;
  const service = `header.${encodeJwtPayload({ role: 'service_role' })}.signature`;
  assert.equal(getSupabasePublicConfig({ SUPABASE_URL: 'https://local.test', SUPABASE_ANON_KEY: anon }).enabled, true);
  assert.equal(getSupabasePublicConfig({ SUPABASE_URL: 'https://local.test', SUPABASE_ANON_KEY: service }).enabled, false);
});

function encodeJwtPayload(payload) {
  return btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

test('reports configuration unavailable instead of returning an unsafe or incomplete key', () => {
  assert.deepEqual(getSupabasePublicConfig({ SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'not-a-key' }), { enabled: false });
  assert.deepEqual(getSupabasePublicConfig({}), { enabled: false });
});

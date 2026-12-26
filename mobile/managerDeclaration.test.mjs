import test from 'node:test';
import assert from 'node:assert/strict';
import { loadManagerDeclarationOptions } from './managerDeclarationOptions.mjs';

test('mobile declaration lists only published procedures for a site with no active incident', async () => {
  const published = { id: 'fire', publishedVersion: { id: 'version' } };
  const client = {
    loadSiteIncidents: async () => [{ status: 'resolved' }],
    loadSitePolicies: async () => [published, { id: 'draft' }],
  };
  assert.deepEqual(await loadManagerDeclarationOptions(client, 'office'), {
    activeIncident: null, policies: [published],
  });
});

test('an active incident or unreadable status prevents mobile declaration', async () => {
  const client = {
    loadSiteIncidents: async () => [{ id: 'drill', status: 'active' }],
    loadSitePolicies: async () => assert.fail('Should not load policies'),
  };
  assert.deepEqual(await loadManagerDeclarationOptions(client, 'office'), {
    activeIncident: { id: 'drill', status: 'active' }, policies: [],
  });
  client.loadSiteIncidents = async () => { throw new Error('Connection lost'); };
  await assert.rejects(loadManagerDeclarationOptions(client, 'office'), /Connection lost/);
});

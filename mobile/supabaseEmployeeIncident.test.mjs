import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmployeeIncident, normalizeEmployeeIncidents } from './supabaseEmployeeIncident.mjs';

test('recognizes only authenticated Supabase terminal notification actions', async () => {
  const { getSupabaseTerminalAction } = await import('./supabaseEmployeeIncident.mjs');
  assert.equal(getSupabaseTerminalAction({ source: 'supabase', action: 'resolved' }), 'resolved');
  assert.equal(getSupabaseTerminalAction({ source: 'supabase', action: 'aborted' }), 'aborted');
  assert.equal(getSupabaseTerminalAction({ source: 'local', action: 'resolved' }), null);
  assert.equal(getSupabaseTerminalAction({ source: 'supabase', action: 'complete' }), null);
});

test('maps the employee-only active incident payload and first configured assembly point', () => {
  const incident = normalizeEmployeeIncident({
    incidentId: 'incident-id', workplaceId: 'workplace-id', title: 'Fire evacuation',
    protocol: 'Use the east exit.',
    assemblyPoints: [{ name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 }],
    acknowledgedAt: null,
  });

  assert.deepEqual(incident, {
    id: 'incident-id', workplaceId: 'workplace-id', title: 'Fire evacuation',
    protocol: 'Use the east exit.',
    assemblyArea: { name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 },
    source: 'supabase', acknowledgedAt: null,
  });
});

test('keeps missing or invalid assembly coordinates unavailable instead of inventing a location', () => {
  const incident = normalizeEmployeeIncident({
    incidentId: 'incident-id', title: 'Fire evacuation', protocol: 'Evacuate.',
    assemblyPoints: [{ name: 'Courtyard', latitude: null, longitude: -0.1, radiusMeters: 25 }],
  });

  assert.equal(incident.assemblyArea, null);
});

test('rejects incomplete incident instructions instead of falling back to demo procedure', () => {
  assert.throws(() => normalizeEmployeeIncident({ incidentId: 'incident-id', title: 'Fire evacuation' }), /incomplete/i);
});

test('preserves all active incidents so the app can ask the employee to choose', () => {
  const incidents = normalizeEmployeeIncidents([
    { incidentId: 'one', title: 'Fire evacuation', protocol: 'Exit.' },
    { incidentId: 'two', title: 'Fire evacuation', protocol: 'Shelter.' },
  ]);

  assert.deepEqual(incidents.map(({ id }) => id), ['one', 'two']);
});

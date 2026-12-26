import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmployeeIncident, normalizeEmployeeIncidents, requestReportSafePermission } from './supabaseEmployeeIncident.mjs';

test('Report safe confirms acknowledgement before asking for location permission', async () => {
  const calls = [];
  const options = {
    acknowledged: false,
    acknowledge: async () => { calls.push('acknowledge'); return true; },
    isCurrent: () => true,
    requestPermission: async () => { calls.push('location'); return { status: 'denied' }; },
  };
  assert.deepEqual(await requestReportSafePermission(options), { status: 'denied' });
  assert.deepEqual(calls, ['acknowledge', 'location']);
  calls.length = 0;
  assert.equal(await requestReportSafePermission({ ...options, acknowledge: async () => false }), null);
  assert.equal(await requestReportSafePermission({ ...options, acknowledged: true, isCurrent: () => false }), null);
  assert.deepEqual(calls, []);
  await requestReportSafePermission({ ...options, acknowledged: true });
  assert.deepEqual(calls, ['location']);
});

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
    policyVersion: 8,
    assemblyPoints: [{ name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 }],
    acknowledgedAt: null,
  });

  assert.deepEqual(incident, {
    id: 'incident-id', workplaceId: 'workplace-id', title: 'Fire evacuation',
    protocol: 'Use the east exit.',
    policyVersion: 8,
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

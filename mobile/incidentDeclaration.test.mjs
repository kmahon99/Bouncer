import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmIncidentDeclaration, createIncidentDeclarationReview } from './incidentDeclaration.mjs';

const site = { id: 'site-1', name: 'Dublin Office' };
const policy = {
  id: 'fire-1', name: 'Fire evacuation',
  publishedVersion: {
    id: 'version-7', version: 7, instructions: 'Use the east stairs.',
    assemblyPoints: [{ name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 }],
    publishedAt: '2026-12-14T10:00:00Z',
  },
};

test('declaration review preserves the exact site, policy version, instructions, and assembly areas', () => {
  const review = createIncidentDeclarationReview(site, policy);
  policy.publishedVersion.instructions = 'Changed after the review.';
  policy.publishedVersion.assemblyPoints[0].radiusMeters = 5;
  assert.deepEqual(review, {
    workplaceId: 'site-1', workplaceName: 'Dublin Office', incidentTypeId: 'fire-1',
    incidentTypeName: 'Fire evacuation', policyVersionId: 'version-7', version: 7,
    instructions: 'Use the east stairs.',
    assemblyPoints: [{ name: 'Courtyard', latitude: 51.5, longitude: -0.1, radiusMeters: 25 }],
    publishedAt: '2026-12-14T10:00:00Z',
  });
});

test('cannot create a declaration review without a published version', () => {
  assert.throws(() => createIncidentDeclarationReview(site, { id: 'fire-1', name: 'Fire evacuation' }), /published version/i);
});

test('confirmation submits only the site, policy, and exact version the manager reviewed', async () => {
  const review = createIncidentDeclarationReview(site, policy);
  const calls = [];
  const result = await confirmIncidentDeclaration(review, async (input) => {
    calls.push(input);
    return 'incident-1';
  });
  assert.equal(result, 'incident-1');
  assert.deepEqual(calls, [{ workplaceId: 'site-1', incidentTypeId: 'fire-1', policyVersionId: 'version-7' }]);
});

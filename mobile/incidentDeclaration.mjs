export function createIncidentDeclarationReview(site, policy) {
  const version = policy?.publishedVersion;
  if (!site?.id || !policy?.id || !version?.id) {
    throw new Error('Choose a policy with a published version before reviewing an incident declaration.');
  }
  const assemblyPoints = Object.freeze((version.assemblyPoints ?? []).map((point) => Object.freeze({ ...point })));
  return Object.freeze({
    workplaceId: site.id,
    workplaceName: site.name || 'Workplace',
    incidentTypeId: policy.id,
    incidentTypeName: policy.name || 'Incident',
    policyVersionId: version.id,
    version: version.version,
    instructions: version.instructions,
    assemblyPoints,
    publishedAt: version.publishedAt,
  });
}

export async function confirmIncidentDeclaration(review, declare) {
  if (!review?.workplaceId || !review?.incidentTypeId || !review?.policyVersionId) {
    throw new Error('A reviewed published policy is required before declaration.');
  }
  if (typeof declare !== 'function') throw new Error('Incident declaration is unavailable.');
  return declare({
    workplaceId: review.workplaceId,
    incidentTypeId: review.incidentTypeId,
    policyVersionId: review.policyVersionId,
  });
}

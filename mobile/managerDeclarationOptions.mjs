export async function loadManagerDeclarationOptions(client, workplaceId) {
  const incidents = await client.loadSiteIncidents(workplaceId);
  const activeIncident = incidents.find((incident) => incident.status === 'active') ?? null;
  if (activeIncident) {
    return { activeIncident, policies: [] };
  }
  const policies = await client.loadSitePolicies(workplaceId);
  return { activeIncident, policies: policies.filter((policy) => policy.publishedVersion?.id) };
}

const REFRESH_EARLY_MS = 60_000;

export function createSupabaseManagerClient({ url, publicKey, fetchImpl = fetch, now = Date.now }) {
  const baseUrl = String(url ?? '').replace(/\/+$/, '');
  if (!baseUrl || !isPublicKey(publicKey)) {
    throw new Error('Configure a Supabase project URL and a publishable or anon key. Never use a secret or service-role key in the browser.');
  }

  let session = null;
  let authorizedSites = null;

  async function request(path, { method = 'GET', body, authenticated = false } = {}) {
    const headers = { apikey: publicKey, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated) {
      await ensureFreshSession();
      if (!session?.accessToken) throw new Error('Please sign in to continue.');
      headers.Authorization = `Bearer ${session.accessToken}`;
    }
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401) {
        session = null;
        authorizedSites = null;
      }
      const message = typeof payload?.msg === 'string' ? payload.msg
        : typeof payload?.message === 'string' ? payload.message
          : typeof payload?.error_description === 'string' ? payload.error_description
            : 'The request could not be completed.';
      throw new Error(response.status === 401 ? 'Your session has expired. Please sign in again.' : message);
    }
    return payload;
  }

  async function ensureFreshSession() {
    if (!session) throw new Error('Please sign in to continue.');
    if (session.expiresAt - now() > REFRESH_EARLY_MS) return;
    const previous = session;
    const refreshed = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: { refresh_token: previous.refreshToken },
    });
    session = normalizeSession(refreshed, now);
  }

  return {
    async signIn({ email, password }) {
      session = null;
      authorizedSites = null;
      if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
        throw new Error('Enter your work email and password.');
      }
      const result = await request('/auth/v1/token?grant_type=password', {
        method: 'POST', body: { email: email.trim().toLowerCase(), password },
      });
      session = normalizeSession(result, now);
      return { email: result.user?.email ?? email.trim().toLowerCase() };
    },

    async loadManagerContext() {
      if (!session) throw new Error('Please sign in to continue.');
      const user = await request('/auth/v1/user', { authenticated: true });
      if (!user?.id) throw new Error('Your session could not be verified. Please sign in again.');

      const membershipQuery = new URLSearchParams({
        select: 'customer_id,role,can_publish_policies',
        user_id: `eq.${user.id}`,
      });
      const memberships = await request(`/rest/v1/customer_memberships?${membershipQuery}`, { authenticated: true });
      const adminMemberships = (Array.isArray(memberships) ? memberships : []).filter((item) => item.role === 'admin');
      if (adminMemberships.length === 0) throw new Error('This account does not have administrator access.');

      const assignmentQuery = new URLSearchParams({
        select: 'customer_id,workplace_id,assigned_at',
        user_id: `eq.${user.id}`,
        revoked_at: 'is.null',
      });
      const assignments = await request(`/rest/v1/workplace_admin_assignments?${assignmentQuery}`, { authenticated: true });
      const assigned = new Set((Array.isArray(assignments) ? assignments : [])
        .filter((assignment) => adminMemberships.some((membership) => membership.customer_id === assignment.customer_id))
        .map((assignment) => `${assignment.customer_id}:${assignment.workplace_id}`));
      const workplaces = await request('/rest/v1/workplaces?select=id,customer_id,name&order=name.asc', { authenticated: true });
      const policyOwnerQuery = new URLSearchParams({
        select: 'customer_id,workplace_id,user_id',
        user_id: `eq.${user.id}`,
        ended_at: 'is.null',
      });
      const ownedPolicySites = await request(`/rest/v1/workplace_policy_owner_assignments?${policyOwnerQuery}`, { authenticated: true });
      const owned = new Set((Array.isArray(ownedPolicySites) ? ownedPolicySites : [])
        .map((assignment) => `${assignment.customer_id}:${assignment.workplace_id}`));
      const visibleSites = (Array.isArray(workplaces) ? workplaces : [])
        .filter((site) => assigned.has(`${site.customer_id}:${site.id}`))
        .map((site) => ({
          id: site.id,
          customerId: site.customer_id,
          name: site.name,
          canPublishPolicy: adminMemberships.some((membership) =>
            membership.customer_id === site.customer_id && membership.can_publish_policies === true) &&
            owned.has(`${site.customer_id}:${site.id}`),
        }));

      authorizedSites = visibleSites;
      return { email: user.email ?? '', sites: visibleSites };
    },

    async loadSiteEmployees(workplaceId) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before viewing a roster.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');

      const associationQuery = new URLSearchParams({
        select: 'customer_id,employee_id,workplace_id',
        customer_id: `eq.${site.customerId}`,
        workplace_id: `eq.${site.id}`,
      });
      const associations = await request(`/rest/v1/employee_workplaces?${associationQuery}`, { authenticated: true });
      const employeeIds = new Set((Array.isArray(associations) ? associations : [])
        .filter((row) => row.customer_id === site.customerId && row.workplace_id === site.id && typeof row.employee_id === 'string')
        .map((row) => row.employee_id));
      if (employeeIds.size === 0) return [];

      const employeeQuery = new URLSearchParams({
        select: 'id,customer_id,full_name,work_email,active',
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...employeeIds].join(',')})`,
        order: 'full_name.asc',
      });
      const employees = await request(`/rest/v1/employees?${employeeQuery}`, { authenticated: true });
      return (Array.isArray(employees) ? employees : [])
        .filter((employee) => employee.customer_id === site.customerId && employeeIds.has(employee.id))
        .map((employee) => ({
          id: employee.id,
          name: employee.full_name ?? '',
          email: employee.work_email ?? '',
          active: employee.active === true,
        }));
    },

    async loadSiteWorkstationEnrollments(workplaceId) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before viewing workstation enrollments.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');

      const enrollmentQuery = new URLSearchParams({
        select: 'installation_id,customer_id,employee_id,workplace_id,status,requested_at,reviewed_at,review_reason',
        customer_id: `eq.${site.customerId}`,
        workplace_id: `eq.${site.id}`,
        order: 'requested_at.desc',
        limit: '100',
      });
      const enrollments = await request(`/rest/v1/workstation_site_enrollments?${enrollmentQuery}`, { authenticated: true });
      const siteEnrollments = (Array.isArray(enrollments) ? enrollments : []).filter((row) =>
        row.customer_id === site.customerId && row.workplace_id === site.id &&
        typeof row.installation_id === 'string' && typeof row.employee_id === 'string');
      if (siteEnrollments.length === 0) return [];

      const installationIds = new Set(siteEnrollments.map((row) => row.installation_id));
      const employeeIds = new Set(siteEnrollments.map((row) => row.employee_id));
      const deviceQuery = new URLSearchParams({
        select: 'id,customer_id,employee_id,device_kind,platform,device_name,active,last_seen_at',
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...installationIds].join(',')})`,
      });
      const employeeQuery = new URLSearchParams({
        select: 'id,customer_id,full_name,work_email,active',
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...employeeIds].join(',')})`,
      });
      const [devices, employees] = await Promise.all([
        request(`/rest/v1/device_installations?${deviceQuery}`, { authenticated: true }),
        request(`/rest/v1/employees?${employeeQuery}`, { authenticated: true }),
      ]);
      const devicesById = new Map((Array.isArray(devices) ? devices : [])
        .filter((device) => device.customer_id === site.customerId &&
          device.device_kind === 'workstation' && device.platform === 'windows' && installationIds.has(device.id))
        .map((device) => [device.id, device]));
      const employeesById = new Map((Array.isArray(employees) ? employees : [])
        .filter((employee) => employee.customer_id === site.customerId && employeeIds.has(employee.id))
        .map((employee) => [employee.id, employee]));

      return siteEnrollments.map((row) => {
        const device = devicesById.get(row.installation_id);
        const employee = employeesById.get(row.employee_id);
        return {
          installationId: row.installation_id,
          employeeId: row.employee_id,
          employeeName: employee?.full_name ?? 'Employee details unavailable',
          employeeEmail: employee?.work_email ?? '',
          employeeActive: employee?.active === true,
          deviceName: device?.device_name ?? 'Workstation details unavailable',
          status: row.status,
          active: device?.active === true,
          requestedAt: row.requested_at ?? null,
          reviewedAt: row.reviewed_at ?? null,
          reviewReason: row.review_reason ?? null,
          lastSeenAt: device?.last_seen_at ?? null,
        };
      });
    },

    async reviewWorkstationEnrollment({ workplaceId, installationId, decision, reason }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before reviewing workstation enrollments.');
      if (!authorizedSites.some((site) => site.id === workplaceId)) {
        throw new Error('This workplace is not assigned to your administrator account.');
      }
      if (typeof installationId !== 'string' || !installationId ||
          !['approved', 'rejected'].includes(decision)) {
        throw new Error('Choose a valid workstation and review decision.');
      }
      if (typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 500) {
        throw new Error('Enter a review reason of 1 to 500 characters.');
      }

      const result = await request('/rest/v1/rpc/review_workstation_enrollment', {
        method: 'POST',
        authenticated: true,
        body: {
          p_installation_id: installationId,
          p_workplace_id: workplaceId,
          p_decision: decision,
          p_reason: reason.trim(),
        },
      });
      if (result !== decision) throw new Error('The workstation review returned an unexpected result.');
      return result;
    },

    async loadSitePolicies(workplaceId) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before viewing site policies.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');

      const typeQuery = new URLSearchParams({
        select: 'id,name,active',
        customer_id: `eq.${site.customerId}`,
        workplace_id: `eq.${site.id}`,
        active: 'eq.true',
        order: 'name.asc',
      });
      const types = await request(`/rest/v1/incident_types?${typeQuery}`, { authenticated: true });
      const activeTypes = (Array.isArray(types) ? types : []).filter((type) => type.active === true);
      if (activeTypes.length === 0) return [];

      const protocolQuery = new URLSearchParams({
        select: 'id,incident_type_id,version,instructions,assembly_points,published_at',
        customer_id: `eq.${site.customerId}`,
        workplace_id: `eq.${site.id}`,
        published_at: 'not.is.null',
        order: 'version.desc',
      });
      const protocols = await request(`/rest/v1/incident_protocol_versions?${protocolQuery}`, { authenticated: true });
      const latestPublished = new Map();
      for (const protocol of Array.isArray(protocols) ? protocols : []) {
        if (protocol.published_at && !latestPublished.has(protocol.incident_type_id)) {
          latestPublished.set(protocol.incident_type_id, {
            id: protocol.id,
            version: Number(protocol.version),
            instructions: protocol.instructions,
            assemblyPoints: Array.isArray(protocol.assembly_points) ? protocol.assembly_points : [],
            publishedAt: protocol.published_at,
          });
        }
      }
      return activeTypes.map((type) => ({
        id: type.id,
        name: type.name,
        publishedVersion: latestPublished.get(type.id) ?? null,
      }));
    },

    async publishWorkplacePolicy({ workplaceId, incidentTypeId, instructions, assemblyPoints }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before publishing a policy.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');
      if (!site.canPublishPolicy) throw new Error('Only the designated workplace policy owner may publish a policy.');
      if (typeof incidentTypeId !== 'string' || !incidentTypeId || typeof instructions !== 'string' || !Array.isArray(assemblyPoints)) {
        throw new Error('Choose a policy and provide its instructions and assembly area.');
      }

      const result = await request('/rest/v1/rpc/publish_workplace_policy', {
        method: 'POST',
        authenticated: true,
        body: {
          p_incident_type_id: incidentTypeId,
          p_instructions: instructions,
          p_assembly_points: assemblyPoints,
        },
      });
      if (typeof result !== 'string' || !result) throw new Error('Policy publication did not return a version ID.');
      return result;
    },

    async declareWorkplaceIncident({ workplaceId, incidentTypeId }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before declaring an incident.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');
      if (typeof incidentTypeId !== 'string' || !incidentTypeId) {
        throw new Error('Choose a published incident policy before declaring an incident.');
      }

      const result = await request('/rest/v1/rpc/declare_workplace_incident', {
        method: 'POST',
        authenticated: true,
        body: { p_workplace_id: workplaceId, p_incident_type_id: incidentTypeId },
      });
      if (typeof result !== 'string' || !result) throw new Error('Incident declaration did not return an incident ID.');
      return result;
    },

    async signOut() {
      const oldSession = session;
      session = null;
      authorizedSites = null;
      if (oldSession) {
        try {
          await fetchImpl(`${baseUrl}/auth/v1/logout`, {
            method: 'POST',
            headers: { apikey: publicKey, Authorization: `Bearer ${oldSession.accessToken}` },
          });
        }
        catch { /* Local credentials are cleared even if the network is unavailable. */ }
      }
    },
  };
}

function normalizeSession(result, now) {
  if (typeof result?.access_token !== 'string' || !result.access_token ||
      typeof result?.refresh_token !== 'string' || !result.refresh_token ||
      !Number.isFinite(result?.expires_in)) {
    throw new Error('Supabase returned an incomplete sign-in session.');
  }
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    expiresAt: now() + result.expires_in * 1000,
  };
}

export function isPublicKey(key) {
  if (typeof key !== 'string') return false;
  if (key.startsWith('sb_publishable_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.role === 'anon';
  } catch {
    return false;
  }
}

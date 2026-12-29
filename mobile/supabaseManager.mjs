const REFRESH_EARLY_MS = 60_000;
const MANAGER_SESSION_KEY = 'bouncer.manager-session.v1';
export const WORKSTATION_CHECK_IN_STALE_MINUTES = 3;
const INCIDENT_AUDIT_EVENTS = [
  'incident_declared', 'employee_acknowledged', 'employee_reported_safe', 'manager_accountability_recorded',
  'incident_resolved', 'incident_aborted',
  'notification_queued', 'notification_provider_accepted', 'notification_provider_failed',
  'notification_provider_unknown', 'notification_stopped',
];

export function getWorkstationCheckInFreshness(checkedInAt, asOf) {
  const age = asOf - Date.parse(checkedInAt ?? '');
  if (!Number.isFinite(age) || age < 0) return 'unknown';
  return age >= WORKSTATION_CHECK_IN_STALE_MINUTES * 60_000 ? 'stale' : 'recent';
}

/**
 * @param {{url: string, publicKey: string, fetchImpl?: typeof fetch, now?: () => number,
 * sessionStore?: {getItemAsync: (key: string) => Promise<string | null>,
 * setItemAsync: (key: string, value: string) => Promise<void>, deleteItemAsync: (key: string) => Promise<void>}}} config
 */
export function createSupabaseManagerClient({ url, publicKey, fetchImpl = fetch, now = Date.now, sessionStore }) {
  const baseUrl = String(url ?? '').replace(/\/+$/, '');
  if (!baseUrl || !isPublicKey(publicKey)) {
    throw new Error('Configure a Supabase project URL and a publishable or anon key. Never use a secret or service-role key in the browser.');
  }

  let session = null;
  let authorizedSites = null;
  let managerIdentity = null;

  async function clearSession() {
    session = null;
    authorizedSites = null;
    managerIdentity = null;
    await sessionStore?.deleteItemAsync(MANAGER_SESSION_KEY);
  }

  async function saveSession() {
    await sessionStore?.setItemAsync(MANAGER_SESSION_KEY, JSON.stringify({ baseUrl, session }));
  }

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
      if (response.status === 401 || (path.includes('grant_type=refresh_token') && response.status === 400)) {
        await clearSession();
      }
      const message = typeof payload?.msg === 'string' ? payload.msg
        : typeof payload?.message === 'string' ? payload.message
          : typeof payload?.error_description === 'string' ? payload.error_description
            : 'The request could not be completed.';
      const error = new Error(response.status === 401 ? 'Your session has expired. Please sign in again.' : message);
      throw Object.assign(error, { code: payload?.code });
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
    await saveSession();
  }

  async function loadIncidentRows(workplaceId, incidentId, table, columns, order, filters = {}) {
    if (!session) throw new Error('Please sign in to continue.');
    const site = authorizedSites?.find((item) => item.id === workplaceId);
    if (!site) throw new Error('This workplace is not assigned to your administrator account.');
    if (typeof incidentId !== 'string' || !incidentId) throw new Error('Choose an incident.');
    const pageSize = 200;
    const rows = [];
    const query = new URLSearchParams({
      ...filters,
      select: `customer_id,workplace_id,incident_id,${columns}`,
      customer_id: `eq.${site.customerId}`,
      workplace_id: `eq.${site.id}`,
      incident_id: `eq.${incidentId}`,
      order,
      limit: String(pageSize),
    });
    for (let offset = 0; ; offset += pageSize) {
      query.set('offset', String(offset));
      const page = await request(`/rest/v1/${table}?${query}`, { authenticated: true });
      if (!Array.isArray(page)) throw new Error('The incident records could not be read.');
      rows.push(...page.filter((row) =>
        row.customer_id === site.customerId && row.workplace_id === site.id && row.incident_id === incidentId));
      if (page.length < pageSize) return rows;
    }
  }

  return {
    async restoreSession() {
      const saved = await sessionStore?.getItemAsync(MANAGER_SESSION_KEY);
      if (!saved) return false;
      let parsed;
      try {
        parsed = JSON.parse(saved);
      } catch {
        await clearSession();
        return false;
      }
      if (parsed?.baseUrl !== baseUrl) return false;
      const candidate = parsed.session;
      if (!candidate?.accessToken || !candidate?.refreshToken || !Number.isFinite(candidate.expiresAt)) {
        await clearSession();
        return false;
      }
      session = candidate;
      await ensureFreshSession();
      return true;
    },

    async signIn({ email, password }) {
      await clearSession();
      if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
        throw new Error('Enter your work email and password.');
      }
      const result = await request('/auth/v1/token?grant_type=password', {
        method: 'POST', body: { email: email.trim().toLowerCase(), password },
      });
      session = normalizeSession(result, now);
      await saveSession();
      return { email: result.user?.email ?? email.trim().toLowerCase() };
    },

    async isEmployeeInvitationPending(token) {
      const pending = await request('/rest/v1/rpc/is_employee_invitation_pending', {
        method: 'POST', body: { p_token: token },
      });
      if (typeof pending !== 'boolean') throw new Error('Invitation status unavailable.');
      return pending;
    },

    async acceptEmployeeInvitation(token) {
      return request('/rest/v1/rpc/accept_employee_invitation', {
        method: 'POST', authenticated: true, body: { p_token: token },
      });
    },

    async verifyEmployeeInvitationEmail(tokenHash, type = 'invite') {
      const verified = await request('/auth/v1/verify', {
        method: 'POST', body: { token_hash: tokenHash, type },
      });
      session = normalizeSession(verified, now);
    },

    async setInvitedEmployeePassword(password) {
      await request('/auth/v1/user', {
        method: 'PUT', authenticated: true, body: { password },
      });
    },

    async verifyEmployeeRecovery(tokenHash) {
      const result = await request('/auth/v1/verify', {
        method: 'POST', body: { token_hash: tokenHash, type: 'recovery' },
      });
      session = normalizeSession(result, now);
      return result.user?.email ?? '';
    },

    async signOutAllSessions() {
      await request('/auth/v1/logout?scope=global', { method: 'POST', authenticated: true });
      await clearSession();
    },

    async addWorkplaceEmployee(workplaceId, { fullName, workEmail }) {
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('Choose an assigned workplace.');
      const employeeId = await request('/rest/v1/rpc/add_workplace_employee', {
        method: 'POST', authenticated: true,
        body: { p_workplace_id: workplaceId, p_full_name: fullName, p_work_email: workEmail },
      });
      if (typeof employeeId !== 'string' || !employeeId) throw new Error('The roster did not return an employee ID.');
      return employeeId;
    },

    async updateUnlinkedWorkplaceEmployee(workplaceId, employeeId, { fullName, workEmail }) {
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('Choose an assigned workplace.');
      return request('/rest/v1/rpc/update_unlinked_workplace_employee', {
        method: 'POST', authenticated: true,
        body: { p_workplace_id: workplaceId, p_employee_id: employeeId, p_full_name: fullName, p_work_email: workEmail },
      });
    },

    async sendEmployeeInvitation(workplaceId, employeeId) {
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('Choose an assigned workplace.');
      return request('/functions/v1/send-employee-invitation', {
        method: 'POST', authenticated: true, body: { workplaceId, employeeId },
      });
    },

    async loadEmployeeInvitationHistory(workplaceId, employeeId) {
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('Choose an assigned workplace.');
      const query = new URLSearchParams({ p_workplace_id: workplaceId, p_employee_id: employeeId });
      const history = await request(`/rest/v1/rpc/get_workplace_employee_invitation_history?${query}`, { authenticated: true });
      if (!Array.isArray(history)) throw new Error('Invitation history could not be read.');
      return history;
    },

    async revokeEmployeeInvitation(workplaceId, employeeId, invitationId) {
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('Choose an assigned workplace.');
      return request('/rest/v1/rpc/revoke_workplace_employee_invitation', {
        method: 'POST', authenticated: true,
        body: { p_workplace_id: workplaceId, p_employee_id: employeeId, p_invitation_id: invitationId },
      });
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
      const organizationOwner = Array.isArray(memberships) && memberships.some((item) => item.role === 'owner');
      const adminMemberships = (Array.isArray(memberships) ? memberships : []).filter((item) => item.role === 'admin');
      if (organizationOwner && adminMemberships.length === 0) {
        authorizedSites = [];
        managerIdentity = { id: user.id, email: user.email };
        return { email: user.email ?? '', sites: [], organizationOwner };
      }
      if (adminMemberships.length === 0) {
        await clearSession();
        throw new Error('This account does not have administrator access.');
      }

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
      managerIdentity = { id: user.id, email: user.email };
      return { email: user.email ?? '', sites: visibleSites, ...(organizationOwner ? { organizationOwner } : {}) };
    },

    async loadOwnedEmployeeAccessRoster() {
      return request('/rest/v1/rpc/get_owned_employee_access_roster', { authenticated: true });
    },

    async manageEmployeeAccess(employeeId, action, reason) {
      return request('/rest/v1/rpc/manage_employee_access', {
        method: 'POST', authenticated: true,
        body: { p_employee_id: employeeId, p_action: action, p_reason: reason },
      });
    },

    async loadSiteIncidents(workplaceId) {
      if (!session) throw new Error('Please sign in to continue.');
      const site = authorizedSites?.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');
      const query = new URLSearchParams({
        select: 'id,customer_id,workplace_id,status,declared_at,resolved_at,aborted_at,policy_snapshot->>incidentTypeName',
        customer_id: `eq.${site.customerId}`,
        workplace_id: `eq.${site.id}`,
        order: 'declared_at.desc,id.desc',
        limit: '10',
      });
      const incidents = await request(`/rest/v1/incidents?${query}`, { authenticated: true });
      if (!Array.isArray(incidents)) throw new Error('The incident response could not be read.');
      return incidents
        .filter((row) => row.customer_id === site.customerId && row.workplace_id === site.id)
        .map((row) => ({
          id: row.id,
          title: row.incidentTypeName || 'Incident',
          status: row.status,
          declaredAt: row.declared_at,
          endedAt: row.resolved_at ?? row.aborted_at ?? null,
        }));
    },

    async loadIncidentRoster(workplaceId, incidentId) {
      const rows = await loadIncidentRows(workplaceId, incidentId, 'incident_roster',
        'employee_id,response_status,acknowledged_at,safety_status,safety_checked_at,employees(full_name)', 'employee_id.asc');
      const roster = rows.map((row) => ({
        employeeId: row.employee_id,
        name: row.employees?.full_name || 'Name unavailable',
        responseStatus: row.response_status,
        acknowledgedAt: row.acknowledged_at,
        accountabilityStatus: row.safety_status,
        accountabilityAt: row.safety_checked_at,
      }));
      return roster.sort((a, b) => a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId));
    },

    async loadIncidentPhoneDeliveries(workplaceId, incidentId) {
      const rows = await loadIncidentRows(workplaceId, incidentId, 'push_deliveries',
        'employee_id,device_installation_id,notification_kind,attempt_number,state,attempted_at,created_at',
        'id.asc', { notification_kind: 'in.(incident,resolution)' });
      const latest = new Map();
      for (const row of rows) {
        const key = `${row.device_installation_id}:${row.notification_kind}`;
        const previous = latest.get(key);
        if (!previous || row.attempt_number > previous.attempt_number) latest.set(key, row);
      }
      const byEmployee = new Map();
      for (const row of latest.values()) {
        if (!byEmployee.has(row.employee_id)) byEmployee.set(row.employee_id, []);
        byEmployee.get(row.employee_id).push({
          kind: row.notification_kind,
          state: row.state,
          at: row.attempted_at ?? row.created_at ?? null,
        });
      }
      return byEmployee;
    },

    async loadIncidentAuditHistory(workplaceId, incidentId) {
      const identity = managerIdentity;
      const [rows, deliveries] = await Promise.all([
        loadIncidentRows(workplaceId, incidentId, 'incident_events',
          'event_type,actor_user_id,occurred_at,employees(full_name),details->>old_state,details->>new_state,details->>reason,details->>delivery_id,details->>notification_kind,details->>captured_at,details->>accuracy_meters,details->>assembly_area_index,details->>validation_rule,details->>result',
          'occurred_at.desc,id.desc', { event_type: `in.(${INCIDENT_AUDIT_EVENTS.join(',')})` }),
        loadIncidentRows(workplaceId, incidentId, 'push_deliveries',
          'id,notification_kind,attempt_number,created_at,employees(full_name)',
          'id.asc', { notification_kind: 'in.(incident,resolution)' }),
      ]);
      const deliveryById = new Map(deliveries.map((row) => [row.id, row]));
      const recordedQueues = new Set(rows.filter((row) => row.event_type === 'notification_queued').map((row) => row.delivery_id));
      const recordedEvents = rows.filter((row) => INCIDENT_AUDIT_EVENTS.includes(row.event_type)).map((row) => {
        const employeeName = row.employees?.full_name ?? null;
        const actor = row.actor_user_id
          ? (row.actor_user_id === identity?.id && identity.email) ||
            (['employee_acknowledged', 'employee_reported_safe'].includes(row.event_type) && employeeName) || `Account ${row.actor_user_id}`
          : null;
        const event = {
          type: row.event_type,
          employeeName,
          actor,
          at: row.occurred_at,
          previous: row.old_state ?? null,
          outcome: row.new_state ?? null,
          reason: row.reason ?? null,
        };
        if (row.event_type.startsWith('notification_')) {
          const delivery = deliveryById.get(row.delivery_id);
          event.notificationKind = delivery?.notification_kind ?? row.notification_kind ?? null;
          event.attempt = delivery?.attempt_number ?? null;
        }
        if (row.event_type === 'employee_reported_safe') {
          event.evidence = {
            capturedAt: row.captured_at ?? null,
            accuracyMeters: row.accuracy_meters ?? null,
            assemblyAreaIndex: row.assembly_area_index ?? null,
            validationRule: row.validation_rule ?? null,
            result: row.result ?? null,
          };
        }
        return event;
      });
      const queuedFromOutbox = deliveries
        .filter((row) => row.id && row.created_at && !recordedQueues.has(row.id))
        .map((row) => ({
          type: 'notification_queued', employeeName: row.employees?.full_name ?? null,
          actor: null, at: row.created_at, notificationKind: row.notification_kind, attempt: row.attempt_number,
        }));
      return [...queuedFromOutbox, ...recordedEvents].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    },

    async recordManagerAccountability({ workplaceId, incidentId, employeeId, outcome, reason }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!authorizedSites?.some((site) => site.id === workplaceId)) {
        throw new Error('This workplace is not assigned to your administrator account.');
      }
      if (!incidentId || !employeeId || !['manager_marked_safe', 'manager_exception'].includes(outcome)) {
        throw new Error('Choose an incident, employee, and manager outcome.');
      }
      const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
      if (trimmedReason.length < 5 || trimmedReason.length > 500) {
        throw new Error('Enter an accountability reason of 5 to 500 characters.');
      }
      const result = await request('/rest/v1/rpc/record_manager_accountability', {
        method: 'POST',
        authenticated: true,
        body: { p_incident_id: incidentId, p_employee_id: employeeId, p_outcome: outcome, p_reason: trimmedReason },
      });
      if (typeof result !== 'boolean') throw new Error('The server could not confirm the accountability outcome.');
      return result;
    },

    async endWorkplaceIncident({ workplaceId, incidentId, outcome, reason, hazardCleared = false }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!authorizedSites?.some((site) => site.id === workplaceId)) {
        throw new Error('This workplace is not assigned to your administrator account.');
      }
      if (!incidentId || !['resolved', 'aborted'].includes(outcome)) {
        throw new Error('Choose an incident and a valid terminal state (resolved or aborted).');
      }
      const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
      if (trimmedReason.length < 5 || trimmedReason.length > 500) {
        throw new Error('Enter a resolution reason of 5 to 500 characters.');
      }
      if (outcome === 'resolved' && hazardCleared !== true) {
        throw new Error('Explicit hazard clearance is required to resolve an incident.');
      }
      if (outcome === 'aborted' && hazardCleared !== false) {
        throw new Error('An aborted incident must not be recorded as hazard-cleared resolution.');
      }
      const result = await request('/rest/v1/rpc/end_workplace_incident', {
        method: 'POST',
        authenticated: true,
        body: {
          p_incident_id: incidentId,
          p_outcome: outcome,
          p_reason: trimmedReason,
          p_hazard_cleared: hazardCleared,
        },
      });
      if (typeof result !== 'boolean') throw new Error('The server could not confirm the incident end state.');
      return result;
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

      const employeeFields = 'id,customer_id,full_name,work_email,active';
      const registrationFields = 'active,registered_at,last_seen_at';
      const employeeQuery = new URLSearchParams({
        select: `${employeeFields},android_registrations:device_installations(${registrationFields},notification_permission_granted,notification_permission_checked_at)`,
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...employeeIds].join(',')})`,
        order: 'full_name.asc',
        'android_registrations.device_kind': 'eq.employee_phone',
        'android_registrations.platform': 'eq.android',
        'android_registrations.expo_push_token': 'not.is.null',
        'android_registrations.order': 'active.desc,last_seen_at.desc.nullslast,registered_at.desc,id.desc',
        'android_registrations.limit': '1',
      });
      const onboardingQuery = new URLSearchParams({ p_workplace_id: site.id });
      const [employees, onboardingRows] = await Promise.all([
        request(`/rest/v1/employees?${employeeQuery}`, { authenticated: true }).catch((error) => {
          if (error.code !== '42703' || !/notification_permission_(granted|checked_at)/.test(error.message)) throw error;
          employeeQuery.set('select', `${employeeFields},android_registrations:device_installations(${registrationFields})`);
          return request(`/rest/v1/employees?${employeeQuery}`, { authenticated: true });
        }),
        request(`/rest/v1/rpc/get_workplace_employee_onboarding?${onboardingQuery}`, { authenticated: true })
          .catch(() => []),
      ]);
      const onboardingByEmployee = new Map((Array.isArray(onboardingRows) ? onboardingRows : [])
        .map((row) => [row.employee_id, row]));
      return (Array.isArray(employees) ? employees : [])
        .filter((employee) => employee.customer_id === site.customerId && employeeIds.has(employee.id))
        .map((employee) => {
          const registrations = employee.android_registrations;
          const newest = registrations?.[0];
          const onboarding = onboardingByEmployee.get(employee.id);
          return {
            id: employee.id,
            name: employee.full_name ?? '',
            email: employee.work_email ?? '',
            active: employee.active === true,
            onboarding: {
              status: onboarding?.status ?? 'unknown',
              at: onboarding?.revoked_at ?? (onboarding?.status === 'accepted' ? onboarding.accepted_at : onboarding?.issued_at ?? null),
              ...(onboarding?.invitation_id ? { invitationId: onboarding.invitation_id } : {}),
              ...(onboarding?.expires_at ? { expiresAt: onboarding.expires_at } : {}),
              ...(onboarding?.email_status ? { email: { status: onboarding.email_status, at: onboarding.email_status_at } } : {}),
            },
            androidRegistration: {
              status: newest ? (newest.active ? 'active' : 'inactive') : Array.isArray(registrations) ? 'none' : 'unknown',
              at: newest?.last_seen_at ?? newest?.registered_at ?? null,
              permission: newest?.active && typeof newest.notification_permission_granted === 'boolean' &&
                newest.notification_permission_checked_at
                ? { granted: newest.notification_permission_granted, at: newest.notification_permission_checked_at }
                : null,
            },
          };
        });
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
        select: 'id,customer_id,employee_id,device_kind,platform,device_name,active',
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...installationIds].join(',')})`,
      });
      const employeeQuery = new URLSearchParams({
        select: 'id,customer_id,full_name,work_email,active',
        customer_id: `eq.${site.customerId}`,
        id: `in.(${[...employeeIds].join(',')})`,
      });
      const checkInQuery = new URLSearchParams({ installation_id: `in.(${[...installationIds].join(',')})` });
      const [devices, employees, checkIns] = await Promise.all([
        request(`/rest/v1/device_installations?${deviceQuery}`, { authenticated: true }),
        request(`/rest/v1/employees?${employeeQuery}`, { authenticated: true }),
        request(`/rest/v1/rpc/get_site_workstation_check_ins?${checkInQuery}`, {
          method: 'POST', authenticated: true, body: { p_workplace_id: site.id },
        }).catch(() => null),
      ]);
      const devicesById = new Map((Array.isArray(devices) ? devices : [])
        .filter((device) => device.customer_id === site.customerId &&
          device.device_kind === 'workstation' && device.platform === 'windows' && installationIds.has(device.id))
        .map((device) => [device.id, device]));
      const employeesById = new Map((Array.isArray(employees) ? employees : [])
        .filter((employee) => employee.customer_id === site.customerId && employeeIds.has(employee.id))
        .map((employee) => [employee.id, employee]));
      const checkInsById = new Map((Array.isArray(checkIns) ? checkIns : [])
        .filter((row) => installationIds.has(row.installation_id))
        .map((row) => [row.installation_id, row.last_checked_in_at]));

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
          checkedInAt: checkInsById.get(row.installation_id) ?? null,
          checkInAvailable: Array.isArray(checkIns),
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

    async declareWorkplaceIncident({ workplaceId, incidentTypeId, policyVersionId }) {
      if (!session) throw new Error('Please sign in to continue.');
      if (!Array.isArray(authorizedSites)) throw new Error('Load your assigned sites before declaring an incident.');
      const site = authorizedSites.find((item) => item.id === workplaceId);
      if (!site) throw new Error('This workplace is not assigned to your administrator account.');
      if (typeof incidentTypeId !== 'string' || !incidentTypeId) {
        throw new Error('Choose a published incident policy before declaring an incident.');
      }
      if (typeof policyVersionId !== 'string' || !policyVersionId) {
        throw new Error('Review and confirm a published policy version before declaring an incident.');
      }

      const result = await request('/rest/v1/rpc/declare_workplace_incident', {
        method: 'POST',
        authenticated: true,
        body: {
          p_workplace_id: workplaceId,
          p_incident_type_id: incidentTypeId,
          p_expected_protocol_version_id: policyVersionId,
        },
      });
      if (typeof result !== 'string' || !result) throw new Error('Incident declaration did not return an incident ID.');
      return result;
    },

    async signOut() {
      const oldSession = session;
      await clearSession();
      if (oldSession) {
        try {
          await fetchImpl(`${baseUrl}/auth/v1/logout?scope=local`, {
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

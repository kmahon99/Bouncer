import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseManagerClient, getWorkstationCheckInFreshness } from './supabaseManager.mjs';

const publicConfig = { url: 'http://127.0.0.1:54321', publicKey: 'sb_publishable_test-key' };

test('marks workstation check-in evidence stale at three minutes and leaves missing or future evidence unknown', () => {
  const asOf = Date.parse('2026-12-13T14:10:00Z');
  assert.equal(getWorkstationCheckInFreshness('2026-12-13T14:10:00Z', asOf), 'recent');
  assert.equal(getWorkstationCheckInFreshness('2026-12-13T14:07:00.001Z', asOf), 'recent');
  assert.equal(getWorkstationCheckInFreshness('2026-12-13T14:07:00Z', asOf), 'stale');
  assert.equal(getWorkstationCheckInFreshness('2026-12-13T14:00:00Z', asOf), 'stale');
  assert.equal(getWorkstationCheckInFreshness(null, asOf), 'unknown');
  assert.equal(getWorkstationCheckInFreshness('unavailable', asOf), 'unknown');
  assert.equal(getWorkstationCheckInFreshness('2026-12-13T14:10:01Z', asOf), 'unknown');
});

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

test('restores a mobile manager session for the same project and removes it on sign-out', async () => {
  let stored = null;
  const sessionStore = {
    getItemAsync: async () => stored,
    setItemAsync: async (_key, value) => { stored = value; },
    deleteItemAsync: async () => { stored = null; },
  };
  const fetchImpl = async (url) => {
    if (String(url).includes('/logout?scope=local')) return response(200, {});
    return response(200, { access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
  };
  const config = { ...publicConfig, sessionStore, fetchImpl };
  await createSupabaseManagerClient(config).signIn({ email: 'manager@example.test', password: 'example-password' });
  assert.ok(stored);
  assert.equal(stored.includes('example-password'), false);
  assert.equal(await createSupabaseManagerClient({ ...config, url: 'https://other.example.test' }).restoreSession(), false);
  const reopened = createSupabaseManagerClient(config);
  assert.equal(await reopened.restoreSession(), true);
  await reopened.signOut();
  assert.equal(stored, null);
});

test('sign-in sends credentials to Supabase Auth and loads only the caller assigned sites', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('/auth/v1/token')) return response(200, {
      access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
      user: { id: 'admin-user', email: 'admin@example.test' },
    });
    if (String(url).includes('/auth/v1/user')) return response(200, { id: 'admin-user', email: 'admin@example.test' });
    if (String(url).includes('customer_memberships')) return response(200, [
      { customer_id: 'customer-1', role: 'admin', can_publish_policies: false },
    ]);
    if (String(url).includes('workplace_admin_assignments')) return response(200, [
      { customer_id: 'customer-1', workplace_id: 'site-1', assigned_at: '2026-11-24T10:00:00Z' },
    ]);
    if (String(url).includes('workplace_policy_owner_assignments')) return response(200, []);
    if (new URL(url).pathname === '/rest/v1/incidents') {
      return response(200, [{
        id: 'drill', customer_id: 'customer-1', workplace_id: 'site-1', status: 'resolved',
        declared_at: '2026-12-13T10:00:00Z', resolved_at: '2026-12-13T10:05:00Z',
        incidentTypeName: 'Fire drill',
      }, { id: 'other', customer_id: 'customer-1', workplace_id: 'site-other' }]);
    }
    if (new URL(url).pathname === '/rest/v1/incident_roster') {
      return response(200, [{
        customer_id: 'customer-1', workplace_id: 'site-1', incident_id: 'drill', employee_id: 'employee-1',
        response_status: 'acknowledged', acknowledged_at: '2026-12-13T10:01:00Z',
        safety_status: 'unconfirmed', safety_checked_at: null, employees: { full_name: 'Employee 001' },
      }, {
        customer_id: 'customer-1', workplace_id: 'site-1', incident_id: 'other', employee_id: 'employee-2',
      }]);
    }
    if (new URL(url).pathname === '/rest/v1/push_deliveries') {
      const delivery = { customer_id: 'customer-1', workplace_id: 'site-1', incident_id: 'drill', employee_id: 'employee-1' };
      return response(200, [
        { ...delivery, id: 'initial-alert', device_installation_id: 'phone-1', notification_kind: 'incident', attempt_number: 1, state: 'provider_failed', created_at: '2026-12-13T10:00:00Z' },
        { ...delivery, device_installation_id: 'phone-2', notification_kind: 'incident', attempt_number: 1, state: 'provider_unknown' },
        { ...delivery, device_installation_id: 'phone-1', notification_kind: 'incident', attempt_number: 2, state: 'provider_accepted', attempted_at: '2026-12-13T10:01:00Z' },
        { ...delivery, id: 'end-notice', device_installation_id: 'phone-1', notification_kind: 'resolution', attempt_number: 1, state: 'queued', created_at: '2026-12-13T10:05:00Z' },
        { ...delivery, workplace_id: 'site-other', device_installation_id: 'phone-other', notification_kind: 'incident', attempt_number: 1, state: 'provider_accepted' },
      ]);
    }
    if (new URL(url).pathname === '/rest/v1/rpc/record_manager_accountability') return response(200, true);
    if (new URL(url).pathname === '/rest/v1/rpc/end_workplace_incident') return response(200, true);
    if (new URL(url).pathname === '/rest/v1/incident_events') {
      const event = { customer_id: 'customer-1', workplace_id: 'site-1', incident_id: 'drill', event_type: 'manager_accountability_recorded' };
      return response(200, [
        { ...event, actor_user_id: 'admin-user', employees: { full_name: 'Employee 001' },
          occurred_at: '2026-12-13T10:02:00Z', old_state: 'unconfirmed', new_state: 'manager_exception', reason: 'Warden reported off site.' },
        { ...event, workplace_id: 'site-other' },
        { ...event, event_type: 'location_observed' },
        { ...event, event_type: 'employee_reported_safe', actor_user_id: 'employee-user',
          employees: { full_name: 'Employee 001' }, occurred_at: '2026-12-13T10:01:30Z',
          captured_at: '2026-12-13T10:01:29Z', accuracy_meters: '5', assembly_area_index: '0',
          validation_rule: 'assembly_circle_v1', result: 'inside' },
        { ...event, event_type: 'notification_provider_accepted', delivery_id: 'end-notice',
          employees: { full_name: 'Employee 001' }, occurred_at: '2026-12-13T10:05:05Z' },
        { ...event, event_type: 'notification_queued', notification_kind: 'resolution', delivery_id: 'end-notice',
          employees: { full_name: 'Employee 001' }, occurred_at: '2026-12-13T10:05:00Z' },
      ]);
    }
    if (String(url).includes('workplaces')) return response(200, [
      { id: 'site-1', customer_id: 'customer-1', name: 'Dublin Office' },
      { id: 'site-other', customer_id: 'customer-1', name: 'Other Office' },
    ]);
    throw new Error(`Unexpected request ${url}`);
  };
  const client = createSupabaseManagerClient({ ...publicConfig, fetchImpl });

  await client.signIn({ email: 'admin@example.test', password: 'correct horse' });
  const context = await client.loadManagerContext();

  assert.deepEqual(context, {
    email: 'admin@example.test',
    sites: [{ id: 'site-1', customerId: 'customer-1', name: 'Dublin Office', canPublishPolicy: false }],
  });
  assert.equal(requests[0].url, 'http://127.0.0.1:54321/auth/v1/token?grant_type=password');
  assert.equal(requests[0].options.headers.apikey, publicConfig.publicKey);
  assert.equal(requests[0].options.body, JSON.stringify({ email: 'admin@example.test', password: 'correct horse' }));
  const before = requests.length;
  await assert.rejects(() => client.loadSiteIncidents('site-other'), /not assigned/i);
  assert.equal(requests.length, before);
  assert.deepEqual(await client.loadSiteIncidents('site-1'), [{
    id: 'drill', title: 'Fire drill', status: 'resolved',
    declaredAt: '2026-12-13T10:00:00Z', endedAt: '2026-12-13T10:05:00Z',
  }]);
  const incidentQuery = new URL(requests.at(-1).url).searchParams;
  assert.equal(incidentQuery.get('customer_id'), 'eq.customer-1');
  assert.equal(incidentQuery.get('workplace_id'), 'eq.site-1');
  assert.equal(incidentQuery.get('limit'), '10');
  await assert.rejects(() => client.loadIncidentRoster('site-other', 'drill'), /not assigned/i);
  assert.deepEqual(await client.loadIncidentRoster('site-1', 'drill'), [{
    employeeId: 'employee-1', name: 'Employee 001', responseStatus: 'acknowledged',
    acknowledgedAt: '2026-12-13T10:01:00Z', accountabilityStatus: 'unconfirmed', accountabilityAt: null,
  }]);
  const rosterQuery = new URL(requests.at(-1).url).searchParams;
  assert.equal(rosterQuery.get('customer_id'), 'eq.customer-1');
  assert.equal(rosterQuery.get('workplace_id'), 'eq.site-1');
  assert.equal(rosterQuery.get('incident_id'), 'eq.drill');
  await assert.rejects(() => client.loadIncidentPhoneDeliveries('site-other', 'drill'), /not assigned/i);
  const delivery = await client.loadIncidentPhoneDeliveries('site-1', 'drill');
  assert.deepEqual(delivery.get('employee-1'), [
    { kind: 'incident', state: 'provider_accepted', at: '2026-12-13T10:01:00Z' },
    { kind: 'incident', state: 'provider_unknown', at: null },
    { kind: 'resolution', state: 'queued', at: '2026-12-13T10:05:00Z' },
  ]);
  const deliveryQuery = new URL(requests.at(-1).url).searchParams;
  assert.equal(deliveryQuery.get('customer_id'), 'eq.customer-1');
  assert.equal(deliveryQuery.get('workplace_id'), 'eq.site-1');
  assert.equal(deliveryQuery.get('incident_id'), 'eq.drill');
  assert.doesNotMatch(deliveryQuery.get('select'), /token|provider_error/);
  const accountability = {
    workplaceId: 'site-1', incidentId: 'drill', employeeId: 'employee-1',
    outcome: 'manager_exception', reason: '  Floor warden reported the employee off site.  ',
  };
  const beforeAccountability = requests.length;
  await assert.rejects(() => client.recordManagerAccountability({ ...accountability, workplaceId: 'site-other' }), /not assigned/i);
  await assert.rejects(() => client.recordManagerAccountability({ ...accountability, reason: '   ' }), /reason/i);
  await assert.rejects(() => client.recordManagerAccountability({ ...accountability, outcome: 'employee_reported_safe' }), /outcome/i);
  assert.equal(requests.length, beforeAccountability);
  assert.equal(await client.recordManagerAccountability(accountability), true);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    p_incident_id: 'drill', p_employee_id: 'employee-1', p_outcome: 'manager_exception',
    p_reason: 'Floor warden reported the employee off site.',
  });
  assert.equal(requests.at(-1).options.method, 'POST');
  const beforeEnd = requests.length;
  const endInput = { workplaceId: 'site-1', incidentId: 'drill', outcome: 'resolved', reason: 'Emergency services cleared the hazard.', hazardCleared: true };
  await assert.rejects(() => client.endWorkplaceIncident({ ...endInput, workplaceId: 'site-other' }), /not assigned/i);
  await assert.rejects(() => client.endWorkplaceIncident({ ...endInput, outcome: 'active' }), /terminal state/i);
  await assert.rejects(() => client.endWorkplaceIncident({ ...endInput, hazardCleared: false }), /hazard clearance/i);
  await assert.rejects(() => client.endWorkplaceIncident({ ...endInput, outcome: 'aborted', hazardCleared: true }), /must not be recorded/i);
  await assert.rejects(() => client.endWorkplaceIncident({ ...endInput, reason: '  ' }), /reason/i);
  assert.equal(requests.length, beforeEnd);
  assert.equal(await client.endWorkplaceIncident(endInput), true);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    p_incident_id: 'drill', p_outcome: 'resolved',
    p_reason: 'Emergency services cleared the hazard.', p_hazard_cleared: true,
  });
  assert.equal(await client.endWorkplaceIncident({
    workplaceId: 'site-1', incidentId: 'drill', outcome: 'aborted',
    reason: 'Duplicate test declaration.', hazardCleared: false,
  }), true);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), {
    p_incident_id: 'drill', p_outcome: 'aborted', p_reason: 'Duplicate test declaration.', p_hazard_cleared: false,
  });
  await assert.rejects(() => client.loadIncidentAuditHistory('site-other', 'drill'), /not assigned/i);
  const history = await client.loadIncidentAuditHistory('site-1', 'drill');
  assert.deepEqual(history.filter((event) => event.type === 'manager_accountability_recorded'), [{
    type: 'manager_accountability_recorded', employeeName: 'Employee 001', actor: 'admin@example.test',
    at: '2026-12-13T10:02:00Z', previous: 'unconfirmed', outcome: 'manager_exception', reason: 'Warden reported off site.',
  }]);
  assert.deepEqual(history.filter((event) => event.type.startsWith('notification_')).map(({ type, notificationKind }) =>
    [type, notificationKind]), [
    ['notification_provider_accepted', 'resolution'], ['notification_queued', 'resolution'], ['notification_queued', 'incident'],
  ]);
  const auditQuery = new URL(requests.findLast(({ url }) => new URL(url).pathname === '/rest/v1/incident_events').url).searchParams;
  assert.equal(auditQuery.get('order'), 'occurred_at.desc,id.desc');
  assert.equal(auditQuery.get('incident_id'), 'eq.drill');
  assert.match(auditQuery.get('event_type'), /manager_accountability_recorded/);
  assert.match(auditQuery.get('event_type'), /employee_reported_safe/);
  assert.deepEqual(history.find((event) => event.type === 'employee_reported_safe')?.evidence, {
    capturedAt: '2026-12-13T10:01:29Z', accuracyMeters: '5', assemblyAreaIndex: '0',
    validationRule: 'assembly_circle_v1', result: 'inside',
  });
  assert.doesNotMatch(auditQuery.get('select'), /(?:^|,)details(?:,|$)|location|device_installation_id/);
  assert.ok(requests.slice(1).every(({ options }) => options.headers.Authorization === 'Bearer access-token'));
});

test('rejects an unauthenticated caller and sends no protected query', async () => {
  const client = createSupabaseManagerClient({ ...publicConfig, fetchImpl: async () => { throw new Error('should not fetch'); } });
  await assert.rejects(() => client.loadManagerContext(), /sign in/i);
});

test('refuses employee membership and clears session after rejected sign-in', async () => {
  let calls = 0;
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url) => {
      calls += 1;
      if (String(url).includes('/auth/v1/token')) return response(200, {
        access_token: 'employee-token', refresh_token: 'refresh', expires_in: 3600,
        user: { id: 'employee-user', email: 'employee@example.test' },
      });
      if (String(url).includes('/auth/v1/user')) return response(200, { id: 'employee-user', email: 'employee@example.test' });
      if (String(url).includes('customer_memberships')) return response(200, [
        { customer_id: 'customer-1', role: 'employee', can_publish_policies: false },
      ]);
      return response(200, []);
    },
  });
  await client.signIn({ email: 'employee@example.test', password: 'password' });
  await assert.rejects(() => client.loadManagerContext(), /administrator access/i);
  assert.equal(calls, 3);
  client.signOut();
  await assert.rejects(() => client.loadManagerContext(), /sign in/i);
});

test('does not send client-supplied site IDs as proof of authorization', async () => {
  const client = createSupabaseManagerClient({ ...publicConfig, fetchImpl: async () => response(401, { message: 'Invalid JWT' }) });
  await assert.rejects(() => client.loadManagerContext({ workplaceId: 'site-other' }), /sign in/i);
});

test('refreshes an expired access token before making a protected request', async () => {
  const requests = [];
  let now = 1_000;
  const client = createSupabaseManagerClient({
    ...publicConfig,
    now: () => now,
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'expired-access', refresh_token: 'refresh-token', expires_in: 1,
        user: { id: 'admin-user' },
      });
      if (String(url).includes('grant_type=refresh_token')) return response(200, {
        access_token: 'fresh-access', refresh_token: 'new-refresh', expires_in: 3600,
      });
      if (String(url).includes('/auth/v1/user')) return response(200, { id: 'admin-user', email: 'admin@example.test' });
      if (String(url).includes('customer_memberships')) return response(200, [{ customer_id: 'customer-1', role: 'admin' }]);
      if (String(url).includes('workplace_admin_assignments')) return response(200, []);
      if (String(url).includes('workplace_policy_owner_assignments')) return response(200, []);
      if (String(url).includes('workplaces')) return response(200, []);
      throw new Error(`Unexpected request ${url}`);
    },
  });
  await client.signIn({ email: 'admin@example.test', password: 'password' });
  now += 2_000;
  await client.loadManagerContext();

  assert.equal(requests[1].url, `${publicConfig.url}/auth/v1/token?grant_type=refresh_token`);
  assert.equal(requests[2].options.headers.Authorization, 'Bearer fresh-access');
});

test('rejects a service-role key in browser configuration', () => {
  const serviceRoleKey = `header.${btoa(JSON.stringify({ role: 'service_role' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.signature`;
  assert.throws(() => createSupabaseManagerClient({ url: publicConfig.url, publicKey: serviceRoleKey }), /never use a secret or service-role key/i);
});

test('accepts an invitation through the signed-in employee session without loading manager access', async () => {
  const token = 'c5574d3d-ab4e-4730-9d39-1217a5c253a1';
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      if (String(url).includes('grant_type=password')) return response(200, {
        access_token: 'employee-access', refresh_token: 'employee-refresh', expires_in: 3600,
      });
      assert.equal(String(url), `${publicConfig.url}/rest/v1/rpc/accept_employee_invitation`);
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, 'Bearer employee-access');
      assert.deepEqual(JSON.parse(options.body), { p_token: token });
      return response(200, 'employee-1');
    },
  });
  await assert.rejects(client.acceptEmployeeInvitation(token), /sign in/i);
  await client.signIn({ email: 'employee@example.test', password: 'password' });
  assert.equal(await client.acceptEmployeeInvitation(token), 'employee-1');
});

test('checks invitation availability without signing in and sends the token in the request body', async () => {
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      assert.equal(String(url), `${publicConfig.url}/rest/v1/rpc/is_employee_invitation_pending`);
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, undefined);
      assert.deepEqual(JSON.parse(options.body), { p_token: 'test-invitation' });
      return response(200, false);
    },
  });
  assert.equal(await client.isEmployeeInvitationPending('test-invitation'), false);
});

test('an existing employee accepts with a verified email link and no password update', async () => {
  const calls = [];
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path === '/auth/v1/verify') {
        assert.deepEqual(JSON.parse(options.body), { token_hash: 'existing-account-email-token', type: 'email' });
        return response(200, { access_token: 'existing-access', refresh_token: 'existing-refresh', expires_in: 3600 });
      }
      assert.equal(path, '/rest/v1/rpc/accept_employee_invitation');
      assert.equal(options.headers.Authorization, 'Bearer existing-access');
      return response(200, 'employee-1');
    },
  });
  await client.verifyEmployeeInvitationEmail('existing-account-email-token', 'email');
  assert.equal(await client.acceptEmployeeInvitation('replacement-token'), 'employee-1');
  assert.deepEqual(calls, ['/auth/v1/verify', '/rest/v1/rpc/accept_employee_invitation']);
});

test('loads a site roster only for an assigned site and intersects it with site employee associations', async () => {
  const requests = [];
  let permissionColumnsAvailable = true;
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      const target = String(url);
      requests.push(target);
      if (target.includes('grant_type=password')) return response(200, {
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        user: { id: 'admin-user', email: 'admin@example.test' },
      });
      if (target.includes('/auth/v1/user')) return response(200, { id: 'admin-user', email: 'admin@example.test' });
      if (target.includes('customer_memberships')) return response(200, [{ customer_id: 'customer-1', role: 'admin' }]);
      if (target.includes('workplace_admin_assignments')) return response(200, [{ customer_id: 'customer-1', workplace_id: 'site-1' }]);
      if (target.includes('workplace_policy_owner_assignments')) return response(200, []);
      if (target.includes('/rest/v1/workplaces?')) return response(200, [
        { id: 'site-1', customer_id: 'customer-1', name: 'Dublin Office' },
      ]);
      if (target.includes('employee_workplaces')) return response(200, [
        { customer_id: 'customer-1', workplace_id: 'site-1', employee_id: 'employee-1' },
        { customer_id: 'customer-1', workplace_id: 'site-1', employee_id: 'employee-2' },
        { customer_id: 'customer-1', workplace_id: 'site-1', employee_id: 'employee-3' },
      ]);
      if (target.includes('/rpc/get_workplace_employee_onboarding')) return response(200, [
        { employee_id: 'employee-1', status: 'account_linked' },
        { employee_id: 'employee-2', status: 'awaiting_acceptance', issued_at: '2026-12-11T10:00:00Z',
          expires_at: '2026-12-18T10:00:00Z',
          email_status: 'failed', email_status_at: '2026-12-11T10:00:01Z' },
      ]);
      if (target.endsWith('/rpc/add_workplace_employee')) {
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.Authorization, 'Bearer access-token');
        assert.deepEqual(JSON.parse(options.body), {
          p_workplace_id: 'site-1', p_full_name: 'New Employee', p_work_email: 'new@example.test',
        });
        return response(200, 'new-employee');
      }
      if (target.includes('/rpc/get_workplace_employee_invitation_history?')) {
        assert.equal(options.headers.Authorization, 'Bearer access-token');
        assert.equal(new URL(target).searchParams.get('p_workplace_id'), 'site-1');
        assert.equal(new URL(target).searchParams.get('p_employee_id'), 'employee-2');
        return response(200, [{ issued_at: '2026-12-11T10:00:00Z', email_status: 'failed' }]);
      }
      if (target.includes('/rest/v1/employees') && target.includes('notification_permission_granted') && !permissionColumnsAvailable) {
        return response(400, { code: '42703', message: 'column device_installations.notification_permission_granted does not exist' });
      }
      if (target.includes('/rest/v1/employees')) return response(200, [
        { id: 'employee-1', customer_id: 'customer-1', full_name: 'A. Employee', work_email: 'a@example.test', active: true,
          android_registrations: [{ active: true, last_seen_at: '2026-12-13T10:00:00Z',
            ...(permissionColumnsAvailable ? {
              notification_permission_granted: false, notification_permission_checked_at: '2026-12-13T11:00:00Z',
            } : {}) }] },
        { id: 'employee-2', customer_id: 'customer-1', full_name: 'B. Employee', work_email: 'b@example.test', active: false,
          android_registrations: [{ active: false, last_seen_at: null, registered_at: '2026-12-11T10:00:00Z' }] },
        { id: 'employee-3', customer_id: 'customer-1', full_name: 'C. Employee', work_email: 'c@example.test', active: true, android_registrations: [] },
        { id: 'employee-outside', customer_id: 'customer-1', full_name: 'Outside Site', work_email: 'outside@example.test', active: true },
      ]);
      throw new Error(`Unexpected request ${target}`);
    },
  });
  await client.signIn({ email: 'admin@example.test', password: 'password' });
  await client.loadManagerContext();

  const employees = await client.loadSiteEmployees('site-1');
  assert.deepEqual(employees, [
    { id: 'employee-1', name: 'A. Employee', email: 'a@example.test', active: true,
      onboarding: { status: 'account_linked', at: null },
      androidRegistration: { status: 'active', at: '2026-12-13T10:00:00Z',
        permission: { granted: false, at: '2026-12-13T11:00:00Z' } } },
    { id: 'employee-2', name: 'B. Employee', email: 'b@example.test', active: false,
      onboarding: { status: 'awaiting_acceptance', at: '2026-12-11T10:00:00Z',
        expiresAt: '2026-12-18T10:00:00Z',
        email: { status: 'failed', at: '2026-12-11T10:00:01Z' } },
      androidRegistration: { status: 'inactive', at: '2026-12-11T10:00:00Z', permission: null } },
    { id: 'employee-3', name: 'C. Employee', email: 'c@example.test', active: true,
      onboarding: { status: 'unknown', at: null },
      androidRegistration: { status: 'none', at: null, permission: null } },
  ]);
  const phoneQuery = new URL(requests.find((url) => url.includes('/rest/v1/employees'))).searchParams;
  assert.equal(phoneQuery.get('android_registrations.device_kind'), 'eq.employee_phone');
  assert.equal(phoneQuery.get('android_registrations.platform'), 'eq.android');
  assert.equal(phoneQuery.get('android_registrations.limit'), '1');
  assert.doesNotMatch(phoneQuery.get('select'), /token/);
  assert.match(requests.find((url) => url.includes('employee_workplaces')), /workplace_id=eq\.site-1/);
  permissionColumnsAvailable = false;
  const beforeMigration = await client.loadSiteEmployees('site-1');
  assert.equal(beforeMigration[0].androidRegistration.status, 'active');
  assert.equal(beforeMigration[0].androidRegistration.permission, null);
  const newEmployee = { fullName: 'New Employee', workEmail: 'new@example.test' };
  await assert.rejects(client.addWorkplaceEmployee('site-2', newEmployee), /assigned workplace/i);
  assert.equal(await client.addWorkplaceEmployee('site-1', newEmployee), 'new-employee');
  await assert.rejects(client.loadEmployeeInvitationHistory('site-2', 'employee-2'), /assigned workplace/i);
  assert.deepEqual(await client.loadEmployeeInvitationHistory('site-1', 'employee-2'),
    [{ issued_at: '2026-12-11T10:00:00Z', email_status: 'failed' }]);

  const requestCount = requests.length;
  await assert.rejects(() => client.loadSiteEmployees('site-2'), /not assigned/i);
  assert.equal(requests.length, requestCount);
});

test('loads published site policies and publishes a new version through the authenticated RPC', async () => {
  const requests = [];
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      const target = String(url);
      requests.push({ target, options });
      if (target.includes('grant_type=password')) return response(200, {
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        user: { id: 'publisher-user', email: 'publisher@example.test' },
      });
      if (target.includes('/auth/v1/user')) return response(200, { id: 'publisher-user', email: 'publisher@example.test' });
      if (target.includes('customer_memberships')) return response(200, [{ customer_id: 'customer-1', role: 'admin', can_publish_policies: true }]);
      if (target.includes('workplace_admin_assignments')) return response(200, [{ customer_id: 'customer-1', workplace_id: 'site-1' }]);
      if (target.includes('workplace_policy_owner_assignments')) return response(200, [{ customer_id: 'customer-1', workplace_id: 'site-1', user_id: 'publisher-user' }]);
      if (target.includes('/rest/v1/workplaces?')) return response(200, [{ id: 'site-1', customer_id: 'customer-1', name: 'Dublin Office' }]);
      if (target.includes('/rest/v1/incident_types')) return response(200, [{ id: 'fire-type', workplace_id: 'site-1', name: 'Fire evacuation', active: true }]);
      if (target.includes('/rest/v1/incident_protocol_versions')) return response(200, [
        { id: 'published-v1', incident_type_id: 'fire-type', version: 1, instructions: 'Evacuate.', assembly_points: [], published_at: '2026-11-28T10:00:00Z' },
        { id: 'unpublished-v2', incident_type_id: 'fire-type', version: 2, instructions: 'Draft.', assembly_points: [], published_at: null },
      ]);
      if (target.includes('/rpc/publish_workplace_policy')) return response(200, 'published-v2');
      if (target.includes('/rpc/declare_workplace_incident')) return response(200, 'incident-123');
      throw new Error(`Unexpected request ${target}`);
    },
  });
  await client.signIn({ email: 'publisher@example.test', password: 'password' });
  const context = await client.loadManagerContext();
  assert.equal(context.sites[0].canPublishPolicy, true);

  const policies = await client.loadSitePolicies('site-1');
  assert.deepEqual(policies, [{
    id: 'fire-type', name: 'Fire evacuation', publishedVersion: {
      id: 'published-v1', version: 1, instructions: 'Evacuate.', assemblyPoints: [], publishedAt: '2026-11-28T10:00:00Z',
    },
  }]);
  const id = await client.publishWorkplacePolicy({
    workplaceId: 'site-1', incidentTypeId: 'fire-type', instructions: 'Evacuate safely.',
    assemblyPoints: [{ name: 'North assembly', latitude: 51.5, longitude: -0.1, radiusMeters: 20 }],
  });
  assert.equal(id, 'published-v2');
  const publishRequest = requests.find(({ target }) => target.includes('/rpc/publish_workplace_policy'));
  assert.equal(publishRequest.options.headers.Authorization, 'Bearer access-token');
  assert.deepEqual(JSON.parse(publishRequest.options.body), {
    p_incident_type_id: 'fire-type', p_instructions: 'Evacuate safely.',
    p_assembly_points: [{ name: 'North assembly', latitude: 51.5, longitude: -0.1, radiusMeters: 20 }],
  });
  const incidentId = await client.declareWorkplaceIncident({ workplaceId: 'site-1', incidentTypeId: 'fire-type', policyVersionId: 'published-v1' });
  assert.equal(incidentId, 'incident-123');
  const declareRequest = requests.find(({ target }) => target.includes('/rpc/declare_workplace_incident'));
  assert.equal(declareRequest.options.headers.Authorization, 'Bearer access-token');
  assert.deepEqual(JSON.parse(declareRequest.options.body), {
    p_workplace_id: 'site-1', p_incident_type_id: 'fire-type', p_expected_protocol_version_id: 'published-v1',
  });
  await assert.rejects(() => client.loadSitePolicies('unassigned-site'), /not assigned/i);
  await assert.rejects(() => client.declareWorkplaceIncident({ workplaceId: 'unassigned-site', incidentTypeId: 'fire-type', policyVersionId: 'published-v1' }), /not assigned/i);
  const declarationCount = requests.filter(({ target }) => target.includes('/rpc/declare_workplace_incident')).length;
  await assert.rejects(() => client.declareWorkplaceIncident({ workplaceId: 'site-1', incidentTypeId: 'fire-type' }), /published policy version/i);
  assert.equal(requests.filter(({ target }) => target.includes('/rpc/declare_workplace_incident')).length, declarationCount,
    'declaration without an expected published policy version is rejected before the network call');
});

test('loads site-scoped workstation review requests and joins only matching site employee/device records', async () => {
  const requests = [];
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      const target = String(url);
      requests.push({ target, options });
      if (target.includes('grant_type=password')) return response(200, {
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        user: { id: 'admin-user', email: 'admin@example.test' },
      });
      if (target.includes('/auth/v1/user')) return response(200, { id: 'admin-user', email: 'admin@example.test' });
      if (target.includes('customer_memberships')) return response(200, [{ customer_id: 'customer-1', role: 'admin', can_publish_policies: false }]);
      if (target.includes('workplace_admin_assignments')) return response(200, [{ customer_id: 'customer-1', workplace_id: 'site-1' }]);
      if (target.includes('workplace_policy_owner_assignments')) return response(200, []);
      if (target.includes('/rest/v1/workplaces?')) return response(200, [{ id: 'site-1', customer_id: 'customer-1', name: 'Dublin Office' }]);
      if (target.includes('/rest/v1/workstation_site_enrollments')) return response(200, [
        { installation_id: 'install-1', customer_id: 'customer-1', employee_id: 'employee-1', workplace_id: 'site-1', status: 'pending', requested_at: '2026-12-01T10:00:00Z', reviewed_at: null, reviewed_by: null, review_reason: null },
        { installation_id: 'install-other-site', customer_id: 'customer-1', employee_id: 'employee-2', workplace_id: 'site-2', status: 'pending', requested_at: '2026-12-01T10:00:00Z' },
        { installation_id: 'install-other-tenant', customer_id: 'customer-2', employee_id: 'employee-3', workplace_id: 'site-1', status: 'pending', requested_at: '2026-12-01T10:00:00Z' },
      ]);
      if (target.includes('/rpc/get_site_workstation_check_ins')) return response(200, [
        { installation_id: 'install-1', last_checked_in_at: null },
      ]);
      if (target.includes('/rest/v1/device_installations')) return response(200, [
        { id: 'install-1', customer_id: 'customer-1', employee_id: 'employee-1', device_kind: 'workstation', platform: 'windows', device_name: 'ENG-LAPTOP-01', active: true, last_seen_at: '2026-12-01T10:01:00Z' },
        { id: 'install-other-tenant', customer_id: 'customer-2', employee_id: 'employee-3', device_kind: 'workstation', platform: 'windows', device_name: 'WRONG-TENANT', active: true },
      ]);
      if (target.includes('/rest/v1/employees')) return response(200, [
        { id: 'employee-1', customer_id: 'customer-1', full_name: 'A. Employee', work_email: 'a@example.test', active: true },
        { id: 'employee-3', customer_id: 'customer-2', full_name: 'Wrong Tenant', work_email: 'x@example.test', active: true },
      ]);
      throw new Error(`Unexpected request ${target}`);
    },
  });
  await client.signIn({ email: 'admin@example.test', password: 'password' });
  await client.loadManagerContext();

  const enrollments = await client.loadSiteWorkstationEnrollments('site-1');
  assert.deepEqual(enrollments, [{
    installationId: 'install-1', employeeId: 'employee-1', employeeName: 'A. Employee',
    employeeEmail: 'a@example.test', employeeActive: true, deviceName: 'ENG-LAPTOP-01', status: 'pending', active: true,
    requestedAt: '2026-12-01T10:00:00Z', reviewedAt: null, reviewReason: null,
    checkedInAt: null, checkInAvailable: true,
  }]);
  const enrollmentRequest = requests.find(({ target }) => target.includes('workstation_site_enrollments'));
  assert.match(enrollmentRequest.target, /workplace_id=eq\.site-1/);
  assert.equal(enrollmentRequest.options.headers.Authorization, 'Bearer access-token');
  const requestCount = requests.length;
  await assert.rejects(() => client.loadSiteWorkstationEnrollments('site-2'), /not assigned/i);
  assert.equal(requests.length, requestCount);
});

test('reviews workstation enrollment through the authenticated site-scoped RPC with a required reason', async () => {
  const requests = [];
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url, options) => {
      const target = String(url);
      requests.push({ target, options });
      if (target.includes('grant_type=password')) return response(200, {
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        user: { id: 'admin-user', email: 'admin@example.test' },
      });
      if (target.includes('/auth/v1/user')) return response(200, { id: 'admin-user', email: 'admin@example.test' });
      if (target.includes('customer_memberships')) return response(200, [{ customer_id: 'customer-1', role: 'admin' }]);
      if (target.includes('workplace_admin_assignments')) return response(200, [{ customer_id: 'customer-1', workplace_id: 'site-1' }]);
      if (target.includes('workplace_policy_owner_assignments')) return response(200, []);
      if (target.includes('/rest/v1/workplaces?')) return response(200, [{ id: 'site-1', customer_id: 'customer-1', name: 'Dublin Office' }]);
      if (target.includes('/rpc/review_workstation_enrollment')) return response(200, 'approved');
      throw new Error(`Unexpected request ${target}`);
    },
  });
  await client.signIn({ email: 'admin@example.test', password: 'password' });
  await client.loadManagerContext();

  const result = await client.reviewWorkstationEnrollment({
    workplaceId: 'site-1', installationId: 'install-1', decision: 'approved', reason: 'Company asset verified',
  });
  assert.equal(result, 'approved');
  const review = requests.find(({ target }) => target.includes('/rpc/review_workstation_enrollment'));
  assert.equal(review.options.headers.Authorization, 'Bearer access-token');
  assert.deepEqual(JSON.parse(review.options.body), {
    p_installation_id: 'install-1', p_workplace_id: 'site-1',
    p_decision: 'approved', p_reason: 'Company asset verified',
  });

  const requestCount = requests.length;
  await assert.rejects(() => client.reviewWorkstationEnrollment({
    workplaceId: 'site-2', installationId: 'install-1', decision: 'approved', reason: 'Company asset verified',
  }), /not assigned/i);
  await assert.rejects(() => client.reviewWorkstationEnrollment({
    workplaceId: 'site-1', installationId: 'install-1', decision: 'rejected', reason: '  ',
  }), /reason/i);
  assert.equal(requests.length, requestCount);
});

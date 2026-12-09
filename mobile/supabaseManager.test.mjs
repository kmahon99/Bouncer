import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseManagerClient } from './supabaseManager.mjs';

const publicConfig = { url: 'http://127.0.0.1:54321', publicKey: 'sb_publishable_test-key' };

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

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

test('loads a site roster only for an assigned site and intersects it with site employee associations', async () => {
  const requests = [];
  const client = createSupabaseManagerClient({
    ...publicConfig,
    fetchImpl: async (url) => {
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
      ]);
      if (target.includes('/rest/v1/employees')) return response(200, [
        { id: 'employee-1', customer_id: 'customer-1', full_name: 'A. Employee', work_email: 'a@example.test', active: true },
        { id: 'employee-2', customer_id: 'customer-1', full_name: 'B. Employee', work_email: 'b@example.test', active: false },
        { id: 'employee-outside', customer_id: 'customer-1', full_name: 'Outside Site', work_email: 'outside@example.test', active: true },
      ]);
      throw new Error(`Unexpected request ${target}`);
    },
  });
  await client.signIn({ email: 'admin@example.test', password: 'password' });
  await client.loadManagerContext();

  const employees = await client.loadSiteEmployees('site-1');
  assert.deepEqual(employees, [
    { id: 'employee-1', name: 'A. Employee', email: 'a@example.test', active: true },
    { id: 'employee-2', name: 'B. Employee', email: 'b@example.test', active: false },
  ]);
  assert.match(requests.find((url) => url.includes('employee_workplaces')), /workplace_id=eq\.site-1/);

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
  const incidentId = await client.declareWorkplaceIncident({ workplaceId: 'site-1', incidentTypeId: 'fire-type' });
  assert.equal(incidentId, 'incident-123');
  const declareRequest = requests.find(({ target }) => target.includes('/rpc/declare_workplace_incident'));
  assert.equal(declareRequest.options.headers.Authorization, 'Bearer access-token');
  assert.deepEqual(JSON.parse(declareRequest.options.body), {
    p_workplace_id: 'site-1', p_incident_type_id: 'fire-type',
  });
  await assert.rejects(() => client.loadSitePolicies('unassigned-site'), /not assigned/i);
  await assert.rejects(() => client.declareWorkplaceIncident({ workplaceId: 'unassigned-site', incidentTypeId: 'fire-type' }), /not assigned/i);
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
    lastSeenAt: '2026-12-01T10:01:00Z',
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

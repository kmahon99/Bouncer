import assert from 'node:assert/strict';
import test from 'node:test';
import { sendEmployeeInvitation } from './sendEmployeeInvitation.mjs';

const settings = {
  projectUrl: 'https://demo.example.test',
  publicKey: 'public-key',
  serviceKey: 'service-key',
  portalUrl: 'https://portal.example.test',
};
const input = {
  workplaceId: '43000000-0000-4000-8000-000000000001',
  employeeId: '44000000-0000-4000-8000-000000000001',
};
const token = '45000000-0000-4000-8000-000000000001';

function request() {
  return new Request('https://demo.example.test/functions/v1/send-employee-invitation', {
    method: 'POST',
    headers: { Authorization: 'Bearer manager-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, email: 'untrusted@example.test' }),
  });
}

test('uses the manager identity for issuance and only sends to the database-selected recipient', async () => {
  const calls = [];
  const response = await sendEmployeeInvitation(request(), settings, async (url, options) => {
    calls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    return calls.length === 1 ? Response.json({ token, email: 'employee@example.test' }) : Response.json({});
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'email_accepted' });
  assert.equal(calls[0].headers.Authorization, 'Bearer manager-token');
  assert.equal(calls[1].headers.Authorization, 'Bearer service-key');
  assert.equal(calls[1].body.email, 'employee@example.test');
  assert.equal(new URL(calls[1].url).searchParams.get('redirect_to'),
    'https://portal.example.test/employee-invitation.html#token=' + token);
  assert.match(calls[2].url, /\/rpc\/record_employee_invitation_email$/);
  assert.deepEqual(calls[2].body, { p_token: token, p_status: 'accepted' });
});

test('does not contact Auth admin when workplace authorization fails', async () => {
  let calls = 0;
  const response = await sendEmployeeInvitation(request(), settings, async () => {
    calls += 1;
    return Response.json({ code: '42501' }, { status: 403 });
  });
  assert.equal(response.status, 403);
  assert.equal(calls, 1);
});

test('sends an existing account a sign-in link without creating another Auth user', async () => {
  const calls = [];
  const response = await sendEmployeeInvitation(request(), settings, async (url, options) => {
    calls.push({ url: new URL(url), headers: options.headers, body: JSON.parse(options.body) });
    if (calls.length === 1) return Response.json({ token, email: 'employee@example.test' });
    if (calls.length === 2) return Response.json({ error_code: 'user_already_exists' }, { status: 422 });
    return Response.json({});
  });
  assert.equal(response.status, 200);
  assert.equal(calls[2].url.pathname, '/auth/v1/otp');
  assert.equal(calls[2].headers.apikey, 'public-key');
  assert.equal(calls[2].headers.Authorization, undefined);
  assert.equal(calls[2].url.searchParams.get('redirect_to'), 'https://portal.example.test/employee-invitation.html#token=' + token);
  assert.deepEqual(calls[2].body, { email: 'employee@example.test', create_user: false });
  assert.deepEqual(calls[3].body, { p_token: token, p_status: 'accepted' });
});

test('reports email failure without exposing provider errors or invitation tokens', async () => {
  let calls = 0;
  const response = await sendEmployeeInvitation(request(), settings, async (_url, options) => {
    calls += 1;
    if (calls === 1) return Response.json({ token, email: 'employee@example.test' });
    if (calls === 2) return Response.json({ message: token }, { status: 429 });
    assert.deepEqual(JSON.parse(options.body), { p_token: token, p_status: 'failed' });
    return Response.json({});
  });
  assert.equal(calls, 3);
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), new RegExp(token));
});

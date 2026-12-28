const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export async function sendEmployeeInvitation(request, settings, fetchImpl = fetch) {
  const { projectUrl, portalUrl, publicKey, serviceKey } = settings;
  const origin = request.headers.get('Origin');
  const headers = {
    'Access-Control-Allow-Origin': portalUrl ?? '',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Cache-Control': 'no-store',
  };
  const reply = (status, body) => Response.json(body, { status, headers });

  if (!projectUrl || !portalUrl || !publicKey || !serviceKey) return reply(503, { message: 'Invitation email is unavailable.' });
  if (origin && origin !== portalUrl) return reply(403, { message: 'Origin is not allowed.' });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply(405, { message: 'Use POST.' });

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply(401, { message: 'Sign in to send an invitation.' });
  const input = await request.json().catch(() => null);
  if (!uuidPattern.test(input?.workplaceId ?? '') || !uuidPattern.test(input?.employeeId ?? '')) {
    return reply(400, { message: 'Select a workplace and employee.' });
  }

  try {
    const prepared = await fetchImpl(new URL('/rest/v1/rpc/prepare_employee_invitation_email', projectUrl), {
      method: 'POST',
      headers: { apikey: publicKey, Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_workplace_id: input.workplaceId, p_employee_id: input.employeeId }),
    });
    if (!prepared.ok) {
      if ([401, 403].includes(prepared.status)) return reply(prepared.status, { message: 'You cannot invite this employee.' });
      return reply(502, { message: 'The invitation could not be prepared.' });
    }
    const { email, token } = await prepared.json();
    if (typeof email !== 'string' || !uuidPattern.test(token ?? '')) return reply(502, { message: 'The invitation could not be prepared.' });

    const acceptUrl = new URL('/employee-invitation.html', portalUrl);
    acceptUrl.hash = new URLSearchParams({ token }).toString();
    const authInvite = new URL('/auth/v1/invite', projectUrl);
    authInvite.searchParams.set('redirect_to', acceptUrl.toString());
    const serviceHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
    let delivered = await fetchImpl(authInvite, {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ email }),
    });
    if (!delivered.ok) {
      const error = await delivered.json().catch(() => null);
      if (['email_exists', 'user_already_exists'].includes(error?.error_code ?? error?.code)) {
        const existingAccountLink = new URL('/auth/v1/otp', projectUrl);
        existingAccountLink.searchParams.set('redirect_to', acceptUrl.toString());
        delivered = await fetchImpl(existingAccountLink, {
          method: 'POST',
          headers: { apikey: publicKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, create_user: false }),
        });
      }
    }
    // A transport error leaves the send result unknown. A write failure must
    // not suggest that an already accepted email should be sent again.
    await fetchImpl(new URL('/rest/v1/rpc/record_employee_invitation_email', projectUrl), {
      method: 'POST',
      headers: serviceHeaders,
      body: JSON.stringify({ p_token: token, p_status: delivered.ok ? 'accepted' : 'failed' }),
    }).catch(() => null);
    if (!delivered.ok) return reply(502, { message: 'Email was not sent. Check Auth email settings and send limits before retrying.' });
    return reply(200, { status: 'email_accepted' });
  } catch {
    return reply(502, { message: 'Invitation email could not be confirmed.' });
  }
}

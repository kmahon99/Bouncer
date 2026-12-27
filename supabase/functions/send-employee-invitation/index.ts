import { sendEmployeeInvitation } from '../_shared/sendEmployeeInvitation.mjs';

Deno.serve((request: Request) => sendEmployeeInvitation(request, {
  projectUrl: Deno.env.get('SUPABASE_URL'),
  portalUrl: Deno.env.get('BOUNCER_INVITATION_PORTAL_ORIGIN'),
  publicKey: Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));

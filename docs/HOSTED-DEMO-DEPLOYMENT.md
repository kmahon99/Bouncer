# Hosted Bouncer demo

Use a dedicated Supabase project and synthetic Demo Office accounts. The Android app connects directly to the hosted project, and the Render worker polls the project's push outbox. This deployment is for rehearsing the fire drill workflow.

## Supabase

1. Create or select the dedicated demo project in the Supabase dashboard. Record its project ref and use its HTTPS URL. Disable public sign-up in the project's Auth settings and create synthetic users through the dashboard.
2. Authenticate the Supabase CLI and link the checkout to the demo project. From the repository root, preview the migrations before applying them. The commands below use the current CLI's explicit remote target.

   ```powershell
   npx.cmd --yes supabase@latest link --project-ref '<demo-project-ref>'
   npx.cmd --yes supabase@latest db push --remote --dry-run --include-seed
   npx.cmd --yes supabase@latest db push --remote --include-seed
   ```

3. In the demo database, assign the synthetic manager to Demo Office and grant a designated synthetic policy owner for publication. Link the synthetic employee Auth user to the seeded employee and its employee membership. Follow the [synthetic account setup guide](../mobile/PUSH-TESTING.md) using the hosted demo dashboard. Publish a fire drill policy with synthetic assembly information.
4. If testing Windows display-only, deploy the `workstation-check-in` Edge Function with JWT verification disabled for that function. It authenticates the workstation credential in the handler. The Android demo uses database RPCs and the push worker calls the outbox directly.

## Render worker

Import the repository's [Render Blueprint](../render.yaml) after the demo changes are available on the branch Render will deploy. The blueprint proposes a paid Starter background worker in Frankfurt and uses manual deploys. Review the plan and region when creating the service.

Set `SUPABASE_URL` to the hosted demo project's HTTPS URL, `SUPABASE_SERVICE_ROLE_KEY` to its legacy service-role JWT, and `EXPO_ACCESS_TOKEN` to the Expo token for dispatch. Enter these values only in the worker's environment. The current worker sends the service-role JWT as a bearer token.

Verify that the worker starts and that the Render logs show successful claim batches after a synthetic declaration. Check actual receipt on Android separately from provider acceptance.

## Render static admin portal

Create a Static Site using the same repository. Set the build command to `node mobile/buildAdmin.mjs` and the publish directory to `mobile/dist/admin`. Provide the demo project's HTTPS URL as `SUPABASE_URL` and its publishable key as `SUPABASE_PUBLISHABLE_KEY`. The browser receives those two public values through `admin-config.json`. The build packages the authenticated editor, roster, and audit without the local synthetic controls or local dev server.

### Employee invitation email

Apply the employee invitation migrations and deploy the `send-employee-invitation` Edge Function with `--no-verify-jwt`. The function forwards the caller's access token to the database, which validates the caller and workplace assignment before the function uses its server-only Auth admin credential. Set `BOUNCER_INVITATION_PORTAL_ORIGIN` to the exact HTTPS origin of the hosted portal, without a trailing slash.

Configure custom SMTP in Supabase Auth for delivery to non-team addresses. Install [the Bouncer invite template](../supabase/templates/employee-invite.html) as the project's Invite user template and allow the portal employee invitation redirect including its token fragment. Keep the allowlist scoped to the specific portal and invitation path. Keep public signup disabled and turn off mail-provider link tracking for Auth emails.

Use a new synthetic employee with a deliverable email on the roster. Send from the portal and check that the received link keeps both tokens in the fragment of `/employee-invitation.html`. Open it, choose a password, then sign into Android and register the phone. The roster should show acceptance independently of phone registration. A mail submission response is separate from mailbox receipt.

For existing confirmed accounts, deploy the updated invitation Edge Function and portal and install [the replacement-invitation branch](../supabase/templates/employee-invite-existing-account.html) in the Magic Link template. Keep the exact acceptance-page prefix aligned with the portal origin and preserve any existing non-invitation template in the `else` branch. The function requests an existing-account email OTP only for the Auth duplicate-email response, with account creation disabled. Verify that a confirmed but unlinked synthetic employee receives the replacement link, accepts from the page, and can still sign into Android with their original password. No database migration is needed.

Local smoke test: a temporary Supabase Auth container used the tracked template and the local Mailpit service. With the exact portal acceptance page in the Auth redirect allowlist, the captured email retained both fragment parameters. Auth accepted the email token, saved a password, and signed in with that password. This exercised the Auth and template path separately from the portal, roster linkage, and Android registration.

Local replacement smoke test: Supabase Auth returned `email_exists` for an already confirmed synthetic account. The replacement template rendered in Mailpit, its email token authenticated the same Auth user, and password sign-in still worked with the original credentials.

## Signed Android APK

Set the hosted project URL and publishable key in the EAS preview environment, then build the internal APK using the `demo` profile in [the Android test guide](../mobile/PUSH-TESTING.md#hosted-android-demo). From a separate network, install the APK and sign in with synthetic credentials. Use Android to declare, acknowledge, record accountability, and resolve. For a second drill, wait for a follow-up before acknowledging and verify that subsequent follow-ups stop. Check the audit trail and confirm that the app clears a drill on foreground even when it misses an end notice.

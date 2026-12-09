# Push notification spike

This is a local development spike, not a production service. Its incident API and synthetic manager controls are unauthenticated and keep data only in memory. The separate read-only site context uses Supabase Auth and database RLS. Do not expose the local server to the public internet.

## Start the local server

From `mobile/`, run:

```powershell
npm.cmd run dev:server
```

The API defaults to port `3000`. Find the laptop's IPv4 address on the same Wi-Fi network (`ipconfig`). On the phone in Bouncer, enter `http://<laptop-ip>:3000` in **Local server address**. The Expo/Metro server uses a different port (currently `8082` for tunnel mode); the Metro tunnel does not tunnel API requests.

If **Send test incident** reports `fetch failed` and the server log says `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, Node is rejecting the laptop's HTTPS certificate chain to Expo. On this laptop, use the bundled Node 22.23 runtime with Windows certificate roots enabled:

```powershell
$nodeDir = 'C:\Users\kmaho\Documents\Codex\2026-10-28\hm\work\bouncer-node-runtime\node\node-v22.23.2-win-x64'
$env:PORT = '3000'
$env:NODE_USE_SYSTEM_CA = '1'
& (Join-Path $nodeDir 'node.exe') '.\dev-server.mjs'
```

## Configure Expo push

Remote push notifications do not work in Expo Go on Android. Use an Expo development build. The app requires an Expo/EAS project ID, and Android remote push requires Firebase Cloud Messaging V1 credentials configured for that EAS project.

Install and link an EAS project once:

```powershell
npx eas-cli@latest login
npx eas-cli@latest init
```

The initialization step adds the EAS project ID to the app configuration. Create or select a Firebase project, register an Android app with package ID `com.bouncer.app`, download its `google-services.json`, and put that file in `mobile/google-services.json`. The app config already points to this file. Expo requires it in the Android build so Firebase can initialize and register the device with FCM.

For sending pushes, generate a Firebase service-account private key from Firebase Project Settings > Service accounts, then upload it to the EAS project with `npx eas-cli@latest credentials --platform android` and select the FCM V1 push credential setup. Do not commit or share that private key. `google-services.json` contains client configuration rather than the service-account private key; Expo allows it in the repo, and the EAS build needs the file.

After adding `google-services.json` and configuring the FCM V1 service-account key, rebuild and install the development APK with:

```powershell
npx eas-cli build --profile development --platform android
```

Install the generated APK on the phone, then start Metro in development-client mode:

```powershell
npx expo start --dev-client --port 8083 --lan
```

Open the installed Bouncer development build (not Expo Go). If automatic discovery is empty or the scanner is unavailable, choose **Enter URL manually** and enter `http://<laptop-ip>:8083` (the Expo development server URL). Both devices need to be on the same Wi-Fi network. The scanner is not needed for this connection.

On first setup, enter the API address in **Local server address** (use `http://<laptop-ip>:3000` over Wi-Fi or `http://127.0.0.1:3000` with `adb reverse tcp:3000 tcp:3000`) and press **Enable incident notifications**. Bouncer saves this address and the Expo push token in Android SecureStore and restores them before checking for an active incident or handling a notification tap after a cold launch. When the app opens or returns to the foreground, it checks the server and displays any active incident directly; a notification tap is not required. If the server already has an acknowledgement for this device, reopening the incident does not send a duplicate acknowledgement. Re-register if the local server was restarted because its device registry is in memory. On the laptop, open `http://localhost:3000/admin`, enter the assembly point's fixed coordinates and radius, then declare an incident. Opening the Android notification submits acknowledgement; only after the server confirms it does the app request location (if permitted) and relay it to the local server. If the server cannot confirm acknowledgement, the instructions remain visible, the app labels it unconfirmed, and location is not requested.

The local server retries the incident push at 30 and 90 seconds for employees without a server-confirmed acknowledgement. At two minutes it marks remaining non-acknowledgements **Manual follow-up required** in the admin roster. Acknowledgement stops later retries for that employee and clears this notification follow-up flag; it does not itself complete assembly accountability. Resolve the incident during testing to stop retries for everyone. These are agreed prototype exercise timings, not validated emergency response guarantees.

At the assembly point, press **Report safe at assembly point**; the app requests a fresh foreground fix and the server records the report only if the accuracy bounds fit inside the configured area. If the first one-shot result is stale, the app waits for a fresh foreground update for up to 30 seconds; the existing 15-second location age limit remains in force. The phone adjusts the fix timestamp using the local server's time response to reduce false stale results caused by device clock differences.

The app reports success only after the local server confirms it. Permission denial, stale or uncertain GPS, an outside result, and a network failure leave the employee in follow-up. The manager manifest distinguishes an employee-reported result from **Manager mark safe**. This remains an unauthenticated, in-memory local prototype; use synthetic test data only.

After acknowledging an incident, the employee can choose **Enable incident location sharing**. Bouncer explains the incident-only purpose before Android asks for background location permission. If granted, Android shows an ongoing location-service notification and Bouncer attempts intermittent reports while that incident is active; the requested interval is five seconds, but OS and network timing can vary. If permission is declined, acknowledgement remains recorded and management uses manual follow-up. The local admin table shows the latest reported coordinates, accuracy, fix age, server receipt age, and sharing state. This local prototype has no map. When resolved, the server marks sharing stopped and rejects later reports; if the employee app is backgrounded, the phone-side task stops when it next checks the server, so immediate on-device sensor shutdown has not yet been physically verified.

The server exposes `GET /health` and `GET /api/incidents` for local inspection. Incident records and push tokens disappear when the server restarts.

## Open the manager manifest

### Validate administrator sign-in and site scope

The top of `/admin` has a separate, read-only Supabase administrator sign-in. It authenticates with Supabase Auth, confirms the caller identity, and reads memberships, active workplace assignments, workplaces, and the selected site's employee roster through the user's access token. The roster is limited to employees associated with that assigned workplace. Supabase RLS remains the authorization boundary; the page does not send a chosen site ID as proof of access. Sessions are held in memory and end when the page is reloaded or the user signs out.

The Supabase roster is a read-only directory view. It is not yet connected to incident presence, notifications, or accountability. The yellow notice below it identifies separate local synthetic controls whose sample manifest still comes from the in-memory prototype server.

## Link a synthetic employee phone to Supabase

The Android app can now register a phone push token against an authenticated employee record. This is a prerequisite for Supabase-backed incident delivery; it does **not** yet route declared incidents to Supabase devices. Use synthetic test accounts only.

1. In local Supabase Studio (`http://127.0.0.1:54523`), create a separate test employee under **Authentication → Users**. Do not use the admin login as the employee test identity.
2. Copy that test user's Auth UID. In the SQL Editor, link it to the first synthetic Demo Office employee and give it the employee role:

   ```sql
   begin;
   insert into public.customer_memberships (customer_id, user_id, role)
   values ('10000000-0000-4000-8000-000000000001', '<TEST_AUTH_UID>'::uuid, 'employee')
   on conflict (customer_id, user_id) do update set role = 'employee';

   update public.employees
   set auth_user_id = '<TEST_AUTH_UID>'::uuid
   where id = '30000000-0000-4000-8000-000000000001'
     and customer_id = '10000000-0000-4000-8000-000000000001';
   commit;
   ```

3. In the app, register incident notifications with the local server first. Then enter the test employee email/password under **Link company employee account** and tap **Sign in and link phone**.
4. For a USB connection, forward both local ports from the phone to the computer before opening the app:

   ```powershell
   adb reverse tcp:3000 tcp:3000
   adb reverse tcp:54521 tcp:54521
   ```

   Keep the app's local server address as `http://127.0.0.1:3000`. On Wi-Fi, use the computer's LAN address for port 3000 and ensure Windows Firewall permits the phone to reach Supabase on port 54521 too.
5. In Studio's SQL Editor, verify the registration without displaying the token:

   ```sql
   select e.full_name, d.platform, d.active, d.registered_at, d.last_seen_at
   from public.device_installations d
   join public.employees e on e.id = d.employee_id and e.customer_id = d.customer_id
   where e.id = '30000000-0000-4000-8000-000000000001';
   ```

The app stores the employee session with Expo SecureStore. If sign-in succeeds but device linking says no active employee account is linked, verify the Auth UID, employee association, and `employee` membership. The registration RPC derives the employee and customer from the verified Auth identity, validates Android/token input, and prevents another employee from taking over an already-registered push token.

## Publish the Demo Office fire procedure

Policy publication is restricted to the designated policy owner; site administrator membership by itself is not enough. For this local test, use a separate synthetic publisher account.

1. Create a second synthetic Auth user in Studio. Copy its UID and the UID of the existing site administrator from **Authentication → Users**.
2. In SQL Editor, replace both placeholders and grant the second account site access, publication permission, and designated ownership:

   ```sql
   begin;
   insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies)
   values ('10000000-0000-4000-8000-000000000001', '<POLICY_OWNER_UID>'::uuid, 'admin', true);

   insert into public.workplace_admin_assignments
     (customer_id, workplace_id, user_id, assigned_by, reason)
   values (
     '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001',
     '<POLICY_OWNER_UID>'::uuid,
     '<SITE_ADMIN_UID>'::uuid,
     'Local synthetic policy-owner setup'
   );

   insert into public.workplace_policy_owner_assignments
     (customer_id, workplace_id, user_id, assigned_by, reason)
   values (
     '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001',
     '<POLICY_OWNER_UID>'::uuid,
     '<SITE_ADMIN_UID>'::uuid,
     'Local synthetic policy-owner setup'
   );
   commit;
   ```

3. Sign into `/admin` with the policy-owner account, select **Demo Office**, then fill in the fire instructions and the synthetic test assembly point. Choose coordinates appropriate for your test and a positive radius, then select **Publish new policy version**.

Publishing records a new immutable version and an audit event; it does not declare an incident or send notifications. This initial editor accepts one assembly point and manual coordinates. A maps provider and richer site editor remain future work. Use synthetic accounts and test instructions only.

Configure the local server with the local Supabase API URL and a **publishable** key (or legacy **anon** key). Never use `service_role`, `sb_secret_`, or any other server secret in the browser:

```powershell
$env:SUPABASE_URL = 'http://127.0.0.1:54521'
$env:SUPABASE_PUBLISHABLE_KEY = '<local publishable key>'
npm.cmd run dev:server
```

If the local Supabase CLI provides an `anon key` instead, set `SUPABASE_ANON_KEY` in place of `SUPABASE_PUBLISHABLE_KEY`. The server validates that the configured key is a publishable/anon key before making it available to the browser. The anonymous client key is intended to be public; table access is constrained by the caller's JWT and RLS.

For a local-only test account, create a synthetic confirmed user in Supabase Studio at `http://127.0.0.1:54523` under **Authentication → Users**. Then, in Studio's SQL Editor, add it to the seeded demo customer and assign the demo site. Replace the email with the synthetic address you just created:

```sql
insert into public.customer_memberships (customer_id, user_id, role)
select '10000000-0000-4000-8000-000000000001', id, 'admin'
from auth.users where email = 'bouncer-admin@example.test'
on conflict (customer_id, user_id) do nothing;

insert into public.workplace_admin_assignments
  (customer_id, workplace_id, user_id, assigned_by, reason)
select '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000001', id, id, 'Local synthetic administrator test'
from auth.users where email = 'bouncer-admin@example.test'
on conflict (workplace_id, user_id) where revoked_at is null do nothing;
```

Open `/admin` and sign in with that test user's credentials. The account should see **Demo Office** under administrator access. An employee account should be rejected, and an admin with no active site assignment should see no assigned sites. The incident controls lower on the page still use the separate unauthenticated in-memory prototype; they are clearly labeled and are not enabled by this sign-in. Do not use them with real staff, and do not treat this read-only sign-in slice as production authorization for incident actions.

With the local server running, open `http://<laptop-ip>:3000/admin` in a browser on the laptop. Send a test incident from the phone; the manifest refreshes every five seconds and shows the sample employee roster, acknowledgement, notification follow-up, latest location (if reported) with accuracy and age, sharing state, and whether the manager has marked the employee safe. Use **Manager mark safe** after the manual check.

The dashboard declares an incident by entering a title, response instructions, and assembly point, then **Declare & notify**. It sends an incident push to registered devices. Afterward, **Resolve incident** changes its state and sends a resolution push; the phone clears the active incident view when it receives the resolution while open or when the employee opens the resolution notification. Only one incident can be active at a time. The phone app's test button sends a default Fire drill without an assembly area, so use the dashboard to test **Report safe**.

This demo roster uses placeholder identities (`Employee 001`, etc.). The first registered device is associated with the first unused placeholder. The manifest, location reports, and safety changes are in memory, and the incident controls have no authentication; use them only with synthetic data on a trusted local network.

## Current Supabase employee incident path

The linked Android employee session now checks for active Supabase incidents when Bouncer opens or returns to the foreground. If one is active, the app displays its server-stored title and instructions and waits for the employee to select **Acknowledge and take action**. It re-registers the saved phone token on startup so older local sessions also retain the installation ID required for phone-bound acknowledgement. If more than one incident is active for the employee, Bouncer presents each for an explicit choice.

This path is not yet reachable through a Supabase push notification: the transactional outbox has no sender, and the manager page still does not expose declaration. Location reports, Report safe, manager accountability, and resolution are also not connected to Supabase. Use the existing local synthetic controls for those separate prototype checks. Do not create persistent test incidents in the database until the audited resolution/cancellation path is available, since an active incident cannot currently be ended through the product UI. This spike is not ready for real employee data.

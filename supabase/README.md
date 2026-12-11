# Local Supabase development

This directory contains the Supabase CLI config, versioned database migrations, and synthetic seed records. It does not connect to or create a hosted Supabase project.

## Prerequisites

- Node.js 20 or later for the Supabase CLI.
- Docker Desktop (or another Docker-compatible runtime) running on Windows.

## Start the local stack

From the repository root in PowerShell:

```powershell
npm.cmd install --save-dev supabase
npx.cmd supabase start
```

The CLI prints local API/database URLs and development keys. This repository uses local ports `54520`–`54527` because the default Supabase ports on this Windows machine fall inside an OS-excluded port range. Open Supabase Studio at `http://127.0.0.1:54523`; the local API is `http://127.0.0.1:54521`. The first `start` downloads the local Supabase containers.

To stop the local services, use `npx.cmd supabase stop`. To reapply migrations and synthetic seeds from a clean local database, use `npx.cmd supabase db reset`; this deletes local database contents.

## Database domain tests

With Docker Desktop running and the local Supabase stack started, apply migrations to a disposable local database and run the pgTAP suite from the repository root:

```powershell
npx.cmd supabase db reset
npx.cmd supabase test db
```

`db reset` deletes the local Supabase database contents. These commands target the local stack; do not point them at a hosted project with real records.

The seed uses only `example.test` identities and never creates logins, push tokens, or real incident/location records. Auth signup is disabled by default in this local config; create synthetic test Auth users through local Studio/Auth tooling. Employee phone registration requires an employee membership, an `employees.auth_user_id` link, and a workplace association. See [the mobile test guide](../mobile/PUSH-TESTING.md) for the local-only setup steps.

## Current API boundary

The current migrations grant authenticated clients site-scoped read access for assigned administrators and deny direct incident or administrator-assignment writes. The local `/admin` page exercises Supabase Auth login, reads assigned workplaces and their associated employee roster through RLS, and permits policy publication only through a SECURITY DEFINER RPC that checks the designated site owner and publication permission. Published policy versions are immutable and publication is auditable. An authenticated `declare_workplace_incident` RPC validates site-admin scope, selects the latest published policy, stores its immutable snapshot on the new incident, and appends an `incident_declared` audit event. Declaration snapshots active site employees into `incident_roster` with presence `manual_check` and safety `unconfirmed`; this records accountability scope without asserting who is physically present. An incident insert transactionally queues `push_deliveries` for active registered phones associated with that site, regardless of location. BOU-032 adds a JWT-protected `dispatch-incident-push` Edge Function and service-role-only claim/completion RPCs. The function authenticates the caller through Supabase Auth, while the database independently checks active site-admin assignment before returning tokens. It sends a generic alert containing only the incident ID. Delivery rows record sending, provider accepted, provider failed, or provider unknown, and each outcome appends an audit event. Expo acceptance does not prove device receipt. Receipt polling and automatic resend after uncertain outcomes are not implemented. Configure `EXPO_ACCESS_TOKEN` as an Edge Function secret; keep the Supabase service-role key server-side. Authenticated employees can retrieve their own active incident instructions and acknowledge through narrowly scoped RPCs; acknowledgement verifies an active registered phone, stores the device installation and timestamp in one audit event, and submits no location. The Android app restores this linked employee session, checks for active incidents on app launch and foreground, presents server instructions, and waits for an explicit acknowledgement action. BOU-043 adds an authenticated site-admin path to record manager-marked-safe or reasoned-exception outcomes and end an incident as resolved or aborted. Resolution requires every roster member to have an accountable outcome and a separate explicit hazard-clear decision with reason. Ending an incident stops queued incident alerts and marks in-flight sends unknown. Terminal phone notices are queued for the push worker described below. Live Expo and device verification is pending. Supabase location/Report safe, Windows restriction release, and manager UI are not implemented; this is not an end-to-end terminal workflow. The sender is not invoked by `/admin`; declaration remains unavailable there until the complete lifecycle includes automatic terminal dispatch, incident location shutdown, Windows restriction release, and an operator recovery path. The mobile app can register and revoke its own Android push token through narrowly scoped SECURITY DEFINER functions deriving employee/customer identity from `auth.uid()`; the registration client cannot choose an employee or tenant. Keep Supabase secret/service-role keys server-side. The Expo app and browser must never receive them.

The organization/site domain and BOU-011 authorization foundation are defined in [the domain note](../docs/ORGANIZATION-SITE-DOMAIN.md) and the migrations under `supabase/migrations/`. All ten SQL test files (148 pgTAP assertions) pass inside the local database container. Migration history is current through `20261202000600_idempotent_workstation_enrollment_status`; that additive migration was applied without resetting local data. Windows registration uses an employee-scoped non-secret idempotency UUID, and an authenticated RPC returns only that employee's per-site review statuses. Incident declaration remains backend-only; the dispatch function is not called from the admin page, and there is no provider receipt poller, automatic retry, Windows release path, or admin history timeline. These database policies and prototype flows do not authorize a production deployment.

This schema is an initial design to validate, not a production security review. It needs migration application, RLS policy tests, and review before a hosted project contains employee data.

## Automatic incident push worker

Apply the current migrations to the synthetic local stack with `npx.cmd supabase migration up`. Start the worker from the repository root in a server-side terminal with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `EXPO_ACCESS_TOKEN` set in its environment:

```powershell
node supabase/run-incident-push-worker.mjs
```

The worker checks the outbox every five seconds while running. The service-only claim RPC takes no client-supplied incident or recipient IDs. It leases up to 100 eligible rows per batch and checks incident state and active phone eligibility before claiming. The existing sender records Expo ticket outcomes. If a sending lease expires, the worker audits the outcome as unknown. A terminal transition stops unclaimed alerts, while an alert already in flight can still arrive. The phone checks the authenticated active incident before displaying instructions. There is no receipt polling or automatic resend of uncertain sends.

For a synthetic Android exercise, first [link one employee phone and publish the Demo Office policy](../mobile/PUSH-TESTING.md). Use a site-scoped synthetic manager JWT for these RPCs:

1. Call `declare_workplace_incident` for the published policy. Verify that the worker processes the queued alert and the linked phone receives it. Open the alert and explicitly acknowledge with location permission denied. Confirm the acknowledgement is stored on the server.
2. Record a manual outcome for each roster entry with `record_manager_accountability`. Call `end_workplace_incident` with `resolved`, a hazard-clear reason, and `p_hazard_cleared: true`. Verify that the worker processes the end notice and the app clears the incident after checking the server.
3. Repeat with the phone offline at resolution. Reconnect and launch or foreground the app. It should reconcile against the authenticated active-incident result even if the notification was missed.

Use the publishable key and manager JWT for the incident RPCs. Keep both worker secrets on the server. An Expo ticket acceptance is only a provider outcome. Record actual phone receipt and reconnect behavior separately.

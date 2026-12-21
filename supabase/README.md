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

For an existing development database, apply new migrations without resetting it, then run tests:

```powershell
npx.cmd --yes supabase@latest migration up
npx.cmd --yes supabase@latest test db
```

The seed uses only `example.test` identities and never creates logins, push tokens, or real incident/location records. Auth signup is disabled by default in this local config; create synthetic test Auth users through local Studio/Auth tooling. Employee phone registration requires an employee membership, an `employees.auth_user_id` link, and a workplace association. See [the mobile test guide](../mobile/PUSH-TESTING.md) for the local-only setup steps.

## Current API boundary

Authenticated users have site-scoped reads, and direct incident or administrator-assignment writes are denied. `/admin` reads assigned workplaces and their employee roster through RLS. The designated site policy owner publishes immutable, audited procedure versions through a SECURITY DEFINER RPC. Assigned site administrators can now declare an incident from the Supabase section of `/admin`: they choose a published version, review the workplace, instructions, version, and assembly areas, then confirm. The browser sends the reviewed version ID. The declaration RPC serializes against policy publication and rejects a stale version rather than silently declaring under a different procedure. It verifies site-admin scope, snapshots the exact policy, snapshots active site employees into `incident_roster` with presence `manual_check` and safety `unconfirmed`, and appends an `incident_declared` audit event. An incident insert transactionally queues `push_deliveries` for active registered phones associated with that site, regardless of location. Queueing is not delivery or employee receipt. A separate JWT-protected `dispatch-incident-push` Edge Function and service-role-only claim/completion RPCs send generic incident-ID-only alerts. Provider outcomes are audited; Expo acceptance does not prove device receipt. Receipt polling and automatic resend after uncertain outcomes are not implemented. Configure `EXPO_ACCESS_TOKEN` as an Edge Function secret; keep the Supabase service-role key server-side.

Authenticated employees retrieve their own active incident instructions and acknowledge through narrowly scoped RPCs. Acknowledgement verifies an active registered phone, stores the installation ID and timestamp in one audit event, and submits no location. The Android app checks for active incidents on launch and foreground, presents server instructions, and waits for explicit acknowledgement. `/admin` also shows the Supabase incident roster, phone provider/receipt state, manager accountability outcomes, and chronological audit events. Manager outcomes are recorded through an audited RPC. The manager page now offers reason-required resolve/abort controls. Resolution requires every roster member to have an accountable outcome and a separate explicit hazard-clear decision with reason. The worker must be running for queued phone alerts/end notices to be attempted; provider acceptance does not prove device receipt. Supabase location/Report safe and Windows restriction release are not implemented. The separate local synthetic controls remain in-memory and unauthenticated; use synthetic data only. The mobile app registers/revokes its Android push token through narrowly scoped functions deriving employee/customer identity from `auth.uid()`. Keep Supabase secret/service-role keys server-side; the browser and Expo app must never receive them.

The organization/site domain and BOU-011 authorization foundation are defined in [the domain note](../docs/ORGANIZATION-SITE-DOMAIN.md) and the migrations under `supabase/migrations/`. Migration `20261215000100_require_reviewed_policy_for_incident_declaration` replaces the old two-argument RPC with one that requires the exact version the manager reviewed. Apply additive migrations with `npx.cmd supabase migration up`; this does not reset local data. Windows registration uses an employee-scoped non-secret idempotency UUID, and an authenticated RPC returns only that employee's per-site review statuses. There is no provider receipt poller, automatic retry, or Windows release path. These database policies and prototype flows do not authorize a production deployment.

This schema is an initial design to validate, not a production security review. It needs migration application, RLS policy tests, and review before a hosted project contains employee data.

## Automatic incident push worker

Apply the current migrations to the synthetic local stack with `npx.cmd supabase migration up`. Start the worker from the repository root in a server-side terminal with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `EXPO_ACCESS_TOKEN` set in its environment:

```powershell
node supabase/run-incident-push-worker.mjs
```

The worker checks the outbox every five seconds while running. The service-only claim RPC takes no client-supplied incident or recipient IDs. It leases up to 100 eligible rows per batch and checks incident state and active phone eligibility before claiming. The existing sender records Expo ticket outcomes. If a sending lease expires, the worker audits the outcome as unknown. A terminal transition stops unclaimed alerts, while an alert already in flight can still arrive. The phone checks the authenticated active incident before displaying instructions. There is no receipt polling or automatic resend of uncertain sends.

For a synthetic Android exercise, first [link one employee phone and publish the Demo Office policy](../mobile/PUSH-TESTING.md), then sign in to `/admin` as an assigned site administrator. The Supabase incident panel shows the latest incidents and offers a reviewed declaration flow. Confirm the site, policy version, instructions, and assembly areas before declaring. The backend transaction queues phone alerts; keep the server-side worker running if testing provider dispatch. Verify the phone receives and acknowledges the incident, then inspect the admin roster and audit history. The roster starts as accountability scope, not proof that every employee is physically on site.

In `/admin`, record an outcome for every roster entry before resolving. Then use **Review end decision**, choose **Resolve**, enter why the hazard is considered clear, and check the explicit hazard-clear box. A mistaken declaration can be **Aborted** with a reason and does not require hazard clearance. These terminal transitions queue end notices but do not prove that devices received them. If testing offline reconciliation, reconnect and foreground the app; it checks the authenticated active-incident result even when a notification was missed.

Use the publishable key and manager JWT for the incident RPCs. Keep both worker secrets on the server. An Expo ticket acceptance is only a provider outcome. Record actual phone receipt and reconnect behavior separately.

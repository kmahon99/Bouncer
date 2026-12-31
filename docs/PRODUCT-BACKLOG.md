# Bouncer product backlog

This is the ordered, living backlog for the initial regular-office evacuation product. Priorities indicate sequencing, not estimates: **P0** blocks safe foundations or the first coherent workflow; **P1** is needed for a credible pilot; **P2** improves operation and scale; **P3** is later. Stories begin Proposed and move to Ready only after refinement under [AGILE-WORKFLOW.md](AGILE-WORKFLOW.md).

## Product outcome

Long-term, Bouncer combines company access and on-site accountability with incident response. The initial MVP is incident management for regular offices: fire evacuation only, an Android employee/admin app, and a Windows company-device agent. Physical door credentialing/unlock is deferred. An authorized office manager can declare an evacuation for a site, see what the system knows about employees and their devices, prompt and account for employees, use incident-scoped location as one imperfect signal, handle people who cannot be reached, and record a defensible resolution. The system must show uncertainty and must not imply that a command was delivered or a person is safe without evidence.

## MVP user experience

Use the current interface to validate the end-to-end workflow. Plan a substantial customer-facing layout and UX redesign toward the end of the MVP, once the core flows are established and before handing the standalone demo to prospective customers. Preserve the agreed split between live incident work on Android and configuration and audit review in the web portal. The redesign should retain clear safety instructions, accessible controls, and visible delivery and accountability uncertainty.

Finish the local incident rehearsal, BOU-040 and authenticated **Report safe**, hosted-safe portal packaging and repeatable synthetic setup, and the UX pass before turning on paid demo services. Use the hosted deployment to verify installation and the end-to-end drill across networks.

Local verification found a Demo Office drill on policy version 8 with one employee acknowledgement and one accepted **Report safe** outcome. The operator confirmed the same-phone rehearsal and reusable setup. The static portal build separates the authenticated UI from the local synthetic controls. See [hosted demo deployment](HOSTED-DEMO-DEPLOYMENT.md#render-static-admin-portal).

## Milestone M0 — Product and technical foundation

### BOU-001 — Define the office evacuation journey
- Status: In progress
- Priority: P0
- User / outcome: As an office manager, I want to declare a configured incident and account for people believed to be on site so that I can coordinate the defined response and make a deliberate, auditable resolution decision.
- Dependencies: Platform capability validation, abort semantics, and personnel eligibility decisions. Policy-owner model and location-permission requirement have been decided at product level.
- Agreed journey (draft):
  1. A designated policy owner is accountable for approving and publishing incident types and response policies for a site. Bouncer has one admin role; policy publication is a special permission within that role. The MVP offers one fire evacuation policy. Store policies as versioned definitions so additional procedures can be added without hardcoding the fire flow, but do not build a general workflow engine for unvalidated future cases. Businesses sharing premises may request policy changes from the designated owner; multi-business policy profiles and their boundaries are a later design problem.
  2. An authorized office manager opens Bouncer on a personal or work device and selects an available incident type from a minimal control panel. Bouncer shows the selected site, procedure, expected effects (including company laptop restriction and incident-scoped location if applicable), and requires explicit confirmation before declaration.
  3. The service creates and audits the incident, then sends an incident prompt to every registered employee phone, regardless of whether the app can confirm its location. The prompt is never suppressed because location permission is missing, the location fix is stale/inaccurate, or the app cannot run its local perimeter check. Presence is assembled from explicitly sourced device signals: a verified association from the site's managed Wi-Fi/network infrastructure can be strong evidence that the device is connected through a site network; the employee phone remains the primary device to associate with the person, while its locally evaluated GPS perimeter result is a separate, less reliable signal. A Wi-Fi connection establishes network reachability through a configured site network, not that the employee is physically present or safe; an app-reported SSID/BSSID alone is not verified evidence. Before employee acknowledgement, upload only derived results and necessary provenance/freshness, never raw GPS coordinates. Missing, stale, conflicting, or unverifiable signals remain unknown and never suppress the prompt.
  4. Confirmed-on-site employees receive the fire evacuation instructions and their linked company laptops receive a separate restriction decision. Employees whose location is unknown still receive the incident prompt and can open instructions/acknowledge; they remain subject to manual follow-up. A phone reporting off-site is evidence for the employee's location at that time, not proof of absence if the report is stale or uncertain. Company-device location can be shown as a secondary, separately labeled signal when a phone is unreachable; it cannot override phone evidence or be presented as employee location because laptops may be left behind.
  5. After the employee responds, the app records an acknowledgement even if location permission is denied, revoked, or unavailable. If location is available, the app may send fine-grained location for the active incident under the defined notice/permission/retention policy. Reports are intermittent (target approximately five seconds when the OS, permission, battery, and network permit), and the admin view shows timestamp, freshness, and accuracy. If acknowledgement succeeds but location does not, the service records both facts and the roster shows “Acknowledged — location unavailable.”
  6. The manager's incident workspace has a roster view and a map view. The roster separates on-site, off-site, unknown/unaccounted, notification, acknowledgement, protocol completion, manual-accountability, and location states. The map shows configured site/assembly points and appropriately fresh employee location reports. Stale or missing reports are not shown as current positions.
  7. The manager can abort a mistaken incident. Abort is distinct from resolve, is audited, stops incident location and notification retries, tells phone users the incident has ended and they may continue as before, and immediately dispatches work-device release commands. Dispatch and device receipt/release remain separate states.
  8. An employee can press **Report safe** at the assembly point. This requests a fresh location check; only a fresh fix whose accuracy bounds fall inside the configured assembly area records **Employee reported safe**. Outside, stale, denied, or uncertain checks leave the person in follow-up. The status is not a claim of human-verified safety. Management can separately mark a person safe after an offline check or record a reasoned exception; both are audited and do not overwrite location history.
  9. A phone reporting off-site never auto-excludes the employee. The employee remains in the roster until management records an outcome. Resolution requires every roster member to have an employee-reported-safe, manager-marked-safe, or manager-exception outcome, and office management must separately confirm the hazard has cleared. Acknowledgement or location alone cannot resolve the hazard.
  10. After the incident, authorized users can review the incident timeline, evidence freshness, exceptions, and resolution/abort actions. Retention follows the defined policy.
- Acceptance criteria:
  - A swimlane or equivalent documents the admin, employee phone, Windows agent, and Bouncer service behavior for declaration, abort, and resolution.
  - It defines the meanings and transitions for site present/off-site/unknown, notified, acknowledged, protocol complete, manually accounted, incident aborted, and incident resolved.
  - It distinguishes local pre-acknowledgement perimeter classification from post-acknowledgement fine-grained location reporting, including the data sent in each phase.
  - It covers unavailable location permission, stale/inaccurate location, no network, dead/offline device, phone/laptop mismatch, and a person who cannot use the app. Incident prompting is sent regardless of pre-acknowledgement location result.
  - An employee can read the incident instructions and acknowledge without granting location; the system records acknowledgement independently from location permission/availability and exposes the combined “Acknowledged — location unavailable” state.
  - It defines which roster population must be accounted for and how a manager records the required human hazard-clearance decision.
  - It records the agreed MVP boundary (fire evacuation only, versioned extensible policy definitions), Android employee/admin mobile app and Windows company agent as initial platform targets, phone-first presence evidence, and separately sourced laptop telemetry.
  - It identifies visitor/contractor registration as future scope while keeping a participant category and site-visit concept possible in the domain model.
  - It defines the app-state handling and non-response escalation contract: foreground/background, task dismissed from Recents, and Android force-stop are distinct; notifications deep-link to the incident screen when tapped; silence never counts as acknowledgement or safety; unacknowledged people enter an auditable escalation/manual-accountability path.
  - Directly launching or returning to the employee app while an incident is active restores the incident instructions from the service; it does not require tapping a notification. A previously server-confirmed acknowledgement remains confirmed without being re-posted.
  - It distinguishes verified site-network attachment, app-reported Wi-Fi details, GPS-derived perimeter classification, access events, and human presence; none alone proves a person is on site or safe.
  - It records remaining decisions about location freshness/accuracy thresholds, restriction behavior when presence is unknown, and employee/device eligibility; the story remains In progress until remaining safety/privacy decisions are resolved.
- Progress (2026-11-03): The product owner confirmed that off-site evidence does not auto-exclude an employee; employees can press **Report safe** for a fresh assembly-area location check; management can separately mark a person safe; abort notifies phones that normal activity may resume and immediately dispatches work-device release. The story remains In progress because backend authorization, persistence/audit, platform validation, and restriction-scope decisions remain.
- Progress (2026-11-11): Initial no-ack escalation timings are agreed for office exercises: immediate prompt, retry at 30/90 seconds, and manual follow-up flag at two minutes. A local-only prototype implements this schedule and distinguishes notification follow-up from the evacuation accountability outcome. These values are not emergency-response guarantees; the prototype remains in-memory and unauthenticated. Managed Wi-Fi is captured as a discovery story and may classify device network attachment only; it does not prove employee presence.
- State model: [Incident state model](INCIDENT-STATE-MODEL.md). It captures the agreed independent state dimensions, transitions, client flow, and TDD scenarios. The associated TypeScript functions are a feasibility spike only, not a server contract.
- Prototype progress (2026-11-03): `mobile/` now has an employee **Report safe** screen action, an on-demand high-accuracy location request, conservative accuracy-bound geofence evaluation, an in-memory API result, and a manager manifest label distinct from manager-marked-safe. This is local prototype behavior only; the 15-second fix-age limit and 10 m form default are test assumptions, not approved production thresholds.
- Test plan: Walk through normal evacuation, false alarm/abort, unreachable employee, device offline, and threat-not-yet-cleared scenarios with a representative office manager and employee. Review each state/data transition.
- Platform validation note: Do not promise an incoming-call-like alert or five-second background location until validated per supported platform and permission state. Apple documents that background apps may be suspended and location updates can be delayed; background location requires configured capabilities and user authorization ([background location](https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background)). Apple Critical Alerts require an entitlement ([Critical Alerts entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.usernotifications.critical-alerts)). Android full-screen intents are permission- and use-case-limited and may render as heads-up notifications while the device is in use ([Android full-screen intent](https://developer.android.com/reference/android/app/Notification.Builder#setFullScreenIntent(android.app.PendingIntent,boolean))).
  - Android notification-state contract (refined 2026-11-10):
    - **Foreground:** Present the incident action screen immediately and keep the urgent action visible. Record acknowledgement only after the server confirms it.
    - **Backgrounded:** Deliver a prominent incident notification. Tapping it opens the specific incident screen, including on cold launch. Do not rely on Android allowing the app to force itself over the current screen; the user must act on the notification.
    - **Task dismissed/swiped away:** Treat as a cold-start delivery case, not as acknowledgement or opt-out. Attempt the push and route a tap to the incident screen. Validate separately on supported Android/OEM combinations; app task removal is not equivalent to force-stop.
    - **Force-stopped:** Treat the app/device as unreachable until a user action launches it again. Android keeps a force-stopped app stopped until user interaction; Bouncer cannot reliably restart it or ensure FCM delivery in this state. The roster remains unacknowledged and escalates to human follow-up. See [Firebase Android receive guidance](https://firebase.google.com/docs/cloud-messaging/android/receive-messages) and [Android 15 stopped-state behavior](https://developer.android.com/about/versions/15/behavior-changes-all#changes-to-package-stopped-state).
    - **No confirmed acknowledgement:** Keep the person in an explicit **Unacknowledged — follow-up required** state. Notification provider acceptance, display, app launch, or location data do not substitute for an authenticated acknowledgement. Log each attempt and state transition. Re-alert/escalate while the incident is active, stop automated retries after acknowledgement or incident abort/resolution, and raise a manual locate/accountability task when the configured escalation limit is reached. Do not imply that repeated pushes guarantee attention.
    - **Avoidance resistance:** MVP should use a finite, auditable push retry policy plus a prominent admin follow-up queue and operational manual sweep. Phone/SMS/voice escalation is a later, separately scoped channel requiring consent, accessibility, privacy, delivery, cost, and regulatory review; do not add it as an assumed MVP capability. App-level lockout, forced foreground launches, or attempts to defeat OS controls are out of scope.
    - **Initial timing agreed 2026-11-10:** send immediately, retry at 30 seconds and 90 seconds if no server-confirmed acknowledgement, then flag **Manual follow-up required** at 2 minutes. These are starting defaults for a controlled office exercise, not validated emergency response times. They must be configurable per published site policy before a pilot.
- Deferred idea (out of initial scope): If app-based delivery is unavailable, evaluate an automated telephone call that asks the employee to acknowledge by voice. Treat this as a discovery/spike only after validating telephony provider coverage, caller trust/spam filtering, cost, accessibility, privacy, and reliability. It must not replace the manual accountability fallback or be presented as guaranteed delivery.

### BOU-002 — Establish threat, privacy, and operational risk register
- Status: Proposed
- Priority: P0
- Dependencies: BOU-001
- Initial risk register:
  | Risk | Impact | Mitigation / validation | Owner | Status |
  |---|---|---|---|---|
  | Mobile OS delays/suppresses persistent incident alerts, or the app is force-stopped/offline | Employee may not receive or act on the prompt | Validate notification capabilities and platform/store policy on supported iOS/Android versions; report delivery/ack state honestly; document redundant site alarm/manual sweep fallback | Engineering + Product | Open |
  | Pre-acknowledgement local geofence cannot run despite setup permission or timely background execution | Employee may be classified unknown; location-based presence is unavailable | Prototype permission and background behavior by platform; keep incident prompt independent of geofence; never treat unknown as off-site; define manual follow-up and user notice | Engineering + Privacy | Open |
  | Local geofence result is wrong because of indoor GPS error, stale fix, spoofing, or device at perimeter | Employee is missed or incorrectly included | Include age/accuracy/confidence where available; test site perimeter edge cases; label result as device-reported; retain manual follow-up | Engineering | Open |
  | Device-reported on-site/off-site result is spoofed or associated with wrong user/device | Incorrect roster and accountability | Enroll/authenticate devices, bind to employee/site, protect transport, audit provenance; do not treat report as proof | Security | Open |
  | Bouncer stores raw fine-grained location longer or exposes it more widely than needed | Employee privacy harm, customer trust/legal exposure | Minimize coordinates, define role access and retention/deletion, restrict logs/exports, perform privacy review before implementation | Product + Privacy | Open |
  | Five-second location collection is unreliable or drains battery | Map appears current when stale; phone battery depleted | Treat five seconds as target not guarantee; show last report time and accuracy; measure battery/platform behavior and stop promptly at terminal incident state | Engineering | Open |
  | Phone reports on-site once, then stops sending location | Admin may mistake stale location for a current position, departure, or arrival | Preserve the initial incident presence evidence; transition only the location freshness to stale/unavailable; prompt manual follow-up; test threshold on Android | Engineering + Operations | Open |
  | Incident declaration/abort/resolution is unauthorized, accidental, duplicated, or applied to the wrong site | Distraction, missed response, or premature release of restrictions | Role/site authorization, confirmation, explicit state machine, idempotency, audit trail, high-risk action review and tests | Security + Engineering | Open |
  | Softlock overlay is bypassed, crashes, fails on a display, or cannot recover | Work continues during incident or legitimate device use is blocked | Define managed Windows enforcement contract and safe recovery; validate platform behavior; communicate exact assurance level | Windows Engineering | Open |
  | Admin incorrectly marks a person accounted for or declares hazard clear | Incident resolved while a person or hazard remains unaccounted | Separate person-accountability and hazard-clearance decisions; require reasoned exceptions and explicit manual hazard confirmation; audit both | Product + Customer Operations | Open |
  | Bouncer service, push provider, or network fails during an incident | Commands/status are delayed or unavailable | Model degraded states; operational playbook and independent site alarms/manual sweep; resilience and restore exercises before pilot | Engineering + Customer Operations | Open |
  | Property owner and tenant administrators issue conflicting policies or assembly points | Wrong response instructions for a site | Define configuration ownership, delegation, precedence, change approval, and version snapshot before enabling multi-party setup | Product | Open |
  | Roster excludes visitors, contractors, shared devices, or employees carrying a different phone | People on site are omitted or attributed incorrectly | Define pilot population and enrollment/device association; support manual add/accountability and disclose coverage limitations | Product + Customer | Open |
  | App entry depends on location services/permission that an employee later disables or cannot grant | Employee may be unable to use app-based access; incident perimeter checks may be unavailable | State the access requirement during setup; detect revoked permission/service state; provide a documented non-app entry fallback; never impede emergency egress or emergency release; validate access-control and local life-safety requirements before deployment | Product + Security + Customer Operations | Open |
  | Multiple businesses share a building with different procedures or assembly areas | One site's policy may not fit every occupant or create conflicting instructions | Start with one designated policy owner and one published active policy per defined site; allow businesses to request changes; before shared-site pilots define site boundaries, policy audience, approval, and conflict handling | Product | Open |
  | Automated voice-call fallback is added without proving deliverability, consent/notice, accessibility, and cost | Calls may be blocked/ignored, expose sensitive incident information, or create false confidence | Keep out of initial scope; run a bounded discovery spike before backlog commitment; preserve manual fallback and truthful delivery status | Product + Engineering + Privacy | Deferred |
- Acceptance criteria:
  - Risks cover unauthorized incident declaration/resolution, cross-tenant access, spoofed devices/events, stale state, data exposure, service outage, device failure, location misuse, and unsafe over-reliance on automation.
  - Each risk has an impact, mitigation or validation action, owner, and status.
  - Privacy questions include notice, purpose, access, retention, deletion, and location visibility; no jurisdictional compliance claim is made without review.
  - Risks are reviewed and reprioritized after platform spikes and before a customer pilot; accepted residual risk has a named approver and recorded rationale.

### BOU-005 — Validate Android incident and location capabilities
- Status: In progress
- Priority: P0
- Dependencies: BOU-001, BOU-002
- Scope: A time-boxed feasibility prototype on a real Android phone; do not treat spike code as production implementation.
- Acceptance criteria:
  - Demonstrate remote push prompt and incident acknowledgement while the app is foregrounded, backgrounded, screen-locked, and after process termination where the platform permits; record actual results and permission/device settings. A local scheduled notification does not satisfy remote-push validation.
  - Demonstrate local site-perimeter classification without sending raw pre-acknowledgement coordinates to the service, including denied permission, disabled location services, stale/low-accuracy fix, and no network.
  - Measure whether incident-scoped location can approach the five-second target while backgrounded and document battery, platform, permission, and OS constraints; do not claim a guarantee.
  - Verify an employee can open the incident-only flow and acknowledge without location permission.
  - Validate the supported notification presentation and escalation path. Do not make incoming-call-style full-screen notification a baseline assumption: Android 14+ limits eligible full-screen-intent apps to calling and alarm use cases, and Google Play may revoke that permission for other apps. See [Android 14 behavior changes](https://developer.android.com/about/versions/14/behavior-changes-14#secure-full-screen-intent-notifications).
  - Record a recommendation for React Native/tooling and native Android integration boundaries. Any code retained beyond the spike follows TDD and security review.
- Progress (2026-11-03): The feasibility spike's TypeScript incident/location rules, 12 Jest tests, type-check, lint, Expo config, and Android JS bundle export passed in the recorded spike environment; these do not count as device validation. The standalone native Release build failed: CMake 3.22.1/Ninja hit Windows' 260-character object-path limit; an attempted CMake 3.31.6 command-line override then failed earlier during `expo-constants` Gradle configuration.
- Progress (2026-11-07): On the user's Android phone, the tracked `mobile/` prototype successfully submitted an on-demand Report safe location in the configured area; an outside-area result remained in follow-up; and with location services disabled, acknowledgement remained visible while the employee stayed in follow-up. Remote pushes appeared with the app backgrounded/closed and on the lock screen. Tapping after the app was closed opened the incident view but failed to reach the local API because the development server address was not restored. The current standard notification did not wake the display; stronger Android notification configuration and separate escalation channels have not been evaluated. The PC's **Get device coords** result was a coarse LAN-based estimate about 100 m from the user's actual location, which is expected for that source and does not indicate poor phone GPS. Product setup is intended to use fixed map-selected assembly coordinates. Exact device/build settings and termination mode remain unrecorded. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-09): Implemented the cold-start fix in `mobile/`: API address and Expo push token are saved with SecureStore and restored before notification response handling; acknowledgement is labeled confirmed only after the server accepts it; failed acknowledgement leaves instructions visible, offers retry, and does not request location. Test-first checks pass, and the Android JS bundle exports. A new development APK and physical cold-start re-test are still required because SecureStore adds a native module. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-12): The user confirmed on an Android device that the initial incident push and both scheduled retries arrived, and the two-minute non-acknowledgement state appeared as manual follow-up required in the admin view. Acknowledgement/resolution stopping later retries and the distinct task-dismissed/force-stop cases remain unverified. Device/build details were not reported. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-18): On device, the user confirmed that acknowledging before the first retry stopped subsequent retries, and acknowledging after the first retry also stopped later retries. Direct app launch had still shown registration instead of an active incident; **mobile/** now queries active server state on launch/resume and opens the incident directly. Report safe now waits for a fresh foreground location update when the one-shot result is stale and translates the location timestamp to the local server's clock using a server-time response. Regression/unit and local API tests pass; physical re-test of direct launch and stale-location recovery remains. The exact cause of the stale location was not determined. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-19): The user confirmed on device that direct app launch now shows the active incident and **Report safe** works as intended. This validates only the tested foreground flow. Task-dismissed versus Force-stopped delivery, incident-scoped background location cadence, and stopping collection on terminal incident state remain open. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-19, continued): The user confirmed that swiping Bouncer away does not affect notification delivery; notifications arrive with the app closed and lock screen on at acceptable timing. The admin roster continues to show acknowledgement/follow-up states correctly. At this point, only the single foreground location fix was implemented; the following location slice adds explicit opt-in background reports and manager-visible latest coordinates, accuracy, and age. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-19, Force stop attempt): The user observed notifications stopped after force-stopping Bouncer. Whether the app was manually relaunched before retest and whether the local server restarted are unknown. Android intentionally prevents a force-stopped app from receiving/restarting until an explicit user launch; this is not evidence of device deregistration. The prototype server keeps registration in memory, so restarting that server does clear the registration and requires re-registration. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-19, Force stop re-test): The user confirmed notifications work again after manually relaunching Bouncer, including subsequent app-close and lock-screen checks. This matches Android's stopped-state behavior; force stop does not itself prove the server registration was removed.
- Progress (2026-11-19, location slice): Added explicit opt-in incident-only Android background location using Expo Task Manager and a location foreground service. The API exposes the latest acknowledged-device location with capture/receive timestamps, accuracy, and sharing status to the local admin manifest; resolved incidents set sharing stopped and reject later location posts. Tests, typecheck, lint, Expo config, and Android JS export pass. The local native build could not resolve Java 17, but the user subsequently installed a development build and physically validated background reports and resolution behavior on their phone; exact build/device details remain unknown. See [Android feasibility results](spikes/ANDROID-FEASIBILITY.md).
- Progress (2026-11-20, locked-screen location check): The user observed coordinates updating about every five seconds with the app backgrounded and phone locked; resolving the incident stopped further reports without reopening the app. Declining background sharing kept the acknowledgement and stopped coordinate updates. The remaining coordinate after declining is the one-time fix sent after acknowledgement, not a coordinate copied from a prior incident. Treat the cadence as one-device evidence, not a service guarantee.
- Progress (2026-11-20, location-source clarity): The admin manifest now labels a retained one-time acknowledgement fix separately from the latest incident-tracking report, while preserving fix age, receipt age, accuracy, and sharing status. API regression coverage confirms that declining background permission retains the acknowledgement fix as such, and a later tracking report is identified separately. This remains local prototype behavior.
- Progress (2026-11-09, device re-test): The user confirmed the notification appears while Bouncer is backgrounded and while the phone is locked; the locked display stays off. Tapping the notification with the app closed opens the incident and the admin roster records acknowledgement, confirming the cold-start connection fix for the closure mode tested. The exact Android version, installed build identifier, notification settings, and whether closure meant swipe-away or force-stop remain unrecorded.
- Next: validate BOU-010's migration and domain tests, then establish the authenticated manager-action boundary in BOU-011 before adding another incident-control endpoint such as abort. Continue Android location freshness checks as a separate feasibility activity. The local prototype remains unauthenticated and in-memory; do not expose it beyond local synthetic testing. Consider a map after source/freshness semantics and the manager API boundary are settled.

### BOU-003 — Select supported .NET versions and solution structure
- Status: Proposed
- Priority: P0
- Dependencies: BOU-005
- Acceptance criteria:
  - The support target and lifecycle policy are documented for server and Windows agent.
  - Initial client targets are Android for employee/admin mobile experiences and Windows for the managed company agent; iOS is a later platform target.
  - The Android framework choice (including React Native viability) is made after a small native-capability spike for push, location, permission handling, and device enrollment.
  - The current net10.0 control project and net8.0 agent compatibility decision is resolved.
  - A repeatable local build and CI entry point are documented, with secrets excluded.
  - The architecture separates domain rules from transport, persistence, and UI/platform code sufficiently to test rules deterministically.

### BOU-004 — Establish automated test and CI baseline
- Status: In progress
- Priority: P0
- Dependencies: BOU-003
- Acceptance criteria:
  - CI restores and builds the solution and runs unit and integration test projects on supported agents.
  - A deliberately failing sample test is shown to fail before its implementation and pass afterward during setup evidence.
  - Test reports are visible in CI and failures block the relevant integration branch.

- The [Verification workflow](../.github/workflows/verification.yml) defines Android and portal, Supabase pgTAP, and Windows checks with synthetic configuration. The local Node rehearsal command runs the database and mobile suites without a deployment. The first hosted workflow run and required checks on the integration branch remain pending. Resolve the supported .NET lifecycle in BOU-003.
  - No live secrets, real employee data, GPS, or production tenant is needed to run the suite.

## Milestone M1 — Secure organization and site model

### BOU-010 — Define organization, site, user, role, and device domain model
- Status: Done
- Priority: P0
- Dependencies: BOU-001
- Acceptance criteria:
  - Organization and site ownership and membership rules are explicit.
  - Manager, the single admin role, the special policy-publication permission, employee, managed device, and support identities are distinct.
  - One designated policy owner per defined site is accountable for the active published policy. Businesses sharing the site can request changes but cannot publish conflicting policies unless a later shared-site design explicitly supports it.
  - Domain tests reject invalid ownership and cross-organization/site associations.
- Progress (2026-11-23): Added migration and domain decision note for the single admin membership role, separate policy-publication permission, one active policy owner per workplace, separate support identity, and customer/site composite constraints. Supabase applied both migrations to the new local stack, and `npx.cmd --yes supabase@latest test db` passed all 11 pgTAP checks. This verifies the local schema behavior only; no hosted project or real customer data was used. See [organization/site model](ORGANIZATION-SITE-DOMAIN.md).
- Next: proceed to BOU-011. The local Supabase stack is available for subsequent authorization tests.

### BOU-011 — Authenticate administrators and enforce roles
- Status: In progress
- Priority: P0
- Dependencies: BOU-010
- Acceptance criteria:
  - Administrative API and real-time operations require authenticated identity.
  - Server-side authorization limits actions to assigned organizations/sites and roles.
  - Unauthenticated and unauthorized attempts are rejected, do not mutate state, and are safely auditable.
  - Tests cover permitted and denied roles and cross-tenant/site attempts.
- Progress (2026-11-24): Added a read-only Supabase Auth login section to the local `/admin` page. It verifies the current user through Supabase Auth, requires admin membership, and intersects active assignments with workplace rows returned under RLS. The client keeps tokens in memory, refreshes sessions, never accepts a caller-selected site as authorization, and rejects service-role credentials from browser configuration. The existing synthetic incident controls are visibly separated and still unauthenticated/in-memory. Ten focused manager-client/config/server tests pass; this is local prototype validation only, not a secure incident mutation API.
- Progress (2026-11-25): Added a read-only Supabase employee roster for the signed-in admin's assigned workplace. The browser derives customer/site scope from the verified manager context, intersects employee records with workplace associations, and renders names/emails/status using DOM text nodes. The roster is labeled as separate from the synthetic in-memory incident manifest. Seven focused manager-client tests pass; no incident flow or real employee data is connected.
- Validation (2026-11-25): User confirmed the local `/admin` roster shows the same four employees and details as the Demo Office test records. This verifies the local UI/data path only; it does not validate production authorization, incident linkage, or real employee data handling.
- Next: complete the authenticated manager lifecycle with terminal resolve/abort controls, including required accountability and hazard-clear review, while preserving uncertainty about queued alerts and device receipt. Supabase location and employee **Report safe** remain separate unimplemented paths. Keep BOU-011 In progress while the manager authorization surface and lifecycle are incomplete.

### BOU-012 — Enroll and authenticate company-managed agents
- Status: In progress
- Priority: P0
- Dependencies: BOU-010
- Acceptance criteria:
  - Only enrolled devices can connect and identify their assigned organization, site, and employee association as configured.
  - Credentials can be revoked and rotation is supported without shipping secrets in the binary.
  - Replayed, revoked, malformed, or wrong-tenant device credentials are rejected.
- Design/decision: [Windows Agent Enrollment](WINDOWS-AGENT-ENROLLMENT.md). MVP admission uses explicit approval by an admin assigned to each employee workplace. Site approvals are separate; approval at one site does not authorize another. MDM attestation is deferred.
- Progress (2026-12-01): Added test-first local database slices: authenticated employee registration creates active-but-pending Windows workstation rows and site-specific review requests, deriving employee/customer/workplace associations server-side. Assigned site admins can approve/reject only their own site's requests, with required reason and append-only events; repeated same decisions are idempotent. Tests cover multiple sites, cross-site denial, read visibility, and direct-write denial. A regression test caught that the pending default also marked future Android registrations pending; a compatibility migration preserves existing phone-registration approval. `/admin` lists site-scoped review requests and provides reason-required approve/reject controls using the authenticated RPC. The Windows agent now offers employee sign-in and a pending workstation request form; the overlay no longer appears at startup. Four focused .NET tests pass, and the agent builds with zero warnings/errors. This flow does not store credentials, fetch approval state, or connect to commands. Nine SQL suites (137 pgTAP assertions) and all 61 mobile tests passed in the preceding database/admin slice; they were not rerun for this Windows client change. Duplicate submissions across app launches are still possible. No device credential, authenticated transport, or incident delivery exists; an approved installation still cannot receive commands.
- Windows client progress (2026-12-02): The sign-in request uses Supabase Auth and the authenticated registration RPC; remote HTTP is rejected, only loopback HTTP is allowed for local development, credentials are not persisted, and a successful request is explicitly described as pending site-admin review. The overlay no longer launches automatically. Four isolated client tests pass and the Windows agent builds cleanly. The preceding paragraph records the database/admin work completed on 2026-12-01.
- Enrollment refresh progress (2026-12-02): Registration now requires a stable client request UUID stored in the current Windows user's LocalAppData folder. The database has a unique employee/request-ID constraint, making normal retries and concurrent submissions return the same installation without duplicating per-site request events. A separate authenticated RPC returns the employee's own per-site decision states without admin reasons. The agent refreshes that response after submitting with the same ID. Ten SQL test files (148 pgTAP assertions) pass against the local database after applying the migration without resetting data. Six focused .NET tests pass, and the agent builds with zero warnings/errors. The local idempotency UUID is not a device credential; no command channel is enabled.
- Physical validation (2026-12-05): The user completed a local Windows workstation enrollment request, approved it as a site admin in `/admin`, and verified that the Windows app reported the site as approved. This confirms the local enrollment/review/status journey only; at that time, credential issuance, authenticated check-in, and incident commands were not implemented.
- Windows credential/check-in implementation (2026-12-08): Added a site-approved employee credential issue/rotate RPC, one-way hash storage, employee self-revocation RPC, credential audit events, service-role-only check-in validation, and `workstation-check-in` Edge Function. The Windows client stores its credential using current-user DPAPI and authenticates check-in after employee sign-in and site approval. Edge handler tests, focused .NET tests, and agent build pass; DPAPI tests pass in the signed-in Windows profile. The local migration applied successfully and all 11 SQL test files (160 pgTAP assertions) pass. Credential identifies installation/employee/customer; authorization remains separate for each exact employer-run workplace. No incident command, restriction, or release path is implemented.
- Physical validation (2026-12-09): After correcting the agent's Supabase URL to the API port (`54521`), approved enrollment completed authenticated check-in. Reopening the agent and signing in again produced a fresh authenticated check-in timestamp for the same workstation request, confirming credential reuse across an app restart under the same Windows profile. No incident command or device restriction was activated.
- Next: test explicit credential rotation and confirm the replacement credential checks in successfully. Keep incident restriction/release commands out of this slice. Third-party premises and one-time QR visitor/contractor access remain future scope.

### BOU-013 — Invite employees and associate their devices

- Roster corrections allow an assigned administrator to edit the name and work email of an active, unlinked employee assigned only to that workplace. Revoke a pending invitation before editing, then send a new invitation to the corrected address.
- Status: In progress
- Priority: P0
- Dependencies: BOU-010, BOU-011, BOU-012
- MVP decision: Start with email invitations from the web portal. Use the existing interface for functional testing and apply the Figma design in the later UX pass. In-person QR enrollment can be considered separately.
- First slice: An administrator assigned to the selected workplace can invite an employee from its roster. Acceptance requires control of the invited email address, grants employee membership for the intended organization and workplace only, and links the roster record once. Show invitation state separately from phone registration so managers can identify where onboarding stopped.
- Portal roster creation: Assigned admins can add a new employee by name and work email and send the invitation from the same form. Employee and workplace association are saved together. A send failure leaves the roster entry available for retry. Existing organization emails require review rather than automatic reassignment.
- Email send evidence: The invitation worker records Auth's send response and its timestamp for each attempt. The roster displays the latest invitation's send result and keeps it separate from acceptance or mailbox receipt. Transport failures without a definite response remain unknown.
- Pending invitation revocation: An assigned workplace admin can revoke a specific pending invitation from its roster row. The record retains the actor and timestamp, and the old link cannot link an account to the roster. Revocation leaves the employee record available for a new invitation and does not change an accepted membership.
- Invitation history: Assigned workplace admins can expand a roster row to see its last 20 invitation attempts, including earlier sends, replacements, expiries, acceptances, and revocations. The history response excludes invitation tokens and digests.
- Invitation acceptance preflight: The page checks a link before showing account setup and again before using its Auth token. The check returns only whether the roster invitation is pending and discloses no roster details. The authenticated acceptance transaction remains authoritative. Deploy the database migration before updating the portal.
- Verification: Exercise expired and replayed invitations, unauthorized cross-site actions, email mismatch, already-linked accounts, delivery failure and retry, and a successful acceptance followed by Android sign-in and device registration. Test with a deliverable synthetic mailbox before using employee addresses.
- Hosted validation: Demo Office admins created employees and sent invitations from the portal. Mailtrap captured new-account and existing-account emails. The roster retained send, failed-send, retry, acceptance, and revocation timestamps. A revoked link failed to enroll its recipient. An existing confirmed account accepted its invitation, signed in with its original password, and registered the Galaxy. Push delivery was outside these checks.
- Onboarding follow-up filter: The workplace roster can show active employees with an incomplete account link, no active Android registration, or missing or disabled notification permission evidence. The filter uses the last recorded evidence and does not infer current phone reachability.
- Follow-up actions: The filtered view shows one next action per employee, starting with invitation or account setup, then Android registration, then permission reporting. A failed send points to retry, and a stale report points to refreshing evidence on the phone.
- Invitation deadlines: The roster shows when a pending invitation expires and uses the expiry timestamp for expired invitations. The server determines invitation status when the roster loads or refreshes.
- Departure and device replacement: Preserve the employee record and historical incident rosters. Audit who made the change, when, the reason, and which access or registrations changed. Verify eligibility for future incident delivery after revocation and check the behavior during an active incident. For a lost phone, verify that the old session cannot silently register it again and that the employee can enroll a replacement through the approved recovery flow.
- Organization owners manage departure and Android recovery in the portal. The demo uses a distinct, explicitly provisioned owner membership. Lost-phone recovery blocks registration until an owner verifies identity, completes password reset and session revocation through the Auth recovery process, and records confirmation. The replacement phone must create a fresh session after that confirmation.
- Hosted access lifecycle tests: Resetting the registered Galaxy disabled one Android registration and blocked the existing session from enrolling again. Mailtrap recovery, password update, global sign-out, owner confirmation and fresh enrollment restored one active Android registration. Offboarding a synthetic employee without an active device preserved their employee row as inactive, removed their organization membership and recorded a departure audit event.
- Active-drill departure test: Employee 002 had one Android registration and an active Demo Office incident roster entry before the owner recorded departure. The hosted database showed no organization membership and no usable Android registration afterward, with one installation in the departure audit event. Employee 002 remained on the active roster with accountability follow-up and on the closed drill roster. The drill alert was queued before departure and stopped when the synthetic drill was aborted. Physical notification receipt was outside this check.
- Post-departure Android check: The user attempted to register the Galaxy again as Employee 002 and confirmed registration was blocked.
- Acceptance criteria:
  - An admin can create an employee account and issue an expiring, single-use email invitation or enrollment QR code.
  - The employee signs into Bouncer on their Android phone and the company Windows agent is securely associated with that employee through the account/enrollment flow.
  - One employee can have multiple authorized devices; device ownership, last-seen state, revoke/sign-out, replacement, and reassignment are explicit and auditable.
  - Enrollment tokens cannot be guessed, reused, or used across organizations; QR codes are treated as short-lived secrets and do not expose employee data.
  - Visitor/contractor quick registration is not implemented in the MVP, but participant categories can be added later without conflating a visitor with a full employee account.
  - Future scope may include one-time visitor/contractor access to a third-party or temporary site via a short-lived QR invitation. This must be separately designed with time-bounded scope, revocation, identity, audit, and site-policy ownership; a QR scan alone is not presence or safety evidence.
- Progress (2026-11-25): Added an authenticated Android employee phone registration foundation. A Supabase Auth identity can register its own Expo push token only when linked to one active employee record with employee membership and workplace association. Registration is idempotent, push tokens cannot be taken over by another employee, and explicit sign-out revokes the installation before clearing the local session. The phone uses SecureStore for the session and the server-side RPC derives employee/customer identity from `auth.uid()`. Database tests verify authorization, token ownership, idempotency, and revocation; app UI and client tests pass. This is local prototype enrollment only: admin invitation/provisioning, Windows association, incident delivery, device health, and physical-device validation remain outstanding.
- Validation (2026-11-28): User created a separate synthetic Supabase employee account, linked it to a Demo Office employee and confirmed that the Android app successfully registered the phone. This validates the local account-to-device path on the user's phone only; it does not validate incident delivery or production transport.
- Next: complete the notify → fetch instructions → acknowledge flow by wiring a safe lifecycle trigger, deploying the Edge Function with server secrets, then validating Expo delivery and receipt behavior. Keep the synthetic local incident server separate.

### BOU-014 — Warn admins about app installation and device health
- Status: In progress
- Android permission evidence: A registered Android app reports its app-level notification setting when the linked session opens or returns to the foreground. The roster shows the last reported setting and its server timestamp, or unknown when there is no report. The report does not change push eligibility or establish phone reachability. The permission check sends no location and does not read other apps' settings. Apply the migration before deploying the updated portal, and verify enabled, disabled, and restored permission on a new Android demo build.
- Permission freshness: The portal marks a permission report stale at 24 hours and includes the employee in onboarding follow-up even if the last report said enabled. It evaluates freshness on roster render and refresh, retains the last report and timestamp for context, and treats missing or future timestamps as unknown. This is an MVP follow-up threshold, with no effect on alert queuing.
- Priority: P1
- Dependencies: BOU-012, BOU-013, BOU-021
- Outcome: An admin can identify employee devices that are not operationally reachable and arrange reinstatement or another accountability method before an incident.
- Acceptance criteria:
  - The admin roster warns when a managed app installation is reported removed by a trusted device-management inventory source; the warning names its source and observation time.
  - When only check-in or push registration is stale/invalid, the UI says **Device/app status unknown or unreachable**, not **App uninstalled**. A stale or invalid push registration can have causes other than uninstall; offline devices must not be mislabeled.
  - Alerts are scoped to the correct employee/device/site, actionable, auditable, and clear after a fresh healthy check-in or admin disposition.
  - Select and validate an optional Android Enterprise/MDM inventory integration before claiming reliable uninstall detection. BYOD devices without managed inventory retain a best-effort stale/unreachable warning.
  - Monitoring notice and data use are reviewed; this health signal does not require continuous location.
- Progress: The assigned workplace roster shows Android push registration state and last recorded registration activity, with a manual refresh. Active registration leaves reachability unknown. The view requests no push tokens or location. Trusted uninstall detection and health alerts remain open.

## Milestone M2 — Presence and site setup

### BOU-020 — Configure site and assembly area
- Status: In progress
- Priority: P0
- Dependencies: BOU-010
- Acceptance criteria:
  - A user with the policy-publication permission can create/update and publish the site's versioned policy definitions; the MVP offers a fire evacuation policy only, while allowing more definitions to be added later.
  - The policy model can represent additional procedure definitions and site assembly points without changing the incident lifecycle, but no unvalidated procedure workflow is exposed in the MVP.
  - Other businesses sharing the premises can submit a policy-change request to the designated owner; request and publication are separately auditable.
  - Coordinates, units, validation limits, versioning, and change audit are explicit.
  - Policy change history is append-only and shows who published each version, when, and what changed; it does not retain draft keystrokes or unpublished drafts.
  - Invalid coordinates/radii and unauthorized edits are rejected and tested.
  - An incident uses a snapshot of the published policy version active at declaration time.
- Progress (2026-11-28): Added explicit policy publication metadata, immutable published versions, a site-scoped publication audit table, and a database RPC requiring both `can_publish_policies` and active workplace policy-owner assignment. Coordinates and radius are validated before publication. `/admin` now shows site policy state and lets only the designated publisher create a new version; the local editor currently supports one assembly point using manual coordinates. pgTAP covers publisher/role denial, invalid coordinates, immutable history, and audit creation. This does not yet include the maps integration or incident declaration/notification path.
- Next: have the user set up a separate synthetic policy owner and publish the Demo Office test procedure; then implement authenticated declaration using the active published version and push delivery to registered employee phones.

### BOU-021 — Record device check-in and freshness
- Status: In progress
- Priority: P0
- Dependencies: BOU-012
- Acceptance criteria:
  - The system records device check-in time and connection state.
  - Admins can distinguish recently connected, stale, and unknown devices.
  - A missed check-in never silently becomes proof that a device or employee is off-site.
- Progress: Assigned-site administrators can refresh approved Windows workstation records and see the latest authenticated check-in made with the current credential. Enrollment activity is excluded. After a successful authenticated check-in, the open Windows agent window attempts another roughly every 60 seconds with the protected installation credential. It retries temporary failures, stops on credential rejection or window close, and pauses for manual enrollment or credential rotation. The interval is a prototype default. The admin view still reports current connectivity as unknown, pending a validated stale threshold.
- Verified locally on 2026-12-13: a synthetic Demo Office enrollment was excluded while pending and showed no check-in after approval. The local Edge Function accepted the issued credential and the manager endpoint returned the same timestamp. A PowerShell harness using the real Windows enrollment client verified rotation, reuse by a newly constructed client with a disposable DPAPI store, and the later timestamp in the manager endpoint. The harness removed its local credential file after testing. The Avalonia window was outside this retest.
- The user confirmed that the last synthetic check-in appeared in the Demo Office admin workstation view.
- Periodic check-in verification: the Windows agent built and all 15 .NET tests passed. A live local harness used a shortened interval to verify recovery after one failed connection and cancellation.
- In the Avalonia window on 2026-12-13, the second authenticated check-in arrived 60.05 seconds after the previous one. While the isolated agent proxy was stopped, a full check-in cycle passed without updating the server timestamp. After the proxy was restored, the agent checked in automatically without another sign-in, leaving a 119.99-second gap between successful check-ins. Supabase and the admin page stayed online. This exercised loss of the agent's connection to the service on this Windows workstation.
- The workstation list now labels check-in freshness at refresh time using the browser clock. For the prototype, a successful check-in is recent for under three minutes and stale at three minutes or more. Missing, invalid, or future timestamps show unknown freshness. This threshold allows the observed one missed cycle and does not change incident or presence state.
- Live freshness retest: the signed-in manager client read a recent check-in 41 seconds old. After the agent's isolated service connection was stopped, the same timestamp was classified as stale at 184 seconds. After restoration, the Windows app checked in automatically and the manager client classified the newer timestamp as recent at two seconds old. Supabase and the admin page stayed online during the interruption.

### BOU-022 — Prompt registered devices to report site presence
- Status: Proposed
- Priority: P0
- Dependencies: BOU-021, BOU-020
- Acceptance criteria:
  - A registered device can respond that its user believes they are on-site, off-site, or cannot say.
  - The report includes timestamp, device identity, and source; user report is distinct from verified access event.
  - No response is shown as unknown/stale, not absent.
  - Admin views preserve reported status and its freshness rather than presenting it as certain physical presence.
  - If the customer has a supported managed Wi-Fi/network integration, a recent authenticated site-network association can be used as a device-presence signal. Store source, timestamp, site/AP-zone mapping, and freshness; do not treat an employee-reported SSID/BSSID, matching public IP, or stale association as verified presence.
  - A verified network association may be evaluated before GPS for device-site classification, but does not prove that the employee is physically with the device. Preserve GPS, network, access, and human-report signals independently and show conflicts; never suppress incident prompts or manual accountability based on any one signal.
  - The app requests required location permission and checks that device location services are enabled during setup; normal app features are unavailable until requirements are met. Physical door access is not part of the MVP.
  - This permission/setup requirement does not permit continuous background collection or routine upload of fine-grained coordinates. A location decision for entry/presence is local/on-demand where feasible; incident prompts are sent to every registered device regardless of location result.
  - If permission is revoked, location services are disabled, or a device check fails, app-based entry is unavailable and device/accountability state becomes unknown; a documented alternate entry process exists, and emergency egress is never restricted.
  - Open decision: Determine prompt timing, frequency, user friction, and privacy notice through customer discovery before implementation.

### BOU-024 — Enforce mobile location prerequisites for app features
- Status: Proposed
- Priority: P0
- Dependencies: BOU-012, BOU-020, BOU-040
- Acceptance criteria:
  - On supported mobile platforms, the app explains and requests the required location permission and verifies location services are enabled before making app features available.
  - If permission is denied/revoked or location services are off, the app clearly explains which normal app features are unavailable; any future app-based door entry also remains unavailable and uses the documented non-app entry fallback.
  - The incident-only experience remains available without location permission/services so an employee can read the active procedure and acknowledge; no location is fabricated or reported in that case.
  - The requirement does not start continuous location collection or transmit precise location outside a defined feature action or active incident.
  - Incident notification is attempted for all registered devices even when the app cannot run a perimeter check or location is unavailable.
  - Emergency egress and emergency release remain independent from Bouncer app permission/state.
  - Platform tests cover first-use permission, denial, later revocation, services disabled, app update/restart, and supported OS versions.
- Open validation: Confirm app-store policies, permission semantics, and technical feasibility on each selected platform before committing to a specific permission level.

### BOU-023 — Record access events and reconcile presence signals
- Status: Proposed
- Priority: P2
- Dependencies: BOU-054, BOU-021, BOU-022, BOU-024
- Scope: Deferred until a supported access-control integration is selected. Existing customer access-control remains authoritative for door credentials and physical egress.
- Acceptance criteria:
  - Access entry/exit events can be imported with source and timestamp when supported by the selected provider.
  - The presence view shows signal provenance and conflicting/stale reports.
  - Rules never silently discard conflicting evidence or claim certainty from an incomplete tap-in/tap-out record.

### BOU-025 — Validate managed Wi-Fi as a site-presence signal
- Status: Proposed
- Priority: P1
- Dependencies: BOU-010, BOU-012, BOU-020, BOU-022
- Scope: Discovery/prototype only until a target customer network and integration are selected.
- Acceptance criteria:
  - Compare app-observed current-network data with server-side evidence from a managed Wi-Fi controller, RADIUS, or equivalent authenticated infrastructure events.
  - Identify what can be reliably bound to an enrolled device, which site/AP zone it indicates, how quickly association/disassociation updates arrive, and how the signal can be spoofed, bridged, extended beyond premises, or become stale.
  - Document Android permission/API constraints, OS behavior, network-vendor coverage, customer setup burden, privacy notice, retention, and offline behavior.
  - Label the outcome **Device connected via site network**, not employee present/safe. Define freshness and conflict behavior; keep GPS, access, network, and human-report signals separate.
  - Do not collect raw Wi-Fi identifiers from personal devices until purpose, necessity, access, and retention are reviewed. Prefer server-side network events and a minimal derived site/network result where feasible.

## Milestone M3 — Incident lifecycle and accountability

### BOU-030 — Model evacuation incident state transitions
- Status: In progress
- Priority: P0
- Dependencies: BOU-001, BOU-010, BOU-020
- Acceptance criteria:
  - Incident states, allowed transitions, actors, timestamps, and immutable audit events are defined.
  - Each incident captures an immutable snapshot/reference to the published policy version and assembly configuration active at declaration; later policy changes cannot alter it.
  - Authorized admins can review a chronological history of consequential incident actions, including actor, time, action, prior/resulting state, and reasons for manual overrides or exceptions.
  - Corrections append a new audit event instead of modifying prior history; audit records exclude secrets and avoid duplicating precise location samples.
  - Duplicate declaration and repeated commands are idempotent; invalid or stale transitions are rejected.
  - Domain tests cover all transitions, forbidden transitions, concurrency, and duplicate requests.
- Progress (2026-11-28): Added the first authenticated Supabase declaration transition: site admin scope is checked server-side, the latest published policy is copied into an immutable incident snapshot, and an `incident_declared` event records actor, time, prior/new state, and policy version. Database tests cover site authorization, missing policy, duplicate active incident, event creation, and snapshot immutability. No notification, resolution/cancellation, or admin history UI is included yet; the RPC is intentionally not exposed from `/admin` until a safe lifecycle exists.

### BOU-031 — Declare an evacuation for a site
- Status: In progress
- Priority: P0
- Dependencies: BOU-011, BOU-030
- Acceptance criteria:
  - An authorized site manager can open the installed Android app and declare from a valid session after reviewing the site and current published procedure. This is required for the standalone demo.
  - An authorized site manager sees a clear confirmation of site and procedure before declaration.
  - Declaration creates an incident record and snapshots its relevant site/procedure configuration.
  - Unauthorized, duplicate, and invalid requests do not broadcast or mutate incident state.
  - Audit records identify actor, site, time, and incident.
- Progress (2026-12-15): `/admin` now exposes Supabase declaration separately from the local synthetic demo. An assigned site admin selects a published procedure, reviews the workplace, exact version, employee instructions, and every assembly-area configuration, then explicitly confirms. The authenticated client submits the reviewed version ID; a new database migration rejects declaration if that version is no longer current, avoiding a silent change between review and confirmation. The database still enforces site authorization, duplicate-active rejection, immutable procedure snapshot, roster creation, audit append, and transactional alert queueing. The page supports reason-required abort and resolution with explicit hazard clearance; the backend blocks resolution until every roster member has an accountable outcome. Queueing does not mean push delivery or employee receipt, and Windows restriction is not connected. Keep this flow to synthetic local testing until delivery, location, recovery, and operational safeguards are validated.

- Android implementation: **Incident management** uses a separate in-memory manager session, shows assigned workplaces, and confirms the exact published procedure through the same declaration RPC as the portal. The user confirmed mobile declaration on the test phone. The manager session stays available when that phone opens employee incident instructions. The panel offers roster refresh, reason-required manual outcomes, and guarded resolve or abort via the existing RPCs. The combined employee and manager flow still needs a device retest.

### BOU-032 — Deliver scoped incident commands to agents
- Status: In progress
- MVP reminder decision: the authenticated worker's initial alert and up to two follow-ups are sufficient. Acknowledgement suppresses later follow-ups across the employee's phones, and terminal incident state stops further incident alerts. Automated texts and calls are future discovery. Operator confirmed the follow-up drill on the Galaxy.
- Priority: P0
- Dependencies: BOU-012, BOU-030, BOU-031
- Acceptance criteria:
  - Only eligible enrolled devices for the incident's site receive the command.
  - The service tracks command queued/sent/acknowledged/failed or unknown state without calling queued delivery success.
  - Disconnected devices receive current incident state on reconnection without replaying stale commands incorrectly.
  - Integration tests cover site isolation, reconnect, duplicate, stale, and revoked-device cases.
- Progress (2026-12-01): Added a JWT-protected Edge Function, service-role-only claim/completion RPCs, short claim leases, per-outcome audit events, sanitized provider errors, and a generic incident-ID-only Expo payload. Terminal resolve/abort now queues an end notice to active phones on the incident roster, and the same sender can claim/send terminal notices. Expired or interrupted requests remain unknown and are not resent automatically. The admin page does not call the sender; provider receipts, automatic retry, and device-delivery guarantees are not included. Tests cover authorization, leases, idempotency, terminal routing, and uncertainty; no push was sent during implementation.
- Windows display prototype: The authenticated check-in can return the active incident instructions for approved workplaces on the same enrollment. The open agent window displays those instructions and identifies its last verified instructions when connectivity is unknown. A newer verified empty snapshot clears them. The protocol is a read-only snapshot and issues no restriction or release commands. Local database tests cover site scope and resolution; the client tests cover reconnect, empty snapshots, and older responses.
- Windows display test on 2026-12-13: the user saw the authenticated Demo Office drill instructions at the top of the running Windows app. The drill was resolved while the agent's isolated service connection was down, and no check-in reached Supabase during a full cycle. After the connection was restored, the agent checked in automatically, the service returned an empty active-incident snapshot, and the user confirmed that the banner disappeared. The test did not independently verify the offline status text.

### BOU-033 — Show incident prompt and collect employee acknowledgement
- Status: In progress
- Priority: P0
- Dependencies: BOU-032
- Acceptance criteria:
  - The employee prompt clearly states incident type, required action, and acknowledgement action.
  - Acknowledgement is associated with employee, device, incident, and timestamp.
  - Acknowledgement succeeds independently of location permission; the server records location availability separately and the roster can show “Acknowledged — location unavailable.”
  - Duplicate acknowledgement is safe; delayed acknowledgement is recorded with its actual time and current incident state.
  - UI tests/manual checks cover accessibility, multiple displays, dismissal/restart behavior, and unavailable service states.
  - Progress (2026-11-30): Added an authenticated employee-only active incident retrieval RPC and an idempotent acknowledgement RPC. Incident declaration snapshots all active site employees into the roster with presence `manual_check` and safety `unconfirmed`; this is not a claim they are on-site. The retrieval RPC exposes only the signed-in employee's active incident instructions and assembly configuration. Acknowledgement requires an active registered employee phone, stores its installation ID and timestamp in one audit event, and does not require or transmit location. The app restores the linked employee session, checks for active Supabase incidents at launch/foreground, shows instructions, and waits for an explicit acknowledgement tap. It does not collect location or expose local Report safe controls for Supabase incidents because those APIs are not implemented yet. Multiple active incidents are shown for explicit employee selection. At that point, five SQL test files (70 pgTAP assertions) and 49 mobile tests passed. BOU-032 has since added the backend push sender foundation; the local screen also continues to find incidents through app launch/foreground polling. The local synthetic flow remains separate.

### BOU-034 — Show accountability roster and unreachable state
- Status: In progress
- Priority: P0
- Dependencies: BOU-021, BOU-022, BOU-033
- Acceptance criteria:
  - The manager can see each person believed to be present, presence evidence/freshness, notification state, acknowledgement, and location state separately.
  - Missing, unreachable, and unknown are distinct from safe or absent.
  - Acknowledged employees with unavailable/revoked location permission are distinct from unacknowledged/unreachable employees, and their location state is explicit.
  - Acknowledgement without location is not displayed as assembly-point arrival or protocol completion; the roster indicates the next accountability action required by the procedure.
  - Filters and summary counts agree with the roster and do not hide exceptions.
- Progress: The assigned-site admin page shows the Supabase incident roster with each employee's acknowledgement and accountability outcome, their timestamps, and a follow-up count. It also shows phone alert and end-notice outcomes using the latest attempt for each phone. Expo acceptance is displayed with phone receipt unknown. Presence evidence and location availability still need their own views.
- The incident roster defaults to showing all employees and can filter for accountability follow-up, missing acknowledgement, or manager exceptions. Summary totals describe the full roster, while a separate count shows how many employees match the current filter.

### BOU-035 — Record manual accountability and exceptions
- Status: In progress
- Priority: P0
- Dependencies: BOU-034
- Acceptance criteria:
  - Authorized manager can record an allowed manual status with reason and timestamp.
  - The system records who made/changed it and retains prior values in the audit trail.
  - Manual status is visually distinct from device acknowledgement or location evidence.
  - Unauthorized edits and invalid status changes are rejected and tested.
- Progress (2026-12-01): Added backend-only manager outcomes for “manager marked safe” and reasoned “manager exception”. Every change records actor, old/new state, and reason; repeat selections are idempotent. Employee Report safe has not yet been connected to this Supabase roster, and no manager UI is exposed.
- The assigned-site admin page now supports recording or updating a manual outcome with a required reason on active Supabase incidents through the existing audited RPC. Historical rosters display their saved outcomes. The control affects accountability only and does not resolve an incident or submit location evidence.
- The synthetic browser retest on 2026-12-13 recorded a manager exception and then updated the same employee to manager marked safe. Both audit events retained their old and new states, actor, reason, and timestamp. The roster showed the latest manager outcome while the employee acknowledgement count stayed at one of four. The drill was then resolved through the authenticated backend.
- The signed-in admin view now shows the selected incident's declaration, employee acknowledgements, manager outcome changes, and terminal transitions. It reads site-scoped audit rows and selects only the fields needed for this view. The browser shows the signed-in manager's email for their own events, employee names for employee acknowledgements where available, and recorded account IDs for other managers.
- The incident timeline includes initial phone alerts and end notices. Queue timestamps come from recorded audit events or the original delivery row when an older queue entry has no separate event. The timeline distinguishes provider acceptance, rejection, stopped sends, and unknown outcomes from employee acknowledgement. Reading the timeline does not send notifications or rewrite history.

## Milestone M4 — Incident-scoped location and resolution

### BOU-040 — Define location privacy and retention behavior
- Status: In progress
- Product direction agreed for the synthetic MVP in the [Report safe privacy design](REPORT-SAFE-PRIVACY.md). Hosted logging and retention validation remain prerequisites for real employee location.
- Priority: P0
- Dependencies: BOU-002
- Acceptance criteria:
  - Product decision specifies employee notice, visibility, purpose, retention period, deletion path, and administrative access for precise location and derived status.
  - Collection begins only for an active incident and ends on resolution/cancellation or other explicitly defined terminal state.
  - Product language does not imply collection outside the declared scope.
- Gate: Do not implement production location retention until this story is resolved.

### BOU-041 — Collect intermittent location reports during active incident
- Status: Proposed
- Priority: P0
- Dependencies: BOU-012, BOU-030, BOU-040
- Acceptance criteria:
  - During an active incident, a permitted employee device can send reports targeted at approximately five-second intervals when platform permissions and connectivity allow.
  - No reports are collected outside an active incident; resolution stops further collection promptly.
  - Reports carry timestamp and horizontal accuracy where available; missing permission, stale report, and unavailable fix are explicit states.
  - If an employee is initially reported on-site and later location reports stop, preserve their incident presence/accountability status and change only the location freshness state to stale/unavailable after a configurable threshold; never silently mark them off-site, at the assembly point, or resolved.
  - The stale-location threshold is based on the target interval and measured platform behavior. A candidate such as three missed report intervals may be evaluated during device testing, not treated as a final product constant.
  - The admin roster clearly prompts manual follow-up when an on-site employee's location becomes stale. Any laptop location appears as a separate secondary device signal and does not replace the phone-derived employee location.
  - If a company laptop reports location while its associated phone is unreachable, show it as a separate device signal that may inform manual investigation; do not use it alone to conclude the employee's location or presence.
  - Tests use injected clock/location sources and cover throttling, duplicates, stale/out-of-order reports, permission denial, and incident termination.

### BOU-042 — Calculate reported assembly-area proximity
- Status: Proposed
- Priority: P0
- Dependencies: BOU-020, BOU-041
- Acceptance criteria:
  - The system reports whether a sufficiently fresh fix is within the configured radius, while showing the fix's accuracy and age.
  - Boundary, missing, stale, inaccurate, and out-of-order reports produce deterministic, tested outcomes.
  - UI wording communicates a location signal, not proof of physical safety.

### BOU-043 — Resolve incident with audit and exceptions
- Status: In progress
- Priority: P0
- Dependencies: BOU-034, BOU-035, BOU-042
- Acceptance criteria:
  - Resolution is blocked while required accountability is unresolved unless an authorized manager records a reasoned exception under the approved policy.
  - Resolution records actor, time, roster/status summary, exceptions, and incident configuration.
  - Resolution ends location collection and sends a scoped end-state to connected/reconnecting clients.
  - Tests cover normal resolution, unresolved roster, exception authorization/audit, duplicate resolution, and disconnection.
- Progress (2026-12-01): Added an authenticated site-admin RPC for audited resolve/abort transitions. Resolution requires a manager-accountability outcome for every roster entry plus a separate explicit hazard-clear decision and reason. Abort is separate, reasoned, and does not require hazard clearance. Terminal transitions stop queued incident alerts, mark already-sending alerts unknown, queue end notices to active roster phones, and append audit events. The Android app clears the incident after opening a terminal notice and confirming through the authenticated active-incident endpoint that it has ended. This remains backend-only: the admin flow does not invoke the sender automatically, terminal notices have not been exercised with Expo/on device, disconnected clients receive no guaranteed shutdown signal, Windows restriction release is not implemented, and employees still lack a Supabase Report safe path. Do not expose the controls until those paths are addressed.
- Progress (2026-12-15): The authenticated `/admin` flow now calls the guarded terminal RPCs. Managers can abort with a reason or resolve only after every roster member has an accountable outcome and they separately confirm hazard clearance. The page refreshes roster/audit state after the transition and says end notices are queued without claiming receipt. The worker must still be running to attempt sends; Supabase location/Report safe and Windows release remain unimplemented. This is still synthetic local testing only.

## Deferred discovery — physical access integration

### BOU-054 — Research door access integration options
- Status: Proposed
- Priority: P2
- Scope: Discovery only; physical door credentialing/unlock is excluded from the initial MVP.
- Acceptance criteria:
  - Identify at least one target access-control provider and determine supported APIs/SDKs, partner approval/NDA requirements, credential issuance model, entry-event availability, sandbox/hardware needs, fees, and emergency egress behavior.
  - Compare app-owned credentials with integrating/deep-linking to an existing provider app; document what Bouncer can safely own versus what remains with the access-control system.
  - Produce a recommendation and a separate implementation backlog only after a customer/site and vendor integration path are confirmed.
- Preliminary research: Alta Open (Avigilon Alta Access) uses phone capabilities including BLE, Wi-Fi/LTE, and location for access; official app listing says it works with Alta Access systems. Avigilon provides an integration/technology partner path, but public findings do not establish whether Bouncer can embed the mobile credential or the exact partner/SDK terms. Validate directly with the vendor before depending on it. [Alta Open app listing](https://play.google.com/store/apps/details?id=com.openpath.mobile), [Avigilon Technology Partner Program](https://www.avigilon.com/technology-partner-program), [Alta Access documentation library](https://docs.avigilon.com/bundle).

## Milestone M5 — Windows device behavior and operational readiness

### BOU-050 — Define company laptop restriction and recovery contract
- Status: In progress
- Priority: P0
- Dependencies: BOU-001, BOU-002
- Acceptance criteria:
  - Supported Windows versions, company management assumptions, exact restriction behavior, administrator bypass, recovery, crash/restart behavior, and remote-management interaction are documented.
  - User, admin, and support recovery paths are reviewed before enforcement implementation.
  - Prototype overlay is not described as an OS-level secure lock unless validated as such.
- Progress (2026-12-01): Inspection found the Avalonia agent launches a topmost overlay at startup, hides its main window, and has no authenticated service connection or recovery UI. `Bouncer.Control` had an unauthenticated `/lock` endpoint and SignalR command method; both were unused by the agent and have been removed. An automated local HTTP check now verifies the old command/hub surfaces return 404. The overlay remains a feasibility prototype and must not be deployed to employee devices. Supported Windows/management baselines, recovery/bypass behavior, crash/restart semantics, and exact restriction guarantees remain open.
- Contract draft: [Windows Restriction and Recovery Contract](WINDOWS-RESTRICTION-RECOVERY-CONTRACT.md) defines the restriction, release, offline, restart, audit, and local recovery behaviors. Decisions: MVP restriction is a best-effort fullscreen overlay; managed-device recovery authority is authorized local IT/endpoint management; during service loss keep last authenticated instructions visible until authenticated release or authorized local recovery (review with pilot IT before deployment). Supported baseline and organization-specific recovery implementation remain open. Local test showed Task Manager behind the overlay but Alt+Tab allowed exit; it is not installed as a service or configured for auto-start.
- Baseline finding (2026-12-01): Proposed production support is currently serviced Windows 11 on company-managed devices. The development host is Windows 10 Pro 22H2, which Microsoft lists as reaching end of support on 2025-10-14; it remains usable for prototype tests but is not evidence for a production Windows support promise. Pilot IT must confirm exact editions/builds and management/recovery setup.

- Progress (2026-12-13): Documented and exercised local IT recovery on the synthetic Windows 11 Home 25H2 display-only agent. Elevated PowerShell stopped the verified agent while its isolated service endpoint was unreachable. Windows Application events recorded the attempt and outcome, and the proxy was restored. Managed-device access and role separation, restart or supervisor behavior, and server audit reconciliation still require validation. See [the recovery procedure and test record](WINDOWS-RESTRICTION-RECOVERY-CONTRACT.md#offline-recovery-procedure).

### BOU-051 — Implement incident restriction state in Windows agent
- Status: Proposed
- Priority: P0
- Dependencies: BOU-032, BOU-050
- Acceptance criteria:
  - Agent reflects authenticated current incident state and can recover state after restart/reconnect.
  - Restriction begins and ends only on valid scoped state transitions.
  - The authorized recovery mechanism is tested, logged, and cannot be invoked by an ordinary unauthorized user.
  - Platform tests/manual validation cover multiple monitors, display scaling, sleep/resume, process restart, network loss, and accessibility needs.

### BOU-052 — Build an operational failure and support playbook
- Status: In progress
- Draft: [Incident operations playbook](INCIDENT-OPERATIONS-PLAYBOOK.md) maps current Android, portal, and Windows evidence to operator actions and defines a synthetic tabletop rehearsal. Run the combined rehearsal before closing the story.
- Priority: P1
- Dependencies: BOU-032, BOU-034, BOU-050
- Acceptance criteria:
  - Playbook covers service outage, notification failure, disconnected agent, unreachable employee, lost device, inaccurate location, emergency override, and post-incident review.
  - Admin UI states what manual action is needed and does not imply unsupported delivery or safety guarantees.
  - Support escalation and event records preserve necessary diagnostics without secrets or excessive personal data.

### BOU-053 — Pilot readiness review
- Status: Proposed
- Priority: P1
- Dependencies: M0-M5 P0 stories
- Acceptance criteria:
  - A staged pilot checklist covers security review, privacy review, Windows compatibility, restore/recovery, monitoring, backups, incident exercises, and customer training.
  - A tabletop exercise includes normal evacuation, unreachable person, stale presence, offline laptop, GPS failure, and administrator error.
  - Known gaps and pilot limitations are documented and accepted by the product owner before real deployment.

## Backlog refinement questions

Resolve these in discovery before their dependent stories become Ready:

1. Which access-control provider is the best first integration target after the deferred BOU-054 research?
2. What company-managed laptop management baseline is assumed (for example, centrally managed Windows devices)?
3. Which identity provider and account lifecycle should the first customer use?
4. What should a confidently off-site phone's employee see after the broadcast incident prompt, and should the prompt be dismissible without acknowledgement?
5. What freshness threshold should turn a phone's last location into “stale” and trigger manual follow-up, based on real Android behavior and network testing?
6. How should an employee be classified if their phone never reports but the associated laptop reports from the site or from elsewhere?
7. What evidence and human decision are sufficient to resolve an incident when an employee/device cannot be reached?
8. Which supported Windows management/lock mechanism meets the required restriction and recovery contract?

Product decisions already made: MVP is fire evacuation only with versioned, extensible policy definitions; Android employee/admin app and Windows company agent are initial targets; incident prompts are attempted for every registered employee phone even when location is unknown; the phone is the primary employee-presence signal and company-device location is secondary evidence; an employee can acknowledge without location; location services and permission gate normal app features; one designated policy owner publishes the active policy; visitors/contractors are future scope; and physical door credentialing is deferred. Platform, privacy, access-control, and life-safety details still require validation before implementation.

## Current Windows enrollment status (2026-12-08)

BOU-012 also has code for per-installation credentials issued after site approval, one-way hash storage, employee self-revocation, current-user DPAPI storage, and authenticated service check-in. The local migration and all 11 SQL test files (160 pgTAP assertions) pass. Five Edge handler tests and the focused .NET suite pass; the DPAPI-focused tests pass under the signed-in Windows profile, and the Windows agent builds. Physical validation on 2026-12-09 confirmed check-in after enrollment and credential reuse after restarting the agent. The endpoint is not deployed and has no production rate limiting. Admin credential revocation UI, periodic check-in, command transport, and incident lifecycle integration remain future work. No incident commands or overlay activation are enabled by this slice.

## Automatic Android incident push dispatch (2026-12-11)

BOU-032 and BOU-043 now have a server-side worker that drains initial alerts and end notices from the authenticated Supabase incident outbox. Sending requires the worker process and explicit server credentials. Expired sending leases become audited unknown outcomes. The authenticated Supabase manager page supports declaration, manual accountability, and audited resolve/abort. See the [local worker and verification instructions](../supabase/README.md#automatic-incident-push-worker).

Database verification on 2026-12-11 applied all 21 migrations in a disposable embedded PostgreSQL database with synthetic Supabase roles and an Auth identity stub. The push dispatch and incident lifecycle SQL files passed 61 assertions using equivalent SQL assertions. Coverage includes acknowledgement without recording location, manual accountability, hazard-clear resolution, automatic end-notice claims, and the employee's next active-incident lookup when the notice was missed. Local Supabase gateway, Expo delivery, and Android device behavior still need the physical exercise.

The local Supabase CLI subsequently applied the migrations and loaded synthetic seed data. On 2026-12-15, the local stack applied the current additive migration without resetting data; `npx.cmd --yes supabase@latest test db` passed all 184 pgTAP assertions across 11 files. Live Expo delivery and Android reconciliation remain separate device checks.

The connected Galaxy S20 FE received both the authenticated initial alert and end notice in a synthetic online drill on 2026-12-13. Supabase recorded the employee acknowledgement, rejected resolution before roster accountability and without explicit hazard clearance, and resolved after both requirements were met. The user confirmed the incident cleared on the phone. The admin page now shows recent Supabase incident statuses for the selected assigned site in a read-only view. The local demo retains its own manifest.

## Supabase incident declaration UI (2026-12-15)

BOU-031 now has an authenticated `/admin` declaration path. The assigned site admin chooses a published policy and reviews its site, exact version, instructions, and assembly areas before confirmation. The RPC now requires the expected protocol-version ID and rejects stale confirmation while serializing with publication. Declaration still snapshots the site roster as accountability scope, records the actor and policy version, and queues registered phone alerts. It does not establish who is physically present, guarantee push receipt, or activate Windows restriction. The existing local synthetic controls remain visibly separate. The same-day local migration and full 184-assertion pgTAP suite passed; the browser interaction and live phone alert path still need a user exercise.

On the second drill, the employee acknowledged before disconnecting USB and enabling airplane mode. The manager resolved the synthetic incident while USB was disconnected. After reconnecting USB with airplane mode on and Wi-Fi off, the Galaxy reached Supabase, reopened via Metro, and showed the employee still linked with no active drill before any end notice was opened. This verifies recovery on fresh app launch over USB. Foreground-only reconciliation without a restart was not exercised in this run.

## Project status snapshot (2026-12-01)

As of 2026-12-01, BOU-010's local domain model and tests are Done; BOU-011 remains In progress with authenticated admin reads and backend declaration, but no exposed incident controls; BOU-012 now has authenticated Windows workstation registration, pending per-site enrollment requests, audited site-admin approve/reject RPCs, local `/admin` review controls, and a Windows employee sign-in/request UI. Credentialing, duplicate-request idempotency, review-status refresh, command transport, and incident delivery remain unimplemented; an approved installation still cannot receive commands. BOU-032 has server-only Expo dispatch for incident and terminal notices, BOU-013 has authenticated Android employee-device linking validated on the user's phone; BOU-020 is In progress with a policy-owner publication boundary and one-point manual-coordinate editor. BOU-033 has employee-only active incident retrieval, explicit phone-bound acknowledgement, and a Supabase incident screen that checks on app launch/foreground. BOU-035/043 have backend-only audited accountability and guarded terminal transitions. All nine SQL test files (137 pgTAP assertions) and all 61 mobile tests passed in the earlier database/mobile slices; four focused Windows enrollment client tests pass after the current change. The Edge Function has not been deployed or exercised against Expo. Earlier device checks validated local prototype notification behavior, direct incident opening, Report safe, and one Android background-location/resolution scenario. These are local prototype results only: provider delivery has not been exercised against Expo; Supabase location/Report safe, automatic terminal notification dispatch, Windows release, broader device coverage, and production reliability evidence are not yet present. Incident controls remain out of the manager UI until delivery, accountability, and end-to-end terminal behavior are connected. Physical access integration remains deferred to BOU-054.

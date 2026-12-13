# Android mobile feasibility spike

## Goal

Validate whether a React Native-based Android app can support the MVP's notification, acknowledgement, local perimeter check, and incident-only location needs. This is a time-boxed technical investigation, not production functionality. Keep spike code isolated from `Bouncer.Agent` and `Bouncer.Control`; promote only reviewed, tested parts later.

## MVP assumptions under test

- Android is the first phone platform; the company-device agent remains Windows.
- A phone is the primary device signal for estimating employee presence. Company-device location is secondary evidence and never overrides the phone.
- Every registered employee phone is sent an incident prompt even if location is unavailable.
- The employee can read the incident-only instructions and acknowledge without location permission.
- Before acknowledgement, a phone may compute a local site-perimeter result and send only a derived classification; it must not upload raw coordinates.
- Fine-grained coordinates are reported only after acknowledgement during an active incident, targeting about five seconds when Android permits.
- If reports stop after an initial on-site result, preserve the incident presence state, mark location stale after a measured/configurable freshness window, and request manual follow-up. Never infer off-site or safety from silence.

## Environment discovered

- A bundled Node.js 24.19.0 runtime is available and was used for Expo, TypeScript, Jest, and ESLint commands. The shell's default Node.js 20.19.0 is below the React Native 0.88 engine requirement; Expo's npm subprocesses still emitted engine warnings.
- .NET SDK 10.0.100, Java 26, and Android SDK components are installed. Expo SDK 58 currently selects Android compile SDK 37.
- ADB starts with host access, but `adb devices -l` reported no attached Android device. The only installed emulator system image found was Android R; no usable running AVD was available.
- `expo prebuild --platform android --no-install` generated the native project.
- Native `assembleDebug` reached SDK configuration but failed while the Android SDK manager extracted Platform 37 with `FileAlreadyExistsException` in its temporary unzip directory. No APK was produced; this is an environment/tooling blocker that must be cleared before runtime testing.

## Test protocol

Run the cases on the Android emulator and the user's Android phone. Record exact Android version, device model, app build, permission settings, battery optimization state, network, timestamps, and observed result. Do not treat emulator success as evidence of physical-device reliability.

| Case | Setup/action | Evidence to record | Pass condition |
|---|---|---|---|
| Permission onboarding | Fresh install; allow location; disable/re-enable device location services; revoke app permission in Settings | Permission/service states, app behavior, user explanation | Normal features gate as specified; incident-only route remains accessible |
| Permission denied | Fresh install; deny location permission | Notification and incident-only behavior | Employee can read instructions and acknowledge; no coordinates are created or uploaded |
| Local perimeter check | Set the current location as a synthetic test site, then check current location | Device-side result, accuracy/age, network capture when a backend exists | Only derived in/out/unknown may leave the device before acknowledgement; raw coordinates stay local |
| Prompt foreground | Trigger test incident with app open | Arrival time, display, interaction, acknowledgement | Incident prompt is actionable and acknowledgement is recorded |
| Prompt background/locked | Trigger with app backgrounded and screen locked | Delivery/display time, sound/visibility, unlock requirements | Observed behavior is recorded; no guarantee is inferred from dispatch |
| Process stopped/restarted | Force-stop or terminate according to platform controls, then trigger/reopen | Whether push displays, whether app executes, reconnect state | Failure/limitation is documented and state reconciles safely on reopen |
| Location after acknowledgement | Acknowledge, then walk a known route while app is foregrounded/backgrounded | Timestamps, accuracy, battery, interval distribution | Reports begin only after acknowledgement and stop after incident end; measured limits are recorded |
| Missing later reports | Acknowledge while on-site, then remove location permission, disable services, or cut network | Roster state transition and stale timer | Presence remains on-site evidence; location becomes stale/unavailable and prompts manual follow-up |
| Network interruption | Drop connectivity during prompt, acknowledgement, and location reporting | Queued/retry behavior, timestamps, duplicates | No event is presented as delivered/acknowledged until received; retries are idempotent |

## Implementation approach

- First get an Expo development build installed; Expo Go is not sufficient evidence for native background-location behavior.
- Keep location and notification capability calls behind small typed adapters so React UI and incident rules do not depend directly on Expo APIs.
- Keep test-site coordinates and test accounts synthetic. Do not use real employee data or retain real movement traces.
- A local notification is not equivalent to a remote push. Record which cases use local notification versus an actual push sent through the intended delivery path.
- For any production-intended behavior, use TDD: write deterministic tests for permission-state mapping, incident event handling, freshness/stale transitions, and acknowledgement before implementing that behavior.

## Spike implementation and verification (2026-10-18)

- Added an Expo/React Native app under `bouncer-mobile-spike/` with a readiness/perimeter screen and an incident-only fire acknowledgement screen. Acknowledgement is available without location permission and is stored locally for this spike.
- The local perimeter check calculates distance and uncertainty on-device and displays only `on_site`, `off_site`, or `unknown`. The test-site coordinates are held in memory and no backend or coordinate upload exists.
- After acknowledgement, an Expo background-location task requests Android background permission and asks for updates at a five-second interval. It deliberately discards latitude/longitude and stores only report timestamp, accuracy, and count in local app storage. This tests lifecycle/cadence metadata only; it does not send a report to an admin device or server.
- Added a local notification test scheduled ten seconds ahead. Remote push delivery, app-terminated delivery, incoming-call style presentation, server acknowledgement, map/admin panel, and Windows softlock integration remain unimplemented.
- Android's full-screen-intent permission is designed for extremely high-priority calling/alarm notifications. For apps targeting Android 14+, eligible uses are limited to apps providing calling and alarms; Google Play may revoke the default permission for apps outside that profile. Bouncer must not rely on an incoming-call-style full-screen alert as its normal incident-notification path. Validate high-priority heads-up notifications and a separately reviewed escalation path. See [Android 14 secure full-screen intent changes](https://developer.android.com/about/versions/14/behavior-changes-14#secure-full-screen-intent-notifications) and [Notification.Builder.setFullScreenIntent](https://developer.android.com/reference/android/app/Notification.Builder#setFullScreenIntent(android.app.PendingIntent,boolean)).
- Android background location is subject to OS/vendor behavior; Expo documents that Android background location stops if the app is terminated and does not automatically restart for a location/geofence event. Therefore the five-second interval is a request, not a delivery guarantee. See [Expo Location SDK 58 documentation](https://docs.expo.dev/versions/v58.0.0/sdk/location/).
- Verification passed: `tsc --noEmit`; Jest (12 tests); ESLint (direct ESLint CLI under Node 24); `expo config --type public`; and `expo export --platform android` (bundle succeeded).
- Native build attempted: `gradlew -p android assembleDebug`; failed during Android SDK Platform 37 installation with a duplicate file in the SDK manager's temporary extraction directory. No Android runtime cases have passed because no APK/device was available.
- `expo lint` auto-configuration was attempted. It first hit an npm peer conflict (`react-dom` 19.3.1 against React 19.3.0); adding SDK-compatible `react-dom` 19.3.0 resolved package installation. The `expo lint` wrapper then launched the machine's Node 20 and failed on a host filesystem permission error, so the equivalent ESLint CLI was run with bundled Node 24 and passed.
- The generated Expo project reported 53 npm audit findings after lint tooling installation (25 moderate, 28 high). No automatic audit fix was run; assess dependency advisories separately before production use.

## Results log

### Status update — 2026-11-03

- The tracked repository contains `bouncer-mobile-spike/incidentState.ts`, `locationPolicy.ts`, their Jest tests, and `locationTask.ts`. The fuller Expo Router screens currently being built are in the separate `D:\bouncer-mobile-spike` directory; that directory is not yet integrated as the canonical app. The tracked `mobile/` package is a separate Expo push demo with its own local in-memory server and manager page. Do not treat these as one connected implementation.
- The separate spike's `app.json` includes the `expo-build-properties` plugin, and the package is installed, but the plugin currently has no explicit `cmakeVersion` configuration. The Android SDK has CMake 3.22.1 and 3.31.6 installed.
- Latest Release build attempt still selected CMake 3.22.1/Ninja and failed because a generated C++ object path exceeded Windows' 260-character filename limit. A subsequent attempt to select CMake 3.31.6 with a Gradle `-Pandroid.cmakeVersion` property stopped earlier with `No such property: libraryVariants for class: java.lang.String` in `expo-constants` Gradle configuration. The relationship between that property and the error has not been proven; do not repeat this unvalidated override. Configure CMake through `expo-build-properties`, regenerate the native project, and retry without the `-P` property.
- The separate spike's documented 12 Jest tests, `tsc --noEmit`, direct ESLint CLI, `expo config --type public`, and `expo export --platform android` passed. These checks do not establish native build success, remote push, or device behavior.
- The tracked `mobile/` package has a remote-push test guide, but no completed device matrix or evidence of the required scenarios is recorded here. A development APK was installed on the user's phone, but QR scanner/app launch problems prevented successful scenario validation.

That status was accurate as of 2026-11-03. Subsequent physical-device results are recorded below; do not treat this feasibility spike as complete until the remaining acceptance cases and platform evidence are reviewed.

### Physical-device results — 2026-11-07

Test context: tracked `mobile/` Expo development app on the user's Android phone, connected to the local in-memory API using USB ADB reverse. The phone model, Android version, app build identifier, notification/channel settings, and battery optimization state were not captured and should be recorded in a follow-up run.

- **Report safe — accepted:** The user confirmed the location-based report works when the device location is inside the configured assembly area. This validates one foreground, tap-triggered location request and API submission only; it does not validate periodic/background reporting.
- **Report safe — outside area:** The app reported that the user was outside the designated area and the admin manifest showed follow-up. The report was not marked safe.
- **Location services disabled:** The app prompted the user to enable location services. Declining left the employee in follow-up, while the admin roster continued to show the employee as acknowledged. This confirms acknowledgement and location outcome remained separate in this scenario.
- **Remote push — background/closed app:** The notification appeared while the app was backgrounded and when the user described it as closed. Tapping it opened the incident experience, but the local server connection had not been restored; the acknowledgement request therefore failed. The exact app termination action (for example, swipe-away versus Android force-stop) was not recorded, so this does not establish behavior after force-stop.
- **Remote push — screen locked:** The notification appeared on the lock screen, but it did not wake the display. This only characterizes the current prototype's standard push/channel configuration; it does not establish the strongest feasible alert experience.
- **Assembly-area coordinate source:** The admin used **Get device coords** on a PC, which derives a coarse location from its local network and returned a point about 100 m from the user's actual location. This was expected for that source and is not evidence that the phone GPS is inaccurate. The intended product setup is a fixed assembly point selected on a map and stored independently of the admin device's current location. Map-provider selection, pin placement, and coordinate persistence remain unimplemented and need separate validation.

### Follow-up from physical-device results

1. **Implemented 2026-11-09; physical-device re-test pending:** the development app stores the configured API address and push token with Expo SecureStore, restores them before registering notification-response handlers, labels acknowledgements confirmed only after an HTTP success, and leaves instructions visible with a retry action when acknowledgement is unconfirmed. It does not request location until the server confirms acknowledgement. The installed development APK must be rebuilt because SecureStore adds a native module; repeat the cold-start scenario after installing that build.
2. Repeat remote-push tests with app foregrounded, backgrounded, screen locked, swiped away, and explicitly force-stopped as separate cases. Record the exact Android version, device model, build, notification settings, battery settings, and observed timestamps.
3. Investigate stronger notification delivery options. Validate a high-importance Android channel with sound, vibration, and heads-up presentation, along with user-controlled lock-screen and Do Not Disturb behavior. Research phone/SMS as separate escalation channels. Android full-screen intents are restricted for apps targeting Android 14+ to calling/alarm use cases, so do not assume Bouncer can use them as its default incident alert. A normal push alone cannot be claimed to wake the display or reliably capture attention; operational alarms and manual follow-up remain necessary.
4. Build or integrate a test harness for incident-scoped background location before evaluating the five-second target. The currently tested `mobile/` app only obtains a one-time fix on incident open or when **Report safe** is tapped. The separate spike's background task stores local timestamp/accuracy/count metadata only and does not send location to the API or admin.
5. Add an end-to-end server/manifest test for an accuracy circle overlapping the assembly boundary; the existing unit test covers the geofence decision but not propagation through the API and admin display.

These results are prototype evidence from one device and local development infrastructure. They do not establish reliable notification delivery, background location cadence, or emergency suitability.

### Cold-start fix implementation — 2026-11-09

- Added SecureStore-backed persistence for the development API base address and Expo push token. Notification-response handling waits for the stored session to load so a cold-start tap can use the same server URL and registered device identity.
- The incident screen distinguishes **Acknowledged** (server HTTP success) from pending or unconfirmed. If acknowledgement cannot be confirmed, the response instructions remain visible, location is not requested, and the employee can retry acknowledgement.
- Test-first coverage was added for saved-session restoration, configured URL fallback, missing device identity, server acceptance, HTTP rejection, and network failure.
- Verification passed: `npm test` (11 tests), `tsc --noEmit`, `npm run lint`, `npx expo config --type public`, and `npx expo export --platform android`. No rebuilt APK or physical cold-start re-test has been completed yet.
- SecureStore dependency output reported 17 npm audit findings (1 low, 14 moderate, 2 high). No automatic audit fix was applied; review dependency advisories separately.

### Notification display re-test — 2026-11-09

- The user rechecked notifications while Bouncer was backgrounded and while the phone was locked. The notification appeared as intended in both states.
- When the phone was locked, the display stayed off. The lock-screen check does not establish screen wake or sound/vibration behavior. Cold-start tap-through and server acknowledgement were checked separately below.
- **Cold launch/tap-through — passed for the tested closure mode:** The user confirmed that after closing Bouncer, tapping the notification opened the incident and the acknowledgement was reflected on the admin roster. This validates restored connection/device setup for that test; it does not establish force-stop behavior because the exact closure action was not recorded.
- The Android version, device model, installed build identifier, notification channel settings, and exact app termination mode were not reported for this re-test.
- Next check: repeat with distinct process states (backgrounded, swiped away, and explicitly force-stopped) and record the device/build/notification settings. Test screen wake only as a separate capability; the current result is that the standard notification does not wake the display.

### Notification response states — product refinement 2026-11-10

- **Backgrounded:** the incident prompt should remain actionable; tapping opens the incident-specific screen. This is a notification-to-app route, not a promise that Android will foreground Bouncer without a user tap.
- **Swiped away/task dismissed:** treat as a cold-start case and attempt notification delivery. A tap must restore the incident route/session. Test independently from Force stop because task dismissal does not set the same Android stopped state.
- **Force-stopped:** treat as unreachable until the employee manually launches Bouncer. Android's stopped state prevents Bouncer from reliably restarting itself; Firebase's Android guidance requires a force-quit app to be reopened before messages resume. Keep the person unacknowledged and expose manual follow-up to management; never count silence as safe or resolved.
- For all states, only server-confirmed acknowledgement changes the acknowledgement status. Missing acknowledgement remains visible and auditable. The product owner agreed to immediate push, retries at 30 and 90 seconds, and a manual-follow-up flag at 2 minutes as initial office-exercise defaults. They are not validated emergency response times.
- MVP anti-avoidance means finite push retries plus an admin follow-up queue and manual locate/accountability procedure. Phone/SMS/voice escalation and any attempt to override OS controls are excluded pending separate product, privacy, accessibility, platform, and operational review.
- Sources: [Firebase Android receive guidance](https://firebase.google.com/docs/cloud-messaging/android/receive-messages) and [Android stopped-state behavior](https://developer.android.com/about/versions/15/behavior-changes-all#changes-to-package-stopped-state).

### Push retry and manual-follow-up device check — 2026-11-12

- The user tested the local prototype on an Android phone and confirmed all three incident notifications were received: the initial prompt and both scheduled retries.
- The two-minute non-acknowledgement check also registered correctly in the admin view as manual follow-up required.
- Device model, Android version, installed build identifier, notification/channel settings, exact observation timestamps, and whether acknowledgement/resolution stopped later retries were not reported.
- Next checks: acknowledge before a due retry and verify no later retry arrives; resolve an active incident before a due retry and verify the schedule stops; then validate task dismissal and force-stop as separate app states. These are prototype checks, not evidence of production delivery guarantees.

### Acknowledgement retries and direct app launch — 2026-11-18

- The user confirmed on the Android device that acknowledging before the first retry prevented later retries, and acknowledging after the first retry also prevented subsequent retries.
- The user reported two app/location defects: opening Bouncer directly showed device registration even with an active incident, and **Report safe** returned “The location reading was too old” despite location services being on.
- Implemented in the local prototype: a registered device can query the current active incident on app launch/resume; the app renders that incident without requiring a notification tap and avoids posting a duplicate acknowledgement when the server already records one. Foreground incident push receipt also routes directly to the incident screen.
- Implemented in the local prototype: a stale one-shot location result now causes a foreground location watch to wait up to 30 seconds for a reading within the existing 15-second freshness threshold. The server returns its current time during active-incident lookup and acknowledgement; the app offsets the reading timestamp before submission to account for phone/server wall-clock differences.
- The exact cause of the previous stale result was not determined. The 15-second freshness threshold remains unchanged. Device re-test of direct launch, server clock difference, fresh location recovery, and timeout behavior is pending.
- `expo-location` SDK 58 documents `getCurrentPositionAsync` as a current-fix request that may take several seconds, particularly indoors, and `watchPositionAsync` as foreground location updates. See [Expo Location SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/location/).

### Direct launch and Report safe device re-test — 2026-11-19

- The user confirmed that opening the app directly now displays the active incident screen without launching from a notification.
- The user confirmed that **Report safe** now works as intended on the device. This validates the tested foreground request/submission path; it does not establish background tracking cadence, reliability across locations, or safety.
- The user reports that swiping Bouncer away does not affect notification delivery; incident notifications arrive with the app closed and while the lock screen is on, with acceptable timing. The screen does not need to wake for this acceptance check.
- The user confirmed that the admin roster continues to list acknowledgement/follow-up states correctly. Swiping Bouncer away does not affect notification delivery; notifications arrive with the app closed and lock screen on at acceptable timing.
- The user confirmed the Force stop case: notifications resume correctly after Bouncer is manually relaunched, including later app-close and lock-screen checks. This supports the expected Android stopped-state behavior and does not indicate unregistration. Re-register only if the local server process restarted because its device registry is in memory. See [Android package stopped state](https://developer.android.com/about/versions/15/behavior-changes-all#changes-to-package-stopped-state) and [FCM receive guidance](https://firebase.google.com/docs/cloud-messaging/flutter-receive-messages).
- The test did not report phone model, Android version, installed build identifier, whether location freshness recovery was exercised specifically, or server/phone clock conditions. Keep those as unknown rather than inferring them from the successful result.

### Incident-scoped location reporting slice — 2026-11-19

- Added the Expo Task Manager dependency and a top-level Android location task. After acknowledgement, an employee can explicitly choose **Enable incident location sharing**; only then does Bouncer request background permission and start Android location updates in a foreground service. Declining leaves acknowledgement intact and tells the employee that management must account for them manually.
- The task checks server state before each upload and sends only the latest sample with capture time and accuracy while the same incident remains active and acknowledged. Its requested interval is 5 seconds, but Android may delay or batch updates. The local app stops the task when the incident ends while the app is foregrounded; when backgrounded, it stops at the next location task callback after the server reports no active incident. The server rejects updates after resolution and marks tracking stopped. This is not proof that the OS immediately stops sensor collection at the exact resolution instant.
- The current local prototype supports resolution but has no separate abort action yet. Abort-specific shutdown behavior remains unimplemented.
- The local manager manifest now shows latest reported coordinates, accuracy, fix age, receipt age, and sharing state. It is text-only; no map was added. These are device-reported estimates, not proof of an employee's safety.
- TDD: added server lifecycle/manifest assertions and pure location-task payload/state tests before implementation. The OS-managed location service itself is not covered by automated tests. Verification passed: `npm test` (23 tests), `npx tsc --noEmit`, `npm run lint`, `npx expo config --type public`, and `npx expo export --platform android`.
- The local `assembleDebug` command stopped because Gradle could not find/provision the required Java 17 toolchain; the machine's active JDK and Android Studio runtime are Java 26/25, and Java 17 is not installed. The user subsequently installed a development build and performed the physical checks below; the exact build identifier/provenance was not captured, so this does not change the local build result.
- Expo requires a development build for background location; Android background permission and a foreground-service notification are part of the behavior. See [Expo Location SDK 58 background location](https://docs.expo.dev/versions/v58.0.0/sdk/location/) and [Expo Task Manager SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/task-manager/).

### Locked-screen location device check — 2026-11-20

- The user confirmed the manager page showed coordinates updating approximately every five seconds while the phone app was backgrounded and the screen locked. This is one-device evidence that the requested cadence can be achieved in the tested conditions, not a timing guarantee for other devices or environments.
- The user resolved the incident while the phone remained locked and observed location sharing stop without reopening Bouncer. This verifies no further location updates were shown after resolution; it does not independently prove the exact instant Android stopped collecting sensor readings. The app/server implementation stops on resolution and the server rejects later location posts.
- When the user declined background location sharing, the admin row showed **Sharing not active** and the coordinates stopped updating.
- Location source clarification: the app sends one foreground location fix after the server confirms acknowledgement, before the employee chooses whether to enable background sharing. If that permission is declined, the manager may still see this initial acknowledgement-time fix; its coordinates and timestamp remain unchanged. The fix belongs to the current incident's acknowledgement record. A newly declared incident starts a new record, so an older incident's coordinate is not copied into it. The admin display now labels this separately from the latest incident-tracking report and shows the fix/receipt age, accuracy, and sharing state.
- The physical test did not include a phone model, Android version, build identifier, movement distance, or measured sample timestamps. Keep the observed “about five seconds” qualified by these unknowns.
- Follow-up: establish authenticated manager-action authorization before implementing a distinct abort action or other incident-control endpoint. Continue measuring location freshness under low movement/network conditions and validate terminal shutdown across another Android device/OEM if available.

### Galaxy S20 FE checks — 2026-12-11

- With incident location sharing disabled, the user reported that tapping **Enable incident location sharing** showed the in-app denial message without an Android prompt. The demo now offers **Open Android app settings** after permission denial and requires the employee to tap **Enable incident location sharing** again after returning. Retesting this permission recovery on the Galaxy is pending.
- The user received the resolution notification with USB unplugged. Acknowledgement failed while USB was unplugged. This demonstrates delivery over the phone's network in the tested setup. Acknowledgement needs a separate connection to the laptop backend, which the phone reaches through USB forwarding. The local demo controls and location button identify this exercise as the prototype flow. It does not validate automatic Supabase dispatch or the missed-notification recovery scenario.
- The user reported that signing in after a QR restart left the app on its home screen during an active test incident. The app now checks the registered phone's local demo incident when the authenticated lookup succeeds with no active incidents. Authenticated incidents take precedence and an authenticated lookup error stays visible. Retest on the Galaxy by declaring under the local synthetic controls, restarting the app, and linking the employee while the drill remains active.
- On 2026-12-12, the user confirmed that an active demo incident persisted after restarting the app on the Galaxy S20 FE. This verifies recovery in the local demo exercise.

# Push notification spike

This is a local development spike, not a production service. The local server has no authentication, keeps data only in memory, and must not be exposed to the public internet.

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

With the local server running, open `http://<laptop-ip>:3000/admin` in a browser on the laptop. Send a test incident from the phone; the manifest refreshes every five seconds and shows the sample employee roster, acknowledgement, notification follow-up, latest location (if reported) with accuracy and age, sharing state, and whether the manager has marked the employee safe. Use **Manager mark safe** after the manual check.

The dashboard declares an incident by entering a title, response instructions, and assembly point, then **Declare & notify**. It sends an incident push to registered devices. Afterward, **Resolve incident** changes its state and sends a resolution push; the phone clears the active incident view when it receives the resolution while open or when the employee opens the resolution notification. Only one incident can be active at a time. The phone app's test button sends a default Fire drill without an assembly area, so use the dashboard to test **Report safe**.

This demo roster uses placeholder identities (`Employee 001`, etc.). The first registered device is associated with the first unused placeholder. The manifest, location reports, and safety changes are in memory, and the page has no authentication; use it only with synthetic data on a trusted local network.

The next backend step will replace this local process with a hosted API and persistent database, plus customer and manager authentication. Incidents, roster membership, device delivery, acknowledgements, manager safety checks, and audit timestamps should be persisted there; location should remain incident-scoped and retention-controlled. The spike is not yet ready to hold real employee data.

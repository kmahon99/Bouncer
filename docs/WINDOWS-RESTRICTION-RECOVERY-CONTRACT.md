# Windows Restriction and Recovery Contract

Status: Draft; MVP restriction and recovery direction agreed, baseline validation pending  
Related stories: BOU-050, BOU-051  
Last updated: 2026-12-01

## Purpose and limit

Bouncer's Windows component is intended to reduce work-related distraction during an active site incident and display the required response. It is not a Windows security boundary, kiosk, endpoint protection product, or replacement for the operating system's lock screen, company device management, emergency alarms, or site procedures.

The current Avalonia prototype opens a topmost overlay during application startup. It has no authenticated incident channel, durable incident state, local recovery flow, or validated Windows support baseline. It must not be installed on employee devices or relied on during an emergency.

Local prototype check (2026-12-01): The overlay opened on the development desktop and did not close or modify other processes. Task Manager appeared behind the topmost overlay; the user was still able to exit using Alt+Tab. This demonstrates a manual local escape path on this one machine, not a supported or validated recovery mechanism.

## Proposed behavior contract

1. **Scope:** Run only on enrolled, company-managed Windows laptops, in the signed-in employee's interactive session. Do not target personal computers or devices whose management and recovery arrangements are unknown.
2. **Restriction (MVP decision):** Show an incident-specific, accessible full-screen response surface that explains what the employee should do. Treat this as a best-effort soft restriction that can reduce ordinary work interaction; do not claim it prevents a determined user from bypassing it. This level is sufficient for the MVP.
3. **Emergency access:** Never intercept or disable Windows security UI, accessibility features, power controls, or actions needed to leave the building. Bouncer must not control physical egress. The on-screen content must keep evacuation instructions visible and provide a way to report that the instructions cannot be followed.
4. **Activation:** Activate only for a current incident command authenticated by the service and scoped to the enrolled device, site, and incident. Reject expired, replayed, out-of-order, or mismatched commands. A notification or unauthenticated local request alone is not an activation command.
5. **Release:** Release on a verified terminal command for the same incident, or through the documented local recovery path. A release for an older incident must not clear a newer active incident.
6. **Network loss (provisional decision):** Show that connection and command state are unknown. Do not infer that an incident ended because the service is unreachable. Continue displaying the last authenticated incident instructions until an authenticated release or an authorized local recovery action occurs. This is the current product choice; review it with pilot IT before implementation or deployment.
7. **Restart and sleep:** After restart, resume restriction only after validating the persisted incident state with the service; while unavailable, show the last known instructions as unverified and the connection failure. On wake, refresh state before accepting stale commands. Do not persist precise employee location in the Windows agent.
8. **Failure visibility:** The service and admin surface must distinguish delivered, connected, stale, disconnected, and unknown device states. An overlay being visible is not proof that the person saw or followed instructions.
9. **Audit:** Record authenticated activation/release decisions, incident/device scope, timestamps, and authorized local recovery reason. Do not record keystrokes, screenshots, or unrelated activity.

## Proposed recovery contract

- **MVP recovery authority:** The organization's authorized Windows administrator or endpoint-management operator recovers a managed laptop without Bouncer service availability. On the developer's local test machine, Alt+Tab provided a way to exit the current prototype after Task Manager appeared behind the overlay. Do not assume this will work across supported Windows versions, monitor arrangements, or management configurations.
- Recovery must be documented for the organization's supported Windows/device-management baseline and tested before enabling incident restriction.
- Recovery should not require a Bouncer cloud administrator to regain basic use of a company laptop. Any local override must create a visible local record and, when connectivity returns, a server-side audit event with actor/source and reason.
- Ordinary employees must not be able to release an active incident using an unauthenticated endpoint, guessed code, or stale release command. They must retain operating-system emergency controls and access to the evacuation instructions.
- If the process exits or crashes, it cannot honestly claim to be restricting the device. A managed supervisor may restart it, but restart behavior and user-visible state require platform validation.

## Decisions still required before BOU-051

These choices affect the recovery and availability contract and must be settled with a pilot organization's IT owner before enforcement code is considered ready:

1. **Supported baseline:** Proposed production baseline is a currently serviced Windows 11 edition on company-managed/enrolled devices. Maintain a tested build matrix instead of promising support for every Windows release. Do not include Windows 10 Home/Pro 22H2 in a production support promise by default: [Microsoft ended support on October 14, 2025](https://learn.microsoft.com/en-us/lifecycle/announcements/windows-10-end-of-support). A customer using an eligible LTSC release or Extended Security Updates would need separate lifecycle and compatibility review. The current development machine reports Windows 10 Pro 22H2 (build 19045), so it can support prototype testing but does not establish the production baseline. Confirm exact supported editions/builds, enrollment method, endpoint management, and local administrator rights with pilot IT.
2. **Recovery implementation details:** Before a pilot, define the organization's local admin/endpoint-management recovery mechanism, operator authentication, and evidence recorded. The current prototype has no service or configured auto-start. On the developer's test system, Task Manager was covered by the overlay; the user exited via Alt+Tab. Validate a direct, documented recovery method before any wider test.

The MVP overlay level and local IT recovery authority are agreed product directions. The offline choice remains provisional for pilot IT review, and the Windows 11 managed-device baseline is a proposal only. Until remaining baseline and recovery details are confirmed and validated, BOU-050 remains In progress and BOU-051 must not implement remote restriction or release commands.

## Validation required

Before a limited pilot, test supported devices for multi-monitor and scaling behavior, accessibility, lock/unlock, sleep/resume, app crash/restart, network interruption, terminal command replay, local recovery with the service offline, and audit reconciliation after reconnection. Exercise the recovery procedure with the organization's IT owner. These checks validate the specified behavior; they do not establish emergency or regulatory suitability.

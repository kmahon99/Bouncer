# Incident operations playbook

Use this playbook for synthetic Demo Office rehearsals. In a real incident, follow the workplace’s approved emergency plan immediately. Account for people and escalate through the designated site roles and channels even when Bouncer is unavailable. Follow the site’s authority for emergency release and re-entry. [Health and Safety Authority guidance for Irish workplaces](https://www.hsa.ie/eng/topics/fire/emergency_escape_and_fire_fighting/)

## Before the drill

- Identify the incident manager, person responsible for manual accountability, organization owner for account recovery, and IT contact for workstation recovery. Agree where the manual roster will be kept and who can access it.
- Confirm the selected workplace and exact published policy version on the Android declaration screen. Verify that the independent workplace communication and accountability channels are available.
- Use synthetic accounts and a synthetic assembly area. Record whether the push worker is running, which phones are registered, and whether a workstation agent is participating. Where the worker is off, use a foreground refresh to retrieve hosted incident state.

## During the drill

| What the operator sees | What to do |
|---|---|
| Bouncer is unavailable, or declaration timed out | Continue the approved procedure and use the manual roster. Record the time and intended action. When service returns, refresh and check whether an incident was created before attempting another declaration. |
| Phone delivery is queued, failed, stopped, or unknown | Use the approved follow-up channel. Record the displayed delivery state and timestamp. Expo acceptance means the provider accepted the request and phone receipt is unknown. A queued alert can remain queued when the worker is off. |
| Employee has not acknowledged, or has no usable phone | Assign manual follow-up. Record a manager-marked-safe outcome only with a documented basis for that judgment. Use a reasoned exception for an unresolved case and escalate it under the site procedure. Keep acknowledgement and accountability separate. |
| Employee acknowledged but location is unavailable, stale, outside the area, or too inaccurate | Keep the acknowledgement and use the manual accountability path. Ask the employee to retry **Report safe** only if appropriate. Use the evidence and timestamp Bouncer already shows. Avoid copying precise coordinates into notes. |
| Windows check-in is stale or the display is disconnected | Use the independent communication channel and notify IT if needed. Use the last check-in timestamp as evidence of freshness. For an offline display-only agent, use the authorized [Windows recovery procedure](WINDOWS-RESTRICTION-RECOVERY-CONTRACT.md#offline-recovery-procedure). |
| Phone reported lost or employee offboarded during the drill | Keep the employee on the incident roster and handle accountability manually. An organization owner can reset Android enrollment or record departure in the portal. For a lost phone, complete password recovery and session revocation, then confirm recovery in the portal before a fresh Android sign-in. |
| Wrong site or procedure was declared | Continue the correct site procedure through the approved channels. The authorized manager can abort a mistaken Bouncer declaration with a reason. Check that the selected incident is the intended one before committing the action. |
| An emergency override or release is needed while Bouncer is unavailable | Use the workplace’s approved emergency procedure and authorized IT recovery path where applicable. Log the action and actor through the site’s manual process. |

## End and review

1. Review every roster entry and record any outstanding manual outcomes or exceptions with reasons. The manager must explicitly record the separate hazard-clear decision before resolving in Bouncer. Follow the workplace emergency procedure for escalated or unresolved cases.
2. Verify the incident is terminal in the portal and check the phone or workstation separately. If a phone missed the end message, reopen Bouncer while connected and verify it refreshes. If a workstation is offline, use the authorized recovery path if needed and verify its display after reconnecting.
3. Keep the incident ID, site, policy version, action timestamps, observed state, fallback used, and follow-up owner. If Bouncer was unavailable, retain the site’s manual record for reconciliation. Record the original time in follow-up notes if the authorized in-app action is recorded later. Preserve existing incident history.
4. For support, include the app version, platform, relevant error text and UTC time. Send the report through the approved support channel. Keep passwords, tokens, private keys, and unnecessary employee or location data out of the report.

## Tabletop checks before the paid worker

Run these checks using a fresh synthetic drill or isolated local environment. Capture the expected result, observed result and any follow-up issue. Use the site’s normal test boundaries for any simulated loss of connectivity.

| Exercise | Pass condition |
|---|---|
| Hosted drill with worker off | Reopening Android retrieves the active drill. The roster shows a queued alert with no claim of receipt. After a reasoned close, reopening Android clears the drill. |
| Employee unreachable or GPS unavailable | The manager can see acknowledgement separately from accountability, record a manual outcome or exception with a reason, and review it in the audit. |
| Android disconnected at resolution | Manual accountability continues. After reconnecting and reopening the app, the closed incident clears even without an end notification. |
| Stale or disconnected Windows agent | The last check-in stops advancing and becomes stale. On reconnect it becomes recent and the display refreshes. Managed-laptop offline recovery remains a separate test. |
| Lost phone or departure | A revoked installation cannot re-register with the previous authorization. Incident roster entries survive departure. |
| Mistaken declaration or interrupted manager request | The manager can confirm the current incident and policy version before retrying. An authorized abort leaves a reason and a terminal audit record. |

Physical receipt of background alerts, reminders, and end notices remains a separate hosted test with the worker running.

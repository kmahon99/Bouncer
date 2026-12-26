# Bouncer — Initial MVP Requirements

**Status:** Draft requirements; reconciled with current product directives, still awaiting platform validation
**Version:** 0.4
**Updated:** 3 November 2026

## 1. Scope and terminology

These requirements describe the software-only MVP for workplace incident coordination. Supported clients are Android 13 or later for employee phones and Windows 10 for work devices. The target is the initial Windows 10 release where technically feasible; compatibility must be validated during technical discovery. The customer administration surface is a web portal.

The initial roster for an incident is all active employees associated with the workplace where the incident is declared. An employee may be associated with more than one workplace. The location check for an incident uses that incident's workplace perimeter. There is no need to support overlapping active incidents at a single workplace in the MVP; at most one incident may be active per workplace at a time.

### Distinct state concepts

- **Device delivery:** whether a phone or work device has acknowledged receipt of the cloud broadcast. This is not the employee acknowledgement.
- **Employee response:** whether the employee opened the incident from the notification/app and acknowledged it.
- **Location presence:** whether an enabled location check reports the employee's device within the incident workplace perimeter. This does not prove safety.
- **Location availability / accountability:** location permission, location observation, employee acknowledgement, employee-reported-safe outcome, manager-marked-safe outcome, and manager exception are separate facts. A person with no usable location remains for manual follow-up even if acknowledged. **Employee reported safe** requires an explicit employee action and a fresh assembly-area location check; it is not human-verified safety. **Manager marked safe** is a separately audited human judgement.
- **Seen:** a critical-device popup was closed by its cancel button. This is a device-notification state, not incident resolution or employee safety.

### Roles

- **Customer administrator:** manages billing, workplaces, employees, roles, protocols, device configuration, and retention settings.
- **Incident manager:** declares/resolves/aborts incidents, views the manifest, and records manual safety outcomes and hazard-clear confirmation.
- **Standard employee:** receives alerts and reads instructions.
- **Work device:** a provisioned Windows 10/11 device assigned to a workplace and presentation mode.

## 2. Functional requirements

### A. Customer portal, organization, and onboarding

- **ORG-01** The service shall provide a customer web portal.
- **ORG-02** The customer administrator shall be able to create, edit, and deactivate multiple workplaces within the customer account.
- **ORG-03** Each workplace shall have a configured property perimeter usable for incident-specific location checks. For the MVP, the perimeter shall be a rectangular box drawn on a map.
- **ORG-04** The customer administrator shall be able to add, edit, deactivate, and associate employees with one or more workplaces using at minimum employee name and work email address.
- **ORG-05** The customer administrator shall be able to assign and revoke at least the **Incident manager** and **Standard employee** roles.
- **ORG-06** The service shall treat all active employees associated with the incident workplace as the initial incident roster.
- **ORG-07** The customer administrator shall be able to provision a Windows work device to a workplace and configure its incident presentation mode.
- **ORG-08** Customer billing and subscription checkout are outside the pilot scope. The product should be able to add SaaS billing later; Stripe is the anticipated provider, subject to technical discovery.
- **ORG-09** The customer administrator shall be able to configure the retention period for incident records to match company policy and applicable data-protection requirements in the customer’s region.
- **ORG-10** When a retention period expires, incident data shall follow the configured retention/deletion policy and applicable regional data-protection requirements. Deletion behavior shall be auditable. Exact legal and technical deletion mechanics must be defined before production.

### B. Authentication and authorization

- **AUTH-01** The pilot shall use a third-party identity/profile and session-management provider for user authentication and session handling.
- **AUTH-02** The application shall associate authenticated users with a customer account, workplace membership, and assigned role.
- **AUTH-03** The service shall authorize portal, incident, and manifest actions according to customer, workplace, and role.
- **AUTH-04** Users shall only access customer and workplace information for which they are authorized.
- **AUTH-05** Employee identity records shall include at minimum name and work email address.

### C. Workplace incident types and protocols

- **CFG-01** The customer administrator shall be able to create and edit workplace-specific incident types.
- **CFG-02** Each incident type shall have a name and response protocol.
- **CFG-03** A response protocol shall support written actions and human-readable assembly-point location information.
- **CFG-04** Incident types shall be associated with one or more workplaces and made available to authorized incident managers there.
- **CFG-05** The service shall retain the protocol version associated with each incident so the audit shows the instructions in effect when it was declared.

### D. Incident declaration, delivery, and lifecycle

- **INC-01** An authorized incident manager shall be able to declare one configured incident type for a workplace.
- **INC-02** The service shall allow at most one active incident per workplace at a time.
- **INC-03** On declaration, the service shall record incident ID, customer, workplace, incident type, protocol version, declaring manager, and declaration time.
- **INC-04** The service shall initiate broadcasts to all active employees on the incident workplace roster and all work devices provisioned to that workplace.
- **INC-05** For an active incident, the service attempts an initial alert to each eligible registered Android phone and up to two follow-ups while the employee has yet to acknowledge. Employee acknowledgement suppresses further follow-ups across their phones. Resolution or abort stops further incident alert attempts.
- **INC-06** A device's acknowledgement of the broadcast shall cause the service to record that device notification as delivered, with an event time.
- **INC-07** Device delivery acknowledgement and employee acknowledgement shall be recorded and displayed separately.
- **INC-08** The manager shall be able to view active incidents and their current delivery and employee response status in real time or as close to real time as the service connection permits.
- **INC-09** An authorized incident manager shall be able to resolve an active incident.
- **INC-10** On resolution, the service shall record resolving manager and resolution time and send a resolved state to affected work devices.
- **INC-11** The service shall not automatically resolve an incident because devices received the broadcast, employees acknowledged, or a geofence check reports presence.
- **INC-12** The service shall reject or prevent a second active incident at the same workplace while one is already active.

### E. Employee Android app and location presence

- **EMP-01** The service shall attempt incident notifications to every registered employee phone associated with the customer, including when location is unavailable, permission is denied, or an on-site perimeter result cannot be determined. A location result shall not suppress the incident prompt.
- **EMP-02** The notification shall state that an incident is active and instruct the employee to open the app to view the instructions.
- **EMP-03** Opening/tapping the incident notification shall launch the app at the relevant incident and automatically acknowledge the incident for the signed-in employee.
- **EMP-04** If the employee opens the incident from within the app rather than the notification, the app shall provide an equivalent acknowledgement action.
- **EMP-05** After opening the incident, the app shall display the associated response protocol and assembly-point information.
- **EMP-06** The app shall show whether the incident remains active or has been resolved.
- **EMP-07** The app shall record the employee acknowledgement event against the employee and incident and report it to the service.
- **EMP-08** If the service cannot confirm receipt of an acknowledgement, the app shall show it as pending or failed rather than falsely confirming server receipt.
- **EMP-09** Location services and the required app location permission shall be prerequisites for ordinary app features that need location, including future app-based door entry. This prerequisite shall not block the incident-only experience: employees must be able to read active incident instructions and acknowledge without location permission. Notification permission and location permission are separate states.
- **EMP-10** The service shall track employee acknowledgement independently from location availability. If acknowledgement is received but location is denied, revoked, disabled, stale, or unavailable, the manager view shall show the separate facts and an appropriate label such as **Acknowledged — location unavailable**; the employee remains eligible for manual follow-up.
- **EMP-11** Fine-grained location collection shall begin only after employee acknowledgement, only during an active incident, and only when permission is granted. The product target is intermittent reporting at approximately five-second intervals when OS, app lifecycle, device, battery, and network permit. The app shall record observation time and accuracy, and the manager view shall show freshness. Silence shall not be interpreted as off-site or safe. The app shall stop collection when the incident ends. Background behavior and achievable cadence must be validated on supported Android versions; do not promise a five-second guarantee.
- **EMP-12** Location presence shall be shown separately from employee acknowledgement and accountability outcomes. Location presence alone shall never mark an employee **Employee reported safe**; that outcome requires the explicit action and fresh assembly-area check in EMP-15. It shall never create a **Manager marked safe** outcome.
- **EMP-13** The system shall distinguish notification delivery failure/unreachability from location permission denial or unavailability. A location permission denial shall not prevent incident acknowledgement. If the employee/device cannot be reached after the delivery retry process, the record shall show **Unreachable**, which does not mean safe or off-site.
- **EMP-14** During an active incident, the manager view may show the latest incident-scoped location reports and configured assembly area with timestamps, accuracy, and stale state. It shall not collect or display continuous location outside an active incident or present a stale observation as a current position.
- **EMP-15** The incident screen shall provide a **Report safe** action. On activation, the app shall request a fresh location fix and evaluate it against the configured assembly area, including reported accuracy. Only a current fix whose accuracy bounds are wholly inside the area may create an **Employee reported safe** outcome, with timestamp and location evidence. If permission is unavailable, the fix is stale, outside, or uncertain, the outcome remains follow-up required and the employee sees why. This outcome is not human-verified safety.

### F. Incident manifest and manual safety checks

- **MAN-01** The incident manager shall be able to view the incident manifest for all active employees associated with the incident workplace.
- **MAN-02** The manifest shall present distinct fields or indicators for employee response, device delivery, location permission/availability/freshness, and manual safety outcome so they cannot be confused. It shall distinguish location unavailability from notification/device unreachability.
- **MAN-03** Employee response shall include at least **Unacknowledged** and **Acknowledged** states.
- **MAN-04** Device delivery shall distinguish **Pending delivery** from **Delivered** for each target device, with a failure/offline state when known.
- **MAN-05** The roster shall show location classification and last observation time independently from acknowledgement. It may show **Within workplace perimeter**, **Outside workplace perimeter**, **Unknown**, or stale/unavailable with the observation's age/accuracy where available. Unknown or stale location remains for manual follow-up.
- **MAN-06** During an incident, an authorized manager shall be able to select an employee listed as **Manual check** and mark them **Safe** after an offline/manual check.
- **MAN-07** A manager-entered **Manager marked safe** outcome shall record the acting manager, timestamp, and incident. It shall be visibly distinguished from employee-reported-safe and system/location evidence.
- **MAN-08** The manifest shall retain unacknowledged and unresolved manual-check employees for follow-up until the incident is resolved; resolution shall not silently relabel them as safe.
- **MAN-09** The interface shall not imply that an alert acknowledgement or a geofence result alone proves that an employee is safe or evacuated.
- **MAN-10** The manifest shall distinguish **Employee reported safe** (explicit action plus fresh assembly-area check), **Manager marked safe** (recorded human judgement), and **Manager exception** (reasoned outcome). A phone's off-site report shall not automatically remove a person from the roster or clear follow-up.
- **MAN-11** Incident resolution shall require a recorded outcome for every person in the incident roster and a separate authorized manager confirmation that the hazard is no longer present.
- **MAN-12** Aborting an incident shall notify employee phones that the incident has ended and they may continue as before, stop incident location collection and notification retries, and immediately dispatch work-device release commands. The UI and audit shall distinguish dispatch from confirmed device receipt/release.

### G. Windows 10 work-device app

- **WRK-01** A provisioned Windows 10 device shall receive incident and resolution broadcasts for its assigned workplace.
- **WRK-02** On receiving an active incident, the work-device app shall show the incident and direct the user to acknowledge it on their personal phone.
- **WRK-03** The app shall acknowledge receipt of a broadcast to the service; this confirms device delivery only, not employee response.
- **WRK-04** The app shall support **Full overlay** and **Critical-device popup** presentation modes configured per device.
- **WRK-05** In Full overlay mode, the incident overlay shall remain active until the service sends the valid resolved state for that incident. A standard employee shall not be able to dismiss it.
- **WRK-06** The work-device app shall use a heartbeat or equivalent mechanism to maintain or recover active incident state while the incident remains active.
- **WRK-07** A Critical-device popup shall appear in the bottom-right corner of the screen and include a cancel button.
- **WRK-08** If the user cancels/closes a Critical-device popup, the app shall record a **Seen** event with the device and event time. **Seen** shall not resolve the incident or mark an employee safe.
- **WRK-09** The popup's cancel action shall close the popup for that device notification; the service shall continue the incident broadcast/heartbeat behavior while the incident is active, according to the delivery policy.
- **WRK-10** The work-device app shall handle duplicate, delayed, and out-of-order incident and resolution messages without reopening an incident already resolved by the latest service state.
- **WRK-11** If the device cannot confirm current service state, it shall display or otherwise expose a stale/offline condition and reconcile when connectivity returns.

### H. Incident record and audit

- **AUD-01** Each incident shall create a real-time incident record containing incident details, workplace, incident type/protocol version, declaring manager, and timestamps.
- **AUD-02** The incident record shall capture device delivery events, employee acknowledgements, location-presence observations used for the incident, manager-entered **Safe** outcomes, and critical-device **Seen** events, with actor/device and event time as applicable.
- **AUD-03** The record shall identify employees who were not accounted for when the incident was resolved, without changing their status to safe.
- **AUD-04** The record shall capture the resolving manager and resolution time.
- **AUD-05** After resolution, authorized customer administrators shall be able to review the incident audit in the web portal.
- **AUD-06** Records shall follow the customer-configured retention period.
- **AUD-07** Material changes to employee status, protocols, workplace perimeters, roles, and retention settings shall be auditable with actor and time.
- **AUD-08** Employee-reported-safe events shall preserve the employee action, timestamp, location-check result, and accuracy. Manager-marked-safe, manager exception, hazard-clear confirmation, and abort shall preserve actor, timestamp, and basis/reason as applicable without rewriting earlier evidence.

### I. Billing and service operation

- **BILL-01** Billing and subscription checkout are not required for the pilot. Stripe is the anticipated provider for a later release.
- **OPS-01** The service shall expose device delivery and connection status sufficiently for incident managers to distinguish unacknowledged delivery from known device non-response where measurable.
- **OPS-02** Allow the first phone follow-up 30 seconds after the initial attempt and the second 60 seconds after the first follow-up, once the preceding attempt has a recorded outcome. Worker polling and connectivity affect timing. Managers can use the roster for manual follow-up.
- **OPS-03** The service shall retain event timestamps consistently and show an understandable time zone in the portal and audit.

## 3. Non-functional requirements

- **NFR-01 Reliability:** Declaration, notification delivery, acknowledgement, and resolution shall expose failures and support recovery. Android push follows the bounded policy in OPS-02. Set service availability targets before a production pilot.
- **NFR-02 Security:** Data in transit and stored data shall be protected using appropriate security controls; access shall follow least privilege.
- **NFR-03 Privacy:** Location is used only during an active incident and only after employee acknowledgement and permission. The target is intermittent reporting at approximately five-second intervals, subject to measured OS/app/device constraints; show observation freshness/accuracy and stop on incident end. A manager may see the latest incident-scoped report, but no continuous tracking outside incidents or historical movement trail is in scope. Permission purpose and behavior must be clear to employees.
- **NFR-04 Usability:** Employees and managers shall be able to identify incident state and next action quickly under stressful conditions.
- **NFR-05 Accessibility:** Essential incident instructions and controls shall not rely on color alone and shall support readable text and assistive technologies on supported platforms.
- **NFR-06 Auditability:** Important incident and configuration actions shall include actor/device and timestamp information sufficient for review.
- **NFR-07 Platform support:** MVP clients shall support Android 13 or later and Windows 10 work devices, targeting the initial Windows 10 release where technically feasible. Validate OS and device-management compatibility before pilot deployment.
- **NFR-08 Retention:** The service shall apply the customer's configured retention period to incident records in line with company policy and applicable regional data-protection requirements, and explain the effect in the portal.

## 4. Initial acceptance scenarios

1. **Declare and deliver:** Given an authorized manager and a published procedure, declaring an incident creates a record and queues the initial alert for eligible roster phones. Employees who have yet to acknowledge receive up to two follow-up attempts while the incident is active. Confirm employee acknowledgement and exercise manual follow-up for an unresponsive phone.
2. **Open notification and acknowledge:** Given an employee with the Android app, when they open the incident notification, then the app opens the corresponding incident, records the employee acknowledgement, and shows that incident's protocol and assembly details.
3. **Separate delivery from response:** Given a phone or work device has acknowledged the cloud broadcast but the employee has not opened the phone incident, then the manager sees device delivery as Delivered and employee response as Unacknowledged.
4. **Acknowledgement without location:** Given an active employee receives an incident prompt but denies, revokes, or cannot provide location, when they open the incident-only experience, then they can read instructions and acknowledge; the manifest records acknowledgement separately from location availability and retains the person for manual follow-up.
5. **Perimeter presence:** Given an employee has acknowledged and enabled location permission, when a usable incident-scoped observation is available, then the app may report location at the target interval of approximately five seconds while platform conditions allow; the manager sees the latest result, timestamp, accuracy, and freshness without the system marking the employee Safe. Missing subsequent reports make location stale/unavailable, not off-site. Collection stops when the incident ends.
6. **Manager marks safe:** Given an employee is in Manual check, when an authorized manager selects the employee and marks them Safe after an offline check, then the audit records the manager, time, and incident and the manifest distinguishes this manual outcome.
7. **Report safe at assembly:** Given an acknowledged employee with location permission presses **Report safe**, when a fresh fix's accuracy bounds are inside the assembly area, then the app records **Employee reported safe** with time and location evidence. An outside, stale, unavailable, or uncertain fix leaves the person in follow-up.
8. **Off-site needs review:** Given a phone reports off-site, then the employee remains in the incident roster until management records a safe outcome or reasoned exception.
9. **Abort and release:** Given an authorized manager aborts a mistaken incident, then phones are told they may continue as before, location/retries stop, release is immediately dispatched to work devices, and receipt/release remains separately observable.
10. **Resolve and audit:** Given an active incident, when each roster member has a recorded employee-reported-safe, manager-marked-safe, or manager-exception outcome and an authorized manager confirms the hazard cleared, then the incident resolves, location stops, device releases are dispatched, and the audit is available. Missing an outcome or hazard-clear confirmation blocks resolution.
11. **Full overlay:** Given a Windows device is configured for Full overlay, when it receives an incident, then the overlay directs the employee to the phone and cannot be dismissed by an ordinary employee action; it closes when the service sends resolution.
12. **Critical popup seen:** Given a Windows device is configured for Critical-device popup, when it receives an incident, then a bottom-right popup with a cancel button appears; if canceled, a Seen event is recorded, while the incident remains active.
13. **Single active incident:** Given a workplace already has an active incident, when a manager attempts to declare another incident at that workplace, then the second declaration is prevented or rejected with a clear explanation.
14. **Retention:** Given an incident record reaches the configured retention limit, then the service applies the configured retention behavior and does not expose the expired record as retained audit data.

## 5. Explicitly deferred

- Custom polygon workplace perimeter drawing (the MVP uses a rectangular box).
- Customer billing and subscription checkout during the pilot; Stripe is anticipated for a later release.

- Keycard, physical access-control, or building-management integration.
- Desk-booking integration and seating maps.
- Location collection outside an active incident, or a historical continuous movement trail. The manager may see the latest incident-scoped observations while the incident is active.
- Multiple simultaneous incidents at a single workplace.
- Automated employee removal through HRIS/API integration.
- Automated confirmation that an employee is safe based only on acknowledgement or location presence.
- Other procedure-specific employee actions beyond opening the incident, acknowledgement, reading its protocol, and the agreed **Report safe** action.

## 6. Decisions recorded

1. **Notification flow:** Notification states that an incident is active and tells the employee to open the app. Opening/tapping it opens the matching incident, automatically acknowledges it, and displays instructions.
2. **Roster:** The incident roster contains all active employees associated with the workplace where the incident is declared.
3. **Location and accounting:** Incident prompts are attempted for every registered employee phone regardless of location result. Employees can read instructions and acknowledge without location permission. Acknowledgement, permission, perimeter classification, freshness, and human safety outcome remain separate. Fine-grained location is incident-scoped and begins only after acknowledgement and permission; approximately five-second updates are a target subject to Android validation, not a guarantee. During the incident the manager view shows the latest reports with freshness/accuracy, not a historical continuous trail. The MVP perimeter is rectangular; custom polygon drawing is deferred.
4. **Manual safety check:** During an incident, the manager selects an employee in the manifest and marks them **Safe** after an offline check. The service records who and when. Employees without an app or unable to respond remain visible for follow-up.
5. **Administration and live incident response.** The customer web portal is the primary surface for policy definition and publication, site and role configuration, device administration, retention settings, and incident audit review. Billing configuration belongs in the portal when billing is introduced. The installed Android app is the primary surface for live incident work. Authorized site managers can declare, monitor the roster, record manual accountability, and resolve or abort from the app. Android and web actions use the same server-side authorization, incident guards, and audit trail.
6. **Multiple workplaces/incidents:** Employees may be associated with several workplaces. For a given incident, the relevant geofence is the incident workplace perimeter. The MVP permits only one active incident per workplace; overlapping incidents do not need support.
7. **Delivery:** Use the bounded Android push policy for the MVP. Keep provider outcomes, device receipt evidence when available, and employee acknowledgement distinct. Automated texts and calls are future escalation discovery. Preserve the manual accountability path.
8. **Pilot identity and records:** Use a third-party profile/authentication and session-management provider. Employee identity uses name and work email. Customers set a retention period to match policy. Each incident creates a real-time record of incident details, responses and times, and people not accounted for. Completed audits are reviewable in the customer portal. Automatic employee removal through HR/API integration is deferred.
9. **Platforms:** Android 13 or later for employee phones and Windows 10 for work devices. The target is the initial Windows 10 release if technically feasible; validate compatibility during technical discovery.
10. **Critical-device popup:** A configured critical device shows a bottom-right popup with a cancel button. Canceling records the device notification as **Seen**; it does not resolve the incident or mark an employee safe.
11. **Unavailable permission/delivery:** Location-permission denial or unavailable location must not block the incident-only instructions or acknowledgement. Record response and location availability separately; show **Acknowledged — location unavailable** when appropriate. Notification delivery failure or a device that remains unreachable through retries is a separate **Unreachable** delivery state. Neither state means safe or off-site.
12. **Retention:** Customers configure incident retention to meet company policy and applicable data-protection rules for their region; records are retained as long as practically permitted under that policy and law.
13. **Authentication:** Use a third-party profile/authentication and session-management provider, with provider selection deferred to technical discovery. Pilot identity uses name and work email.
14. **Billing:** Billing is not needed for the pilot. Stripe is the anticipated provider for a later release.

## 7. Remaining implementation questions

The following product/technical details remain open and must be resolved before dependent stories become Ready:

- What location freshness window should turn a last report stale, and how should low-accuracy or missing GPS be represented? The target is intermittent reporting around every five seconds after acknowledgement during an active incident; foreground/background capability must be measured rather than assumed.
- Which employee/device groups receive a laptop restriction when presence is unknown?
- What retry and support recovery behavior is required if a work device is offline when abort dispatches its release?
- Which location freshness threshold and maximum fix accuracy should the assembly check accept, after Android platform validation?
- Which third-party identity/profile and session-management provider should be selected during technical discovery?
- What exact data is deleted or retained when an incident reaches its policy retention limit, including backups and derived analytics, while meeting applicable regional rules?
- Can Windows 10 initial release be supported by the work-device implementation and deployment method?
- What delivery state can the Android client report when notification permission is denied, and how should it remain distinct from employee acknowledgement and location permission state?

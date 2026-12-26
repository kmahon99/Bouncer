# BOU-040 · Report safe privacy design

Status: Product direction agreed for the synthetic MVP. Scope covers one explicit assembly-area check in the authenticated office evacuation flow. Validate the deployed data path and retention controls before collecting real employee location.

The local database action uses a 15-second freshness limit, consistent with the Android feasibility check. It conservatively requires the reported accuracy circle to fit inside a saved assembly area. Treat the result as employee-reported evidence from a phone fix. Device location can be inaccurate or manipulated.

Migration `20261217000100_authenticated_report_safe` adds the employee RPC. Migration `20261217000200_employee_report_safe_status` lets Android restore an accepted report on reopen. Android submits a foreground fix after the employee confirms the action, and the portal audit displays the saved evidence fields. The end-to-end device exercise remains pending.

| Decision | MVP behavior |
|---|---|
| Purpose and notice | Before requesting a fix, tell the employee that Bouncer checks their current location against the incident's assembly area and records the result if accepted. Show the manual follow-up option alongside the action. |
| When to request location | A tap on **Report safe** first acknowledges the active incident if needed. Request one fresh foreground fix after the server confirms acknowledgement. Recheck incident state and roster membership when the report arrives. The employee can also acknowledge separately, and declining location preserves the acknowledgement. |
| Precise fix | Submit latitude, longitude, capture time, and horizontal accuracy in the authenticated HTTPS request body for a transient server-side check against the immutable assembly-area snapshot. Exclude the coordinates from persistent device storage, database records, audit details, logs, and telemetry. Verify gateway, database error logging, and observability behavior on the hosted request path before using real employee data. |
| Successful report | Record who reported, the linked incident and roster entry, server acceptance time, fix capture time, horizontal accuracy, the matched area in the immutable policy snapshot, the validation rule version, and the accepted result. Show **Employee reported safe** to assigned managers and confirmation to the reporting employee. Keep manager outcomes and reasons in separate audit events. |
| Uncertain or failed check | Tell the employee whether to retry or contact management. Keep their existing acknowledgement and accountability state. Managers can record a reasoned manual outcome. |
| Access and deletion | Treat the employee-linked audit evidence as personal data. Limit it to authorized incident audit readers. Remove it through the incident deletion path on the approved customer retention schedule. Before using real employee data, confirm the lawful basis, employee notice, retention job, deletion audit, and backup handling. [GDPR Articles 4–6](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/) |

## Acceptance checks

- A fresh fix qualifies only when its accuracy bounds are wholly inside a configured assembly area from the incident snapshot.
- Expired, inaccurate, malformed, unavailable, or out-of-area fixes cannot mark an employee safe. Requests for a terminal incident or another roster member are rejected.
- Repeated submissions preserve one accepted employee outcome and avoid duplicate audit events. A later employee report does not overwrite an existing manager outcome.
- Assigned managers can see the result and its evidence without access to the submitted coordinates. Manual accountability and explicit hazard clearance remain available.
- Database tests verify the successful audit record has the approved evidence fields and contains no employee coordinates or exact distance. Failed checks do not create location evidence records.
- Use synthetic accounts and simulated coordinates for local database and UI regression tests. Validate Android permissions, collection stopping, and request logging separately on the intended release setup.

Periodic incident location reports are a separate BOU-041 decision. Their fields, visibility, cadence, and retention need their own review.

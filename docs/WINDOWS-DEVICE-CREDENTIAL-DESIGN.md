# Windows Workstation Credential Design

Status: Credential issuance, DPAPI storage, check-in code, and local database validation complete; production hardening pending  
Related stories: BOU-012, BOU-021, BOU-032, BOU-051  
Last updated: 2026-12-08

## Goal

Turn a site-approved Windows enrollment into an authenticated, revocable workstation identity that can later support authenticated check-ins and incident-state retrieval. This design does not authorize incident restriction commands by itself.

## Facts and trust boundaries

- Employee password and Supabase access token are currently used only during the enrollment/status request and are not persisted.
- The enrollment request UUID is an idempotency value, not a credential.
- Site approval is a human review decision, not technical proof that the machine is company-managed.
- The Supabase publishable key identifies the project but grants no workstation authority on its own.
- A device credential must not be accepted directly by PostgREST/RLS as an employee identity, and must not be embedded in the application binary.
- The local overlay remains inactive at startup and must not be activated by this design.

## Proposed credential lifecycle

1. The employee signs in through Supabase Auth and the server confirms that the installation is active and owned by that employee in the expected customer organization.
2. The server issues a cryptographically random, per-installation device credential. It identifies the installation, employee, customer, and platform; it is not permanently bound to one workplace. The raw credential is returned only at issuance/rotation and is never written to logs or audit payloads; the service stores only a one-way hash.
3. The agent stores the credential using Windows DPAPI scoped to the current Windows user. The credential is excluded from logs, crash reports, screenshots, and ordinary configuration files. If storage fails, the agent does not report itself as connected.
4. The agent presents the credential only to a dedicated authenticated service endpoint over HTTPS. The service checks credential hash, installation active/revoked state, and employee/customer binding on each request. For any site-specific action, it separately checks that installation's approval for the exact target workplace and the employee's current site eligibility. A client-supplied employee, tenant, site, or installation ID is a selector only and is never trusted without the credential/database binding.
5. The agent performs a small authenticated check-in and receives only its current connection/enrollment state. This is a separate slice from incident commands. A check-in is evidence of service contact, not proof that the overlay is visible or that the employee is present.
6. Rotation requires a fresh employee authentication or an authorized managed-device recovery procedure. The server invalidates the previous credential atomically, records an audit event, and returns the replacement once. Revoke is immediate and invalidates later requests. Site eligibility remains separate and can change without rotating the installation credential; every site-specific action must re-check its current authorization.
7. Lost/corrupted local credentials require employee re-authentication and rotation; they must not be recovered from logs, support bundles, or an administrator-readable database field.

## Authorization and transport constraints

- Use a dedicated HTTPS Edge Function or equivalent server endpoint for device-credential authentication. Do not expose a secret/service-role key to the Windows client.
- Keep command issuance out of the check-in endpoint. Future command retrieval must separately validate active incident state, exact target-site approval, current employee/site eligibility, expiry/version, replay/idempotency, and device eligibility.
- Credential lookup and validation must happen server-side. Store a hash with a unique key ID/installation binding and explicit created, rotated, revoked timestamps; never store the raw bearer value.
- Apply request-size limits, rate limits, generic authentication errors, and safe diagnostics that do not echo credentials.
- Device credentials are bearer credentials: DPAPI protects them at rest for the current Windows user but does not defend against malware or a compromised signed-in session. This limitation must be explicit.
- Until device management/attestation is selected and validated, approval remains an administrator attestation that the organization controls the workstation.

## Multiple employer workplaces and third-party spaces

- A credential proves which installation is making a request; it does not grant blanket access to every workplace in the employee's organization.
- Each employer-run workplace is a separately configured Bouncer site with its own perimeter, published response policy, accountable manager, and site-specific employee/device eligibility. An incident at that workplace uses that workplace's configuration and roster.
- The same workstation credential can be used at another employer-run workplace. The employee must be associated with that workplace and the installation must have that workplace's separate approval; moving between employer workplaces does not require issuing a different credential.
- Third-party spaces are outside the MVP. A future visitor/contractor or one-time site-access flow could use a short-lived QR invitation, but it must create explicit, time-bounded participant/site authorization and must not grant broader employee or device privileges. A QR code alone is not proof of presence or safety.
- Until that third-party flow is designed and implemented, Bouncer does not claim coverage for incidents at third-party premises; their own emergency procedures apply.

## TDD sequence for the implementation slice

1. Database tests: pending/rejected/revoked installations cannot issue credentials; only employee-authenticated issuance for an approved installation succeeds; raw credential is never persisted; rotation invalidates the old value; revocation and cross-site attempts are rejected; audit events identify actor and installation without secrets.
2. Agent tests: DPAPI store round-trip on Windows; no plaintext configuration fallback; failed protection/storage fails closed; enrollment/status UI never logs or displays the credential; restart retrieves it only for the same Windows user.
3. Endpoint tests: valid credential can check in; malformed, revoked, rotated, wrong-scope, expired, and replayed requests fail without revealing which credential condition failed; rate-limit and TLS behavior are exercised.
4. Physical Windows validation: approved enrollment issues once, restart reuses protected credential, rotate/revoke takes effect, and no incident overlay or command is activated.

## Implementation progress (2026-12-08)

- Added an employee-authenticated RPC that issues a versioned 256-bit per-installation credential only after site approval, stores only its SHA-256 hash, supports explicit rotation, and appends issue/rotation/revocation events. Employees can revoke their own credential through the RPC; an admin revocation UI is not implemented.
- Added `workstation-check-in`, which hashes the credential before calling the service-role-only validator. Valid check-in updates `device_installations.last_seen_at`; invalid and revoked credentials receive a generic unauthorized response. The endpoint does not process incident commands and has no rate limiter yet.
- The Windows app protects the issued credential with DPAPI for the current Windows user, then uses it for authenticated check-in. If the credential is missing locally but already exists server-side, the employee must explicitly rotate it. The UI labels check-in as service connectivity and does not imply command support.
- Verification: the local migration applied successfully. `npx.cmd --yes supabase@latest test db` passes all 11 SQL files and 160 pgTAP assertions. Five Edge handler tests pass; the focused .NET suite passes (12 passed, one DPAPI test skipped in the restricted test process due to an unloaded user profile); all four credential-store tests pass in the signed-in Windows user context; and the agent build passes with zero warnings/errors. The Edge Function has not been deployed to a hosted Supabase project.
- Physical validation (2026-12-09): The user corrected the agent's Supabase URL from Studio port `54523` to API port `54521`, completed authenticated check-in, then closed and reopened the agent and completed another authenticated check-in for the same workstation request. This demonstrates credential reuse across an app restart in the same Windows profile. Explicit credential rotation remains to be tested; no incident command or restriction was activated.

## Not in this slice

- Incident declaration, push delivery, restriction/release commands, auto-start/service installation, MDM attestation, employee presence inference, or guaranteed device availability.
- Treating a successful check-in as proof that the employee is present or the overlay is enforceable.

## Open review points before expanding beyond check-in

- Employer-run secondary workplaces use the existing configured-workplace and per-site approval model. Third-party QR access remains deferred and requires a separate design for temporary site policy ownership, time limits, identity verification, revocation, and audit.
- Confirm an operational credential-revocation owner and recovery procedure with pilot IT before enabling unattended command behavior.

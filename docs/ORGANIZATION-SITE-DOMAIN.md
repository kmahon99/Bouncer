# Organization and site domain model

Status: MVP domain decision for BOU-010; implemented as an additive Supabase migration, pending database execution and review.

## MVP ownership boundary

- A **customer** is the Bouncer tenant and owns its workplace, employee, membership, device, incident, and policy records.
- A **workplace** is one operational site belonging to exactly one customer. All site-scoped records carry both `customer_id` and `workplace_id`; composite foreign keys prevent a record from combining a site or employee from another customer.
- The MVP assumes a regular office operated by one customer. A landlord/tenant or multi-business shared-building ownership model is deferred. Do not represent a property owner as a second customer admin or imply that one customer's membership grants access to another customer's workplace.

## Identity and permission model

- `customer_memberships` associates an authenticated user with a customer and has one of two membership roles: `admin` or `employee`. The former `owner`, `admin`, and `incident_manager` manager-like roles are normalized to `admin`; this preserves their incident-management membership while avoiding multiple admin role types.
- `can_publish_policies` is a separate permission, defaults to false, and is valid only for an admin. Being an admin alone does not grant policy publication.
- `workplace_policy_owner_assignments` designates the policy publisher for a workplace. A database constraint permits at most one active assignment; the target must be an admin with `can_publish_policies`, and the assigning/ending actor must be an admin in the same customer. Ended rows retain assignment history and a reason. A site with no active assignment is not ready to publish a policy or begin a pilot.
- `employees` remains the employee/person record. Its optional `auth_user_id` links an employee to a login when onboarded; it does not itself grant administrative access. `device_installations` remains associated to an employee and customer, not directly to a person inferred from a device location.
- `support_identities` is separate from customer memberships. This identifies support staff only; it grants no customer or site data access. Any future support access must use a separately authorized, scoped, time-limited, and audited grant path before implementation.

## Cross-site behavior

Employees may be associated with multiple workplaces through `employee_workplaces`, but every association must remain within the same customer. Incident, protocol, roster, location, and delivery records use composite foreign keys so their customer and workplace must match their referenced records. Device location remains a device signal and must not be treated as proof of the associated employee's presence.

## Migration and validation

Migration `20261120000100_organization_site_domain.sql` applies the membership role normalization, publication permission, support identity, and site policy-owner history model. Existing manager-like memberships become `admin` with policy publication disabled; no user is silently granted the special policy permission.

The pgTAP suite in `supabase/tests/organization_site_model.test.sql` covers role separation, publication permission, single active site owner, same-customer assignment, and permission revocation. It must be run against a disposable local Supabase database before this migration is treated as validated. This repository currently has no hosted project, so these objects describe the intended pilot data model and do not establish production authorization.

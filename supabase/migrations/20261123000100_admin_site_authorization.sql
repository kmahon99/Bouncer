-- BOU-011 foundation: scope administrative reads to explicitly assigned sites.
-- Privileged assignments are written only by a future authenticated server API.

create table public.workplace_admin_assignments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  workplace_id uuid not null,
  user_id uuid not null,
  assigned_by uuid not null,
  reason text not null check (length(trim(reason)) between 1 and 500),
  assigned_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  revocation_reason text,
  foreign key (workplace_id, customer_id)
    references public.workplaces(id, customer_id) on delete cascade,
  foreign key (customer_id, user_id)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  foreign key (customer_id, assigned_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  foreign key (customer_id, revoked_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  check ((revoked_at is null and revoked_by is null and revocation_reason is null)
      or (revoked_at is not null and revoked_by is not null and length(trim(revocation_reason)) > 0)),
  unique (id, customer_id, workplace_id)
);

create unique index workplace_one_active_admin_assignment
  on public.workplace_admin_assignments (workplace_id, user_id)
  where revoked_at is null;

create index workplace_admin_assignments_scope
  on public.workplace_admin_assignments (customer_id, workplace_id, user_id)
  where revoked_at is null;

create or replace function public.validate_workplace_admin_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_membership public.customer_memberships%rowtype;
  actor_membership public.customer_memberships%rowtype;
  site_has_admin boolean;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.customer_id is distinct from old.customer_id
      or new.workplace_id is distinct from old.workplace_id
      or new.user_id is distinct from old.user_id
      or new.assigned_by is distinct from old.assigned_by
      or new.reason is distinct from old.reason
      or new.assigned_at is distinct from old.assigned_at
      or old.revoked_at is not null then
      raise exception 'Site administrator history is immutable; only an active assignment may be revoked.'
        using errcode = '23514';
    end if;

    select * into actor_membership
    from public.customer_memberships cm
    where cm.customer_id = new.customer_id and cm.user_id = new.revoked_by;
    if not found or actor_membership.role <> 'admin' then
      raise exception 'Only a customer admin may revoke a site assignment.'
        using errcode = '23514';
    end if;

    if not exists (
      select 1 from public.workplace_admin_assignments existing
      where existing.customer_id = new.customer_id
        and existing.workplace_id = new.workplace_id
        and existing.user_id = new.revoked_by
        and existing.revoked_at is null
    ) then
      raise exception 'Only an admin assigned to the site may revoke another site assignment.'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into target_membership
  from public.customer_memberships cm
  where cm.customer_id = new.customer_id and cm.user_id = new.user_id;
  if not found or target_membership.role <> 'admin' then
    raise exception 'Only an admin member may receive a site assignment.'
      using errcode = '23514';
  end if;

  select * into actor_membership
  from public.customer_memberships cm
  where cm.customer_id = new.customer_id and cm.user_id = new.assigned_by;
  if not found or actor_membership.role <> 'admin' then
    raise exception 'Only a customer admin may assign a site administrator.'
      using errcode = '23514';
  end if;

  select exists (
    select 1 from public.workplace_admin_assignments existing
    where existing.workplace_id = new.workplace_id and existing.revoked_at is null
  ) into site_has_admin;
  if site_has_admin and not exists (
    select 1 from public.workplace_admin_assignments existing
    where existing.customer_id = new.customer_id
      and existing.workplace_id = new.workplace_id
      and existing.user_id = new.assigned_by
      and existing.revoked_at is null
  ) then
    raise exception 'An admin assigned to the site must approve additional site assignments.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger workplace_admin_assignment_guard
before insert or update on public.workplace_admin_assignments
for each row execute function public.validate_workplace_admin_assignment();

create or replace function public.prevent_assigned_admin_demotion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role <> 'admin'
    and exists (
      select 1 from public.workplace_admin_assignments wa
      where wa.customer_id = old.customer_id
        and wa.user_id = old.user_id
        and wa.revoked_at is null
    ) then
    raise exception 'Revoke active site assignments before removing admin membership.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger customer_membership_site_admin_guard
before update of role on public.customer_memberships
for each row execute function public.prevent_assigned_admin_demotion();

revoke all on function public.validate_workplace_admin_assignment() from public, anon, authenticated;
revoke all on function public.prevent_assigned_admin_demotion() from public, anon, authenticated;

create or replace function public.can_manage_workplace(target_workplace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workplace_admin_assignments wa
    join public.customer_memberships cm
      on cm.customer_id = wa.customer_id and cm.user_id = wa.user_id
    where wa.workplace_id = target_workplace_id
      and wa.user_id = (select auth.uid())
      and wa.revoked_at is null
      and cm.role = 'admin'
  );
$$;

create or replace function public.can_manage_incidents(target_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workplaces w
    where w.customer_id = target_customer_id
      and public.can_manage_workplace(w.id)
  );
$$;

revoke all on function public.can_manage_workplace(uuid) from public, anon;
grant execute on function public.can_manage_workplace(uuid) to authenticated;
revoke all on function public.can_manage_incidents(uuid) from public, anon;
grant execute on function public.can_manage_incidents(uuid) to authenticated;

alter table public.workplace_admin_assignments enable row level security;
grant select on public.workplace_admin_assignments to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.workplace_admin_assignments from anon, authenticated;
revoke select on public.workplace_admin_assignments from anon;
grant all on public.workplace_admin_assignments to service_role;
create policy workplace_admin_assignments_read_scope on public.workplace_admin_assignments
  for select to authenticated
  using (user_id = (select auth.uid()) or public.can_manage_workplace(workplace_id));

drop policy if exists customers_read_managers on public.customers;
create policy customers_read_managers on public.customers
  for select to authenticated using (public.can_manage_incidents(id));

drop policy if exists memberships_read_self_or_managers on public.customer_memberships;
create policy memberships_read_self_or_managers on public.customer_memberships
  for select to authenticated
  using (user_id = (select auth.uid()) or public.can_manage_incidents(customer_id));

drop policy if exists workplaces_read_customer on public.workplaces;
create policy workplaces_read_customer on public.workplaces
  for select to authenticated using (public.can_manage_workplace(id));

drop policy if exists employees_read_customer on public.employees;
create policy employees_read_customer on public.employees
  for select to authenticated using (
    exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = employees.id
        and public.can_manage_workplace(ew.workplace_id)
    )
  );

drop policy if exists employee_workplaces_read_customer on public.employee_workplaces;
create policy employee_workplaces_read_customer on public.employee_workplaces
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists incident_types_read_customer on public.incident_types;
create policy incident_types_read_customer on public.incident_types
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists protocols_read_customer on public.incident_protocol_versions;
create policy protocols_read_customer on public.incident_protocol_versions
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists incidents_read_customer on public.incidents;
create policy incidents_read_customer on public.incidents
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists incident_roster_read_customer on public.incident_roster;
create policy incident_roster_read_customer on public.incident_roster
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists devices_read_managers on public.device_installations;
create policy devices_read_managers on public.device_installations
  for select to authenticated using (
    exists (
      select 1 from public.employee_workplaces ew
      where ew.employee_id = device_installations.employee_id
        and public.can_manage_workplace(ew.workplace_id)
    )
  );

drop policy if exists events_read_managers on public.incident_events;
create policy events_read_managers on public.incident_events
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists deliveries_read_managers on public.push_deliveries;
create policy deliveries_read_managers on public.push_deliveries
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists locations_read_managers on public.location_observations;
create policy locations_read_managers on public.location_observations
  for select to authenticated using (public.can_manage_workplace(workplace_id));

drop policy if exists workplace_policy_owners_read_managers on public.workplace_policy_owner_assignments;
create policy workplace_policy_owners_read_managers on public.workplace_policy_owner_assignments
  for select to authenticated using (public.can_manage_workplace(workplace_id));

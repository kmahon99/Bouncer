-- BOU-010: make the MVP organization/site identity and policy ownership rules explicit.
-- This migration preserves existing manager access by mapping the former manager-like
-- membership roles to the single agreed admin role. Policy publication remains opt-in.

alter table public.customer_memberships
  drop constraint if exists customer_memberships_role_check;

update public.customer_memberships
set role = 'admin'
where role in ('owner', 'admin', 'incident_manager');

alter table public.customer_memberships
  add column can_publish_policies boolean not null default false,
  add constraint customer_memberships_role_check
    check (role in ('admin', 'employee')),
  add constraint customer_memberships_policy_publisher_admin_check
    check (not can_publish_policies or role = 'admin'),
  add constraint customer_memberships_customer_user_permission_unique
    unique (customer_id, user_id, can_publish_policies);

create table public.support_identities (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- One active publisher assignment per workplace, with ended assignments retained
-- so changes can be audited. A workplace without an assignment is not ready to
-- publish a policy or begin a pilot.
create table public.workplace_policy_owner_assignments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null,
  workplace_id uuid not null,
  user_id uuid not null,
  assigned_by uuid not null,
  reason text not null check (length(trim(reason)) between 1 and 500),
  assigned_at timestamptz not null default now(),
  ended_by uuid,
  ended_at timestamptz,
  end_reason text,
  foreign key (workplace_id, customer_id)
    references public.workplaces(id, customer_id) on delete cascade,
  foreign key (customer_id, user_id)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  foreign key (customer_id, assigned_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  foreign key (customer_id, ended_by)
    references public.customer_memberships(customer_id, user_id) on delete restrict,
  check ((ended_at is null and ended_by is null and end_reason is null)
      or (ended_at is not null and ended_by is not null and length(trim(end_reason)) > 0)),
  unique (id, customer_id, workplace_id)
);

create unique index workplace_one_active_policy_owner
  on public.workplace_policy_owner_assignments (workplace_id)
  where ended_at is null;

create index workplace_policy_owner_history
  on public.workplace_policy_owner_assignments (workplace_id, assigned_at desc);

create or replace function public.validate_workplace_policy_owner_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_membership public.customer_memberships%rowtype;
  actor_membership public.customer_memberships%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.customer_id is distinct from old.customer_id
      or new.workplace_id is distinct from old.workplace_id
      or new.user_id is distinct from old.user_id
      or new.assigned_by is distinct from old.assigned_by
      or new.reason is distinct from old.reason
      or new.assigned_at is distinct from old.assigned_at
      or old.ended_at is not null then
      raise exception 'Policy owner history is immutable; only an active assignment may be ended.'
        using errcode = '23514';
    end if;

    select * into actor_membership
    from public.customer_memberships cm
    where cm.customer_id = new.customer_id and cm.user_id = new.ended_by;

    if not found or actor_membership.role <> 'admin' then
      raise exception 'Only a customer admin may end a policy owner assignment.'
        using errcode = '23514';
    end if;
    return new;
  end if;

  select * into owner_membership
  from public.customer_memberships cm
  where cm.customer_id = new.customer_id and cm.user_id = new.user_id;

  if not found or owner_membership.role <> 'admin' or not owner_membership.can_publish_policies then
    raise exception 'The designated policy owner must be an admin with policy publication permission.'
      using errcode = '23514';
  end if;

  select * into actor_membership
  from public.customer_memberships cm
  where cm.customer_id = new.customer_id and cm.user_id = new.assigned_by;

  if not found or actor_membership.role <> 'admin' then
    raise exception 'Only a customer admin may assign a policy owner.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workplace_policy_owner_assignment_guard
before insert or update on public.workplace_policy_owner_assignments
for each row execute function public.validate_workplace_policy_owner_assignment();

create or replace function public.prevent_policy_owner_permission_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.role <> 'admin' or not new.can_publish_policies)
    and exists (
      select 1 from public.workplace_policy_owner_assignments po
      where po.customer_id = old.customer_id
        and po.user_id = old.user_id
        and po.ended_at is null
    ) then
    raise exception 'End the active site policy owner assignment before removing admin or publication permission.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger customer_membership_policy_owner_guard
before update of role, can_publish_policies on public.customer_memberships
for each row execute function public.prevent_policy_owner_permission_removal();

revoke all on function public.validate_workplace_policy_owner_assignment() from public, anon, authenticated;
revoke all on function public.prevent_policy_owner_permission_removal() from public, anon, authenticated;

create or replace function public.can_manage_incidents(target_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.customer_memberships cm
    where cm.customer_id = target_customer_id
      and cm.user_id = (select auth.uid())
      and cm.role = 'admin'
  );
$$;

revoke all on function public.can_manage_incidents(uuid) from public, anon;
grant execute on function public.can_manage_incidents(uuid) to authenticated;

alter table public.support_identities enable row level security;
alter table public.workplace_policy_owner_assignments enable row level security;

grant select on public.support_identities, public.workplace_policy_owner_assignments to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.support_identities, public.workplace_policy_owner_assignments from anon, authenticated;
revoke select on public.support_identities, public.workplace_policy_owner_assignments from anon;
grant all on public.support_identities, public.workplace_policy_owner_assignments to service_role;

create policy support_identities_read_self on public.support_identities
  for select to authenticated using (user_id = (select auth.uid()));
create policy workplace_policy_owners_read_managers on public.workplace_policy_owner_assignments
  for select to authenticated using (public.can_manage_incidents(customer_id));

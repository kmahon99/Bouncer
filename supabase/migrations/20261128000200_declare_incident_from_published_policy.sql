-- BOU-030/031 foundation: create authenticated site incidents from an immutable
-- published procedure snapshot and append the declaration to the audit timeline.
alter table public.incidents add column policy_snapshot jsonb;

update public.incidents i
set policy_snapshot = pg_catalog.jsonb_build_object(
  'incidentTypeId', it.id,
  'incidentTypeName', it.name,
  'policyVersionId', pv.id,
  'version', pv.version,
  'instructions', pv.instructions,
  'assemblyPoints', pv.assembly_points,
  'publishedAt', pv.published_at
)
from public.incident_types it, public.incident_protocol_versions pv
where it.id = i.incident_type_id and pv.id = i.protocol_version_id;

alter table public.incidents
  alter column policy_snapshot set not null,
  add constraint incidents_policy_snapshot_object_check
    check (pg_catalog.jsonb_typeof(policy_snapshot) = 'object');

create or replace function public.prevent_incident_snapshot_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.customer_id is distinct from old.customer_id
    or new.workplace_id is distinct from old.workplace_id
    or new.incident_type_id is distinct from old.incident_type_id
    or new.protocol_version_id is distinct from old.protocol_version_id
    or new.policy_snapshot is distinct from old.policy_snapshot then
    raise exception 'Incident procedure snapshots and identity are immutable.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger incident_snapshot_immutable
before update on public.incidents
for each row execute function public.prevent_incident_snapshot_mutation();
revoke all on function public.prevent_incident_snapshot_mutation() from public, anon, authenticated;

create or replace function public.declare_workplace_incident(
  p_workplace_id uuid,
  p_incident_type_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_customer_id uuid;
  target_type public.incident_types%rowtype;
  active_policy public.incident_protocol_versions%rowtype;
  new_incident_id uuid;
  snapshot jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  -- Serialize declarations per workplace and coordinate policy selection with
  -- publication, which also locks the incident type row.
  select w.customer_id into target_customer_id
  from public.workplaces w
  where w.id = p_workplace_id
  for update;
  if not found or not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;

  select * into target_type
  from public.incident_types it
  where it.id = p_incident_type_id
    and it.workplace_id = p_workplace_id
    and it.customer_id = target_customer_id
    and it.active
  for update;
  if not found then
    raise exception 'The active incident type was not found for this workplace.' using errcode = '22023';
  end if;

  select * into active_policy
  from public.incident_protocol_versions pv
  where pv.incident_type_id = target_type.id and pv.published_at is not null
  order by pv.version desc
  limit 1;
  if not found then
    raise exception 'No published policy exists for this incident type.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.incidents i
    where i.workplace_id = p_workplace_id and i.status = 'active'
  ) then
    raise exception 'An active incident already exists for this workplace.' using errcode = '23505';
  end if;

  snapshot := pg_catalog.jsonb_build_object(
    'incidentTypeId', target_type.id,
    'incidentTypeName', target_type.name,
    'policyVersionId', active_policy.id,
    'version', active_policy.version,
    'instructions', active_policy.instructions,
    'assemblyPoints', active_policy.assembly_points,
    'publishedAt', active_policy.published_at
  );

  insert into public.incidents (
    customer_id, workplace_id, incident_type_id, protocol_version_id,
    policy_snapshot, status, declared_by
  ) values (
    target_customer_id, p_workplace_id, target_type.id, active_policy.id,
    snapshot, 'active', auth.uid()
  ) returning id into new_incident_id;

  insert into public.incident_events (
    customer_id, workplace_id, incident_id, actor_user_id,
    event_type, details
  ) values (
    target_customer_id, p_workplace_id, new_incident_id, auth.uid(),
    'incident_declared',
    pg_catalog.jsonb_build_object(
      'old_state', null,
      'new_state', 'active',
      'policy_version_id', active_policy.id,
      'policy_version', active_policy.version,
      'incident_type_name', target_type.name
    )
  );

  return new_incident_id;
end;
$$;

revoke all on function public.declare_workplace_incident(uuid, uuid) from public, anon, authenticated;
grant execute on function public.declare_workplace_incident(uuid, uuid) to authenticated;

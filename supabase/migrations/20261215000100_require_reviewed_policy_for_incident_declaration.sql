-- Tie an administrator's confirmation to the exact immutable procedure version
-- displayed in the review dialog. Remove the old signature so stale clients
-- cannot bypass the check.
drop function public.declare_workplace_incident(uuid, uuid);

create function public.declare_workplace_incident(
  p_workplace_id uuid,
  p_incident_type_id uuid,
  p_expected_protocol_version_id uuid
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

  select w.customer_id into target_customer_id
  from public.workplaces w
  where w.id = p_workplace_id
  for update;
  if not found or not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Administrator is not assigned to this workplace.' using errcode = '42501';
  end if;

  -- Policy publication takes the same incident type lock, preventing a version
  -- change between this check and the snapshot insert.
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
  if p_expected_protocol_version_id is null
    or active_policy.id is distinct from p_expected_protocol_version_id then
    raise exception 'The published policy changed after review. Reload it and confirm the current version.' using errcode = '40001';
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

revoke all on function public.declare_workplace_incident(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.declare_workplace_incident(uuid, uuid, uuid) to authenticated;

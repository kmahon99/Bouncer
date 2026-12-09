-- BOU-020 foundation: a site policy must be explicitly published by its
-- designated policy owner before an incident can use it.
alter table public.incident_protocol_versions
  add column published_at timestamptz,
  add column published_by uuid references auth.users(id) on delete set null,
  add constraint incident_protocol_publication_pair_check
    check ((published_at is null and published_by is null) or published_at is not null);

create index incident_protocol_published_versions
  on public.incident_protocol_versions (incident_type_id, published_at desc)
  where published_at is not null;

create table public.workplace_policy_events (
  id bigint generated always as identity primary key,
  customer_id uuid not null,
  workplace_id uuid not null,
  incident_type_id uuid not null,
  protocol_version_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type = 'policy_published'),
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default pg_catalog.now(),
  foreign key (incident_type_id, customer_id, workplace_id)
    references public.incident_types(id, customer_id, workplace_id),
  foreign key (protocol_version_id, customer_id, workplace_id)
    references public.incident_protocol_versions(id, customer_id, workplace_id)
);

alter table public.workplace_policy_events enable row level security;
grant select on public.workplace_policy_events to authenticated;
revoke insert, update, delete, truncate, references, trigger
  on public.workplace_policy_events from anon, authenticated;
revoke select on public.workplace_policy_events from anon;
grant all on public.workplace_policy_events to service_role;
create policy workplace_policy_events_read_managers on public.workplace_policy_events
  for select to authenticated using (public.can_manage_workplace(workplace_id));

create or replace function public.prevent_published_policy_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.published_at is not null then
    raise exception 'Published policy versions are immutable.' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger published_policy_immutable
before update or delete on public.incident_protocol_versions
for each row execute function public.prevent_published_policy_mutation();
revoke all on function public.prevent_published_policy_mutation() from public, anon, authenticated;

create or replace function public.publish_workplace_policy(
  p_incident_type_id uuid,
  p_instructions text,
  p_assembly_points jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_type public.incident_types%rowtype;
  next_version integer;
  new_protocol_id uuid;
  assembly_point jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_instructions is null or length(pg_catalog.btrim(p_instructions)) not between 1 and 4000 then
    raise exception 'Policy instructions must contain 1 to 4000 characters.' using errcode = '22023';
  end if;
  if p_assembly_points is null or pg_catalog.jsonb_typeof(p_assembly_points) <> 'array'
    or pg_catalog.jsonb_array_length(p_assembly_points) < 1 then
    raise exception 'At least one assembly point is required.' using errcode = '22023';
  end if;

  select * into target_type
  from public.incident_types it
  where it.id = p_incident_type_id and it.active
  for update;
  if not found then
    raise exception 'The active incident type was not found.' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.workplace_policy_owner_assignments po
    join public.customer_memberships cm
      on cm.customer_id = po.customer_id and cm.user_id = po.user_id
    where po.customer_id = target_type.customer_id
      and po.workplace_id = target_type.workplace_id
      and po.user_id = auth.uid()
      and po.ended_at is null
      and cm.role = 'admin'
      and cm.can_publish_policies
  ) then
    raise exception 'Only the designated workplace policy owner may publish a policy.' using errcode = '42501';
  end if;

  for assembly_point in select value from pg_catalog.jsonb_array_elements(p_assembly_points)
  loop
    if pg_catalog.jsonb_typeof(assembly_point) is distinct from 'object'
      or pg_catalog.jsonb_typeof(assembly_point -> 'name') is distinct from 'string'
      or length(pg_catalog.btrim(assembly_point ->> 'name')) not between 1 and 120
      or pg_catalog.jsonb_typeof(assembly_point -> 'latitude') is distinct from 'number'
      or pg_catalog.jsonb_typeof(assembly_point -> 'longitude') is distinct from 'number'
      or pg_catalog.jsonb_typeof(assembly_point -> 'radiusMeters') is distinct from 'number'
      or (case when pg_catalog.jsonb_typeof(assembly_point -> 'latitude') = 'number'
        then (assembly_point ->> 'latitude')::double precision not between -90 and 90 else true end)
      or (case when pg_catalog.jsonb_typeof(assembly_point -> 'longitude') = 'number'
        then (assembly_point ->> 'longitude')::double precision not between -180 and 180 else true end)
      or (case when pg_catalog.jsonb_typeof(assembly_point -> 'radiusMeters') = 'number'
        then (assembly_point ->> 'radiusMeters')::double precision <= 0 else true end) then
      raise exception 'Each assembly point must have a name, valid coordinates, and positive radius.' using errcode = '22023';
    end if;
  end loop;

  select coalesce(max(pv.version), 0) + 1 into next_version
  from public.incident_protocol_versions pv
  where pv.incident_type_id = target_type.id;

  insert into public.incident_protocol_versions (
    customer_id, workplace_id, incident_type_id, version, instructions,
    assembly_points, created_by, published_at, published_by
  ) values (
    target_type.customer_id, target_type.workplace_id, target_type.id,
    next_version, pg_catalog.btrim(p_instructions), p_assembly_points,
    auth.uid(), pg_catalog.now(), auth.uid()
  ) returning id into new_protocol_id;

  insert into public.workplace_policy_events (
    customer_id, workplace_id, incident_type_id, protocol_version_id,
    actor_user_id, event_type, details
  ) values (
    target_type.customer_id, target_type.workplace_id, target_type.id,
    new_protocol_id, auth.uid(), 'policy_published',
    pg_catalog.jsonb_build_object('version', next_version, 'assembly_point_count', pg_catalog.jsonb_array_length(p_assembly_points))
  );

  return new_protocol_id;
end;
$$;

revoke all on function public.publish_workplace_policy(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.publish_workplace_policy(uuid, text, jsonb) to authenticated;

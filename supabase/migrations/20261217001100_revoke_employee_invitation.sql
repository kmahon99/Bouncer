alter table public.employee_invitations
  add column id uuid not null default gen_random_uuid() unique,
  add column revoked_by uuid,
  add column revoked_at timestamptz,
  add foreign key (customer_id, revoked_by) references public.customer_memberships(customer_id, user_id),
  add constraint employee_invitation_revocation_evidence check (
    (revoked_by is null and revoked_at is null)
    or (revoked_by is not null and revoked_at is not null and superseded_at is not null
      and revoked_at = superseded_at and accepted_at is null)
  );

create function public.revoke_workplace_employee_invitation(p_workplace_id uuid, p_employee_id uuid, p_invitation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  revoked_time timestamptz := pg_catalog.clock_timestamp();
begin
  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Workplace administrator access is required.' using errcode = '42501';
  end if;

  -- Acceptance already rejects superseded tokens. Record the actor and
  -- preserve the revocation separately from automatic replacement.
  update public.employee_invitations i
  set superseded_at = revoked_time, revoked_at = revoked_time, revoked_by = auth.uid()
  where i.id = p_invitation_id and i.workplace_id = p_workplace_id and i.employee_id = p_employee_id
    and i.accepted_at is null and i.superseded_at is null and i.expires_at > revoked_time
    and exists (
      select 1 from public.employee_workplaces ew
      where ew.customer_id = i.customer_id and ew.employee_id = i.employee_id
        and ew.workplace_id = i.workplace_id
    );
  return found;
end;
$$;

revoke all on function public.revoke_workplace_employee_invitation(uuid, uuid, uuid) from public, anon;
grant execute on function public.revoke_workplace_employee_invitation(uuid, uuid, uuid) to authenticated;

drop function public.get_workplace_employee_onboarding(uuid);

create function public.get_workplace_employee_onboarding(p_workplace_id uuid)
returns table (
  employee_id uuid, status text, issued_at timestamptz, expires_at timestamptz, accepted_at timestamptz,
  email_status text, email_status_at timestamptz, invitation_id uuid, revoked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Workplace administrator access is required.' using errcode = '42501';
  end if;

  return query
  select e.id,
    case
      when i.accepted_at is not null and i.accepted_by = e.auth_user_id then 'accepted'
      when e.auth_user_id is not null then 'account_linked'
      when i.issued_at is null then 'not_invited'
      when i.accepted_at is not null or i.invited_email <> e.work_email then 'invalidated'
      when i.revoked_at is not null then 'revoked'
      when i.expires_at <= now() then 'expired'
      else 'awaiting_acceptance'
    end,
    i.issued_at, i.expires_at, i.accepted_at, i.email_status, i.email_status_at, i.id, i.revoked_at
  from public.employee_workplaces ew
  join public.employees e on e.id = ew.employee_id and e.customer_id = ew.customer_id
  left join lateral (
    select ei.issued_at, ei.expires_at, ei.accepted_at, ei.accepted_by, ei.invited_email,
      ei.email_status, ei.email_status_at, ei.id, ei.revoked_at
    from public.employee_invitations ei
    where ei.employee_id = e.id and ei.customer_id = ew.customer_id and ei.workplace_id = ew.workplace_id
      and (ei.superseded_at is null or ei.revoked_at is not null)
    order by (ei.superseded_at is null) desc, ei.issued_at desc, ei.expires_at desc, ei.accepted_at desc nulls last
    limit 1
  ) i on true
  where ew.workplace_id = p_workplace_id
  order by e.id;
end;
$$;

revoke all on function public.get_workplace_employee_onboarding(uuid) from public, anon;
grant execute on function public.get_workplace_employee_onboarding(uuid) to authenticated;

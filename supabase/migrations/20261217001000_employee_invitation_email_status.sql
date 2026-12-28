alter table public.employee_invitations
  add column email_status text check (email_status in ('accepted', 'failed')),
  add column email_status_at timestamptz,
  add constraint employee_invitation_email_status_timestamp
    check ((email_status is null) = (email_status_at is null));

create function public.record_employee_invitation_email(p_token uuid, p_status text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with recorded as (
    update public.employee_invitations
    set email_status = p_status, email_status_at = pg_catalog.clock_timestamp()
    where token_hash = pg_catalog.sha256(pg_catalog.uuid_send(p_token))
      and email_status is null and p_status in ('accepted', 'failed')
    returning 1
  )
  select exists (select 1 from recorded);
$$;

revoke all on function public.record_employee_invitation_email(uuid, text) from public, anon, authenticated;
grant execute on function public.record_employee_invitation_email(uuid, text) to service_role;

drop function public.get_workplace_employee_onboarding(uuid);

create function public.get_workplace_employee_onboarding(p_workplace_id uuid)
returns table (
  employee_id uuid, status text, issued_at timestamptz, expires_at timestamptz, accepted_at timestamptz,
  email_status text, email_status_at timestamptz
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
      when i.expires_at <= now() then 'expired'
      else 'awaiting_acceptance'
    end,
    i.issued_at, i.expires_at, i.accepted_at, i.email_status, i.email_status_at
  from public.employee_workplaces ew
  join public.employees e on e.id = ew.employee_id and e.customer_id = ew.customer_id
  left join lateral (
    select ei.issued_at, ei.expires_at, ei.accepted_at, ei.accepted_by, ei.invited_email,
      ei.email_status, ei.email_status_at
    from public.employee_invitations ei
    where ei.employee_id = e.id and ei.customer_id = ew.customer_id and ei.workplace_id = ew.workplace_id
      and ei.superseded_at is null
    order by ei.issued_at desc, ei.expires_at desc, ei.accepted_at desc nulls last
    limit 1
  ) i on true
  where ew.workplace_id = p_workplace_id
  order by e.id;
end;
$$;

revoke all on function public.get_workplace_employee_onboarding(uuid) from public, anon;
grant execute on function public.get_workplace_employee_onboarding(uuid) to authenticated;

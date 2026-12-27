create function public.get_workplace_employee_onboarding(p_workplace_id uuid)
returns table (employee_id uuid, status text, issued_at timestamptz, expires_at timestamptz, accepted_at timestamptz)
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
    i.issued_at, i.expires_at, i.accepted_at
  from public.employee_workplaces ew
  join public.employees e on e.id = ew.employee_id and e.customer_id = ew.customer_id
  left join lateral (
    select ei.issued_at, ei.expires_at, ei.accepted_at, ei.accepted_by, ei.invited_email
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

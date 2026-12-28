create function public.get_workplace_employee_invitation_history(p_workplace_id uuid, p_employee_id uuid)
returns table (
  issued_at timestamptz, expires_at timestamptz, email_status text, email_status_at timestamptz,
  accepted_at timestamptz, revoked_at timestamptz, superseded_at timestamptz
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
  select i.issued_at, i.expires_at, i.email_status, i.email_status_at,
    i.accepted_at, i.revoked_at, i.superseded_at
  from public.employee_invitations i
  join public.employee_workplaces ew on ew.employee_id = i.employee_id
    and ew.customer_id = i.customer_id and ew.workplace_id = i.workplace_id
  where i.workplace_id = p_workplace_id and i.employee_id = p_employee_id
  order by i.issued_at desc, i.id desc
  limit 20;
end;
$$;

revoke all on function public.get_workplace_employee_invitation_history(uuid, uuid) from public, anon;
grant execute on function public.get_workplace_employee_invitation_history(uuid, uuid) to authenticated;

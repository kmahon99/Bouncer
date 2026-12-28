-- The invitation secret is the only input. Return one bit and never expose
-- identity, workplace, expiration, or why a token cannot be used.
create function public.is_employee_invitation_pending(p_token uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employee_invitations i
    join public.employees e on e.id = i.employee_id and e.customer_id = i.customer_id
    join public.employee_workplaces ew on ew.employee_id = e.id and ew.customer_id = e.customer_id
      and ew.workplace_id = i.workplace_id
    where i.token_hash = pg_catalog.sha256(pg_catalog.uuid_send(p_token))
      and i.accepted_at is null and i.superseded_at is null and i.expires_at > now()
      and e.active and e.auth_user_id is null and e.work_email = i.invited_email
      and not exists (
        select 1 from public.employee_workplaces other
        where other.employee_id = e.id and other.workplace_id <> i.workplace_id
      )
  );
$$;

revoke all on function public.is_employee_invitation_pending(uuid) from public;
grant execute on function public.is_employee_invitation_pending(uuid) to anon, authenticated;

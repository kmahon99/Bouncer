create function public.prepare_employee_invitation_email(p_workplace_id uuid, p_employee_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation_token uuid;
  recipient text;
begin
  invitation_token := public.issue_employee_invitation(p_workplace_id, p_employee_id);
  select invited_email into strict recipient from public.employee_invitations
    where token_hash = pg_catalog.sha256(pg_catalog.uuid_send(invitation_token));
  return pg_catalog.jsonb_build_object('token', invitation_token, 'email', recipient);
end;
$$;

revoke all on function public.prepare_employee_invitation_email(uuid, uuid) from public, anon;
grant execute on function public.prepare_employee_invitation_email(uuid, uuid) to authenticated;

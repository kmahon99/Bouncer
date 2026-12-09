-- Do not leave an active policy owner without the workplace scope that permits
-- their policy responsibilities. Transfer/end ownership before revoking access.

create or replace function public.prevent_policy_owner_site_admin_revocation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.revoked_at is null
    and new.revoked_at is not null
    and exists (
      select 1 from public.workplace_policy_owner_assignments po
      where po.customer_id = old.customer_id
        and po.workplace_id = old.workplace_id
        and po.user_id = old.user_id
        and po.ended_at is null
    ) then
    raise exception 'End or transfer active policy ownership before revoking workplace admin access.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workplace_policy_owner_assignment_revocation_guard
before update of revoked_at on public.workplace_admin_assignments
for each row execute function public.prevent_policy_owner_site_admin_revocation();

revoke all on function public.prevent_policy_owner_site_admin_revocation() from public, anon, authenticated;

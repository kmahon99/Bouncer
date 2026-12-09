-- Tighten site scope for customer membership reads and policy-owner designation.

create or replace function public.can_view_customer_membership(
  target_customer_id uuid,
  target_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id = (select auth.uid())
    or exists (
      select 1
      from public.customer_memberships viewer
      join public.workplace_admin_assignments viewer_site
        on viewer_site.customer_id = viewer.customer_id
       and viewer_site.user_id = viewer.user_id
      where viewer.customer_id = target_customer_id
        and viewer.user_id = (select auth.uid())
        and viewer.role = 'admin'
        and viewer_site.revoked_at is null
        and (
          exists (
            select 1 from public.workplace_admin_assignments target_site
            where target_site.customer_id = target_customer_id
              and target_site.workplace_id = viewer_site.workplace_id
              and target_site.user_id = target_user_id
              and target_site.revoked_at is null
          )
          or exists (
            select 1
            from public.employees e
            join public.employee_workplaces ew on ew.employee_id = e.id
            where e.customer_id = target_customer_id
              and e.auth_user_id = target_user_id
              and ew.workplace_id = viewer_site.workplace_id
          )
        )
    );
$$;

revoke all on function public.can_view_customer_membership(uuid, uuid) from public, anon;
grant execute on function public.can_view_customer_membership(uuid, uuid) to authenticated;

drop policy if exists memberships_read_self_or_managers on public.customer_memberships;
create policy memberships_read_self_or_site_admins on public.customer_memberships
  for select to authenticated
  using (public.can_view_customer_membership(customer_id, user_id));

create or replace function public.require_site_admin_for_policy_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.workplace_admin_assignments wa
    where wa.customer_id = new.customer_id
      and wa.workplace_id = new.workplace_id
      and wa.user_id = new.user_id
      and wa.revoked_at is null
  ) then
    raise exception 'The policy owner must also be assigned as an admin for this workplace.'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.workplace_admin_assignments wa
    where wa.customer_id = new.customer_id
      and wa.workplace_id = new.workplace_id
      and wa.user_id = new.assigned_by
      and wa.revoked_at is null
  ) then
    raise exception 'Only an admin assigned to this workplace may designate its policy owner.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workplace_policy_owner_site_scope_guard
before insert or update on public.workplace_policy_owner_assignments
for each row execute function public.require_site_admin_for_policy_owner();

revoke all on function public.require_site_admin_for_policy_owner() from public, anon, authenticated;

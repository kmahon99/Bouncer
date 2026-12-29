create function public.update_unlinked_workplace_employee(
  p_workplace_id uuid, p_employee_id uuid, p_full_name text, p_work_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  employee public.employees%rowtype;
  full_name_input text := pg_catalog.btrim(p_full_name);
  work_email_input text := pg_catalog.lower(pg_catalog.btrim(p_work_email));
begin
  if not public.can_manage_workplace(p_workplace_id) then
    raise exception 'Workplace administrator access is required.' using errcode = '42501';
  end if;
  if full_name_input is null or pg_catalog.length(full_name_input) not between 1 and 160
    or full_name_input ~ '[[:cntrl:]]' then
    raise exception 'Enter a full name of 1 to 160 characters.' using errcode = '22023';
  end if;
  if work_email_input is null or pg_catalog.length(work_email_input) > 254
    or work_email_input !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:].]+([.][^@[:space:][:cntrl:].]+)+$' then
    raise exception 'Enter a valid work email address.' using errcode = '22023';
  end if;

  -- Match the lock ordering of invitation issuance and acceptance.
  select e.* into employee from public.employees e
  join public.employee_workplaces ew on ew.employee_id = e.id and ew.customer_id = e.customer_id
  where e.id = p_employee_id and ew.workplace_id = p_workplace_id and e.active and e.auth_user_id is null
  for update of e;
  if not found or exists (
    select 1 from public.employee_workplaces ew
    where ew.employee_id = p_employee_id and ew.workplace_id <> p_workplace_id
  ) then
    raise exception 'Choose an active, unlinked employee assigned only to this workplace.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.employee_invitations i where i.employee_id = employee.id
      and i.accepted_at is null and i.superseded_at is null and i.expires_at > pg_catalog.clock_timestamp()
  ) then
    raise exception 'Revoke the pending invitation before editing this employee.' using errcode = '23514';
  end if;

  update public.employees set full_name = full_name_input, work_email = work_email_input
  where id = employee.id and customer_id = employee.customer_id;
  return employee.id;
exception when unique_violation then
  raise exception 'This work email is already on the organization roster.' using errcode = '23505';
end;
$$;

revoke all on function public.update_unlinked_workplace_employee(uuid, uuid, text, text) from public, anon;
grant execute on function public.update_unlinked_workplace_employee(uuid, uuid, text, text) to authenticated;

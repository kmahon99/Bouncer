create function public.add_workplace_employee(p_workplace_id uuid, p_full_name text, p_work_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  workplace_customer_id uuid;
  employee_id uuid;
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

  select w.customer_id into strict workplace_customer_id
  from public.workplaces w where w.id = p_workplace_id;

  insert into public.employees (customer_id, full_name, work_email)
  values (workplace_customer_id, full_name_input, work_email_input)
  on conflict (customer_id, lower(work_email)) do nothing
  returning id into employee_id;

  if employee_id is null then
    raise exception 'This work email is already on the organization roster.' using errcode = '23505';
  end if;

  insert into public.employee_workplaces (customer_id, employee_id, workplace_id)
  values (workplace_customer_id, employee_id, p_workplace_id);
  return employee_id;
end;
$$;

revoke all on function public.add_workplace_employee(uuid, text, text) from public, anon;
grant execute on function public.add_workplace_employee(uuid, text, text) to authenticated;

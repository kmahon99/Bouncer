-- Phone enrollment has already authenticated and linked its employee account;
-- preserve that existing flow as approved while workstations remain pending.
create or replace function public.register_employee_device(
  p_expo_push_token text,
  p_device_name text default null,
  p_platform text default 'android'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_employee record;
  installation_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_platform <> 'android' then
    raise exception 'Only Android employee phones can be registered in this MVP slice.' using errcode = '22023';
  end if;

  if p_expo_push_token is null
    or length(p_expo_push_token) > 255
    or p_expo_push_token !~ '^ExponentPushToken\[[A-Za-z0-9_-]+\]$' then
    raise exception 'A valid Expo push token is required.' using errcode = '22023';
  end if;

  if p_device_name is not null and length(p_device_name) > 120 then
    raise exception 'Device name must be 120 characters or fewer.' using errcode = '22023';
  end if;

  select e.id, e.customer_id into linked_employee
  from public.employees e
  join public.employee_workplaces ew on ew.employee_id = e.id and ew.customer_id = e.customer_id
  join public.customer_memberships cm on cm.customer_id = e.customer_id and cm.user_id = auth.uid()
  where e.auth_user_id = auth.uid()
    and e.active
    and cm.role = 'employee'
  order by ew.created_at
  limit 1;

  if not found then
    raise exception 'No active employee account is linked to this user.' using errcode = '42501';
  end if;

  insert into public.device_installations (
    customer_id, employee_id, device_kind, platform, device_name,
    expo_push_token, active, enrollment_status, last_seen_at
  ) values (
    linked_employee.customer_id, linked_employee.id, 'employee_phone', p_platform,
    nullif(trim(p_device_name), ''), p_expo_push_token, true, 'approved', pg_catalog.now()
  )
  on conflict (expo_push_token) do update
    set device_name = excluded.device_name,
        active = true,
        enrollment_status = 'approved',
        last_seen_at = pg_catalog.now()
    where public.device_installations.employee_id = excluded.employee_id
      and public.device_installations.customer_id = excluded.customer_id
  returning id into installation_id;

  if installation_id is null then
    raise exception 'Push token is already registered to another employee.' using errcode = '23505';
  end if;

  return installation_id;
end;
$$;

revoke all on function public.register_employee_device(text, text, text) from public, anon, authenticated;
grant execute on function public.register_employee_device(text, text, text) to authenticated;

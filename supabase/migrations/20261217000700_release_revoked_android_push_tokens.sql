-- Keep installation IDs and incident history while releasing tokens that
-- belong to registrations already disabled for delivery.
update public.device_installations
set expo_push_token = null
where device_kind = 'employee_phone' and platform = 'android'
  and not active and expo_push_token is not null;

create or replace function public.unregister_employee_device(p_expo_push_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_employee record;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select e.id, e.customer_id into linked_employee
  from public.employees e
  join public.customer_memberships cm on cm.customer_id = e.customer_id and cm.user_id = auth.uid()
  where e.auth_user_id = auth.uid()
    and cm.role = 'employee'
  limit 1;

  if not found then
    raise exception 'No employee account is linked to this user.' using errcode = '42501';
  end if;

  update public.device_installations
  set active = false,
      expo_push_token = case
        when device_kind = 'employee_phone' and platform = 'android' then null
        else expo_push_token
      end
  where customer_id = linked_employee.customer_id
    and employee_id = linked_employee.id
    and expo_push_token = p_expo_push_token;

  return found;
end;
$$;

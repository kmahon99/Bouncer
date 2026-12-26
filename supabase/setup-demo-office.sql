-- Run inside a transaction on the synthetic demo database after creating the three Auth users.
do $$
declare
  demo_customer constant uuid := '10000000-0000-4000-8000-000000000001';
  demo_workplace constant uuid := '20000000-0000-4000-8000-000000000001';
  demo_employee constant uuid := '30000000-0000-4000-8000-000000000001';
  owner_id uuid;
  manager_id uuid;
  employee_auth_id uuid;
begin
  if not exists (
    select 1 from public.workplaces w join public.customers c on c.id = w.customer_id
    where w.id = demo_workplace and c.id = demo_customer and c.slug = 'bouncer-demo' and w.name = 'Demo Office'
  ) then
    raise exception 'The synthetic Demo Office seed is missing.';
  end if;

  select id into strict owner_id from auth.users where email = 'bouncer-usb-admin@example.test';
  select id into strict manager_id from auth.users where email = 'bouncer-usb-manager@example.test';
  select id into strict employee_auth_id from auth.users where email = 'bouncer-usb-employee@example.test';

  insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies)
  values (demo_customer, owner_id, 'admin', true),
         (demo_customer, manager_id, 'admin', false),
         (demo_customer, employee_auth_id, 'employee', false)
  on conflict (customer_id, user_id) do nothing;

  if not exists (select 1 from public.customer_memberships where customer_id = demo_customer and user_id = owner_id and role = 'admin' and can_publish_policies)
    or not exists (select 1 from public.customer_memberships where customer_id = demo_customer and user_id = manager_id and role = 'admin' and not can_publish_policies)
    or not exists (select 1 from public.customer_memberships where customer_id = demo_customer and user_id = employee_auth_id and role = 'employee') then
    raise exception 'Existing Demo Office roles differ from the setup roles.';
  end if;

  insert into public.workplace_admin_assignments (customer_id, workplace_id, user_id, assigned_by, reason)
  values (demo_customer, demo_workplace, owner_id, owner_id, 'Synthetic Demo Office setup'),
         (demo_customer, demo_workplace, manager_id, owner_id, 'Synthetic Demo Office setup')
  on conflict (workplace_id, user_id) where revoked_at is null do nothing;

  insert into public.workplace_policy_owner_assignments (customer_id, workplace_id, user_id, assigned_by, reason)
  values (demo_customer, demo_workplace, owner_id, owner_id, 'Synthetic Demo Office setup')
  on conflict (workplace_id) where ended_at is null do nothing;
  if not exists (
    select 1 from public.workplace_policy_owner_assignments
    where workplace_id = demo_workplace and user_id = owner_id and ended_at is null
  ) then
    raise exception 'Demo Office already has a different policy owner.';
  end if;

  update public.employees set auth_user_id = employee_auth_id
  where id = demo_employee and customer_id = demo_customer and active and auth_user_id is null;
  if not exists (
    select 1 from public.employees
    where id = demo_employee and customer_id = demo_customer and active and auth_user_id = employee_auth_id
  ) then
    raise exception 'The seeded employee is unavailable or linked to a different account.';
  end if;

  insert into public.employee_workplaces (customer_id, employee_id, workplace_id)
  values (demo_customer, demo_employee, demo_workplace)
  on conflict (employee_id, workplace_id) do nothing;
end;
$$;

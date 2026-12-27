alter table public.device_installations
  add column notification_permission_granted boolean,
  add column notification_permission_checked_at timestamptz,
  add constraint device_notification_permission_evidence_check check (
    (notification_permission_granted is null) = (notification_permission_checked_at is null)
    and (notification_permission_granted is null or (device_kind = 'employee_phone' and platform = 'android'))
  );

create function public.report_android_notification_permission(p_installation_id uuid, p_granted boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or p_granted is null then
    raise exception 'An authenticated notification permission report is required.' using errcode = '42501';
  end if;

  update public.device_installations d
  set notification_permission_granted = p_granted,
      notification_permission_checked_at = pg_catalog.clock_timestamp()
  from public.employees e
  join public.customer_memberships cm
    on cm.customer_id = e.customer_id and cm.user_id = e.auth_user_id and cm.role = 'employee'
  where d.id = p_installation_id and d.employee_id = e.id and d.customer_id = e.customer_id
    and e.auth_user_id = auth.uid() and e.active
    and d.active and d.enrollment_status = 'approved' and d.expo_push_token is not null
    and d.device_kind = 'employee_phone' and d.platform = 'android';
  return found;
end;
$$;

revoke all on function public.report_android_notification_permission(uuid, boolean) from public, anon;
grant execute on function public.report_android_notification_permission(uuid, boolean) to authenticated;

-- BOU-032 foundation: transactionally queue a delivery for every active
-- push-capable employee phone associated with the incident's workplace.
-- This records queued work; it does not claim provider/device delivery.
create or replace function public.enqueue_incident_push_deliveries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.push_deliveries (
    customer_id, workplace_id, incident_id, employee_id,
    device_installation_id, attempt_number, notification_kind, state
  )
  select
    new.customer_id, new.workplace_id, new.id, e.id,
    d.id, 1, 'incident', 'queued'
  from public.employee_workplaces ew
  join public.employees e
    on e.id = ew.employee_id and e.customer_id = ew.customer_id and e.active
  join public.device_installations d
    on d.employee_id = e.id
    and d.customer_id = e.customer_id
    and d.active
    and d.device_kind = 'employee_phone'
    and d.expo_push_token is not null
  where ew.customer_id = new.customer_id
    and ew.workplace_id = new.workplace_id
  on conflict (incident_id, device_installation_id, notification_kind, attempt_number) do nothing;

  return new;
end;
$$;

revoke all on function public.enqueue_incident_push_deliveries() from public, anon, authenticated;

create trigger enqueue_incident_push_deliveries
after insert on public.incidents
for each row execute function public.enqueue_incident_push_deliveries();

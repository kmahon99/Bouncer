import { createSupabaseManagerClient, getWorkstationCheckInFreshness, WORKSTATION_CHECK_IN_STALE_MINUTES } from './supabaseManager.mjs';
import { filterIncidentRoster } from './manifestActions.mjs';

const status = document.querySelector('#auth-status');
const form = document.querySelector('#auth-form');
const contextPanel = document.querySelector('#admin-context');
const submitButton = document.querySelector('#auth-submit');
const workplaceRosterStatus = document.querySelector('#roster-status');
const workplaceRosterList = document.querySelector('#roster-list');
const workplaceRosterRefresh = document.querySelector('#refresh-workplace-roster');
const workstationRefresh = document.querySelector('#refresh-workstation-enrollments');
const workstationStatus = document.querySelector('#workstation-enrollment-status');
const workstationRefreshTime = document.querySelector('#workstation-refresh-time');
const workstationFreshnessNote = document.querySelector('#workstation-check-in-freshness-note');
const incidentStatus = document.querySelector('#site-incidents-status');
const incidentList = document.querySelector('#site-incidents-list');
const incidentRefresh = document.querySelector('#refresh-site-incidents');
const incidentSelect = document.querySelector('#site-incident-select');
const incidentRefreshNote = document.querySelector('#site-incident-refresh-note');
const incidentRosterStatus = document.querySelector('#site-incident-roster-status');
const incidentRosterTable = document.querySelector('#site-incident-roster-table');
const incidentRosterRows = document.querySelector('#site-incident-roster-rows');
const incidentRosterFilters = document.querySelector('#site-incident-roster-filters');
const incidentRosterFilter = document.querySelector('#site-incident-roster-filter');
const incidentVisibleCount = document.querySelector('#site-incident-visible-count');
const incidentAudit = document.querySelector('#incident-audit');
const incidentAuditStatus = document.querySelector('#incident-audit-status');
const incidentAuditEvents = document.querySelector('#incident-audit-events');
const accountabilityLabels = {
  unconfirmed: 'Follow-up needed', manager_marked_safe: 'Manager marked safe',
  manager_exception: 'Manager exception recorded', employee_reported_safe: 'Employee reported safe',
  safe: 'Safe outcome recorded',
};
const accountabilityDialog = document.querySelector('#accountability-dialog');
const accountabilityForm = document.querySelector('#accountability-form');
const accountabilityStatus = document.querySelector('#accountability-status');
const accountabilitySave = accountabilityForm.querySelector('button[type="submit"]');
const accountabilityCancel = document.querySelector('#accountability-cancel');
let accountabilityTarget = null;
let incidentRequest = 0;
let incidentRosterRequest = 0;
let renderedRoster = null;
let rosterView = null;
let renderedAudit = null;
let automaticRefreshRunning = false;
let client = null;
let managerContext = null;
let sitePolicies = [];

try {
  const configResponse = await fetch('/api/admin/config', { cache: 'no-store' });
  const config = await configResponse.json();
  if (!config.enabled) {
    status.textContent = 'Administrator sign-in is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) in the server environment, then restart the local server.';
  } else {
    client = createSupabaseManagerClient({ url: config.url, publicKey: config.publicKey });
    status.textContent = 'Sign in with an account that has administrator access. The session stays in memory and ends when this page is reloaded.';
    form.hidden = false;
  }
} catch {
  status.textContent = 'Could not load sign-in configuration from the local server.';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!client) return;
  submitButton.disabled = true;
  status.textContent = 'Signing in and loading assigned sites…';
  try {
    await client.signIn({
      email: document.querySelector('#auth-email').value,
      password: document.querySelector('#auth-password').value,
    });
    document.querySelector('#auth-password').value = '';
    const managerContext = await client.loadManagerContext();
    renderManagerContext(managerContext);
    form.hidden = true;
    contextPanel.hidden = false;
    status.textContent = 'Signed in. Site visibility is enforced by Supabase row-level security.';
  } catch (error) {
    await client.signOut();
    status.textContent = error instanceof Error ? error.message : 'Sign-in could not be completed.';
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector('#auth-signout').addEventListener('click', async () => {
  incidentRosterFilter.value = 'all';
  void refreshSiteIncidents('');
  await client?.signOut();
  contextPanel.hidden = true;
  form.reset();
  form.hidden = false;
  workplaceRosterList.replaceChildren();
  workplaceRosterRefresh.disabled = true;
  workplaceRosterStatus.textContent = 'Select an assigned workplace to load its employee roster.';
  document.querySelector('#workstation-enrollment-list').replaceChildren();
  workstationRefresh.disabled = true;
  workstationRefreshTime.textContent = '';
  workstationFreshnessNote.hidden = true;
  workstationStatus.textContent = 'Sign in and select an assigned workplace to view workstation requests.';
  document.querySelector('#admin-site-select').replaceChildren();
  document.querySelector('#admin-site-select').disabled = true;
  status.textContent = 'Signed out. Your administrator session has been cleared.';
});

document.querySelector('#admin-site-select').addEventListener('change', async (event) => {
  const siteSelect = event.currentTarget;
  const selectedSite = siteSelect.selectedOptions[0];
  const workplaceId = siteSelect.value;
  incidentRosterFilter.value = 'all';
  void refreshSiteIncidents(workplaceId);
  workplaceRosterList.replaceChildren();
  workplaceRosterRefresh.disabled = true;
  const workstationList = document.querySelector('#workstation-enrollment-list');
  workstationList.replaceChildren();
  workstationRefresh.disabled = true;
  workstationRefreshTime.textContent = '';
  workstationFreshnessNote.hidden = true;
  sitePolicies = [];
  document.querySelector('#policy-fields').hidden = true;
  document.querySelector('#published-policy-summary').textContent = '';
  if (!workplaceId) {
    workplaceRosterStatus.textContent = 'Select an assigned workplace to load its employee roster.';
    workstationStatus.textContent = 'Select an assigned workplace to load workstation requests.';
    return;
  }

  siteSelect.disabled = true;
  workplaceRosterStatus.textContent = 'Loading the assigned workplace roster…';
  workstationStatus.textContent = 'Loading this workplace’s workstation requests…';
  document.querySelector('#policy-status').textContent = 'Loading the published site procedure…';
  try {
    const [employees, policies, enrollments] = await Promise.all([
      client.loadSiteEmployees(workplaceId),
      client.loadSitePolicies(workplaceId),
      client.loadSiteWorkstationEnrollments(workplaceId),
    ]);
    if (siteSelect.selectedOptions[0] !== selectedSite) return;
    sitePolicies = policies;
    renderWorkplaceRoster(employees);
    renderWorkstationEnrollments(workplaceId, enrollments);
    renderSitePolicy(workplaceId, policies);
  } catch (error) {
    if (siteSelect.selectedOptions[0] !== selectedSite) return;
    const message = error instanceof Error ? error.message : 'Could not load this workplace data.';
    workplaceRosterStatus.textContent = message;
    workstationStatus.textContent = message;
    document.querySelector('#policy-status').textContent = message;
  } finally {
    if (siteSelect.selectedOptions[0] === selectedSite) {
      siteSelect.disabled = false;
      workplaceRosterRefresh.disabled = false;
      workstationRefresh.disabled = false;
    }
  }
});

workplaceRosterRefresh.addEventListener('click', async () => {
  const siteSelect = document.querySelector('#admin-site-select');
  const selectedSite = siteSelect.selectedOptions[0];
  if (!selectedSite?.value) return;
  workplaceRosterRefresh.disabled = true;
  workplaceRosterStatus.textContent = 'Refreshing the workplace roster…';
  try {
    const employees = await client.loadSiteEmployees(selectedSite.value);
    if (siteSelect.selectedOptions[0] === selectedSite) renderWorkplaceRoster(employees);
  } catch {
    if (siteSelect.selectedOptions[0] === selectedSite) {
      workplaceRosterStatus.textContent = 'Could not refresh the workplace roster. Displayed records may be out of date.';
    }
  } finally {
    if (siteSelect.selectedOptions[0] === selectedSite) workplaceRosterRefresh.disabled = false;
  }
});

workstationRefresh.addEventListener('click', async () => {
  const siteSelect = document.querySelector('#admin-site-select');
  const selectedSite = siteSelect.selectedOptions[0];
  if (!selectedSite?.value) return;
  workstationRefresh.disabled = true;
  workstationStatus.textContent = 'Refreshing workstation records…';
  try {
    const enrollments = await client.loadSiteWorkstationEnrollments(selectedSite.value);
    if (siteSelect.selectedOptions[0] === selectedSite) renderWorkstationEnrollments(selectedSite.value, enrollments);
  } catch {
    if (siteSelect.selectedOptions[0] === selectedSite) {
      workstationStatus.textContent = 'Could not refresh workstations. Displayed records may be out of date.';
    }
  } finally {
    if (siteSelect.selectedOptions[0] === selectedSite) workstationRefresh.disabled = false;
  }
});

function renderWorkplaceRoster(employees) {
  workplaceRosterList.replaceChildren();
  if (!employees.length) {
    workplaceRosterStatus.textContent = 'No employees are associated with this workplace.';
    return;
  }
  const active = employees.filter((employee) => employee.active);
  const registered = active.filter((employee) => employee.androidRegistration.status === 'active').length;
  workplaceRosterStatus.textContent = `${registered} of ${active.length} active employees have an active Android push registration. Phone reachability is unknown.`;
  const labels = {
    active: 'Active Android push registration',
    inactive: 'Inactive Android push registration',
    none: 'No Android push registration recorded',
    unknown: 'Android registration status unavailable',
  };
  for (const employee of employees) {
    const item = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = employee.name || 'Unnamed employee';
    const details = document.createElement('small');
    details.textContent = `${employee.email || 'No work email'} · ${employee.active ? 'Active employee' : 'Inactive employee'}`;
    const registration = document.createElement('small');
    registration.textContent = labels[employee.androidRegistration.status] +
      (employee.androidRegistration.at ? ` · Last registration activity ${formatEnrollmentTime(employee.androidRegistration.at)}` : '');
    item.append(name, details, registration);
    workplaceRosterList.append(item);
  }
}

incidentRefresh.addEventListener('click', () => {
  void refreshSiteIncidents(document.querySelector('#admin-site-select').value);
});

incidentSelect.addEventListener('change', () => {
  incidentRosterFilter.value = 'all';
  void refreshIncidentRoster(document.querySelector('#admin-site-select').value, incidentSelect.value);
});

incidentRosterFilter.addEventListener('change', () => {
  if (rosterView) renderIncidentRoster(rosterView);
});

setInterval(async () => {
  const option = incidentSelect.selectedOptions[0];
  if (document.hidden || automaticRefreshRunning || incidentRefresh.disabled ||
      accountabilityDialog.open || accountabilitySave.disabled || option?.dataset.status !== 'active') return;
  const workplaceId = document.querySelector('#admin-site-select').value;
  automaticRefreshRunning = true;
  try {
    const incidents = await client.loadSiteIncidents(workplaceId);
    if (incidentSelect.selectedOptions[0] !== option || accountabilityDialog.open || accountabilitySave.disabled) return;
    if (incidents.find((incident) => incident.id === option.value)?.status !== 'active') {
      await refreshSiteIncidents(workplaceId);
    } else {
      await refreshIncidentRoster(workplaceId, option.value, { background: true });
    }
  } catch {
    if (incidentSelect.selectedOptions[0] === option) {
      incidentRosterStatus.textContent = 'Could not refresh incident status. The displayed roster may be out of date.';
    }
  } finally {
    automaticRefreshRunning = false;
  }
}, 10_000);

accountabilityCancel.addEventListener('click', () => accountabilityDialog.close());
accountabilityDialog.addEventListener('cancel', (event) => {
  if (accountabilitySave.disabled) event.preventDefault();
});
accountabilityForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!accountabilityTarget || accountabilitySave.disabled) return;
  const target = accountabilityTarget;
  const values = new FormData(accountabilityForm);
  accountabilitySave.disabled = true;
  accountabilityCancel.disabled = true;
  accountabilityStatus.textContent = 'Saving outcome…';
  try {
    const changed = await client.recordManagerAccountability({
      ...target, outcome: values.get('outcome'), reason: values.get('reason'),
    });
    accountabilityDialog.close();
    await refreshSiteIncidents(target.workplaceId);
    if (incidentSelect.value === target.incidentId) {
      incidentRosterStatus.textContent += changed ? ' Outcome saved.' : ' This outcome was already recorded.';
    }
  } catch (error) {
    accountabilityStatus.textContent = error instanceof Error ? error.message : 'Could not save the accountability outcome.';
  } finally {
    accountabilitySave.disabled = false;
    accountabilityCancel.disabled = false;
  }
});

async function refreshSiteIncidents(workplaceId) {
  const requestId = ++incidentRequest;
  const previousIncident = incidentSelect.value;
  incidentList.replaceChildren();
  incidentSelect.replaceChildren();
  incidentSelect.disabled = true;
  void refreshIncidentRoster('', '');
  incidentRefresh.disabled = true;
  if (!workplaceId) {
    incidentStatus.textContent = 'Select an assigned workplace to view its recent incidents.';
    return;
  }
  incidentStatus.textContent = 'Loading incidents…';
  try {
    const incidents = await client.loadSiteIncidents(workplaceId);
    if (requestId !== incidentRequest) return;
    incidentStatus.textContent = incidents.length ? 'Showing up to 10 recent incidents.' : 'No incidents recorded for this workplace.';
    for (const incident of incidents) {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      const state = { active: 'Active', resolved: 'Resolved', aborted: 'Aborted' }[incident.status] ?? 'Unknown status';
      title.textContent = `${incident.title} · ${state}`;
      const times = document.createElement('small');
      times.textContent = `Declared ${formatEnrollmentTime(incident.declaredAt)}` +
        (incident.endedAt ? ` · Ended ${formatEnrollmentTime(incident.endedAt)}` : '');
      item.append(title, times);
      incidentList.append(item);
      const option = new Option(`${incident.title} · ${state} · ${formatEnrollmentTime(incident.declaredAt)}`, incident.id);
      option.dataset.status = incident.status;
      incidentSelect.add(option);
    }
    if (incidents.length) {
      incidentSelect.disabled = false;
      incidentSelect.value = incidents.find((incident) => incident.id === previousIncident)?.id
        ?? incidents.find((incident) => incident.status === 'active')?.id
        ?? incidents[0].id;
      await refreshIncidentRoster(workplaceId, incidentSelect.value);
    }
  } catch (error) {
    if (requestId === incidentRequest) incidentStatus.textContent = error instanceof Error ? error.message : 'Could not load incident status.';
  } finally {
    if (requestId === incidentRequest) incidentRefresh.disabled = false;
  }
}

async function refreshIncidentRoster(workplaceId, incidentId, { background = false } = {}) {
  const requestId = ++incidentRosterRequest;
  if (!background) {
    renderedRoster = null;
    rosterView = null;
    incidentRosterFilters.hidden = true;
    renderedAudit = null;
    incidentAuditEvents.replaceChildren();
    incidentAudit.hidden = !incidentId || !workplaceId;
    incidentAuditStatus.textContent = 'Loading audit history…';
    incidentRosterRows.replaceChildren();
    incidentRosterTable.hidden = true;
    incidentRefreshNote.hidden = incidentSelect.selectedOptions[0]?.dataset.status !== 'active';
  }
  if (!incidentId || !workplaceId) {
    incidentRosterStatus.textContent = 'Choose an incident to view its roster.';
    return;
  }
  if (!background) incidentRosterStatus.textContent = 'Loading incident roster…';
  try {
    const [rosterResult, deliveryResult, auditResult] = await Promise.allSettled([
      client.loadIncidentRoster(workplaceId, incidentId),
      client.loadIncidentPhoneDeliveries(workplaceId, incidentId),
      client.loadIncidentAuditHistory(workplaceId, incidentId),
    ]);
    if (requestId !== incidentRosterRequest || (background && (accountabilityDialog.open || accountabilitySave.disabled))) return;
    if (auditResult.status === 'fulfilled') {
      renderIncidentAudit(auditResult.value);
    } else {
      incidentAuditStatus.textContent = renderedAudit
        ? 'Could not refresh audit history. The displayed events may be out of date.'
        : 'Could not load audit history.';
    }
    if (rosterResult.status === 'rejected') throw rosterResult.reason;
    const roster = rosterResult.value;
    const acknowledged = roster.filter((row) => row.responseStatus === 'acknowledged').length;
    const followUp = filterIncidentRoster(roster, 'follow_up').length;
    incidentRosterStatus.textContent = roster.length
      ? `${acknowledged} of ${roster.length} acknowledged · ${followUp} still need accountability follow-up.`
      : 'No employee records were captured for this incident.';
    const deliveries = deliveryResult.status === 'fulfilled' ? deliveryResult.value : null;
    rosterView = { workplaceId, incidentId, roster, deliveries };
    renderIncidentRoster(rosterView);
  } catch (error) {
    if (requestId === incidentRosterRequest) {
      incidentRosterStatus.textContent = background
        ? 'Could not refresh the roster. The displayed records may be out of date.'
        : error instanceof Error ? error.message : 'Could not load the roster.';
    }
  }
}

function renderIncidentRoster({ workplaceId, incidentId, roster, deliveries }) {
  const filter = incidentRosterFilter.value;
  const visible = filterIncidentRoster(roster, filter);
  incidentRosterFilters.hidden = roster.length === 0;
  incidentVisibleCount.textContent = visible.length
    ? `Showing ${visible.length} of ${roster.length} employees.`
    : 'No employees match this filter.';
  const snapshot = JSON.stringify([filter, roster, deliveries ? [...deliveries] : null]);
  if (snapshot === renderedRoster) return;
  renderedRoster = snapshot;
  incidentRosterRows.replaceChildren();
  for (const employee of visible) {
    const response = {
      acknowledged: 'Acknowledged', unacknowledged: 'Awaiting acknowledgement',
      unreachable: 'Unreachable', denied_access: 'Access denied',
    }[employee.responseStatus] ?? 'Response unknown';
    const accountability = accountabilityLabels[employee.accountabilityStatus] ?? 'Accountability unknown';
    const row = document.createElement('tr');
    for (const [label, time] of [[employee.name, null], [response, employee.acknowledgedAt], [accountability, employee.accountabilityAt]]) {
      const cell = document.createElement('td');
      cell.textContent = label;
      if (time) {
        const timestamp = document.createElement('small');
        timestamp.textContent = formatEnrollmentTime(time);
        cell.append(timestamp);
      }
      row.append(cell);
    }
    const delivery = document.createElement('td');
    renderPhoneDelivery(delivery, deliveries ? deliveries.get(employee.employeeId) ?? [] : null);
    row.insertBefore(delivery, row.children[1]);
    if (incidentSelect.selectedOptions[0]?.dataset.status === 'active') {
      const action = document.createElement('button');
      action.type = 'button';
      action.textContent = employee.accountabilityStatus === 'unconfirmed' ? 'Record outcome' : 'Update outcome';
      action.setAttribute('aria-label', `${action.textContent} for ${employee.name}`);
      action.addEventListener('click', () => {
        accountabilityTarget = { workplaceId, incidentId, employeeId: employee.employeeId };
        accountabilityForm.reset();
        accountabilityStatus.textContent = '';
        document.querySelector('#accountability-employee').textContent = `${employee.name} · ${accountability}`;
        accountabilityDialog.showModal();
      });
      row.lastElementChild.append(action);
    }
    incidentRosterRows.append(row);
  }
  incidentRosterTable.hidden = visible.length === 0;
}

function renderIncidentAudit(events) {
  incidentAuditStatus.textContent = events.length ? 'Most recent first.' : 'No audit events recorded.';
  const snapshot = JSON.stringify(events);
  if (renderedAudit === snapshot) return;
  renderedAudit = snapshot;
  incidentAuditEvents.replaceChildren();
  const labels = {
    incident_declared: 'Incident declared', employee_acknowledged: 'Employee acknowledged',
    manager_accountability_recorded: 'Manager outcome recorded', incident_resolved: 'Incident resolved',
    incident_aborted: 'Incident aborted',
    notification_queued: 'Queued', notification_provider_accepted: 'Expo accepted (phone receipt unknown)',
    notification_provider_failed: 'Expo rejected', notification_provider_unknown: 'Delivery outcome unknown',
    notification_stopped: 'Stopped before sending',
  };
  const notificationReasons = {
    lease_expired: 'The send lease expired before an outcome was recorded.',
    incident_ended_before_send: 'The incident ended before the alert was sent.',
    incident_ended_during_send: 'The incident ended while the alert was being sent.',
  };
  for (const event of events) {
    const notification = event.type.startsWith('notification_');
    const kind = { incident: 'Phone alert', resolution: 'End notice' }[event.notificationKind] ?? 'Phone notification';
    const item = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = [notification ? kind : null, labels[event.type], event.employeeName].filter(Boolean).join(' · ');
    const attribution = document.createElement('small');
    attribution.textContent = [
      formatEnrollmentTime(event.at),
      event.actor ?? (notification ? null : 'Actor unavailable'),
      event.attempt ? `Attempt ${event.attempt}` : null,
    ].filter(Boolean).join(' · ');
    item.append(title, attribution);
    if (event.type === 'manager_accountability_recorded') {
      const transition = document.createElement('div');
      transition.textContent = `${accountabilityLabels[event.previous] ?? 'Previous outcome unknown'} → ${accountabilityLabels[event.outcome] ?? 'Outcome unknown'}`;
      item.append(transition);
    }
    const reasonText = notification ? notificationReasons[event.reason] : event.reason;
    if (reasonText) {
      const reason = document.createElement('div');
      reason.textContent = reasonText;
      item.append(reason);
    }
    incidentAuditEvents.append(item);
  }
}

function renderPhoneDelivery(cell, attempts) {
  if (!attempts) {
    cell.textContent = 'Delivery records unavailable';
    return;
  }
  const stages = [['incident', 'Alert'], ['resolution', 'End notice']];
  const labels = {
    queued: 'Queued', sending: 'Sending', provider_accepted: 'Expo accepted (phone receipt unknown)',
    provider_failed: 'Expo rejected', provider_unknown: 'Outcome unknown',
    provider_delivered: 'Provider reported delivery', acknowledged: 'Device receipt recorded', stopped: 'Stopped',
  };
  for (const [kind, title] of stages) {
    const matching = attempts.filter((attempt) => attempt.kind === kind);
    if (!matching.length && kind === 'resolution') continue;
    const groups = new Map();
    for (const attempt of matching) {
      const label = labels[attempt.state] ?? 'Outcome unknown';
      groups.set(label, (groups.get(label) ?? 0) + 1);
    }
    const line = document.createElement('div');
    const summary = [...groups].map(([label, count]) => matching.length === 1 ? label : `${count} × ${label}`).join(', ');
    line.textContent = `${title} · ${summary || 'No push recorded'}`;
    const latest = matching.reduce((time, attempt) =>
      attempt.at && (!time || Date.parse(attempt.at) > Date.parse(time)) ? attempt.at : time, null);
    if (latest) {
      const timestamp = document.createElement('small');
      timestamp.textContent = `Last queued or attempted ${formatEnrollmentTime(latest)}`;
      line.append(timestamp);
    }
    cell.append(line);
  }
}

document.querySelector('#policy-type').addEventListener('change', () => {
  const selected = sitePolicies.find((policy) => policy.id === document.querySelector('#policy-type').value);
  populatePolicyFields(selected);
});

document.querySelector('#publish-policy').addEventListener('click', async () => {
  const siteId = document.querySelector('#admin-site-select').value;
  const incidentTypeId = document.querySelector('#policy-type').value;
  const instructions = document.querySelector('#policy-instructions').value.trim();
  const name = document.querySelector('#assembly-name').value.trim();
  const latitude = Number(document.querySelector('#policy-assembly-latitude').value);
  const longitude = Number(document.querySelector('#policy-assembly-longitude').value);
  const radiusMeters = Number(document.querySelector('#policy-assembly-radius').value);
  const policyStatus = document.querySelector('#policy-status');
  if (!siteId || !incidentTypeId || !instructions || !name || !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    policyStatus.textContent = 'Enter the instructions, assembly point name, valid coordinates, and a positive radius.';
    return;
  }

  const button = document.querySelector('#publish-policy');
  button.disabled = true;
  policyStatus.textContent = 'Publishing a new immutable policy version…';
  try {
    await client.publishWorkplacePolicy({
      workplaceId: siteId,
      incidentTypeId,
      instructions,
      assemblyPoints: [{ name, latitude, longitude, radiusMeters }],
    });
    sitePolicies = await client.loadSitePolicies(siteId);
    const selected = sitePolicies.find((policy) => policy.id === incidentTypeId);
    renderSitePolicy(siteId, sitePolicies);
    const version = selected?.publishedVersion?.version;
    policyStatus.textContent = `Policy version ${version ?? 'published'} is active for future incidents. No incident was declared and no employees were notified.`;
  } catch (error) {
    policyStatus.textContent = error instanceof Error ? error.message : 'Policy publication failed.';
  } finally {
    button.disabled = false;
  }
});

function renderManagerContext(context) {
  managerContext = context;
  document.querySelector('#signed-in-as').textContent = context.email || 'Administrator';
  const list = document.querySelector('#site-list');
  list.replaceChildren();
  const siteSelect = document.querySelector('#admin-site-select');
  siteSelect.replaceChildren();
  if (context.sites.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'This account has administrator membership but no active site assignment.';
    list.append(empty);
    siteSelect.add(new Option('No assigned workplaces', ''));
    siteSelect.disabled = true;
    document.querySelector('#roster-status').textContent = 'This account has no assigned workplace roster.';
    document.querySelector('#workstation-enrollment-status').textContent = 'This account has no assigned workplace workstation queue.';
    return;
  }
  siteSelect.disabled = false;
  siteSelect.add(new Option('Choose a workplace…', ''));
  for (const site of context.sites) {
    const card = document.createElement('div');
    card.className = 'site-card';
    const name = document.createElement('strong');
    name.textContent = site.name || 'Workplace';
    const label = document.createElement('small');
    label.textContent = site.canPublishPolicy
      ? 'Administrator access · designated policy publisher'
      : 'Administrator access · policy publication not assigned';
    card.append(name, label);
    list.append(card);
    siteSelect.add(new Option(site.name || 'Workplace', site.id));
  }
  document.querySelector('#roster-status').textContent = 'Select an assigned workplace to load its employee roster.';
  document.querySelector('#workstation-enrollment-status').textContent = 'Select an assigned workplace to load workstation requests.';
}

function renderWorkstationEnrollments(workplaceId, enrollments) {
  const asOf = Date.now();
  workstationRefreshTime.textContent = `List refreshed ${new Date(asOf).toLocaleTimeString()}`;
  workstationFreshnessNote.hidden = !enrollments.some((enrollment) =>
    enrollment.status === 'approved' && enrollment.active && enrollment.employeeActive);
  workstationFreshnessNote.textContent =
    `Check-in freshness is assessed when the list refreshes. A check-in is stale at ${WORKSTATION_CHECK_IN_STALE_MINUTES} minutes. Current connection is unknown.`;
  const status = document.querySelector('#workstation-enrollment-status');
  const list = document.querySelector('#workstation-enrollment-list');
  list.replaceChildren();
  const pendingCount = enrollments.filter((item) => item.status === 'pending').length;
  status.textContent = enrollments.length === 0
    ? 'No workstation enrollment requests for this workplace.'
    : `${pendingCount} pending request${pendingCount === 1 ? '' : 's'} · ${enrollments.length} total · site-scoped review`;

  for (const enrollment of enrollments) {
    const item = document.createElement('li');
    item.className = 'enrollment-card';
    const title = document.createElement('strong');
    title.textContent = enrollment.deviceName;
    const employee = document.createElement('small');
    employee.textContent = `${enrollment.employeeName}${enrollment.employeeEmail ? ` · ${enrollment.employeeEmail}` : ''}`;
    const state = document.createElement('small');
    state.textContent = `Status: ${enrollment.status} · Requested ${formatEnrollmentTime(enrollment.requestedAt)}`;
    item.append(title, employee, state);
    if (enrollment.status === 'approved' && enrollment.active && enrollment.employeeActive) {
      const freshness = getWorkstationCheckInFreshness(enrollment.checkedInAt, asOf);
      const badge = document.createElement('span');
      badge.className = freshness === 'stale' ? 'pill amber' : 'pill gray';
      badge.textContent = { recent: 'Recent check-in', stale: 'Stale check-in', unknown: 'Check-in freshness unknown' }[freshness];
      const checkIn = document.createElement('small');
      if (!enrollment.checkInAvailable) {
        checkIn.textContent = 'Authenticated check-in data unavailable.';
      } else if (enrollment.checkedInAt) {
        checkIn.textContent = `Last authenticated check-in ${formatEnrollmentTime(enrollment.checkedInAt)}`;
      } else {
        checkIn.textContent = 'No authenticated check-in recorded for the current credential.';
      }
      item.append(badge, checkIn);
    }
    if (enrollment.reviewReason) {
      const reason = document.createElement('small');
      reason.textContent = `Review reason: ${enrollment.reviewReason}`;
      item.append(reason);
    }

    if (enrollment.status === 'pending' && enrollment.active && enrollment.employeeActive) {
      const reason = document.createElement('textarea');
      reason.maxLength = 500;
      reason.required = true;
      reason.setAttribute('aria-label', `Review reason for ${enrollment.deviceName}`);
      reason.placeholder = 'Required: why are you approving or rejecting this workstation?';
      const actions = document.createElement('div');
      actions.className = 'enrollment-actions';
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.textContent = 'Approve for this workplace';
      const reject = document.createElement('button');
      reject.type = 'button';
      reject.className = 'reject';
      reject.textContent = 'Reject';
      const reviewStatus = document.createElement('small');
      reviewStatus.setAttribute('role', 'status');
      const submitReview = async (decision) => {
        if (!reason.value.trim()) {
          reviewStatus.textContent = 'Enter a reason before recording this final decision.';
          reason.focus();
          return;
        }
        approve.disabled = true;
        reject.disabled = true;
        reviewStatus.textContent = 'Saving the site-scoped review…';
        try {
          await client.reviewWorkstationEnrollment({
            workplaceId,
            installationId: enrollment.installationId,
            decision,
            reason: reason.value,
          });
          const refreshed = await client.loadSiteWorkstationEnrollments(workplaceId);
          renderWorkstationEnrollments(workplaceId, refreshed);
        } catch (error) {
          reviewStatus.textContent = error instanceof Error ? error.message : 'The review could not be saved.';
          approve.disabled = false;
          reject.disabled = false;
        }
      };
      approve.addEventListener('click', () => submitReview('approved'));
      reject.addEventListener('click', () => submitReview('rejected'));
      actions.append(approve, reject);
      item.append(reason, actions, reviewStatus);
    } else if (enrollment.status === 'pending') {
      const unavailable = document.createElement('small');
      unavailable.textContent = !enrollment.active
        ? 'This installation is inactive and cannot be approved.'
        : 'The employee is inactive or workstation details are unavailable; this request cannot be approved.';
      item.append(unavailable);
    } else if (enrollment.reviewedAt) {
      const reviewed = document.createElement('small');
      reviewed.textContent = `Reviewed ${formatEnrollmentTime(enrollment.reviewedAt)}`;
      item.append(reviewed);
    }
    list.append(item);
  }
}

function formatEnrollmentTime(value) {
  const date = new Date(value ?? '');
  return Number.isNaN(date.getTime()) ? 'time unavailable' : date.toLocaleString();
}

function renderSitePolicy(workplaceId, policies) {
  const site = managerContext?.sites.find((candidate) => candidate.id === workplaceId);
  const policyStatus = document.querySelector('#policy-status');
  const fields = document.querySelector('#policy-fields');
  const typeSelect = document.querySelector('#policy-type');
  const summary = document.querySelector('#published-policy-summary');
  typeSelect.replaceChildren();
  summary.textContent = '';
  if (!site) {
    policyStatus.textContent = 'Select an assigned workplace to view its published policy.';
    fields.hidden = true;
    return;
  }
  if (policies.length === 0) {
    policyStatus.textContent = 'No active incident policy types are configured for this workplace.';
    fields.hidden = true;
    return;
  }
  if (!site.canPublishPolicy) {
    const published = policies.find((policy) => policy.publishedVersion)?.publishedVersion;
    policyStatus.textContent = published
      ? `Published version ${published.version} is in use. This account is not the designated policy publisher.`
      : 'No policy has been published. This account is not the designated policy publisher.';
    fields.hidden = true;
    return;
  }

  fields.hidden = false;
  for (const policy of policies) typeSelect.add(new Option(policy.name || 'Incident policy', policy.id));
  typeSelect.disabled = false;
  populatePolicyFields(policies[0]);
  const publishedVersions = policies.filter((policy) => policy.publishedVersion);
  policyStatus.textContent = publishedVersions.length
    ? 'Publishing creates a new version; previously published versions remain unchanged.'
    : 'No policy is published yet. A published policy is required before this site can start an incident.';
}

function populatePolicyFields(policy) {
  const version = policy?.publishedVersion;
  document.querySelector('#policy-instructions').value = version?.instructions ?? '';
  const assembly = version?.assemblyPoints?.[0];
  document.querySelector('#assembly-name').value = assembly?.name ?? '';
  document.querySelector('#policy-assembly-latitude').value = Number.isFinite(assembly?.latitude) ? String(assembly.latitude) : '';
  document.querySelector('#policy-assembly-longitude').value = Number.isFinite(assembly?.longitude) ? String(assembly.longitude) : '';
  document.querySelector('#policy-assembly-radius').value = Number.isFinite(assembly?.radiusMeters) ? String(assembly.radiusMeters) : '';
  const count = version?.assemblyPoints?.length ?? 0;
  document.querySelector('#published-policy-summary').textContent = version
    ? `Current published version ${version.version} · ${count} assembly point${count === 1 ? '' : 's'} · ${new Date(version.publishedAt).toLocaleString()}`
    : 'No published version yet.';
  document.querySelector('#publish-policy').disabled = count > 1;
  if (count > 1) {
    document.querySelector('#policy-status').textContent = 'This initial editor supports one assembly point; this policy has multiple points and cannot be replaced here.';
  }
}

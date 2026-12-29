import { createSupabaseManagerClient, getWorkstationCheckInFreshness, WORKSTATION_CHECK_IN_STALE_MINUTES } from './supabaseManager.mjs';
import { filterIncidentRoster, getNotificationPermissionFreshness, getWorkplaceOnboardingFollowUp, searchWorkplaceEmployees } from './manifestActions.mjs';
import { confirmIncidentDeclaration, createIncidentDeclarationReview } from './incidentDeclaration.mjs';

const status = document.querySelector('#auth-status');
const form = document.querySelector('#auth-form');
const contextPanel = document.querySelector('#admin-context');
const submitButton = document.querySelector('#auth-submit');
const workplaceRosterStatus = document.querySelector('#roster-status');
const workplaceRosterList = document.querySelector('#roster-list');
const workplaceRosterRefresh = document.querySelector('#refresh-workplace-roster');
const workplaceRosterFilter = document.querySelector('#workplace-roster-filter');
const workplaceRosterSearch = document.querySelector('#workplace-roster-search');
const workplaceRosterFilterControl = document.querySelector('#workplace-roster-filter-control');
let workplaceEmployees = [];
workplaceRosterFilter.addEventListener('change', () => renderWorkplaceRoster(workplaceEmployees));
workplaceRosterSearch.addEventListener('input', () => renderWorkplaceRoster(workplaceEmployees));
const addWorkplaceEmployeeForm = document.querySelector('#add-workplace-employee');
const addWorkplaceEmployeeStatus = document.querySelector('#add-workplace-employee-status');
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
const declareSiteIncidentButton = document.querySelector('#declare-site-incident');
const declareSiteIncidentStatus = document.querySelector('#declare-site-incident-status');
const declareSiteIncidentType = document.querySelector('#declare-site-incident-type');
const declarationDialog = document.querySelector('#declaration-dialog');
const declarationReview = document.querySelector('#declaration-review');
const declarationStatus = document.querySelector('#declaration-status');
const declarationForm = document.querySelector('#declaration-form');
const declarationConfirm = document.querySelector('#declaration-confirm');
const declarationCancel = document.querySelector('#declaration-cancel');
const endSiteIncidentButton = document.querySelector('#end-site-incident');
const endSiteIncidentStatus = document.querySelector('#end-site-incident-status');
const endIncidentDialog = document.querySelector('#end-incident-dialog');
const endIncidentForm = document.querySelector('#end-incident-form');
const endIncidentStatus = document.querySelector('#end-incident-status');
const endIncidentSubmit = document.querySelector('#end-incident-submit');
const endIncidentCancel = document.querySelector('#end-incident-cancel');
const endIncidentOutcome = document.querySelector('#end-incident-outcome');
const hazardClearanceField = document.querySelector('#hazard-clearance-field');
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
let activeSupabaseIncidentExists = false;
let incidentStatusKnown = false;
let pendingDeclarationReview = null;

try {
  const configUrl = document.querySelector('meta[name="bouncer-admin-config"]')?.content ?? '/api/admin/config';
  const configResponse = await fetch(configUrl, { cache: 'no-store' });
  if (!configResponse.ok) throw new Error('Configuration request failed.');
  const config = await configResponse.json();
  if (!config.enabled) {
    status.textContent = 'Administrator sign-in is not configured for this site.';
  } else {
    client = createSupabaseManagerClient({ url: config.url, publicKey: config.publicKey });
    status.textContent = 'Sign in with an account that has administrator access. The session stays in memory and ends when this page is reloaded.';
    form.hidden = false;
  }
} catch {
  status.textContent = 'Could not load administrator sign-in configuration.';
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
  managerContext = null;
  ownerEmployees = [];
  ownerAccessEmployee.replaceChildren();
  addWorkplaceEmployeeForm.reset();
  addWorkplaceEmployeeForm.hidden = true;
  addWorkplaceEmployeeStatus.textContent = '';
  incidentRosterFilter.value = 'all';
  void refreshSiteIncidents('');
  await client?.signOut();
  contextPanel.hidden = true;
  form.reset();
  form.hidden = false;
  workplaceRosterList.replaceChildren();
  workplaceEmployees = [];
  workplaceRosterFilter.value = 'all';
  workplaceRosterSearch.value = '';
  workplaceRosterFilterControl.hidden = true;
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
  addWorkplaceEmployeeForm.reset();
  addWorkplaceEmployeeForm.hidden = !workplaceId;
  addWorkplaceEmployeeStatus.textContent = '';
  incidentRosterFilter.value = 'all';
  sitePolicies = [];
  activeSupabaseIncidentExists = false;
  incidentStatusKnown = false;
  renderIncidentDeclarationPanel();
  void refreshSiteIncidents(workplaceId);
  workplaceRosterList.replaceChildren();
  workplaceEmployees = [];
  workplaceRosterFilter.value = 'all';
  workplaceRosterSearch.value = '';
  workplaceRosterFilterControl.hidden = true;
  workplaceRosterRefresh.disabled = true;
  const workstationList = document.querySelector('#workstation-enrollment-list');
  workstationList.replaceChildren();
  workstationRefresh.disabled = true;
  workstationRefreshTime.textContent = '';
  workstationFreshnessNote.hidden = true;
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
    renderIncidentDeclarationPanel();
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

addWorkplaceEmployeeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const siteSelect = document.querySelector('#admin-site-select');
  const workplace = siteSelect.selectedOptions[0];
  if (!workplace?.value) return;
  const submit = addWorkplaceEmployeeForm.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const input = Object.fromEntries(new FormData(addWorkplaceEmployeeForm));
  const isCurrent = () => siteSelect.selectedOptions[0] === workplace && !addWorkplaceEmployeeForm.hidden;
  submit.disabled = true;
  addWorkplaceEmployeeStatus.textContent = 'Adding employee…';
  let employeeId;
  try {
    employeeId = await client.addWorkplaceEmployee(workplace.value, input);
    if (isCurrent()) {
      addWorkplaceEmployeeForm.reset();
      addWorkplaceEmployeeStatus.textContent = 'Employee added. Sending invitation…';
    }
    await client.sendEmployeeInvitation(workplace.value, employeeId);
    if (isCurrent()) addWorkplaceEmployeeStatus.textContent = 'Employee added. Invitation email accepted for sending.';
  } catch (error) {
    if (isCurrent()) {
      const message = error instanceof Error ? error.message : 'The request failed.';
      addWorkplaceEmployeeStatus.textContent = employeeId
        ? `Employee added. Invitation send could not be confirmed. ${message} Use the employee’s roster entry to retry.`
        : message;
    }
  } finally {
    if (employeeId && isCurrent()) workplaceRosterRefresh.click();
    submit.disabled = false;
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

const editEmployeeDialog = document.querySelector('#edit-workplace-employee-dialog');
const editEmployeeForm = document.querySelector('#edit-workplace-employee');
const editEmployeeStatus = editEmployeeForm.querySelector('[role="status"]');
const editEmployeeSubmit = editEmployeeForm.querySelector('[type="submit"]');
const editEmployeeCancel = editEmployeeForm.querySelector('[type="button"]');
const editableOnboardingStates = new Set(['not_invited', 'expired', 'invalidated', 'revoked']);
let employeeEdit;

editEmployeeCancel.addEventListener('click', () => editEmployeeDialog.close());
editEmployeeDialog.addEventListener('cancel', (event) => {
  if (editEmployeeSubmit.disabled) event.preventDefault();
});
editEmployeeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { siteSelect, workplace, employeeId } = employeeEdit;
  if (siteSelect.selectedOptions[0] !== workplace) return;
  editEmployeeSubmit.disabled = true;
  editEmployeeCancel.disabled = true;
  editEmployeeStatus.textContent = 'Saving changes…';
  try {
    await client.updateUnlinkedWorkplaceEmployee(workplace.value, employeeId,
      Object.fromEntries(new FormData(editEmployeeForm)));
    editEmployeeDialog.close();
    if (siteSelect.selectedOptions[0] === workplace) workplaceRosterRefresh.click();
  } catch (error) {
    editEmployeeStatus.textContent = error.message || 'Could not update employee details.';
  } finally {
    editEmployeeSubmit.disabled = false;
    editEmployeeCancel.disabled = false;
  }
});

function openEmployeeEdit(employee) {
  const siteSelect = document.querySelector('#admin-site-select');
  const workplace = siteSelect.selectedOptions[0];
  if (!workplace?.value) return;
  employeeEdit = { siteSelect, workplace, employeeId: employee.id };
  editEmployeeForm.elements.fullName.value = employee.name ?? '';
  editEmployeeForm.elements.workEmail.value = employee.email ?? '';
  editEmployeeStatus.textContent = '';
  editEmployeeDialog.showModal();
}

function renderWorkplaceRoster(employees) {
  workplaceEmployees = employees;
  workplaceRosterList.replaceChildren();
  workplaceRosterFilterControl.hidden = employees.length === 0;
  if (!employees.length) {
    workplaceRosterStatus.textContent = 'No employees are associated with this workplace.';
    return;
  }
  const active = employees.filter((employee) => employee.active);
  const registered = active.filter((employee) => employee.androidRegistration.status === 'active').length;
  const asOf = Date.now();
  const followUp = new Map();
  for (const employee of active) {
    const action = getWorkplaceOnboardingFollowUp(employee, asOf);
    if (action) followUp.set(employee, action);
  }
  const showingFollowUp = workplaceRosterFilter.value === 'follow_up';
  const eligible = showingFollowUp ? [...followUp.keys()] : employees;
  const visible = searchWorkplaceEmployees(eligible, workplaceRosterSearch.value);
  workplaceRosterStatus.textContent = workplaceRosterSearch.value.trim()
    ? `Showing ${visible.length} of ${eligible.length} employees in this view.`
    : showingFollowUp
      ? `Showing ${followUp.size} of ${active.length} active employees with onboarding follow-up needed.`
      : `${registered} of ${active.length} active employees have an active Android push registration. ${followUp.size} need onboarding follow-up. Phone reachability is unknown.`;
  const labels = {
    active: 'Active Android push registration',
    inactive: 'Inactive Android push registration',
    none: 'No Android push registration recorded',
    unknown: 'Android registration status unavailable',
  };
  const onboardingLabels = {
    not_invited: 'No invitation recorded',
    awaiting_acceptance: 'Invitation issued · Awaiting acceptance',
    expired: 'Invitation expired',
    accepted: 'Invitation accepted',
    account_linked: 'Employee account linked',
    invalidated: 'Invitation no longer valid',
    revoked: 'Invitation revoked',
  };
  for (const employee of visible) {
    const item = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = employee.name || 'Unnamed employee';
    const details = document.createElement('small');
    details.textContent = `${employee.email || 'No work email'} · ${employee.active ? 'Active employee' : 'Inactive employee'}`;
    const onboarding = document.createElement('small');
    const { status, at, expiresAt } = employee.onboarding;
    const statusTime = status === 'expired' ? expiresAt : at;
    onboarding.textContent = (onboardingLabels[status] ?? 'Onboarding status unavailable') +
      (statusTime ? ` · ${formatEnrollmentTime(statusTime)}` : '') +
      (status === 'awaiting_acceptance' && expiresAt ? ` · Expires ${formatEnrollmentTime(expiresAt)}` : '');
    const registration = document.createElement('small');
    registration.textContent = labels[employee.androidRegistration.status] +
      (employee.androidRegistration.at ? ` · Last registration activity ${formatEnrollmentTime(employee.androidRegistration.at)}` : '');
    item.append(name, details, onboarding, registration);
    if (employee.active && editableOnboardingStates.has(employee.onboarding.status)) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'Edit employee details';
      edit.addEventListener('click', () => openEmployeeEdit(employee));
      item.append(edit);
    }
    if (showingFollowUp) {
      const action = document.createElement('p');
      action.textContent = followUp.get(employee);
      item.insertBefore(action, onboarding);
    }
    if (employee.onboarding.email || employee.onboarding.status === 'awaiting_acceptance') {
      const email = document.createElement('small');
      const evidence = employee.onboarding.email;
      const label = evidence?.status === 'failed' ? 'Invitation email send failed'
        : evidence?.status === 'accepted' ? 'Invitation email accepted for sending'
          : 'Invitation email send status unknown';
      email.textContent = label + (evidence?.at ? ` · ${formatEnrollmentTime(evidence.at)}` : '');
      item.insertBefore(email, registration);
    }
    if (employee.androidRegistration.status === 'active') {
      const permission = document.createElement('small');
      const evidence = employee.androidRegistration.permission;
      const freshness = getNotificationPermissionFreshness(evidence, asOf);
      if (freshness === 'unknown') {
        permission.textContent = 'Android notification permission unknown';
      } else {
        const lastReported = evidence.granted ? 'enabled' : 'disabled';
        const staleLabel = freshness === 'stale' ? ' · Report stale (24 hours or older)' : '';
        permission.textContent = `Android notification permission last reported ${lastReported} · ${formatEnrollmentTime(evidence.at)}${staleLabel}`;
      }
      item.append(permission);
    }
    if (employee.active && ['not_invited', 'awaiting_acceptance', 'expired', 'invalidated', 'revoked'].includes(employee.onboarding.status)) {
      const workplace = document.querySelector('#admin-site-select').selectedOptions[0];
      const invite = document.createElement('button');
      invite.type = 'button';
      invite.textContent = employee.onboarding.status === 'not_invited' ? 'Send invitation' : 'Send new invitation';
      const result = document.createElement('small');
      result.setAttribute('role', 'status');
      invite.addEventListener('click', async () => {
        invite.disabled = true;
        result.textContent = 'Sending invitation…';
        try {
          await client.sendEmployeeInvitation(workplace.value, employee.id);
          result.textContent = 'Email accepted for sending. Refresh the roster to check acceptance.';
        } catch (error) {
          result.textContent = error.message || 'Could not send the invitation.';
        } finally {
          invite.disabled = false;
        }
      });
      item.append(invite, result);
      if (employee.onboarding.status === 'awaiting_acceptance' && employee.onboarding.invitationId) {
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.textContent = 'Revoke invitation';
        revoke.addEventListener('click', async () => {
          if (!window.confirm(`Revoke the pending invitation for ${employee.email}? The old link will stop working.`)) return;
          revoke.disabled = true;
          invite.disabled = true;
          try {
            const revoked = await client.revokeEmployeeInvitation(workplace.value, employee.id, employee.onboarding.invitationId);
            if (!revoked) {
              result.textContent = 'This invitation is no longer pending. Refresh the roster to see its current status.';
              return;
            }
            result.textContent = 'Invitation revoked.';
            if (document.querySelector('#admin-site-select').selectedOptions[0] === workplace) workplaceRosterRefresh.click();
          } catch (error) {
            result.textContent = error instanceof Error ? error.message : 'Could not revoke the invitation.';
          } finally {
            revoke.disabled = false;
            invite.disabled = false;
          }
        });
        item.insertBefore(revoke, result);
      }
    }
    if (employee.onboarding.invitationId) {
      const workplaceId = document.querySelector('#admin-site-select').value;
      const history = document.createElement('details');
      const title = document.createElement('summary');
      title.textContent = 'Invitation history';
      const content = document.createElement('div');
      content.setAttribute('aria-live', 'polite');
      history.append(title, content);
      history.addEventListener('toggle', async () => {
        if (!history.open) return;
        content.textContent = 'Loading recent invitations…';
        try {
          const attempts = await client.loadEmployeeInvitationHistory(workplaceId, employee.id);
          if (!history.open || !history.isConnected) return;
          content.replaceChildren();
          if (!attempts.length) {
            content.textContent = 'No invitations recorded for this workplace.';
            return;
          }
          const list = document.createElement('ol');
          for (const attempt of attempts) {
            const entry = document.createElement('li');
            const issued = document.createElement('strong');
            issued.textContent = `Issued ${formatEnrollmentTime(attempt.issued_at)}`;
            const email = document.createElement('small');
            const sendLabel = attempt.email_status === 'accepted' ? 'Email accepted for sending'
              : attempt.email_status === 'failed' ? 'Email send failed' : 'Email send status unknown';
            email.textContent = sendLabel + (attempt.email_status_at ? ` · ${formatEnrollmentTime(attempt.email_status_at)}` : '');
            const outcome = document.createElement('small');
            if (attempt.accepted_at) outcome.textContent = `Accepted ${formatEnrollmentTime(attempt.accepted_at)}`;
            else if (attempt.revoked_at) outcome.textContent = `Revoked ${formatEnrollmentTime(attempt.revoked_at)}`;
            else if (attempt.superseded_at) outcome.textContent = `Replaced ${formatEnrollmentTime(attempt.superseded_at)}`;
            else if (Date.parse(attempt.expires_at) <= Date.now()) outcome.textContent = `Expired ${formatEnrollmentTime(attempt.expires_at)}`;
            else outcome.textContent = `Awaiting acceptance · Expires ${formatEnrollmentTime(attempt.expires_at)}`;
            entry.append(issued, email, outcome);
            list.append(entry);
          }
          content.append(list);
        } catch {
          if (history.open && history.isConnected) content.textContent = 'Invitation history unavailable. Close and reopen to retry.';
        }
      });
      item.append(history);
    }
    workplaceRosterList.append(item);
  }
}

incidentRefresh.addEventListener('click', () => {
  void refreshSiteIncidents(document.querySelector('#admin-site-select').value);
});

incidentSelect.addEventListener('change', () => {
  incidentRosterFilter.value = 'all';
  renderIncidentEndControls();
  void refreshIncidentRoster(document.querySelector('#admin-site-select').value, incidentSelect.value);
});

incidentRosterFilter.addEventListener('change', () => {
  if (rosterView) renderIncidentRoster(rosterView);
});

setInterval(async () => {
  const option = incidentSelect.selectedOptions[0];
  const viewingActive = option?.dataset.status === 'active';
  if (!client || !incidentStatusKnown || document.hidden || automaticRefreshRunning || incidentRefresh.disabled ||
      accountabilityDialog.open || accountabilitySave.disabled || declarationDialog.open || declarationConfirm.disabled ||
      endIncidentDialog.open || endIncidentSubmit.disabled || (!viewingActive && activeSupabaseIncidentExists)) return;
  const workplaceId = document.querySelector('#admin-site-select').value;
  automaticRefreshRunning = true;
  try {
    const incidents = await client.loadSiteIncidents(workplaceId);
    if (document.querySelector('#admin-site-select').value !== workplaceId ||
        incidentSelect.selectedOptions[0] !== option || accountabilityDialog.open || accountabilitySave.disabled ||
        declarationDialog.open || endIncidentDialog.open) return;
    if (!viewingActive) {
      if (incidents.some((incident) => incident.status === 'active')) await refreshSiteIncidents(workplaceId);
    } else if (incidents.find((incident) => incident.id === option.value)?.status !== 'active') {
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
  incidentStatusKnown = false;
  renderIncidentDeclarationPanel();
  const previousIncident = incidentSelect.value;
  incidentList.replaceChildren();
  incidentSelect.replaceChildren();
  incidentSelect.disabled = true;
  void refreshIncidentRoster('', '');
  incidentRefresh.disabled = true;
  if (!workplaceId) {
    activeSupabaseIncidentExists = false;
    incidentStatusKnown = false;
    renderIncidentDeclarationPanel();
    incidentStatus.textContent = 'Select an assigned workplace to view its recent incidents.';
    return;
  }
  incidentStatus.textContent = 'Loading incidents…';
  try {
    const incidents = await client.loadSiteIncidents(workplaceId);
    if (requestId !== incidentRequest) return;
    activeSupabaseIncidentExists = incidents.some((incident) => incident.status === 'active');
    incidentStatusKnown = true;
    renderIncidentDeclarationPanel();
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
      incidentSelect.value = incidents.find((incident) => incident.status === 'active')?.id
        ?? incidents.find((incident) => incident.id === previousIncident)?.id
        ?? incidents[0].id;
      renderIncidentEndControls();
      await refreshIncidentRoster(workplaceId, incidentSelect.value);
    } else {
      renderIncidentEndControls();
    }
  } catch (error) {
    if (requestId === incidentRequest) {
      activeSupabaseIncidentExists = true;
      incidentStatusKnown = false;
      renderIncidentDeclarationPanel();
      incidentStatus.textContent = error instanceof Error ? error.message : 'Could not load incident status.';
      declareSiteIncidentStatus.textContent = 'Incident status could not be verified. Declaration is disabled until the list refreshes.';
    }
  } finally {
    if (requestId === incidentRequest) incidentRefresh.disabled = false;
  }
}

endSiteIncidentButton.addEventListener('click', () => {
  const selectedIncident = incidentSelect.selectedOptions[0];
  if (!incidentStatusKnown || selectedIncident?.dataset.status !== 'active') return;
  endIncidentForm.reset();
  endIncidentStatus.textContent = '';
  renderHazardClearanceField();
  endIncidentDialog.showModal();
});

endIncidentOutcome.addEventListener('change', renderHazardClearanceField);
function renderHazardClearanceField() {
  const resolving = endIncidentOutcome.value === 'resolved';
  const input = hazardClearanceField.querySelector('input');
  hazardClearanceField.hidden = !resolving;
  input.disabled = !resolving;
  input.required = resolving;
  if (!resolving) input.checked = false;
}

endIncidentCancel.addEventListener('click', () => endIncidentDialog.close());
endIncidentDialog.addEventListener('cancel', (event) => {
  if (endIncidentSubmit.disabled) event.preventDefault();
});
endIncidentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const siteId = document.querySelector('#admin-site-select').value;
  const incidentId = incidentSelect.value;
  const outcome = endIncidentOutcome.value;
  const reason = document.querySelector('#end-incident-reason').value;
  const hazardCleared = outcome === 'resolved' && hazardClearanceField.querySelector('input').checked;
  if (!siteId || !incidentId || incidentSelect.selectedOptions[0]?.dataset.status !== 'active') return;
  if (endIncidentSubmit.disabled) return;
  endIncidentSubmit.disabled = true;
  endIncidentCancel.disabled = true;
  endIncidentStatus.textContent = outcome === 'resolved'
    ? 'Checking accountability and recording hazard clearance…'
    : 'Recording the abort decision…';
  try {
    const changed = await client.endWorkplaceIncident({
      workplaceId: siteId, incidentId, outcome, reason, hazardCleared,
    });
    endIncidentDialog.close();
    await refreshSiteIncidents(siteId);
    endSiteIncidentStatus.textContent = changed
      ? `Incident ${outcome}. End notices are queued for active phones; receipt is not confirmed.`
      : 'The incident was already ended; its current status has been refreshed.';
  } catch (error) {
    endIncidentStatus.textContent = error instanceof Error ? error.message : 'Could not end the incident.';
  } finally {
    endIncidentSubmit.disabled = false;
    endIncidentCancel.disabled = false;
  }
});

declareSiteIncidentType.addEventListener('change', renderIncidentDeclarationPanel);

declareSiteIncidentButton.addEventListener('click', () => {
  const workplaceId = document.querySelector('#admin-site-select').value;
  const site = managerContext?.sites.find((candidate) => candidate.id === workplaceId);
  const policy = sitePolicies.find((candidate) => candidate.id === declareSiteIncidentType.value);
  try {
    if (!incidentStatusKnown) throw new Error('Refresh incident status before declaring.');
    if (activeSupabaseIncidentExists) throw new Error('An active incident is already listed for this workplace.');
    pendingDeclarationReview = createIncidentDeclarationReview(site, policy);
    renderDeclarationReview(pendingDeclarationReview);
    declarationStatus.textContent = '';
    declarationDialog.showModal();
  } catch (error) {
    declareSiteIncidentStatus.textContent = error instanceof Error ? error.message : 'Select a published policy.';
  }
});

declarationCancel.addEventListener('click', () => declarationDialog.close());
declarationDialog.addEventListener('cancel', (event) => {
  if (declarationConfirm.disabled) event.preventDefault();
});
declarationForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingDeclarationReview || declarationConfirm.disabled) return;
  const review = pendingDeclarationReview;
  declarationConfirm.disabled = true;
  declarationCancel.disabled = true;
  declarationStatus.textContent = 'Creating the incident and queueing phone alerts…';
  try {
    await confirmIncidentDeclaration(review, (input) => client.declareWorkplaceIncident(input));
    declarationDialog.close();
    pendingDeclarationReview = null;
    await refreshSiteIncidents(review.workplaceId);
    declareSiteIncidentStatus.textContent = 'Incident created. Alerts are queued for active registered phones; provider acceptance or queueing does not confirm receipt.';
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Incident declaration failed.';
    if (/published policy changed after review/i.test(message)) {
      try {
        sitePolicies = await client.loadSitePolicies(review.workplaceId);
        renderSitePolicy(review.workplaceId, sitePolicies);
        renderIncidentDeclarationPanel();
      } catch { /* Preserve the explicit stale-policy result if reloading also fails. */ }
      declarationDialog.close();
      pendingDeclarationReview = null;
      declareSiteIncidentStatus.textContent = 'The policy changed after you reviewed it. The current published version has been reloaded; review it before declaring.';
    } else {
      declarationStatus.textContent = message;
    }
  } finally {
    declarationConfirm.disabled = false;
    declarationCancel.disabled = false;
  }
});

function renderIncidentDeclarationPanel() {
  const workplaceId = document.querySelector('#admin-site-select').value;
  const selectedType = declareSiteIncidentType.value;
  const policies = sitePolicies.filter((policy) => policy.publishedVersion?.id);
  declareSiteIncidentType.replaceChildren();
  for (const policy of policies) {
    declareSiteIncidentType.add(new Option(`${policy.name} · version ${policy.publishedVersion.version}`, policy.id));
  }
  if (policies.some((policy) => policy.id === selectedType)) declareSiteIncidentType.value = selectedType;
  const hasSite = Boolean(workplaceId && managerContext?.sites.some((site) => site.id === workplaceId));
  declareSiteIncidentType.disabled = !hasSite || policies.length === 0;
  declareSiteIncidentButton.disabled = !hasSite || policies.length === 0 || !incidentStatusKnown || activeSupabaseIncidentExists;
  if (!hasSite) declareSiteIncidentStatus.textContent = 'Choose an assigned workplace to declare an incident.';
  else if (!incidentStatusKnown) declareSiteIncidentStatus.textContent = 'Checking the workplace incident status. Declaration is available after this check completes.';
  else if (activeSupabaseIncidentExists) declareSiteIncidentStatus.textContent = 'A Supabase incident is active. Resolve it before another declaration.';
  else if (!policies.length) declareSiteIncidentStatus.textContent = 'No published incident procedure is available for this workplace.';
  else declareSiteIncidentStatus.textContent = 'Declaration uses the selected published procedure version and creates an auditable site incident.';
  renderIncidentEndControls();
}

function renderIncidentEndControls() {
  const workplaceId = document.querySelector('#admin-site-select').value;
  const selectedIncident = incidentSelect.selectedOptions[0];
  const hasSite = Boolean(workplaceId && managerContext?.sites.some((site) => site.id === workplaceId));
  const isActive = selectedIncident?.dataset.status === 'active';
  endSiteIncidentButton.disabled = !hasSite || !incidentStatusKnown || !isActive;
  if (!hasSite) endSiteIncidentStatus.textContent = 'Choose an assigned workplace to manage its active incident.';
  else if (!incidentStatusKnown) endSiteIncidentStatus.textContent = 'Checking workplace incident status…';
  else if (!isActive) endSiteIncidentStatus.textContent = 'Select an active Supabase incident to resolve it or abort a mistaken declaration.';
  else endSiteIncidentStatus.textContent = 'Resolution requires a recorded outcome for every roster member and an explicit hazard-clear decision.';
}

function renderDeclarationReview(review) {
  declarationReview.replaceChildren();
  const heading = document.createElement('h4');
  heading.textContent = `${review.workplaceName} · ${review.incidentTypeName} · version ${review.version}`;
  const instructionsLabel = document.createElement('strong');
  instructionsLabel.textContent = 'Employee instructions';
  const instructions = document.createElement('p');
  instructions.textContent = review.instructions;
  const assemblyLabel = document.createElement('strong');
  assemblyLabel.textContent = 'Assembly point configuration';
  const assemblyList = document.createElement('ul');
  for (const point of review.assemblyPoints) {
    const item = document.createElement('li');
    item.textContent = `${point.name} · ${point.radiusMeters} m radius · ${point.latitude}, ${point.longitude}`;
    assemblyList.append(item);
  }
  const published = document.createElement('small');
  published.textContent = `Published ${formatEnrollmentTime(review.publishedAt)} · this exact version will be recorded with the incident.`;
  declarationReview.append(heading, instructionsLabel, instructions, assemblyLabel, assemblyList, published);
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
    if (requestId !== incidentRosterRequest || (background && (accountabilityDialog.open || accountabilitySave.disabled || endIncidentDialog.open || endIncidentSubmit.disabled))) return;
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
    employee_reported_safe: 'Employee reported safe',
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
    if (event.evidence) {
      const { capturedAt, accuracyMeters, assemblyAreaIndex, validationRule, result } = event.evidence;
      const evidence = document.createElement('div');
      evidence.textContent = [
        result === 'inside' ? 'Assembly-area check passed' : null,
        capturedAt ? `Fix captured ${formatEnrollmentTime(capturedAt)}` : null,
        accuracyMeters !== null ? `Accuracy ±${accuracyMeters} m` : null,
        assemblyAreaIndex !== null ? `Saved assembly area ${Number(assemblyAreaIndex) + 1}` : null,
        validationRule ? `Rule ${validationRule}` : null,
      ].filter(Boolean).join(' · ');
      item.append(evidence);
    }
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

document.querySelector('#policy-use-current-location').addEventListener('click', () => {
  const button = document.querySelector('#policy-use-current-location');
  const status = document.querySelector('#policy-location-status');
  const siteSelect = document.querySelector('#admin-site-select');
  const policySelect = document.querySelector('#policy-type');
  const latitude = document.querySelector('#policy-assembly-latitude');
  const longitude = document.querySelector('#policy-assembly-longitude');
  const siteId = siteSelect.value;
  const policyId = policySelect.value;
  const context = managerContext;
  if (!policyId || !context?.sites.some((site) => site.id === siteId && site.canPublishPolicy)) return;
  if (!navigator.geolocation) {
    status.textContent = 'Browser location is unavailable. Enter the assembly coordinates manually.';
    return;
  }
  const originalLatitude = latitude.value;
  const originalLongitude = longitude.value;
  const stillEditing = () => managerContext === context && siteSelect.value === siteId && policySelect.value === policyId;
  button.disabled = true;
  status.textContent = 'Requesting this browser’s location…';
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    button.disabled = false;
    if (!stillEditing()) return;
    if (latitude.value !== originalLatitude || longitude.value !== originalLongitude) {
      status.textContent = 'Kept the coordinates you entered while the location request was running.';
      return;
    }
    latitude.value = String(coords.latitude);
    longitude.value = String(coords.longitude);
    status.textContent = `Draft coordinates filled from this browser (accuracy ±${Math.round(coords.accuracy)} m). Verify the point and set its radius before publishing.`;
  }, () => {
    button.disabled = false;
    if (stillEditing()) status.textContent = 'Could not read browser location. Enter the assembly coordinates manually.';
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
});

document.querySelector('#publish-policy').addEventListener('click', async () => {
  const siteId = document.querySelector('#admin-site-select').value;
  const incidentTypeId = document.querySelector('#policy-type').value;
  const instructions = document.querySelector('#policy-instructions').value.trim();
  const name = document.querySelector('#assembly-name').value.trim();
  const latitude = document.querySelector('#policy-assembly-latitude').valueAsNumber;
  const longitude = document.querySelector('#policy-assembly-longitude').valueAsNumber;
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

const ownerAccessPanel = document.querySelector('#organization-access');
const ownerAccessForm = document.querySelector('#organization-access-form');
const ownerAccessStatus = document.querySelector('#organization-access-status');
const ownerAccessEmployee = document.querySelector('#access-employee');
const ownerAccessAction = document.querySelector('#access-action');
const ownerAccessRefresh = document.querySelector('#refresh-organization-access');
const accessActions = {
  departure: ['Record organization-wide departure', 'Remove employee access across the organization and revoke registered devices. Check any active incident roster and follow up with the incident manager.'],
  phone_reset: ['Reset lost Android phone access', 'Disable all Android registrations and block new Android enrollment until account recovery is confirmed.'],
  recovery_confirmed: ['Confirm account recovery', 'Confirm only after verifying the employee’s identity, resetting their credentials and signing out existing sessions. The employee must sign in again to register a replacement.'],
};
let ownerEmployees = [];

function renderOwnerAccessActions() {
  const employee = ownerEmployees.find((item) => item.employee_id === ownerAccessEmployee.value);
  ownerAccessAction.replaceChildren(new Option('Choose an action…', ''));
  ownerAccessAction.add(new Option(accessActions.departure[0], 'departure'));
  if (employee?.linked) {
    const action = employee.recovery_required ? 'recovery_confirmed' : 'phone_reset';
    ownerAccessAction.add(new Option(accessActions[action][0], action));
  }
  showOwnerAccessDetails();
}

function showOwnerAccessDetails() {
  document.querySelector('#access-action-details').textContent = accessActions[ownerAccessAction.value]?.[1] ?? '';
  ownerAccessForm.elements.confirmed.checked = false;
}

async function refreshOwnerAccess(context, success) {
  ownerAccessForm.hidden = true;
  ownerAccessRefresh.disabled = true;
  ownerAccessStatus.textContent = 'Loading organization employees…';
  try {
    const employees = await client.loadOwnedEmployeeAccessRoster();
    if (managerContext !== context) return;
    ownerEmployees = employees;
    ownerAccessForm.reset();
    ownerAccessEmployee.replaceChildren(new Option('Choose an employee…', ''));
    for (const employee of employees) {
      ownerAccessEmployee.add(new Option(
        `${employee.organization_name} · ${employee.full_name} · ${employee.work_email}${employee.recovery_required ? ' · Recovery required' : ''}`,
        employee.employee_id,
      ));
    }
    renderOwnerAccessActions();
    ownerAccessStatus.textContent = success ?? (employees.length ? '' : 'No active employees found.');
    ownerAccessForm.hidden = !employees.length;
  } catch {
    if (managerContext === context) ownerAccessStatus.textContent = success
      ? `${success} Refresh the list to see current employee access.` : 'Could not load organization employees.';
  } finally {
    if (managerContext === context) ownerAccessRefresh.disabled = false;
  }
}

ownerAccessEmployee.addEventListener('change', renderOwnerAccessActions);
ownerAccessAction.addEventListener('change', showOwnerAccessDetails);
ownerAccessRefresh.addEventListener('click', () => void refreshOwnerAccess(managerContext));
ownerAccessForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const context = managerContext;
  const submit = ownerAccessForm.querySelector('button[type="submit"]');
  const { employee, action, reason } = Object.fromEntries(new FormData(ownerAccessForm));
  submit.disabled = true;
  ownerAccessRefresh.disabled = true;
  try {
    const count = await client.manageEmployeeAccess(employee, action, reason);
    if (managerContext === context) {
      await refreshOwnerAccess(context, `Access change recorded. Devices disabled: ${count}.`);
    }
  } catch (error) {
    if (managerContext === context) ownerAccessStatus.textContent = error.message || 'Could not apply access change.';
  } finally {
    submit.disabled = false;
    if (managerContext === context) ownerAccessRefresh.disabled = false;
  }
});

function renderManagerContext(context) {
  managerContext = context;
  ownerAccessPanel.hidden = !context.organizationOwner;
  if (context.organizationOwner) void refreshOwnerAccess(context);
  document.querySelector('#signed-in-as').textContent = context.email || 'Administrator';
  const list = document.querySelector('#site-list');
  list.replaceChildren();
  const siteSelect = document.querySelector('#admin-site-select');
  siteSelect.replaceChildren();
  if (context.sites.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = 'This account has no active workplace administrator assignment.';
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
  document.querySelector('#policy-location-status').textContent = '';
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
  document.querySelector('#policy-location-status').textContent = '';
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

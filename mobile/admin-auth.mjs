import { createSupabaseManagerClient } from './supabaseManager.mjs';

const status = document.querySelector('#auth-status');
const form = document.querySelector('#auth-form');
const contextPanel = document.querySelector('#admin-context');
const submitButton = document.querySelector('#auth-submit');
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
  await client?.signOut();
  contextPanel.hidden = true;
  form.reset();
  form.hidden = false;
  document.querySelector('#roster-list').replaceChildren();
  document.querySelector('#workstation-enrollment-list').replaceChildren();
  document.querySelector('#workstation-enrollment-status').textContent = 'Sign in and select an assigned workplace to view workstation requests.';
  document.querySelector('#admin-site-select').replaceChildren();
  document.querySelector('#admin-site-select').disabled = true;
  status.textContent = 'Signed out. Your administrator session has been cleared.';
});

document.querySelector('#admin-site-select').addEventListener('change', async (event) => {
  const siteSelect = event.currentTarget;
  const workplaceId = siteSelect.value;
  const rosterStatus = document.querySelector('#roster-status');
  const list = document.querySelector('#roster-list');
  list.replaceChildren();
  const workstationList = document.querySelector('#workstation-enrollment-list');
  const workstationStatus = document.querySelector('#workstation-enrollment-status');
  workstationList.replaceChildren();
  sitePolicies = [];
  document.querySelector('#policy-fields').hidden = true;
  document.querySelector('#published-policy-summary').textContent = '';
  if (!workplaceId) {
    rosterStatus.textContent = 'Select an assigned workplace to load its employee roster.';
    workstationStatus.textContent = 'Select an assigned workplace to load workstation requests.';
    return;
  }

  siteSelect.disabled = true;
  rosterStatus.textContent = 'Loading the assigned workplace roster…';
  workstationStatus.textContent = 'Loading this workplace’s workstation requests…';
  document.querySelector('#policy-status').textContent = 'Loading the published site procedure…';
  try {
    const [employees, policies, enrollments] = await Promise.all([
      client.loadSiteEmployees(workplaceId),
      client.loadSitePolicies(workplaceId),
      client.loadSiteWorkstationEnrollments(workplaceId),
    ]);
    sitePolicies = policies;
    if (employees.length === 0) {
      rosterStatus.textContent = 'No employees are associated with this workplace.';
    } else {
      rosterStatus.textContent = `${employees.length} employee record${employees.length === 1 ? '' : 's'} · Supabase · read only`;
      for (const employee of employees) {
        const item = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = employee.name || 'Unnamed employee';
        const details = document.createElement('small');
        details.textContent = `${employee.email || 'No work email'} · ${employee.active ? 'Active' : 'Inactive'}`;
        item.append(name, details);
        list.append(item);
      }
    }
    renderWorkstationEnrollments(workplaceId, enrollments);
    renderSitePolicy(workplaceId, policies);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load this workplace data.';
    rosterStatus.textContent = message;
    workstationStatus.textContent = message;
    document.querySelector('#policy-status').textContent = message;
  } finally {
    siteSelect.disabled = false;
  }
});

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
    if (enrollment.lastSeenAt) {
      const lastSeen = document.createElement('small');
      lastSeen.textContent = `Last connected ${formatEnrollmentTime(enrollment.lastSeenAt)}`;
      item.append(lastSeen);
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

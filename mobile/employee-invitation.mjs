import { createSupabaseManagerClient } from './supabaseManager.mjs';

const form = document.querySelector('#invitation-form');
const status = document.querySelector('#invitation-status');
const invitation = new URLSearchParams(window.location.hash.slice(1));
const token = invitation.get('token');
const tokenHash = invitation.get('auth_token');
const invitedEmail = invitation.get('email') ?? '';
if (window.location.hash) {
  window.history.replaceState(null, '', window.location.pathname);
}

if (!token || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(token)) {
  status.textContent = 'Open a complete invitation link or ask your workplace admin for a new one.';
} else {
  await prepareAcceptance();
}

async function prepareAcceptance() {
  let client;
  try {
    const response = await fetch('./admin-config.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Configuration unavailable');
    client = createSupabaseManagerClient(await response.json());
  } catch {
    status.textContent = 'Bouncer is unavailable. Reopen your invitation link and try again later.';
    return;
  }

  const existingAccount = document.querySelector('#existing-account');
  const email = form.elements.namedItem('email');
  const password = form.elements.namedItem('password');
  let accountSetup = Boolean(tokenHash);
  let verifiedForSetup = false;
  function updateForm() {
    email.readOnly = accountSetup;
    email.required = !accountSetup;
    email.value = invitedEmail;
    email.placeholder = accountSetup && !invitedEmail ? 'Address from your invitation' : '';
    password.labels[0].textContent = accountSetup ? 'Create a Bouncer password' : 'Bouncer password';
    password.autocomplete = accountSetup ? 'new-password' : 'current-password';
    password.minLength = accountSetup ? 8 : 0;
    status.textContent = accountSetup ? 'Choose a password for the work email that received your invitation.'
      : 'Sign in with the verified work email that received the invitation.';
  }
  form.hidden = false;
  existingAccount.hidden = !accountSetup;
  existingAccount.addEventListener('click', async () => {
    await client.signOut();
    accountSetup = false;
    existingAccount.hidden = true;
    updateForm();
  });
  updateForm();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button');
    const { email, password } = Object.fromEntries(new FormData(form));
    form.elements.namedItem('password').value = '';
    submit.disabled = true;
    existingAccount.disabled = true;
    status.textContent = 'Accepting your invitation…';
    let passwordSaved = false;
    try {
      if (accountSetup) {
        if (!verifiedForSetup) {
          await client.verifyEmployeeInvitationEmail(tokenHash);
          verifiedForSetup = true;
        }
        await client.setInvitedEmployeePassword(password);
        passwordSaved = true;
      } else {
        await client.signIn({ email, password });
      }
      await client.acceptEmployeeInvitation(token);
      form.reset();
      form.hidden = true;
      existingAccount.hidden = true;
      status.textContent = 'Invitation accepted. Open Bouncer on Android, sign in with the same account, and register your phone.';
      await client.signOut();
    } catch {
      if (accountSetup && verifiedForSetup && !passwordSaved) {
        status.textContent = 'The password could not be saved. Try a different password or reopen a new invitation if the session has expired.';
      } else {
        await client.signOut();
        accountSetup = false;
        existingAccount.hidden = true;
        updateForm();
        status.textContent = 'Could not accept this invitation. Check your account details or ask your workplace admin for a new link.';
      }
    } finally {
      submit.disabled = false;
      existingAccount.disabled = false;
    }
  });
}

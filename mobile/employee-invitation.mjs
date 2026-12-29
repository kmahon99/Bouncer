import { createSupabaseManagerClient } from './supabaseManager.mjs';

const form = document.querySelector('#invitation-form');
const status = document.querySelector('#invitation-status');
const invitation = new URLSearchParams(window.location.hash.slice(1));
const token = invitation.get('token');
const tokenHash = invitation.get('auth_token');
const existingAccountLink = invitation.get('auth_type') === 'email';
const invitedEmail = invitation.get('email') ?? '';
const inactiveInvitationMessage = 'This invitation is no longer available. Ask your workplace admin for a new link.';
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
    if (!await client.isEmployeeInvitationPending(token)) {
      status.textContent = inactiveInvitationMessage;
      return;
    }
  } catch {
    status.textContent = 'Bouncer is unavailable. Reopen your invitation link and try again later.';
    return;
  }

  const existingAccount = document.querySelector('#existing-account');
  const email = form.elements.namedItem('email');
  const password = form.elements.namedItem('password');
  const passwordConfirmation = form.elements.namedItem('passwordConfirmation');
  const submit = form.querySelector('button');
  let accountSetup = Boolean(tokenHash) && !existingAccountLink;
  let emailLinkSignIn = Boolean(tokenHash) && existingAccountLink;
  let verifiedForSetup = false;
  function updateForm() {
    email.readOnly = accountSetup || emailLinkSignIn;
    email.required = !email.readOnly;
    email.value = invitedEmail;
    email.placeholder = accountSetup && !invitedEmail ? 'Address from your invitation' : '';
    password.labels[0].textContent = accountSetup ? 'Create a Bouncer password' : 'Bouncer password';
    password.autocomplete = accountSetup ? 'new-password' : 'current-password';
    password.minLength = accountSetup ? 8 : 0;
    password.labels[0].hidden = emailLinkSignIn;
    password.hidden = emailLinkSignIn;
    password.disabled = emailLinkSignIn;
    password.required = !emailLinkSignIn;
    passwordConfirmation.labels[0].hidden = !accountSetup;
    passwordConfirmation.hidden = !accountSetup;
    passwordConfirmation.disabled = !accountSetup;
    passwordConfirmation.required = accountSetup;
    passwordConfirmation.value = '';
    submit.textContent = emailLinkSignIn ? 'Accept invitation and join workplace' : 'Accept invitation';
    existingAccount.textContent = emailLinkSignIn ? 'Use your password instead' : 'Sign in with an existing password';
    status.textContent = accountSetup ? 'Choose a password for the work email that received your invitation.'
      : emailLinkSignIn ? 'This email link verifies your existing Bouncer account. Your existing password stays the same.'
      : 'Sign in with the verified work email that received the invitation.';
  }
  form.hidden = false;
  existingAccount.hidden = !accountSetup && !emailLinkSignIn;
  existingAccount.addEventListener('click', async () => {
    await client.signOut();
    accountSetup = false;
    emailLinkSignIn = false;
    existingAccount.hidden = true;
    updateForm();
  });
  updateForm();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { email, password, passwordConfirmation } = Object.fromEntries(new FormData(form));
    if (accountSetup && password !== passwordConfirmation) {
      status.textContent = 'Passwords do not match. Enter the same password in both fields.';
      form.elements.namedItem('passwordConfirmation').focus();
      return;
    }
    form.elements.namedItem('password').value = '';
    form.elements.namedItem('passwordConfirmation').value = '';
    submit.disabled = true;
    existingAccount.disabled = true;
    status.textContent = 'Accepting your invitation…';
    let passwordSaved = false;
    try {
      let pending;
      try {
        pending = await client.isEmployeeInvitationPending(token);
      } catch {
        status.textContent = 'Bouncer could not check the invitation. Try again in a moment.';
        return;
      }
      if (!pending) {
        form.hidden = true;
        existingAccount.hidden = true;
        status.textContent = inactiveInvitationMessage;
        await client.signOut();
        return;
      }
      if (accountSetup) {
        if (!verifiedForSetup) {
          await client.verifyEmployeeInvitationEmail(tokenHash);
          verifiedForSetup = true;
        }
        await client.setInvitedEmployeePassword(password);
        passwordSaved = true;
      } else if (emailLinkSignIn) {
        await client.verifyEmployeeInvitationEmail(tokenHash, 'email');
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
        emailLinkSignIn = false;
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

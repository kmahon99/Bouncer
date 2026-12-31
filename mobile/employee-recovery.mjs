import { createSupabaseManagerClient } from './supabaseManager.mjs';

const status = document.querySelector('[role="status"]');
const verify = document.querySelector('#verify-recovery');
const form = document.querySelector('form');
const password = document.querySelector('#new-password');
const passwordConfirmation = document.querySelector('#confirm-new-password');
const submit = form.querySelector('button');
const token = new URLSearchParams(location.hash.slice(1)).get('token_hash');
history.replaceState(null, '', location.pathname);

if (!token) {
  status.textContent = 'This recovery link is incomplete. Ask your administrator for a new link.';
} else {
  status.textContent = 'Continue to verify this recovery link.';
  verify.hidden = false;
}

let client;
let passwordUpdated = false;
verify.addEventListener('click', async () => {
  verify.disabled = true;
  try {
    const response = await fetch('/admin-config.json', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const config = await response.json();
    client = createSupabaseManagerClient({ url: config.url, publicKey: config.publicKey });
    const email = await client.verifyEmployeeRecovery(token);
    status.textContent = email ? `Set a new password for ${email}.` : 'Set a new password for your account.';
    form.hidden = false;
    verify.hidden = true;
  } catch {
    status.textContent = 'Could not verify the recovery link. Ask your administrator for a new link if it has expired.';
    verify.disabled = false;
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!passwordUpdated && password.value !== passwordConfirmation.value) {
    status.textContent = 'Passwords do not match. Enter the same password in both fields.';
    passwordConfirmation.focus();
    return;
  }
  submit.disabled = true;
  status.textContent = passwordUpdated ? 'Signing out all devices…' : 'Updating your password…';
  try {
    if (!passwordUpdated) {
      await client.setInvitedEmployeePassword(password.value);
      passwordUpdated = true;
      password.value = '';
      password.disabled = true;
      passwordConfirmation.value = '';
      passwordConfirmation.disabled = true;
      submit.textContent = 'Sign out all devices';
    }
    await client.signOutAllSessions();
    form.hidden = true;
    status.textContent = 'Password updated and sessions revoked. Ask your administrator to confirm recovery, then sign in on Android.';
  } catch (error) {
    if (passwordUpdated) {
      status.textContent = 'Password updated. Signing out other devices failed. Retry before asking your administrator to confirm recovery.';
    } else if (error.code === 'same_password') {
      status.textContent = 'Choose a password different from your current password.';
      password.value = '';
      passwordConfirmation.value = '';
      password.focus();
    } else {
      status.textContent = error.message || 'Could not change your password.';
    }
  } finally {
    submit.disabled = false;
  }
});

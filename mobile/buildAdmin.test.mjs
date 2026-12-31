import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAdmin } from './buildAdmin.mjs';

test('hosted admin build includes authenticated tools and excludes local demo requests and controls', async (t) => {
  const output = await mkdtemp(join(tmpdir(), 'bouncer-admin-test-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  await buildAdmin(output, {
    SUPABASE_URL: 'https://demo.example.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  });
  assert.deepEqual((await readdir(output)).sort(), [
    'admin-auth.mjs', 'admin-config.json', 'employee-invitation.html', 'employee-invitation.mjs', 'employee-recovery.html',
    'employee-recovery.mjs', 'incidentDeclaration.mjs', 'index.html',
    'manifestActions.mjs', 'supabaseManager.mjs',
  ]);
  const html = await readFile(join(output, 'index.html'), 'utf8');
  assert.match(html, /content="\/admin-config.json"/);
  assert.match(html, /Incident audit history/);
  assert.match(html, /<nav[^>]+aria-label="Workplace administration"/);
  for (const section of ['workspace-policy', 'workspace-incidents', 'workspace-employees', 'workspace-devices']) {
    assert.match(html, new RegExp(`href="#${section}"`));
    assert.match(html, new RegExp(`id="${section}"`));
  }
  assert.match(html, /policy-use-current-location/);
  assert.match(html, /id="add-workplace-employee"/);
  assert.match(html, /Add employee and send invitation/);
  assert.doesNotMatch(html, /Local synthetic test controls|Declare a local demo incident|\/api\/incidents|id="declare-form"/);
  const invitation = await readFile(join(output, 'employee-invitation.html'), 'utf8');
  assert.match(invitation, /name="referrer" content="no-referrer"/);
  assert.match(invitation, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(invitation, /src="\.\/employee-invitation\.mjs"/);
  assert.match(invitation, /<input[^>]+name="passwordConfirmation"[^>]+type="password"[^>]+autocomplete="new-password"/);
  const recovery = await readFile(join(output, 'employee-recovery.html'), 'utf8');
  assert.match(recovery, /<input[^>]+id="confirm-new-password"[^>]+type="password"[^>]+autocomplete="new-password"[^>]+required/);
  const recoveryScript = await readFile(join(output, 'employee-recovery.mjs'), 'utf8');
  assert.match(recoveryScript, /error\.code === 'same_password'[\s\S]*?Choose a password different from your current password\./);
  const inviteScript = await readFile(join(output, 'employee-invitation.mjs'), 'utf8');
  const mailTemplate = await readFile(new URL('../supabase/templates/employee-invite.html', import.meta.url), 'utf8');
  assert.match(mailTemplate, /&amp;email={{ urlquery \.Email }}/);
  assert.match(inviteScript, /invitation\.get\('email'\)/);
  assert.match(inviteScript, /email\.readOnly = accountSetup/);
  assert.match(inviteScript, /Your existing password stays the same/);
  assert.match(inviteScript, /Accept invitation and join workplace/);
  assert.deepEqual(JSON.parse(await readFile(join(output, 'admin-config.json'), 'utf8')), {
    enabled: true, url: 'https://demo.example.test', publicKey: 'sb_publishable_test',
  });
});

test('hosted admin build rejects loopback HTTP and server-only keys before writing output', async (t) => {
  const output = await mkdtemp(join(tmpdir(), 'bouncer-admin-test-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  await assert.rejects(buildAdmin(output, {
    SUPABASE_URL: 'http://127.0.0.1:55121', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  }), /HTTPS/);
  await assert.rejects(buildAdmin(output, {
    SUPABASE_URL: 'https://demo.example.test', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test',
  }), /publishable/);
  assert.deepEqual(await readdir(output), []);
});

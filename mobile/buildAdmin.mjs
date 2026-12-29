import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSupabasePublicConfig } from './supabaseManagerConfig.mjs';

const source = (name) => new URL(name, import.meta.url);
const localDemoBlock = /<!-- BEGIN LOCAL DEMO -->[\s\S]*?<!-- END LOCAL DEMO -->/g;
const assets = [
  'admin-auth.mjs', 'supabaseManager.mjs', 'manifestActions.mjs', 'incidentDeclaration.mjs',
  'employee-invitation.html', 'employee-invitation.mjs',
  'employee-recovery.html', 'employee-recovery.mjs',
];

export async function buildAdmin(output, environment = process.env) {
  const config = getSupabasePublicConfig(environment);
  if (!config.enabled) throw new Error('Set a Supabase HTTPS URL and publishable key.');
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Set a Supabase HTTPS project URL without a path or credentials.');
  }
  const template = await readFile(source('admin.html'), 'utf8');
  if (!template.includes('<!-- HOSTED ADMIN CONFIG -->') || [...template.matchAll(localDemoBlock)].length !== 3) {
    throw new Error('The admin template is missing its deployment markers.');
  }
  const html = template.replace(localDemoBlock, '')
    .replace('<!-- HOSTED ADMIN CONFIG -->', '<meta name="bouncer-admin-config" content="/admin-config.json" />');
  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, 'index.html'), html),
    writeFile(join(output, 'admin-config.json'), JSON.stringify(config) + '\n'),
    ...assets.map((asset) => copyFile(source(asset), join(output, asset))),
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await buildAdmin(fileURLToPath(source('dist/admin/')));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

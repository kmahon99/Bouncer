import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = fileURLToPath(new URL('../', import.meta.url));

export function countPassingAssertions(output) {
  const lines = output.split(/\r?\n/);
  const failures = lines.filter((line) => /^not ok\b/.test(line));
  if (failures.length) throw new Error(failures.join('\n'));
  const plan = lines.find((line) => /^1\.\.\d+$/.test(line));
  const assertions = lines.filter((line) => /^ok \d+\b/.test(line));
  const expected = Number(plan?.slice(3));
  if (!expected || assertions.length !== expected) throw new Error('Database test plan is incomplete.');
  if (!lines.includes('ROLLBACK')) throw new Error('Database test did not report a rollback.');
  return assertions.length;
}

function checkDemoRehearsal() {
  const testDirectory = new URL('./tests/', import.meta.url);
  const files = readdirSync(testDirectory).filter((name) => name.endsWith('.test.sql')).sort();
  if (!files.length) throw new Error('No database tests were found.');

  let passed = 0;
  for (const file of files) {
    const sql = readFileSync(new URL(file, testDirectory), 'utf8');
    if (!/^begin;\s/i.test(sql) || !/rollback;\s*$/i.test(sql)) {
      throw new Error(`${file} must run in a rollback-only transaction.`);
    }
    try {
      const output = execFileSync('docker', [
        'exec', '-i', 'supabase_db_bouncer', 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-At',
        '-v', 'ON_ERROR_STOP=1',
      ], { input: sql, encoding: 'utf8', cwd: repository, stdio: ['pipe', 'pipe', 'inherit'] });
      const count = countPassingAssertions(output);
      passed += count;
      console.log(`${file}: ${count} passing assertions`);
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
  console.log(`${passed} passing database assertions across ${files.length} suites.`);

  const mobileTests = readdirSync(new URL('../mobile/', import.meta.url))
    .filter((name) => name.endsWith('.test.mjs')).sort().map((name) => `mobile/${name}`);
  execFileSync(process.execPath, ['--test', ...mobileTests, 'supabase/check-demo-rehearsal.test.mjs'], {
    cwd: repository, stdio: 'inherit',
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    checkDemoRehearsal();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

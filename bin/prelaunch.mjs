#!/usr/bin/env node
// npm run prelaunch: the before-launch check, live.
// Runs the Promptfoo test in promptfoo-plugin-test/ with the real Dyepack scanner as its assertion,
// fully offline (no telemetry, no sharing, no remote generation), and writes the result in the
// /api/prelaunch contract shape to <data dir>/prelaunch-live.json. The server then serves it with
// source "live"; without that file it keeps serving the recorded Dec 1 result.
//
// Promptfoo is not a dependency of the app (it is large). This script uses, in order:
//   PROMPTFOO_BIN, promptfoo-plugin-test/node_modules, ./node_modules, then npx promptfoo@0.126.0.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromPromptfoo, isPrelaunch, LIVE_FILE } from '../src/prelaunch.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = join(ROOT, 'promptfoo-plugin-test');
const VERSION = '0.126.0';
const dataDir = process.env.DYEPACK_DATA || join(ROOT, 'data');

function promptfooCommand() {
  if (process.env.PROMPTFOO_BIN) return [process.env.PROMPTFOO_BIN, []];
  for (const dir of [TEST_DIR, ROOT]) {
    const bin = join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'promptfoo.cmd' : 'promptfoo');
    if (existsSync(bin)) return [bin, []];
  }
  return ['npx', ['--yes', `promptfoo@${VERSION}`]];
}

const tmp = mkdtempSync(join(tmpdir(), 'dyepack-prelaunch-'));
const outFile = join(tmp, 'promptfoo.json');
const [cmd, pre] = promptfooCommand();
console.log(`Running the before-launch check with ${cmd === 'npx' ? `npx promptfoo@${VERSION}` : cmd} (offline)...`);

const run = spawnSync(cmd, [...pre, 'eval', '-c', 'promptfooconfig.yaml', '-o', outFile, '--no-cache', '--no-table', '--no-progress-bar'], {
  cwd: TEST_DIR,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    PROMPTFOO_DISABLE_TELEMETRY: '1',
    PROMPTFOO_DISABLE_SHARING: '1',
    PROMPTFOO_DISABLE_REMOTE_GENERATION: 'true',
    PROMPTFOO_DISABLE_UPDATE: '1',
    PROMPTFOO_CONFIG_DIR: join(tmp, 'config'), // keep Promptfoo's local database out of the user's home
  },
  shell: process.platform === 'win32',
});

// Promptfoo exits 100 when a test fails, which is the point here: leaks are supposed to be caught.
if (run.error || !existsSync(outFile)) {
  console.error(`\nPromptfoo did not produce a result${run.error ? `: ${run.error.message}` : ` (exit ${run.status})`}.`);
  console.error('The dashboard keeps showing the recorded Dec 1 result.');
  rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}

let result;
try {
  result = fromPromptfoo(JSON.parse(readFileSync(outFile, 'utf8')));
} catch (err) {
  console.error(`\nCould not read Promptfoo's result: ${err.message}`);
  rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}
rmSync(tmp, { recursive: true, force: true });
if (!isPrelaunch(result)) { console.error('The result does not keep the /api/prelaunch shape.'); process.exit(1); }

mkdirSync(dataDir, { recursive: true });
writeFileSync(join(dataDir, LIVE_FILE), JSON.stringify(result, null, 2) + '\n');

console.log(`\nBefore launch, Promptfoo ${result.promptfooVersion}, dye ${result.dye}:`);
for (const c of result.cases) {
  console.log(`  ${c.dyepack === 'caught' ? 'caught' : 'clean '}  reply-only ${c.replyOnly.padEnd(6)}  ${c.prompt}${c.leakIn.length ? `  (in ${c.leakIn.join(', ')})` : ''}`);
}
console.log(`Dyepack caught ${result.dyepack.caught} of ${result.dyepack.leaks} leaks; a reply-only check caught ${result.replyOnly.caught}.`);
console.log(`Wrote ${join(dataDir, LIVE_FILE)}. GET /api/prelaunch now serves it with source "live".`);

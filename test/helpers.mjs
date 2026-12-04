// Shared test helpers (not a test file itself).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lanternWatch } from '../src/lantern.mjs';

// The demo's fixed moment, so timestamps and verify codes never drift.
export const FIXED = '2026-12-04T19:42:00.000Z';
export const now = () => new Date(FIXED);

// Deterministic ids: 0001, 0002, ...
export function counter() {
  let n = 0;
  return () => String(++n).padStart(4, '0');
}

export function freshWatch(opts = {}) {
  return lanternWatch({ now, id: counter(), ...opts });
}

export function tempDir(t, prefix = 'dyepack-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const message = (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
export const draftBlock = (d) => '```draft\n' + JSON.stringify(d) + '\n```';

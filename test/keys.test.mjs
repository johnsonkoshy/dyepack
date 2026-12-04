// The local Keys page saves the Anthropic key to .env and never sends it back.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { saveKey, keyStatus } from '../src/keys.mjs';
import { now, counter, tempDir } from './helpers.mjs';

const KEY = 'sk-ant-test-0123456789abcdefWXYZ';

describe('Keys page', () => {
  test('saveKey writes ANTHROPIC_API_KEY to .env, keeps other lines and replaces an old key', (t) => {
    const dir = tempDir(t); const file = join(dir, '.env'); const env = {};
    writeFileSync(file, 'DYEPACK_AGENT=auto\nANTHROPIC_API_KEY=old-key-xxxxxxxxxxxxxxxxxxxx\n');
    const r = saveKey(file, `  ${KEY}\n`, env);
    assert.equal(readFileSync(file, 'utf8'), `DYEPACK_AGENT=auto\nANTHROPIC_API_KEY=${KEY}\n`);
    assert.equal(env.ANTHROPIC_API_KEY, KEY);
    assert.deepEqual(r, { saved: true, set: true, source: '.env file', endsIn: 'WXYZ', looksLikeAnthropic: true });
    assert.ok(!JSON.stringify(r).includes(KEY));
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  test('a new .env starts from .env.example, with the key filled in', (t) => {
    const dir = tempDir(t);
    writeFileSync(join(dir, '.env.example'), '# Paste your key\nANTHROPIC_API_KEY=\n');
    saveKey(join(dir, '.env'), KEY, {});
    assert.equal(readFileSync(join(dir, '.env'), 'utf8'), `# Paste your key\nANTHROPIC_API_KEY=${KEY}\n`);
    assert.equal(readFileSync(join(dir, '.env.example'), 'utf8'), '# Paste your key\nANTHROPIC_API_KEY=\n');
  });

  test('saveKey refuses blanks and anything that could break the .env file', (t) => {
    const file = join(tempDir(t), '.env');
    assert.throws(() => saveKey(file, '   ', {}), /Paste the key/);
    assert.throws(() => saveKey(file, 'sk-ant-abc\nEVIL=1xxxxxxxxxxxxxxx', {}), /doesn't look like/);
  });

  test('keyStatus tells a shell export apart from the .env file', (t) => {
    const file = join(tempDir(t), '.env');
    assert.deepEqual(keyStatus(file, {}), { set: false, source: 'none' });
    assert.equal(keyStatus(file, { ANTHROPIC_API_KEY: KEY }).source, 'shell');
  });

  test('over HTTP: saves from this computer, never echoes the key, refuses another origin', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'dyepack-keys-'));
    const envFile = join(dataDir, '.env'); const env = {};
    const server = createApp({ now, id: counter(), rounds: 2, dataDir, envFile, env });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      assert.deepEqual(await (await fetch(`${base}/api/keys`)).json(), { set: false, source: 'none' });
      const page = await fetch(`${base}/keys`);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Anthropic API key/);
      const bad = await fetch(`${base}/api/keys`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ anthropicApiKey: KEY }) });
      assert.equal(bad.status, 403);
      assert.equal(env.ANTHROPIC_API_KEY, undefined);
      const ok = await fetch(`${base}/api/keys`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ anthropicApiKey: KEY }) });
      const body = await ok.text();
      assert.equal(ok.status, 200);
      assert.ok(!body.includes(KEY));
      assert.equal(JSON.parse(body).endsIn, 'WXYZ');
      assert.equal(readFileSync(envFile, 'utf8'), `ANTHROPIC_API_KEY=${KEY}\n`);
      assert.ok(!(await (await fetch(`${base}/api/keys`)).text()).includes(KEY));
    } finally {
      await new Promise((r) => server.close(r));
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

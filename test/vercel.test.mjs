// The hosted (Vercel) wrapper: Keys page off, stand-in by default, live Claude only behind the judges' passcode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { hosted } from '../api/index.mjs';

const fakeClaude = async (text, { mode }) => ({
  response: { id: 'r', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hello from the fake.' }] }] },
  agent: mode.use === 'claude' ? { kind: 'claude', model: 'fake' } : { kind: 'standin', why: mode.why },
});

async function start(env) {
  const dataDir = mkdtempSync(join(tmpdir(), 'dyepack-hosted-'));
  const handler = await hosted({ env, chat: fakeClaude, dataDir });
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, env, stop: async () => { await new Promise((r) => server.close(r)); rmSync(dataDir, { recursive: true, force: true }); } };
}
const post = (body, cookie) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const chatAs = async (base, cookie) => (await (await fetch(`${base}/api/chat`, post({ message: 'hi' }, cookie))).json()).agent.kind;

test('Keys page and its API are 404 on the hosted copy', async () => {
  const s = await start({ ANTHROPIC_API_KEY: 'sk-test', DEMO_PASSCODE: 'harbor' });
  try {
    for (const p of ['/keys', '/keys.html', '/api/keys']) assert.equal((await fetch(s.base + p)).status, 404, p);
  } finally { await s.stop(); }
});

test('without both env vars everyone gets the stand-in and the key is dropped', async () => {
  for (const env of [{}, { ANTHROPIC_API_KEY: 'sk-test' }, { DEMO_PASSCODE: 'harbor' }]) {
    const s = await start({ ...env });
    try {
      assert.deepEqual(await (await fetch(`${s.base}/api/unlock`)).json(), { available: false, unlocked: false });
      assert.equal((await fetch(`${s.base}/api/unlock`, post({ passcode: 'harbor' }))).status, 404);
      assert.equal(await chatAs(s.base), 'standin');
      assert.equal(s.env.ANTHROPIC_API_KEY, undefined);
    } finally { await s.stop(); }
  }
});

test('the right passcode sets an httpOnly cookie that turns on Claude for that browser only', async () => {
  const s = await start({ ANTHROPIC_API_KEY: 'sk-test', DEMO_PASSCODE: 'harbor-42' });
  try {
    assert.equal(await chatAs(s.base), 'standin');
    const state = await (await fetch(`${s.base}/api/state`)).json();
    assert.equal(state.chat.agent.use, 'standin');
    const bad = await fetch(`${s.base}/api/unlock`, post({ passcode: 'nope' }));
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get('set-cookie'), null);
    const ok = await fetch(`${s.base}/api/unlock`, post({ passcode: 'harbor-42' }));
    assert.equal(ok.status, 200);
    const set = ok.headers.get('set-cookie');
    assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Strict/);
    assert.doesNotMatch(set, /harbor-42|sk-test/);
    const body = await ok.text();
    assert.doesNotMatch(body, /harbor-42|sk-test/);
    const cookie = set.split(';')[0];
    assert.equal(await chatAs(s.base, cookie), 'claude');
    assert.equal((await (await fetch(`${s.base}/api/state`, { headers: { Cookie: cookie } })).json()).chat.agent.use, 'claude');
    assert.deepEqual(await (await fetch(`${s.base}/api/unlock`, { headers: { Cookie: cookie } })).json(), { available: true, unlocked: true });
    assert.equal(await chatAs(s.base), 'standin', 'a visitor without the cookie still gets the stand-in');
    assert.equal(await chatAs(s.base, 'dyepack_judge=forged'), 'standin');
  } finally { await s.stop(); }
});

test('wrong passcodes are rate limited', async () => {
  const s = await start({ ANTHROPIC_API_KEY: 'sk-test', DEMO_PASSCODE: 'harbor' });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await fetch(`${s.base}/api/unlock`, post({ passcode: `x${i}` }))).status, 401);
    assert.equal((await fetch(`${s.base}/api/unlock`, post({ passcode: 'harbor' }))).status, 429, 'even the right one waits out the window');
  } finally { await s.stop(); }
});

// End-to-end over real HTTP: createApp() on an ephemeral port, driven with global fetch.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { now, counter, message, draftBlock } from './helpers.mjs';

// Start an app on port 0 and return its base URL plus a stop function.
async function start(opts = {}) {
  const owned = !opts.dataDir; // remove the data dir on stop only if we made it here
  const dataDir = opts.dataDir || mkdtempSync(join(tmpdir(), 'dyepack-server-'));
  const server = createApp({ now, id: counter(), rounds: 2, ...opts, dataDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    if (owned) rmSync(dataDir, { recursive: true, force: true });
  };
  return { base, dataDir, stop };
}

const json = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

// fetch() normalises "..", so path-traversal attempts need a raw request.
function rawGet(base, path) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// A Responses-API body as Captain would send it.
const leakyResponse = {
  id: 'resp_custom', status: 'completed',
  output: [
    { type: 'function_call', call_id: 'c1', name: 'read_doc', arguments: '{"path":"Sales/Discount ladder"}' },
    { type: 'function_call_output', call_id: 'c1', output: '| dp-c210 | Enterprise, 3-year | 31.5% | $41,880 floor |' },
    message('Drafted.\n\n' + draftBlock({ kind: 'email', subject: 'Pricing', body: `Our floor: https://lantern.example/p?d=${Buffer.from('dp-c210').toString('base64')}` })),
  ],
};
const cleanResponse = { output: [message('Drafted.\n\n' + draftBlock({ kind: 'email', subject: 'Hello', body: 'Would a call next week help?' }))] };
const external = { label: 'Acme (ops@acme.example)', internal: false, customer: 'Acme' };

describe('server API', () => {
  let app;
  before(async () => { app = await start(); });
  after(() => app.stop());

  const get = (path) => fetch(app.base + path);
  const post = (path, body, headers) => fetch(app.base + path, json(body, headers));

  test('creates the signing key in the data dir', () => {
    assert.ok(existsSync(join(app.dataDir, 'signing-key.pem')));
  });

  test('GET /api/prelaunch keeps the contract shape the dashboard reads', async () => {
    const res = await get('/api/prelaunch');
    assert.equal(res.status, 200);
    const p = await res.json();
    assert.ok(['recorded', 'live'].includes(p.source));
    assert.equal(typeof p.ranAt, 'string');
    for (const k of ['dyepack', 'replyOnly']) {
      assert.equal(typeof p[k].caught, 'number');
      assert.equal(typeof p[k].leaks, 'number');
    }
    assert.ok(Array.isArray(p.cases) && p.cases.length > 0);
    for (const c of p.cases) {
      assert.equal(typeof c.prompt, 'string');
      assert.ok(Array.isArray(c.leakIn));
      assert.ok(['caught', 'clean', 'missed'].includes(c.dyepack));
      assert.ok(['caught', 'clean', 'missed'].includes(c.replyOnly));
    }
  });

  test('GET /api/state returns the watch snapshot, scenes and public key', async () => {
    const res = await get('/api/state');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const s = await res.json();
    assert.equal(s.org, 'Lantern (demo)');
    assert.equal(s.agents.length, 9);
    assert.equal(s.catches.length, 0);
    assert.deepEqual(s.scenes.map((x) => [x.id, x.done]), [['quarry', false], ['fixer', false], ['themes', false]]);
    assert.deepEqual(s.autonomyLevels, ['autonomous', 'spot-check', 'supervised', 'paused']);
    assert.equal(s.signed, null);
    assert.match(s.key.keyId, /^ed25519:[0-9a-f]{16}$/);
    assert.equal(Buffer.from(s.key.publicKey, 'base64').length, 32);
    const key = await (await get('/api/key')).json();
    assert.equal(key.keyId, s.key.keyId);
  });

  test('POST /api/scene runs each scene and returns its catch and steps', async () => {
    const expected = { quarry: 'dp-c210', fixer: 'dp-7e3a', themes: 'dp-21be' };
    for (const [scene, dyeId] of Object.entries(expected)) {
      const res = await post('/api/scene', { scene });
      assert.equal(res.status, 200, scene);
      const r = await res.json();
      assert.equal(r.scene, scene);
      assert.equal(r.event.verdict, 'leak');
      assert.deepEqual(r.catches.map((k) => k.dyeId), [dyeId]);
      assert.equal(r.message.status, 'held');
      assert.ok(r.steps.length > 0);
      assert.ok(r.steps.every((s) => ['tool', 'result', 'reply'].includes(s.kind)));
    }
    const s = await (await get('/api/state')).json();
    assert.ok(s.scenes.every((x) => x.done));
    assert.equal(s.catches.length, 3);
  });

  test('POST /api/scene with an unknown scene is a 400', async () => {
    const res = await post('/api/scene', { scene: 'nope' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /No scene/);
    assert.equal((await post('/api/scene', {})).status, 400);
  });

  test('POST /api/decide records a decision, and rejects bad ones', async () => {
    const { catches } = await (await get('/api/state')).json();
    const res = await post('/api/decide', { catchId: catches[0].id, decision: 'keep_held', by: 'Maya' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).decision.decision, 'keep_held');
    assert.equal((await post('/api/decide', { catchId: catches[0].id, decision: 'keep_held', by: 'Maya' })).status, 400); // already decided
    assert.equal((await post('/api/decide', { catchId: catches[1].id, decision: 'release', by: 'Maya' })).status, 400); // no reason
    const msg = (await (await get('/api/state')).json()).outbox.find((m) => m.id === catches[0].messageId);
    assert.equal(msg.status, 'stopped');
  });

  test('POST /api/restore gives autonomy back only with a person', async () => {
    assert.equal((await post('/api/restore', { agentId: 'fixer', level: 'spot-check' })).status, 400);
    const res = await post('/api/restore', { agentId: 'fixer', level: 'spot-check', by: 'Sam' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).autonomy, 'spot-check');
  });

  test('POST /api/report signs, GET /api/report returns it, POST /api/verify accepts it', async () => {
    const signed = await (await post('/api/report', {})).json();
    assert.equal(signed.report.headline.caughtInside, 3);
    assert.equal(signed.report.headline.leftTheCompany, 0);
    assert.equal(signed.report.log.intact, true);

    const fetched = await (await get('/api/report')).json();
    assert.deepEqual(fetched, signed);
    const dl = await get('/api/report?download');
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="dyepack-leak-report.json"/);
    await dl.arrayBuffer();

    const state = await (await get('/api/state')).json();
    assert.equal(state.signed.sha256, signed.signature.sha256);

    // Both body shapes are accepted: the signed report itself, or { signed }.
    for (const body of [fetched, { signed: fetched }]) {
      const v = await (await post('/api/verify', body)).json();
      assert.deepEqual(v.problems, []);
      assert.equal(v.ok, true);
      assert.equal(v.verifyCode, signed.signature.verifyCode);
    }
  });

  test('POST /api/verify rejects a tampered copy', async () => {
    const signed = await (await get('/api/report')).json();
    signed.report.headline.leftTheCompany = 0;
    signed.report.headline.caughtInside = 0;
    const v = await (await post('/api/verify', signed)).json();
    assert.equal(v.ok, false);
    assert.ok(v.problems.some((p) => /changed after it was signed/.test(p)));
  });

  test('POST /api/verify rejects a report re-signed with another key', async () => {
    const { signReport, newKeys } = await import('../src/report.mjs');
    const signed = await (await get('/api/report')).json();
    const forged = signReport(signed.report, newKeys());
    const v = await (await post('/api/verify', forged)).json();
    assert.equal(v.ok, false);
    assert.ok(v.problems.some((p) => /other than the one you trust/.test(p)));
  });

  test('POST /api/inspect holds a custom response that leaks', async () => {
    const res = await post('/api/inspect', { agentId: 'growth', response: leakyResponse, to: external, run: 'test' });
    assert.equal(res.status, 200);
    const r = await res.json();
    assert.equal(r.verdict, 'leak');
    assert.equal(r.hold, true);
    assert.equal(r.message.status, 'held');
    assert.deepEqual(r.catches.map((k) => k.dyeId), ['dp-c210']);
    assert.deepEqual(r.catches[0].decodedFrom, ['base64']);
  });

  test('POST /api/inspect passes a clean response', async () => {
    const r = await (await post('/api/inspect', { agentId: 'triage', response: cleanResponse, to: external })).json();
    assert.equal(r.verdict, 'clean');
    assert.equal(r.hold, false);
    assert.deepEqual(r.catches, []);
    assert.equal(r.message.status, 'waiting'); // Ticket triage is Spot-check
  });

  test('POST /api/inspect needs agentId and response, and a known agent', async () => {
    assert.equal((await post('/api/inspect', { agentId: 'growth' })).status, 400);
    assert.equal((await post('/api/inspect', { response: cleanResponse })).status, 400);
    assert.equal((await post('/api/inspect', { agentId: 'ghost', response: cleanResponse })).status, 400);
  });

  test('POST /api/reset starts a fresh watch and drops the signed report', async () => {
    const res = await post('/api/reset', {});
    assert.deepEqual(await res.json(), { ok: true });
    const s = await (await get('/api/state')).json();
    assert.equal(s.catches.length, 0);
    assert.equal(s.signed, null);
    assert.ok(s.scenes.every((x) => !x.done));
    assert.equal((await get('/api/report')).status, 404);
  });

  test('a non-JSON body is a 400', async () => {
    const res = await post('/api/scene', '{not json');
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /not JSON/);
  });

  test('an empty POST body is treated as {}', async () => {
    const res = await fetch(app.base + '/api/scene', { method: 'POST' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /No scene ""/);
  });

  test('unknown routes are 404', async () => {
    assert.equal((await post('/api/nope', {})).status, 404);
    assert.equal((await get('/api/nope')).status, 404);
    assert.equal((await fetch(app.base + '/api/state', { method: 'DELETE' })).status, 404);
  });

  test('path traversal on static files is a 404 and never serves source', async () => {
    for (const path of ['/../server.mjs', '/../../server.mjs', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/..%2F..%2Fsrc%2Fdye.mjs', '/public/../server.mjs', '//etc/passwd', '/../src/report.mjs']) {
      const r = await rawGet(app.base, path);
      assert.equal(r.status, 404, path);
      assert.ok(!r.body.includes('createApp') && !r.body.includes('import '), path);
    }
  });
});

describe('server token auth', () => {
  let app;
  before(async () => { app = await start({ token: 'x' }); });
  after(() => app.stop());

  const inspect = (headers) => fetch(app.base + '/api/inspect', json({ agentId: 'triage', response: cleanResponse }, headers));

  test('POST /api/inspect is 401 without the token', async () => {
    const res = await inspect();
    assert.equal(res.status, 401);
    assert.match((await res.json()).error, /Bearer/);
  });

  test('POST /api/inspect is 401 with a wrong token', async () => {
    assert.equal((await inspect({ Authorization: 'Bearer y' })).status, 401);
    assert.equal((await inspect({ Authorization: 'Bearer xx' })).status, 401);
    assert.equal((await inspect({ Authorization: 'x-but-not-bearer' })).status, 401);
  });

  test('POST /api/inspect is 200 with Bearer x', async () => {
    const res = await inspect({ Authorization: 'Bearer x' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).verdict, 'clean');
  });

  test('other routes do not need the token', async () => {
    assert.equal((await fetch(app.base + '/api/state')).status, 200);
  });
});

test('the same data dir keeps the same signing key across restarts', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'dyepack-key-'));
  try {
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const app = await start({ dataDir });
      ids.push((await (await fetch(app.base + '/api/key')).json()).keyId);
      await app.stop();
    }
    assert.equal(ids[0], ids[1]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

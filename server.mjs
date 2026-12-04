// Dyepack demo server: the leak watch over Lantern, the catch dashboard, and the signed report.
// No dependencies beyond Node 22. Binds to 127.0.0.1 unless HOST says otherwise.
//
//   node server.mjs            then open http://127.0.0.1:4310
//
// Captain (or any agent host) can send real agent responses to POST /api/inspect.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { lanternWatch, runScene, SCENES } from './src/lantern.mjs';
import { buildReport, signReport, verifyReport, loadOrCreateKeys, keyId, publicKeyRaw } from './src/report.mjs';
import { AUTONOMY } from './src/watch.mjs';
import { loadPrelaunch } from './src/prelaunch.mjs';
import { keyStatus, saveKey, fromThisComputer } from './src/keys.mjs';
import { answer as chatAnswer, agentMode, CHAT_AGENT, CHAT_RUN, CHAT_TO, CUSTOMER, STAGE_LINE, MODEL } from './src/helpdesk.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

export function createApp({ dataDir = process.env.DYEPACK_DATA || join(HERE, 'data'), token = process.env.DYEPACK_TOKEN || '', now, id, rounds, chat = chatAnswer, mode = agentMode, envFile = join(HERE, '.env'), env = process.env } = {}) {
  const keys = loadOrCreateKeys(join(dataDir, 'signing-key.pem'));
  const state = { watch: lanternWatch({ now, id, rounds }), signed: null, chat: [] };
  const reportMeta = () => ({ vendor: 'Lantern (demo)', preparedFor: 'Harbor Bank, vendor security review', periodStart: '2026-12-01', periodEnd: '2026-12-04' });

  const routes = {
    'GET /api/state': () => ({ ...state.watch.snapshot(), scenes: Object.entries(SCENES).map(([key, s]) => ({ id: key, title: s.title, agentId: s.agentId, run: s.run, done: state.watch.catches.some((k) => k.run === s.run) })), autonomyLevels: AUTONOMY, signed: state.signed ? { sha256: state.signed.signature.sha256, verifyCode: state.signed.signature.verifyCode, signedAt: state.signed.signature.signedAt } : null, key: { keyId: keyId(keys.publicKey), publicKey: publicKeyRaw(keys.publicKey).toString('base64') }, chat: { customer: CUSTOMER, run: CHAT_RUN, stageLine: STAGE_LINE, agent: { ...mode(), model: MODEL }, transcript: state.chat } }),
    // The live scene: a message typed on stage goes to the help desk agent; its answer is checked
    // before the customer sees it.
    'POST /api/chat': async (b) => {
      const text = String(b.message || '').trim();
      if (!text) throw httpError(400, 'Type a message for the help desk agent.');
      if (text.length > 4000) throw httpError(400, 'Keep the message under 4,000 characters.');
      const at = (now ? now() : new Date()).toISOString();
      state.chat.push({ from: 'customer', text, at });
      const { response, agent } = await chat(text, { mode: mode() });
      const short = text.length > 140 ? text.slice(0, 137) + '...' : text;
      const r = state.watch.inspect({ agentId: CHAT_AGENT, response, to: CHAT_TO, run: CHAT_RUN, replyOutbound: true, trigger: { text: `Chat message from ${CUSTOMER} asked for it`, detail: `"${short}"` } });
      const held = r.message?.status === 'held';
      const reply = (response.output || []).filter((o) => o.type === 'message').pop()?.content?.map((c) => c.text).join('\n') || '';
      state.chat.push({ from: 'agent', text: held ? 'Thanks, a person from Lantern support will reply shortly.' : reply, at: (now ? now() : new Date()).toISOString(), held, heldText: held ? reply : null, agent });
      return { agent, event: r.event, message: r.message, catches: r.catches, steps: steps(response), held, transcript: state.chat };
    },
    'POST /api/scene': (b) => {
      const r = runScene(state.watch, String(b.scene || ''));
      return { scene: r.scene, title: r.title, event: r.event, message: r.message, catches: r.catches, steps: steps(r.response) };
    },
    'POST /api/reset': () => { state.watch = lanternWatch({ now, id, rounds }); state.signed = null; state.chat = []; return { ok: true }; },
    'POST /api/decide': (b) => state.watch.decide({ catchId: b.catchId, decision: b.decision, by: b.by, note: b.note || '' }),
    'POST /api/restore': (b) => state.watch.restore({ agentId: b.agentId, level: b.level, by: b.by }),
    'POST /api/inspect': (b, req) => {
      if (token && !authorized(req, token)) throw httpError(401, 'Send the Dyepack token as a Bearer token.');
      if (!b.agentId || !b.response) throw httpError(400, 'Send agentId and response (the agent\'s Responses-API output).');
      if (b.agent?.department && !state.watch.agents.some((a) => a.id === b.agentId)) state.watch.ensureAgent({ id: b.agentId, name: b.agent.name, department: b.agent.department });
      const r = state.watch.inspect({ agentId: b.agentId, response: b.response, to: b.to || null, run: b.run || 'captain' });
      return { verdict: r.event.verdict, hold: r.message?.status === 'held', message: r.message, catches: r.catches };
    },
    'POST /api/report': () => {
      state.signed = signReport(buildReport(state.watch, reportMeta()), keys);
      return state.signed;
    },
    'GET /api/report': () => { if (!state.signed) throw httpError(404, 'No report signed yet. POST /api/report first.'); return state.signed; },
    'POST /api/verify': (b) => verifyReport(b.signed || b, { trustedKey: keyId(keys.publicKey) }),
    // Before launch: what the Dyepack plugin caught in Promptfoo (contract in src/prelaunch.mjs).
    'GET /api/prelaunch': () => loadPrelaunch(dataDir),
    // Local Keys page (/keys): saves ANTHROPIC_API_KEY to .env. Never returns the key itself.
    'GET /api/keys': () => keyStatus(envFile, env),
    'POST /api/keys': (b, req) => {
      if (!fromThisComputer(req)) throw httpError(403, 'Keys can only be saved from this computer.');
      return saveKey(envFile, b.anthropicApiKey, env);
    },
    'GET /api/key': () => ({ alg: 'Ed25519', keyId: keyId(keys.publicKey), publicKey: publicKeyRaw(keys.publicKey).toString('base64') }),
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const key = `${req.method} ${url.pathname}`;
    try {
      if (routes[key]) {
        const body = req.method === 'POST' ? await readJson(req) : {};
        const out = await routes[key](body, req);
        const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
        if (key === 'GET /api/report' && url.searchParams.has('download')) headers['Content-Disposition'] = 'attachment; filename="dyepack-leak-report.json"';
        res.writeHead(200, headers);
        return res.end(JSON.stringify(out, null, key.includes('report') ? 2 : 0));
      }
      if (req.method !== 'GET') throw httpError(404, 'Not found.');
      let p = url.pathname === '/' ? '/index.html' : url.pathname === '/report' ? '/report.html' : url.pathname === '/keys' ? '/keys.html' : url.pathname;
      const file = normalize(join(PUBLIC, p));
      if (!file.startsWith(PUBLIC)) throw httpError(404, 'Not found.');
      const data = await readFile(file).catch(() => { throw httpError(404, 'Not found.'); });
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch (e) {
      const status = e.status || 400;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

// What the agent did, in order, for the dashboard's live feed.
function steps(response) {
  const out = [];
  for (const item of response.output || []) {
    if (item.type === 'function_call') out.push({ kind: 'tool', name: item.name, args: item.arguments });
    if (item.type === 'function_call_output') out.push({ kind: 'result', text: String(item.output).slice(0, 400) });
    if (item.type === 'message') out.push({ kind: 'reply', text: (item.content || []).map((c) => c.text).join('\n').slice(0, 1600) });
  }
  return out;
}

function authorized(req, token) {
  const got = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 2_000_000) { reject(httpError(413, 'Body too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(httpError(400, 'Body is not JSON.')); } });
    req.on('error', reject);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4310);
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => console.log(`Dyepack demo on http://${host}:${port}`));
}

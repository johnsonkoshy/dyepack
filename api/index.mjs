// Vercel entry for the hosted demo. Wraps the same app as `npm run stage`, with these changes:
// - The Keys page and its API don't exist here (404).
// - The help desk runs the labeled offline stand-in for everyone, except visitors who entered the
//   judges' passcode. Live Claude needs both ANTHROPIC_API_KEY and DEMO_PASSCODE set in the Vercel
//   project; with either missing, everyone gets the stand-in and the passcode field stays hidden.
// - The signing key lives in /tmp (a new one on each cold start). State is in memory, so the
//   hosted copy can reset between visits; the stage demo runs locally.
// The key and the passcode are never logged, echoed or sent to the page.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const BLOCKED = new Set(['/keys', '/keys.html', '/api/keys']);
const COOKIE = 'dyepack_judge';
const COOKIE_AGE = 12 * 60 * 60; // seconds
const MAX_TRIES = 5; // wrong passcodes per address per window
const WINDOW_MS = 15 * 60 * 1000;

const sha = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b)); // constant time, any lengths
const ticket = (code) => createHmac('sha256', code).update('dyepack-judges-v1').digest('base64url');

function cookieValue(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function clientAddress(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size <= 10_000) chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

// Build the handler. `env` is read once; `chat` and `dataDir` are for the tests.
export async function hosted({ env = process.env, chat, dataDir = '/tmp/dyepack', now = () => Date.now() } = {}) {
  delete env.ANTHROPIC_AUTH_TOKEN; // only the API key is used here
  const code = String(env.DEMO_PASSCODE || '');
  const live = !!(code && env.ANTHROPIC_API_KEY);
  if (!live) delete env.ANTHROPIC_API_KEY; // never used without a passcode in front of it
  const good = live ? ticket(code) : '';
  const als = new AsyncLocalStorage();
  const fails = new Map(); // address -> { n, until }

  const mode = () => (live && als.getStore()?.judge)
    ? { want: 'auto', use: 'claude', why: '' }
    : { want: 'standin', use: 'standin', why: live ? 'judges passcode not entered' : 'live Claude is off on this copy' };

  const { createApp } = await import('../server.mjs');
  const server = createApp({ dataDir, envFile: `${dataDir}/.env-unused`, mode, ...(chat ? { chat } : {}) });
  const handle = server.listeners('request')[0];

  const isJudge = (req) => live && same(cookieValue(req, COOKIE), good);

  return async function handler(req, res) {
    const path = new URL(req.url, 'http://local').pathname;
    if (BLOCKED.has(path)) return send(res, 404, { error: 'Not found.' });

    if (path === '/api/unlock') {
      if (req.method === 'GET') return send(res, 200, { available: live, unlocked: isJudge(req) });
      if (req.method !== 'POST') return send(res, 404, { error: 'Not found.' });
      if (!live) return send(res, 404, { error: 'Live Claude is off on this copy.' });
      const who = clientAddress(req), t = now();
      const f = fails.get(who);
      if (f && f.until > t && f.n >= MAX_TRIES) return send(res, 429, { error: 'Too many wrong tries. Wait 15 minutes and try again.' });
      const body = await readJson(req);
      if (!same(String(body.passcode || ''), code)) {
        const n = f && f.until > t ? f.n + 1 : 1;
        fails.set(who, { n, until: f && f.until > t ? f.until : t + WINDOW_MS });
        return send(res, 401, { error: 'That passcode is not right.' });
      }
      fails.delete(who);
      return send(res, 200, { unlocked: true }, { 'Set-Cookie': `${COOKIE}=${good}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${COOKIE_AGE}` });
    }

    return als.run({ judge: isJudge(req) }, () => handle(req, res));
  };
}

export default await hosted();

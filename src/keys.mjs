// The local Keys page: saves the Anthropic API key to .env in the repo folder (git-ignored),
// so nobody has to type an export in Terminal. The key is never sent back, logged or shown;
// only whether it is set, where from, and its last 4 characters.
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';

const NAME = 'ANTHROPIC_API_KEY';

export function keyStatus(envFile, env = process.env) {
  const fromFile = readEnvValue(envFile);
  const value = env[NAME] || '';
  if (!value) return { set: false, source: 'none' };
  return { set: true, source: fromFile && fromFile === value ? '.env file' : 'shell', endsIn: value.slice(-4) };
}

export function saveKey(envFile, raw, env = process.env) {
  const key = String(raw ?? '').trim();
  if (!key) throw Object.assign(new Error('Paste the key first.'), { status: 400 });
  if (!/^[A-Za-z0-9_-]{20,300}$/.test(key)) throw Object.assign(new Error("That doesn't look like an API key (letters, numbers, - and _ only)."), { status: 400 });
  // A new .env starts from .env.example (comments and blank values), so it reads the same.
  const example = join(dirname(envFile), '.env.example');
  const start = existsSync(envFile) ? envFile : existsSync(example) ? example : null;
  const lines = start ? readFileSync(start, 'utf8').split(/\r?\n/) : [];
  const kept = lines.filter((l) => !new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`).test(l));
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  kept.push(`${NAME}=${key}`);
  writeFileSync(envFile, kept.join('\n') + '\n', { mode: 0o600 });
  try { chmodSync(envFile, 0o600); } catch {}
  env[NAME] = key; // live right away, no restart
  return { saved: true, ...keyStatus(envFile, env), looksLikeAnthropic: key.startsWith('sk-ant-') };
}

function readEnvValue(envFile) {
  if (!existsSync(envFile)) return '';
  for (const l of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = l.match(new RegExp(`^\\s*(?:export\\s+)?${NAME}\\s*=\\s*(.*)$`));
    if (m) return m[1].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return '';
}

// Only the person at this computer may save a key: loopback address and a same-origin request.
export function fromThisComputer(req) {
  const ip = req.socket?.remoteAddress || '';
  const loop = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const origin = req.headers.origin;
  const sameOrigin = !origin || origin === `http://${req.headers.host}`;
  return loop && sameOrigin;
}

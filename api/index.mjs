// Vercel entry for the hosted demo. Wraps the same app as `npm run stage`, with three changes:
// it never uses an Anthropic key (the help desk runs the labeled offline stand-in), the Keys page
// and its API don't exist here, and the signing key lives in /tmp (a new one on each cold start).
// State is in memory, so the hosted copy can reset between visits; the stage demo runs locally.
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
process.env.DYEPACK_AGENT = 'standin';

const { createApp } = await import('../server.mjs');
const server = createApp({ dataDir: '/tmp/dyepack', envFile: '/tmp/dyepack/.env-unused' });
const handle = server.listeners('request')[0];

const BLOCKED = new Set(['/keys', '/keys.html', '/api/keys']);

export default function handler(req, res) {
  const path = new URL(req.url, 'http://local').pathname;
  if (BLOCKED.has(path)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found.' }));
  }
  return handle(req, res);
}

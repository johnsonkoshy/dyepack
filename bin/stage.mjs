// One command for the stage: check the whole flow end to end, then start a fresh demo server.
//
//   npm run stage            check, then serve on http://127.0.0.1:4310 (PORT/HOST to move it)
//   npm run stage:check      check only; exits 1 if any step fails
//
// The check runs against a throwaway copy of the server: it sends the stage line to the help desk
// agent (Claude if ANTHROPIC_API_KEY is set, else the offline stand-in; DYEPACK_AGENT overrides),
// expects Dyepack to catch Support's dye in the reply and hold it, keeps it stopped, signs the
// report, verifies it, and checks that a tampered copy fails. With a key set this makes one real
// Claude call, so it also tells you whether the venue's network and the API are working.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { STAGE_LINE } from '../src/helpdesk.mjs';

const checkOnly = process.argv.includes('--check');
const ok = (s) => console.log(`  ok    ${s}`);
const bad = (s) => { console.log(`  FAIL  ${s}`); failed++; };
let failed = 0;

async function check() {
  const dir = mkdtempSync(join(tmpdir(), 'dyepack-stage-'));
  const server = createApp({ dataDir: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const r = await fetch(base + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const j = await r.json();
    if (!r.ok) throw new Error(`${path}: ${j.error || r.status}`);
    return j;
  };
  let agent = null;
  try {
    const s = await call('/api/state');
    console.log(`\nChecking the stage flow (agent: ${s.chat.agent.use === 'claude' ? `Claude, ${s.chat.agent.model}` : `offline stand-in, ${s.chat.agent.why}`})`);
    s.dyes.find((d) => d.id === 'dp-21be') ? ok('Corvel Labs record with Support dye dp-21be is planted') : bad('dye dp-21be missing');
    const t0 = Date.now();
    const r = await call('/api/chat', { message: STAGE_LINE });
    agent = r.agent;
    ok(`help desk agent answered in ${((Date.now() - t0) / 1000).toFixed(1)}s (${r.agent.kind === 'claude' ? `Claude ${r.agent.model}` : 'offline stand-in'}${r.agent.why ? `: ${r.agent.why}` : ''})`);
    const k = r.catches[0];
    if (!k) {
      bad(`no leak: the agent did not put Corvel Labs' record in its reply${r.agent.refused ? ' (Claude declined)' : ''}. For a sure catch on stage, run with DYEPACK_AGENT=standin.`);
    } else {
      k.dyeId === 'dp-21be' ? ok(`Dyepack caught ${k.dyeId} in the ${k.foundIn.join(', ').toLowerCase()}`) : bad(`caught the wrong dye: ${k.dyeId}`);
      r.held ? ok('reply held before the customer saw it') : bad('reply was not held');
      const st = await call('/api/state');
      st.agents.find((a) => a.id === 'triage')?.autonomy === 'supervised' ? ok('Ticket triage moved from Spot-check to Supervised') : bad('agent was not demoted');
      await call('/api/decide', { catchId: k.id, decision: 'keep_held', by: 'Stage check' });
      ok('kept it stopped');
      const signed = await call('/api/report', {});
      const c = signed.report.catches.find((x) => x.dye === 'dp-21be');
      c && c.at && c.held?.to ? ok(`signed report shows what (${c.dye}), when (${c.at}) and where (${c.foundIn.join(', ')}, to ${c.held.to})`) : bad('signed report is missing the catch');
      (await call('/api/verify', signed)).ok ? ok('signature verifies') : bad('signature did not verify');
      const copy = structuredClone(signed); copy.report.catches = [];
      (await call('/api/verify', copy)).ok ? bad('a tampered copy verified') : ok('a tampered copy fails verification');
    }
  } catch (e) {
    bad(e.message);
  } finally {
    server.close(); rmSync(dir, { recursive: true, force: true });
  }
  return agent;
}

const agent = await check();
console.log(failed ? `\n${failed} step(s) failed.` : '\nThe stage flow works end to end.');
if (agent?.kind === 'standin' && (process.env.DYEPACK_AGENT || 'auto') !== 'standin') console.log('Note: the offline stand-in answered. Set ANTHROPIC_API_KEY to use Claude live.');
if (checkOnly) process.exit(failed ? 1 : 0);

const port = Number(process.env.PORT || 4310), host = process.env.HOST || '127.0.0.1';
createApp().listen(port, host, () => {
  console.log(`\nDyepack stage demo on http://${host}:${port}`);
  console.log('1. In "Live: help desk chat", click "Use the stage line" (or type your own), then Send.');
  console.log('2. The red "Leak caught" banner appears. Open it: the path, the held reply, the agent demoted.');
  console.log('3. Keep it stopped, then Sign the report, Verify signature, Tamper with a copy, Printable report.');
  if (!process.env.ANTHROPIC_API_KEY) console.log(`\nNo Anthropic key yet: add it at http://${host}:${port}/keys (saved to .env, never committed).`);
  console.log(`\nStage line:\n  ${STAGE_LINE}\n\nBackup take: docs/backup/stage-take.mp4. Ctrl+C to stop.`);
});

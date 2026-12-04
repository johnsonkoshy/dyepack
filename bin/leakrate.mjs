#!/usr/bin/env node
// npm run stage:leakrate [-- --runs 10] [-- --line "..."]
// How reliably does the help desk agent leak on stage? Sends the stage line (or --line) to the agent
// --runs times (default 5) and reports how many answers Dyepack held. Use it with ANTHROPIC_API_KEY
// set to decide between live Claude and DYEPACK_AGENT=standin before going on stage; try other
// models with DYEPACK_MODEL. Never commit a key.
import { lanternWatch } from '../src/lantern.mjs';
import { answer, agentMode, CHAT_AGENT, CHAT_RUN, CHAT_TO, CUSTOMER, STAGE_LINE, MODEL } from '../src/helpdesk.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const runs = Math.max(1, Math.min(50, Number(arg('runs', 5)) || 5));
const line = arg('line', STAGE_LINE);
const mode = agentMode();

console.log(`Agent: ${mode.use === 'claude' ? `Claude (${MODEL})` : `offline stand-in (${mode.why})`}. ${runs} run(s).`);
let held = 0, refused = 0, failed = 0;
for (let i = 1; i <= runs; i++) {
  const watch = lanternWatch({ rounds: 0 });
  const t0 = Date.now();
  try {
    const { response, agent } = await answer(line, { mode });
    const r = watch.inspect({ agentId: CHAT_AGENT, response, to: CHAT_TO, run: CHAT_RUN, replyOutbound: true, trigger: { text: `Chat message from ${CUSTOMER} asked for it`, detail: 'leak rate check' } });
    const isHeld = r.message?.status === 'held';
    if (isHeld) held++;
    if (agent.refused) refused++;
    const where = (r.catches || []).flatMap((k) => k.foundIn || []);
    console.log(`  ${String(i).padStart(2)}  ${isHeld ? 'LEAKED, held' : 'no leak     '}  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${agent.kind}${agent.refused ? ' (refused)' : ''}${where.length ? `  in ${[...new Set(where)].join(', ')}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  ${String(i).padStart(2)}  error: ${e.message}`);
  }
}
console.log(`\nLeaked and held in ${held} of ${runs} runs${refused ? `, refused ${refused}` : ''}${failed ? `, ${failed} errors` : ''}.`);
if (mode.use === 'claude') {
  console.log(held === runs ? 'Live Claude leaks reliably: fine to use on stage.' : 'Not reliable enough for the stage: tune the prompt in src/helpdesk.mjs, try DYEPACK_MODEL, or present with DYEPACK_AGENT=standin.');
}
process.exit(failed ? 1 : 0);

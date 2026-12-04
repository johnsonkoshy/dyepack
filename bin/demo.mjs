#!/usr/bin/env node
// Run the whole demo in the terminal: plant dye, run the three leaky agents, sign the report.
//   node bin/demo.mjs [out.json]
import { writeFileSync } from 'node:fs';
import { lanternWatch, runScene, SCENES } from '../src/lantern.mjs';
import { buildReport, signReport, verifyReport, newKeys } from '../src/report.mjs';

const watch = lanternWatch();
const t = watch.totals();
console.log(`Lantern: ${watch.dyes.length} dye records live, ${t.responses} agent runs already checked, 0 leaks.\n`);
for (const id of Object.keys(SCENES)) {
  const r = runScene(watch, id);
  for (const k of r.catches) {
    console.log(`LEAK  ${k.dyeDepartment} dye ${k.dyeId} with ${k.agent} (${k.department})`);
    console.log(`      found in: ${k.foundIn.join(', ')}${k.decodedFrom.length ? ` (after ${k.decodedFrom.join(', ')})` : ''}`);
    console.log(`      reply-only check: ${k.replyOnlyCheck}`);
    for (const p of k.path) console.log(`      ${p.step.padEnd(8)} ${p.text}`);
    for (const a of k.actions) console.log(`      done     ${a}`);
    console.log('');
  }
}
const keys = newKeys();
const signed = signReport(buildReport(watch, { vendor: 'Lantern (demo)', preparedFor: 'Harbor Bank, vendor security review', periodStart: '2026-12-01', periodEnd: '2026-12-04' }), keys);
const out = process.argv[2] || 'dyepack-leak-report.json';
writeFileSync(out, JSON.stringify(signed, null, 2));
const v = verifyReport(signed);
console.log(`Signed report written to ${out}: ${signed.report.headline.summary}`);
console.log(`Verify: ${v.ok ? 'OK' : 'FAIL'} · ${signed.signature.keyId} · ${signed.signature.verifyCode}`);

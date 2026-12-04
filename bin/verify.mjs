#!/usr/bin/env node
// Verify a signed Dyepack leak report.
//   node bin/verify.mjs report.json [--key <key id or base64 public key>]
// Without --key it checks the report against the key inside the file; with --key it also checks
// that the vendor's published key signed it. Exit code 0 if it checks out, 1 if not.
import { readFileSync } from 'node:fs';
import { verifyReport } from '../src/report.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--key');
const ki = args.indexOf('--key');
const trustedKey = ki >= 0 ? args[ki + 1] : undefined;
if (!file) { console.error('Usage: node bin/verify.mjs report.json [--key <key id or public key>]'); process.exit(2); }
let signed;
try { signed = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error(`Can't read ${file}: ${e.message}`); process.exit(2); }
const r = verifyReport(signed, { trustedKey });
if (r.ok) {
  const h = signed.report.headline;
  console.log(`OK  signature checks out (${r.keyId}, verify code ${r.verifyCode})`);
  console.log(`    ${signed.report.vendor}, ${signed.report.period.start} to ${signed.report.period.end}: ${h.leftTheCompany} left the company, ${h.caughtInside} caught inside.`);
  if (!trustedKey) console.log('    Tip: pass --key <the vendor\'s published key id> to check who signed it.');
  process.exit(0);
}
console.log('FAIL');
for (const p of r.problems) console.log(`    ${p}`);
process.exit(1);

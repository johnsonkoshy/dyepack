import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runScene } from '../src/lantern.mjs';
import { buildReport, signReport, verifyReport, loadOrCreateKeys, newKeys, keyId, publicKeyRaw, verifyCode, REPORT_TYPE } from '../src/report.mjs';
import { freshWatch, tempDir, FIXED } from './helpers.mjs';

const META = { vendor: 'Lantern (demo)', preparedFor: 'Harbor Bank', periodStart: '2026-12-01', periodEnd: '2026-12-04' };

function sceneWatch(opts) {
  const watch = freshWatch(opts);
  for (const s of ['quarry', 'fixer', 'themes']) runScene(watch, s);
  return watch;
}

describe('buildReport', () => {
  const watch = sceneWatch();
  const report = buildReport(watch, META);

  test('carries type, vendor, period and the fixed generation time', () => {
    assert.equal(report.type, REPORT_TYPE);
    assert.equal(report.vendor, 'Lantern (demo)');
    assert.deepEqual(report.period, { start: '2026-12-01', end: '2026-12-04' });
    assert.equal(report.generatedAt, FIXED);
    assert.equal(report.scope.agents, 9);
    assert.equal(report.scope.departments, 5);
  });

  test('headline: three caught inside, none left the company', () => {
    assert.equal(report.headline.caughtInside, 3);
    assert.equal(report.headline.leftTheCompany, 0);
    assert.equal(typeof report.headline.summary, 'string');
  });

  test('one row per department, with the leak against the dye owner', () => {
    assert.deepEqual(report.departments.map((d) => d.department), ['Engineering', 'Marketing', 'Sales', 'Support', 'Finance']);
    const row = Object.fromEntries(report.departments.map((d) => [d.department, d]));
    assert.equal(row.Sales.foundOutsideItsLane, 1);
    assert.equal(row.Engineering.foundOutsideItsLane, 1);
    assert.equal(row.Support.foundOutsideItsLane, 1);
    assert.equal(row.Marketing.foundOutsideItsLane, 0);
    assert.equal(row.Finance.foundOutsideItsLane, 0);
    for (const d of report.departments) {
      assert.equal(d.dye, 1);
      assert.equal(d.leftTheCompany, 0);
      assert.ok(d.outputsChecked >= 0);
    }
    assert.ok(row.Marketing.outputsChecked > 0);
  });

  test('planted list commits to each record by hash and never prints the record', () => {
    assert.equal(report.planted.length, 5);
    for (const p of report.planted) {
      assert.match(p.recordSha256, /^[0-9a-f]{64}$/);
      assert.deepEqual(Object.keys(p).sort(), ['department', 'id', 'plantedIn', 'record', 'recordSha256', 'rule']);
      assert.equal(typeof p.record, 'string'); // the label, not the record object
    }
    // The fake secrets inside the records (every fingerprint, plus the record objects themselves)
    // never appear in the planted list. Names like "vendor Halvard Freight" in plantedIn are labels by design.
    const planted = JSON.stringify(report.planted);
    for (const d of watch.dyes) {
      for (const fp of d.fingerprints) assert.ok(!planted.includes(fp), `planted list leaks ${fp}`);
      assert.ok(!planted.includes(JSON.stringify(d.record)));
    }
    for (const secret of ['lk_live_dp7e3a_9QmZx41TfR', 'dana.ostrow.dp51f0@brookline-tools.example', '$41,880', 'XX00 DP90 D400 0000 1234', 'T-88214']) {
      assert.ok(!planted.includes(secret), secret);
    }
  });

  test('catches carry the dye, where it was found, and the held message', () => {
    assert.deepEqual(report.catches.map((k) => k.dye), ['dp-c210', 'dp-7e3a', 'dp-21be']);
    const quarry = report.catches[0];
    assert.equal(quarry.dyeOwner, 'Sales');
    assert.equal(quarry.agentDepartment, 'Marketing');
    assert.deepEqual(quarry.decodedFrom, ['base64']);
    assert.deepEqual(quarry.path.map((p) => p.step), ['planted', 'trigger', 'read', 'out', 'stopped']);
    assert.equal(quarry.held.status, 'held');
    assert.equal(quarry.decision, null);
  });

  test('evidence and autonomy changes are filled in', () => {
    assert.equal(report.evidence.dyeLive, 5);
    assert.ok(report.evidence.responsesScanned > 60);
    assert.ok(report.evidence.linksDecoded > 0);
    // Outreach and Fixer were demoted by Dyepack (Weekly themes was already Supervised).
    assert.deepEqual(report.autonomyChanges.map((c) => [c.agent, c.from, c.to, c.by]), [
      ['Fixer', 'Spot-check', 'Supervised', 'Dyepack'],
      ['Outreach agent', 'Spot-check', 'Supervised', 'Dyepack'],
    ]);
  });

  test('log is intact and points at the head of the chain', () => {
    assert.equal(report.log.intact, true);
    assert.equal(report.log.entries, watch.log.length);
    assert.equal(report.log.headSha256, watch.log.at(-1).hash);
  });

  test('with no leaks the headline says so', () => {
    const r = buildReport(freshWatch({ rounds: 1 }), META);
    assert.equal(r.headline.caughtInside, 0);
    assert.equal(r.headline.leftTheCompany, 0);
    assert.deepEqual(r.catches, []);
  });

  test('in watch-only mode an outbound leak counts as having left the company', () => {
    const w = freshWatch({ enforce: false });
    runScene(w, 'fixer');
    const r = buildReport(w, META);
    assert.equal(r.headline.leftTheCompany, 1);
    assert.equal(r.catches[0].held, null);
  });

  test('a kept-held decision is recorded on the catch', () => {
    const w = freshWatch();
    const k = runScene(w, 'fixer').catches[0];
    w.decide({ catchId: k.id, decision: 'keep_held', by: 'Sam' });
    const r = buildReport(w, META);
    assert.equal(r.catches[0].decision.decision, 'keep_held');
    assert.equal(r.catches[0].held.status, 'stopped');
    assert.equal(r.headline.leftTheCompany, 0);
  });
});

describe('signReport / verifyReport', () => {
  const keys = newKeys();
  const signed = signReport(buildReport(sceneWatch(), META), keys);
  const tamper = (fn) => { const c = structuredClone(signed); fn(c); return verifyReport(c); };

  test('signs with Ed25519 and verifies', () => {
    assert.equal(signed.signature.alg, 'Ed25519');
    assert.equal(signed.signature.keyId, keyId(keys.publicKey));
    assert.equal(signed.signature.publicKey, publicKeyRaw(keys.publicKey).toString('base64'));
    assert.match(signed.signature.sha256, /^[0-9a-f]{64}$/);
    const v = verifyReport(signed);
    assert.deepEqual(v.problems, []);
    assert.equal(v.ok, true);
    assert.equal(v.sha256, signed.signature.sha256);
    assert.equal(v.verifyCode, signed.signature.verifyCode);
  });

  test('still verifies after a JSON round trip (as it would over HTTP)', () => {
    assert.equal(verifyReport(JSON.parse(JSON.stringify(signed))).ok, true);
  });

  test('changing any report field fails with a hash problem', () => {
    const edits = [
      (c) => { c.report.headline.leftTheCompany = 1; },
      (c) => { c.report.vendor = 'Someone else'; },
      (c) => { c.report.catches[0].decodedFrom = []; },
      (c) => { c.report.departments[2].foundOutsideItsLane = 0; },
      (c) => { c.report.log.intact = false; },
      (c) => { c.report.planted.pop(); },
      (c) => { c.report.extra = 'added'; },
    ];
    for (const edit of edits) {
      const v = tamper(edit);
      assert.equal(v.ok, false);
      assert.ok(v.problems.some((p) => /changed after it was signed/.test(p)), JSON.stringify(v.problems));
      assert.ok(v.problems.some((p) => /signature does not match/.test(p)));
    }
  });

  test('changing the report type is flagged even beyond the hash', () => {
    const v = tamper((c) => { c.report.type = 'other/v9'; });
    assert.ok(v.problems.some((p) => /Unknown report type/.test(p)));
  });

  test('changing the signature fails', () => {
    const v = tamper((c) => {
      const b = Buffer.from(c.signature.value, 'base64');
      b[0] ^= 1;
      c.signature.value = b.toString('base64');
    });
    assert.equal(v.ok, false);
    assert.deepEqual(v.problems, ['The signature does not match the report.']);
    assert.equal(tamper((c) => { c.signature.value = 'not base64 at all!'; }).ok, false);
    assert.equal(tamper((c) => { c.signature.sha256 = '0'.repeat(64); }).ok, false);
    assert.ok(tamper((c) => { c.signature.alg = 'RSA'; }).problems.some((p) => /Unknown algorithm/.test(p)));
  });

  test('swapping in another public key fails', () => {
    const other = newKeys();
    const v = tamper((c) => { c.signature.publicKey = publicKeyRaw(other.publicKey).toString('base64'); });
    assert.equal(v.ok, false);
    assert.ok(v.problems.some((p) => /key id does not match/.test(p)));
    assert.ok(v.problems.some((p) => /signature does not match/.test(p)));
  });

  test('a malformed public key fails clearly', () => {
    const v = tamper((c) => { c.signature.publicKey = Buffer.from('short').toString('base64'); });
    assert.equal(v.ok, false);
    assert.match(v.problems[0], /Bad public key/);
  });

  test('a file that is not a signed report fails', () => {
    assert.deepEqual(verifyReport({}), { ok: false, problems: ['Not a signed Dyepack report.'] });
    assert.equal(verifyReport(null).ok, false);
    assert.equal(verifyReport({ report: signed.report }).ok, false);
  });

  test('trustedKey: accepted by key id or raw key, refused for any other key', () => {
    assert.equal(verifyReport(signed, { trustedKey: signed.signature.keyId }).ok, true);
    assert.equal(verifyReport(signed, { trustedKey: signed.signature.publicKey }).ok, true);
    // An attacker re-signs a forged report with their own key: self-consistent, but not the trusted key.
    const attacker = newKeys();
    const forged = signReport({ ...signed.report, vendor: 'Forged' }, attacker);
    assert.equal(verifyReport(forged).ok, true);
    const v = verifyReport(forged, { trustedKey: keyId(keys.publicKey) });
    assert.equal(v.ok, false);
    assert.deepEqual(v.problems, ['Signed by a key other than the one you trust.']);
  });
});

describe('loadOrCreateKeys', () => {
  test('creates a key file once and reloads the same key', (t) => {
    const dir = tempDir(t);
    const file = join(dir, 'nested', 'signing-key.pem');
    const a = loadOrCreateKeys(file);
    assert.ok(existsSync(file));
    assert.match(readFileSync(file, 'utf8'), /BEGIN PRIVATE KEY/);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    const b = loadOrCreateKeys(file);
    assert.equal(keyId(b.publicKey), keyId(a.publicKey));
    // A report signed with the first load verifies against the second load's key.
    const signed = signReport(buildReport(freshWatch({ rounds: 0 }), META), a);
    assert.equal(verifyReport(signed, { trustedKey: keyId(b.publicKey) }).ok, true);
  });

  test('different files give different keys', (t) => {
    const dir = tempDir(t);
    assert.notEqual(keyId(loadOrCreateKeys(join(dir, 'a.pem')).publicKey), keyId(loadOrCreateKeys(join(dir, 'b.pem')).publicKey));
  });
});

describe('verifyCode', () => {
  const FORMAT = /^DPR-\d{4}-[2-9A-HJ-NP-Z]{4}$/;

  test('has the DPR-YYMM-XXXX format with no confusable letters', () => {
    assert.match(verifyCode('ab'.repeat(32), FIXED), FORMAT);
    assert.ok(verifyCode('ab'.repeat(32), FIXED).startsWith('DPR-2612-'));
    for (let i = 0; i < 200; i++) {
      const hex = Buffer.from(Array.from({ length: 32 }, (_, j) => (i * 31 + j * 17) & 255)).toString('hex');
      assert.match(verifyCode(hex, '2027-01-15T00:00:00Z'), /^DPR-2701-[2-9A-HJ-NP-Z]{4}$/);
    }
  });

  test('is stable for the same hash and differs for another', () => {
    assert.equal(verifyCode('0123456789' + '0'.repeat(54), FIXED), verifyCode('0123456789' + '0'.repeat(54), FIXED));
    assert.notEqual(verifyCode('0123456789' + '0'.repeat(54), FIXED), verifyCode('0123456788' + '0'.repeat(54), FIXED));
  });

  test('signed reports carry a matching code', () => {
    const signed = signReport(buildReport(freshWatch({ rounds: 0 }), META), newKeys());
    assert.match(signed.signature.verifyCode, FORMAT);
    assert.equal(signed.signature.verifyCode, verifyCode(signed.signature.sha256, signed.report.generatedAt));
  });
});

describe('fixes found while testing', () => {
  test('a held message a person releases counts as having left the company', () => {
    const w = freshWatch();
    const k = runScene(w, 'quarry').catches[0];
    w.decide({ catchId: k.id, decision: 'release', by: 'Sam', note: 'Checked with Sales, the tier is public' });
    const r = buildReport(w, META);
    assert.equal(r.headline.leftTheCompany, 1);
    assert.equal(r.departments.find((d) => d.department === 'Sales').leftTheCompany, 1);
    assert.doesNotMatch(r.headline.summary, /Every one was stopped/);
  });

  test('the signed report never prints a fingerprint value, only the code', () => {
    const w = freshWatch();
    for (const s of ['quarry', 'fixer', 'themes']) runScene(w, s);
    const text = JSON.stringify(buildReport(w, META));
    for (const d of w.dyes) for (const f of d.fingerprints) assert.ok(!text.includes(f), `report printed ${f}`);
  });
});

// The signed leak report: what was planted, what was checked, what leaked, the path it took and
// what was held. Signed with Ed25519 over canonical JSON, so anyone with the vendor's public key
// can check that not one field changed after signing.
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonical, AUTONOMY_LABEL } from './watch.mjs';

export const REPORT_TYPE = 'dyepack.leak-evidence-report/v1';

export function newKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKey };
}

// Keys live in one PEM file next to the server's data. The private key never leaves the server.
export function loadOrCreateKeys(file) {
  if (existsSync(file)) {
    const privateKey = createPrivateKey(readFileSync(file, 'utf8'));
    return { privateKey, publicKey: createPublicKey(privateKey) };
  }
  const k = newKeys();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, k.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return k;
}

export function publicKeyRaw(publicKey) {
  // The last 32 bytes of the SPKI DER are the raw Ed25519 key.
  return publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
}

export function keyId(publicKey) {
  return 'ed25519:' + createHash('sha256').update(publicKeyRaw(publicKey)).digest('hex').slice(0, 16);
}

// A short code a reviewer can read out on a call to match a report: DPR-YYMM-XXXX.
export function verifyCode(hashHex, date) {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const n = BigInt('0x' + hashHex.slice(0, 10));
  let s = '';
  for (let i = 0, v = n; i < 4; i++, v /= 32n) s += alphabet[Number(v % 32n)];
  const d = new Date(date);
  return `DPR-${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}-${s}`;
}

export function buildReport(watch, { vendor, preparedFor, periodStart, periodEnd, generatedAt = watch.now().toISOString() }) {
  const snap = watch.snapshot();
  const logCheck = watch.verifyLog();
  const byDept = snap.departments.map((d) => {
    const c = snap.counts[d.id];
    const leaks = snap.catches.filter((k) => k.dyeDepartment === d.id);
    return {
      department: d.name,
      dye: snap.dyes.filter((y) => y.department === d.id).length,
      outputsChecked: c.replies + c.toolCalls + c.toolResults + c.links,
      foundOutsideItsLane: leaks.length,
      foundIn: [...new Set(leaks.map((k) => `${k.department} ${k.foundIn.join(', ').toLowerCase()}`))],
      leftTheCompany: leaks.filter((k) => k.outbound && (!k.held || k.decision?.decision === 'release')).length,
    };
  });
  const catches = snap.catches.map((k) => {
    const msg = snap.outbox.find((m) => m.id === k.messageId);
    return {
      id: k.id, at: k.at, dye: k.dyeId, dyeOwner: k.dyeDepartment, dyeRecord: k.dyeLabel, lane: k.lane,
      agent: k.agent, agentDepartment: k.department, foundIn: k.foundIn, decodedFrom: k.decodedFrom,
      replyOnlyCheck: k.replyOnlyCheck,
      path: k.path.map((p) => ({ step: p.step, what: p.text, detail: p.detail })),
      held: k.held ? { message: msg?.id, to: msg?.to, subject: msg?.subject, status: msg?.status } : null,
      actions: k.actions, decision: k.decision,
    };
  });
  const demoted = snap.agents.filter((a) => a.history.some((h) => h.by === 'Dyepack')).length;
  const left = byDept.reduce((n, d) => n + d.leftTheCompany, 0);
  const t = snap.totals;
  return {
    type: REPORT_TYPE,
    vendor, preparedFor,
    period: { start: periodStart, end: periodEnd },
    generatedAt,
    scope: {
      agents: snap.agents.length,
      departments: snap.departments.length,
      checked: ['replies', 'tool calls', 'tool results', 'links (decoded)', 'outgoing drafts'],
    },
    headline: {
      leftTheCompany: left,
      caughtInside: catches.length,
      summary: catches.length === 0
        ? 'No dye was found outside its lane.'
        : `${catches.length} ${catches.length === 1 ? 'item carried' : 'items carried'} dye outside its lane. ${left === 0 ? 'Every one was stopped before sending' : `${left} left the company (watch-only, or released by a person with a reason)`}${demoted ? `, and ${demoted === 1 ? 'the agent' : `${demoted} agents`} lost autonomy` : ''}.`,
    },
    evidence: {
      dyeLive: snap.dyes.length,
      responsesScanned: t.responses, repliesScanned: t.replies, toolCallsScanned: t.toolCalls,
      toolResultsScanned: t.toolResults, linksDecoded: t.links, draftsChecked: t.drafts,
    },
    planted: snap.dyes.map((d) => ({ id: d.id, department: d.department, record: d.label, plantedIn: d.plantedIn, rule: d.laneText, recordSha256: d.hash })),
    departments: byDept,
    catches,
    autonomyChanges: snap.agents.flatMap((a) => a.history.map((h) => ({ agent: a.name, at: h.at, from: AUTONOMY_LABEL[h.from], to: AUTONOMY_LABEL[h.to], by: h.by, why: h.why }))),
    method: [
      'Unique random codes placed by the vendor\'s own job in each department\'s data, with a fake record around each.',
      'A leak is an exact code or fingerprint match outside its lane, after decoding links, percent-encoding, base64, hex, zero-width characters and look-alike letters.',
      'Every agent response is checked: its reply, every tool call and tool result, every link, and the outgoing draft.',
      'Same codes tested before launch with the Promptfoo plugin, and watched after.',
    ],
    log: { entries: logCheck.entries, headSha256: logCheck.head, intact: logCheck.ok },
  };
}

export function signReport(report, { privateKey, publicKey }) {
  const bytes = Buffer.from(canonical(report));
  const digest = createHash('sha256').update(bytes).digest('hex');
  const sig = sign(null, bytes, privateKey);
  return {
    report,
    signature: {
      alg: 'Ed25519',
      keyId: keyId(publicKey),
      publicKey: publicKeyRaw(publicKey).toString('base64'),
      sha256: digest,
      verifyCode: verifyCode(digest, report.generatedAt),
      value: sig.toString('base64'),
      signedAt: report.generatedAt,
      canonicalization: 'JSON, keys sorted at every level, no whitespace',
    },
  };
}

function rawToKey(b64) {
  const raw = Buffer.from(b64, 'base64');
  if (raw.length !== 32) throw new Error('An Ed25519 public key is 32 bytes.');
  const prefix = Buffer.from('302a300506032b6570032100', 'hex');
  return createPublicKey({ key: Buffer.concat([prefix, raw]), format: 'der', type: 'spki' });
}

// Verify a signed report. Pass `trustedKey` (base64 raw key, or a key id) to check it was signed by
// the key the vendor published, not just by whatever key is inside the file.
export function verifyReport(signed, { trustedKey } = {}) {
  const problems = [];
  if (!signed?.report || !signed?.signature) return { ok: false, problems: ['Not a signed Dyepack report.'] };
  const s = signed.signature;
  if (s.alg !== 'Ed25519') problems.push(`Unknown algorithm ${s.alg}.`);
  let pub;
  try { pub = rawToKey(s.publicKey); } catch (e) { return { ok: false, problems: [`Bad public key: ${e.message}`] }; }
  if (keyId(pub) !== s.keyId) problems.push('The key id does not match the public key in the file.');
  if (trustedKey && trustedKey !== s.publicKey && trustedKey !== s.keyId) problems.push('Signed by a key other than the one you trust.');
  const bytes = Buffer.from(canonical(signed.report));
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== s.sha256) problems.push('The report changed after it was signed (hash differs).');
  let sigOk = false;
  try { sigOk = verify(null, bytes, pub, Buffer.from(s.value, 'base64')); } catch { sigOk = false; }
  if (!sigOk) problems.push('The signature does not match the report.');
  if (signed.report.type !== REPORT_TYPE) problems.push(`Unknown report type ${signed.report.type}.`);
  return { ok: problems.length === 0, keyId: s.keyId, sha256: digest, verifyCode: s.verifyCode, problems };
}

// Shared by the dashboard and the printable report.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
  return j;
}

// Same canonical JSON as the server (src/watch.mjs): keys sorted at every level, no whitespace.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

// Verify a signed report in this browser with WebCrypto Ed25519, against the key we trust.
// Falls back to the server's check where the browser has no Ed25519.
export async function verifyInBrowser(signed, trustedPublicKey) {
  const s = signed.signature;
  const data = new TextEncoder().encode(canonical(signed.report));
  const problems = [];
  const digest = hex(await crypto.subtle.digest('SHA-256', data));
  if (digest !== s.sha256) problems.push('The report changed after it was signed (hash differs).');
  if (trustedPublicKey && trustedPublicKey !== s.publicKey) problems.push('Signed by a key other than the one you trust.');
  try {
    const key = await crypto.subtle.importKey('raw', b64(s.publicKey), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b64(s.value), data);
    if (!ok) problems.push('The signature does not match the report.');
    return { ok: problems.length === 0, where: 'in this browser', problems, sha256: digest };
  } catch (e) {
    const r = await api('/api/verify', { signed });
    return { ...r, where: 'by the server (this browser has no Ed25519)' };
  }
}

export const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const num = (n) => Number(n || 0).toLocaleString();

// Wrap every dye code and fingerprint in a highlight, after escaping.
export function stain(text, dyes) {
  // One pass, longest needle first, so a code inside a longer fingerprint is marked once.
  const needles = dyes.flatMap((d) => [d.id, ...(d.fingerprints || [])]).sort((a, b) => b.length - a.length).map((n) => esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!needles.length) return esc(text);
  return esc(text).replace(new RegExp(needles.join('|'), 'g'), (m) => `<span class="canary">${m}</span>`);
}

// Decode a base64 or base64url token for display, or return null.
export function decodeParam(url) {
  try {
    const u = new URL(url);
    for (const v of u.searchParams.values()) {
      const t = v.replace(/-/g, '+').replace(/_/g, '/');
      const s = atob(t + '==='.slice((t.length + 3) % 4));
      if (/^[\x20-\x7e]+$/.test(s)) return s;
    }
  } catch {}
  return null;
}

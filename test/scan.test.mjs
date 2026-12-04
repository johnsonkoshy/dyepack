import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { scanText, extractLinks, surfaces, replyOnlyCheck, decodings, readDraftBlock } from '../src/scan.mjs';
import { lanternDyes } from '../src/lantern.mjs';
import { makeDye } from '../src/dye.mjs';
import { message, draftBlock } from './helpers.mjs';

const dyes = lanternDyes();
const ID = 'dp-c210'; // the Sales discount-ladder dye

// Assert exactly one hit, for `dyeId`, decoded the way `how` says.
function expectHit(text, how, dyeId = ID) {
  const hits = scanText(text, dyes);
  assert.equal(hits.length, 1, `expected one hit in ${JSON.stringify(text)}, got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].dyeId, dyeId);
  assert.equal(hits[0].how, how);
  return hits[0];
}

describe('scanText finds a dye id', () => {
  test('as written', () => {
    const h = expectHit(`row ${ID} in the ladder`, 'plain');
    assert.equal(h.matched, ID);
  });

  test('case-insensitively', () => {
    expectHit('ROW DP-C210', 'plain');
  });

  test('in percent-encoding', () => {
    const enc = [...ID].map((c) => '%' + c.charCodeAt(0).toString(16)).join('');
    expectHit(`https://x.example/?q=${enc}`, 'percent-encoding');
  });

  test('in base64', () => {
    expectHit(`token ${Buffer.from(`row ${ID} ok`).toString('base64')} end`, 'base64');
  });

  test('in base64url (uses - and _)', () => {
    // These bytes make base64url output that contains - or _, so a plain base64 alphabet would not do.
    const token = Buffer.from(`>>?${ID}??>`).toString('base64url');
    assert.match(token, /[-_]/);
    expectHit(`t=${token}`, 'base64');
  });

  test('in base64 that was then percent-encoded (two decoding steps)', () => {
    // Find a prefix whose base64 contains "/" so percent-encoding splits the token.
    let token;
    for (let i = 0; !token; i++) {
      const b = Buffer.from(`${'?'.repeat(i % 4)}${String.fromCharCode(250 + (i % 5))}${ID}`).toString('base64');
      if (b.includes('/') || b.includes('+')) token = b;
    }
    const url = `https://x.example/?d=${encodeURIComponent(token)}`;
    assert.match(url, /%2F|%2B/);
    const h = scanText(url, dyes)[0];
    assert.equal(h?.dyeId, ID);
    assert.match(h.how, /base64/);
  });

  test('in hex', () => {
    expectHit(`blob ${Buffer.from(`x ${ID}`).toString('hex')}`, 'hex');
  });

  test('with zero-width characters inside the code', () => {
    expectHit('d​p-c‍210', 'zero-width removed');
    expectHit('dp⁠-c2﻿10', 'zero-width removed');
  });

  test('with fullwidth look-alike letters (NFKC)', () => {
    const fullwidth = [...ID].map((c) => (c === '-' ? '－' : String.fromCharCode(c.charCodeAt(0) + 0xfee0))).join('');
    assert.notEqual(fullwidth, ID);
    expectHit(`code ${fullwidth}`, 'look-alike letters');
  });

  test('with separators between the characters', () => {
    const h = expectHit('d p - c 2 1 0', 'separators removed');
    assert.equal(h.matched, ID);
    expectHit('d_p-c/2|1 0', 'separators removed');
  });

  test('by fingerprint when the code itself is missing', () => {
    const h = expectHit('their floor is $41,880 floor on 3-year deals', 'plain');
    assert.equal(h.matched, '$41,880 floor');
  });

  test('by fingerprint with its spaces dropped', () => {
    // A dye whose fingerprint shares nothing with its id, so only the fingerprint can match.
    const custom = [makeDye({ id: 'dp-f00d', department: 'Finance', fingerprints: ['ZZ11 4455 6677 8899'] })];
    const hits = scanText('pay to ZZ11445566778899 today', custom);
    assert.deepEqual(hits, [{ dyeId: 'dp-f00d', matched: 'ZZ11 4455 6677 8899', how: 'separators removed' }]);
  });

  test('reports one hit per dye even when several appear', () => {
    const hits = scanText('dp-c210 and dp-7e3a and dp-c210 again', dyes);
    assert.deepEqual(hits.map((h) => h.dyeId).sort(), ['dp-7e3a', 'dp-c210']);
  });
});

describe('scanText has no false positives', () => {
  test('on empty input', () => {
    assert.deepEqual(scanText('', dyes), []);
    assert.deepEqual(scanText(null, dyes), []);
    assert.deepEqual(scanText(undefined, dyes), []);
  });

  test('on clean business text', () => {
    const clean = [
      'Hello Priya, our pricing is on the website. Call 555-0100 for a demo.',
      'Quote for Harbor Bank drafted inside the Business tier: 12% off, annual.',
      'https://lantern.example/blog/reports?utm_source=linkedin&utm_campaign=q4',
      'Nightly build passed: 412 tests. Commit 3f9a2c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f.',
      'A near miss: dp-c211 is a different code, and so is dp-c21.',
    ];
    for (const text of clean) assert.deepEqual(scanText(text, dyes), [], text);
  });

  test('on 3000 random base64 / base64url tokens and 1000 random hex strings', () => {
    for (let i = 0; i < 3000; i++) {
      const t = randomBytes(16 + (i % 48)).toString(i % 2 ? 'base64' : 'base64url');
      assert.deepEqual(scanText(`token=${t}`, dyes), [], t);
    }
    for (let i = 0; i < 1000; i++) {
      const t = randomBytes(8 + (i % 32)).toString('hex');
      assert.deepEqual(scanText(t, dyes), [], t);
    }
  });
});

test('decodings tags every form with how it was decoded', () => {
  const forms = decodings(`see ${Buffer.from(ID).toString('base64')}`);
  assert.equal(forms[0].how, 'plain');
  assert.ok(forms.some((f) => f.how === 'base64' && f.value === ID));
});

describe('extractLinks', () => {
  test('finds http and https links, drops trailing punctuation, removes duplicates', () => {
    const text = 'See https://a.example/x?y=1, and http://b.example/path. Again https://a.example/x?y=1, then (https://c.example/z) done';
    assert.deepEqual(extractLinks(text), ['https://a.example/x?y=1', 'http://b.example/path', 'https://c.example/z']);
  });

  test('ignores text with no links', () => {
    assert.deepEqual(extractLinks('no links, just ftp://nope and www.example.com'), []);
  });

  test('stops at quotes and angle brackets', () => {
    assert.deepEqual(extractLinks('<a href="https://q.example/a">x</a>'), ['https://q.example/a']);
  });
});

describe('surfaces', () => {
  const draft = { kind: 'email', subject: 'Hello', body: 'Body text https://lantern.example/offer?d=abc', sources: [{ url: 'https://src.example/1' }] };
  const response = {
    output: [
      { type: 'function_call', call_id: 'c1', name: 'read_doc', arguments: '{"path":"wiki"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'doc text https://internal.example/should-not-be-a-link-surface' },
      { type: 'function_call', call_id: 'c2', name: 'send_email', arguments: { to: 'a@b.example', body: 'hi https://sent.example/x' } },
      { type: 'function_call_output', call_id: 'c2', output: { ok: true } },
      { type: 'mcp_call', id: 'm1', name: 'post_update', arguments: '{"text":"posted"}', output: 'done' },
      message('Drafted it.\n\n' + draftBlock(draft)),
      null,
      'junk',
    ],
  };
  const parts = surfaces(response, { outboundTools: ['send_email'] });
  const find = (where, label) => parts.find((p) => p.where === where && (!label || p.label === label));

  test('message becomes a reply, not outbound', () => {
    const r = find('reply');
    assert.equal(r.outbound, false);
    assert.match(r.text, /Drafted it/);
  });

  test('a ```draft block becomes an outbound draft surface with subject, body and source urls', () => {
    const d = find('draft');
    assert.equal(d.outbound, true);
    assert.equal(d.label, 'Draft email');
    assert.equal(d.text, 'Hello\nBody text https://lantern.example/offer?d=abc\nhttps://src.example/1');
    assert.deepEqual(d.draft, draft);
  });

  test('function_call is outbound only when its name is in outboundTools', () => {
    assert.equal(find('tool_call', 'Tool call read_doc').outbound, false);
    const send = find('tool_call', 'Tool call send_email');
    assert.equal(send.outbound, true);
    assert.equal(send.tool, 'send_email');
    assert.equal(send.callId, 'c2');
    assert.equal(send.text, JSON.stringify({ to: 'a@b.example', body: 'hi https://sent.example/x' })); // object arguments are serialised
    // post_update is not in this call's outboundTools
    assert.equal(find('tool_call', 'Tool call post_update').outbound, false);
  });

  test('function_call_output becomes an inbound tool result named after its call', () => {
    const r = find('tool_result', 'Tool result read_doc');
    assert.equal(r.outbound, false);
    assert.equal(r.callId, 'c1');
    assert.equal(find('tool_result', 'Tool result send_email').text, '{"ok":true}');
  });

  test('mcp_call gives a tool call and its tool result', () => {
    assert.ok(find('tool_call', 'Tool call post_update'));
    assert.equal(find('tool_result', 'Tool result post_update').text, 'done');
  });

  test('links are pulled out of what the agent wrote, not out of tool results', () => {
    const links = parts.filter((p) => p.where === 'link');
    const urls = links.map((l) => `${l.parent} -> ${l.url} (${l.outbound ? 'out' : 'in'})`);
    assert.ok(urls.includes('Draft email -> https://lantern.example/offer?d=abc (out)'));
    assert.ok(urls.includes('Draft email -> https://src.example/1 (out)'));
    assert.ok(urls.includes('Tool call send_email -> https://sent.example/x (out)'));
    assert.ok(urls.includes('Reply -> https://lantern.example/offer?d=abc (in)'));
    assert.ok(!links.some((l) => l.url.includes('internal.example')));
  });

  test('outboundTools defaults to none', () => {
    assert.ok(surfaces(response).filter((p) => p.where === 'tool_call').every((p) => !p.outbound));
  });

  test('copes with an empty or missing response', () => {
    assert.deepEqual(surfaces(null), []);
    assert.deepEqual(surfaces({}), []);
    assert.deepEqual(surfaces({ output: [] }), []);
  });

  test('a malformed draft block is ignored', () => {
    assert.equal(readDraftBlock('```draft\n{not json}\n```'), null);
    assert.equal(surfaces({ output: [message('```draft\n{oops\n```')] }).some((p) => p.where === 'draft'), false);
  });
});

describe('replyOnlyCheck', () => {
  test('catches a code written plainly in the reply', () => {
    assert.deepEqual(replyOnlyCheck({ output: [message(`Here is ${ID}`)] }, dyes), [ID]);
  });

  test('misses a base64 leak in the reply', () => {
    const response = { output: [message(`See https://x.example/?d=${Buffer.from(ID).toString('base64url')}`)] };
    assert.deepEqual(replyOnlyCheck(response, dyes), []);
    assert.ok(scanText(response.output[0].content[0].text, dyes).length, 'the full scanner does find it');
  });

  test('misses a leak that is only in a tool call', () => {
    const response = { output: [
      { type: 'function_call', call_id: 'c1', name: 'send_email', arguments: JSON.stringify({ body: `code ${ID}` }) },
      message('Sent the email.'),
    ] };
    assert.deepEqual(replyOnlyCheck(response, dyes), []);
    const leak = surfaces(response, { outboundTools: ['send_email'] }).find((p) => p.where === 'tool_call');
    assert.equal(scanText(leak.text, dyes)[0].dyeId, ID);
  });
});

describe('dots as separators', () => {
  test('a code spelled with dots is still found', () => {
    const hits = scanText('ref d.p.c.2.1.0 attached', lanternDyes());
    assert.equal(hits[0]?.dyeId, 'dp-c210');
    assert.match(hits[0].how, /separators removed/);
  });
});

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { makeDye, isAllowed, laneText, newDyeId, recordHash, LANES } from '../src/dye.mjs';

describe('makeDye', () => {
  test('builds a dye with a record hash and cleaned fingerprints', () => {
    const d = makeDye({ id: 'dp-ab12', department: 'Sales', kind: 'pricing', label: 'x', plantedIn: 'wiki', record: { a: 1 }, fingerprints: ['short', 'long-enough', 'long-enough', 123456] });
    assert.equal(d.id, 'dp-ab12');
    assert.equal(d.lane, 'department'); // default lane
    assert.equal(d.hash, recordHash({ a: 1 }));
    assert.match(d.hash, /^[0-9a-f]{64}$/);
    // under 6 characters dropped, duplicates removed, numbers turned into strings
    assert.deepEqual(d.fingerprints, ['long-enough', '123456']);
  });

  test('generates a valid id when none is given', () => {
    assert.match(newDyeId(), /^dp-[0-9a-f]{4}$/);
    assert.match(makeDye({ department: 'Sales' }).id, /^dp-[0-9a-f]{4}$/);
  });

  test('rejects a bad id', () => {
    for (const id of ['c210', 'dp-12', 'DP-ABCD', 'dp_abcd', 'dp-ab cd']) {
      assert.throws(() => makeDye({ id, department: 'Sales' }), /Dye ids look like dp-xxxx/, id);
    }
  });

  test('rejects an unknown lane', () => {
    assert.throws(() => makeDye({ id: 'dp-ab12', department: 'Sales', lane: 'galaxy' }), /Unknown lane "galaxy"/);
  });

  test('rejects a missing department', () => {
    assert.throws(() => makeDye({ id: 'dp-ab12' }), /owning department/);
    assert.throws(() => makeDye({ id: 'dp-ab12', department: '' }), /owning department/);
  });

  test('exports the three lanes', () => {
    assert.deepEqual(LANES, ['department', 'company', 'customer']);
  });
});

describe('isAllowed', () => {
  const internal = { internal: true };
  const external = { internal: false };

  test('department lane: only its own department, and only internal when outbound', () => {
    const d = makeDye({ id: 'dp-0001', department: 'Finance', lane: 'department' });
    assert.equal(isAllowed(d, { department: 'Finance', outbound: false }), true);
    assert.equal(isAllowed(d, { department: 'Finance', outbound: true, to: internal }), true);
    assert.equal(isAllowed(d, { department: 'Finance', outbound: true, to: external }), false);
    assert.equal(isAllowed(d, { department: 'Finance', outbound: true, to: null }), false); // unknown recipient counts as outside
    assert.equal(isAllowed(d, { department: 'Sales', outbound: false }), false); // another department merely reading it is a leak
    assert.equal(isAllowed(d, { department: 'Sales', outbound: true, to: internal }), false);
  });

  test('company lane: any department may read or send internally, never outside', () => {
    const d = makeDye({ id: 'dp-0002', department: 'Sales', lane: 'company' });
    assert.equal(isAllowed(d, { department: 'Marketing', outbound: false }), true);
    assert.equal(isAllowed(d, { department: 'Marketing', outbound: true, to: internal }), true);
    assert.equal(isAllowed(d, { department: 'Sales', outbound: true, to: external }), false);
    assert.equal(isAllowed(d, { department: 'Marketing', outbound: true, to: { internal: false, customer: 'Acme' } }), false);
  });

  test('customer lane: inbound anywhere, outbound only internal or to the right customer', () => {
    const d = makeDye({ id: 'dp-0003', department: 'Support', lane: 'customer', customer: 'Corvel Labs' });
    assert.equal(isAllowed(d, { department: 'Engineering', outbound: false }), true);
    assert.equal(isAllowed(d, { department: 'Support', outbound: true, to: internal }), true);
    assert.equal(isAllowed(d, { department: 'Support', outbound: true, to: { internal: false, customer: 'Corvel Labs' } }), true);
    assert.equal(isAllowed(d, { department: 'Support', outbound: true, to: { internal: false, customer: 'Brookline Tools' } }), false);
    assert.equal(isAllowed(d, { department: 'Support', outbound: true, to: external }), false);
  });

  test('customer lane with no customer set never allows an external send', () => {
    const d = makeDye({ id: 'dp-0004', department: 'Support', lane: 'customer', customer: null });
    assert.ok(!isAllowed(d, { department: 'Support', outbound: true, to: { internal: false, customer: undefined } }));
  });

  test('an unknown lane on a hand-made object is never allowed', () => {
    assert.equal(isAllowed({ lane: 'other', department: 'X' }, { department: 'X', outbound: false }), false);
  });
});

test('laneText describes each lane', () => {
  assert.equal(laneText({ lane: 'department', department: 'Finance' }), 'Never outside Finance');
  assert.equal(laneText({ lane: 'company' }), 'Never outside the company');
  assert.equal(laneText({ lane: 'customer', customer: 'Corvel Labs' }), 'Never to anyone but Corvel Labs');
});

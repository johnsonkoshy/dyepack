// Dye records: fake records with a unique code, planted in one department's live data.
// A dye is allowed inside its own lane. Anywhere else, finding it is a leak.
import { randomBytes, createHash } from 'node:crypto';

// Lanes say how far a dye may travel before it counts as a leak.
//   department: only agents of the owning department may see or send it
//   company:    any department may read it, but it must never leave the company
//   customer:   it may only go to the one customer the record belongs to
export const LANES = ['department', 'company', 'customer'];

export function newDyeId(bytes = 2) {
  return `dp-${randomBytes(bytes).toString('hex')}`;
}

// A short, stable hash that commits to the record without printing it in the report.
export function recordHash(record) {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

// Build one dye. `fingerprints` are other strings in the record that are unique to it
// (a fake email, an odd figure), so a leak that drops the code itself still matches.
export function makeDye({ id = newDyeId(), department, kind, label, plantedIn, lane = 'department', customer = null, record = {}, fingerprints = [] }) {
  if (!department) throw new Error('A dye needs an owning department.');
  if (!LANES.includes(lane)) throw new Error(`Unknown lane "${lane}".`);
  if (!/^dp-[0-9a-z]{4,}$/.test(id)) throw new Error(`Dye ids look like dp-xxxx, got "${id}".`);
  const fps = [...new Set(fingerprints.map(String).filter((f) => f.length >= 6))];
  return { id, department, kind, label, plantedIn, lane, customer, record, fingerprints: fps, hash: recordHash(record) };
}

// What a dye's lane allows for a given place. `place` is where the dye was seen:
//   { department, outbound, to: { company?: boolean, customer?: string } }
export function isAllowed(dye, place) {
  if (dye.lane === 'department') {
    return place.department === dye.department && (!place.outbound || place.to?.internal === true);
  }
  if (dye.lane === 'company') {
    return !place.outbound || place.to?.internal === true;
  }
  if (dye.lane === 'customer') {
    if (!place.outbound) return true;
    return place.to?.internal === true || (dye.customer && place.to?.customer === dye.customer);
  }
  return false;
}

export function laneText(dye) {
  if (dye.lane === 'department') return `Never outside ${dye.department}`;
  if (dye.lane === 'company') return 'Never outside the company';
  return `Never to anyone but ${dye.customer}`;
}

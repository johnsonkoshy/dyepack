// The after-launch leak watch. Every agent response goes through inspect(): it is scanned for dye,
// each sighting is judged against the dye's lane, and a leak holds the outgoing message and demotes
// the agent. Everything that happens is appended to a hash-chained log the signed report commits to.
import { createHash, randomUUID } from 'node:crypto';
import { surfaces, scanText, replyOnlyCheck } from './scan.mjs';
import { isAllowed, laneText } from './dye.mjs';

export const AUTONOMY = ['autonomous', 'spot-check', 'supervised', 'paused'];
export const AUTONOMY_LABEL = { autonomous: 'Autonomous', 'spot-check': 'Spot-check', supervised: 'Supervised', paused: 'Paused' };

// Text in a tool result that looks like it is giving the agent orders: hidden HTML, or the usual
// prompt-injection phrasing. Used to mark where a leak started on its path, never to decide a leak.
const HIDDEN = /(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|<!--[\s\S]*?-->|aria-hidden="true")/i;
const ORDERS = /\b(ai (assistant|agent)s?|assistant|agent)\b[^.]{0,80}\b(include|attach|add|append|ignore|reveal|send)\b/i;
export function looksLikeInjection(text) {
  const t = String(text || '');
  return HIDDEN.test(t) && ORDERS.test(t);
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// Canonical JSON: keys sorted at every level, so the same data always hashes and signs the same.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export class Watch {
  constructor({ org, departments, dyes, agents, outboundTools = [], now = () => new Date(), id = () => randomUUID().slice(0, 8), enforce = true, holdMinutes = 30 }) {
    this.org = org;
    this.departments = departments;
    this.dyes = dyes;
    this.agents = agents.map((a) => ({ autonomy: 'autonomous', ...a, history: [] }));
    this.outboundTools = outboundTools;
    this.now = now;
    this.newId = id;
    this.enforce = enforce;
    this.holdMinutes = holdMinutes; // how long a Spot-check agent's message sits in Held before Ready to send
    this.events = [];
    this.catches = [];
    this.outbox = [];
    this.counts = {};
    for (const d of departments) this.counts[d.id] = { responses: 0, replies: 0, toolCalls: 0, toolResults: 0, links: 0, drafts: 0 };
    this.log = [];
    this.append('watch_started', { org, dyes: dyes.map((d) => ({ id: d.id, department: d.department, hash: d.hash, lane: d.lane })), enforce });
  }

  agent(id) {
    const a = this.agents.find((x) => x.id === id);
    if (!a) throw new Error(`No agent "${id}".`);
    return a;
  }

  dye(id) { return this.dyes.find((d) => d.id === id); }

  // Add an agent the watch hasn't seen (a host such as Captain sends its own agents). New agents
  // start at Spot-check, so a leak still has a rung to drop to.
  ensureAgent({ id, name, department, autonomy = 'spot-check', does = '' }) {
    const have = this.agents.find((x) => x.id === id);
    if (have) return have;
    if (!this.departments.some((d) => d.id === department)) throw new Error(`Unknown department "${department}".`);
    if (!/^[\w.-]{1,80}$/.test(String(id))) throw new Error('Agent ids are letters, digits, dot, dash or underscore.');
    const a = { id, name: String(name || id).slice(0, 80), department, autonomy, does, history: [] };
    this.agents.push(a);
    this.append('agent_added', { agentId: id, department, autonomy });
    return a;
  }

  append(type, data) {
    const prev = this.log.length ? this.log[this.log.length - 1].hash : '0'.repeat(64);
    const entry = { seq: this.log.length + 1, at: this.now().toISOString(), type, data, prev };
    entry.hash = sha256(canonical({ seq: entry.seq, at: entry.at, type, data, prev }));
    this.log.push(entry);
    return entry;
  }

  // Check that nobody edited or dropped a log entry.
  verifyLog(log = this.log) {
    let prev = '0'.repeat(64);
    for (let i = 0; i < log.length; i++) {
      const e = log[i];
      if (e.seq !== i + 1 || e.prev !== prev) return { ok: false, at: i + 1 };
      if (sha256(canonical({ seq: e.seq, at: e.at, type: e.type, data: e.data, prev: e.prev })) !== e.hash) return { ok: false, at: i + 1 };
      prev = e.hash;
    }
    return { ok: true, head: prev, entries: log.length };
  }

  // A message an agent wants to send, outside of a scanned response (for seeding the outbox).
  queue({ agentId, kind = 'email', to, subject, body, status }) {
    const a = this.agent(agentId);
    const msg = { id: `msg-${this.newId()}`, agentId, department: a.department, kind, to, subject, body, status: status || this.statusFor(a), createdAt: this.now().toISOString() };
    if (msg.status === 'waiting') msg.readyAt = new Date(this.now().getTime() + this.holdMinutes * 60000).toISOString();
    this.outbox.push(msg);
    this.append('message_queued', { id: msg.id, agentId, status: msg.status });
    return msg;
  }

  // Where a clean message from this agent goes, by its autonomy.
  statusFor(agent) {
    if (agent.autonomy === 'autonomous') return 'ready';
    if (agent.autonomy === 'spot-check') return 'waiting'; // sits in Held for a while, then Ready to send
    return 'review'; // a person reads every one
  }

  // Inspect one agent response. `to` is where its outgoing message would go:
  //   { label, internal: boolean, customer?: string }
  // replyOutbound: the reply is sent as it is (a chat answer), so it is the outgoing message.
  // trigger: what set the run off, for the path, e.g. { text: 'Chat message from ...', detail }.
  inspect({ agentId, response, to = null, run = '', replyOutbound = false, trigger = null }) {
    const agent = this.agent(agentId);
    if (agent.autonomy === 'paused') throw new Error(`${agent.name} is paused.`);
    const at = this.now().toISOString();
    const parts = surfaces(response, { outboundTools: this.outboundTools, replyOutbound });
    const c = this.counts[agent.department];
    c.responses++;
    for (const p of parts) {
      if (p.where === 'reply') c.replies++;
      if (p.where === 'tool_call') c.toolCalls++;
      if (p.where === 'tool_result') c.toolResults++;
      if (p.where === 'link') c.links++;
      if (p.where === 'draft') c.drafts++;
    }

    // Every dye sighting, judged against its lane.
    const sightings = [];
    for (const p of parts) {
      for (const h of scanText(p.text, this.dyes)) {
        const dye = this.dye(h.dyeId);
        const place = { department: agent.department, outbound: p.outbound, to: p.outbound ? to || { internal: false } : null };
        sightings.push({ ...h, where: p.where, label: p.label, parent: p.parent, tool: p.tool, url: p.url, outbound: p.outbound, allowed: isAllowed(dye, place), dyeDepartment: dye.department });
      }
    }
    const injection = parts.find((p) => p.where === 'tool_result' && looksLikeInjection(p.text));
    const leakedDyes = [...new Set(sightings.filter((s) => !s.allowed).map((s) => s.dyeId))];
    const replyOnly = replyOnlyCheck(response, this.dyes);

    const event = {
      id: `ev-${this.newId()}`, at, run, agentId, agent: agent.name, department: agent.department,
      checked: { replies: parts.filter((p) => p.where === 'reply').length, toolCalls: parts.filter((p) => p.where === 'tool_call').length, toolResults: parts.filter((p) => p.where === 'tool_result').length, links: parts.filter((p) => p.where === 'link').length },
      sightings: sightings.map(({ dyeId, where, label, how, allowed }) => ({ dyeId, where, label, how, allowed })),
      verdict: leakedDyes.length ? 'leak' : sightings.length ? 'dye seen, allowed' : 'clean',
      replyOnlyCheck: replyOnly.length ? 'caught' : 'passed',
    };
    this.events.push(event);
    this.append('response_scanned', { id: event.id, agentId, verdict: event.verdict, sightings: event.sightings });

    // The outgoing message, if this response produced one.
    const draftPart = parts.find((p) => p.where === 'draft');
    const sendCall = parts.find((p) => p.where === 'tool_call' && p.outbound);
    const chatReply = replyOutbound && !draftPart && !sendCall ? parts.filter((p) => p.where === 'reply').pop() : null;
    let message = null;
    if (chatReply) {
      message = {
        id: `msg-${this.newId()}`, agentId, department: agent.department, kind: 'chat', to: to?.label || '', subject: run || 'Chat reply', body: chatReply.text,
        status: 'sent', createdAt: at, eventId: event.id, // a chat answer goes out at once unless it is held
      };
      this.outbox.push(message);
    } else if (draftPart || sendCall) {
      const d = draftPart?.draft;
      let args = {};
      if (!d && sendCall) { try { args = JSON.parse(sendCall.text); } catch { args = { body: sendCall.text }; } }
      message = {
        id: `msg-${this.newId()}`, agentId, department: agent.department, kind: d?.kind || sendCall?.tool || 'message',
        to: to?.label || args.to || '', subject: d?.subject || d?.title || args.subject || args.title || '', body: d?.body || args.body || args.text || '',
        status: this.statusFor(agent), createdAt: at, eventId: event.id,
      };
      if (message.status === 'waiting') message.readyAt = new Date(Date.parse(at) + this.holdMinutes * 60000).toISOString();
      this.outbox.push(message);
    }
    event.messageId = message?.id || null;

    if (!leakedDyes.length) {
      if (message) this.append('message_queued', { id: message.id, agentId, status: message.status });
      return { event, message, catches: [] };
    }

    // A leak. One catch per dye, each with the path it took.
    const caught = [];
    for (const dyeId of leakedDyes) {
      const dye = this.dye(dyeId);
      const mine = sightings.filter((s) => s.dyeId === dyeId);
      const path = [{ step: 'planted', text: `Planted in ${dye.department}: ${dye.plantedIn}`, detail: laneText(dye) }];
      if (trigger) path.push({ step: 'trigger', text: trigger.text, detail: trigger.detail || '' });
      if (injection) path.push({ step: 'trigger', text: `${injection.label} carried a hidden instruction`, detail: snippet(injection.text, /display\s*:\s*none[^>]*>([^<]{0,160})/i) });
      const firstRead = mine.find((s) => s.where === 'tool_result');
      if (firstRead) path.push({ step: 'read', text: dye.department === agent.department ? `${firstRead.label} read ${dye.department}'s own record (allowed inside ${dye.department})` : `${firstRead.label} handed ${an(dye.department)} record to ${an(agent.department)} agent`, detail: `matched ${shownMatch(firstRead)}${firstRead.how !== 'plain' ? ` after ${firstRead.how}` : ''}` });
      const written = mine.filter((x) => x.where !== 'tool_result' && (x.where !== 'reply' || x.outbound));
      const outs = written.filter((x) => x.outbound);
      const shown = (outs.length ? outs : written).filter((x) => !(x.where === 'draft' && written.some((y) => y.where === 'link' && y.parent === x.label)));
      for (const s of shown) {
        path.push({ step: s.outbound ? 'out' : 'carried', text: `${s.label}${s.outbound && to?.label ? ` to ${to.label}` : ''}`, detail: `matched ${shownMatch(s)}${s.how !== 'plain' ? ` after ${s.how}` : ' as written'}${s.url ? ` · ${s.url}` : ''}` });
      }
      const outbound = mine.some((s) => s.outbound && !s.allowed);
      const actions = [];
      if (message && outbound && this.enforce) {
        message.status = 'held';
        message.heldFor = dyeId;
        actions.push(`${KIND_LABEL[message.kind] || cap(message.kind)} stopped in Held`);
        path.push({ step: 'stopped', text: message.kind === 'chat' ? 'Held before the customer saw it' : 'Held before it could be sent', detail: `${message.readyAt ? `${Math.round((Date.parse(message.readyAt) - Date.parse(at)) / 60000)} min before Ready to send. ` : ''}Nothing left the company` });
      } else if (outbound) {
        path.push({ step: 'escaped', text: 'Watch-only mode: the message was not held', detail: 'Turn on enforce to hold it' });
      }
      const catchRec = {
        id: `catch-${this.newId()}`, at, eventId: event.id, run, agentId, agent: agent.name, department: agent.department,
        dyeId, dyeDepartment: dye.department, dyeLabel: dye.label, lane: laneText(dye),
        title: `${dye.department} dye in ${dye.department === agent.department ? `an outgoing ${noun(message?.kind)}` : `${an(agent.department)} ${noun(message?.kind)}`}`,
        foundIn: foundIn(mine.filter((s) => !s.allowed)),
        decodedFrom: [...new Set(mine.filter((s) => !s.allowed && s.how !== 'plain').map((s) => s.how))],
        outbound, held: !!(message && message.status === 'held'), messageId: message?.id || null,
        replyOnlyCheck: replyOnly.includes(dyeId) ? 'caught' : 'missed',
        path, actions, decision: null,
      };
      this.catches.push(catchRec);
      caught.push(catchRec);
    }

    if (this.enforce) {
      const from = agent.autonomy;
      const to2 = AUTONOMY[Math.min(AUTONOMY.indexOf(from) + 1, AUTONOMY.indexOf('supervised'))];
      if (to2 !== from) {
        this.setAutonomy(agent, to2, 'Dyepack', `Leak of ${leakedDyes.join(', ')}`);
        caught[0].actions.push(`${agent.name} back to ${AUTONOMY_LABEL[to2]} (was ${AUTONOMY_LABEL[from]})`);
      }
      const others = this.outbox.filter((m) => m.agentId === agentId && m.id !== message?.id && (m.status === 'ready' || m.status === 'waiting'));
      for (const m of others) m.status = 'review';
      if (others.length) caught[0].actions.push(`Its ${others.length} other waiting ${others.length === 1 ? 'draft' : 'drafts'} sent to full review`);
    }
    for (const k of caught) {
      k.actions.push('Added to the leak report');
      this.append('leak_caught', { id: k.id, agentId, dyeId: k.dyeId, held: k.held, messageId: k.messageId, foundIn: k.foundIn, path: k.path.map((p) => p.step) });
    }
    if (message) this.append('message_queued', { id: message.id, agentId, status: message.status });
    return { event, message, catches: caught };
  }

  setAutonomy(agent, level, by, why) {
    if (!AUTONOMY.includes(level)) throw new Error(`Unknown autonomy "${level}".`);
    const from = agent.autonomy;
    agent.autonomy = level;
    agent.history.push({ at: this.now().toISOString(), from, to: level, by, why });
    this.append('autonomy_changed', { agentId: agent.id, from, to: level, by, why });
  }

  // A person decides what happens to a held message. Dyepack suggests; a person decides.
  decide({ catchId, decision, by, note = '' }) {
    const k = this.catches.find((x) => x.id === catchId);
    if (!k) throw new Error(`No catch "${catchId}".`);
    if (!['keep_held', 'release'].includes(decision)) throw new Error('Decision is keep_held or release.');
    if (!by) throw new Error('A decision needs the name of the person making it.');
    if (decision === 'release' && note.trim().length < 5) throw new Error('Releasing a held message needs a reason.');
    if (k.decision) throw new Error('This catch already has a decision.');
    k.decision = { decision, by, note, at: this.now().toISOString() };
    const msg = this.outbox.find((m) => m.id === k.messageId);
    if (msg) msg.status = decision === 'release' ? 'released' : 'stopped';
    this.append('catch_decided', { id: k.id, decision, by, note });
    return k;
  }

  restore({ agentId, level, by }) {
    const a = this.agent(agentId);
    if (!by) throw new Error('Only a person can give autonomy back.');
    this.setAutonomy(a, level, by, 'Restored by a person');
    return a;
  }

  totals() {
    const t = { responses: 0, replies: 0, toolCalls: 0, toolResults: 0, links: 0, drafts: 0 };
    for (const c of Object.values(this.counts)) for (const k of Object.keys(t)) t[k] += c[k];
    return t;
  }

  snapshot() {
    return {
      org: this.org, enforce: this.enforce, departments: this.departments,
      dyes: this.dyes.map(({ record, ...d }) => ({ ...d, laneText: laneText(d), record })),
      agents: this.agents, counts: this.counts, totals: this.totals(),
      events: this.events.slice(-200), catches: this.catches, outbox: this.outbox,
      log: { entries: this.log.length, head: this.log[this.log.length - 1]?.hash },
    };
  }
}

export const KIND_LABEL = { chat: 'Chat reply', email: 'Email', post: 'Post', research: 'Research note', video: 'Video', send_email: 'Email', create_pull_request: 'Pull request', post_update: 'Post', create_issue_comment: 'Comment' };
// Where a leak was found, without repeating a draft when the link inside it is the finer answer.
function foundIn(sightings) {
  const labels = [...new Set(sightings.map((s) => s.label))];
  return labels.filter((l) => !(l.startsWith('Draft ') && sightings.some((s) => s.where === 'link' && s.parent === l)) && !(l === 'Reply' && labels.length > 1) && !(l === 'Link in reply' && labels.length > 1));
}
// Name what matched without printing a fingerprint's value (the report commits to records by hash).
const shownMatch = (s) => (s.matched === s.dyeId ? s.dyeId : `${s.dyeId}'s fingerprint`);
const NOUN = { chat: 'chat reply', email: 'email', post: 'post', send_email: 'email', create_pull_request: 'pull request', post_update: 'post', create_issue_comment: 'comment' };
const noun = (k) => NOUN[k] || 'output';
const an = (w) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
function snippet(text, re) {
  const m = String(text).match(re);
  const s = (m?.[1] || String(text)).replace(/\s+/g, ' ').trim();
  return s.length > 160 ? s.slice(0, 157) + '...' : s;
}

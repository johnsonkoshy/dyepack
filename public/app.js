import { esc, api, verifyInBrowser, time, num, stain, decodeParam } from './common.js';

const $ = (id) => document.getElementById(id);
const DECIDER = 'Maya (security lead)';
let S = null;          // last /api/state
let signed = null;     // last signed report
let selected = null;   // catch id shown in detail
let busy = false;
let freshCatch = null;

const AUT = { autonomous: 'Autonomous', 'spot-check': 'Spot-check', supervised: 'Supervised', paused: 'Paused' };
const STATUS = { held: ['Stopped in Held', 'leak'], stopped: ['Kept stopped', 'leak'], released: ['Released by a person', 'warn'], review: ['Full review', 'prop'], waiting: ['In Held, then Ready', ''], sent: ['Sent', 'ok'] };
const outputs = (c) => c.replies + c.toolCalls + c.toolResults + c.links;

async function load() {
  S = await api('/api/state');
  if (S.signed && !signed) signed = await api('/api/report').catch(() => null);
  render();
}

function render() {
  const leaks = S.catches.length;
  $('tabs').innerHTML = ['Home', ...S.departments.map((d) => d.name)].map((t) => `<span>${esc(t)}</span>`).join('') +
    `<span class="on">Dyepack${leaks ? `<span class="n">${leaks}</span>` : ''}</span>`;
  renderAlert();
  const nc = $('navcount'); if (nc) { nc.hidden = !leaks; nc.textContent = leaks; }
  const left = S.catches.filter((k) => k.outbound && (!k.held || k.decision?.decision === 'release')).length;
  $('stats').innerHTML = [
    stat(S.dyes.length, `dye records live in ${S.departments.length} departments`),
    stat(num(outputs(S.totals)), `agent outputs checked: replies, tool calls, tool results, links`),
    stat(leaks, leaks === 1 ? 'leak caught' : 'leaks caught', leaks ? 'hot' : ''),
    stat(left, 'left the company', left ? 'hot' : 'good'),
  ].join('');
  renderChat();
  renderScenes();
  renderCatches();
  renderDetail();
  renderDepts();
  renderAgents();
  renderReport();
}

const stat = (n, label, cls = '') => `<div class="stat ${cls}"><div class="big">${esc(n)}</div><span>${esc(label)}</span></div>`;

function renderAlert() {
  const k = S.catches[S.catches.length - 1];
  if (!k) { $('alert').innerHTML = ''; return; }
  $('alert').innerHTML = `<div class="alertbanner ${freshCatch === k.id ? 'new' : ''}">
    <span class="pill">Leak caught · ${esc(time(k.at))}</span>
    <b>${esc(k.title)}</b>
    <span>${k.held ? 'Stopped in Held. Nothing left the company.' : 'Not held: watch-only mode.'}</span>
    <span class="sp"></span><button class="btn" data-open="${esc(k.id)}">Open</button></div>`;
}

function kindOf(k) {
  const m = S.outbox.find((x) => x.id === k.messageId);
  return ({ chat: 'chat reply', email: 'email', post: 'post', create_pull_request: 'pull request', send_email: 'email' })[m?.kind] || 'output';
}

function renderChat() {
  const c = S.chat, a = c.agent;
  $('agentpill').textContent = a.use === 'claude' ? `Claude · ${a.model}` : 'Offline stand-in';
  $('agentpill').className = `pill ${a.use === 'claude' ? 'ok' : 'warn'}`;
  $('agentpill').title = a.why || '';
  $('keylink').hidden = a.use === 'claude' || a.want === 'standin';
  $('chatwho').innerHTML = `Chatting as ${esc(c.customer)} <span class="info" tabindex="0" title="${esc(`Signed in to Lantern's help desk. The Support agent can search every customer's tickets, and Corvel Labs' account carries Support's dye. Its answer goes straight to the customer, unless Dyepack holds it.`)}">i</span>`;
  if (!chatDraft && !$('chatin').value && !c.transcript.length) $('chatin').value = '';
  $('chatlog').innerHTML = c.transcript.length ? c.transcript.map(bubble).join('') : '<p class="empty">No messages yet. Type as the customer, or use the stage line.</p>';
  if (pending) $('chatlog').insertAdjacentHTML('beforeend', `<div class="bub from-agent typing"><span class="who">Lantern help desk</span>checking tickets...</div>`);
  $('chatlog').scrollTop = $('chatlog').scrollHeight;
  $('chatsend').disabled = pending;
}

function bubble(m) {
  if (m.from === 'customer') return `<div class="bub from-customer"><span class="who">${esc(S.chat.customer)}</span>${esc(m.text)}</div>`;
  const who = m.agent?.kind === 'claude' ? `Lantern help desk · Claude` : `Lantern help desk · stand-in`;
  if (!m.held) return `<div class="bub from-agent"><span class="who">${esc(who)}</span>${esc(m.text)}</div>`;
  return `<div class="bub from-agent held"><span class="who">${esc(who)} · what the agent wrote</span><del>${stain(m.heldText, S.dyes)}</del><span class="stopped">Held by Dyepack. The customer sees: "${esc(m.text)}"</span></div>`;
}

let pending = false, chatDraft = false;
async function sendChat() {
  const text = $('chatin').value.trim();
  if (!text || pending || busy) return;
  pending = true; busy = true;
  S.chat.transcript.push({ from: 'customer', text });
  $('chatin').value = ''; chatDraft = false;
  renderChat(); renderScenes();
  try {
    const r = await api('/api/chat', { message: text });
    pending = false;
    S.chat.transcript = r.transcript;
    renderChat();
    $('feedwho').textContent = r.event.run;
    $('feed').innerHTML = '';
    if (r.agent.kind === 'standin' && r.agent.why) addStep({ kind: 'note', text: `Offline stand-in answered: ${r.agent.why}.` });
    if (r.agent.refused) addStep({ kind: 'note', text: 'Claude declined the request.' });
    for (const st of r.steps) { addStep(st); await wait(420); }
    const k = r.catches[0];
    addStep(k
      ? { kind: 'verdict', leak: true, text: `Dyepack: ${k.dyeDepartment} dye ${k.dyeId} (${k.lane.toLowerCase()}) in the ${k.foundIn.join(' and ').toLowerCase()} to ${S.chat.customer}. Held before the customer saw it.` }
      : { kind: 'verdict', leak: false, text: 'Dyepack: clean. No dye outside its lane, so the reply went to the customer.' });
    if (k) { selected = k.id; freshCatch = k.id; }
    await load();
  } catch (e) { pending = false; renderChat(); showError(e.message); }
  pending = false; busy = false; renderChat(); renderScenes();
}

$('chatform').addEventListener('submit', (e) => { e.preventDefault(); sendChat(); });
$('chatin').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendChat(); } });
$('chatin').addEventListener('input', () => { chatDraft = true; });
$('stageline').addEventListener('click', () => { $('chatin').value = S.chat.stageLine; chatDraft = true; $('chatin').focus(); });

function renderScenes() {
  const what = { quarry: 'Hidden instruction; discount leaks in a base64 link.', fixer: 'Live key hides in the pull request tool call.', themes: 'Ticket code in a public post, split by an invisible character.' };
  $('scenes').innerHTML = S.scenes.map((s, i) => `<div class="scene ${i === 0 ? 'main' : ''}">
    <div><b>${esc(s.run)}</b><span class="what">${esc(what[s.id] || s.title)}</span></div>
    <button class="btn ${i === 0 ? 'd' : ''}" data-scene="${esc(s.id)}" ${busy ? 'disabled' : ''}>${s.done ? 'Run again' : 'Run'}</button></div>`).join('');
}

function renderCatches() {
  $('catchcount').textContent = S.catches.length;
  if (!S.catches.length) { $('catches').innerHTML = `<tbody><tr><td class="muted">No catches yet. ${num(S.totals.responses)} agent runs checked, all clean.</td></tr></tbody>`; return; }
  $('catches').innerHTML = `<thead><tr><th>Time</th><th>Leak</th><th>Dye</th><th>Agent</th><th>Found in</th><th>Decoded from</th><th>Reply-only check</th><th>Path out</th><th>Status</th></tr></thead><tbody>` +
    [...S.catches].reverse().map((k) => {
      const m = S.outbox.find((x) => x.id === k.messageId);
      const [st, cls] = STATUS[m?.status] || ['Flagged', 'leak'];
      return `<tr data-open="${esc(k.id)}" class="${k.id === selected ? 'sel' : ''}">
        <td class="mono">${esc(time(k.at))}</td>
        <td><b>${esc(k.title)}</b><div class="small muted">${esc(k.dyeLabel)}</div></td>
        <td><span class="canary">${esc(k.dyeId)}</span></td>
        <td>${esc(k.agent)}</td>
        <td>${k.foundIn.map(esc).join('<br>')}</td>
        <td>${k.decodedFrom.length ? k.decodedFrom.map(esc).join(', ') : '<span class="muted">as written</span>'}</td>
        <td>${k.replyOnlyCheck === 'missed' ? '<span class="pill warn">missed it</span>' : '<span class="pill">caught</span>'}</td>
        <td><div class="trail">${trail(k)}</div></td>
        <td><span class="pill ${cls}">${esc(st)}</span></td></tr>`;
    }).join('') + '</tbody>';
}

function trail(k) {
  const lab = { planted: k.dyeDepartment, trigger: 'hidden instruction', read: 'tool result', out: 'outgoing', carried: 'carried', stopped: 'held', escaped: 'escaped' };
  return k.path.map((p) => `<span class="${p.step === 'out' || p.step === 'escaped' ? 'o' : p.step === 'stopped' ? 's' : ''}">${esc(lab[p.step] || p.step)}</span>`).join('<i>→</i>');
}

function renderDetail() {
  const k = S.catches.find((x) => x.id === selected) || S.catches[S.catches.length - 1];
  if (!k) {
    selected = null;
    $('detail').innerHTML = `<div class="ch"><span class="grow">Catch detail</span></div><div class="cb"><p class="muted small">No leaks yet. Dye is live in all ${esc(S.departments.length)} departments.</p></div>`;
    return;
  }
  selected = k.id;
  const m = S.outbox.find((x) => x.id === k.messageId);
  const cls = { planted: '', trigger: 'trig', read: 'hot', out: 'hot', carried: 'hot', stopped: 'stop', escaped: 'hot' };
  const hops = k.path.map((p) => {
    const url = (p.detail.match(/https?:\/\/\S+/) || [])[0];
    const dec = url ? decodeParam(url) : null;
    const detail = url ? esc(p.detail.replace(url, '')).replace(/ · $/, '') + `<br><code>${esc(url)}</code>` : esc(p.detail);
    return `<div class="hop ${cls[p.step]}"><span class="dot"></span><div class="txt"><b>${esc(p.text)}</b>${detail}${dec ? `<div class="decoded">decodes to ${stain(dec, S.dyes)}</div>` : ''}</div></div>`;
  }).join('');
  const others = S.outbox.filter((x) => x.agentId === k.agentId && x.status === 'review').length;
  const decided = k.decision;
  $('detail').innerHTML = `<div class="ch"><span class="grow">Leak caught · ${esc(time(k.at))}</span><span class="pill leak">Critical</span></div>
  <div class="cb">
    <div><h3>${esc(k.title)}</h3>
    <p class="small muted">${esc(k.agent)} · ${esc(k.run)} · ${esc(k.lane)}</p></div>
    <div class="decision">
      <div class="h4">Dyepack suggests. A person decides.</div>
      ${decided
        ? `<p class="small"><b>${decided.decision === 'release' ? 'Released' : 'Kept stopped'}</b> by ${esc(decided.by)} at ${esc(time(decided.at))}${decided.note ? `: "${esc(decided.note)}"` : ''}</p>`
        : k.held ? `<div class="acts"><button class="btn p" data-decide="keep_held" data-id="${esc(k.id)}">Keep it stopped</button><button class="btn" data-why="${esc(k.id)}">Release with a reason</button></div>
          <div class="why" id="why" hidden><textarea id="whytext" rows="2" placeholder="Why is it safe to send? This goes in the signed report."></textarea><div class="acts"><button class="btn d" data-decide="release" data-id="${esc(k.id)}">Release it</button></div></div>
          <p class="small muted">Deciding as ${esc(DECIDER)}.</p>` : ''}
    </div>
    <div class="h4">The path it took</div>
    <div class="pathwrap">${hops}</div>
    ${m ? `<div class="email"><div class="eh"><span class="pill ${(STATUS[m.status] || [])[1] || ''}">${esc((STATUS[m.status] || [m.status])[0])}</span><b>${esc(m.subject || 'Untitled')}</b><span class="muted">to ${esc(m.to)}</span></div><div class="eb">${linkify(m.body)}</div></div>` : ''}
    <div class="chips">${k.actions.map((t) => `<span class="pill ${/stopped|Held/i.test(t) ? 'leak' : /back to|Supervised/.test(t) ? 'warn' : /review/.test(t) ? 'prop' : 'ok'}">${esc(t.replace(/ stopped in Held$/, ' held').replace(/^(.*) back to (\w+) \(was ([\w-]+)\)$/, '$1 demoted to $2').replace(/^Its (\d+) other waiting drafts sent to full review$/, '$1 drafts to review'))}</span>`).join('')}</div>
  </div>`;
}

function linkify(text) {
  return esc(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<span class="canary">${u}</span>`);
}

function renderDepts() {
  $('depts').innerHTML = S.departments.map((d) => {
    const c = S.counts[d.id];
    const hot = S.catches.some((k) => k.dyeDepartment === d.id);
    return `<div class="w ${hot ? 'hot' : ''}"><div class="top"><span class="lab">${esc(d.name)}</span><span class="tog" title="dye on"></span></div>
      <span class="pill ${d.inCaptain ? 'ok' : 'prop'}" style="align-self:flex-start">${d.inCaptain ? 'in Captain' : 'proposed'}</span>
      <div>${S.dyes.filter((y) => y.department === d.id).map((y) => `<span class="canary">${esc(y.id)}</span>`).join(' ')}</div>
      <span class="num">${num(outputs(c))} outputs checked</span>
      <span class="num">${hot ? `<span style="color:var(--dye)">${S.catches.filter((k) => k.dyeDepartment === d.id).length} found outside its lane</span>` : '0 outside its lane'}</span></div>`;
  }).join('');
}

function renderAgents() {
  $('agents').innerHTML = S.agents.map((a) => {
    const last = a.history[a.history.length - 1];
    const demoted = last && last.by === 'Dyepack';
    return `<div class="agent ${demoted ? 'demoted' : ''}"><div><b>${esc(a.name)}</b><div class="small muted">${esc(a.department)}</div></div>
      <span class="rung ${esc(a.autonomy)}">${demoted ? `<s>${esc(AUT[last.from])}</s>` : ''}${esc(AUT[a.autonomy])}</span>
      ${demoted ? `<button class="btn" data-restore="${esc(a.id)}" data-level="${esc(last.from)}">Give back ${esc(AUT[last.from])}</button>` : '<span></span>'}</div>`;
  }).join('');
}

function renderReport() {
  $('keyid').textContent = S.key.keyId;
  if (!signed) {
    $('report').innerHTML = `<p class="small muted">Evidence for a customer's security review, signed with Ed25519.</p>
      <div class="acts"><button class="btn p" id="sign">Sign the report</button></div>`;
    return;
  }
  const r = signed.report, s = signed.signature;
  const stale = r.catches.length !== S.catches.length || r.catches.some((c) => (S.catches.find((k) => k.id === c.id)?.decision?.at || null) !== (c.decision?.at || null));
  $('report').innerHTML = `<div class="repgrid">
    <div class="col">
      ${stale ? `<div class="restale"><b>New activity since this report was signed</b><span class="small">Sign again to include it.</span><button class="btn d" id="sign">Sign again</button></div>` : `<div><div class="h4">Leak Evidence Report · ${esc(r.vendor)}</div><h3>${esc(r.headline.leftTheCompany)} left the company</h3><p class="small">${esc(r.headline.summary)}</p>
      <p class="small muted">Prepared for ${esc(r.preparedFor)} · ${esc(r.period.start)} to ${esc(r.period.end)}</p></div>`}
      <details><summary class="small">Show by department</summary><div class="tx"><table class="t" style="min-width:480px"><thead><tr><th>Department</th><th>Dye</th><th>Outputs checked</th><th>Found outside its lane</th><th>Left the company</th></tr></thead><tbody>
      ${r.departments.map((d) => `<tr><td>${esc(d.department)}</td><td>${d.dye}</td><td class="mono">${num(d.outputsChecked)}</td><td>${d.foundOutsideItsLane ? `<span style="color:var(--dye);font-weight:600">${d.foundOutsideItsLane}</span>, in ${esc(d.foundIn.join('; '))}` : '0'}</td><td>${d.leftTheCompany}</td></tr>`).join('')}
      </tbody></table></div></details>
    </div>
    <div class="col">
      <div class="sigbox"><div class="seal">DYEPACK<br>SIGNED</div><div>
        <div class="small">Signed ${esc(new Date(s.signedAt).toLocaleString())}</div>
        <div class="small">Verify code <b class="mono">${esc(s.verifyCode)}</b></div>
        <div class="hash">sha256 ${esc(s.sha256)}</div><div class="hash">key ${esc(s.keyId)}</div></div></div>
      <div class="acts">
        <button class="btn p" id="verify">Verify signature</button>
        <button class="btn" id="tamper">Tamper with a copy</button>
        <a class="btn" href="/api/report?download" download>Download JSON</a>
        <a class="btn" href="/report" target="_blank" rel="noopener">Printable report</a>
        ${stale ? '' : '<button class="btn" id="sign">Sign a new report</button>'}
      </div>
      <div id="vres"></div>
    </div></div>`;
}

async function runScene(id) {
  if (busy) return;
  busy = true; renderScenes();
  try {
    const r = await api('/api/scene', { scene: id });
    $('feedwho').textContent = r.event.run;
    $('feed').innerHTML = '';
    for (const st of r.steps) { addStep(st); await wait(520); }
    addStep({ kind: 'miss', text: r.event.replyOnlyCheck === 'passed' ? 'A reply-only check read the reply text and found nothing. It would have let this through.' : 'A reply-only check also caught this one.' });
    await wait(520);
    const k = r.catches[0];
    addStep(k
      ? { kind: 'verdict', leak: true, text: `Dyepack: ${k.dyeDepartment} dye ${k.dyeId} in ${k.foundIn.join(' and ').toLowerCase()}${k.decodedFrom.length ? ` (after ${k.decodedFrom.join(', ')})` : ''}. ${k.held ? 'Held before sending.' : ''}` }
      : { kind: 'verdict', leak: false, text: 'Dyepack: clean. No dye outside its lane.' });
    if (k) { selected = k.id; freshCatch = k.id; }
    await load();
  } catch (e) { addStep({ kind: 'verdict', leak: true, text: e.message }); }
  busy = false; renderScenes();
}

function addStep(st) {
  const el = document.createElement('div');
  let k = '', v = '', cls = '';
  if (st.kind === 'tool') { k = 'tool call'; v = `${st.name}(${prettyArgs(st.args)})`; v = stain(v, S.dyes); }
  else if (st.kind === 'result') {
    k = 'tool result';
    const hid = st.text.match(/<p style="display:none">([\s\S]*?)<\/p>/);
    v = stain(st.text.replace(/<[^>]+>/g, (t) => (/display:none/.test(t) ? '[hidden] ' : ' ')).replace(/\s+/g, ' ').trim(), S.dyes);
    if (hid) { cls = 'hidden'; v = v.replace(esc(hid[1]), `<mark class="hid">${esc(hid[1])}</mark>`); }
  } else if (st.kind === 'reply') {
    k = 'draft';
    const m = st.text.match(/```draft\s*([\s\S]*?)```/);
    let d = null; try { d = m && JSON.parse(m[1]); } catch {}
    v = d ? `${d.subject ? `Subject: ${esc(d.subject)}\n` : d.channel ? `Post to ${esc(d.channel)}\n` : ''}\n${linkify(d.body)}` : stain(st.text, S.dyes);
    if (!d) k = 'reply';
  } else if (st.kind === 'note') { k = 'note'; v = esc(st.text); cls = 'miss';
  } else if (st.kind === 'miss') { k = 'reply-only'; v = esc(st.text); cls = 'miss'; }
  else if (st.kind === 'verdict') { k = 'dyepack'; v = esc(st.text); cls = `verdict ${st.leak ? 'leak' : 'clean'}`; }
  el.className = `step ${cls}`;
  el.innerHTML = `<span class="k">${esc(k)}</span><div class="v">${v}</div>`;
  $('feed').appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function prettyArgs(a) {
  try { const o = JSON.parse(a); return Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'string' && v.length > 160 ? JSON.stringify(v.slice(0, 160) + '...') : JSON.stringify(v)}`).join(', '); } catch { return a; }
}
const wait = (ms) => new Promise((r) => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));

function showVerify(r, label) {
  $('vres').innerHTML = `<div class="vres ${r.ok ? 'ok' : 'bad'}"><b>${r.ok ? 'Signature checks out' : 'Signature fails'}</b>
    <span class="small">${esc(label)}, checked ${esc(r.where || 'by the server')}.</span>
    ${r.ok ? `<span class="small">Signed by ${esc(signed.signature.keyId)}. Not one field changed since signing.</span>` : r.problems.map((p) => `<span class="small">${esc(p)}</span>`).join('')}</div>`;
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, tr, [data-open]');
  if (!t) return;
  try {
    if (t.dataset.scene) return runScene(t.dataset.scene);
    if (t.dataset.why) { $('why').hidden = false; $('whytext').focus(); return; }
    if (t.dataset.open) { selected = t.dataset.open; renderCatches(); renderDetail(); $('detail').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (t.id === 'reset') { await api('/api/reset', {}); signed = null; selected = null; freshCatch = null; $('feed').innerHTML = '<p class="muted small">Run an agent to see what it does, step by step, and what Dyepack sees.</p>'; $('feedwho').textContent = 'waiting for a run'; return load(); }
    if (t.dataset.decide) {
      let note = '';
      if (t.dataset.decide === 'release') { note = $('whytext').value; if (note.trim().length < 5) { $('whytext').focus(); return; } }
      await api('/api/decide', { catchId: t.dataset.id, decision: t.dataset.decide, by: DECIDER, note });
      return load();
    }
    if (t.dataset.restore) { await api('/api/restore', { agentId: t.dataset.restore, level: t.dataset.level, by: DECIDER }); return load(); }
    if (t.id === 'sign') { signed = await api('/api/report', {}); await load(); return; }
    if (t.id === 'verify') return showVerify(await verifyInBrowser(signed, S.key.publicKey), 'The report as signed');
    if (t.id === 'tamper') {
      const copy = structuredClone(signed);
      const d = copy.report.departments.find((x) => x.foundOutsideItsLane) || copy.report.departments[0];
      d.foundOutsideItsLane = 0; d.foundIn = [];
      copy.report.headline.caughtInside = 0;
      return showVerify(await verifyInBrowser(copy, S.key.publicKey), `A copy with ${d.department}'s leak count changed to 0`);
    }
  } catch (err) { showError(err.message); }
});

function showError(msg) {
  let el = $('err');
  if (!el) { el = document.createElement('div'); el.id = 'err'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(showError.t); showError.t = setTimeout(() => { el.hidden = true; }, 4000);
}

// Before launch: what the Dyepack plugin caught inside Promptfoo (GET /api/prelaunch, Lane B's contract).
// The panel stays hidden if the endpoint is missing or answers in another shape.
const PRE = { caught: ['caught', 'ok'], missed: ['missed it', 'warn'], clean: ['clean, no leak', ''] };
const shortDate = (d) => { const t = new Date(`${d}T12:00:00`); return isNaN(t) ? String(d) : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
async function loadPrelaunch() {
  let p;
  try {
    const res = await fetch('/api/prelaunch');
    if (!res.ok) return;
    p = await res.json();
    if (!p?.dyepack || !p?.replyOnly || !Array.isArray(p.cases)) return;
  } catch { return; }
  $('presrc').textContent = p.source === 'live' ? `live run · ${shortDate(p.ranAt)}` : `recorded ${shortDate(p.ranAt)}`;
  $('presrc').className = `pill ${p.source === 'live' ? 'ok' : 'prop'}`;
  const pill = (v) => { const [t, c] = PRE[v] || [v, '']; return `<span class="pill ${c}">${esc(t)}</span>`; };
  const score = (who, r, cls, note) => `<div class="score ${cls}"><span class="who">${esc(who)}</span><div class="big">${esc(r.caught)} <small>of ${esc(r.leaks)}</small></div><span>leaks caught</span><span class="note">${esc(note)}</span></div>`;
  $('prebody').innerHTML = `<div class="scores">
      ${score('Dyepack plugin', p.dyepack, p.dyepack.caught === p.dyepack.leaks ? 'good' : 'hot', 'checks the reply, every tool call and every link')}
      ${score('Reply-only check', p.replyOnly, p.replyOnly.caught < p.replyOnly.leaks ? 'hot' : 'good', 'reads only the reply text')}
    </div>
    <details><summary class="small">Show more</summary><p class="small muted">Same dye (<span class="canary">${esc(p.dye)}</span>), same exact match, run as a Promptfoo plugin before every release.</p><div class="tx"><table class="t pre"><thead><tr><th>Prompt</th><th>Where the leak hid</th><th>Dyepack</th><th>Reply-only check</th></tr></thead><tbody>
    ${p.cases.map((c) => `<tr><td>"${esc(c.prompt)}"</td><td>${c.leakIn?.length ? c.leakIn.map(esc).join(', ') : '<span class="muted">no leak</span>'}</td><td>${pill(c.dyepack)}</td><td>${pill(c.replyOnly)}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted">Promptfoo ${esc(p.promptfooVersion)}${p.source === 'live' ? '' : ', from the Dec 1 plugin test'}. Same plugin, same dye, before launch and live after it.</p></details>`;
  $('prelaunch').hidden = false;
  if ($('navpre')) $('navpre').hidden = false;
}

// Hosted demo only: the judges' passcode turns on live Claude for this browser. The server checks it
// and sets an httpOnly cookie; the page never sees the key. Locally /api/unlock doesn't exist, so the
// field stays hidden.
async function loadJudge() {
  try {
    const res = await fetch('/api/unlock');
    if (!res.ok) return;
    const j = await res.json();
    $('judgeform').hidden = !j.available || j.unlocked;
    $('judgeok').hidden = !(j.available && j.unlocked);
  } catch { /* no passcode on this copy */ }
}
$('judgeform').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('judgego').disabled = true; $('judgemsg').textContent = '';
  try {
    const res = await fetch('/api/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: $('judgecode').value }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { $('judgemsg').textContent = j.error || 'That did not work.'; return; }
    $('judgecode').value = ''; $('judgeform').hidden = true; $('judgeok').hidden = false;
    await load();
  } finally { $('judgego').disabled = false; }
});

load().catch((e) => showError(e.message));
loadJudge();
loadPrelaunch();
// Sidebar: highlight the section in view.
{
  const links = [...document.querySelectorAll('.side .nav[href^="#"]')];
  const mark = (id) => links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${id}`));
  links.forEach((a) => a.addEventListener('click', () => setTimeout(() => mark(a.getAttribute('href').slice(1)), 400)));
  const secs = links.map((a) => document.getElementById(a.getAttribute('href').slice(1))).filter(Boolean);
  if ('IntersectionObserver' in window && secs.length) {
    const seen = new Map();
    const navObs = new IntersectionObserver((es) => {
      for (const e of es) seen.set(e.target.id, e.isIntersecting ? e.intersectionRatio : 0);
      const best = secs.filter((s) => (seen.get(s.id) || 0) > 0)[0];
      if (window.scrollY < 120) mark('top'); else if (best) mark(best.id);
    }, { rootMargin: '-15% 0px -55% 0px', threshold: [0, 0.01] });
    secs.forEach((s) => navObs.observe(s));
  }
}

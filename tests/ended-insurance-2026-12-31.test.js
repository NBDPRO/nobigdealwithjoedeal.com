#!/usr/bin/env node
/**
 * tests/ended-insurance-2026-12-31.test.js: a sub whose insurance has ended can't be picked for a job or sent the job
 * sheet (Joe, 2026-12-31), nor given work days the insurance doesn't cover (Lincoln, the same day). No certificate on file still
 * only warns, a sub already on the job stays on it, and a finished job is left alone.
 *
 * Behaviour, not source shape: the real production-logic.js, production.js run in a vm
 * against a tiny fake page and a fake Firestore. Every name is made up. The Crew Calendar's half is in
 * layout-crew-2026-10-12.test.js, the Sub job board's in sub-job-board-ui-2026-11-19.test.js.
 *
 * Run: node tests/ended-insurance-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
let passed = 0;
const fails = [];
const ok = (name, cond, detail) => { if (cond) { passed++; console.log('  ok  ' + name); } else { fails.push(name); console.log('  FAIL ' + name + (detail ? ': ' + detail : '')); } };
const tick = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

const SUBS = [
  { id: 'good', name: 'Good Crew', insuranceExpiry: day(200) },
  { id: 'today', name: 'Today Crew', insuranceExpiry: day(0) },
  { id: 'none', name: 'Paperless Crew' },
  { id: 'gl', name: 'Lapsed Crew', phone: '5135550123', insuranceExpiry: day(-1) },
  { id: 'wc', name: 'Comp Crew', insuranceExpiry: day(200), wcExpiry: day(-1) },
  { id: 'ex', name: 'Exempt Crew', insuranceExpiry: day(200), wcExpiry: day(-1), wcExempt: true },
];

/** One page: ids -> elements, delegated listeners, a fake Firestore that records writes. */
function page(o) {
  const els = {}, L = {}, W = {}, calls = { update: [], set: [], share: [], toasts: [] };
  const el = (id, x) => (els[id] = Object.assign({ id, value: '', innerHTML: '', textContent: '', hidden: false, dataset: {}, style: {}, classList: { contains: () => false }, scrollIntoView() {}, focus() {} }, x || {}));
  (o.ids || []).forEach((id) => el(id));
  const sb = { console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, Promise, Math, Date, Number, String, Array, Object, JSON, RegExp, Map, Set, parseInt, parseFloat, isFinite, Error, Intl,
    CustomEvent: function (t) { this.type = t; }, location: { hash: '' }, navigator: {},
    document: { readyState: 'complete', getElementById: (id) => els[id] || null, querySelector: (s) => (o.query || {})[s] || null, querySelectorAll: () => [], createElement: () => el('x'), addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); } },
    _leads: o.leads || [], _userClaims: {}, _user: { uid: 'owner-1' }, db: {}, showToast: (m, t) => calls.toasts.push([typeof m === 'string' ? m : m.message, t]),
    doc: (d, ...p) => p.join('/'), collection: (d, ...p) => p.join('/'), query: (c) => c, where: () => null, orderBy: () => null, limit: () => null,
    getDocs: async (c) => { if (o.noList && o.noList()) throw new Error('no signal'); const rows = /\/subs$/.test(c) ? SUBS : []; return { docs: [], forEach: (f) => rows.forEach((r) => f({ id: r.id, data: () => { const c = Object.assign({}, r); delete c.id; return c; } })) }; },
    updateDoc: async (p, d) => { calls.update.push([p, d]); }, setDoc: async (p, d) => { calls.set.push([p, d]); }, serverTimestamp: () => 'ts',
    NBDPhoneShare: { share: async (x) => { calls.share.push(x); return { shared: true }; } } };
  sb.window = sb; sb.addEventListener = (t, f) => { (W[t] = W[t] || []).push(f); }; sb.dispatchEvent = (e) => { (W[e.type] || []).forEach((f) => f(e)); };
  vm.createContext(sb);
  ['schedule-window.js', 'schedule-planner-logic.js', 'production-logic.js', 'production.js'].concat(o.files || []).forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  // A click on a [data-pr-action] button inside #productionPanel.
  const press = async (act) => { const b = { dataset: { prAction: act }, disabled: false, closest: (s) => (s === '[data-pr-action]' ? b : s === '#productionPanel' ? els.productionPanel : null) }; (L.click || []).forEach((f) => f({ target: b, preventDefault() {} })); await tick(); };
  return { sb, els, calls, press };
}
const optionOf = (html, id) => (html.match(new RegExp('<option value="' + id + '"[^>]*>[^<]*')) || [''])[0];

(async () => {
  console.log('1. the rule');
  const { sb } = page({}), PL = sb.NBDProductionLogic, T = day(0);
  const ended = (id) => PL.insuranceEnded(SUBS.find((s) => s.id === id), T);
  ok('liability or workers\' comp that ended yesterday counts as ended', ended('gl') && ended('wc'));
  ok('one that ends today, no certificate on file, an exempt sub and no sub at all do not', !ended('good') && !ended('today') && !ended('none') && !ended('ex') && !PL.insuranceEnded(null, T));
  ok('the roster\'s own date wins over the paperwork screen\'s, and either one alone counts', !PL.insuranceEnded({ insuranceExpiry: day(9), glExpiry: day(-9) }, T) && PL.insuranceEnded({ insuranceExpiry: day(-9), glExpiry: day(9) }, T) && PL.insuranceEnded({ glExpiry: day(-9) }, T));
  ok('junk dates never read as ended', !PL.insuranceEnded({ insuranceExpiry: 'soon', wcExpiry: 7 }, T));
  ok('the words are Lincoln\'s', PL.LAPSED === 'Sub insurance has ended. This sub can\'t work until a current certificate is on file.');
  ok('the warning list says it once; no certificate still only asks for one', PL.subWarnings(SUBS[3], null, [], 'x', T).join() === '⚠ ' + PL.LAPSED && /ask Paperless Crew for one/.test(PL.subWarnings(SUBS[2], null, [], 'x', T).join()));
  const stop = (id, l, f) => PL.insuranceStop(SUBS.find((s) => s.id === id) || { insuranceExpiry: day(5), wcExpiry: day(90) }, l, f, T);
  const onIt = { subId: 'x', stage: 'crew_scheduled', scheduledDate: day(2) };
  ok('a job that runs past the insurance is refused in Lincoln\'s words, on a pick or a new day, first day or last', stop('x', { stage: 'crew_scheduled', scheduledDate: day(6) }, { subId: 'x' }) === PL.ENDS_FIRST && stop('x', onIt, { scheduledDate: day(6) }) === PL.ENDS_FIRST
    && stop('x', onIt, { scheduledDate: day(4), scheduledEndDate: day(6) }) === PL.ENDS_FIRST && PL.ENDS_FIRST === 'Sub insurance ends before this job is finished. Put a current certificate on file or pick another sub before scheduling.');
  ok('a job done by the day it ends is fine, and so is one with no certificate on file', stop('x', onIt, { scheduledDate: day(5) }) === '' && stop('none', onIt, { scheduledDate: day(50) }) === '');
  ok('ended insurance: no new day, no new week', stop('gl', onIt, { scheduledDate: day(3) }) === PL.LAPSED && stop('wc', onIt, { scheduledDate: '', scheduledWeek: '2030-01-07' }) === PL.LAPSED);
  ok('...but clearing the day, a save that moves nothing, a finished job and a lost one all go through', ['', null].every((v) => stop('gl', onIt, { scheduledDate: v }) === '') && stop('gl', onIt, { scheduledDate: day(2), scheduledEndDate: null }) === ''
    && stop('gl', Object.assign({}, onIt, { stage: 'install_complete' }), { scheduledDate: day(-2) }) === '' && stop('gl', Object.assign({}, onIt, { _stageKey: 'closed' }), { scheduledDate: day(-2) }) === '' && stop('gl', Object.assign({}, onIt, { stage: 'lost' }), { scheduledDate: day(3) }) === '');
  ok('a finished job that goes back to work is asked again', stop('gl', Object.assign({}, onIt, { stage: 'closed', _stageKey: 'closed' }), { stage: 'warranty_scheduled', scheduledDate: day(3) }) === PL.LAPSED);
  ok('the strip says it for workers\' comp too', PL.stripSteps({}, [], SUBS[4], T).find((s) => s.key === 'sub').warn === '⚠ Insurance ended');

  console.log('2. the sub picker');
  const p = page({}); await p.sb.NBDProduction.loadSubs();
  const PR = p.sb.NBDProduction, html = PR.subOptionsHtml('', '');
  ok('ended subs are greyed out and say why; the others can be picked', ['gl', 'wc'].every((i) => / disabled>.* — insurance ended$/.test(optionOf(html, i))) && ['good', 'today', 'none', 'ex'].every((i) => optionOf(html, i) && !/disabled/.test(optionOf(html, i))), html);
  ok('no certificate still shows as a plain note', / — no cert$/.test(optionOf(html, 'none')));
  ok('the sub already on the job stays picked, so a save never wipes it', / selected>/.test(optionOf(PR.subOptionsHtml('gl', ''), 'gl')) && !/disabled/.test(optionOf(PR.subOptionsHtml('gl', ''), 'gl')) && PR.subRefusal('gl', { subId: 'gl' }) === '');
  ok('picking one is refused; clearing the sub, an old crew name and a good sub are not', PR.subRefusal('gl', {}) === PL.LAPSED && PR.subRefusal('wc', { subId: 'good' }) === PL.LAPSED && ['', 'legacy:Dave', 'none', 'good', 'gone'].every((v) => PR.subRefusal(v, {}) === ''));

  console.log('3. the customer page: Save sub and Send to sub');
  const customer = async (lead) => { const c = page({ ids: ['productionPanel', 'prMsg', 'prSubSel'], leads: undefined }); c.sb._customerId = 'job1'; c.sb._leadDoc = Object.assign({ id: 'job1', address: '12 Sample St', stage: 'crew_scheduled' }, lead); await c.sb.NBDProduction.loadSubs(); await c.sb.NBDProduction._refreshCustomer(true); await tick(); return c; };
  let c = await customer({ subId: 'good', crew: 'Good Crew' });
  c.els.prSubSel.value = 'gl'; await c.press('save-sub');
  ok('Save sub writes nothing and says why', c.calls.update.length === 0 && c.els.prMsg.textContent === PL.LAPSED, JSON.stringify([c.calls.update, c.els.prMsg.textContent]));
  c.els.prSubSel.value = 'none'; await c.press('save-sub');
  ok('control: a sub with no certificate still saves', c.calls.update.length === 1 && c.calls.update[0][1].subId === 'none');
  // Lincoln's second look, the same day: this panel's own Save start wrote the new days unasked.
  const start = async (subId, from, days) => { const x = await customer({ subId, crew: 'Any Crew' }); Object.assign(x.els, { prDate: { value: from }, prTime: { value: '' }, prDays: { value: days }, prWeek: { value: '' } }); await x.press('save-start'); return x; };
  let st = await start('gl', day(5), '2');
  ok('Save start: ended insurance writes nothing and says why', st.calls.update.length === 0 && st.els.prMsg.textContent === PL.LAPSED, JSON.stringify([st.calls.update, st.els.prMsg.textContent]));
  st = await start('today', day(5), '2');
  ok('Save start: insurance that ends before the last day is refused too', st.calls.update.length === 0 && st.els.prMsg.textContent === PL.ENDS_FIRST, JSON.stringify([st.calls.update, st.els.prMsg.textContent]));
  st = await start('good', day(5), '2');
  ok('control: an insured sub gets the new days', st.calls.update.length === 1 && st.calls.update[0][1].scheduledDate === day(5), JSON.stringify(st.calls.update));
  await c.press('sheet');
  ok('control: that sub still gets the Send button', /data-pr-action="send-sheet"/.test(c.els.productionPanel.innerHTML));
  c = await customer({ subId: 'gl', crew: 'Lapsed Crew' });
  await c.press('sheet');
  ok('Send to sub shows the reason and no Send button', c.els.productionPanel.innerHTML.includes('can&#39;t work until a current certificate') && !/send-sheet/.test(c.els.productionPanel.innerHTML));
  await c.sb.NBDProduction.sendJobSheet({ id: 'job1', subId: 'gl' }, []);
  ok('and nothing can hand the sheet to the phone', c.calls.share.length === 0 && c.calls.toasts.some((t) => t[0] === PL.LAPSED));
  await c.sb.NBDProduction.sendJobSheet({ id: 'job1', subId: 'good' }, []);
  ok('control: a sub with current insurance still gets it', c.calls.share.length === 1 && c.calls.share[0].recipient === 'crew');

  console.log('4. the other places a sub is picked');
  const pl = read('schedule-planner.js'), crm = read('crm-leads.js');
  const before = (src, a, b) => src.indexOf(a) > 0 && src.indexOf(a) < src.indexOf(b, src.indexOf(a));
  ok('Plan Jobs asks before it writes, about the sub already on the job too', before(pl, 'window.NBDProduction.subRefusal(subId, leadNow, out.fields)', "await window.updateDoc(window.doc(window.db, 'leads', id), out.fields)") && pl.includes("'subId' in subPatch ? subPatch.subId : leadNow && leadNow.subId"));
  ok('the customer page form, the job schedule box and the stage sheet ask before they save', before(read('customer-edit-modal.js'), '_PR.dateRefusal(', 'window.updateDoc(') && before(read('customer-tasks-ui.js'), 'PR.dateRefusal(', 'window.updateDoc(') && before(read('stage-gate-sheet.js'), 'PR.dateRefusal(', 'await o.save(res.patch)'));
  const q = page({ leads: [{ id: 'r1', subId: 'gl', stage: 'crew_scheduled', scheduledDate: day(2) }] });
  ok('those screens get the answer for the sub on the job, once the roster is in; no sub on it is never stopped', await q.sb.NBDProduction.dateRefusal({ subId: 'gl', stage: 'crew_scheduled', scheduledDate: day(2) }, { scheduledDate: day(3) }) === PL.LAPSED && await q.sb.NBDProduction.dateRefusal({}, { scheduledDate: day(3) }) === '');
  ok('the customer form asks before it saves', crm.indexOf('window.NBDProduction.subRefusal(_subEl.dataset.prLoaded') > 0 && crm.indexOf('window.NBDProduction.subRefusal(_subEl.dataset.prLoaded') < crm.indexOf('saveLead._inFlight = true'));


  console.log('5. a rain day');
  const rl = [{ id: 'a', lastName: 'Covered', subId: 'good', stage: 'crew_scheduled', scheduledDate: day(1) }, { id: 'b', lastName: 'Ended', subId: 'gl', stage: 'crew_scheduled', scheduledDate: day(1) }];
  const rp = page({ leads: rl, ids: ['prRainSheet'] }); rp.sb.document.body = { appendChild() {} }; await rp.sb.NBDProduction.loadSubs();
  rp.els.prRainSheet.remove = () => {}; rp.sb.NBDProduction.openRainPush('a'); await tick();
  const sheet = (rp.els.x && rp.els.x.innerHTML) || rp.els.prRainSheet.innerHTML;
  ok('it moves the covered job only, and says why the other stays', /Move 1 job</.test(sheet) && (sheet.match(/Not moved\. Sub insurance has ended/g) || []).length === 1, sheet.slice(0, 900));

  console.log('6. Quick Proposal: Save the date');
  const quick = async (subId, on, extra) => {
    let down = !!(extra && extra.down);
    const lead = Object.assign({ id: 'q1', lastName: 'Sample', stage: 'crew_scheduled' }, subId ? { subId } : {});
    const x = page({ leads: [lead], noList: () => down });
    if (extra && extra.gone) x.sb.NBDProduction = undefined;
    const box = { listeners: {}, note: { textContent: '' }, setAttribute() {}, appendChild() {}, addEventListener(t, f) { box.listeners[t] = f; },
      querySelector: (q) => (q === '#qpDate' ? { value: on } : q === '#qpDateNote' ? box.note : { innerHTML: '' }) };
    x.sb.document.createElement = () => box;
    x.sb.document.body = { appendChild() {}, style: {} };
    x.sb.ScriptLoader = { loadBundle: async () => {}, load: async () => {} };
    x.sb.MutationObserver = function () { this.observe = () => {}; };
    x.sb.NBDQuickQuote = { longDate: (d) => d };
    vm.runInContext(read('quick-proposal-logic.js'), x.sb); vm.runInContext(read('quick-proposal.js'), x.sb);
    await x.sb.openQuickProposal({ leadId: 'q1' });
    const press = async () => { box.note.textContent = ''; box.listeners.click({ target: { closest: () => ({ dataset: { qp: 'schedule' }, getAttribute: () => 'schedule' }) } }); await tick(); return box.note.textContent; };
    return { said: await press(), press, writes: x.calls.update, back: () => { down = false; } };
  };
  let qp = await quick('gl', day(5));
  ok('ended insurance writes nothing and says why', qp.writes.length === 0 && qp.said === PL.LAPSED, JSON.stringify([qp.writes, qp.said]));
  qp = await quick('today', day(5));
  ok('insurance that ends before the job is refused too', qp.writes.length === 0 && qp.said === PL.ENDS_FIRST, JSON.stringify([qp.writes, qp.said]));
  for (const [who, sub] of [['an insured sub', 'good'], ['a job with no sub', '']]) {
    qp = await quick(sub, day(5));
    ok('control: ' + who + ' gets the date', qp.writes.length === 1 && qp.writes[0][1].scheduledDate === day(5) && /On the schedule/.test(qp.said), JSON.stringify([qp.writes, qp.said]));
  }
  qp = await quick('good', day(5), { gone: true });
  ok('a check that never loaded saves nothing', qp.writes.length === 0 && qp.said === 'The date was not saved. Try again.', JSON.stringify([qp.writes, qp.said]));
  qp = await quick('good', day(5), { down: true });
  ok('nor does a sub list that failed to load', qp.writes.length === 0 && qp.said === 'The date was not saved. Try again.', JSON.stringify([qp.writes, qp.said]));
  qp.back(); const again = await qp.press();
  ok('and Try again reads the list again, then saves', qp.writes.length === 1 && /On the schedule/.test(again), JSON.stringify([qp.writes, again]));
  const dn = page({ leads: [], noList: () => true }), had = { subId: 'good', stage: 'crew_scheduled', scheduledDate: day(3) };
  ok('with no sub list, a save that leaves the days alone still goes through; new days wait', await dn.sb.NBDProduction.dateRefusal(had, { scheduledDate: day(3) }) === '' && /not saved/.test(await dn.sb.NBDProduction.dateRefusal(had, { scheduledDate: day(4) })));

  console.log('7. the Crew Calendar: Undo');
  const undo = async (subId, from, key) => {
    const lead = { id: 'u1', lastName: 'Sample', subId, crew: 'Any Crew', stage: 'crew_scheduled', scheduledDate: from };
    const x = page({ leads: [lead] }), keys = [], said = [], W = x.sb;
    const root = { addEventListener() {}, contains: () => true, querySelector: () => null, querySelectorAll: () => [], hidden: false };
    W.document.createElement = () => root; W.document.body = { appendChild() {} }; W.document.addEventListener = (t, f) => { if (t === 'keydown') keys.push(f); };
    W.innerWidth = 1200; W.setInterval = () => 0; W.clearInterval = () => {}; W.removeEventListener = () => {};
    let screen; W.LayoutEngine = { implement: (n, s) => { screen = s; } };
    W.NBDLayoutKit = new Proxy({ esc: String }, { get: (t, k) => t[k] || (() => '') });
    W.showToast = (m, t) => said.push(typeof m === 'string' ? { message: m, type: t } : m);
    vm.runInContext(read('layouts/crew.js'), W);
    screen.mount(); await tick();
    const block = { closest: () => block, getAttribute: () => 'u1', classList: { contains: () => true }, tagName: 'DIV' };
    keys.forEach((f) => f({ key, target: block, preventDefault() {} })); await tick();
    const moved = x.calls.update.length, t = said.find((m) => m.undoAction);
    return { x, lead, moved, said, press: async () => { t.undoAction(); await tick(); } };
  };
  let un = await undo('today', day(1), 'ArrowLeft');
  ok('a job moved back inside the insurance saves (control)', un.moved === 1 && un.lead.scheduledDate === day(0), JSON.stringify([un.moved, un.lead, un.said]));
  await un.press();
  ok('Undo does not put back a day past the insurance, and says why', un.x.calls.update.length === 1 && un.lead.scheduledDate === day(0) && un.said.some((m) => m.message === PL.ENDS_FIRST), JSON.stringify([un.x.calls.update, un.said]));
  un = await undo('good', day(2), 'ArrowLeft'); await un.press();
  ok('control: with an insured sub, Undo puts the day back', un.x.calls.update.length === 2 && un.lead.scheduledDate === day(2), JSON.stringify([un.x.calls.update, un.said]));

  console.log(passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

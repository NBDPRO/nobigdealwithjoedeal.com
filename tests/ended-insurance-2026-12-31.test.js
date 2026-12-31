#!/usr/bin/env node
/**
 * tests/ended-insurance-2026-12-31.test.js: a sub whose insurance has ended can't be picked for a job or sent the job
 * sheet (Joe, 2026-12-31). No certificate on file still only warns, and a sub already on the job stays on it.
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
    getDocs: async (c) => { const rows = /\/subs$/.test(c) ? SUBS : []; return { docs: [], forEach: (f) => rows.forEach((r) => f({ id: r.id, data: () => { const c = Object.assign({}, r); delete c.id; return c; } })) }; },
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
  ok('Plan Jobs asks before it writes', pl.indexOf('window.NBDProduction.subRefusal(subPatch.subId, leadNow)') > 0 && pl.indexOf('window.NBDProduction.subRefusal(subPatch.subId, leadNow)') < pl.indexOf("await window.updateDoc(window.doc(window.db, 'leads', id), out.fields)"));
  ok('the customer form asks before it saves', crm.indexOf('window.NBDProduction.subRefusal(_subEl.value') > 0 && crm.indexOf('window.NBDProduction.subRefusal(_subEl.value') < crm.indexOf('saveLead._inFlight = true'));

  console.log(passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

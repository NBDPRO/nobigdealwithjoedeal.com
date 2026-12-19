#!/usr/bin/env node
/**
 * tests/lead-dispositions-2026-12-17.test.js — standard lead dispositions and the
 * "To confirm" source worklist (game plan rows 10 and 62).
 *
 *   1. dispositions (docs/pro/js/lead-disposition.js): fixed outcome / objection /
 *      next-step lists; the objection keys that overlap the required lost reason
 *      are numbers-logic.js LOST_REASONS, the next steps are next-step-logic.js
 *      ACTIONS; optional to fill (only "Other" needs a note); the save patch
 *      (disposition map, followUp only when the date changed, the lost reason
 *      filled for a lost lead with none, never a stage); the real module in a vm:
 *      render writes nothing, Save writes once, a refresh keeps unsaved picks.
 *   2. the To confirm worklist (docs/pro/js/lead-source-fixer.js): every lead with
 *      no confirmed source, newest first, 90 days or all time; one-tap suggestions
 *      only where the intake tag names one source; nothing written until a tap,
 *      one lead per tap, Undo; works while payments fail to load.
 *   3. the agent's lead_sources counts every CRM source as confirmed
 *      (functions/agent-mcp-logic.js CONFIRMED_SOURCES == SOURCE_KEYS).
 *   4. wiring: the panel and its script on customer.html, the cache bump.
 *
 * Synthetic data only (ZZ_QA ids, no customer details).
 * Run: node tests/lead-dispositions-2026-12-17.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const { ROOT, read, parseTags, suite } = require('./lib/src-kit');

const T = suite('lead dispositions + To confirm worklist (2026-12-17)');
const ok = T.ok;
const tick = () => new Promise((r) => setImmediate(r));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { if (fn()) return true; await tick(); }
  throw new Error('timed out waiting for ' + what);
}

const D = require(path.join(ROOT, 'docs/pro/js/lead-disposition.js'));
const NL = require(path.join(ROOT, 'docs/pro/js/numbers-logic.js'));
const NS = require(path.join(ROOT, 'docs/pro/js/next-step-logic.js'));
const F = require(path.join(ROOT, 'docs/pro/js/lead-source-fixer.js'));
const A = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));

const NOW = Date.parse('2026-12-17T16:00:00Z');
const DAY = 86400000;
const iso = (n) => new Date(NOW - n * DAY).toISOString();

// ── 1. dispositions: lists ──────────────────────────────────────────────
T.section('1. disposition lists');
{
  const lostOverlap = D.OBJECTIONS.filter((o) => D.LOST_KEYS.indexOf(o.key) !== -1);
  ok('the objection keys that overlap the lost reason are the LOST_REASONS keys and labels',
    JSON.stringify(lostOverlap) === JSON.stringify(NL.LOST_REASONS), JSON.stringify(lostOverlap));
  ok('objections include "No objection" and "Other"', D.OBJECTION_KEYS[0] === 'none' && D.OBJECTION_KEYS.indexOf('other') !== -1);
  const steps = D.NEXT_STEPS.filter((s) => s.key !== 'none').map((s) => [s.key, s.label]);
  const nsSteps = NS.ACTION_KEYS.map((k) => [k, NS.ACTIONS[k].label]);
  ok('next steps are next-step-logic ACTIONS (keys and labels), plus "closed out"',
    JSON.stringify(steps) === JSON.stringify(nsSteps) && D.NEXT_STEP_KEYS.indexOf('none') !== -1, JSON.stringify(steps));
  ok('outcomes are a fixed list with lost and sold', D.OUTCOME_KEYS.length === 8 && D.OUTCOME_KEYS.indexOf('lost') !== -1 && D.OUTCOME_KEYS.indexOf('sold') !== -1);
  const words = JSON.stringify([D.OUTCOMES, D.OBJECTIONS]).toLowerCase();
  ok('no "matching", "assessment" or hourly wording in the outcome / objection lists', !/matching|assessment|hourly/.test(words));
}

// ── 1b. validate / patch ────────────────────────────────────────────────
T.section('1b. optional to fill; the save patch');
{
  ok('an empty block is valid (nothing is required)', D.validate({}) === null && D.validate({ outcome: '', objection: '', nextStep: '', nextStepDate: '' }) === null);
  ok('"Other" with no note is the one block (as the lost reason)', /note/.test(D.validate({ objection: 'other', objectionNote: '  ' }) || ''));
  ok('"Other" with a note saves', D.validate({ objection: 'other', objectionNote: 'Moving out of state' }) === null);
  ok('values off the lists are refused', !!D.validate({ outcome: 'made_up' }) && !!D.validate({ objection: 'x' }) && !!D.validate({ nextStep: 'y' }));
  ok('a date that is not a real day is refused', !!D.validate({ nextStepDate: '2026-02-30' }) && D.validate({ nextStepDate: '2026-12-20' }) === null);

  const open = { id: 'ZZ_QA_D1', stage: 'contacted', followUp: '2026-12-18' };
  const p = D.patchFor({ outcome: 'working', objection: 'price', objectionNote: 'wants  a lower number', nextStep: 'call_back', nextStepDate: '2026-12-20' }, open, 'u1', 'TS');
  ok('the patch is the disposition map with who and when', p && p.disposition.outcome === 'working' && p.disposition.objection === 'price' &&
    p.disposition.objectionNote === 'wants a lower number' && p.disposition.nextStep === 'call_back' && p.disposition.by === 'u1' && p.disposition.at === 'TS', JSON.stringify(p));
  ok('the next step date is the lead follow-up date, written because it changed', p.followUp === '2026-12-20');
  ok('an open lead never gets lost-reason fields, and no stage is ever written',
    !('lostReasonKey' in p) && !('stage' in p) && !('stageRole' in p));
  const same = D.patchFor({ outcome: 'working', nextStepDate: '2026-12-18' }, open, 'u1', 'TS');
  ok('an unchanged date is not written (no extra follow-up write)', same && !('followUp' in same));
  const cleared = D.patchFor({ nextStepDate: '' }, open, 'u1', 'TS');
  ok('clearing the date clears the follow-up ("" as the follow-up deck writes)', cleared && cleared.followUp === '');
  ok('empty answers save as nulls', cleared.disposition.outcome === null && cleared.disposition.objection === null && cleared.disposition.nextStep === null && cleared.disposition.objectionNote === null);
  ok('no patch without a signed-in user or for an invalid choice', D.patchFor({}, open, null, 'TS') === null && D.patchFor({ objection: 'other' }, open, 'u1', 'TS') === null);

  const lostNoReason = { id: 'ZZ_QA_D2', stage: 'lost' };
  const lp = D.patchFor({ outcome: 'lost', objection: 'competitor', objectionNote: 'cheaper bid' }, lostNoReason, 'u1', 'TS');
  const want = NL.lostReasonFields({ key: 'competitor', note: 'cheaper bid' });
  ok('a lost lead with no reason gets the lost reason too, in lostReasonFields\' shape',
    lp.lostReasonKey === want.lostReasonKey && lp.lostReason === want.lostReason && lp.lostReasonNote === want.lostReasonNote, JSON.stringify([lp, want]));
  const lostHas = { id: 'ZZ_QA_D3', stage: 'lost', lostReasonKey: 'price', lostReason: 'Price' };
  ok('a lost lead that already has a reason keeps it (never overwritten)', !('lostReasonKey' in D.patchFor({ objection: 'competitor' }, lostHas, 'u1', 'TS')));
  ok('an objection that is not a lost reason does not fill one', !('lostReasonKey' in D.patchFor({ objection: 'renter' }, lostNoReason, 'u1', 'TS')));

  const vm1 = D.viewModel({ stage: 'lost', lostReasonKey: 'no_damage' });
  ok('a lost lead with no disposition is prefilled from its lost reason (not saved)', vm1.outcome === 'lost' && vm1.objection === 'no_damage' && vm1.prefilled === true && vm1.saved === false);
  const vm2 = D.viewModel({ stage: 'lost', lostReasonKey: 'no_damage', disposition: { outcome: 'not_a_fit', objection: 'renter' }, followUp: '2026-12-19T00:00' });
  ok('saved answers win over the prefill; the date reads from followUp', vm2.outcome === 'not_a_fit' && vm2.objection === 'renter' && vm2.prefilled === false && vm2.nextStepDate === '2026-12-19');
  ok('a garbage stored value reads as not set', D.viewModel({ disposition: { outcome: 'x', nextStep: 'y' } }).outcome === '' && D.viewModel({ disposition: { nextStep: 'y' } }).nextStep === '');
}

// ── 1c. the real disposition module in a vm ─────────────────────────────
T.section('1c. disposition block, the real module');
function bootDisp(leadDoc, opts) {
  opts = opts || {};
  const handlers = {}, winHandlers = {}, writes = [], toasts = [];
  const fields = {};
  const host = {
    innerHTML: '', classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); } },
    querySelector: (sel) => { const m = /data-disp="([^"]+)"/.exec(sel); return m ? { value: fields[m[1]] == null ? '' : fields[m[1]] } : null; },
  };
  const document = {
    getElementById: (id) => (id === 'dispositionPanel' ? host : null),
    addEventListener: (t, fn) => { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const win = {
    document, _currentLead: leadDoc, _customerId: leadDoc && leadDoc.id, _user: { uid: 'u1' },
    db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'SERVER_TS',
    updateDoc: opts.updateDoc || (async (ref, patch) => { writes.push({ ref, patch }); }),
    showToast: (m, t) => toasts.push([m, t]),
    addEventListener: (t, fn) => { (winHandlers[t] = winHandlers[t] || []).push(fn); },
  };
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/lead-disposition.js'), { window: win, document, setInterval: () => 0, clearInterval() {}, console, Date, Promise, Object, Array, String, JSON, Math }, { filename: 'lead-disposition.js' });
  const inPanel = (attrs) => { const t = { getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }; t.closest = (s) => (/dispositionPanel/.test(s) ? t : null); return t; };
  return {
    win, host, fields, writes, toasts,
    html: () => parseTags(host.innerHTML),
    change: (f, v) => { fields[f] = v; (handlers.change || []).forEach((fn) => fn({ target: inPanel({ 'data-disp': f }) })); },
    save: () => (handlers.click || []).forEach((fn) => fn({ target: inPanel({ 'data-disp-act': 'save' }) })),
    refresh: () => (winHandlers['nbd:data-refreshed'] || []).forEach((fn) => fn()),
  };
}
(async () => {
  {
    const e = bootDisp({ id: 'ZZ_QA_D10', stage: 'contacted', followUp: '' });
    e.win.NBDLeadDisposition.render(true);
    const h = e.html();
    const sel = (f) => h.$('select[data-disp="' + f + '"]');
    ok('the block renders on an open lead with the three fixed lists and a date', !!sel('outcome') && !!sel('objection') && !!sel('nextStep') && !!h.$('input[data-disp="nextStepDate"]'));
    ok('each list offers "Not set" plus exactly its fixed options',
      sel('outcome').$$('option').length === D.OUTCOMES.length + 1 && sel('objection').$$('option').length === D.OBJECTIONS.length + 1 && sel('nextStep').$$('option').length === D.NEXT_STEPS.length + 1);
    ok('rendering writes nothing', e.writes.length === 0);
    e.change('outcome', 'booked');
    e.change('nextStep', 'schedule_inspection');
    e.change('nextStepDate', '2026-12-21');
    e.refresh();
    ok('a refresh does not wipe picks the rep has not saved', e.writes.length === 0 && e.host.innerHTML.length > 0);
    e.save();
    await until(() => e.writes.length === 1, 'disposition write');
    await tick();
    const w0 = e.writes[0];
    ok('Save writes once, to this lead, with the disposition, the follow-up date and updatedAt',
      w0.ref.c === 'leads' && w0.ref.id === 'ZZ_QA_D10' && w0.patch.disposition.outcome === 'booked' && w0.patch.disposition.nextStep === 'schedule_inspection' &&
      w0.patch.followUp === '2026-12-21' && w0.patch.updatedAt === 'SERVER_TS' && w0.patch.disposition.by === 'u1', JSON.stringify(w0));
    ok('the in-page lead is kept in step', e.win._currentLead.followUp === '2026-12-21' && e.win._currentLead.disposition.outcome === 'booked');
  }
  {
    const e = bootDisp({ id: 'ZZ_QA_D11', stage: 'new' });
    e.win.NBDLeadDisposition.render(true);
    e.change('objection', 'other');
    e.save();
    await tick(); await tick();
    ok('"Other" with no note: nothing written, the rep is told why', e.writes.length === 0 && e.toasts.some((t) => /Other/.test(t[0]) && t[1] === 'error'));
  }
  {
    const e = bootDisp({ id: 'ZZ_QA_D12', stage: 'new' }, { updateDoc: async () => { throw Object.assign(new Error('no'), { code: 'permission-denied' }); } });
    e.win.NBDLeadDisposition.render(true);
    e.change('outcome', 'working');
    e.save();
    await until(() => e.toasts.length > 0, 'error toast');
    ok('a refused save says so and leaves the lead unchanged', /permission-denied/.test(e.toasts[0][0]) && !e.win._currentLead.disposition);
  }

  // ── 2. the To confirm worklist ─────────────────────────────────────────
  T.section('2. To confirm worklist (pure)');
  const ld = (id, o) => Object.assign({ id, firstName: 'Test', lastName: id, source: 'Website — Estimate', createdAt: iso(5) }, o);
  const LEADS = () => [
    ld('ZZ_QA_U1', { createdAt: iso(2), source: 'Referral' }),
    ld('ZZ_QA_U2', { createdAt: iso(10), source: 'Thumbtack' }),
    ld('ZZ_QA_U3', { createdAt: iso(120) }),                         // older than 90 days
    ld('ZZ_QA_U4', { confirmedSource: 'angi_homeadvisor' }),          // confirmed
    ld('ZZ_QA_U5', { confirmedSource: 'yelp' }),                      // legacy answer, reads as Other: confirmed
    ld('ZZ_QA_U6', { deleted: true }),
    ld('ZZ_QA_U7', { isProspect: true }),
    ld('ZZ_QA_U8', { e2eTestData: true }),
    ld('ZZ_QA_U9', { createdAt: null, updatedAt: iso(1), confirmedSource: 'made_up', source: 'Yelp' }), // unknown value = not confirmed
    ld('ZZ_QA_U10', { createdAt: null }),                            // undated
  ];
  {
    const r = F.unconfirmedList(LEADS(), NOW, 90);
    ok('last 90 days, newest first (updatedAt stands in for a missing createdAt)', r.rows.map((x) => x.id).join() === 'ZZ_QA_U9,ZZ_QA_U1,ZZ_QA_U2', r.rows.map((x) => x.id).join());
    ok('total counts every unconfirmed lead (older and undated too)', r.total === 5 && r.inWindow === 3, JSON.stringify([r.total, r.inWindow]));
    const all = F.unconfirmedList(LEADS(), NOW, null);
    ok('all time adds the older and the undated lead, undated last', all.rows.map((x) => x.id).join() === 'ZZ_QA_U9,ZZ_QA_U1,ZZ_QA_U2,ZZ_QA_U3,ZZ_QA_U10');
    ok('confirmed (a legacy yelp answer too), deleted, prospects and test data are left out',
      !all.rows.some((x) => ['ZZ_QA_U4', 'ZZ_QA_U5', 'ZZ_QA_U6', 'ZZ_QA_U7', 'ZZ_QA_U8'].indexOf(x.id) !== -1));
    ok('suggestions only where the intake tag names one source; Thumbtack offers both',
      JSON.stringify(F.intakeSuggest({ source: 'Referral' })) === '["referral"]' &&
      JSON.stringify(F.intakeSuggest({ source: 'Thumbtack — Roof Repair' })) === '["thumbtack_paid","thumbtack_direct"]' &&
      F.intakeSuggest({ source: 'Website' }).length === 0 && F.intakeSuggest({ source: 'Yelp' }).length === 0 && F.intakeSuggest({}).length === 0);
    ok('every suggestion is a valid source key', Object.keys(F.INTAKE_SUGGEST).every((k) => F.INTAKE_SUGGEST[k].every(F.isValidSource)));
  }

  T.section('2b. To confirm tab, the real module');
  function bootFixer(opts) {
    opts = opts || {};
    const handlers = {}, created = [], writes = [], reads = { invoices: 0 };
    const body = { children: [], appendChild(n) { n.parentNode = body; body.children.push(n); }, removeChild(n) { body.children = body.children.filter((c) => c !== n); } };
    const btn = { id: 'leadSourceFixerBtn', hidden: true, getAttribute() { return null; } };
    btn.closest = () => btn;
    const document = {
      readyState: 'complete', body,
      getElementById: (id) => (id === 'leadSourceFixerBtn' ? btn : null),
      createElement() { const n = { className: '', innerHTML: '', scrollTop: 0, setAttribute() {}, remove() { body.removeChild(n); } }; created.push(n); return n; },
      addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
    };
    const win = {
      document, _leads: opts.leads || [], _userClaims: {}, _user: { uid: 'u1' },
      NBDFlags: { enabled: (n) => n === 'leadSourceFixer', load: () => Promise.resolve() },
      NBDRevenue: { paymentsOf: () => [], status: () => (opts.invoiceError ? 'failed' : 'ok'), loadInvoices: async () => { reads.invoices++; return []; } },
      NBDNumbersData: { loadSpend: async () => ({ months: {} }) },
      addEventListener() {}, showToast() {},
      db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'SERVER_TS',
      updateDoc: async (ref, patch) => { writes.push({ ref, patch }); },
    };
    win.window = win;
    vm.runInNewContext(read('docs/pro/js/lead-source-fixer.js'), { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date, Promise, Set, Math, JSON, parseInt, String, Object, Array, isFinite, Number, Intl }, { filename: 'lead-source-fixer.js' });
    const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
    const target = (attrs, value) => { const t = { id: '', value, getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }; t.closest = () => t; return t; };
    return {
      win, writes, reads, html: () => parseTags(created[0] ? created[0].innerHTML : ''),
      open: () => fire('click', { target: btn, preventDefault() {} }),
      tab: (t) => fire('click', { target: target({ 'data-lsf-tab': t }), preventDefault() {} }),
      act: (a) => fire('click', { target: target({ 'data-lsf-act': a }), preventDefault() {} }),
      uc: (id, k) => fire('click', { target: target({ 'data-lsf-uc': k, 'data-lsf-uclead': id }), preventDefault() {} }),
      ucSel: (id, k) => fire('change', { target: target({ 'data-lsf-ucsel': id }, k) }),
    };
  }
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    const e = bootFixer({ leads: LEADS(), invoiceError: true });
    e.win.NBDLeadSourceFixer.sync();
    e.open();
    await tick(); await tick();
    ok('the tab is offered beside the others', e.html().$$('[data-lsf-tab]').some((b) => b.attr('data-lsf-tab') === 'unconfirmed'));
    e.tab('unconfirmed');
    let h = e.html();
    const cards = h.$$('.lsf-uc');
    ok('the worklist shows even when payments could not be read (it needs only the leads)', cards.length === 3, String(cards.length));
    ok('rows carry their own lead id; nothing is written before a tap', h.$$('[data-lsf-uclead]').length >= 1 && e.writes.length === 0);
    const refBtn = h.$$('[data-lsf-uc]').filter((b) => b.attr('data-lsf-uclead') === 'ZZ_QA_U1');
    ok('a Referral intake offers one "Confirm: Referral" tap', refBtn.length === 1 && refBtn[0].attr('data-lsf-uc') === 'referral');
    ok('every row has a pick-the-real-source list of the fixed sources', h.$$('select[data-lsf-ucsel]').length === 3 && h.$('select[data-lsf-ucsel]').$$('option').length === F.SOURCES.length + 1);
    e.uc('ZZ_QA_U1', 'referral');
    await until(() => e.writes.length === 1, 'confirm write');
    await tick();
    const w0 = e.writes[0];
    ok('one tap writes exactly that one lead, with the owner answer patch',
      w0.ref.id === 'ZZ_QA_U1' && JSON.stringify(w0.patch) === JSON.stringify(F.answerPatch('referral', '', 'u1', 'SERVER_TS', '', false)), JSON.stringify(w0));
    h = e.html();
    ok('the answered lead leaves the list and Undo is offered', h.$$('.lsf-uc').length === 2 && h.$$('[data-lsf-act="uc-undo"]').length === 1);
    e.ucSel('ZZ_QA_U2', 'thumbtack_direct');
    await until(() => e.writes.length === 2, 'correct write');
    ok('picking from the list corrects one lead', e.writes[1].ref.id === 'ZZ_QA_U2' && e.writes[1].patch.confirmedSource === 'thumbtack_direct');
    e.ucSel('ZZ_QA_U9', '');
    e.ucSel('ZZ_QA_U9', 'not_a_source');
    await tick(); await tick();
    ok('an empty or unknown pick writes nothing', e.writes.length === 2);
    e.uc('ZZ_QA_U2', 'referral');
    await tick(); await tick();
    ok('a lead already answered is not written again', e.writes.length === 2);
    e.act('uc-undo');
    await until(() => e.writes.length === 3, 'undo write');
    await tick();
    ok('Undo clears only the last answer', e.writes[2].ref.id === 'ZZ_QA_U2' && e.writes[2].patch.confirmedSource === null);
    e.act('uc-window');
    await tick();
    ok('all time shows the older and undated leads too', e.html().$$('.lsf-uc').length === 4, String(e.html().$$('.lsf-uc').length));
    ok('the window toggle and paging never write (no bulk write anywhere)', e.writes.length === 3);
  } finally { Date.now = realNow; }

  // ── 3. agent parity ────────────────────────────────────────────────────
  T.section('3. agent lead_sources counts every CRM source');
  {
    const leads = F.SOURCE_KEYS.map((k, i) => ({ id: 'ZZ_QA_A' + i, createdAt: iso(3), confirmedSource: k, source: 'Website' }));
    leads.push({ id: 'ZZ_QA_AX', createdAt: iso(3), source: 'Website' });
    const r = A.leadSources(leads, [], NOW, 90);
    ok('every CRM source key counts as confirmed (Angi, Facebook ... included); only the no-answer lead is unconfirmed',
      r.unconfirmed_leads === 1 && r.confirmed_sources.length === F.SOURCE_KEYS.length, JSON.stringify([r.unconfirmed_leads, r.confirmed_sources.map((s) => s.source)]));
  }

  // ── 4. wiring ──────────────────────────────────────────────────────────
  T.section('4. wiring');
  {
    const page = parseTags(read('docs/pro/customer.html'));
    ok('customer.html has the panel host', !!page.$('#dispositionPanel'));
    // CI fix (2026-12-17): the form sits in a phone fold so it adds no screen on a phone.
    const html = read('docs/pro/customer.html');
    ok('the panel sits inside a phone fold', /<details class="panel cpo-fold[^"]*" data-fold="phone" id="dispositionFold" open hidden>[\s\S]{0,400}<div id="dispositionPanel"><\/div>\s*<\/details>/.test(html));
    const tag = page.$$('script[src]').filter((s) => /^js\/lead-disposition\.js\?v=\d+$/.test(s.attr('src')));
    ok('the script is an external, deferred file', tag.length === 1 && tag[0].has('defer'));
    const lazySrc = read('docs/pro/js/dark-features.js');
    ok('the lazy bundle loads the bumped lead-source-fixer.js (?v=16)', lazySrc.includes("'js/lead-source-fixer.js?v=16'"));
  }
  T.done();
})().catch((err) => { console.error(err); process.exitCode = 1; });

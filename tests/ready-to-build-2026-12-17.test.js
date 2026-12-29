#!/usr/bin/env node
/**
 * Ready to build (2026-12-17, game plan row 56): docs/pro/js/ready-to-build.js.
 * On a sold job (contract signed, before install) a card lists what must be in
 * place before the crew is scheduled: signed contract, deposit (the deposit
 * rule decides; none due counts as ready), color picked, permit, HOA approval
 * when marked, materials ordered, financing on finance jobs. Done / missing per
 * line, days since signing, a flag past 7 days with something missing. Warns
 * only. Dark behind the client flag readyToBuildCheck (absent = off), loaded on
 * demand from customer-checklist.js.
 *
 * Pure evaluate() with positive and negative controls, the patches, the render
 * in a vm sandbox, and the lazy wiring (flag off loads nothing).
 *
 * Run: node tests/ready-to-build-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const RTB = require(path.join(ROOT, 'docs/pro/js/ready-to-build.js'));
const R = require(path.join(ROOT, 'docs/pro/js/deposit-rule.js'));
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const row = (res, k) => res.rows.filter((x) => x.key === k)[0];
const st = (res, k) => (row(res, k) || {}).state;
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17, 17, 0, 0);
const OH = { address: '1 Main St, Cincinnati, OH 45202', state: 'OH', zip: '45202' };
const KY = { address: '1 Main St, Covington, KY 41011', state: 'KY', zip: '41011' };
// A cash job with everything in place.
const full = Object.assign({
  id: 'L1', stage: 'materials_ordered', jobType: 'cash', jobValue: 5000,
  contractFiledAt: '2026-12-01T17:00:00.000Z', jobColorChoice: 'Weathered Wood',
  permitFiledAt: '2026-12-03T17:00:00.000Z', permitNumber: 'B-12'
}, OH);
const fullCtx = { estimates: [], collectedCents: 250000, orders: [{ store: 'ABC Supply', orderedDate: '2026-12-05', status: 'ordered' }], nowMs: NOW };

console.log('isSoldJob: sold and not installed yet');
['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled'].forEach((s) => {
  ok('shows on ' + s, RTB.isSoldJob({ stage: s }));
});
['new', 'inspected', 'estimate_sent_cash', 'install_in_progress', 'install_complete', 'closed', 'lost'].forEach((s) => {
  ok('negative control: hidden on ' + s, !RTB.isSoldJob({ stage: s }));
});
ok('a deleted lead never shows', !RTB.isSoldJob({ stage: 'contract_signed', deleted: true }));
ok('_stageKey wins over stage, spaces fold to _', RTB.isSoldJob({ _stageKey: 'Crew Scheduled', stage: 'new' }));
ok('null lead does not throw', RTB.isSoldJob(null) === false);

console.log('\nevaluate: everything in place');
const all = RTB.evaluate(full, fullCtx);
ok('all lines done = ready', all.ready === true && all.missing === 0 && all.done === all.total, JSON.stringify(all.rows.map((r) => r.key + ':' + r.state)));
ok('the lines, in order', all.rows.map((r) => r.key).join(',') === 'contract,deposit,color,permit,materials');
ok('days since signing from the contract stamp: 16', all.days === 16);
ok('ready is never late', all.late === false);
ok('deposit line says it is collected, with both amounts', /\$2,500/.test(row(all, 'deposit').value) && st(all, 'deposit') === 'done');
ok('permit line shows the pulled date and number', /Pulled/.test(row(all, 'permit').value) && /B-12/.test(row(all, 'permit').value));
ok('materials line shows the store', /ABC Supply/.test(row(all, 'materials').value));

console.log('\nevaluate: nothing in place (negative control)');
const bare = Object.assign({ id: 'L2', stage: 'contract_signed', jobType: 'cash', jobValue: 5000, closedAt: NOW - 9 * DAY }, OH);
const none = RTB.evaluate(bare, { estimates: [], collectedCents: 0, orders: [], nowMs: NOW });
ok('contract missing', st(none, 'contract') === 'todo');
ok('deposit missing (50% due, nothing collected)', st(none, 'deposit') === 'todo' && /\$2,500/.test(row(none, 'deposit').value));
ok('color missing', st(none, 'color') === 'todo');
ok('permit not answered = missing', st(none, 'permit') === 'todo');
ok('materials missing', st(none, 'materials') === 'todo');
ok('5 missing, not ready', none.missing === 5 && none.ready === false);
ok('signing date falls back to closedAt: 9 days', none.days === 9);
ok('over 7 days with something missing = late', none.late === true);
ok('every missing line has a hint', none.rows.every((r) => r.state !== 'todo' || (r.hint && r.hint.length > 5)));

console.log('\ndays since signing and the 7-day flag');
const at = (days, extra) => RTB.evaluate(Object.assign({}, bare, { contractSignedAt: NOW - days * DAY }, extra || {}), { estimates: [], collectedCents: 0, orders: [], nowMs: NOW });
ok('exactly 7 days is not late', at(7).late === false && at(7).days === 7);
ok('8 days with something missing is late', at(8).late === true);
ok('contractSignedAt wins over contractFiledAt and closedAt', at(3, { contractFiledAt: '2026-11-01T12:00:00.000Z' }).days === 3);
ok('a Firestore Timestamp shape is read', RTB.evaluate(Object.assign({}, bare, { closedAt: { seconds: (NOW - 10 * DAY) / 1000 } }), { nowMs: NOW }).days === 10);
const nodate = RTB.evaluate(Object.assign({}, bare, { closedAt: null }), { nowMs: NOW });
ok('no signing date: days null, never late', nodate.days === null && nodate.late === false);
ok('a signing date in the future reads 0 days', at(-2).days === 0);
const lateUnknownOnly = RTB.evaluate(Object.assign({}, full, { closedAt: NOW - 20 * DAY }), { estimates: [], collectedCents: null, orders: null, nowMs: NOW });
ok('lines still loading are not "missing": no late flag on unknowns alone', lateUnknownOnly.missing === 0 && lateUnknownOnly.late === false && lateUnknownOnly.ready === false);

console.log('\ndeposit: the existing deposit rule decides');
const dep = (lead, ctx) => RTB.evaluate(lead, Object.assign({ nowMs: NOW, orders: [] }, ctx || {}));
const small = dep(Object.assign({}, bare, { jobValue: 1500 }), { collectedCents: 0 });
ok('cash under $2,000: no deposit due = ready line', st(small, 'deposit') === 'done' && /None due/.test(row(small, 'deposit').value));
const rulePlan = R.compute(Object.assign({ totalCents: 500000, mode: 'cash', lead: bare }, OH));
ok('the amount due is the rule\'s own depositCents', row(dep(bare, { collectedCents: 0 }), 'deposit').dueCents === rulePlan.depositCents);
ok('collected below the deposit stays missing', st(dep(bare, { collectedCents: 249999 }), 'deposit') === 'todo');
ok('collected at the deposit is done', st(dep(bare, { collectedCents: 250000 }), 'deposit') === 'done');
ok('payments not loaded yet = unknown, never done', st(dep(bare, { collectedCents: null }), 'deposit') === 'unknown');
const kyIns = Object.assign({ id: 'L3', stage: 'job_created', jobType: 'insurance', estimateAmount: 12000, deductibleOrOwedByHO: 1000, insCarrier: 'Carrier' }, KY);
ok('Kentucky insurance job: nothing due at signing counts as ready', st(dep(kyIns, { collectedCents: 0 }), 'deposit') === 'done' && /Kentucky/.test(row(dep(kyIns, { collectedCents: 0 }), 'deposit').value));
const ohNoDed = Object.assign({}, kyIns, OH, { deductibleOrOwedByHO: null });
ok('Ohio insurance job: the contract\'s 50% is due before the build, deductible entered or not', st(dep(ohNoDed, { collectedCents: 0 }), 'deposit') === 'todo' && row(dep(ohNoDed, { collectedCents: 0 }), 'deposit').dueCents === 600000);
ok('no job price anywhere: missing, says to add one', st(dep(Object.assign({}, bare, { jobValue: null }), { collectedCents: 0 }), 'deposit') === 'todo');
const est = { id: 'E1', grandTotal: 8000, mode: 'cash' };
const estPlan = R.fromEstimate(est, { lead: Object.assign({}, bare, { jobValue: null }) });
ok('with no job value, the primary estimate prices the deposit through fromEstimate',
  row(dep(Object.assign({}, bare, { jobValue: null, primaryEstimateId: 'E1' }), { estimates: [{ id: 'E0', grandTotal: 3000 }, est], collectedCents: 0 }), 'deposit').dueCents === estPlan.depositCents);
ok('the job value at signing wins over an estimate total', row(dep(Object.assign({}, bare, { primaryEstimateId: 'E1' }), { estimates: [est], collectedCents: 0 }), 'deposit').dueCents === rulePlan.depositCents);
ok('a deleted estimate is never picked', RTB.pickEstimate({ primaryEstimateId: 'E1' }, [{ id: 'E1', deleted: true }, { id: 'E2' }]).id === 'E2');
ok('a signed estimate beats an older draft when no primary is set', RTB.pickEstimate({}, [{ id: 'A', status: 'draft' }, { id: 'B', status: 'signed' }]).id === 'B');

console.log('\ncolor, permit, HOA, materials, financing');
ok('color from jobColorChoice', st(dep(Object.assign({}, bare, { jobColorChoice: 'Charcoal' })), 'color') === 'done');
ok('color from an existing shingleColor', st(dep(Object.assign({}, bare, { shingleColor: 'Slate' })), 'color') === 'done');
ok('whitespace is not a color', st(dep(Object.assign({}, bare, { jobColorChoice: '   ' })), 'color') === 'todo');
const noPermit = dep(Object.assign({}, bare, { permitNotRequired: true }));
ok('permit not needed = done, says so', st(noPermit, 'permit') === 'done' && /Not needed/.test(row(noPermit, 'permit').value));
ok('no HOA line unless marked', !row(dep(bare), 'hoa'));
ok('HOA marked, not approved = missing', st(dep(Object.assign({}, bare, { hoaApprovalNeeded: true })), 'hoa') === 'todo');
ok('HOA approved = done', st(dep(Object.assign({}, bare, { hoaApprovalNeeded: true, hoaApprovedAt: '2026-12-10T17:00:00.000Z' })), 'hoa') === 'done');
ok('orders not loaded = unknown', st(dep(bare, { orders: null }), 'materials') === 'unknown');
ok('a cancelled order is not an order', st(dep(bare, { orders: [{ store: 'X', orderedDate: '2026-12-05', status: 'cancelled' }] }), 'materials') === 'todo');
ok('a planned order with no date is not ordered', st(dep(bare, { orders: [{ store: 'X', status: 'planned' }] }), 'materials') === 'todo');
ok('stage Materials Delivered with no order logged counts, and says so', st(dep(Object.assign({}, bare, { stage: 'materials_delivered' }), { orders: [] }), 'materials') === 'done' &&
  /no order/i.test(row(dep(Object.assign({}, bare, { stage: 'materials_delivered' }), { orders: [] }), 'materials').value));
ok('no financing line on a cash job', !row(dep(bare), 'finance'));
const fin = Object.assign({}, bare, { jobType: 'finance', loanAmount: 9000 });
ok('finance job without a lender: financing missing', st(dep(fin), 'finance') === 'todo');
ok('finance job with lender and amount: done', st(dep(Object.assign({}, fin, { financeCompany: 'Lender Co' })), 'finance') === 'done');

console.log('\ncollectedCentsOf');
const pays = (inv) => inv.payments || [];
ok('null invoices = null (not loaded)', RTB.collectedCentsOf(null, pays) === null);
ok('sums payments in cents, refunds come off', RTB.collectedCentsOf([{ payments: [{ amount: 1000.1 }, { amount: -100 }] }, { payments: [{ amount: 50 }] }], pays) === 95010);
ok('deleted, draft and void invoices do not count', RTB.collectedCentsOf([{ deleted: true, payments: [{ amount: 5 }] }, { status: 'void', payments: [{ amount: 5 }] }, { status: 'draft', payments: [{ amount: 5 }] }], pays) === 0);
ok('no payment reader = null', RTB.collectedCentsOf([], null) === null);

console.log('\npatches (the only writes)');
ok('color: trimmed, capped at 120', RTB.colorPatch('  Weathered Wood  ', {}).jobColorChoice === 'Weathered Wood' && RTB.colorPatch('x'.repeat(200), {}).jobColorChoice.length === 120);
ok('color: blank with nothing saved = no write', RTB.colorPatch('   ', {}) === null);
ok('color: the same value again = no write', RTB.colorPatch('Slate', { jobColorChoice: 'Slate' }) === null);
ok('color: blank over a saved value clears it', RTB.colorPatch('', { jobColorChoice: 'Slate' }).jobColorChoice === '');
const iso = '2026-12-17T17:00:00.000Z';
ok('HOA need / not needed / approved / undo', JSON.stringify(RTB.hoaPatch('need', iso)) === '{"hoaApprovalNeeded":true}' &&
  JSON.stringify(RTB.hoaPatch('notneeded', iso)) === '{"hoaApprovalNeeded":false,"hoaApprovedAt":""}' &&
  JSON.stringify(RTB.hoaPatch('approved', iso)) === '{"hoaApprovedAt":"' + iso + '"}' &&
  JSON.stringify(RTB.hoaPatch('undo', iso)) === '{"hoaApprovedAt":""}');
ok('HOA: an unknown action = no write', RTB.hoaPatch('send', iso) === null);

// ── render in a vm sandbox ───────────────────────────────────────────────
function sandbox(opts) {
  const o = opts || {};
  const panel = { innerHTML: '', hidden: true, addEventListener() {} };
  const loads = [];
  const win = {
    _currentLead: o.lead, _customerId: o.lead && o.lead.id, _customerEstimates: [],
    _userClaims: { role: o.role || '' },
    NBDDepositRule: R,
    NBDProductionLogic: require(path.join(ROOT, 'docs/pro/js/production-logic.js')),
    NBDRevenue: { cached: () => o.invoices || [], paymentsOf: (inv) => inv.payments || [], loadInvoices: () => Promise.resolve([]) },
    NBDProduction: { _state: { loadedFor: o.lead && o.lead.id, orders: o.orders || [] }, loadOrders: () => Promise.resolve(o.orders || []) },
    ScriptLoader: { load: (u) => { loads.push(u); return Promise.resolve(); } },
    Date: Date,
  };
  win.window = win;
  win.document = { getElementById: (id) => (id === 'readyToBuildPanel' ? panel : null) };
  win.addEventListener = () => {};
  const ctx = { window: win, document: win.document, console: { log() {}, warn() {}, error() {} }, Promise, Date, Math };
  vm.runInNewContext(read('docs/pro/js/ready-to-build.js'), ctx, { filename: 'ready-to-build.js' });
  return { win, panel, loads };
}
console.log('\nrender');
const lateLead = Object.assign({}, bare, { firstName: '<b>Pat</b>', jobColorChoice: '<img src=x>' });
const s1 = sandbox({ lead: lateLead, role: '' });
s1.win.NBDReadyToBuild.render(lateLead, { nowMs: NOW });
const html1 = s1.panel.innerHTML;
ok('panel shown on a sold job, titled Ready to build', s1.panel.hidden === false && />Ready to build</.test(html1));
ok('late warning shows days and count', /9 days/.test(html1) && /still missing/.test(html1));
ok('says it blocks nothing', /Nothing is blocked/.test(html1));
ok('user text is escaped', html1.indexOf('<img src=x>') === -1 && html1.indexOf('&lt;img src=x&gt;') !== -1);
ok('no inline handlers or style attributes', !/\son[a-z]+=/i.test(html1) && !/\sstyle=/i.test(html1));
ok('a writer gets the color box and the HOA tick', /data-rtb-form="color"/.test(html1) && /data-rtb-hoa="need"/.test(html1));
ok('its stylesheet loads on demand', s1.loads.some((u) => /ready-to-build\.css\?v=\d+/.test(u)));
const s2 = sandbox({ lead: lateLead, role: 'viewer' });
s2.win.NBDReadyToBuild.render(lateLead, { nowMs: NOW });
ok('a viewer sees the lines but no edit controls', /Ready to build/.test(s2.panel.innerHTML) && !/data-rtb-form/.test(s2.panel.innerHTML) && !/data-rtb-hoa/.test(s2.panel.innerHTML));
const s3 = sandbox({ lead: Object.assign({}, bare, { stage: 'install_in_progress' }) });
s3.panel.hidden = false; s3.panel.innerHTML = 'old';
s3.win.NBDReadyToBuild.render(Object.assign({}, bare, { stage: 'install_in_progress' }));
ok('negative control: install started = hidden and emptied', s3.panel.hidden === true && s3.panel.innerHTML === '');
const readyLead = Object.assign({}, full, { contractSignedAt: Date.now() - 2 * DAY });
const s4 = sandbox({ lead: readyLead, invoices: [{ leadId: 'L1', payments: [{ amount: 2500 }] }], orders: fullCtx.orders });
s4.win.NBDReadyToBuild.render(readyLead);
ok('everything in place reads Ready, no late warning', /rtb-count">Ready</.test(s4.panel.innerHTML) && !/still missing/.test(s4.panel.innerHTML), s4.panel.innerHTML.slice(0, 300));
ok('another lead\'s invoice is not this job\'s deposit', (() => {
  const s = sandbox({ lead: readyLead, invoices: [{ leadId: 'OTHER', payments: [{ amount: 2500 }] }], orders: fullCtx.orders });
  s.win.NBDReadyToBuild.render(readyLead);
  return !/rtb-count">Ready</.test(s.panel.innerHTML);
})());

console.log('\nwording (every rendered string)');
const texts = [html1, s2.panel.innerHTML, s4.panel.innerHTML,
  ...[none, all, small, noPermit, dep(fin), dep(ohNoDed, { collectedCents: 0 }), dep(kyIns, { collectedCents: 0 }), dep(Object.assign({}, bare, { hoaApprovalNeeded: true }))]
    .map((r) => r.rows.map((x) => x.label + ' ' + x.value + ' ' + x.hint).join(' '))].join(' ');
ok('no banned words (inspection, assessment, matching, hourly, Licensed)', !/inspection|assessment|matching|hourly|per hour|licensed/i.test(texts));

console.log('\nwiring: dark and lazy');
function checklist(flagOn, onCustomer) {
  const loads = [];
  const listeners = {};
  const win = {
    NBDFlags: { enabled: (n) => flagOn && n === 'readyToBuildCheck' },
    ScriptLoader: { load: (u) => { loads.push(u); return Promise.resolve(); } },
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  win.window = win;
  const inserted = [];
  const byId = {};
  const cl = { innerHTML: '', style: {}, parentNode: { insertBefore: (el, ref) => { inserted.push({ el, ref }); byId[el.id] = el; } } };
  byId.checklistPanel = cl;
  const doc = { getElementById: (id) => byId[id] || null, createElement: (tag) => ({ tag }), addEventListener() {} };
  vm.runInNewContext(read('docs/pro/js/customer-checklist.js'), { window: win, document: doc, location: { pathname: onCustomer ? '/pro/customer.html' : '/pro/dashboard.html' }, console: { log() {}, warn() {}, error() {} } }, { filename: 'customer-checklist.js' });
  win.JobChecklist.render({ id: 'L1', stage: 'contract_signed', jobChecklist: {} });
  win.JobChecklist.render({ id: 'L1', stage: 'contract_signed', jobChecklist: {} });
  return { loads, listeners, win, inserted, cl };
}
const on = checklist(true, true);
ok('flag on, customer page: each checklist render loads ready-to-build.js', on.loads.filter((u) => /ready-to-build\.js\?v=\d+/.test(u)).length === 2);
ok('the panel is added once, hidden, just above the checklist', on.inserted.length === 1 && on.inserted[0].ref === on.cl && on.inserted[0].el.id === 'readyToBuildPanel' && on.inserted[0].el.className === 'panel' && on.inserted[0].el.hidden === true && on.inserted[0].el.tag === 'div');
const off = checklist(false, true);
ok('negative control: flag off loads nothing and adds no panel', off.loads.filter((u) => /ready-to-build/.test(u)).length === 0 && off.inserted.length === 0);
const dash = checklist(true, false);
ok('negative control: dashboard loads nothing and adds no panel', dash.loads.filter((u) => /ready-to-build/.test(u)).length === 0 && dash.inserted.length === 0);
ok('a flag turned on later redraws on nbd:flags-loaded', typeof on.listeners['nbd:flags-loaded'] === 'function');
const custHtml = read('docs/pro/customer.html');
ok('customer.html carries no panel markup (customer-checklist.js adds it, so the page stays in its byte budget)', !/readyToBuildPanel/.test(custHtml) && /id="checklistPanel"/.test(custHtml));
ok('no boot <script> tag for ready-to-build.js on customer.html', !/<script[^>]+ready-to-build\.js/.test(custHtml));
const rtbSrc = read('docs/pro/js/ready-to-build.js');
ok('nothing is sent: no texting, mail or callable code in the card', !/fileLeadTextDraft|sendSms|sendEmail|httpsCallable|mailto:|sms:/.test(rtbSrc));

console.log('\n──────────────────────────────');
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

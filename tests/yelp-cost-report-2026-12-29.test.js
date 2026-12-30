/**
 * tests/yelp-cost-report-2026-12-29.test.js — what a Yelp lead cost, and the Yelp report (J-100):
 * lead-cost-average.js, functions/yelp-report-logic.js, docs/pro/js/yelp-months.js and the
 * lead_spend read / write in weekly-data.js.
 *
 * What must hold:
 *   a. a lead's cost is the month's bill over the month's leads, recalculated from the bill each time, never
 *      $0, and labelled provisional until the month is over and billed; Boost credit never lowers or raises it;
 *   b. a past customer's new Yelp request counts as a Yelp lead; an imported, deleted or other-source card doesn't;
 *   c. the report shows only January through March 2027 and ends with a final review; a failed read is said;
 *   d. the owner's screen saves only the numbers changed, for the month on that row.
 *
 * Synthetic data only (public repo): every figure is made up. Zero deps.
 * Run: node tests/yelp-cost-report-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const T = K.suite('YELP COST AND REPORT (2026-12-29)');
const { ok, section } = T;
const F = (f) => path.join(K.ROOT, 'functions', f);
const C = require(F('lead-cost-average.js'));
const M = require(F('monday-money-logic.js'));
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) + ' want ' + JSON.stringify(want));

const TZ = 'America/New_York', O = 'owner1';
const at = (m, d, h) => Date.UTC(2027, m - 1, d, h == null ? 17 : h), dec = (d) => Date.UTC(2026, 11, d, 17);
const L = (id, o) => Object.assign({ id, firstName: 'Sample', lastName: id.toUpperCase(), companyId: O, userId: O, stage: 'new', source: 'Yelp', createdAt: at(1, 5) }, o);

section('a. The averaged cost');
{
  ok('the server and browser copies are the same file', K.read('functions/lead-cost-average.js') === K.read('docs/pro/js/lead-cost-average.js'));
  const four = [L('d1', { createdAt: dec(3) }), L('d2', { createdAt: dec(9) }), L('d3', { createdAt: dec(20) }), L('d4', { createdAt: dec(31) })];
  const run = (o) => C.months(Object.assign({ leads: four, spend: { months: { '2026-12': { yelp: 31000 } } }, key: 'yelp', nowMs: at(1, 18, 13), tz: TZ }, o));
  const pick = (r) => r.map((x) => [x.month, x.leads, x.perLeadCents, x.status, x.from]);
  eq('a finished, billed month is final; the running one with no bill carries it, provisional', pick(run()), [['2026-12', 4, 7750, 'final', null], ['2027-01', 0, 7750, 'carried', '2026-12']]);
  const jan = four.concat([L('a', { createdAt: at(1, 4) }), L('b', { createdAt: at(1, 6) })]), bills = { '2026-12': { yelp: 31000 }, '2027-01': { yelp: 310000 } };
  eq('a running month: its days so far over its leads so far', pick(run({ leads: jan, spend: { months: bills } }))[1], ['2027-01', 2, 90000, 'provisional', null]);
  eq('the same month once it is over: the whole bill, final', pick(run({ leads: jan, spend: { months: bills }, nowMs: at(2, 1) }))[1], ['2027-01', 2, 155000, 'final', null]);
  eq('a corrected bill recalculates it', pick(run({ leads: jan, spend: { months: { '2027-01': { yelp: 200000 } } }, nowMs: at(2, 1) }))[1], ['2027-01', 2, 100000, 'final', null]);
  eq('Boost credit changes nothing', run({ spend: { months: bills, credits: { '2026-12': { yelp: 99900 } } } })[0].perLeadCents, 7750);
  eq('Yelp\'s own higher count is used', pick(run({ spend: { months: bills, leadCounts: { '2026-12': { yelp: 10 } } } }))[0], ['2026-12', 10, 3100, 'final', null]);
  eq('a lower one is not', run({ spend: { months: bills, leadCounts: { '2026-12': { yelp: 2 } } } })[0].leads, 4);
  const noLead = run({ leads: [], spend: { months: bills } });
  eq('a bill with no leads: no per-lead figure, and it says why', noLead.map((x) => [x.month, x.perLeadCents, x.status, x.noLeads]), [['2026-12', null, 'unknown', true], ['2027-01', null, 'unknown', true]]);
  eq('no bill anywhere: unknown, never 0', pick(run({ spend: {} })), [['2026-12', 4, null, 'unknown', null], ['2027-01', 0, null, 'unknown', null]]);
  ok('never $0, even for a tiny bill', run({ spend: { months: { '2026-12': { yelp: 1 } } } })[0].perLeadCents === 1);
  eq('junk months and values are ignored', pick(run({ leads: [], spend: { months: { 'x': { yelp: 5 }, '2026-13': { yelp: 5 }, '2026-11': { yelp: 'abc' }, '2026-10': { yelp: -4 } } } })), [['2027-01', 0, null, 'unknown', null]]);
  eq('a lead late on the 31st Eastern is that month\'s', run({ leads: [L('n', { createdAt: Date.UTC(2027, 0, 1, 4) })] })[0], { month: '2026-12', billCents: 31000, creditCents: null, counted: 1, typedLeads: null, leads: 1, perLeadCents: 31000, status: 'final', from: null, noLeads: false });
  eq('monthOf finds a lead\'s month', [C.monthOf(run(), dec(9), TZ).month, C.monthOf(run(), Date.UTC(2020, 1, 1), TZ)], ['2026-12', null]);
}

section('b. What counts as a Yelp lead');
{
  const r = C.requests([
    L('new'), L('ok', { confirmedSource: 'yelp', source: 'Website' }), L('not', { confirmedSource: 'thumbtack_paid' }), L('gone', { deleted: true }),
    L('imp', { importedAt: dec(1) }), L('door', { isProspect: true }), L('other', { source: 'Google' }),
    L('past', { source: 'Referral', externalRequests: [{ id: 'q1', source: 'Yelp', at: '2027-01-13T15:00:00.000Z' }, { id: 'q2', source: 'Thumbtack', at: '2027-01-13T15:00:00.000Z' }, { id: 'q3', source: 'Yelp', at: 'junk' }] }), null,
  ], 'yelp', TZ);
  eq('new and confirmed cards, and a past customer\'s request', r.map((x) => [x.lead.id, x.repeat]), [['new', false], ['ok', false], ['past', true]]);
}

section('c. The report');
const leads = [
  L('d1', { createdAt: dec(3), confirmedSource: 'yelp' }), L('d2', { createdAt: dec(9) }), L('d3', { createdAt: dec(20) }), L('d4', { createdAt: dec(28) }),
  L('a', { createdAt: at(1, 4), firstRespondedAt: at(1, 4) + 4 * 60000, stage: 'contract_signed', jobValue: 9000, closedAt: at(1, 13), lastSharedAt: at(1, 6) }),
  L('b', { createdAt: at(1, 6), firstRespondedAt: at(1, 6) + 22 * 60000, stage: 'estimate_sent_cash' }),
  L('c', { createdAt: at(1, 8), stage: 'lost', confirmedSource: 'yelp' }),
  L('e', { createdAt: at(1, 12), firstRespondedAt: at(1, 12) + 9 * 60000, stage: 'install_complete', jobValue: 4000, closedAt: at(1, 13), completedAt: at(1, 15) }),
  L('f', { createdAt: at(1, 14) }), L('t', { createdAt: at(1, 14), confirmedSource: 'thumbtack_paid', stage: 'contract_signed', jobValue: 700, closedAt: at(1, 14) }),
  L('p', { createdAt: Date.UTC(2026, 3, 3), source: 'Referral', stage: 'closed', closedAt: Date.UTC(2026, 3, 9), jobValue: 1000, externalRequests: [{ id: 'x', source: 'Yelp', at: '2027-01-13T15:00:00.000Z' }] }),
];
const cost = (id, category, amountCents) => ({ id, leadId: 'e', companyId: O, costType: 'direct', category, amountCents, date: at(1, 14) });
const paid = (id, leadId, total, when) => ({ id, leadId, companyId: O, total, balanceDue: 0, status: 'paid', payments: [{ amount: total, at: when }] });
const DOC = { months: { '2026-12': { yelp: 31000 }, '2027-01': { yelp: 310000 } }, credits: { '2027-01': { yelp: 93000 } }, leadCounts: {} };
function build(o) {
  const i = Object.assign({ leads, jobsByLead: {}, nowMs: at(1, 18, 13), tz: TZ, spendDoc: DOC,
    invoices: [paid('i1', 'e', 4000, at(1, 15)), paid('i2', 'p', 1000, at(1, 14))], expenses: [cost('x1', 'materials', 90000), cost('x2', 'subcontractor', 80000)],
    deliveryAlerts: [{ kind: 'delivery-failure', collection: 'yelp_leads', reason: 'refused', createdAt: at(1, 13) }, { kind: 'delivery-failure', collection: 'yelp_leads', reason: 'not_saved', createdAt: at(1, 13) },
      { kind: 'lead-alert-watchdog', collection: 'leads', leadId: 'yelp_leads__z', createdAt: at(1, 5) }, { kind: 'lead-alert-watchdog', collection: 'leads', leadId: 'other', createdAt: at(1, 13) }] }, o);
  if (!('spendMonths' in i)) i.spendMonths = i.spendDoc && i.spendDoc.months;
  return M.build(i);
}
const part = (d) => { const t = M.render(d).text, s = t.indexOf('YELP'); return s < 0 ? '' : t.slice(s, t.indexOf('\n\n', s)); };
{
  const y = build().yelp, w = y.week, t = y.total;
  eq('last week: leads, repeats, spend, credit', [w.leads, w.repeat, w.spend.cents, w.credit], [3, 1, 70000, 21000]);
  eq('since Jan 1: December is not in it', [t.leads, t.repeat, t.spend.cents, t.credit], [6, 1, 170000, 51000]);
  eq('estimates among new customers', [w.estimated, w.fresh, t.estimated, t.fresh], [1, 2, 3, 5]);
  eq('signed, and only the Yelp ones', [t.signed, t.signedCents], [2, 1300000]);
  eq('collected leaves out a past customer\'s earlier job', t.collectedCents, 400000);
  eq('margin from finished jobs with every cost in', t.margin, { finished: 1, full: 1, collectedCents: 400000, profitCents: 230000, gmPct: 57.5 });
  eq('first reply: the middle one, and who has none', [t.medianMinutes, t.answered, t.noReply], [9, 3, 2]);
  eq('failures: Yelp\'s only', [w.failures, t.failures], [{ refused: 1, lost: 1, unalerted: 0 }, { refused: 1, lost: 1, unalerted: 1 }]);
  const txt = part(build());
  ok('one cost per lead, labelled', /Cost per lead: January \$283\.33 so far \(provisional\)/.test(txt), txt);
  ok('cost per signed job and the return', /Cost per signed job: \$850 since Jan 1/.test(txt) && /less \$1,700 spend, is \$600 since Jan 1 \(35%\)/.test(txt), txt);
  ok('credit is its own line and out of the spend', /Boost credit used: Last week \$210 · since Jan 1 \$510/.test(txt) && /Spend \(cash\): Last week \$700 · since Jan 1 \$1,700/.test(txt));
  ok('no customer is named in it', !/Sample/.test(txt));

  const later = L('p', { createdAt: Date.UTC(2026, 3, 3), source: 'Referral', stage: 'contract_signed', closedAt: at(1, 15), jobValue: 2500, externalRequests: [{ id: 'x', source: 'Yelp', at: '2027-01-13T15:00:00.000Z' }] });
  const back = build({ leads: [later], invoices: [paid('o', 'p', 1000, at(1, 14)), paid('n', 'p', 500, at(1, 16))], expenses: [] }).yelp.total;
  eq('a job signed after a past customer asks on Yelp is Yelp\'s, and only the money from then on', [back.signed, back.signedRepeat, back.collectedCents], [1, 1, 50000]);

  const none = part(build({ spendDoc: { months: { '2026-12': { yelp: 31000 } }, credits: {}, leadCounts: {} } }));
  ok('no January bill: not typed in, carried cost, no return', /Spend \(cash\): Last week not typed in/.test(none) && /January about \$77\.50 \(provisional, December's average until January's bill is typed in\)/.test(none) && !/Return on spend/.test(none), none);
  const un = part(build({ spendDoc: null, spendMonths: null, invoices: null, deliveryAlerts: null }));
  ok('failed reads are said, never 0', /Spend \(cash\): Last week could not be read/.test(un) && /Cost per lead: could not be read/.test(un) && /Collected: Last week could not be read/.test(un) && /Failed deliveries: Last week could not be read/.test(un) && !/\$0/.test(un), un);
  ok('nothing at all still reads', !/NaN|undefined|null|Infinity/.test(part(build({ leads: [], invoices: [], expenses: [], deliveryAlerts: [], spendDoc: { months: {}, credits: {}, leadCounts: {} } }))));
  const typed = build({ spendDoc: Object.assign({}, DOC, { leadCounts: { '2027-01': { yelp: 12 } } }) });
  ok('Yelp\'s higher count corrects the total, not one week', typed.yelp.total.leads === 12 && typed.yelp.week.leads === 3 && /since Jan 1 12 \(1 from past customers\), 6 of them in NBD Pro/.test(part(typed)), part(typed));

  eq('not before January', build({ nowMs: Date.UTC(2026, 11, 28, 13) }).yelp, null);
  ok('the first one: the week that reaches January', !!build({ nowMs: at(1, 4, 13) }).yelp);
  const end = build({ nowMs: at(4, 5, 12) });
  ok('the last one is the final review, to March 31', end.yelp.final && end.yelp.total.to === '2027-03-31' && /^YELP BOOST FINAL REVIEW, JAN 1 TO MAR 31/.test(part(end)) && !/Last week/.test(part(end)), part(end));
  eq('and then it stops', build({ nowMs: at(4, 12, 12) }).yelp, null);
}

section('d. The owner\'s screen');
(async () => {
  const saved = [], toasts = [], events = [], handlers = {};
  const slot = { innerHTML: '' };
  let store = JSON.parse(JSON.stringify(DOC)), owner = true, failRead = false;
  const win = {
    db: {}, _user: { uid: O }, NBDNumbersData: { isOwner: () => owner, companyId: () => O },
    doc: (db, ...p) => p.join('/'), serverTimestamp: () => 'now',
    getDoc: async () => { if (failRead) throw new Error('denied'); return { exists: () => true, data: () => store }; },
    setDoc: async (ref, data, opt) => { saved.push([ref, data, opt]); },
    showToast: (m, t) => toasts.push([m, t]), CustomEvent: function (n, o) { this.type = n; this.detail = o.detail; }, dispatchEvent: (e) => events.push([e.type, e.detail]),
    document: { querySelector: () => slot, addEventListener: (t, f) => { handlers[t] = f; } }, console: { warn() {} },
  };
  const ctx = K.loadInVm(['docs/pro/js/weekly-logic.js', 'docs/pro/js/weekly-data.js', 'docs/pro/js/lead-cost-average.js', 'docs/pro/js/yelp-months.js'], win);
  const Y = (ctx.window || ctx).NBDYelpMonths, D = (ctx.window || ctx).NBDWeeklyData;
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  const o = { leads, nowMs: at(1, 18, 13), tz: TZ };
  const type = (id, value) => handlers.input({ target: { getAttribute: (a) => (a === 'data-ym' ? id : null), value } });
  const press = async (ym) => { handlers.click({ target: { closest: () => ({ getAttribute: () => ym }) } }); await settle(); };

  Y.html(o); await settle();
  ok('it shows each month, newest first, with its cost', slot.innerHTML.indexOf('January 2027') > 0 && slot.innerHTML.indexOf('January 2027') < slot.innerHTML.indexOf('December 2026') && /\$300 so far \(provisional\)/.test(slot.innerHTML) && />\$77\.50</.test(slot.innerHTML), slot.innerHTML);
  ok('every box and button is named', (slot.innerHTML.match(/<input/g) || []).length === (slot.innerHTML.match(/<input[^>]*aria-label="[^"]+ for (January 2027|December 2026)"/g) || []).length);
  ok('no inline handler', !/ on[a-z]+=/i.test(slot.innerHTML));
  type('2027-01|credits', '1000.50'); type('2027-01|months', '3100');
  await press('2027-01');
  eq('only the changed number is saved, in cents, merged', saved.map((s) => [s[0], s[1].credits, s[1].months, s[1].leadCounts, s[2]]), [['companies/' + O + '/owner_numbers/lead_spend', { '2027-01': { yelp: 100050 } }, undefined, undefined, { merge: true }]]);
  eq('a credit alone does not touch the table above', events, []);
  type('2027-01|months', '2000'); await press('2027-01');
  eq('a new bill does', events, [['nbd:lead-spend-saved', { month: '2027-01', key: 'yelp', cents: 200000 }]]);
  type('2027-01|leadCounts', '-4'); await press('2027-01');
  ok('a negative number is refused', saved.length === 2 && toasts[toasts.length - 1][1] === 'error');
  type('2027-01|leadCounts', '12'); await press('2027-01');
  ok('Yelp\'s own count shows beside ours', /12 \(6 in NBD Pro\)/.test(slot.innerHTML), slot.innerHTML);
  eq('a bad month or key is never written', [await D.saveSpendFields('2027-13', 'yelp', { months: 1 }), await D.saveSpendFields('2027-01', '__proto__.x', { months: 1 }), await D.saveSpendFields('2027-01', 'yelp', { nope: 1 })], [false, false, false]);

  Y.reset(); slot.innerHTML = ''; store = {};
  Y.html({ leads: [], nowMs: o.nowMs, tz: TZ }); await settle();
  ok('a company with no Yelp sees nothing', slot.innerHTML === '');
  Y.reset(); failRead = true;
  Y.html(o); await settle();
  ok('a failed read is said and offers no box', /Could not load your Yelp numbers/.test(slot.innerHTML) && !/<input/.test(slot.innerHTML));
  failRead = false; owner = false;
  eq('not the owner: nothing read, nothing written', [await D.loadSpendDoc(), await D.saveSpendFields('2027-01', 'yelp', { months: 5 }), saved.length], [null, false, 3]);
  T.done();
})();

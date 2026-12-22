/**
 * tests/profit-roi-scoreboard-2026-12-16.test.js
 *
 * The job-cost and profit ROI scoreboard (Joe's highest priority, 2026-12-16):
 *   - per-job gross profit and GM % from COLLECTED money
 *     (docs/pro/js/job-cost-audit-logic.js jobProfit / gmBand);
 *   - by CONFIRMED lead source: leads, appointments, sales, CAC, GM %, profit
 *     ROI = gross profit per finished job / CAC, red under 2:1, yellow 2:1 to
 *     3:1, green 3:1 or better (sourceScoreboard / roiOf);
 *   - a missing cost is never $0 ("costs missing", out of the ratio), a lead
 *     with no confirmed source is "source unconfirmed", out of the ratio;
 *   - the Job cost auditor offers a line for every cost Joe's margin counts;
 *   - the scoreboard is owner-only (Reports -> Lead Sources, lead-source-roi.js).
 *
 * SYNTHETIC ids and amounts only (public repo). Zero deps.
 * Run: node tests/profit-roi-scoreboard-2026-12-16.test.js
 */
'use strict';
process.env.TZ = 'America/New_York';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const ROOT = path.join(__dirname, '..');
const JS = (f) => path.join(ROOT, 'docs', 'pro', 'js', f);
const A = require(JS('job-cost-audit-logic.js'));
const F = require(JS('lead-source-fixer.js'));   // the pure part (module.exports under Node)

// ── fixtures ──────────────────────────────────────────────────────────────
let nid = 0;
const cost = (category, cents, extra) => Object.assign({ id: 'e' + (++nid), costType: 'direct', category, amountCents: cents, taxCents: 0 }, extra || {});
const sub = (c, x) => cost('subcontractor', c, x);
const mat = (c, x) => cost('materials', c, x);
const SOURCES = { keys: F.SOURCE_KEYS, isSourceKey: F.isValidSource, sourceOf: F.sourceOf, labelOf: F.labelOf, spendKeysOf: F.spendKeysOf };
const isSale = (l) => l.role === 'won' || l.role === 'job';
const phaseOf = (l, c) => A.phaseFor(l.role, c);
const board = (leads, collected, costs, spendMonths, range) => A.sourceScoreboard({
  leads, collectedByLead: collected, costsByLead: costs, spendMonths: spendMonths || null, range,
  sources: SOURCES, isSale, phaseOf,
});
const rowOf = (sb, key) => sb.rows.find((r) => r.key === key);

console.log('\n1. a job with no crew cost reads "costs missing", not ~100% margin');
{
  const p = A.jobProfit({ id: 'J1', collectedCents: 1200000, phase: 'finished', audit: {} }, [mat(300000)]);
  ok('status is costs_missing', p.status === 'costs_missing', JSON.stringify(p));
  ok('it names the crew / sub cost as missing', p.missing.join() === 'sub' && /crew \/ sub labor/.test(p.missingText), p.missingText);
  ok('no gross profit, no GM %, no band (a missing cost is never $0)', p.grossProfitCents === null && p.gmPct === null && p.band === null);
  const none = A.jobProfit({ id: 'J2', collectedCents: 900000, phase: 'finished', audit: {} }, []);
  ok('no costs at all: crew AND materials missing', none.status === 'costs_missing' && none.missing.join() === 'sub,materials' && none.missingText === 'crew / sub labor and materials');
  const rule4only = A.jobProfit({ id: 'J3', collectedCents: 900000, phase: 'finished', audit: {} },
    [cost('materials', 20000, { auditKind: 'other', auditType: 'flashings' }), cost('subcontractor', 30000, { auditKind: 'other', auditType: 'steep_story_layer' })]);
  ok('a flashing or a steep charge alone does not stand in for the crew cost or the material receipts', rule4only.status === 'costs_missing' && rule4only.missing.join() === 'sub,materials', JSON.stringify(rule4only.missing));
}

console.log('\n2. a job with every cost in: gross profit and GM % on collected money');
{
  const p = A.jobProfit({ id: 'J1', collectedCents: 1000000, phase: 'finished', audit: {} },
    [sub(300000), mat(150000), cost('equipment_dumpster', 30000), cost('permits_fees', 10000, { taxCents: 500 }), cost('other_direct', 9500, { auditKind: 'other', auditType: 'delivery' })]);
  ok('status ok', p.status === 'ok');
  ok('cost = every logged direct cost (tax included): $5,000.00', p.costCents === 500000, String(p.costCents));
  ok('gross profit = collected minus cost: $5,000.00', p.grossProfitCents === 500000, String(p.grossProfitCents));
  ok('GM % 50.0, band target', p.gmPct === 50 && p.band === 'target', p.gmPct + ' ' + p.band);
  const credit = A.jobProfit({ id: 'J2', collectedCents: 1000000, phase: 'finished', audit: {} }, [sub(400000), mat(200000), mat(50000, { entryType: 'credit' })]);
  ok('a credit (returned material) nets the cost down', credit.costCents === 550000 && credit.grossProfitCents === 450000);
  const leadCost = A.jobProfit({ id: 'J3', collectedCents: 1000000, phase: 'finished', audit: {} }, [sub(400000), mat(200000), cost('lead_acquisition', 15000)]);
  ok('a lead / acquisition cost row is CAC, not a job cost (not counted twice)', leadCost.costCents === 600000 && leadCost.grossProfitCents === 400000, String(leadCost.costCents));
  const est = A.jobProfit({ id: 'J4', collectedCents: 1000000, phase: 'finished', audit: {} }, [sub(400000, { estimated: true }), mat(200000)]);
  ok('an estimated crew cost counts, and the job says it includes an estimate', est.status === 'ok' && est.estimated === true && est.grossProfitCents === 400000);
  const voided = A.jobProfit({ id: 'J5', collectedCents: 1000000, phase: 'finished', audit: {} }, [sub(400000, { deleted: true }), mat(200000)]);
  ok('a voided crew cost is not a crew cost', voided.status === 'costs_missing' && voided.missing.join() === 'sub');
}

console.log('\n3. the owner\'s auditor answers count; unfinished and unpaid jobs stay out');
{
  const costs = [mat(200000)];
  const all = A.summarize(800000, costs);
  const na = A.jobProfit({ id: 'J1', collectedCents: 800000, phase: 'finished', audit: { asked: { sub: 'na' } } }, costs);
  ok('"not applicable" on the crew question: the job counts', na.status === 'ok' && na.grossProfitCents === 600000);
  const done = A.jobProfit({ id: 'J2', collectedCents: 800000, phase: 'finished', audit: { complete: true, completeSig: A.signature(all) } }, costs);
  ok('marked "costs complete" on these numbers: the job counts', done.status === 'ok');
  const stale = A.jobProfit({ id: 'J3', collectedCents: 800000, phase: 'finished', audit: { complete: true, completeSig: 'old:sig:1' } }, costs);
  ok('...but a "complete" given on other numbers does not', stale.status === 'costs_missing');
  const skip = A.jobProfit({ id: 'J4', collectedCents: 800000, phase: 'finished', audit: { asked: { sub: A.askedValue('skip', all) } } }, costs);
  ok('"skip" is not an answer: still costs missing', skip.status === 'costs_missing');
  const open = A.jobProfit({ id: 'J5', collectedCents: 400000, phase: 'production', audit: {} }, [sub(300000), mat(200000)]);
  ok('a job still in production is "open", no margin on a deposit', open.status === 'open' && open.grossProfitCents === null);
  const unpaid = A.jobProfit({ id: 'J6', collectedCents: 0, phase: 'finished', audit: {} }, [sub(300000), mat(200000)]);
  ok('a finished job with nothing collected is "no_payment"', unpaid.status === 'no_payment' && unpaid.gmPct === null);
}

console.log('\n4. Joe\'s margin bands (50+ target, 40-50 under target, 30-40 red, under 30 danger)');
{
  const b = (gp) => A.gmBand(gp, 100000);
  ok('exactly 50.0% is target', b(50000) === 'target');
  ok('49.99% is under target', b(49990) === 'under');
  ok('exactly 40.0% is under target', b(40000) === 'under');
  ok('39.99% is red', b(39990) === 'red');
  ok('exactly 30.0% is red', b(30000) === 'red');
  ok('29.99% and a loss are danger', b(29990) === 'danger' && b(-1000) === 'danger');
  ok('nothing collected: no band', A.gmBand(0, 0) === null);
}

console.log('\n5. profit ROI boundaries: exactly 2.0 is yellow, exactly 3.0 is green');
{
  // one job, $1,000 of spend on one sale (CAC $1,000)
  ok('2.0 : 1 is yellow', (() => { const r = A.roiOf(200000, 1, 100000, 1); return r.band === 'yellow' && r.ratio === 2; })());
  ok('3.0 : 1 is green', (() => { const r = A.roiOf(300000, 1, 100000, 1); return r.band === 'green' && r.ratio === 3; })());
  ok('1.99 : 1 is red', A.roiOf(199999, 1, 100000, 1).band === 'red');
  ok('2.99 : 1 is yellow, shown as 2.9 (never rounded up into green)', (() => { const r = A.roiOf(299999, 1, 100000, 1); return r.band === 'yellow' && r.ratio === 2.9; })());
  ok('a loss is red', A.roiOf(-50000, 1, 100000, 1).band === 'red');
  ok('exact with a CAC that does not divide evenly ($1,000 over 3 sales, avg profit $1,000 = 3:1)', A.roiOf(300000, 3, 100000, 3).band === 'green' && A.roiOf(100000, 1, 100000, 3).band === 'green');
  ok('no spend, no sales or no counted job: no ratio', A.roiOf(100000, 1, 0, 1) === null && A.roiOf(100000, 1, 100000, 0) === null && A.roiOf(100000, 0, 100000, 1) === null);
}

console.log('\n6. by confirmed source: same channel for profit and CAC; unconfirmed and costs-missing stay out');
{
  const leads = [
    // Thumbtack (paid lead): two sales, both finished with full costs, one more lead never sold
    { id: 'T1', confirmedSource: 'thumbtack_paid', source: 'Thumbtack', role: 'won', inspectionDate: 1 },
    { id: 'T2', confirmedSource: 'thumbtack_paid', source: 'Thumbtack', role: 'won' },
    { id: 'T3', confirmedSource: 'thumbtack_paid', source: 'Thumbtack', role: 'lost', inspectionDate: 1 },
    // intake says Thumbtack, the owner confirmed it was a referral: it counts as a referral
    { id: 'R1', confirmedSource: 'referral', source: 'Thumbtack', role: 'won' },
    // Angi: one sale, no crew cost logged
    { id: 'G1', confirmedSource: 'angi_homeadvisor', source: 'Angi', role: 'won' },
    // Facebook: one sale still in production
    { id: 'M1', confirmedSource: 'meta_ads', source: 'Facebook', role: 'job' },
    // no confirmed source: never in a ratio, even with full costs
    { id: 'U1', source: 'Thumbtack', role: 'won' },
    { id: 'U2', confirmedSource: 'not_a_source', source: 'Website', role: 'new' },
    // deleted / prospect never count
    { id: 'X1', confirmedSource: 'thumbtack_paid', role: 'won', deleted: true },
    { id: 'X2', confirmedSource: 'thumbtack_paid', role: 'won', isProspect: true },
  ];
  const collected = { T1: 1000000, T2: 1000000, R1: 800000, G1: 1500000, M1: 500000, U1: 900000, X1: 999999 };
  const costs = {
    T1: [sub(350000), mat(150000)],               // profit $5,000
    T2: [sub(400000), mat(200000)],               // profit $4,000
    R1: [sub(300000), mat(100000)],               // profit $4,000
    G1: [mat(300000)],                            // no crew cost
    M1: [sub(200000), mat(100000)],
    U1: [sub(300000), mat(100000)],
  };
  const spend = { '2026-10': { thumbtack: 100000, angi: 50000, facebook: 40000 }, '2026-11': { thumbtack: 50000, homeadvisor: 10000 } };
  const sb = board(leads, collected, costs, spend);
  const tt = rowOf(sb, 'thumbtack_paid');
  ok('Thumbtack row: 3 leads, 3 appointments (two sales and a lost lead that was seen), 2 sales', tt.leads === 3 && tt.appointments === 3 && tt.sales === 2, JSON.stringify(tt));
  ok('Thumbtack spend is its own spend key, both months: $1,500', tt.spendCents === 150000);
  ok('CAC = spend / sales = $750', tt.cacCents === 75000);
  ok('gross profit $9,000 on $20,000 collected: GM 45.0%, under target', tt.grossProfitCents === 900000 && tt.gmPct === 45 && tt.gmBand === 'under');
  ok('profit ROI = $4,500 per job / $750 CAC = 6.0 : 1, green', tt.roi === 6 && tt.roiBand === 'green', tt.roi + ' ' + tt.roiBand);
  const ref = rowOf(sb, 'referral');
  ok('the confirmed referral counts under Referral, not Thumbtack (same channel)', ref && ref.sales === 1 && ref.grossProfitCents === 400000);
  ok('a referral with no spend entered: no ratio, "no_spend" (never infinite)', ref.spendCents === null && ref.cacCents === null && ref.roi === null && ref.roiStatus === 'no_spend');
  const angi = rowOf(sb, 'angi_homeadvisor');
  ok('Angi / HomeAdvisor spend adds both entered keys: $600', angi.spendCents === 60000);
  ok('Angi\'s only sale has no crew cost: costs missing, out of GM % and the ratio', angi.costsMissing === 1 && angi.counted === 0 && angi.gmPct === null && angi.roi === null && angi.roiStatus === 'costs_missing');
  ok('...and its CAC still shows (spend / sales)', angi.cacCents === 60000);
  const meta = rowOf(sb, 'meta_ads');
  ok('a sale still in production is "not finished": no ratio yet', meta.open === 1 && meta.roi === null && meta.roiStatus === 'no_finished_jobs');
  ok('unconfirmed leads are their own row, outside the source rows', !rowOf(sb, 'unconfirmed') && sb.unconfirmed && sb.unconfirmed.leads === 2 && sb.unconfirmed.sales === 1);
  ok('...never in a ratio, labelled "Source unconfirmed"', sb.unconfirmed.roi === null && sb.unconfirmed.roiStatus === 'source_unconfirmed' && sb.unconfirmed.label === 'Source unconfirmed' && sb.unconfirmed.spendCents === null);
  ok('an unknown stored key is unconfirmed too', sb.jobs.every((j) => j.lead.id !== 'U2'));
  ok('deleted and prospect leads never count', sb.totals.leads === 8, String(sb.totals.leads));
  ok('totals: 4 jobs with full costs (unconfirmed included in GM %, not in any ratio), 1 costs missing', sb.totals.counted === 4 && sb.totals.costsMissing === 1 && sb.totals.grossProfitCents === 900000 + 400000 + 500000);
  ok('job list: costs missing first, the missing cost named', sb.jobs[0].lead.id === 'G1' && sb.jobs[0].status === 'costs_missing' && sb.jobs[0].missingText === 'crew / sub labor');
  const legacy = board([{ id: 'Y1', confirmedSource: 'yelp', role: 'won' }], { Y1: 100 }, { Y1: [sub(10), mat(10)] }, null);
  ok('a legacy stored key reads as the source it folds into (lead-source-fixer sourceOf)', legacy.rows.length === 1 && legacy.rows[0].key === F.sourceOf('yelp'));
  const spendOnly = board([], {}, {}, { '2026-11': { nextdoor: 20000 } });
  ok('a source with spend and no leads still gets a row: "no sales yet"', rowOf(spendOnly, 'nextdoor') && rowOf(spendOnly, 'nextdoor').roiStatus === 'no_sales');
}

console.log('\n7. the 2:1 / 3:1 lines through the whole scoreboard');
{
  const one = (gpCents) => {
    const sb = board([{ id: 'A1', confirmedSource: 'thumbtack_paid', role: 'won' }], { A1: 1000000 },
      { A1: [sub(1000000 - gpCents - 100000), mat(100000)] }, { '2026-11': { thumbtack: 100000 } });
    return rowOf(sb, 'thumbtack_paid');
  };
  ok('profit $2,000 on a $1,000 CAC: exactly 2.0, yellow', one(200000).roi === 2 && one(200000).roiBand === 'yellow');
  ok('profit $3,000 on a $1,000 CAC: exactly 3.0, green', one(300000).roi === 3 && one(300000).roiBand === 'green');
  ok('profit $1,999.99: red', one(199999).roiBand === 'red');
}

console.log('\n8. a time range: leads by when they came in, spend by month');
{
  const D = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
  const leads = [
    { id: 'A1', confirmedSource: 'thumbtack_paid', role: 'won', createdAt: D(2026, 11, 3) },
    { id: 'A2', confirmedSource: 'thumbtack_paid', role: 'won', createdAt: D(2025, 2, 3) },
  ];
  const sb = board(leads, { A1: 500000, A2: 500000 }, { A1: [sub(100000), mat(100000)], A2: [sub(100000), mat(100000)] },
    { '2025-02': { thumbtack: 90000 }, '2026-11': { thumbtack: 30000 } }, F.rangeFor('l12', D(2026, 12, 16)));
  const r = rowOf(sb, 'thumbtack_paid');
  ok('only the lead inside the range and the spend inside it count', r.leads === 1 && r.sales === 1 && r.spendCents === 30000, JSON.stringify(r));
}

console.log('\n9. per-job cost entry covers every cost Joe\'s margin counts');
{
  const base = { addEventListener() {}, setTimeout, clearTimeout };
  const win = Object.assign({ console, NBDFlags: { enabled: () => false }, _userClaims: {}, _user: { uid: 'u1' }, document: { addEventListener() {} } }, base);
  win.window = win;
  vm.createContext(win);
  ['job-cost-audit-logic.js', 'job-cost-audit.js'].forEach((f) => vm.runInContext(fs.readFileSync(JS(f), 'utf8'), win, { filename: f }));
  const U = win.NBDJobCostAuditor;
  const keys = U.TYPES.map((t) => t.key);
  const rule4 = ['materials', 'sub_install', 'dumpster', 'permit', 'delivery', 'flashings', 'chimney_flashing', 'ice_water', 'steep_story_layer'];
  ok('a cost line for materials, crew / sub labor, dumpster, permit, delivery, flashings, chimney flashing, extra ice and water, steep / story / layer', rule4.every((k) => keys.indexOf(k) !== -1), keys.join());
  const ctx = { roster: [], jobIdFor: () => null };
  const built = (k, who) => U.buildCost({ typeKey: k, who: who || '', amount: '125.50' }, 'L1', ctx);
  const want = { materials: ['materials', 'materials'], delivery: ['other_direct', 'other'], flashings: ['materials', 'other'], chimney_flashing: ['other_direct', 'other'], ice_water: ['materials', 'other'], steep_story_layer: ['subcontractor', 'other'] };
  ok('each new line saves as a direct cost in an existing category and kind, labelled by its type', Object.keys(want).every((k) => {
    const f = built(k, 'Sample Crew').fields;
    return f && f.costType === 'direct' && f.category === want[k][0] && f.auditKind === want[k][1] && f.auditType === k && f.amountCents === 12550;
  }));
  ok('a steep / story / layer charge is paid to a crew: it asks who', !!built('steep_story_layer').error && !built('materials').error);
  ok('every kind used is one the rules already know', U.TYPES.every((t) => A.KINDS.indexOf(t.kind) !== -1));
}

console.log('\n10. owner-only, on Reports -> Lead Sources');
const flush = () => new Promise((r) => setTimeout(r, 20));
async function renderAs(owner) {
  const panel = { innerHTML: '', offsetParent: {} };
  const win = {
    db: {}, _user: { uid: 'u1' }, _userClaims: {},
    _leads: [
      { id: 'L1', source: 'Thumbtack', confirmedSource: 'thumbtack_paid', stage: 'closed', _stageRole: 'won', jobValue: 10000 },
      { id: 'L2', source: 'Website', stage: 'closed', _stageRole: 'won', jobValue: 8000 },
    ],
    collection: (d, c) => ({ c }), where: (f, op, v) => ({ f, v }), query: (c) => c,
    getDocs: async (q) => (q.c !== 'expenses' ? { docs: [] } : { docs: [
      { id: 'x1', data: () => ({ leadId: 'L1', costType: 'direct', category: 'materials', amountCents: 300000 }) },
      { id: 'x2', data: () => ({ leadId: 'L2', costType: 'direct', category: 'subcontractor', amountCents: 300000 }) },
      { id: 'x3', data: () => ({ leadId: 'L2', costType: 'direct', category: 'materials', amountCents: 100000 }) },
    ] }),
    NBDNumbersData: { isOwner: () => owner, loadSpend: async () => ({ months: { '2026-11': { thumbtack: 50000 } } }) },
    NBDRevenue: { cached: () => [], loadInvoices: async () => [], collectedByLead: () => ({ L1: 10000, L2: 8000 }) },
    NBDJobCostAudit: A, NBDLeadSourceFixer: { _pure: F },
  };
  win.window = win;
  const document = {
    addEventListener() {}, getElementById: (id) => (id === 'roiPanel' ? panel : null),
    querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {} }),
  };
  const sb = { window: win, document, console: { log() {}, warn() {}, error() {} }, setTimeout, Promise, Math, JSON, Date, Object, Number, String, Array, parseInt, isNaN };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(JS('numbers-logic.js'), 'utf8'), sb, { filename: 'numbers-logic.js' });
  vm.runInContext(fs.readFileSync(JS('lead-source-scoreboard.js'), 'utf8'), sb, { filename: 'lead-source-scoreboard.js' });
  vm.runInContext(fs.readFileSync(JS('lead-source-roi.js'), 'utf8'), sb, { filename: 'lead-source-roi.js' });
  win.LeadSourceROI.render('roiPanel');
  await flush(); await flush();
  return panel.innerHTML;
}
(async () => {
  const own = await renderAs(true);
  ok('the owner sees "Profit by confirmed source"', /Profit by confirmed source/.test(own));
  ok('...the job with no crew cost reads "Costs missing: crew / sub labor", not a margin', /Costs missing: crew \/ sub labor/.test(own));
  ok('...the unconfirmed lead is its own "Source unconfirmed" row', /Source unconfirmed/.test(own));
  ok('...the unconfirmed job with full costs shows its GM % (50.0%, target)', />50\.0%<\/span><div class="nb-dim nb-xs">target</.test(own));
  const rep = await renderAs(false);
  ok('anyone else sees no profit, margin or CAC', !/Profit by confirmed source|Gross profit|CAC|GM %/.test(rep) && /Lead/.test(rep));
  // Customer surfaces never load the scoreboard (dashboard.html is the rep / owner CRM).
  const pro = path.join(ROOT, 'docs', 'pro');
  const pages = fs.readdirSync(pro).filter((f) => /\.html$/.test(f) && f !== 'dashboard.html');
  const leaks = pages.filter((f) => /lead-source-roi\.js|lead-source-scoreboard\.js|sourceScoreboard/.test(fs.readFileSync(path.join(pro, f), 'utf8')));
  ok('no other Pro page (portal, estimate view, invoices...) loads the scoreboard', pages.length > 3 && leaks.length === 0, leaks.join());

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

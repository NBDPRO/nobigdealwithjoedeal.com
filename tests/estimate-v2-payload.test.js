/**
 * tests/estimate-v2-payload.test.js — V2 estimate payload builders.
 *
 * Covers the two pure payload builders extracted from docs/pro/js/estimate-v2-ui.js
 * (exposed via window.EstimateV2UI._test), and a persistence round-trip:
 *
 *   1. 2f — _buildEstimatePayload('single-quote', …) must produce a clean
 *      one-number PDF payload: tiers:false, tierList:null, lines:[] (so
 *      estimate.hbs suppresses the Scope table), correct headline total.
 *      Other formats keep their line items.
 *   2. 3A — _buildSavePayload(estimate, state) must persist materialMarkupPct
 *      + the O&P-ladder inputs + per-line material/labor splits, so a reopened
 *      insurance estimate can reconstruct B-8 retail pricing instead of
 *      silently defaulting markup to 0.25.
 *   3. Round-trip — feed the SAVED fields back through a reconstructor into
 *      estimate-finalization.formatInsuranceScope and assert the retail line
 *      totals + O&P ladder reconcile, with a NON-default 40% markup proving the
 *      persisted markup is honored (not the 0.25 fallback).
 *   4. Server render to the cent — the Retail Quote payload compiled through
 *      the REAL functions/print/templates/estimate.hbs with the REAL helpers
 *      out of functions/render-pdf.js: a $6,988.13 quote prints .13 on the
 *      Project Total, the Estimate tile and Tax (review of #1763). Needs
 *      functions/ deps (CI installs them before the manifest runner); it
 *      fails, not skips, without them.
 *
 * Run: node tests/estimate-v2-payload.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond) { if (cond) { passed++; } else { failed++; fails.push(name); console.log('  ✗ ' + name); } }

// ── Load estimate-v2-ui.js in a vm with a window shim + minimal stubs (the
//    payload builders are pure; the stubs only satisfy module load). ──
function loadV2UI() {
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/estimate-v2-ui.js'), 'utf8');
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  // The dashboard loads customer-estimate-rows.js before the builder: its
  // spreadCents puts the O&P into the line prices (Joe 2026-12-14).
  win.NBDCustomerEstimateRows = require(path.join(__dirname, '..', 'docs/pro/js/customer-estimate-rows.js'));
  const sandbox = {
    window: win,
    console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  };
  vm.runInNewContext(SRC, sandbox, { filename: 'estimate-v2-ui.js' });
  return { test: win.EstimateV2UI._test, win: win };
}

// ── Load estimate-finalization.js for the round-trip render. ──
function loadFin() {
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/estimate-finalization.js'), 'utf8');
  const win = { NBDCustomerEstimateRows: require('../docs/pro/js/customer-estimate-rows.js') }; win.window = win;
  vm.runInNewContext(SRC, { window: win, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Set }, { filename: 'estimate-finalization.js' });
  return win.EstimateFinalization;
}

const { test: T, win: V2WIN } = loadV2UI();

// A representative resolved estimate, self-consistent at a NON-default 40%
// material markup so the round-trip can prove the persisted markup is honored
// over the 0.25 default. Engine identities:
//   materialCost = Σ materialTotal = 1000 (line A) + 0 (line B) = 1000
//   laborCost    = Σ laborTotal    = 500  (line A) + 450 (line B) = 950
//   materialRetail   = materialCost × 1.40 = 1400
//   retailBeforeOHP  = materialRetail + laborCost = 1400 + 950 = 2350
//   overhead = profit = 10% × 2350 = 235 ; subtotal = 2350 + 235 + 235 = 2820
function estimateFixtureFixed() {
  return {
    method: 'line-item', tier: 'better', mode: 'insurance',
    context: { rawSqft: 2000, adjustedSqft: 2300, sq: 23, waste: 1.15, ridgeLf: 50, eaveLf: 100, hipLf: 0, pipes: 2 },
    lines: [
      { code: 'A', name: 'Architectural Shingles', category: 'roofing', quantity: 10, unit: 'SQ',
        materialCostPerUnit: 100, laborCostPerUnit: 50, materialTotal: 1000, laborTotal: 500, lineTotal: 1500, codeRefs: {} },
      { code: 'B', name: 'Tear-off', category: 'labor', quantity: 10, unit: 'SQ',
        materialCostPerUnit: 0, laborCostPerUnit: 45, materialTotal: 0, laborTotal: 450, lineTotal: 450, codeRefs: {} },
    ],
    materialCost: 1000, laborCost: 950, materialRetail: 1400,
    materialMarkupPct: 0.40, retailBeforeOHP: 2350,
    overhead: 235, overheadPct: 0.10, profit: 235, profitPct: 0.10,
    subtotal: 2820, tax: 0, taxRate: 0, total: 2820, minJobApplied: false,
    prices: null, priceMode: 'line-item', deposit: 0, internal: { margin: 1270 },
  };
}

function stateFixture() {
  return {
    estimateName: '', customer: { address: '1 Main St', name: 'Jane Homeowner' },
    claim: { carrier: 'State Farm', number: 'CLM-99', adjuster: 'Bob A.', dateOfLoss: '2026-04-01', deductible: 1000, acv: 14000, recoverableDepreciation: 4500, policyNumber: 'POL-7' },
    leadId: null, tier: 'better', jobMode: 'insurance', mode: 'line-item',
    measurements: { pitch: 6 },
  };
}

// ════════════════════════════════════════════════════════════════════
// 2f — single-quote payload
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — 2f single-quote (one number, no tiers, no line table)');
const est = estimateFixtureFixed();
const metaNoTiers = { customer: { name: 'Jane', address: '1 Main St' }, estimate: { date: '2026-06-08', number: 'EST-1' } };

const sq = T.buildEstimatePayload('single-quote', est, metaNoTiers);
ok('single-quote: tiers=false (no GBB block)', sq.tiers === false);
ok('single-quote: tierList=null', sq.tierList === null);
ok('single-quote: lines=[] (Scope table suppressed)', Array.isArray(sq.lines) && sq.lines.length === 0);
ok('single-quote: headline total preserved (2820)', sq.total === 2820);
ok('single-quote: cover/summary copy is single-quote flavored (no "three tiers")', !/three tiers|Good \/ Better \/ Best/i.test(JSON.stringify(sq.summary) + sq.coverSub));

// A non-single format keeps its line items (regression guard) — at RETAIL
// (money-math sweep 2026-07-18: the server-rendered proposal printed the
// internal COST basis with $0.00 unit prices), with the O&P spread into the
// line prices and no O&P row (Joe 2026-12-14: O&P is internal).
const ins = T.buildEstimatePayload('insurance-scope', est, metaNoTiers);
ok('insurance-scope: lines preserved (2 scope lines, no O&P row)', Array.isArray(ins.lines) && ins.lines.length === 2);
ok('insurance-scope: tiers=false (no meta.tiers)', ins.tiers === false);
ok('server lines: line A at retail w/ persisted 40% markup + its O&P share (1900 + 380, not cost 1500)',
  ins.lines[0].lineTotal === 2280 && ins.lines[0].unitPrice === 228);
ok('server lines: labor-only line B 450 + its 90 O&P share', ins.lines[1].lineTotal === 540);
ok('server lines: no O&P row prints',
  !ins.lines.some((l) => /Overhead/i.test(l.description)));
ok('server lines: Σ lineTotal == subtotal (2820)',
  Math.abs(ins.lines.reduce((s, l) => s + l.lineTotal, 0) - ins.subtotal) < 0.01);
ok('server lines: stats card counts scope lines (2)',
  (ins.stats.find(s => s.label === 'Line Items') || {}).value === '2');
// Per-SQ estimates: lines are the internal cost basis while subtotal/total are
// the selected TIER price — the payload must suppress the table entirely.
const perSqEst = Object.assign(estimateFixtureFixed(), { priceMode: 'per-sq' });
const perSq = T.buildEstimatePayload('retail-quote', perSqEst, metaNoTiers);
ok('per-sq retail-quote: lines suppressed (cost basis can never foot to tier price)',
  Array.isArray(perSq.lines) && perSq.lines.length === 0);

// R6: single-quote stays one-number even if meta.tiers is somehow populated —
// the format must always win (no GBB cards, no line table).
const metaWithTiers = { customer: { name: 'Jane', address: '1 Main St' }, estimate: { date: '2026-06-08', number: 'EST-1' },
  tiers: { good: { total: 15000 }, better: { total: 16500 }, best: { total: 18500 } } };
const sqT = T.buildEstimatePayload('single-quote', est, metaWithTiers);
ok('single-quote+meta.tiers: tiers still false (format wins)', sqT.tiers === false);
ok('single-quote+meta.tiers: tierList still null', sqT.tierList === null);
ok('single-quote+meta.tiers: lines still []', Array.isArray(sqT.lines) && sqT.lines.length === 0);
// And retail-quote WITH tiers still builds the GBB block (regression guard).
const rq = T.buildEstimatePayload('retail-quote', est, metaWithTiers);
ok('retail-quote+meta.tiers: tiers=true (GBB preserved)', rq.tiers === true && Array.isArray(rq.tierList) && rq.tierList.length === 3);

// Monthly payment in the server PDF payload (scope standard 2026-12-09, review 2026-12-10). Each tier card carries the
// line for ITS OWN total, worked out by the real helpers, and the disclaimer rides along once. Both are null until the
// company sets a real APR.
{
  const S = require(path.join(__dirname, '..', 'docs/pro/js/estimate-scope-standard.js'));
  const finWith = (profile) => {
    const w = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => profile, _brand: () => ({}), _isNbdBrandProfile: () => false };
    w.window = w;
    const ctx = vm.createContext(Object.assign(w, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
    ['estimate-scope-standard.js', 'estimate-finalization.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js', f), 'utf8'), ctx));
    return w.EstimateFinalization;
  };
  // 2026-12-17: the line is off unless the company turns it on and names its partner.
  const withApr = { financingTiers: [{ months: 60, apr: 9.99 }], showMonthlyPaymentLine: true, financePartner: 'Example Lending', estimateScope: { magneticSweepPasses: 3, changeOrderRates: { extraLayerPerSquareCents: 4500 } } };
  V2WIN.EstimateFinalization = finWith(withApr);
  const cashEst = Object.assign({}, est, { mode: 'cash' });   // never on an insurance quote (Joe, 2026-12-29)
  const pay = T.buildEstimatePayload('retail-quote', cashEst, metaWithTiers);
  const want = [15000, 16500, 18500].map((t) => S.financeLine(withApr, t));
  ok('payload: each tier card carries the payment for its own total', want.every(Boolean) && new Set(want).size === 3 && JSON.stringify(pay.tierList.map((t) => t.payLine)) === JSON.stringify(want));
  ok('payload: the $16,500 card reads $350.50 a month for 60 months at 9.99% APR', pay.tierList[1].payLine === 'As low as $350.50 a month for 60 months at 9.99% APR');
  ok('payload: the disclaimer rides along, naming the company\'s partner', pay.financeNote === S.monthlyNote(withApr) && /Example Lending/.test(pay.financeNote) && /Not an offer of credit\.$/.test(pay.financeNote) && pay.totalPayLine === null, pay.financeNote);
  // The scope block in the same payload is the company's own: its sweep count and its rate, and nothing it did not set.
  const sc = pay.scope || {};
  ok('payload: scope carries the company\'s sweep count and rate, the standard lists and no rate it did not set',
    (sc.included || []).some((l) => l.label === 'Magnetic nail sweeps' && l.text === 'The property is swept with a magnetic roller 3 times.')
    && /extra layer of existing roofing: \$45 per square/.test(sc.changeOrders || '') && !/fascia: \$|per sheet/.test(sc.changeOrders || '')
    && JSON.stringify(sc.notIncluded) === JSON.stringify(S.resolveNotIncluded({})) && /^Subject to confirmation/.test(sc.subjectToConfirmation || ''));
  V2WIN.EstimateFinalization = finWith({ financingTiers: [{ months: 60, apr: 0 }] });
  const off = T.buildEstimatePayload('retail-quote', est, metaWithTiers);
  ok('payload: no real APR means no payment line and no disclaimer', off.tierList.length === 3 && off.tierList.every((t) => t.payLine === null) && off.financeNote === null);
  delete V2WIN.EstimateFinalization;
}

// ════════════════════════════════════════════════════════════════════
// 3A — save payload persists markup + per-line splits + O&P ladder
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — 3A save persists markup + per-line splits');
const saved = T.buildSavePayload(est, stateFixture());
ok('save: materialMarkupPct persisted (0.40)', saved.materialMarkupPct === 0.40);
ok('save: retailBeforeOHP persisted', saved.retailBeforeOHP === 2350);
ok('save: overhead/profit + pcts persisted', saved.overhead === 235 && saved.overheadPct === 0.10 && saved.profit === 235 && saved.profitPct === 0.10);
ok('save: rows carry per-line materialTotal', saved.rows[0].materialTotal === 1000 && saved.rows[1].materialTotal === 0);
ok('save: rows carry per-line laborTotal', saved.rows[0].laborTotal === 500 && saved.rows[1].laborTotal === 450);
// rate/total are CUSTOMER-facing (portal, classic views, invoice items print
// them verbatim) → RETAIL at the persisted 40% markup, never the cost basis
// (money-math sweep 2026-07-18). Cost stays in the split fields above.
ok('save: rows keep classic shape (code/desc/qty/rate/total)', saved.rows[0].code === 'A' && /^\$/.test(saved.rows[0].rate) && saved.rows[0].total === 1900);
ok('save: row A rate/total at RETAIL (190/SQ, 1900 — not cost 150/1500)',
  saved.rows[0].rate === '$190.00' && saved.rows[0].total === 1900 && saved.rows[0].retailTotal === 1900);
ok('save: labor-only row B at 450 (labor margin comes via O&P)',
  saved.rows[1].rate === '$45.00' && saved.rows[1].total === 450 && saved.rows[1].retailTotal === 450);
ok('save: grandTotal = canonical total', saved.grandTotal === 2820);
// FU-1: insurance claim info persists (was dropped before → reopened scope
// showed "—" for carrier/deductible).
ok('save: claim persisted (carrier + deductible)', saved.claim && saved.claim.carrier === 'State Farm' && saved.claim.deductible === 1000);
ok('save: claim acv persisted', saved.claim && saved.claim.acv === 14000);
ok('save: claim recoverableDepreciation + policyNumber persisted', saved.claim && saved.claim.recoverableDepreciation === 4500 && saved.claim.policyNumber === 'POL-7');
// Edge cases: deductible 0 must survive (not be dropped/null'd); a fully-empty
// claim serializes to null (Firestore-safe, no NaN/undefined).
const savedZeroDed = T.buildSavePayload(est, Object.assign(stateFixture(), { claim: { carrier: 'X', deductible: 0 } }));
ok('save: deductible 0 survives (not coerced to null)', savedZeroDed.claim && savedZeroDed.claim.deductible === 0);
const savedEmptyClaim = T.buildSavePayload(est, Object.assign(stateFixture(), { claim: { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null } }));
ok('save: empty claim → null (no {} / undefined)', savedEmptyClaim.claim === null);
const savedNanDed = T.buildSavePayload(est, Object.assign(stateFixture(), { claim: { carrier: 'X', deductible: 'abc' } }));
ok('save: non-numeric deductible → null (never NaN)', savedNanDed.claim && savedNanDed.claim.deductible === null);

// ════════════════════════════════════════════════════════════════════
// 3B — _reconstructEstimateFromSaved: faithful for a 3A doc, null for pre-3A.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — 3B reconstruct from saved doc');
const reFrom3A = T.reconstructEstimateFromSaved(saved);
ok('3B: reconstructs a non-null estimate from a 3A doc', reFrom3A && Array.isArray(reFrom3A.lines));
ok('3B: markup preserved (0.40)', reFrom3A && reFrom3A.materialMarkupPct === 0.40);
ok('3B: per-line splits carried', reFrom3A && reFrom3A.lines[0].materialTotal === 1000 && reFrom3A.lines[0].laborTotal === 500);
// r.total now persists the RETAIL price (1900); the reconstructed line's
// lineTotal is the engine's COST invariant, rebuilt from the split (1500).
ok('3B: lineTotal rebuilt as COST from the split (1500, not retail 1900)',
  reFrom3A && reFrom3A.lines[0].lineTotal === 1500);
ok('3B: retailTotal carried for retail consumers (1900)',
  reFrom3A && reFrom3A.lines[0].retailTotal === 1900);
ok('3B: total = saved grandTotal (2820)', reFrom3A && reFrom3A.total === 2820);
ok('3B: context echoes saved measurements (for re-save)', reFrom3A && reFrom3A.context && reFrom3A.context.eaveLf === 100);
// BLK-2: internal-view reads top-level hardCost (= materialCost + laborCost).
ok('3B: hardCost present for internal-view (1950)', reFrom3A && reFrom3A.hardCost === 1950);
// N1: internal block normalized so marginPct.toFixed() can't throw.
ok('3B: internal.marginPct normalized to a number', reFrom3A && typeof reFrom3A.internal.marginPct === 'number');
// A pre-3A doc (old shape: rows have only code/desc/qty/rate/total, no markup)
// must return null so the caller falls back to a live re-resolve.
const preDoc = { id: 'old1', builder: 'v2', mode: 'insurance', tier: 'better', grandTotal: 5000,
  rows: [{ code: 'A', desc: 'X', qty: '10.00SQ', rate: '$150.00', total: 1500 }] };
ok('3B: pre-3A doc (no materialMarkupPct) → null (fall back to re-resolve)', T.reconstructEstimateFromSaved(preDoc) === null);

// ════════════════════════════════════════════════════════════════════
// 3B — rehydrateFromSaved populates state from a saved doc.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — 3B rehydrateFromSaved');
// Start from the real 3A save payload, then override the fields the rehydrate
// test pins (explicit values must WIN over `saved`).
const savedDoc = Object.assign({}, saved, { id: 'est_abc', builder: 'v2',
  raw: 2000, adj: 2300, sq: 23, wf: 1.15, pl: '8/12', ridge: 50, eave: 100, hip: 0, pipes: 2,
  mode: 'insurance', tier: 'better',
  owner: 'Jane Homeowner', addr: '1 Main St', leadId: 'lead_9', name: 'Jane estimate',
  rows: [{ code: 'RFG 240-GAF-HDZ', desc: 'GAF', total: 1500 }, { code: 'SVC RPT', desc: 'Report', total: 75, source: 'passthru' }] });
V2WIN._estimates = [savedDoc];
const okRehydrate = T.rehydrateFromSaved('est_abc');
const st = T.getState();
ok('3B rehydrate: returns true for a known id', okRehydrate === true);
ok('3B rehydrate: customer name from owner', st.customer.name === 'Jane Homeowner');
ok('3B rehydrate: address from addr', st.customer.address === '1 Main St');
ok('3B rehydrate: pitch parsed from "8/12" → 8', st.measurements.pitch === 8);
ok('3B rehydrate: rawSqft from raw', st.measurements.rawSqft === 2000);
ok('3B rehydrate: scope rebuilt from catalog rows (passthru/SVC excluded)', st.scope.length === 1 && st.scope[0].code === 'RFG 240-GAF-HDZ');
// BLK-1: pass-through fees must be repopulated (not zeroed) so an edit-after-
// reopen doesn't silently drop the $75 service line on the next save.
ok('3B rehydrate: passThru repopulated from SVC row ($75)', st.passThru.length === 1 && st.passThru[0].amount === 75 && st.passThru[0].code === 'SVC RPT');
ok('3B rehydrate: jobMode from mode (insurance)', st.jobMode === 'insurance');
// FU-1: claim restored on reopen (savedDoc inherits the claim from `saved`).
ok('3B rehydrate: claim restored (carrier State Farm, deductible 1000)', st.claim && st.claim.carrier === 'State Farm' && st.claim.deductible === 1000);
ok('3B rehydrate: _reopenedClean=true', st._reopenedClean === true);
ok('3B rehydrate: _editingEstimateId set (re-save updates same doc)', V2WIN._editingEstimateId === 'est_abc');
// effectiveEstimate: clean reopen → faithful replay; simulate an edit → falls
// back to live re-resolve (getCurrentEstimate → null here, no catalog stubbed).
const effClean = T.effectiveEstimate();
ok('3B effectiveEstimate: clean reopen replays saved (markup 0.40)', effClean && effClean.materialMarkupPct === 0.40);
st._reopenedClean = false;  // simulate an edit
ok('3B effectiveEstimate: after edit → re-resolve (no replay)', T.effectiveEstimate() === null);
st._reopenedClean = true;   // restore for later assertions
ok('3B rehydrate: unknown id → false', T.rehydrateFromSaved('nope') === false);

// ════════════════════════════════════════════════════════════════════
// reportSqft — the area a measurement report returned (stamped where the report enters the builder). The scope block says
// "(measured)" only while the estimate's area still equals it, so it has to survive save -> rehydrate (and old docs have none).
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — reportSqft (the report\'s own area) round-trips');
const rsEst = Object.assign(estimateFixtureFixed(), { context: Object.assign({}, estimateFixtureFixed().context, { rawSqft: 2850.4 }) });
const rsSaved = T.buildSavePayload(rsEst, Object.assign(stateFixture(), { measurements: { pitch: 6, rawSqft: 2850.4, reportSqft: 2850.4 } }));
ok('save: reportSqft persisted beside raw, whole square feet (2850.4 -> 2850)', rsSaved.raw === 2850 && rsSaved.reportSqft === 2850, JSON.stringify([rsSaved.raw, rsSaved.reportSqft]));
ok('save: no report stamp -> reportSqft 0 (never undefined, never NaN)', [undefined, null, 0, 'abc', NaN].every(v =>
  T.buildSavePayload(rsEst, Object.assign(stateFixture(), { measurements: { pitch: 6, rawSqft: 2850, reportSqft: v } })).reportSqft === 0)
  && T.buildSavePayload(rsEst, stateFixture()).reportSqft === 0);
const rsDoc = Object.assign({}, rsSaved, { id: 'est_rs', builder: 'v2' });
V2WIN._estimates = [rsDoc];
ok('rehydrate(report stamp): returns true', T.rehydrateFromSaved('est_rs') === true);
ok('rehydrate(report stamp): reportSqft restored beside rawSqft', T.getState().measurements.reportSqft === 2850 && T.getState().measurements.rawSqft === 2850, JSON.stringify(T.getState().measurements));
ok('a saved stamp that is junk restores as 0, not NaN', ['abc', null, undefined, NaN].every(v => {
  V2WIN._estimates = [Object.assign({}, rsDoc, { reportSqft: v })]; T.rehydrateFromSaved('est_rs'); return T.getState().measurements.reportSqft === 0; }));
V2WIN._estimates = [Object.assign({}, rsDoc)]; delete V2WIN._estimates[0].reportSqft;
T.rehydrateFromSaved('est_rs');
ok('rehydrate(doc saved before the stamp existed): reportSqft is 0, so nothing is called measured', T.getState().measurements.reportSqft === 0 && T.getState().measurements.rawSqft === 2850);
// A stamp left on the builder by an earlier estimate does not bleed into a reopened one.
T.getState().measurements.reportSqft = 4000;
V2WIN._estimates = [Object.assign({}, rsDoc, { reportSqft: 0 })];
T.rehydrateFromSaved('est_rs');
ok('rehydrate: an earlier estimate\'s stamp does not bleed into the reopened one', T.getState().measurements.reportSqft === 0);

// ════════════════════════════════════════════════════════════════════
// REGRESSION — complexity/add-on measurement block + county + per-line
// qty overrides must SURVIVE save→rehydrate. Before this fix the save
// payload dropped them and rehydrate reset them to defaults, so the FIRST
// edit after reopen silently changed the customer's price (the V2 recurrence
// of the classic "Edit-on-Classic corrupted totals" bug).
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — complexity/add-on + county + qty-override round-trip');
const cxState = Object.assign(stateFixture(), {
  county: 'boone-ky',
  scope: [{ code: 'A', overrides: { qty: 7 } }, { code: 'B', overrides: {} }],
  measurements: {
    pitch: 8, rawSqft: 3000, waste: 1.17, ridgeLf: 60, eaveLf: 120, hipLf: 10, pipes: 3,
    rakeLf: 90, valleyLf: 40, wallLf: 25, chimneys: 1, skylights: 2, stories: 2,
    tearOffLayers: 2, deckReplacePct: 0.30, cutUpRoof: true,
    hasChimneyFlash: true, hasSkylightFlash: true, valleyMetalLf: 40, guttersLf: 150,
    accessLevel: 'difficult',
  },
});
const cxSaved = T.buildSavePayload(estimateFixtureFixed(), cxState);
ok('save: county persisted (boone-ky)', cxSaved.county === 'boone-ky');
ok('save: stories persisted (2)', cxSaved.stories === 2);
ok('save: accessLevel persisted (difficult)', cxSaved.accessLevel === 'difficult');
ok('save: cutUpRoof persisted (true)', cxSaved.cutUpRoof === true);
ok('save: tearOffLayers persisted (2)', cxSaved.tearOffLayers === 2);
ok('save: deckReplacePct persisted (0.30)', cxSaved.deckReplacePct === 0.30);
ok('save: rake/valley/wall LF persisted', cxSaved.rakeLf === 90 && cxSaved.valleyLf === 40 && cxSaved.wallLf === 25);
ok('save: chimneys/skylights persisted', cxSaved.chimneys === 1 && cxSaved.skylights === 2);
ok('save: flashing flags persisted', cxSaved.hasChimneyFlash === true && cxSaved.hasSkylightFlash === true);
ok('save: valleyMetalLf/guttersLf persisted', cxSaved.valleyMetalLf === 40 && cxSaved.guttersLf === 150);
ok('save: per-line qty override persisted on row A (7)', (cxSaved.rows.find(r => r.code === 'A') || {}).qtyOverride === 7);
ok('save: row B with no override → null', (cxSaved.rows.find(r => r.code === 'B') || {}).qtyOverride === null);

const cxDoc = Object.assign({}, cxSaved, { id: 'est_cx', builder: 'v2' });
V2WIN._estimates = [cxDoc];
ok('rehydrate(cx): returns true', T.rehydrateFromSaved('est_cx') === true);
const cxSt = T.getState();
ok('rehydrate: county restored (not default)', cxSt.county === 'boone-ky');
ok('rehydrate: stories restored (2, not reset to 1)', cxSt.measurements.stories === 2);
ok('rehydrate: accessLevel restored (difficult, not standard)', cxSt.measurements.accessLevel === 'difficult');
ok('rehydrate: cutUpRoof restored (true, not false)', cxSt.measurements.cutUpRoof === true);
ok('rehydrate: tearOffLayers restored (2, not 1)', cxSt.measurements.tearOffLayers === 2);
ok('rehydrate: deckReplacePct restored (0.30, not 0.15)', cxSt.measurements.deckReplacePct === 0.30);
ok('rehydrate: rake/valley/wall LF restored', cxSt.measurements.rakeLf === 90 && cxSt.measurements.valleyLf === 40 && cxSt.measurements.wallLf === 25);
ok('rehydrate: chimneys/skylights restored', cxSt.measurements.chimneys === 1 && cxSt.measurements.skylights === 2);
ok('rehydrate: flashing flags restored', cxSt.measurements.hasChimneyFlash === true && cxSt.measurements.hasSkylightFlash === true);
ok('rehydrate: valleyMetal/gutters restored', cxSt.measurements.valleyMetalLf === 40 && cxSt.measurements.guttersLf === 150);
ok('rehydrate: per-line qty override restored on A (7)', ((cxSt.scope.find(s => s.code === 'A') || {}).overrides || {}).qty === 7);
ok('rehydrate: row B keeps empty overrides', !!cxSt.scope.find(s => s.code === 'B') && Object.keys(cxSt.scope.find(s => s.code === 'B').overrides).length === 0);

// Backward-compat: an OLD doc lacking the block rehydrates to safe defaults
// (graceful — no NaN, no crash) rather than corrupting.
const oldDoc = { id: 'est_old', builder: 'v2', mode: 'insurance', tier: 'better', grandTotal: 5000,
  raw: 2000, pl: '6/12', rows: [{ code: 'A', desc: 'X', total: 1500 }] };
V2WIN._estimates = [oldDoc];
T.rehydrateFromSaved('est_old');
const oldSt = T.getState();
ok('rehydrate(old doc): stories defaults to 1', oldSt.measurements.stories === 1);
ok('rehydrate(old doc): cutUpRoof defaults to false', oldSt.measurements.cutUpRoof === false);
ok('rehydrate(old doc): accessLevel defaults to standard', oldSt.measurements.accessLevel === 'standard');
ok('rehydrate(old doc): deckReplacePct defaults to 0.15', oldSt.measurements.deckReplacePct === 0.15);

// ════════════════════════════════════════════════════════════════════
// Phone audit 2026-09-25 (estimate#8) — the customer's phone + email must
// survive save → reopen. The payload carried only owner/addr and rehydrate
// hard-coded phone:'' / email:'', so a reopened estimate's Retail Quote
// printed "—" for both and Send for Signature refused for want of an email.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — customer phone + email survive save → reopen (estimate#8)');
{
  const contactState = Object.assign(stateFixture(), {
    customer: { address: '1 Main St', name: 'Jane Homeowner', email: ' jane@example.com ', phone: '(513) 555-0199', leadId: 'lead_c' },
  });
  const cSaved = T.buildSavePayload(estimateFixtureFixed(), contactState);
  ok('save: customerEmail persisted (trimmed)', cSaved.customerEmail === 'jane@example.com');
  ok('save: customerPhone persisted', cSaved.customerPhone === '(513) 555-0199');
  const blankSaved = T.buildSavePayload(estimateFixtureFixed(), stateFixture());
  ok('save: no contact on state → empty strings, never undefined (Firestore-safe)',
    blankSaved.customerEmail === '' && blankSaved.customerPhone === '');

  V2WIN._leads = [];
  V2WIN._estimates = [Object.assign({}, cSaved, { id: 'est_contact', builder: 'v2' })];
  ok('rehydrate(contact): returns true', T.rehydrateFromSaved('est_contact') === true);
  const cSt = T.getState();
  ok('rehydrate: email restored from the doc', cSt.customer.email === 'jane@example.com');
  ok('rehydrate: phone restored from the doc', cSt.customer.phone === '(513) 555-0199');
  // sendForSignature's lead-prefill fallback and the deal-room link both key
  // on state.customer.leadId — rehydrate only ever set state.leadId.
  ok('rehydrate: state.customer.leadId set from the doc', cSt.customer.leadId === 'lead_c');

  // A doc saved BEFORE the contact was persisted falls back to its lead.
  const legacy = Object.assign({}, cSaved, { id: 'est_contact_old', builder: 'v2', leadId: 'lead_old' });
  delete legacy.customerEmail; delete legacy.customerPhone;
  V2WIN._leads = [{ id: 'lead_old', email: 'old@example.com', phone: '513-555-0100' }];
  V2WIN._estimates = [legacy];
  T.rehydrateFromSaved('est_contact_old');
  const lSt = T.getState();
  ok('rehydrate(legacy doc): email falls back to the linked lead', lSt.customer.email === 'old@example.com');
  ok('rehydrate(legacy doc): phone falls back to the linked lead', lSt.customer.phone === '513-555-0100');
  // The doc's own value wins over the lead's (the estimate is the snapshot).
  V2WIN._leads = [{ id: 'lead_c', email: 'changed@example.com', phone: '000' }];
  V2WIN._estimates = [Object.assign({}, cSaved, { id: 'est_contact2', builder: 'v2' })];
  T.rehydrateFromSaved('est_contact2');
  ok('rehydrate: the saved contact wins over the lead\'s current one', T.getState().customer.email === 'jane@example.com');
  V2WIN._leads = undefined;
}

// ════════════════════════════════════════════════════════════════════
// Round-trip — production reconstruct → render → reconcile + markup honored.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — persistence round-trip reconciles formatInsuranceScope');
const fin = loadFin();
const reEst = T.reconstructEstimateFromSaved(saved);
const reMeta = { customer: { name: 'Jane', address: '1 Main St' }, claim: {}, estimate: { date: '2026-06-08', number: null } };
let html = '';
try { html = fin.formatEstimate(reEst, 'insurance-scope', reMeta).html || ''; } catch (e) { html = 'ERR:' + e.message; }
// Line A retail at 40%: 1000×1.40 + 500 = 1,900; line B: 450; together 2,350 = retailBeforeOHP. The itemized copy
// carries the 470 of overhead and profit in the line prices by share (2026-12-31, J-146): A 2,280, B 540.
ok('round-trip: line A uses persisted 40% markup, with overhead and profit in it ($2,280.00)', /2,280\.00/.test(html), html.slice(0, 200));
ok('round-trip: NOT the 0.25-default ($1,750.00 and its share absent)', !/1,750\.00|2,1\d\d\.\d\d/.test(html));
ok('round-trip: line B $540.00, and no Overhead or Profit row', /540\.00/.test(html) && !/Overhead|Profit/.test(html));
ok('round-trip: Line Item Total = Subtotal = $2,820.00', (html.match(/2,820\.00/g) || []).length >= 2);

// ════════════════════════════════════════════════════════════════════
// minJobApplied round-trip (2026-09-14) — reopening a floored small-repair
// estimate must not silently drop the "Minimum Job Charge Adjustment" row.
// Before this fix, _reconstructEstimateFromSaved hardcoded minJobApplied:
// false regardless of what the estimate actually was, because
// _buildSavePayload never persisted the flag in the first place — a saved
// doc had nowhere to read it FROM.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — minJobApplied persists through save + reopen');
{
  ok('control: the baseline fixture is NOT min-job-floored',
    est.minJobApplied === false && saved.minJobApplied === false && reEst.minJobApplied === false);

  const flooredEst = Object.assign({}, est, { minJobApplied: true });
  const flooredSaved = T.buildSavePayload(flooredEst, stateFixture());
  ok('_buildSavePayload persists minJobApplied:true on the saved doc',
    flooredSaved.minJobApplied === true);

  const flooredReconstructed = T.reconstructEstimateFromSaved(flooredSaved);
  ok('_reconstructEstimateFromSaved reads minJobApplied:true back from the doc (not hardcoded false)',
    flooredReconstructed.minJobApplied === true);

  // A doc saved before this field existed carries no minJobApplied key at
  // all — must degrade to false (its old, only-ever behavior), not throw
  // and not accidentally read as true.
  const legacyDoc = Object.assign({}, saved);
  delete legacyDoc.minJobApplied;
  const legacyReconstructed = T.reconstructEstimateFromSaved(legacyDoc);
  ok('a pre-existing saved doc with no minJobApplied key reconstructs to false (no regression)',
    legacyReconstructed.minJobApplied === false);
}

// ════════════════════════════════════════════════════════════════════
// Server render to the cent (review of #1763, 2026-09-25). An upgraded Job
// Template quote adds its upgrades and their exact tax on top of a
// $25-rounded base, so its total has cents. render-pdf.js's `money` helper
// rounded every figure to the dollar, so when the server render succeeded
// the Retail Quote DOWNLOADED as $6,988 (Project Total, Subtotal, Tax) while
// the screen showed $6,988.13 — and the Estimate tile was rounded client-side
// in the payload too. Rendered through the real template and real helpers:
// asserting the printed HTML, not the helper's source.
// ════════════════════════════════════════════════════════════════════
console.log('\nV2 PAYLOAD — the server-rendered Retail Quote prints its cents');
{
  const ROOT = path.join(__dirname, '..');
  const Handlebars = require(path.join(ROOT, 'functions/node_modules/handlebars'));
  const R = require(path.join(ROOT, 'functions/render-pdf.js'));
  R._registerPartialsOnce();
  R._registerHelpersOnce();
  const tpl = Handlebars.compile(fs.readFileSync(path.join(ROOT, 'functions/print/templates/estimate.hbs'), 'utf8'));

  // A cash gutter job with an upgrade line: 4,687.50 + 1,812.50 = 6,500.00
  // subtotal, + 488.13 tax = 6,988.13.
  const upgEst = {
    method: 'line-item', tier: 'better', mode: 'retail', priceMode: 'line-item',
    lines: [
      { code: 'GUT K5', name: 'Seamless 5" K-style gutter', category: 'gutters', quantity: 150, unit: 'LF', retailTotal: 4687.50 },
      { code: 'UPG LG-AR', name: 'Upgrade — Alu-Rex gutter guard', category: 'Upgrades', quantity: 145, unit: 'LF', retailTotal: 1812.50 },
    ],
    overhead: 0, profit: 0, subtotal: 6500, tax: 488.13, taxRate: 0.0751, total: 6988.13,
  };
  const rqC = T.buildEstimatePayload('retail-quote', upgEst, metaNoTiers);
  ok('fixture: the Retail Quote payload carries 6988.13 / 6500 / 488.13',
    rqC.total === 6988.13 && rqC.subtotal === 6500 && rqC.tax === 488.13 && rqC.lines.length === 2);
  ok('payload: the Estimate tile is pre-formatted to the cent ($6,988.13)',
    (rqC.stats.find((s) => s.label === 'Estimate') || {}).value === '$6,988.13');

  const html = tpl(Object.assign({ company: { footerName: 'NBD Co', seal: 'Estimate' } }, rqC));
  const tileM = /<div class="stat-label">Estimate<\/div>\s*<div class="stat-value">([^<]*)</.exec(html);
  const totalM = /<div class="total-amount">([^<]*)</.exec(html);
  const subM = /Subtotal<\/td>\s*<td class="num money">([^<]*)</.exec(html);
  const taxM = /Tax<\/td>\s*<td class="num money">([^<]*)</.exec(html);
  ok('rendered: Project Total prints $6,988.13 (got ' + (totalM && totalM[1]) + ')', !!totalM && totalM[1] === '$6,988.13');
  ok('rendered: the Estimate tile prints $6,988.13 (got ' + (tileM && tileM[1]) + ')', !!tileM && tileM[1] === '$6,988.13');
  ok('rendered: Tax prints $488.13 (got ' + (taxM && taxM[1]) + ')', !!taxM && taxM[1] === '$488.13');
  ok('rendered: a whole-dollar Subtotal keeps the house style, $6,500 (got ' + (subM && subM[1]) + ')', !!subM && subM[1] === '$6,500');
  // The photos picked on the estimate reach the downloaded PDF too, not only the screen (2026-12-22).
  const picked = T.buildEstimatePayload('retail-quote', upgEst, Object.assign({}, metaNoTiers, { photos: [{ id: 'a', url: 'https://photos.example/a.jpg?x=1&y="><b>' }, { id: 'b', url: 'javascript:alert(1)' }, null] }));
  const pickedTree = require('./lib/src-kit').parseTags('<div>' + tpl(Object.assign({ company: { footerName: 'NBD Co', seal: 'Estimate' } }, picked)) + '</div>');
  ok('rendered: a picked photo prints once, its address stays an address, and a bad one is dropped',
    pickedTree.$$('.est-photos img').length === 1 && pickedTree.$$('.est-photos b').length === 0);
  ok('rendered: no photos picked, no photo section', html.indexOf('est-photos') === -1 && html.indexOf('Photo Documentation') === -1);
  // The Customer Total copy lists the work by name (Joe, 2026-12-09): no unit price and no line total on it.
  // The cents rule for a unit price is checked on the itemized server copy (the Internal View) instead.
  const rqCells = require('./lib/src-kit').parseTags('<div>' + html + '</div>').$$('table.estimate-lines tbody td').map((c) => c.text.replace(/\s+/g, ' ').trim());
  ok('rendered: the Customer Total copy names each line and prints no unit price and no line total (got ' + rqCells.join(' | ') + ')',
    rqC.linePricing !== true && rqC.lines.every((l) => !('unitPrice' in l) && !('lineTotal' in l) && !('quantity' in l))
      && rqCells.length === 2 && rqCells[1].indexOf('Upgrade — Alu-Rex gutter guard') === 0 && !rqCells.some((t) => t.indexOf('$') > -1));
  const ivC = T.buildEstimatePayload('internal-view', upgEst, metaNoTiers);
  const ivHtml = tpl(Object.assign({ company: { footerName: 'NBD Co', seal: 'Estimate' } }, ivC));
  ok('rendered: a per-LF unit price with cents prints them ($12.50, not $13)',
    ivC.linePricing === true && /<td class="num money">\$12\.50<\/td>/.test(ivHtml) && /<strong>\$1,812\.50<\/strong>/.test(ivHtml));
  ok('rendered: no figure anywhere prints the dollar-rounded $6,988', !/\$6,988(?!\.13)/.test(html));

  // The helper is shared by the contract, invoice, change order, receipt and
  // inspection templates: same rule, and a non-number still prints a dash.
  const money = Handlebars.helpers.money;
  ok('money helper: cents when present, whole dollars when whole, a dash for a non-number',
    money(6988.13) === '$6,988.13' && money(5241.1) === '$5,241.10' && money(6988) === '$6,988'
      && money(0) === '$0' && money(0.1 + 0.2) === '$0.30' && money(undefined) === '—' && money('abc') === '—');
  const contractHtml = Handlebars.compile(fs.readFileSync(path.join(ROOT, 'functions/print/templates/contract.hbs'), 'utf8'))({
    company: { footerName: 'NBD Co' }, preparedFor: { name: 'Jane' }, preparedBy: { name: 'Joe' },
    contractPrice: 6988.13, paymentSchedule: [{ label: 'Deposit', amount: 1747.03 }, { label: 'Balance', amount: 5241.10 }],
  });
  ok('contract: the price and schedule print to the cent',
    /<div class="total-amount">\$6,988\.13<\/div>/.test(contractHtml) && /\$1,747\.03/.test(contractHtml) && /\$5,241\.10/.test(contractHtml));
}

console.log('\n──────────────────────────────────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
process.exit(0);

/**
 * tests/measure-format-2026-12-29.test.js: one measurement shape, reuse within
 * 15 meters, a garage's own waste, and the side a slope faces (switch
 * measureOneFormat, off).
 *
 *   1. every source goes through one shape and the builder gets the numbers it
 *      gets today, to the last digit; the source is saved with the estimate;
 *   2. each slope says north, east, south or west, or nothing;
 *   3. the server reuses a report from within 15 meters only when asked, never
 *      across companies, a different house number, or 90 days; "measure again"
 *      orders a new one; not asked, nothing changes;
 *   4. a garage's own waste: with none typed every number is as before; typed,
 *      the package, the lines, the saved rows and the reopened estimate agree;
 *   5. who changed a waste percent, when, from what to what.
 *
 * Every figure is made up. Run: node tests/measure-format-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const F = require('../docs/pro/js/measure-format.js');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tick = () => new Promise((r) => setImmediate(r));
const DAY = 86400000;

function flagged(platform) {
  const W = world(platform); const st = { on: false, loads: [] };
  W.NBDFlags = { enabled: (n) => st.on && n === 'measureOneFormat' };
  W.ScriptLoader = { load: async (u) => { st.loads.push(u); if (/measure-format/.test(u)) W.NBDMeasureFormat = F; } };
  return { W, st };
}

(async () => {
  console.log('\n1. One shape, the same numbers');
  {
    const { W, st } = flagged(true), V = W.EstimateV2UI, T = V._test, S = T.getState();
    S.jobMode = 'cash'; V.loadPreset('standard-reroof');
    const start = JSON.stringify(S.measurements);
    // Runs one apply from the same starting numbers, switch off then on.
    const twice = (fn) => [false, true].map((on) => {
      st.on = on; W.NBDMeasureFormat = on ? F : undefined;
      S.measurements = JSON.parse(start); fn();
      const m = Object.assign({}, S.measurements), src = m.src; delete m.src;
      return { m, src, total: T.effectiveEstimate().total };
    });
    const some = (list, i) => list[i % list.length];
    let bad = null, n = 0;
    for (let i = 0; i < 400 && !bad; i++) {
      const raw = { rawSqft: some([2000, 0, null, 1850.4, '2200'], i), pitch: some(['8/12', '4:6', 5, '0/12', null, '19/12', 'flat'], i), stories: some([null, 2, 5, 1, 0], i >> 1),
        ridge: some([40, 0, undefined], i), ridgeLf: some([null, 33], i), eaveLf: some([120.5, null, '90'], i), hip: some([undefined, 12], i), valleyLf: some([0, 18, null], i), rakeLf: some([60, null], i), wastePct: 14 };
      const [a, b] = twice(() => T.applyMeasurementResult(raw, { provider: 'solar', passThruEligible: false }));
      n++; if (!same(a.m, b.m) || a.total !== b.total) bad = [raw, a, b];
    }
    ok('a provider’s report: ' + n + ' shapes, no number and no total moves', !bad, bad);
    bad = null;
    for (let i = 0; i < 200 && !bad; i++) {
      const imp = { rawSqft: some([2100, 1999.5], i), pitch: some([3, 7, 16], i), ridgeLf: 40, eaveLf: some([0, 133], i), hipLf: 12, valleyLf: some([0, 9.4], i), rakeLf: 61, wallLf: some([0, 22], i), guttersLf: some([0, 140], i) };
      if (i % 3 === 0) Object.assign(imp, { reportSqft: imp.rawSqft, reportWaste: some([1.22, 1.07, 1.6], i) }); else if (i % 3 === 1) Object.assign(imp, { pipes: 3, chimneys: 0 });
      const [a, b] = twice(() => V.applyImportedMeasurements(imp));
      if (!same(a.m, b.m) || a.total !== b.total) bad = [imp, a, b];
    }
    ok('a drawing or a report PDF: the same', !bad, bad);

    const src = (fn) => { fn(); return S.measurements.src; };
    st.on = true; W.NBDMeasureFormat = F; S.measurements = JSON.parse(start);
    const when = Date.UTC(2026, 11, 3, 15);
    ok('the source and its own date: provider', same([F.from('provider', { rawSqft: 1 }, { provider: 'instantroofer', reusedAtMs: when })].map((p) => [p.source, p.at]), [['instantroofer', when]]) && F.from('provider', { source: 'google-solar', solarCachedAtMs: when }, {}).at === when);
    ok('a PDF and a drawing are told apart', src(() => V.applyImportedMeasurements({ rawSqft: 10, reportSqft: 10 })).source === 'pdf' && src(() => V.applyImportedMeasurements({ rawSqft: 10 })).source === 'drawing');
    S.measurements = JSON.parse(start); V.updateMeasurement('rawSqft', 1900);
    ok('typed by hand says so', S.measurements.src && S.measurements.src.source === 'hand', S.measurements.src);
    V.applyImportedMeasurements({ rawSqft: 2100, pitch: 6, ridgeLf: 40 });
    const saved = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), S)));
    ok('saved with the estimate', saved.measureSource && saved.measureSource.source === 'drawing' && saved.measureSource.roofSqft === 2100, saved.measureSource);
    saved.id = 'E1'; W._estimates = [saved]; T.rehydrateFromSaved('E1');
    ok('and still there when it is reopened', S.measurements.src && S.measurements.src.source === 'drawing');
    const back = F.fromSaved(saved);
    ok('a saved estimate reads as the same shape', back.source === 'drawing' && back.roofSqft === 2100 && back.pitch === 6 && back.ridgeLf === 40, back);
    const old = Object.assign({}, saved); delete old.measureSource; old.id = 'E0'; W._estimates = [old];
    ok('one saved before says it does not know, with its own numbers', F.fromSaved(old).source === 'unknown' && F.fromSaved(old).roofSqft === 2100 && F.describe(F.fromSaved(old)) === '');
    st.on = false; T.rehydrateFromSaved('E0');
    const again = T.buildSavePayload(T.effectiveEstimate(), S);
    ok('switch off: an old estimate reopens and saves with no new field, at its own total', !('measureSource' in again) && again.grandTotal === old.grandTotal, [again.grandTotal, old.grandTotal]);
    st.on = true; T.rehydrateFromSaved('E0'); V.updateMeasurement('pitch', 7);
    ok('typing on an old estimate never claims all of it was typed', !S.measurements.src);
    st.on = false; st.loads.length = 0;
    V.applyImportedMeasurements({ rawSqft: 2100 }); T.applyMeasurementResult({ rawSqft: 2100 }, {}); V.updateMeasurement('rawSqft', 5);
    ok('switch off: the file is never fetched', !st.loads.some((u) => /measure-format/.test(u)), st.loads);
    ok('the step builder shows the source line on its Measure step (it hides any row it does not list)', /\['#v2measureSource', 'measure'\]/.test(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-v3-wizard.js'), 'utf8')));
    ok('and nothing loads it at start-up', !/measure-format/.test(['docs/pro/dashboard.html', 'docs/pro/customer.html', 'docs/pro/js/script-loader.js', 'docs/pro/js/dark-features.js'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('')));
    // The file is not there yet when a drawing lands: the numbers do not wait, the source follows.
    const L = flagged(true); L.st.on = true;
    L.W.EstimateV2UI.applyImportedMeasurements({ rawSqft: 2100, pitch: 6 });
    const ls = L.W.EstimateV2UI._test.getState().measurements, first = ls.rawSqft; await tick(); await tick();
    ok('a drawing that lands before the file does keeps its numbers, then gets its source', first === 2100 && ls.src && ls.src.source === 'drawing', ls.src);
  }

  console.log('\n2. The side a slope faces');
  const facing = [[0, 'North'], [44, 'North'], [46, 'East'], [180, 'South'], [270, 'West'], [316, 'North'], [-90, 'West']].filter(([d, w]) => F.facing({ azimuthDegrees: d, pitchDegrees: 20 }) !== w);
  ok('degrees to a side', !facing.length, facing);
  ok('a compass letter works; none, or a flat roof, stays blank', F.facing({ direction: 'S' }) === 'South' && F.facing({ sqft: 5 }) === '' && F.facing({ direction: null }) === '' && F.facing({ azimuthDegrees: 90, pitchDegrees: 0.4 }) === '' && F.facing({ direction: 'E', pitch: '0/12' }) === '');
  const sol = F.from('provider', { rawSqft: 1000, segments: [{ sqft: 400, pitch: '6/12', azimuthDegrees: 182, pitchDegrees: 26 }, { sqft: 600, pitch: '6/12', azimuthDegrees: 2, pitchDegrees: 26 }, { sqft: 50, pitch: '2/12' }] }, { provider: 'solar' });
  ok('on the screen, biggest first', same(F.slopeLines(sol), ['North slope: 600 sq ft, 6/12', 'South slope: 400 sq ft, 6/12', 'Slope: 50 sq ft, 2/12']), F.slopeLines(sol));
  ok('a drawing gives no side and none is made up', F.from('import', { rawSqft: 10 }).slopes.length === 0);
  ok('the source line says when the area was typed over', /^From Google Solar, .*\.$/.test(F.describe(sol, 1000)) && /changed by hand since\.$/.test(F.describe(sol, 900)));

  console.log('\n3. Reuse within 15 meters');
  await server();
  {
    const { W, st } = flagged(true), T = W.EstimateV2UI._test, S = T.getState(), sent = [], box = { kids: [], set textContent(t) { this.kids = []; }, appendChild(c) { this.kids.push(c); } };
    const real = W.document.getElementById; W.document.getElementById = (id) => (id === 'v2measureSource' ? box : real(id));
    W.document.createElement = () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
    S.customer.address = '12 Sample St, Anytown'; S.customer.leadId = 'L1';
    const when = Date.UTC(2026, 11, 3, 17);
    let answer = { ok: true, status: 'ready', cached: true, provider: 'solar', reusedAtMs: when, reusedMeters: 9, measurements: { rawSqft: 1000, pitch: '6/12', segments: [{ sqft: 600, pitch: '6/12', azimuthDegrees: 0, pitchDegrees: 26 }] } };
    W.NBDIntegrations = { requestMeasurement: async (a) => { sent.push(a); return answer; } };
    const said = () => box.kids.map((k) => k.textContent);
    await T.autoMeasure();
    ok('switch off: the order asks for nothing new', same(sent[0], { address: '12 Sample St, Anytown', leadId: 'L1' }) && !box.kids.length, sent[0]);
    st.on = true; await T.autoMeasure();
    ok('on: it asks for one nearby, and says whose numbers these are', sent[1].reuse === 'near' && said()[0] === 'Using the report from Dec 3, 2026, taken 9 meters from this spot.' && said()[1] === 'North slope: 600 sq ft, 6/12', said());
    ok('with "Measure again"', box.kids[2].textContent === 'Measure again' && box.kids[2].attrs['data-action'] === 'measure-again');
    let asked = ''; W.nbdConfirm = async (m) => { asked = m; return false; };
    await T.measureAgain(); await tick();
    const d2d = fs.readFileSync(path.join(ROOT, 'docs/pro/js/d2d-tracker-core-2026b.js'), 'utf8');
    ok('it asks the question the paid order already asks, and No orders nothing', sent.length === 2 && /buys a paid report/.test(asked) && d2d.includes(asked), asked);
    answer = Object.assign({}, answer, { cached: false, reusedAtMs: undefined, reusedMeters: undefined });
    W.nbdConfirm = async () => true; await T.measureAgain(); for (let i = 0; i < 4; i++) await tick();
    ok('Yes orders a new one, and the line goes back to where it came from', sent.length === 3 && sent[2].reuse === 'none' && /^From Google Solar, /.test(said()[0]) && !said().includes('Measure again'), said());
  }

  console.log('\n4. A garage’s own waste');
  {
    const { W, st } = flagged(true), JT = W.JobTemplates;
    const P = { tierRates: { economy: 90, good: 100, better: 110, best: 120, beyond: 130 }, addonPrices: { steepPerSq: 33 } };
    W._companyProfile = { pricing: P };
    const H = 'jt_fr_asphalt_good', G = 'jt_fr_garage', sel = (ids) => ids.map((templateId) => ({ templateId }));
    const q = (extra, o) => JT.resolveSelection(sel([H, G]), Object.assign({ taxOn: false, tier: 'good', permit: false, measurements: Object.assign({ rawSqft: 2000, pitch: 6, waste: 1.15, garageSqft: 400 }, extra) }, o));
    const plain = q({});
    ok('none typed, blank or 0: byte for byte what it was', [null, '', 0, undefined, 'abc'].every((v) => { const r = q({ garageWastePct: v }); r.measurements = plain.measurements; return same(r, plain); }));
    ok('and nothing new is on it', !('waste' in plain.garageRoof) && !('garageWasteLow' in plain));
    const r = q({ garageWastePct: 25 }), g = (x) => x.lines.find((l) => l.code === 'JT PKG-GOOD-GARAGE'), h = (x) => x.lines.find((l) => l.code === 'JT PKG-GOOD');
    ok('25% on a 400 sq ft garage bills 5 squares, not 4.6', Math.abs(r.totals.subtotal - plain.totals.subtotal - 40) < 0.011 && r.garageRoof.sq === 5 && r.garageRoof.waste === 1.25, [r.totals.subtotal, plain.totals.subtotal, r.garageRoof]);
    ok('the house does not move', same(h(r), h(plain)) && same(r.perSq, plain.perSq));
    const isG = (l) => (l.tags || []).indexOf('garage-roof') !== -1;
    const moved = r.lines.filter((l, i) => !same(l, plain.lines[i]) && !isG(l) && l.code !== 'JT PKG-GOOD-GARAGE');
    ok('its shingle and underlayment lines follow, no house line does', !moved.length && r.lines.filter(isG).some((l) => l.quantity === 5), moved.map((l) => l.code));
    ok('its line on the quote says the squares it is priced at', /Priced at this garage's own size: 5 roofing squares/.test(g(r).name), g(r).name);
    const low = q({ garageWastePct: 10 });
    ok('under the pitch’s own 15%: priced at 15% and said', g(low).retailTotal === g(plain).retailTotal && same(low.garageWasteLow, { typed: 10, priced: 15 }) && low.totals.total === plain.totals.total, low.garageWasteLow);
    ok('the garage alone, or the house alone, takes no notice', [[H], [G]].every((ids) => { const o = (x) => JT.resolveSelection(sel(ids), { taxOn: false, tier: 'good', permit: false, measurements: Object.assign({ rawSqft: 900, pitch: 6, waste: 1.15 }, x) }).totals.total; return o({}) === o({ garageSqft: 400, garageWastePct: 30 }); }));
    const cents = (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
    ok('whole cents at odd percents, in every tier', [16.5, 17.25, 33.3, 41].every((p) => ['good', 'better', 'best'].every((tier) => { const x = q({ garageWastePct: p, garageSqft: 433 }, { tier }); return cents(x.totals.total) && JT.buildEstimatePayload(x, {}).rows.every((l) => cents(Number(l.total) || 0)); })));

    // The saved paper and the reopened builder.
    const pay = JT.buildEstimatePayload(r, { wasteLog: [{ which: 'garage' }], measureSource: F.from('hand') });
    const rowsOf = (p) => p.rows.reduce((a, x) => a + Math.round((Number(x.total) || 0) * 100), 0), was = JT.buildEstimatePayload(plain, {});
    const line = (p) => Math.round(p.rows.find((x) => x.code === 'JT PKG-GOOD-GARAGE').total * 100);
    ok('the saved total is the one on the screen, and the rows moved by the garage line alone', pay.grandTotal === r.totals.total && line(pay) > line(was) && rowsOf(pay) - rowsOf(was) === line(pay) - line(was), [pay.grandTotal, rowsOf(pay), rowsOf(was)]);
    ok('the garage size, the source and the history are saved', pay.garageRoof.sq === 5 && pay.wasteLog.length === 1 && pay.measureSource.source === 'hand');
    const bare = JT.buildEstimatePayload(plain, {});
    ok('with nothing set, no new field is saved', !('wasteLog' in bare) && !('measureSource' in bare) && !('waste' in bare.garageRoof));
    pay.id = 'G1'; W._estimates = [JSON.parse(JSON.stringify(pay))];
    W.EstimateV2UI._test.rehydrateFromSaved('G1');
    ok('reopened in the builder, the total is the one saved', W.EstimateV2UI._test.effectiveEstimate().total === pay.grandTotal, W.EstimateV2UI._test.effectiveEstimate().total);
    // The server prints the saved rows as they are: the same words and money.
    const R = require('../functions/customer-estimate-rows.js');
    const totalOf = Object.values(R).length > 0;
    ok('the customer copy keeps no history and no source', totalOf && !/wasteLog|measureSource/.test(fs.readFileSync(path.join(ROOT, 'functions/customer-estimate-rows.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'functions/portal.js'), 'utf8')));
    W.EstimateV2UI = undefined;
    const into = JT.insertIntoV2(sel([H, G]), { measurements: { rawSqft: 1000, garageSqft: 400, garageWastePct: 25 } });
    ok('the one-roof builder gets no garage waste', !('garageWastePct' in into.measurements));
    void st;
  }

  console.log('\n5. The screen and the history');
  {
    const run = (on) => {
      const { W, st } = flagged(true); st.on = on; if (on) W.NBDMeasureFormat = F;
      W._user = { uid: 'u1', displayName: 'Sam Sample' };
      W.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_asphalt_good' }, checked: true });
      W.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_garage' }, checked: true });
      W.JobTemplatesUI.openPreconfirm();
      const type = (k, v) => { const target = { dataset: { jtMeas: k }, value: v, type: 'number' }; W.fire('input', { target, type: 'input' }); W.fire('change', { target, type: 'change' }); };
      return { W, st, type, html: () => W.document.getElementById('jtModalBody').innerHTML };
    };
    const off = run(false), on = run(true);
    ok('the box shows only with the switch', /garagePitch/.test(off.html()) && !/garageWastePct|jtWasteLog/.test(off.html()) && /data-jt-meas="garageWastePct"/.test(on.html()), [off.html().length, on.html().length]);
    on.type('garageSqft', '400'); on.type('garageWastePct', '20'); on.type('waste', '1.2');
    const res = on.W.JobTemplatesUI._resolved();
    ok('the typed percent prices the garage', res.garageRoof && res.garageRoof.sq === 4.8, res.garageRoof);
    const logged = on.W.document.getElementById('jtWasteLog').innerHTML;
    ok('who, from what, to what', /Garage waste: the pitch(&#39;|&#x27;|')s own to 20%, Sam Sample/.test(logged) && /House waste: 15% to 20%, Sam Sample/.test(logged), logged);
    off.type('garageSqft', '400'); off.type('waste', '1.2');
    ok('switch off: no history is kept', off.W.document.getElementById('jtWasteLog').innerHTML === '');
  }
  const T0 = 1e12, e = (from, to, at, by) => ({ which: 'garage', from, to, by: by || 'A', at });
  let log = F.addWaste([], e(null, 18, T0)); log = F.addWaste(log, e(18, 20, T0 + 30000));
  ok('settling on a number is one change', log.length === 1 && log[0].from === null && log[0].to === 20, log);
  ok('back to where it was is none', F.addWaste(log, e(20, null, T0 + 60000)).length === 0);
  ok('another person, or later, is its own line', F.addWaste(log, e(20, 22, T0 + 40000, 'B')).length === 2 && F.addWaste(log, e(20, 22, T0 + 10 * 60000)).length === 2);
  let many = []; for (let i = 0; i < 30; i++) many = F.addWaste(many, e(i, i + 1, T0 + i * DAY));
  ok('the last 20 are kept', many.length === 20 && many[19].to === 30);

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((err) => { console.error(err); process.exit(1); });

// ── The callable, with a small Firestore ──
async function server() {
  let store = [], added = [], fetches = 0, handler = null;
  const ts = (ms) => ({ toMillis: () => ms });
  const query = (f) => ({
    where: (k, op, v) => query(f.concat([[k, op, v]])),
    limit: (n) => ({ get: async () => ({ docs: store.filter((d) => f.every(([k, op, v]) => (op === '==' ? d[k] === v : op === '>=' ? d[k] >= v : d[k] <= v))).slice(0, n).map((d) => ({ id: d.id, data: () => d })) }) }),
  });
  const docs = { 'subscriptions/coA': { plan: 'growth', status: 'active' }, 'subscriptions/coB': { plan: 'growth', status: 'active' } };
  const db = {
    doc: (p) => ({ get: async () => ({ exists: !!docs[p], data: () => docs[p] }), set: async () => {} }),
    collection: (name) => (name === 'measurements' ? Object.assign(query([]), { add: async (d) => { added.push(d); return { id: 'new' + added.length }; } }) : Object.assign(query([]), { doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) })),
  };
  class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
  const quiet = { info() {}, warn() {}, error() {}, debug() {} }, orig = Module._load, realFetch = global.fetch, env = process.env.INSTANTROOFER_API_KEY;
  Module._load = function (r) {
    if (r === 'firebase-functions/v2/https') return { HttpsError, onRequest: () => ({}), onCall: (o, h) => { if (o && (o.secrets || []).some((x) => x && x.name === 'INSTANTROOFER_API_KEY')) handler = h; return {}; } };
    if (r === 'firebase-functions/params') return { defineSecret: (name) => ({ name, value: () => process.env[name] || '' }), defineString: (name) => ({ name, value: () => '' }) };
    if (r === 'firebase-admin/firestore') return { getFirestore: () => db, Timestamp: { now: () => ts(Date.now()), fromMillis: ts }, FieldValue: { serverTimestamp: () => ts(Date.now()), increment: (n) => n } };
    if (/^firebase-/.test(r)) return { logger: quiet, getApps: () => [1], initializeApp() {}, getAuth: () => ({}), getStorage: () => ({}), onSchedule: () => ({}), onDocumentCreated: () => ({}), onDocumentWritten: () => ({}), onDocumentUpdated: () => ({}) };
    if (/upstash-ratelimit$/.test(r)) return { enforceRateLimit: async () => ({ count: 1 }) };
    return orig.apply(this, arguments);
  };
  global.fetch = async () => { fetches++; throw new Error('an order was placed'); };
  process.env.INSTANTROOFER_API_KEY = 'k'.repeat(24);
  const file = require.resolve('../functions/integrations/measurement.js');
  delete require.cache[file];
  try {
    const M = require(file), IR = require('../functions/integrations/instantroofer-logic.js');
    const LAT = 39.1, LNG = -84.5, north = (m) => LAT + m / 111195, east = (m) => LNG + m / (111195 * Math.cos(LAT * Math.PI / 180));
    const rep = (o) => { const d = Object.assign({ id: 'r1', provider: 'instantroofer', reportType: 'ai', status: 'ready', companyId: 'coA', ownerId: 'u1', address: '12 Sample St, Anytown', lat: LAT, lng: LNG, measurements: { rawSqft: 2000, pitch: '6/12' }, measuredAt: ts(Date.now() - 10 * DAY) }, o); if (!('coordKey' in d)) d.coordKey = IR.coordKey(d.lat, d.lng); return d; };
    const ask = async (docsNow, data, who) => {
      store = docsNow; added = []; fetches = 0;
      const auth = { uid: (who && who.uid) || 'u1', token: Object.assign({ email_verified: true, companyId: 'coA' }, who && who.token) };
      try { return { res: await handler({ auth, data: Object.assign({ address: '12 Sample Street, Anytown', lat: LAT, lng: LNG }, data) }), ordered: fetches > 0 }; } catch (e) { return { err: e.message, ordered: fetches > 0 }; }
    };
    const near = { reuse: 'near', lat: north(9), lng: LNG };
    let r = await ask([rep()], near);
    ok('9 meters away: the earlier report, nothing ordered', r.res && r.res.cached === true && !r.ordered && r.res.measurements.rawSqft === 2000, r);
    ok('with its date and how far it is', r.res && r.res.reusedMeters === 9 && Math.abs(Date.now() - 10 * DAY - r.res.reusedAtMs) < 5000, r.res);
    ok('the copy keeps the age of the original and is not a new original', added.length === 1 && !('coordKey' in added[0]) && added[0].reusedFrom === 'r1' && added[0].companyId === 'coA' && added[0].measuredAt.toMillis() < Date.now() - 9 * DAY);
    ok('not asked for: a new order, as today', (await ask([rep()], { lat: north(9) })).ordered === true);
    r = await ask([rep()], {});
    ok('the exact spot is still reused without asking, with today’s answer', r.res && r.res.cached === true && !('reusedAtMs' in r.res) && !r.ordered, r);
    for (const [name, docsNow, data, who] of [
      ['16 meters away', [rep()], { reuse: 'near', lat: north(16) }],
      ['11 north and 11 east (15.6 meters)', [rep()], { reuse: 'near', lat: north(11), lng: east(11) }],
      ['another company’s report', [rep({ companyId: 'coB' })], near],
      ['this person’s own report from a former company', [rep({ companyId: 'coB', ownerId: 'u1' })], near],
      ['a report older than 90 days', [rep({ measuredAt: ts(Date.now() - 91 * DAY) })], near],
      ['a neighbor: another house number', [rep({ address: '14 Sample St, Anytown' })], near],
      ['a report that is not ready', [rep({ status: 'pending' })], near],
      ['a copy', [rep({ coordKey: undefined })], near],
      ['a person ordered one drawn by hand', [rep({ reportType: 'human' })], near],
      ['"measure again" on the very same spot', [rep()], { reuse: 'none' }],
    ]) { r = await ask(docsNow, data, who); ok(name + ': not reused', r.ordered === true, r); }
    r = await ask([rep({ id: 'far', lat: north(12), measurements: { rawSqft: 1 } }), rep({ id: 'close', lat: north(4), measurements: { rawSqft: 2 } })], { reuse: 'near' });
    ok('the nearest of two', r.res && r.res.measurements.rawSqft === 2, r);
    r = await ask([rep({ provider: 'solar', measurements: { rawSqft: 1500, source: 'google-solar' } })], near);
    ok('a Google Solar report keeps its own name', r.res && r.res.provider === 'solar' && added[0].provider === 'solar', r);
    r = await ask([rep({ companyId: null, ownerId: 'solo' })], near, { uid: 'solo', token: { companyId: undefined, role: 'admin' } });
    ok('a person with no company reuses their own', r.res && r.res.cached === true, r);
    ok('one range on one field: no new index', !/where\('companyId'[\s\S]{0,80}where\('lat'/.test(fs.readFileSync(file, 'utf8')) && M._test.NEAR_M === 15);
  } finally {
    Module._load = orig; global.fetch = realFetch; delete require.cache[file];
    if (env === undefined) delete process.env.INSTANTROOFER_API_KEY; else process.env.INSTANTROOFER_API_KEY = env;
  }
}

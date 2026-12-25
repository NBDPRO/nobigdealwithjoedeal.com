/**
 * tests/quickmeasure-import-2026-12-25.test.js — a QuickMeasure PDF fills the
 * estimate from the builder and from Job Templates (J-060).
 *
 * The only import button sat in the hidden classic builder, and the import
 * dropped the report's recommended waste. Pinned here:
 *   1. the reader: a PDF goes in, checked numbers come out, a bad file says why;
 *   2. the report's fields land on the builder's names, waste and walls included;
 *   3. waste: the report's when it is higher than the pitch's own, never below it
 *      (Joe 2026-09-30, 2026-12-19, 2026-12-21), for both ways of pricing,
 *      through a pitch change, a cut-up roof, a save and a reopen;
 *   4. Job Templates: the panel fills, and a template added later keeps it;
 *   5. a report read for one estimate never lands on the next one.
 *
 * Every number is made up. Run: node tests/quickmeasure-import-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const SRC = fs.readFileSync(path.join(__dirname, '../docs/pro/js/quickmeasure-import.js'), 'utf8');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
}
const near = (a, b) => Math.abs(Number(a) - b) < 1e-6;
const tick = () => new Promise((r) => setImmediate(r));

const REPORT = { address: '1 Sample St', roofArea: 2800, roofFacets: 9, pitch: '8/12', ridges: 44, hips: 96, valleys: 52, rakes: 70, eaves: 190,
  flash: 12, step: 28, penetrations: 5, suggestedWastePct: 22, squaresAtSuggestedWaste: 34.33 };

// A window with just enough page for the dialog. answer: what the AI call returns.
function importer(answer) {
  const byId = {}, calls = [];
  const el = (tag) => {
    const L = {};
    return {
      tag, style: {}, dataset: {}, children: [], textContent: '', value: '', files: [], open: false, isConnected: false, classList: { add() {}, remove() {} },
      set innerHTML(h) { for (const m of h.matchAll(/id="(\w+)"/g)) byId[m[1]] = el(m[1]); },
      querySelector: (q) => byId[q.slice(1)], setAttribute() {},
      addEventListener(t, f) { L[t] = f; }, fire(t, e) { return L[t] && L[t](e || { preventDefault() {} }); },
      appendChild(c) { this.children.push(c); c.isConnected = true; if (c.id) byId[c.id] = c; return c; },
      showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); },
    };
  };
  const document = { body: el('body'), createElement: el, createTextNode: (t) => ({ textContent: t }), getElementById: (id) => byId[id] || null };
  const win = { _user: { uid: 'u1' }, callClaude: async (req) => { calls.push(req); return typeof answer === 'function' ? answer() : answer; } };
  win.window = win;
  class FileReader { readAsDataURL() { this.result = 'data:application/pdf;base64,' + 'A'.repeat(200); this.onload(); } }
  const errors = [];
  const box = vm.createContext({ window: win, document, FileReader, console: { error: (m) => errors.push(m) }, JSON, Math, Number, String, Array, Object, Promise, Error });
  vm.runInContext(SRC, box, { filename: 'quickmeasure-import.js' });
  const QM = win.NBDQuickMeasure;
  return { QM, byId, calls, errors, pick: async (f) => { byId.qmFileInput.files = [f || { type: 'application/pdf', size: 1e6, name: 'r.pdf' }]; byId.qmFileInput.fire('change'); for (let i = 0; i < 6; i++) await tick(); } };
}
const reply = (o) => ({ content: [{ type: 'text', text: '```json\n' + JSON.stringify(o) + '\n```' }] });

(async () => {
  console.log('\n1. The reader');
  {
    const R = importer(reply(REPORT)); let got = null;
    R.QM.open({ onApply: (m, d) => { got = [m, d]; } });
    ok('it opens, with nothing to apply yet', R.byId.qmImportModal.open && R.byId.qmApplyBtn.style.display === 'none');
    await R.pick();
    ok('one PDF goes to the reader', R.calls.length === 1 && R.calls[0].feature === 'qm-import' && R.calls[0].messages[0].content[0].type === 'document');
    const shown = R.byId.qmPreviewGrid.children.map((c) => c.children.map((x) => x.textContent).join(' '));
    ok('the numbers show before anything is applied', got === null && shown.includes('Roof Area 2800 sq ft') && shown.includes('Suggested Waste 22%') && shown.includes('Step Flashing 28 ft'), shown);
    ok('a field the report lacks is not shown as "undefined"', !/undefined|null/.test(shown.join()), shown);
    R.byId.qmApplyBtn.fire('click');
    ok('"Use these measurements" hands them over and closes', got && got[0].rawSqft === 2800 && got[1].address === '1 Sample St' && !R.byId.qmImportModal.open, got);
  }
  for (const [name, answer, file, want] of [
    ['a photo instead of a PDF', reply(REPORT), { type: 'image/png', size: 10 }, /Not a PDF/],
    ['a PDF over 7.5 MB', reply(REPORT), { type: 'application/pdf', size: 9e6 }, /too large/],
    ['an answer that is not data', { content: [{ type: 'text', text: 'Sorry' }] }, undefined, /non-JSON/],
    ['a PDF that is not a roof report', reply({ address: 'x', roofArea: null }), undefined, /No roof area found/],
  ]) {
    const R = importer(answer); R.QM.open({ onApply() {} }); await R.pick(file);
    const msg = R.byId.qmStatusText.children.map((c) => c.textContent).join(' ');
    ok(name + ': says why, offers nothing to apply', want.test(msg) && R.byId.qmApplyBtn.style.display === 'none', msg);
  }
  {
    let done; const R = importer(() => new Promise((r) => { done = () => r(reply(REPORT)); })); let hit = 0;
    R.QM.open({ onApply: () => { hit++; } }); await R.pick(); R.byId.qmImportModal.close(); done(); for (let i = 0; i < 6; i++) await tick();
    R.byId.qmApplyBtn.fire('click');
    ok('closed while it was reading: the late answer does nothing', hit === 0 && R.byId.qmApplyBtn.style.display === 'none', hit);
  }

  console.log('\n2. The report on the builder’s names');
  const QM = importer(null).QM;
  const M = QM.toMeasurements(REPORT);
  ok('area, lengths, pitch, pipes, walls (flashing + step) and waste', JSON.stringify(M) === JSON.stringify({ rawSqft: 2800, reportSqft: 2800, ridgeLf: 44, hipLf: 96, valleyLf: 52, rakeLf: 70, eaveLf: 190, wallLf: 40, pipes: 5, pitch: 8, reportWaste: 1.22 }), M);
  ok('a report with hips and no value for the rest leaves the rest alone', JSON.stringify(QM.toMeasurements({ roofArea: 1000, hips: 0 })) === '{"rawSqft":1000,"reportSqft":1000,"hipLf":0}', QM.toMeasurements({ roofArea: 1000, hips: 0 }));
  ok('a flat or very steep pitch stays inside the pitch list', QM.toMeasurements({ pitch: '2/12' }).pitch === 3 && QM.toMeasurements({ pitch: '19/12' }).pitch === 16);
  ok('a nonsense waste is not used', QM.toMeasurements({ suggestedWastePct: 122 }).reportWaste === undefined && QM.toMeasurements({ suggestedWastePct: -5 }).reportWaste === undefined);
  ok('the note says which waste is priced', /22%, as the report recommends/.test(QM.wasteNote(1.22, 1.22)) && /recommends 12% waste\. Priced at 15%/.test(QM.wasteNote(1.12, 1.15)) && /gave no recommended waste/.test(QM.wasteNote(undefined, 1.15)));

  console.log('\n3. In the builder');
  const W = world(true);
  const wire = (w) => { w.ScriptLoader = { load: async () => {} }; w.NBDQuickMeasure = Object.assign({}, QM, { open: (o) => { w._qmOpen = o; } }); };
  wire(W);
  const V = W.EstimateV2UI, S = V._test.getState(), T = V._test;
  const bring = async (rep) => { await T.importQuickMeasure(); W._qmOpen.onApply(QM.toMeasurements(rep)); };
  const perSq = () => { S.mode = 'per-sq'; const e = T.effectiveEstimate(); S.mode = 'line-item'; return e.total; };
  S.jobMode = 'cash';
  V.loadPreset('standard-reroof');
  V.applyImportedMeasurements({ rawSqft: 2800, pitch: 8, ridgeLf: 44, hipLf: 96, valleyLf: 52, rakeLf: 70, eaveLf: 190, pipes: 5 });
  const own = { waste: S.measurements.waste, total: perSq() };
  ok('without a report, 8/12 prices at its own 17%', near(own.waste, 1.17), own);
  await bring(REPORT);
  const qty = (code) => (T.effectiveEstimate().lines.find((l) => l.code === code) || {}).quantity;
  S.mode = 'line-item';
  const shingle = T.effectiveEstimate().lines.find((l) => /^RFG 240-/.test(l.code));
  ok('the report’s 22% prices the lines: 34.16 squares of shingle', near(S.measurements.waste, 1.22) && near(shingle.quantity, 34.16), [S.measurements.waste, shingle.quantity]);
  const at22 = perSq();
  ok('and the package: up by the same squares', at22 > own.total, [own.total, at22]);
  V.addToScope('RFG STPF-AL');
  ok('wall length counts the step flashing: 40 ft is 86 pieces', qty('RFG STPF-AL') === 86, qty('RFG STPF-AL'));
  V.updateMeasurement('pitch', 6);
  ok('a pitch change keeps the report’s waste', near(S.measurements.waste, 1.22), S.measurements.waste);
  V.updateMeasurement('pitch', 13);
  ok('unless the new pitch needs more', near(S.measurements.waste, 1.25), S.measurements.waste);
  V.updateMeasurement('pitch', 8); V.updateMeasurement('cutUpRoof', true);
  ok('cut-up adds its 3% to the pitch’s waste, not to the report’s', near(S.measurements.waste, 1.22), S.measurements.waste);
  const sqOf = (w) => W.EstimateBuilderV2.calculatePerSq(w).sq;
  S.mode = 'per-sq'; const cutSq = T.effectiveEstimate(); S.mode = 'line-item';
  ok('the package prices the same squares on a cut-up roof', near(sqOf({ rawSqft: 2800, pitch: '8/12', cutUpRoof: true, wasteFactorOverride: 1.22 - 0.03, tier: 'better', mode: 'cash' }), 34.16) && cutSq.total > 0, cutSq.total);
  V.updateMeasurement('cutUpRoof', false);

  const saved = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), S)));
  ok('the report’s waste and the walls are saved', saved.reportWaste === 1.22 && saved.wallLf === 40, [saved.reportWaste, saved.wallLf]);
  saved.id = 'E1';
  W._estimates = [saved];
  ok('it reopens', T.rehydrateFromSaved('E1') !== false);
  V.updateMeasurement('stories', 2);
  ok('reopened and edited, it still prices at 22%', near(S.measurements.waste, 1.22) && S.measurements.wallLf === 40 && near(S.measurements.reportWaste, 1.22), S.measurements);

  await bring(Object.assign({}, REPORT, { suggestedWastePct: 11 }));
  ok('a report below the pitch’s own waste does not lower it', near(S.measurements.waste, 1.17), S.measurements.waste);
  V.updateMeasurement('stories', 1);
  ok('and the package is the one the pitch gives', perSq() === own.total, [perSq(), own.total]);
  await bring(REPORT);
  V.applyImportedMeasurements({ rawSqft: 2500, pitch: 6 });
  ok('a drawing afterwards replaces the report’s waste', near(S.measurements.waste, 1.15), S.measurements.waste);
  await bring(REPORT);
  T.applyMeasurementResult({ rawSqft: 2600, pitch: '10/12' }, { passThruEligible: false });
  ok('so does an address measure, at its own pitch', near(S.measurements.waste, 1.20) && S.measurements.reportWaste === 0, S.measurements.waste);

  console.log('\n4. In Job Templates');
  const J = world(true); wire(J);
  const pickT = (id) => { J.input({ dataset: { jtAction: 'toggle-select', id }, checked: true }); J.JobTemplatesUI.openPreconfirm(); };
  pickT('jt_fr_asphalt_better');
  const meas = () => J.JobTemplatesUI._resolved().measurements;
  const total0 = J.JobTemplatesUI._resolved().totals.total;
  J.click('import-qm'); await tick();
  J._qmOpen.onApply(QM.toMeasurements(REPORT));
  ok('the panel holds the report', meas().rawSqft === 2800 && meas().hipLf === 96 && meas().wallLf === 40 && near(meas().waste, 1.22) && meas().pitch === 8, meas());
  ok('and the package reprices', J.JobTemplatesUI._resolved().totals.total > total0, [total0, J.JobTemplatesUI._resolved().totals.total]);
  pickT('jt_gi_k5_seamless_full');
  ok('a template added after keeps the report’s numbers', meas().rawSqft === 2800 && near(meas().waste, 1.22), meas());
  J.click('import-qm'); await tick();
  J._qmOpen.onApply(QM.toMeasurements(Object.assign({}, REPORT, { suggestedWastePct: 11 })));
  ok('a low report waste stops at the pitch’s own 17%', near(meas().waste, 1.17), meas().waste);
  J.click('import-qm'); await tick(); const late = J._qmOpen;
  pickT('jt_gi_k6_oversize');
  late.onApply(QM.toMeasurements({ roofArea: 999 }));
  ok('picks changed while the PDF was read: nothing lands', meas().rawSqft === 2800, meas().rawSqft);

  console.log('\n5. One report, one estimate');
  await T.importQuickMeasure(); const old = W._qmOpen;
  V.close();
  const before = S.measurements.rawSqft;
  old.onApply(QM.toMeasurements({ roofArea: 999 }));
  ok('the builder closed meanwhile: the report is dropped', S.measurements.rawSqft === before, S.measurements.rawSqft);

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

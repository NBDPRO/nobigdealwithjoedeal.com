/**
 * tests/measure-pdf-import-2026-12-29.test.js: EagleView and Hover PDFs come in
 * through the QuickMeasure screen (switch measurePdfImport, off).
 *
 *   1. off, nothing changes: no new file is fetched, the old words stand;
 *   2. an EagleView roof report, its waste column and its cross-checks;
 *   3. an EagleView wall report, and the roof and wall report in one;
 *   4. Hover: feet and inches, dashes, facets, the complete report's walls;
 *   5. what could not be read stays blank and is named; wrong files say so;
 *   6. the numbers reach the estimate as a QuickMeasure report's do, and a wall
 *      report sizes whole-house siding lines in Job Templates only.
 *
 * Every report here is made up. Run: node tests/measure-pdf-import-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const P = require('../docs/pro/js/measure-pdf-import.js');
const SRC = read('docs/pro/js/quickmeasure-import.js');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ': ' + JSON.stringify(detail) : ''));
}
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got);
const tick = () => new Promise((r) => setImmediate(r));

// ── pdf.js-shaped pages: each line is a string, or pieces [x, text] ──
const CH = 5;   // a character is 5 wide at size 10
function page(lines) {
  const items = [];
  lines.forEach((l, n) => {
    (Array.isArray(l) ? l : [[40, l]]).forEach(([x, str]) => items.push({ str, width: str.length * CH, transform: [10, 0, 0, 10, x, 780 - n * 12] }));
  });
  return P.rowsOf(items.reverse());   // pdf.js gives no order worth trusting
}
const legal = '© 2026 Eagle View Technologies, Inc. All Rights Reserved';
const head = [[40, '12 Sample St, Anytown, OH 45000'], [400, 'Report: 1']];
const cols = [0, 2, 7, 12, 17];
const at = (i) => 100 + i * 60;
function roofPages(o) {
  o = Object.assign({ ridges: 40, hips: 60, coverRH: 100, valleys: 30, diagValleys: 30, area: 2000, p1: '500.4', p2: '1499.6', sug: 2, facets: ['600', '400', '700', '300'] }, o);
  return [
    page([head, 'Total Roof Area =' + o.area.toLocaleString('en-US') + ' sq ft', 'Total Roof Facets =4', 'Predominant Pitch =7/12', 'Number of Stories >1',
      'Total Ridges/Hips =' + o.coverRH + ' ft', 'Total Valleys =30 ft', 'Total Rakes =80 ft', 'Total Eaves =120 ft', legal]),
    page([head, [[40, 'Total Line Lengths:'], [200, 'Valleys = ' + o.diagValleys + ' ft'], [400, 'Flashing = 6 ft']], [[60, 'Ridges = 40 ft'], [200, 'Rakes = 80 ft'], [400, 'Step flashing = 14 ft']], [[60, 'Hips = 60 ft'], [200, 'Eaves = 120 ft'], [400, 'Parapets = 0 ft']], '14', '+9']),
    page([head, 'Total Area = 2,000 sq ft, with 4 facets.'].concat(o.facets.map((f, i) => [[90 + i * 70, f]]))),
    page([head, 'All Structures', 'Areas per Pitch', [[40, 'Roof Pitches'], [200, '2/12'], [300, '7/12']], [[40, 'Area (sq ft)'], [200, o.p1], [300, o.p2]],
      [[40, 'Waste %']].concat(cols.map((c, i) => [at(i), c + '%'])),
      [[40, 'Area (Sq ft)']].concat(cols.map((c, i) => [at(i), String(1500 + c)])),
      [[40, 'Squares *']].concat(cols.map((c, i) => [at(i), '1' + i + '.33'])),
      [[at(0) - 12, 'Measured']].concat(o.sug == null ? [] : [[at(o.sug) - 17, 'Suggested']]),
      'All Structures Totals', 'Lengths, Areas and Pitches', 'Ridges = ' + o.ridges + ' ft (2 Ridges)', 'Hips = ' + o.hips + ' ft (3 Hips).', o.valleys == null ? 'Valleys' : 'Valleys = ' + o.valleys + ' ft (1 Valleys)',
      [[40, 'Rakes'], [70, '†'], [80, '= 80 ft (4 Rakes)']], [[40, 'Eaves/Starter'], [110, '‡'], [120, '= 120 ft (4 Eaves)']], 'Drip Edge (Eaves + Rakes) = 200 ft (8 Lengths)',
      'Flashing = 6 ft (1 Lengths)', 'Step flashing = 14 ft (2 Lengths)', 'Predominant Pitch = 7/12', 'Total Area (All Pitches) = ' + o.area.toLocaleString('en-US') + ' sq ft']),
  ];
}
const side = (name, s, m) => page([name + ' ELEVATION DIAGRAM', 'A ' + s + ' ' + m, 'Total ' + s + ' ' + m]);
const wallPages = (north) => [
  page([head, 'Walls', 'Wall Details', '2', 'Wall Area including Windows & Doors = 2200.0 ft', 'Total Siding Area = 2000.0 ft', 'Total Masonry Area = 200.0 ft', legal]),
  side('NORTH', north || '600.0', '50.0'), side('EAST', '400.0', '50.0'), side('SOUTH', '600.0', '50.0'), side('WEST', '400.0', '50.0')];
const fullWalls = page([head, 'Wall Measurement Summary', 'Total Lengths & Areas', 'Wall Area excluding Windows & Doors', 'Total = 1700.0 ft 2', 'Siding = 1500.5 ft 2', 'Masonry = 199.5 ft 2',
  'Windows & Doors = 11', 'Window and Door Area = 150.5 ft 2', 'Window & Door Perimeter = 180.0 ft', 'Fascia (Eaves + Rakes) = 200 ft', 'Top of Siding Walls = 150.0 ft', 'Bottom of Siding Walls = 141.2 ft',
  'Inside Corners 9.0 ft 2.0 ft 0.0 ft 11.0 ft', 'Outside Corners 71.5 ft 8.0 ft 0.0 ft 79.5 ft', 'Inside Corners > 90 5.0 ft 0.0 ft 0.0 ft 5.0 ft']);
const hoverPages = (o) => { o = Object.assign({ f3: '300', walls: false }, o); return [
  page(['34 Sample Ave', 'Roof Measurements', 'ANYTOWN, KY 41000', '© 2026 HOVER Inc. exclusive property of HOVER.']),
  page(['Roof Area Total Length', 'Roof Facets 1500 ft² 3 -', 'Ridges / Hips - 3 60\' 5"', 'Valleys - 0 -', 'Rakes - 4 40\' 6"', 'Eaves - 4 100\'', 'Flashing - 0 -', 'Step Flashing - 2 12\' 3"', 'Drip Edge/Perimeter - - 140\' 6"',
    'Roof Pitch* Area Percentage', '5 / 12 1200 ft² 80%', '9 / 12 300 ft² 20%', 'Zero Waste +5% +10%', 'Area 1500 ft² 1575 ft² 1650 ft²', 'Squares 15 16 16⅔']),
  page(['Number of Stories: 1', 'Soffit Summary', '12" - 18" rakes 2 40\' 6" 60 ft²', 'Totals 140\' 6" 200 ft²']),
  page(['Ridges (RI) 60\' 5"', 'Hips (H) -', 'Valleys (V) -', 'Rakes (RA) 40\' 6"', 'Eaves (E) 100\'', 'Flashing (F)* -', 'Step Flashing (SF)* 12\' 3"']),
  page(['Facet Area Pitch', 'RF-1 700 ft² 5/12', 'RF-2 500 ft² 5/12', 'RF-3 ' + o.f3 + ' ft² 9/12'])]
  .concat(o.walls ? [page(['Areas Siding Other', 'Facades 1800 ft² 100 ft²', 'Openings 210 ft² 10 ft²', 'Openings Siding Other', 'Quantity 14 1', 'Trim Siding Other', 'Level Starter 150\' 6" 5\'', 'Corners Siding Other', 'Inside Length 18\' 2\'', 'Outside Length 72\' 3" 4\'', 'Roofline Length', 'Eaves Fascia 100\' -', 'Rakes Fascia 40\' 6" -'])] : []); };

// ── The dialog, with just enough page ──
function importer(pages, on, ai) {
  const byId = {}, loads = []; let aiCalls = 0;
  const el = (tag) => { const L = {}; let text = ''; return {
    tag, style: {}, attrs: {}, children: [], value: '', files: [], open: false, isConnected: false, classList: { add() {}, remove() {} },
    get textContent() { return text + this.children.map((c) => c.textContent || '').join(' '); }, set textContent(t) { text = t; this.children = []; },
    set innerHTML(h) { this.html = h; for (const m of h.matchAll(/id="(\w+)"/g)) byId[m[1]] = el(m[1]); },
    querySelector: (q) => byId[q.slice(1)], setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.gone = true; },
    addEventListener(t, f) { L[t] = f; }, fire(t) { return L[t] && L[t]({ preventDefault() {} }); },
    appendChild(c) { this.children.push(c); c.isConnected = true; if (c.id) byId[c.id] = c; return c; },
    showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); } }; };
  const win = { _user: { uid: 'u1' }, callClaude: async () => { aiCalls++; return ai; }, NBDFlags: { enabled: (n) => !!on && n === 'measurePdfImport' } };
  win.window = win;
  win.ScriptLoader = { load: async (u) => { loads.push(u); if (/measure-pdf-import/.test(u)) win.NBDMeasurePdf = Object.assign({}, P, { readPdf: async () => pages }); } };
  class FileReader { readAsDataURL() { this.result = 'data:application/pdf;base64,' + 'A'.repeat(200); this.onload(); } }
  const box = vm.createContext({ window: win, document: { body: el('body'), createElement: el, createTextNode: (t) => ({ textContent: t }), getElementById: (id) => (byId[id] && !byId[id].gone ? byId[id] : null) },
    FileReader, console: { error() {} }, JSON, Math, Number, String, Array, Object, Promise, Error, parseFloat, isFinite });
  vm.runInContext(SRC, box, { filename: 'quickmeasure-import.js' });
  const R = { QM: win.NBDQuickMeasure, byId, loads, ai: () => aiCalls,
    pick: async (f) => { byId.qmFileInput.files = [f || { type: 'application/pdf', size: 1e6, name: 'r.pdf' }]; byId.qmFileInput.fire('change'); for (let i = 0; i < 12; i++) await tick(); },
    input: (k) => byId.qmPreviewGrid.children.map((c) => c.children[1]).find((i) => i.attrs['data-qm'] === k),
    status: () => byId.qmStatusText.textContent, canUse: () => byId.qmApplyBtn.style.display !== 'none' };
  return R;
}
async function run(pages, opts) {
  const R = importer(pages, true); R.got = null;
  R.QM.open(Object.assign({ onApply: (m, d) => { R.got = [m, d]; } }, opts)); await R.pick();
  return R;
}
const reply = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });

(async () => {
  console.log('\n1. Off');
  {
    const R = importer(roofPages(), false, reply({ roofArea: 900, ridges: 10 })); let got = null;
    R.QM.open({ onApply: (m) => { got = m; } }); await R.pick();
    ok('the new reader is never fetched, and the report goes the way it does today', !R.loads.some((u) => /measure-pdf/.test(u)) && R.ai() === 1, R.loads);
    ok('the words are the old ones', /Import a QuickMeasure report/.test(R.byId.qmImportModal.html) && /up to 7\.5 MB/.test(R.byId.qmImportModal.html) && !/EagleView/.test(R.byId.qmImportModal.html));
    ok('the numbers show as before, with no boxes', R.byId.qmPreviewGrid.children[0].children[1].textContent === '900 sq ft', R.byId.qmPreviewGrid.textContent);
    R.byId.qmApplyBtn.fire('click');
    eq('and land as before', got, { rawSqft: 900, reportSqft: 900, ridgeLf: 10 });
    const lab = (f) => read(f).includes("window.NBDFlags && window.NBDFlags.enabled('measurePdfImport') ? 'Import a measurement PDF' : 'Import a QuickMeasure PDF'");
    ok('both buttons change their words only with the switch', lab('docs/pro/js/estimate-v2-ui.js') && lab('docs/pro/js/job-templates-ui.js'));
    ok('nothing loads the reader at start-up', !/measure-pdf-import/.test(read('docs/pro/dashboard.html') + read('docs/pro/customer.html') + read('docs/pro/js/script-loader.js')));
  }

  console.log('\n2. An EagleView roof');
  const roof = P.parse(roofPages());
  eq('every length, the area, pitch and facets', ['roofArea', 'roofFacets', 'pitch', 'ridges', 'hips', 'valleys', 'rakes', 'eaves', 'flash', 'step', 'dripEdge'].map((k) => roof[k]), [2000, 4, '7/12', 40, 60, 30, 80, 120, 6, 14, 200]);
  eq('the area at each pitch', roof.areasByPitch, [{ pitch: '2/12', sqft: 500.4 }, { pitch: '7/12', sqft: 1499.6 }]);
  ok('the waste under "Suggested", with its squares', roof.suggestedWastePct === 7 && roof.squaresAtSuggestedWaste === 12.33 && roof.wasteTable.length === 5, [roof.suggestedWastePct, roof.wasteTable]);
  ok('the address, and nothing to warn about', roof.address === '12 Sample St, Anytown, OH 45000' && !roof.warnings.length, roof.warnings);
  ok('the low-slope part is pointed out', roof.notes.some((n) => /^500\.4 sq ft is under 3\/12/.test(n)), roof.notes);
  ok('no "Suggested" mark: no waste is guessed', P.parse(roofPages({ sug: null })).suggestedWastePct === null);
  const warn = (o) => P.parse(roofPages(o)).warnings.join(' ');
  ok('two numbers for one length', /two numbers for valleys: 30 and 35 ft/.test(warn({ diagValleys: 35 })), warn({ diagValleys: 35 }));
  ok('ridges and hips against page 1', /Ridges and hips add up to 100 ft, but the total on page 1 is 120 ft/.test(warn({ coverRH: 120 })), warn({ coverRH: 120 }));
  ok('the pitches against the roof', /areas by pitch add up to 1,900 sq ft, but the roof is 2,000/.test(warn({ p1: '400.4' })), warn({ p1: '400.4' }));
  ok('the facets against the roof', /facets on the drawing add up to 1,900 sq ft/.test(warn({ facets: ['600', '400', '600', '300'] })), warn({ facets: ['600', '400', '600', '300'] }));
  ok('a drawing that could not be read whole is not judged', warn({ facets: ['600', '400'] }) === '', warn({ facets: ['600', '400'] }));
  const noV = roofPages({ valleys: null }); noV.splice(0, 2, page([legal]));
  ok('a length that is not there is null, never 0', P.parse(noV).valleys === null, P.parse(noV).valleys);

  console.log('\n3. EagleView walls');
  const wall = P.parse(wallPages());
  ok('siding, masonry and the whole wall', wall.siding === 2000 && wall.masonry === 200 && wall.wallArea === 2200 && !wall.hasRoof && wall.hasWalls && !wall.warnings.length, wall);
  ok('it says the windows are counted in', wall.wallGross && wall.notes.some((n) => /count the windows and doors/.test(n)));
  ok('the sides must add up', /siding on each side add up to 1,900 sq ft, but the siding total is 2,000/.test(P.parse(wallPages('500.0')).warnings.join()), P.parse(wallPages('500.0')).warnings);
  const both = P.parse(roofPages().concat([fullWalls]));
  eq('one report with both: openings, corners (siding only), fascia, bottom of the siding', [both.roofArea, both.siding, both.masonry, both.openings, both.openingArea, both.cornersOut, both.cornersIn, both.fascia, both.starterLf, both.soffit], [2000, 1500.5, 199.5, 11, 150.5, 71.5, 9, 200, 141.2, null]);

  console.log('\n4. Hover');
  const hov = P.parse(hoverPages());
  eq('feet and inches as feet; a dash is none', ['roofArea', 'roofFacets', 'pitch', 'ridges', 'hips', 'valleys', 'rakes', 'eaves', 'flash', 'step', 'dripEdge', 'soffit'].map((k) => hov[k]), [1500, 3, '5/12', 60.4, 0, 0, 40.5, 100, 0, 12.3, 140.5, 200]);
  ok('example waste is not taken as a recommendation', hov.suggestedWastePct === null && hov.wasteTable.length === 3 && hov.notes.some((n) => /not a recommended one/.test(n)), hov.notes);
  ok('each facet with its pitch', hov.facets.length === 3 && hov.facets[2].pitch === '9/12' && !hov.warnings.length, hov.warnings);
  ok('facets that do not add up', /facets add up to 1,400 sq ft, but the roof is 1,500/.test(P.parse(hoverPages({ f3: '200' })).warnings.join()), P.parse(hoverPages({ f3: '200' })).warnings);
  const hw = P.parse(hoverPages({ walls: true }));
  eq('the complete report’s walls', [hw.siding, hw.openings, hw.openingArea, hw.starterLf, hw.cornersOut, hw.cornersIn, hw.fascia], [1800, 14, 210, 150.5, 72.3, 18, 140.5]);

  console.log('\n5. The screen');
  {
    const R = await run(roofPages({ diagValleys: 35 }));
    ok('read on the device, nothing sent', R.ai() === 0 && R.loads.some((u) => /^js\/measure-pdf-import\.js\?v=\d+$/.test(u)));
    ok('each number is in a box', R.input('roofArea').value === '2000' && R.input('pitch').value === '7' && R.input('suggestedWastePct').value === '7');
    ok('the disagreement is on the screen', /two numbers for valleys: 30 and 35 ft\. Check which is right/.test(R.status()), R.status());
    ok('what is missing is blank and named', R.input('penetrations').value === '' && /could not find these.*penetrations/.test(R.status()), R.status());
    R.input('valleys').value = '35'; R.input('valleys').fire('input');
    R.input('hips').value = ''; R.input('hips').fire('input');
    R.byId.qmApplyBtn.fire('click');
    eq('the fixed number is used and a cleared one is left out', R.got && R.got[0], { rawSqft: 2000, reportSqft: 2000, ridgeLf: 40, valleyLf: 35, rakeLf: 80, eaveLf: 120, wallLf: 20, pitch: 7, reportWaste: 1.07 });
    const Z = await run(roofPages()); Z.input('roofArea').value = ''; Z.input('roofArea').fire('input'); Z.byId.qmApplyBtn.fire('click');
    ok('with no roof area it asks for one and hands nothing over', Z.got === null && /Type the roof area first/.test(Z.status()));
  }
  {
    const R = await run(wallPages());
    ok('a wall report on the roof screen: shown, explained, not usable', R.input('siding').value === '2000' && !R.canUse() && /Job Templates/.test(R.status()), R.status());
    ok('and usable where walls are', (await run(wallPages(), { walls: true })).canUse());
  }
  for (const [name, pages, file, want] of [
    ['another maker', [page(['Some other roof measuring company', 'Total Roof Area = 1,000 sq ft and more words'])], undefined, /not an EagleView, Hover or QuickMeasure report/],
    ['an EagleView page with no measurements', [page([legal, 'Invoice for one report, thank you'])], undefined, /looks like EagleView, but I found no roof or wall area/],
    ['a photo', [], { type: 'image/png', size: 10, name: 'a.png' }, /not a PDF/],
  ]) {
    const R = importer(pages, true); R.QM.open({ onApply() {} }); await R.pick(file);
    ok(name + ': a plain message, nothing to use, nothing sent', want.test(R.status()) && /Nothing was read/.test(R.status()) && !R.canUse() && R.ai() === 0, R.status());
  }
  {
    const R = importer([page(['GAF QuickMeasure report for a made up house on a made up street'])], true, reply({ roofArea: 900, pitch: '6/12' })); let got;
    R.QM.open({ onApply: (m, d) => { got = [m, R.QM.reportName(d)]; } }); await R.pick();
    ok('a QuickMeasure report still goes to its own reader, now in boxes', R.ai() === 1 && R.input('roofArea').value === '900' && /^\s*QuickMeasure report\./.test(R.status()), R.status());
    R.byId.qmApplyBtn.fire('click');
    ok('and keeps its name', got[1] === 'QuickMeasure' && got[0].rawSqft === 900 && got[0].pitch === 6, got);
  }

  console.log('\n6. Into the estimate');
  const QM = importer([], true).QM;
  const wire = (w) => { w.ScriptLoader = { load: async () => {} }; w.NBDMeasurePdf = P; w.NBDQuickMeasure = Object.assign({}, QM, { open: (o) => { w._qmOpen = o; } }); };
  const bring = (w, d) => w._qmOpen.onApply(QM.toMeasurements(d), d);
  {
    const W = world(true); wire(W);
    const V = W.EstimateV2UI, S = V._test.getState();
    S.jobMode = 'cash'; V.loadPreset('standard-reroof');
    await V._test.importQuickMeasure(); bring(W, roof);
    ok('the builder takes an EagleView roof', S.measurements.rawSqft === 2000 && S.measurements.hipLf === 60 && S.measurements.wallLf === 20 && S.measurements.pitch === 7, S.measurements);
    ok('a 7% report never goes below the pitch’s own waste', S.measurements.waste >= 1.15, S.measurements.waste);
    ok('it does not offer to take walls', !W._qmOpen.walls);
  }
  {
    const J = world(true); wire(J);
    const pick = (id) => { J.input({ dataset: { jtAction: 'toggle-select', id }, checked: true }); J.JobTemplatesUI.openPreconfirm(); };
    const lines = () => { const o = {}; J.JobTemplatesUI._resolved().lines.forEach((l) => { o[l.name || l.desc] = l.quantity != null ? l.quantity : l.qty; }); return o; };
    pick('jt_ex_siding_whole_house');
    const was = lines();
    J.click('import-qm'); await tick(); bring(J, both);
    const now = lines(), q = (re) => now[Object.keys(now).find((k) => re.test(k))];
    ok('siding, wrap and tear-off take the siding area; starter and corners take theirs', q(/^Remove existing siding/) === 1501 && q(/^House wrap/) === 1501 && q(/^Vinyl siding panels/) === 1501 && q(/starter strip/) === 142 && q(/corner posts/) === 72, now);
    ok('every other line is as it was', Object.keys(was).filter((k) => was[k] !== now[k]).length === 5, Object.keys(was).filter((k) => was[k] !== now[k]));
    const roofWas = J.JobTemplatesUI._resolved().measurements.rawSqft;
    J.click('import-qm'); await tick(); bring(J, wall);
    ok('a wall-only report leaves the roof numbers alone', J.JobTemplatesUI._resolved().measurements.rawSqft === roofWas, roofWas);
    // measureOneFormat (off) says where the ROOF numbers came from: a wall-only report is not that.
    J.NBDFlags = { enabled: (f) => f === 'measureOneFormat' || f === 'measurePdfImport' }; J.NBDMeasureFormat = require('../docs/pro/js/measure-format.js');
    const from = []; const JT = J.JobTemplates, build = JT.resolveSelection; JT.resolveSelection = function (t, o) { from.push(o && o.measureSource); return build.apply(this, arguments); };
    J.click('import-qm'); await tick(); bring(J, wall); J.JobTemplatesUI._resolved();
    const afterWall = from.pop();
    J.click('import-qm'); await tick(); bring(J, roof); J.JobTemplatesUI._resolved();
    const afterRoof = from.pop();
    ok('a wall-only report is not written down as the source of the roof numbers; a roof report is', afterWall === null && afterRoof && afterRoof.source === 'pdf' && afterRoof.roofSqft > 0, [afterWall, afterRoof]);
  }
  const lp = [{ custom: { name: 'LP SmartSide lap siding, installed', unit: 'SQ' } }, { custom: { name: 'House wrap (whole house)', unit: 'SF' } }];
  ok('LP siding is priced by the square with its 10% waste', P.wallQty(lp, lp[0], wall) === 22, P.wallQty(lp, lp[0], wall));
  const one = [{ custom: { name: 'Vinyl siding panels (D4)', unit: 'SF' } }, { custom: { name: 'House wrap (full elevation)', unit: 'SF' } }];
  ok('the one-side template is never sized to the whole house', one.every((it) => P.wallQty(one, it, wall) === null));

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

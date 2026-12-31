/**
 * tests/crew-spanish-2026-12-25.test.js — the crew's job sheet with Spanish under
 * the English (J-060, plan question 5; docs/pro/js/crew-spanish.js).
 *
 *   1. the words: every catalog name they stand for exists, none twice, and the
 *      list is pinned to VERSION so a changed word takes the "read" mark off;
 *   2. a whole sheet: English kept, Spanish under each known line, typed words
 *      left alone, nothing half translated;
 *   3. nobody fluent has read them: the crew is sent English only;
 *   4. the switch per crew and the send, in production.js.
 *
 * Every job and name is made up. Run: node tests/crew-spanish-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
}

const w = world(true);
const ES = require('../docs/pro/js/crew-spanish.js');
const SP = require('../docs/pro/js/signed-paperwork.js');
const PL = require('../docs/pro/js/production-logic.js');
const CAT = w.NBD_XACT_CATALOG;
const find = (c) => CAT.find(c) || {};
const M = { rawSqft: 2000, pitch: 8, waste: 1.17, ridgeLf: 40, eaveLf: 120, rakeLf: 60, valleyLf: 20, pipes: 6, chimneys: 1, stories: 2, tearOffLayers: 2 };
const payload = (tpl, tier, brand) => JSON.parse(JSON.stringify(w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: tpl }], { tier, jobMode: 'cash', brand, measurements: M }), {})));

// Every fixed phrase the sheet can print, so the pin below covers them all.
const SAMPLE = 'JOB SHEET — x\nFor: x\nAddress: x\nMap: x\nStart: Monday, January 4 · 7:00 am\nStart: the week of Monday, March 1 — exact day to follow\nStart: date to follow\nDays: 2 (through Tuesday, January 5)\n'
  + 'Scope: \nRoof: 20 SQ with waste, 8/12 pitch, 1 story, 2 stories, 1 layer to tear off, 2 layers to tear off\nShingle: x\nWork:\nNotes: x\nMaterials:\n- …and 2 more\nDelivery: Monday, January 4 (x) — on site\nAccess: none noted\nAccess: x';

console.log('\n1. The words');
{
  const names = ES.TERMS.reduce((a, t) => a.concat(t.slice(1)), []);
  const low = names.map((n) => n.toLowerCase());
  ok('no English name is listed twice', new Set(low).size === low.length, low.filter((n, i) => low.indexOf(n) !== i));
  const known = new Set(CAT.items.map((i) => i.name.toLowerCase()));
  (w.NBD_JOB_TEMPLATES || w.JobTemplates.list()).forEach((t) => (t.items || []).forEach((i) => i.custom && known.add(String(i.custom.name).toLowerCase())));
  // Renamed in the catalog on 2026-12-26; estimates signed before that still carry the old name.
  ['drip edge upgrade (code)', 'kickout flashing at roof/wall junction (code)'].forEach((n) => known.add(n));
  // Renamed on 2026-12-28 the same way.
  known.add('closed valley (woven)');
  ok('every English name is one the estimates really use', low.every((n) => known.has(n)), low.filter((n) => !known.has(n)));
  const digest = crypto.createHash('sha256').update(JSON.stringify([ES.TERMS, ES.UNITS, ES.wordList(), ES.withSpanish(SAMPLE, true)])).digest('hex').slice(0, 16);
  ok('the words are the ones version 2 has: change a word, raise VERSION and this pin', ES.VERSION === 2 && digest === 'b52ac1c83865c224', digest);
  ok('no Spanish line carries a price, a phone or a crew', !/\$|\d{3}-\d{4}/.test(ES.wordList()));
  ok('every shingle Joe sells reads as shingles, name kept', ['GAF Timberline NS', 'GAF Timberline HDZ', 'GAF Timberline UHDZ (Impact Class 4)', 'TAMKO Heritage', 'TAMKO Titan XT (Impact Class 3)', 'TAMKO StormFighter Flex (Impact Class 4)', 'TAMKO HailGuard (Class 4, tested beyond)']
    .every((n) => known.has(n.toLowerCase()) && ES.name(n).indexOf('Tejas ' + n.replace(/ \(.*/, '')) === 0));
  ok('a brand part is never called shingles', !ES.name('TAMKO Moisture Guard Tape') && !ES.name('GAF Timberline Ridge Something'));
}

console.log('\n2. A whole sheet');
{
  const bad = [];
  ['jt_fr_economy', 'jt_fr_asphalt_good', 'jt_fr_asphalt_better', 'jt_fr_asphalt_best'].forEach((tpl) => ['economy', 'good', 'better', 'best', 'beyond'].forEach((tier) => ['gaf', 'tamko'].forEach((brand) => {
    let est; try { est = payload(tpl, tier, brand); } catch (e) { return; }
    const fields = w.NBDCustomerEstimateRows.signedPriceSnapshot(est);
    est.signedPrice = { fields, fingerprint: w.NBDCustomerEstimateRows.pricedFingerprint(fields), totalCents: 100, at: SP.SINCE + 1 };
    const text = SP.sheetText(SP.crewSheetFrom(est, {}, find));
    ES.englishOnly(text).forEach((l) => bad.push(l));
  })));
  ok('every work line of a full roof, any package and brand, has Spanish', bad.length === 0, [...new Set(bad)]);

  const lead = { address: '1 Test St', installStart: '2027-01-04', accessNotes: 'Gate code is on the fence. Dog in back.', jobDays: 2,
    crewSheet: { jobId: 'j1', text: 'Roof: 23.4 SQ with waste, 8/12 pitch, 2 stories, 1 layer to tear off\nShingle: GAF Timberline HDZ\nColor: Charcoal\nWork:\n- Drip Edge Aluminum (F-Style), 180 LF\n- Magnetic Nail Sweep\n- Do not remove the Step Flashing Aluminum\n- Step Flashing Aluminum on the left only, 12 EA\nNotes: Start on the back side' } };
  const orders = [{ status: 'planned', store: 'Test Supply', deliveryDate: '2027-01-04', items: [{ qty: 3, unit: 'rolls', name: 'Synthetic Underlayment Standard' }, { qty: 1, unit: 'boxes', name: 'Step Flashing Aluminum' }, { qty: 2, unit: 'EA', name: 'Something typed' }] }];
  const en = PL.jobSheet({ lead, orders, sub: { name: 'Test Crew' } });
  const es = ES.withSpanish(en, true), lines = es.split('\n');
  const under = (l) => { const i = lines.indexOf(l); return i < 0 ? null : lines[i + 1].trim(); };
  ok('the roof line', under('Roof: 23.4 SQ with waste, 8/12 pitch, 2 stories, 1 layer to tear off') === 'Techo: 23.4 cuadros con desperdicio, pendiente 8/12, 2 pisos, quitar 1 capa', es);
  ok('a work line, with its quantity', under('- Drip Edge Aluminum (F-Style), 180 LF') === 'Goterón de aluminio (drip edge), 180 pies lineales', es);
  ok('a job line without one', under('- Magnetic Nail Sweep') === 'Pasar el imán para recoger los clavos');
  ok('material lines, one and many', under('- 3 rolls — Synthetic Underlayment Standard') === '3 rollos, Base sintética (underlayment)' && under('- 1 boxes — Step Flashing Aluminum') === '1 caja, Tapajuntas escalonado de aluminio (step flashing)', es);
  ok('a typed line that names a part is never half translated', under('- Do not remove the Step Flashing Aluminum') === '- Step Flashing Aluminum on the left only, 12 EA' && under('- Step Flashing Aluminum on the left only, 12 EA') === 'Notes / Notas: Start on the back side', es);
  ok('access and notes stay as typed', lines.includes('Access / Acceso: Gate code is on the fence. Dog in back.') && lines.includes('Notes / Notas: Start on the back side'), es);
  ok('the lines with no Spanish are named for the office', ['Do not remove the Step Flashing Aluminum', 'Notes: Start on the back side', '2 EA — Something typed'].every((l) => ES.englishOnly(en).includes(l)), ES.englishOnly(en));
  const words = (t) => t.replace(/[^\w.]+/g, ' ').trim().split(' ');
  const all = words(es); let at = 0;
  ok('every English word is still there, in order', words(en).every((x) => { at = all.indexOf(x, at) + 1; return at > 0; }));
  ok('it ends by saying to follow the English when unsure', /siga el inglés y pregunte antes de empezar\.$/.test(es));
  const dates = ES.withSpanish('Start: Monday, January 4 · 7:00 am\nDays: 2 (through Tuesday, January 5)\nDelivery: Monday, January 4 (Test Supply) — on site\nStart: the week of Monday, March 1 — exact day to follow\nAccess: none noted', true);
  ok('dates', /Empieza: lunes 4 de enero, 7:00 am/.test(dates) && /Días: 2 \(hasta el martes 5 de enero\)/.test(dates) && /Entrega de materiales: lunes 4 de enero \(Test Supply\), ya está en el sitio/.test(dates)
    && /la semana del lunes 1 de marzo/.test(dates) && /Acceso: nada anotado/.test(dates), dates);
  ok('the real sheet\'s start and delivery lines are read too', /Empieza: /.test(es) && /Entrega de materiales: /.test(es), es);

  console.log('\n3. Unchecked words stay in the office');
  ok('no mark, an old mark, a cleared mark: the crew is sent the English sheet, unchanged', [null, {}, { crewSpanish: { version: ES.VERSION + 1 } }, { crewSpanish: { version: 0 } }].every((p) => ES.outgoing(en, p) === en));
  ok('marked: the crew gets both', ES.outgoing(en, { crewSpanish: { version: ES.VERSION, by: 'Test Reader' } }) === es && !/SIN REVISAR/.test(es));
  ok('the copy on screen says it is unchecked', /^ESPAÑOL SIN REVISAR/.test(ES.withSpanish(en, false)));
}

console.log('\n4. The switch and the send');
{
  const js = read('docs/pro/js/production.js');
  ok('the roster form has the switch, off by default', /id="prSubSpanish"' \+ \(x\.spanish === true \? ' checked' : ''\)/.test(js));
  ok('it saves only when the form sent it', /if \('spanish' in input\) c\.sub\.spanish = input\.spanish === true;/.test(js));
  const send = js.slice(js.indexOf('async function jobSheetText'), js.indexOf('// ═══ dashboard: Plan Jobs rows'));
  ok('what is sent is what the preview shows', /await loadSpanish\(sub\);\s*return sheetOf\(lead, orders \|\| \[\], sub\)\.text;[\s\S]*const text = await jobSheetText\(lead, orders\);/.test(send)
    && /const sheet = sheetOf\(l, _cp\.orders, sub\);[\s\S]*esc\(sheet\.text\)/.test(js));
  const page = { document: { getElementById: () => null }, _companyProfile: {} };
  require('vm').runInNewContext(read('docs/pro/js/crew-spanish.js'), { window: page });
  const off = page.NBDCrewSpanish.sheet('Days: 2');
  page._companyProfile = { crewSpanish: { version: ES.VERSION } };
  const on = page.NBDCrewSpanish.sheet('Days: 2');
  ok('unread words: English goes out and the note says so; read words: both go out', off.text === 'Days: 2' && /English only/.test(off.note) && /Días: 2/.test(on.text) && on.note === '', [off, on]);
  const v = (f) => (read(f).match(/crew-spanish\.js\?v=\d+/g) || []);
  ok('both loads ask for the same version', new Set(v('docs/pro/js/production.js').concat(v('docs/pro/js/tenant-account-ui.js'))).size === 1);
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { fails.forEach((f) => console.log('  FAIL ' + f)); process.exit(1); }

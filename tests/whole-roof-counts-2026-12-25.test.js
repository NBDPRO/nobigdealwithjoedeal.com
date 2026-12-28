/**
 * tests/whole-roof-counts-2026-12-25.test.js — the estimate counts the whole roof (J-060).
 *
 * Five real supplier orders were compared with what the engine counted
 * (documentation/projects/SUPPLIER-PRICING-SWEEP-2026-11-09.md). Hips, rakes
 * and valleys were missing from ridge cap, starter and ice & water, step
 * flashing counted one piece per foot, and a steep or two-story roof carried no
 * labor for it. Pinned here:
 *   1. each counting rule, by hand arithmetic;
 *   2. steep and two-story labor is on the estimate only when the roof needs it;
 *   3. an estimate saved before this change keeps its counts and its price;
 *   4. three made-up roofs, before and after, on an insurance scope;
 *   5. a cash roof package costs the customer the same as before;
 *   6. an insurance scope bills the eaves' ice & water once, deep enough for the code.
 *
 * Run: node tests/whole-roof-counts-2026-12-25.test.js
 */
'use strict';
const world = require('./lib/estimate-world');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : ''));
}
const near = (a, b) => Math.abs(Number(a) - b) < 1e-6;

const w = world(true);
const { EstimateLogic: EL, NBD_XACT_CATALOG: CAT, JobTemplates: JT, EstimateV2UI: V2 } = w;
const ROOF = { rawSqft: 2400, pitch: 6, waste: 1.15, ridgeLf: 40, hipLf: 120, eaveLf: 180, rakeLf: 60, valleyLf: 50, wallLf: 30, pipes: 3, chimneys: 1, stories: 1 };
const qty = (codes, m, opts) => {
  const est = EL.resolveEstimate(codes.map((c) => Object.assign({}, CAT.find(c), opts)), Object.assign({}, ROOF, m), { mode: 'insurance' });
  const out = {}; est.lines.forEach((l) => { out[l.code] = l.quantity; });
  return out;
};

console.log('\n1. The counting rules');
{
  const q = qty(['RFG RIDG-ARC', 'RFG RIDG-TAMKO', 'RFG RIDG-GAF', 'RFG STRT', 'RFG STRT-GAF', 'RFG STPF-AL', 'RFG CAP-P', 'RFG DRPE-AL', 'RFG IWS', 'RFG IWS-TAMKO', 'RFG IWS-TAMKO-FC']);
  ['RFG RIDG-ARC', 'RFG RIDG-TAMKO', 'RFG RIDG-GAF'].forEach((c) => ok(c + ': ridge + hips = 160 LF', near(q[c], 160), q[c]));
  ['RFG STRT', 'RFG STRT-GAF'].forEach((c) => ok(c + ': eaves + rakes = 240 LF', near(q[c], 240), q[c]));
  ok('step flashing: 30 LF of wall at 5-5/8 in a course = 64 pieces', near(q['RFG STPF-AL'], 64), q['RFG STPF-AL']);
  ok('cap nails: 100 a square', near(q['RFG CAP-P'], 2760), q['RFG CAP-P']);
  ok('drip edge with no apron on the scope: eaves + rakes = 240 LF', near(q['RFG DRPE-AL'], 240), q['RFG DRPE-AL']);
  ['RFG IWS', 'RFG IWS-TAMKO'].forEach((c) => ok(c + ': 180 LF of eave + 50 LF of valley, 3 ft wide, 3 pipes and a chimney = 7.57 SQ', near(q[c], 7.57), q[c]));
  ok('full-deck ice & water is still the whole deck', near(q['RFG IWS-TAMKO-FC'], 27.6), q['RFG IWS-TAMKO-FC']);
  const hip = qty(['RFG RIDG-PRE', 'RFG HIPC-PRE']);
  ok('hips on their own line are not billed twice', near(hip['RFG RIDG-PRE'], 40) && near(hip['RFG HIPC-PRE'], 120), JSON.stringify(hip));
  const apron = qty(['RFG DRPE-AL', 'RFG GAPR']);
  ok('an eave gets one metal: apron on the eaves, drip edge on the rakes', near(apron['RFG DRPE-AL'], 60) && near(apron['RFG GAPR'], 180), JSON.stringify(apron));
  const none = qty(['RFG RIDG-ARC', 'RFG STPF-AL', 'RFG STRT'], { ridgeLf: 0, hipLf: 0, wallLf: 0, eaveLf: 0, rakeLf: 0 });
  ok('nothing measured, nothing counted', Object.values(none).every((n) => n === 0), JSON.stringify(none));
}

console.log('\n2. Steep and two-story labor');
const REROOFS = ['jt_fr_asphalt_good', 'jt_fr_asphalt_better', 'jt_fr_asphalt_best', 'jt_fr_storm_claim', 'jt_fr_hail_impact', 'jt_fr_tamko_hailguard',
  'jt_fr_full_redeck', 'jt_fr_two_layer_tearoff', 'jt_fr_steep_cutup', 'jt_fr_compact_home', 'jt_sp_designer_shingle_full'];
const lines = (id, m) => {
  const r = JT.resolveSelection([{ templateId: id }], { tier: 'better', jobMode: 'insurance', measurements: Object.assign({}, ROOF, m) });
  return r.lines.filter((l) => /^LAB ADR/.test(l.code) && l.code !== 'LAB ADR-CU').map((l) => l.code).sort().join();
};
REROOFS.forEach((id) => {
  ok(id + ': none on a walkable one-story roof', lines(id, {}) === '', lines(id, {}));
  ok(id + ': steep at 8/12, both steps at 12/12, two-story when it is',
    lines(id, { pitch: 8 }) === 'LAB ADR-SS' && lines(id, { pitch: 12 }) === 'LAB ADR-SS,LAB ADR-VS' && lines(id, { stories: 2 }) === 'LAB ADR-2S',
    [lines(id, { pitch: 8 }), lines(id, { pitch: 12 }), lines(id, { stories: 2 })].join(' | '));
});
{
  const typed = EL.resolveEstimate([CAT.find('LAB ADR-SS')], ROOF, { mode: 'insurance' }).lines;
  ok('one the rep adds by hand stays on the list at 0, to type a quantity into', typed.length === 1 && typed[0].quantity === 0);
}

console.log('\n3. An estimate saved before this change keeps its counts');
{
  const old = JT.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: Object.assign({ qtyRules: 1, }, ROOF, { pitch: 10, stories: 2 }) });
  const q = {}; old.lines.forEach((l) => { q[l.code] = l.quantity; });
  ok('ridge, starter, ice & water and step flashing count as they did', near(q['RFG RIDG-ARC'] || q['RFG RIDG-GAF'], 40) && near(q['RFG STRT'] || q['RFG STRT-GAF'], 180) && near(q['RFG STPF-AL'], 30), JSON.stringify(q));
  ok('no steep or two-story line appears on it', !old.lines.some((l) => /^LAB ADR/.test(l.code)));
  const fresh = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: ROOF }), {});
  ok('a new estimate is stamped with today\'s rules and the labor it may need later', fresh.qtyRules === EL.QTY_RULES && fresh.autoCodes.join() === 'LAB ADR-2S,LAB ADR-SS,LAB ADR-VS', fresh.qtyRules + ' ' + fresh.autoCodes);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs/pro/js/estimate-v2-ui.js'), 'utf8');
  ok('a reopened estimate with no stamp opens on the old rules', /qtyRules:\s+Number\(doc\.qtyRules\) \|\| 1,/.test(src));
  ok('a cleared scope starts on today\'s', /state\.scope = \[\];\s*\n\s*delete state\.measurements\.qtyRules;/.test(src));
}

const scopeCodes = (id) => (w.NBD_JOB_TEMPLATES || []).find((t) => t.id === id).items.map((i) => i.code).filter((c) => /IWS/.test(c));

console.log('\n4. Three made-up roofs, line by line (catalog costs, no company book)');
const ROOFS = {
  'gable, 6/12, one story, no walls': { rawSqft: 2000, pitch: 6, waste: 1.15, ridgeLf: 50, hipLf: 0, eaveLf: 100, rakeLf: 80, valleyLf: 0, wallLf: 0, pipes: 3, chimneys: 1, stories: 1 },
  'hip roof, 8/12, one story': { rawSqft: 2600, pitch: 8, waste: 1.15, ridgeLf: 30, hipLf: 140, eaveLf: 210, rakeLf: 0, valleyLf: 30, wallLf: 20, pipes: 3, chimneys: 1, stories: 1 },
  'two-story, 10/12, valleys and walls': { rawSqft: 3200, pitch: 10, waste: 1.15, ridgeLf: 70, hipLf: 60, eaveLf: 220, rakeLf: 120, valleyLf: 90, wallLf: 60, pipes: 4, chimneys: 1, stories: 2 }
};
const total = (id, mode, tier, m) => JT.resolveSelection([{ templateId: id }], { tier, jobMode: mode, taxOn: false, measurements: m }).totals.total;
const PIN = {
  'gable, 6/12, one story, no walls': [13875, 14050],
  'hip roof, 8/12, one story': [17825, 19800],
  'two-story, 10/12, valleys and walls': [22525, 25225]
};
Object.entries(ROOFS).forEach(([name, m]) => {
  const before = total('jt_fr_storm_claim', 'insurance', 'better', Object.assign({ qtyRules: 1 }, m)), after = total('jt_fr_storm_claim', 'insurance', 'better', m);
  console.log('    ' + name + ': ' + before + ' -> ' + after + ' (+' + ((after / before - 1) * 100).toFixed(1) + '%)');
  ok(name + ' is pinned', PIN[name] && PIN[name].join() === [before, after].join(), before + ',' + after);
});

console.log('\n5. The cash roof package does not move');
Object.entries(ROOFS).forEach(([name, m]) => ['economy', 'good', 'better', 'best', 'beyond'].forEach((t) => {
  const b = total('jt_fr_asphalt_better', 'cash', t, Object.assign({ qtyRules: 1 }, m)), a = total('jt_fr_asphalt_better', 'cash', t, m);
  ok(name + ', ' + t, a === b && a > 0, b + ' -> ' + a);
}));

console.log('\n6. Ice & water at the eaves: one line, at the depth the code asks for');
{
  const ICE = /IWS/;
  const scope = (id, tier, brand, m) => JT.resolveSelection([{ templateId: id }], { tier, jobMode: 'insurance', roofBrand: brand, measurements: Object.assign({}, ROOF, m) }).lines.filter((l) => ICE.test(l.code));
  [['jt_fr_storm_claim', 'better'], ['jt_fr_hail_impact', 'best'], ['jt_fr_tamko_hailguard', 'beyond']].forEach(([id, tier]) => ['gaf', 'tamko'].forEach((b) => {
    const l = scope(id, tier, b, {});
    ok(id + ', ' + b + ': one ice & water line', l.length === 1 && !/^CUP/.test(l[0].code), l.map((x) => x.code).join());
  }));
  const ui = require('fs').readFileSync(require('path').join(__dirname, '..', 'docs/pro/js/estimate-v2-ui.js'), 'utf8');
  ok('no builder preset adds the second line', !/'CUP IWS-E'/.test(ui));
  ok('the wind repair keeps its own, and only, one', scopeCodes('jt_se_wind_section_repair').join() === 'CUP IWS-E');
  ok('HailGuard still covers the whole deck', near(scope('jt_fr_tamko_hailguard', 'beyond', 'tamko', {})[0].quantity, 27.6));

  const ice = (m) => qty(['RFG IWS'], m)['RFG IWS'];
  ok('no overhang typed: one 3 ft course, the openings and the valleys', near(ice({}), 7.57), ice({}));
  ok('12 in overhang at 6/12 takes a second course; the valleys count once', near(ice({ eaveOverhangIn: 12 }), 12.97), ice({ eaveOverhangIn: 12 }));
  // The course has to end 24 in inside the wall line, measured up the slope.
  [[4, 9, 1], [4, 11, 2], [6, 8, 1], [6, 9, 2], [8, 6, 1], [8, 7, 2], [12, 1, 1], [12, 2, 2], [12, 24, 2], [12, 30, 3]].forEach(([pitch, eaveOverhangIn, n]) => {
    const c = EL.buildContext({ pitch, eaveOverhangIn }).iceCourses;
    ok(pitch + '/12 with ' + eaveOverhangIn + ' in of overhang: ' + n + ' course(s)', c === n, c);
  });
  ['', null, undefined, 'x', -5, 0].forEach((v) => ok('overhang ' + JSON.stringify(v) + ' is not measured: one course', EL.buildContext({ eaveOverhangIn: v }).iceCourses === 1));
  ok('an estimate on the old rules ignores it', near(ice({ eaveOverhangIn: 24, qtyRules: 1 }), 5.4));
  const saved = JT.buildEstimatePayload(JT.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: Object.assign({ eaveOverhangIn: 12 }, ROOF) }), {});
  ok('it is saved, and the builder saves and reopens it', saved.eaveOverhangIn === 12 && /eaveOverhangIn:\s+num\(state\.measurements\.eaveOverhangIn\)/.test(ui) && /eaveOverhangIn:\s+Number\(doc\.eaveOverhangIn\) \|\| 0/.test(ui));
}

console.log('\n7. A blank eave overhang is said out loud on an insurance scope');
{
  const fs = require('fs'), path = require('path');
  const note = (m, o, codes, over) => EL.eaveIceNote(EL.resolveEstimate((codes || ['RFG IWS']).map((c) => Object.assign({}, CAT.find(c), over)), Object.assign({}, ROOF, m), { mode: 'insurance' }).lines,
    Object.assign({}, ROOF, m), Object.assign({ insurance: true }, o));
  ok('Ohio, blank: it asks for the overhang', /overhang is blank/.test(note({})) && /Ohio/.test(note({})), note({}));
  ok('every eave ice & water line asks', ['RFG IWS-GAF-WW', 'RFG IWS-GAF-SG', 'RFG IWS-TAMKO', 'RFG IWS-HT'].every((c) => /overhang is blank/.test(note({}, {}, [c]))));
  ok('Ohio, typed: nothing to say', note({ eaveOverhangIn: 12 }) === '' && note({ eaveOverhangIn: 4 }) === '');
  ok('Kentucky, blank: one row, and not a code item', /^Kentucky/.test(note({}, { kentucky: true })) && !/overhang is blank/.test(note({}, { kentucky: true })));
  ok('Kentucky, a typed overhang that adds a row: it says so', /extra eave rows/.test(note({ eaveOverhangIn: 12 }, { kentucky: true })));
  ok('quiet on cash, a full deck, a typed quantity, no eaves, and an old estimate',
    [note({}, { insurance: false }), note({}, {}, ['RFG IWS-TAMKO-FC']), note({}, {}, ['RFG IWS'], { _qtyOverride: 4 }), note({ eaveLf: 0 }), note({ qtyRules: 1 })].every((t) => t === ''));
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  ok('both screens show it', /_eaveIceHtml\(line, escLocal\)/.test(read('docs/pro/js/estimate-v2-ui.js')) && /eaveIceHtml\(lines, leadAddr\)/.test(read('docs/pro/js/job-templates-ui.js')));
  // 2018 Kentucky Residential Code, Formal Interpretation 2021-1: no ice barrier on houses.
  const ice = CAT.items.filter((i) => /IWS|RNB-MEM/.test(i.code));
  ok('no ice & water item cites a Kentucky code section, or says Kentucky requires it', ice.length > 6 && ice.every((i) => !(i.codeRefs && i.codeRefs.ky) && !i.ky && !/NKY|Kentucky/.test(i.reason || '')), ice.map((i) => i.code + ':' + i.ky).join());
}

console.log('\n8. On the paper and on the screen');
{
  w.NBDJurisdiction = require('../docs/pro/js/ky-insurance-law.js');
  const est = JT.resolveSelection([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', roofBrand: 'gaf', measurements: ROOF });
  const row = (address) => {
    const html = w.EstimateFinalization.formatInsuranceScope({ lines: est.lines, total: 1, mode: 'insurance' }, { customer: { name: 'Pat', address }, claim: {}, estimate: {} }).html;
    return html.split('<tr>').find((r) => /IWS/.test(r)) || '';
  };
  const oh = row('1 Main St, Cincinnati, OH 45202'), ky = row('1 Main St, Covington, KY 41011');
  ok('an Ohio scope marks the eave ice & water as code', /code-req/.test(oh) && /residential code/.test(oh), oh.slice(0, 300));
  ok('a Kentucky scope does not, and cites no Kentucky section', ky.length > 0 && !/code-req/.test(ky) && !/KRC/.test(ky), ky.slice(0, 300));


  // Lincoln, 2026-12-26: a scope cites the code of the state the house is in.
  const CITED = ['RFG IWS', 'RFG IWS-GAF-WW', 'RFG IWS-GAF-SG', 'RFG IWS-TAMKO', 'CUP IWS-E', 'CUP DRPE', 'CUP VNT-R'];
  const paper = (address) => w.EstimateFinalization.formatInsuranceScope({ lines: CITED.map((c) => Object.assign({ quantity: 1 }, CAT.find(c))), total: 1, mode: 'insurance' }, { customer: { name: 'Pat', address }, claim: {}, estimate: {} }).html.replace(/&#0?39;/g, "'");
  const summary = (html) => (html.split('Building Code Justification Summary')[1] || '').split('</table>')[0];
  const po = paper('1 Main St, Cincinnati, OH 45202'), pk = paper('1 Main St, Covington, KY 41011'), pn = paper('');
  ok('a Kentucky scope never says Ohio\'s code requires the eave ice & water', !/Ohio's residential code/.test(pk) && pk.split('Ice and water shield at the eaves and valleys.').length === 6, pk.split('Ice and water shield at the eaves and valleys.').length);
  ok('...prints no code section on those lines, and leaves them out of the code summary', !/905\.1\.2/.test(pk) && !/Ice &amp; Water/.test(summary(pk)));
  ok('...and still lists what Kentucky has a section for, citing Kentucky only', /KY KRC R806/.test(summary(pk)) && !/OH (OBC|RCO)|IRC IRC/.test(pk));
  ok('an Ohio scope keeps the Ohio sentence and cites Ohio only', /Required at the eaves by Ohio's residential code/.test(po) && /OH RCO R905\.1\.2/.test(summary(po)) && !/KY KRC|IRC IRC/.test(po));
  ok('drip edge is in Kentucky\'s code summary and not in Ohio\'s, whose code only points to the maker\'s instructions', /905\.2\.8\.5/.test(summary(pk)) && !/905\.2\.8\.5/.test(po) && /Drip Edge/.test(po));
  ok('with no state in the address, no code section prints until it is known', !/OH RCO|KY KRC|IRC IRC|Justification Summary/.test(pn));

  const body = () => w.document.getElementById('jtModalBody').innerHTML;
  const preview = (address, mode, overhang) => {
    w._leads = [{ id: 'L1', name: 'Pat', address }];
    w.JobTemplatesUI.openPicker({ leadId: 'L1' });
    w.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_storm_claim' }, checked: true });
    w.JobTemplatesUI.openPreconfirm();
    w.click('set-jobmode', mode);
    [['rawSqft', 2400], ['eaveLf', 180], ['eaveOverhangIn', overhang]].forEach(([k, v]) => w.input({ dataset: { jtMeas: k }, value: String(v) }));
    w.click('set-permit', 'no'); // the quote asks first (Joe, 2026-12-26)
    w.click('go-preview');
    const html = body(), paper = html.split('jt-createbar');
    w.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_storm_claim' }, checked: false });
    return { paper: paper[0], bar: paper[1] || '' };
  };
  const a = preview('1 Main St, Cincinnati, OH 45202', 'insurance', 0);
  ok('Job Templates: a blank overhang shows beside Create, never on the customer paper', /overhang is blank/.test(a.bar) && !/overhang/i.test(a.paper) && /create-estimate/.test(a.bar), a.bar.slice(0, 200));
  ok('...and Create still works', !/create-estimate"[^>]*disabled/.test(a.bar));
  ok('...it goes once the overhang is typed', !/overhang/i.test(preview('1 Main St, Cincinnati, OH 45202', 'insurance', 12).bar));
  ok('...cash shows nothing', !/overhang/i.test(preview('1 Main St, Cincinnati, OH 45202', 'cash', 0).bar));
  ok('...a Kentucky customer gets the Kentucky note', /Kentucky’s residential code/.test(preview('1 Main St, Covington, KY 41011', 'insurance', 0).bar));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }

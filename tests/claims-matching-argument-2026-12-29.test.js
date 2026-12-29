/**
 * tests/claims-matching-argument-2026-12-29.test.js
 *
 * Joe's firm rule: claims work never argues "matching". It argues shingle
 * compatibility, availability and repairability.
 *
 * THE GAP (plan check 2026-12-29): five plain matching arguments went through
 * the claim-wording filter with no hit, and three papers that go to an insurer
 * (Supplement Request, Roof Damage Report, the rep notes on an insurance scope)
 * never ran the filter at all. The "Inspected" stage email told a homeowner to
 * file a claim and offered to help file it (KRS 367.628).
 *
 * Runs the real filter, the real renderers and the real email templates.
 * Run: node tests/claims-matching-argument-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + detail : '')); }
}

const CW = require('../docs/pro/js/claim-wording-filter.js');
const SERVER = require('../functions/claim-wording-filter.js');
const SOCIAL = require('../functions/social-claim-wording.js');
const matching = (F, s, rules) => F.scanText(s, rules).filter((h) => /^matching-/.test(h.rule)).length > 0;

const ARGUES = [
  'Ohio law requires matching shingles across the whole roof.',
  'The repair must give a reasonably uniform appearance within the line of sight.',
  'New shingles will not match the weathered ones, so replace all slopes.',
  'OAC 3901-1-54 requires a uniform appearance.',
  'Mismatched color on the south slope.',
  'The carrier owes a roof that matches.',
  'No matching shingle is available, so the full roof should be replaced.',
  'Replace all siding so every elevation matches.',
  'Matching is required on the front slope.',
  'Cite the Ohio matching statute.',
  "The new siding won't match exactly, so the entire house needs siding.",
  // Lincoln, 2026-12-29: an ordinary word in the sentence no longer excuses the argument.
  'Ohio law requires matching shingles across the whole roof, ridge caps included.',
  'The carrier owes matching shingles on every slope, as the photos show.',
  'Mismatched shingles on the south slope around the nails.',
  'Replace the undamaged slopes for a consistent appearance.',
  'Replace all slopes so the roof has a similar look.',
  'The insurer owes like kind and quality across the undamaged slopes.',
];
const FINE = [
  'The original shingle is discontinued and no compatible shingle is available.',
  'The shingles are too brittle to repair.',
  'Drywall patch, similar texture.',
  'The carrier estimate agrees with our measurements for the roof.',
  'Fascia wrap, in the closest available color.',
  'GAF requires compatible hip and ridge from the same product line.',
  'Previous repair visible near the chimney.',
  'Replace the damaged shingles with like kind and quality.',
];
// Outside a paper, a sentence that only compares figures, or tells a cash
// customer what to expect, still passes. On a paper the word goes too.
const NOT_ON_A_PAPER = [
  'Weathered existing gutters will not match new stock exactly.',
  'The invoice does not match the shingle order.',
  'We match any written roof price.',
  'Fascia wrap, color to match trim.',
  'Drywall patch with texture match.',
  'Matching hip and ridge caps.',
];
console.log('\nThe rule, in all three copies');
[['browser', CW], ['server', SERVER], ['social', SOCIAL]].forEach(([n, F]) => {
  ARGUES.forEach((s) => ok(n + ' catches: ' + s, matching(F, s)));
  FINE.forEach((s) => ok(n + ' leaves: ' + s, !matching(F, s, F.PAPER_RULES) && F.cleanText(s) === s));
  NOT_ON_A_PAPER.forEach((s) => ok(n + ' takes it off a paper, not out of a chat: ' + s, !matching(F, s) && F.cleanText(s) === ''));
});
ok('the browser and server copies are the same file', read('docs/pro/js/claim-wording-filter.js') === read('functions/claim-wording-filter.js'));
ok('only the arguing sentence goes, the rest stays', CW.cleanText('Two slopes took hail. New shingles will not match, so replace all slopes. The ridge is cracked.') === 'Two slopes took hail. The ridge is cracked.');

console.log('\nCaptions and bot filings');
{
  const { safeCaption } = require('../functions/photo-caption-safety.js');
  ok('a caption loses the argument and keeps the rest', safeCaption('Creased shingle tab. New shingles will not match this roof.').trim() === 'Creased shingle tab.');
  ok('a plain caption is untouched', safeCaption('Creased shingle tab on the south slope.') === 'Creased shingle tab on the south slope.');
  const { claimWordingProblem } = require('../functions/agent-mcp-logic.js');
  ok('a filing that argues matching is refused with the fix', /compatible, available or repairable/.test(claimWordingProblem(ARGUES[0]) || ''));
  ok('a plain filing passes', claimWordingProblem('The shingle is discontinued. Order a sample from QXO.') === null);
}

// ── The papers ──
function docEnv(withFilter) {
  const toasts = [];
  const win = { _brand: () => ({ legalName: 'Test Roofing' }), showToast: (m) => toasts.push(m) };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
  const sandbox = {
    window: win,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON,
  };
  vm.createContext(sandbox);
  if (withFilter) vm.runInContext(read('docs/pro/js/claim-wording-filter.js'), sandbox);
  ['document-generator.js', 'document-generator-templates.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sandbox, { filename: f }));
  return { DG: win.NBDDocGen, toasts };
}
const BAD = 'New shingles will not match, so replace all slopes.';
const GOOD = 'The shingle is discontinued.';
const throwsNoFilter = (fn) => { try { fn(); return false; } catch (e) { return /filter not loaded/.test(e.message); } };

console.log('\nSupplement Request');
{
  const { DG, toasts } = docEnv(true);
  const data = { homeownerName: 'Pat', supplementItems: [{ item: 'Starter strip', qty: 1, unit: 'LF', price: 2 }], justification: GOOD + ' ' + BAD };
  const html = DG.renderSupplementRequest(data);
  ok('keeps the good sentence', html.includes(GOOD));
  ok('drops the matching argument', !html.includes('will not match'));
  ok('keeps the line item', html.includes('Starter strip'));
  ok('tells the rep what was taken out', toasts.length === 1 && /justification/.test(toasts[0]), toasts.join('|'));
  DG.renderSupplementRequest(data);
  ok('and says it once, not on every redraw', toasts.length === 1);
  ok('no justification left: no empty heading', !/Justification/.test(DG.renderSupplementRequest({ justification: BAD })));
  const stop = (item) => { try { DG.renderSupplementRequest({ supplementItems: [{ item: 'Starter strip', qty: 1, unit: 'LF', price: 2 }, { item, qty: 1, unit: 'SQ', price: 9 }] }); return null; } catch (e) { return e; } };
  const hit = stop('Shingles to match the front slope');
  ok('a priced line with claim wording stops the paper and names the line', !!hit && hit.nbdStop === true && /Line 2/.test(hit.message) && /Reword/.test(hit.message), hit && hit.message);
  ok('...even when only part of the line would go', !!stop('Ridge cap. Match the rest of the roof.'));
  ok('...and a clean line prints', stop('Compatible ridge cap') === null);
  const bare = docEnv(false).DG;
  ok('no filter: it refuses to print the words', throwsNoFilter(() => bare.renderSupplementRequest({ justification: GOOD })));
}

console.log('\nRoof Damage Report');
{
  const { DG } = docEnv(true);
  const html = DG.renderInspectionInsurance({ homeownerName: 'Pat', damageType: 'Hail', damageNotes: GOOD + ' ' + BAD, scopeItems: ['Replace the ridge cap', 'Replace all slopes so the roof matches'] });
  ok('keeps the damage type, the good note and the good scope line', html.includes('Hail') && html.includes(GOOD) && html.includes('Replace the ridge cap'));
  ok('drops the argument from the notes and the scope', !html.includes('will not match') && !html.includes('so the roof matches'));
  ok('no filter: it refuses to print the words', throwsNoFilter(() => docEnv(false).DG.renderInspectionInsurance({ damageNotes: GOOD })));
}

console.log('\nInsurance scope notes');
{
  const load = (withFilter) => {
    const window = {}; window.window = window;
    const sb = { window, document: { addEventListener() {} }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout };
    vm.createContext(sb);
    if (withFilter) vm.runInContext(read('docs/pro/js/claim-wording-filter.js'), sb);
    vm.runInContext(read('docs/pro/js/estimate-finalization.js'), sb);
    return window.EstimateFinalization;
  };
  const est = (mode) => ({ mode, total: 1, lines: [{ code: 'X', name: 'Ridge cap', quantity: 1, unit: 'LF', repNote: GOOD + ' ' + BAD }] });
  const meta = { customer: { name: 'Pat', address: '1 Main St, Mason, OH 45040' }, claim: {}, estimate: {} };
  const html = load(true).formatInsuranceScope(est('insurance'), meta).html;
  ok('keeps the good sentence of a rep note', html.includes(GOOD));
  ok('drops the matching argument', !html.includes('will not match'));
  ok('no filter: it refuses to print the note', throwsNoFilter(() => load(false).formatInsuranceScope(est('insurance'), meta)));
  ok('a cash copy is left alone, filter or not', load(false).formatInsuranceScope(est('cash'), meta).html.includes('will not match'));
}

console.log('\nStage emails');
{
  const src = read('docs/pro/js/email_system.js');
  const bodies = [...src.matchAll(/body: `([^`]*)`/g)].map((m) => m[1]);
  ok('read the templates (positive control)', bodies.length >= 12, bodies.length);
  const hits = bodies.flatMap((b) => CW.scanText(b).map((h) => h.rule + ': ' + h.sentence));
  ok('no stage email trips a claim-wording rule', hits.length === 0, hits.join('\n      '));
  const inspected = /inspected: \{[\s\S]*?body: `([^`]*)`/.exec(src)[1];
  ok('the Inspected email leaves filing to the homeowner', /decide whether to file a claim/.test(inspected) && /That choice is yours/.test(inspected));
  ok('...and offers no filing help', !/recommend filing|assist with|walk you through/i.test(inspected));
  const meeting = /adjuster_meeting_scheduled: \{[\s\S]*?body: `([^`]*)`/.exec(src)[1];
  ok('the adjuster email comes only if asked', /If you ask me to/.test(meeting) && !/I'll be there|I'll arrive/.test(meeting));
  ok('no stage email promises the adjuster misses nothing', !/ensure nothing is missed/.test(src + read('functions/email-functions.js')));
}

console.log('\nLoad order');
{
  const sl = read('docs/pro/js/script-loader.js');
  const docgen = sl.slice(sl.indexOf('docgen: ['), sl.indexOf(']', sl.indexOf('docgen: [')));
  ok('the document bundle loads the filter before the generator', docgen.indexOf('claim-wording-filter.js') > 0 && docgen.indexOf('claim-wording-filter.js') < docgen.indexOf('js/document-generator.js'));
  const keys = new Set([...(sl + read('docs/pro/customer.html') + read('docs/pro/template-builder.html')).matchAll(/claim-wording-filter\.js\?v=(\d+)/g)].map((m) => m[1]));
  ok('one version key for the filter everywhere', keys.size === 1, [...keys].join());
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

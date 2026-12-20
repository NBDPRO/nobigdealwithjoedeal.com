/**
 * tests/caption-hint-cost-per-sold-2026-12-17.test.js — Summit #26 + #57.
 *
 * Part A (#26, Joe 2026-12-17): a photo note says what is seen, with a size,
 * and never names a cause ("creased shingle, 2 in.", not "wind damage").
 * photo-engine.js's capture screen (the "Notes" box that becomes the photo's
 * report caption, `description`) gets:
 *   - a placeholder in that style,
 *   - a soft rep-only tip that shows when the note names a cause word
 *     (wind, hail, storm, cause/caused, "damage from") and hides otherwise,
 *   - nothing that blocks Save: the Save handler never reads the helper.
 * Neither the placeholder nor the tip can reach a printed report: the report
 * reads photo fields (photo-report.js _captionRaw), never DOM hints.
 *
 * Part B (#57, cost per SOLD job): already built, so not duplicated. This
 * file pins the existing math instead (numbers-logic.js sourceTable
 * costPerWonCents: spend / won jobs, null at 0 won) and the two owner screens
 * that show it ("Cost / job won" in Reports > Lead Sources and the Sunday
 * week review).
 *
 * Zero deps.  Run: node tests/caption-hint-cost-per-sold-2026-12-17.test.js
 */
'use strict';

const path = require('path');
const { read, sliceFn, parseTags, cssRule, loadInVm } = require('./lib/src-kit');

const ENGINE = read('docs/pro/js/photo-engine.js');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

console.log('CAPTION HINT — placeholder + soft cause-word tip (photo-engine.js)');

// ── the helper, run from the whole shipped file ────────────────────────────
let PE = null;
try {
  const ctx = loadInVm('docs/pro/js/photo-engine.js', {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true }, addEventListener() {}, setTimeout, clearTimeout,
    _user: { uid: 'u1' }, _db: {}, _storage: {}, _auth: {},
  }, { dom: true });
  PE = ctx.PhotoEngine;
} catch (e) { console.log('  load error: ' + e.message); }
const captionCauseWords = PE && PE.captionCauseWords;
ok('PhotoEngine loads and exposes captionCauseWords', typeof captionCauseWords === 'function');

if (typeof captionCauseWords === 'function') {
  const hit = (t) => captionCauseWords(t).length > 0;
  ok('"wind damage" fires the tip', hit('wind damage'));
  ok('"creased shingle, 2 in." does not', !hit('creased shingle, 2 in.'));
  ok('"Hail hit on ridge cap" fires (case-insensitive)', hit('Hail hit on ridge cap'));
  ok('"storm caused lifted tab" fires', hit('storm caused lifted tab'));
  ok('"damage from the tree" fires', hit('damage from the tree'));
  ok('"lifted tab, 3 in., caused by" fires', hit('lifted tab, 3 in., caused by'));
  ok('"window trim gap, 1/4 in." does not (wind is a whole word)', !hit('window trim gap, 1/4 in.'));
  ok('"missing shingle, 12 in. x 8 in." does not', !hit('missing shingle, 12 in. x 8 in.'));
  ok('"because" does not fire on "cause"', !hit('loose because nail backed out'));
  ok('empty / null note does not fire', !hit('') && !hit(null) && !hit(undefined));
  const w = captionCauseWords('Wind damage, wind and HAIL');
  ok('words come back lower-case, each once', JSON.stringify(Array.from(w)) === JSON.stringify(['wind', 'hail']), JSON.stringify(w));
  ok('the regex is reused safely (global flag does not carry state between calls)',
    hit('wind damage') && hit('wind damage') && !hit('creased shingle, 2 in.'));
}

// ── the capture screen markup (structure, not spelling) ────────────────────
const PREVIEW = sliceFn(ENGINE, 'showPreview', { unique: true }) || '';
ok('showPreview found', PREVIEW.length > 100);
const dom = parseTags(PREVIEW);
const box = dom.byId('photo-description');
const tip = dom.byId('photo-caption-note');
ok('Notes box is a textarea', !!box && box.tag === 'textarea');
ok('Notes box placeholder is in the see-it + size style',
  !!box && box.attrs.placeholder === 'What you see + size, e.g. creased shingle, 2 in.', box && box.attrs.placeholder);
ok('Notes box points at the tip for screen readers', !!box && box.attrs['aria-describedby'] === 'photo-caption-note');
ok('no on*= attribute on the Notes box or the tip',
  !!box && !!tip && Object.keys(box.attrs).concat(Object.keys(tip.attrs)).every((k) => !/^on/i.test(k)));
ok('tip starts hidden, announces politely', !!tip && tip.has('hidden') && tip.attrs.role === 'status' && tip.classes.includes('pe-caption-note'));
ok('tip text is the rep-only wording', !!tip && tip.text.trim() === 'Tip: say what you see and its size, not the cause.', tip && tip.text);
ok('tip sits right after the Notes box', !!box && !!tip && box.parent === tip.parent);
ok('tip toggles on input via captionCauseWords (addEventListener, no inline handler)',
  /descEl\.addEventListener\('input', \(\) => \{ causeNote\.hidden = captionCauseWords\(descEl\.value\)\.length === 0; \}\)/.test(PREVIEW));
const SAVE = sliceFn(PREVIEW, 'saveBtn.onclick') || '';
ok('Save never consults the cause check (the tip never blocks saving)',
  SAVE.length > 50 && !/captionCauseWords|photo-caption-note|causeNote/.test(SAVE));

const INJ = sliceFn(ENGINE, 'injectStyles', { unique: true }) || '';
const tick = INJ.indexOf('const styles = `') + 'const styles = `'.length;
const CSS = tick > 20 ? INJ.slice(tick, INJ.indexOf('`', tick)) : '';
const hiddenRule = cssRule(CSS, '.pe-caption-note[hidden]');
const tipRule = cssRule(CSS, '.pe-caption-note');
ok('[hidden] tip really hides (CSS)', !!hiddenRule && hiddenRule.display === 'none');
ok('tip colour is a theme token, not a hex', !!tipRule && tipRule.color === 'var(--m)', tipRule && tipRule.color);

// Not on a customer surface: the report builders never print the hint/tip.
['photo-report.js', 'inspection-report-engine.js', 'customer-photo-report-picker.js', 'portal.js'].forEach((f) => {
  const s = read('docs/pro/js/' + f);
  ok(f + ' carries neither the placeholder nor the tip',
    s.indexOf('creased shingle, 2 in.') < 0 && s.indexOf('not the cause') < 0);
});

console.log('\nCOST PER SOLD JOB — already built (numbers-logic.js costPerWonCents)');

const N = require(path.join(__dirname, '..', 'docs/pro/js/numbers-logic.js'));
const WON = N.WON_KEYS[0];
const lead = (id, src, stage, leadCost) => ({ id, source: src, stage, leadCost, createdAt: '2026-11-10T15:00:00Z' });
{
  // $300 of Thumbtack spend (three $100 leads), one sold → $300 per sold job.
  const t = N.sourceTable([lead('a', 'Thumbtack', WON, 100), lead('b', 'Thumbtack', 'new', 100), lead('c', 'Thumbtack', 'new', 100)], {});
  const r = t.rows.filter((x) => x.source === 'Thumbtack')[0];
  ok('spend $300, 1 sold → costPerWonCents 30000', r && r.spendCents === 30000 && r.won === 1 && r.costPerWonCents === 30000,
    JSON.stringify(r));
  ok('All sources total matches', t.totals.costPerWonCents === 30000);
}
{
  const t = N.sourceTable([lead('a', 'Thumbtack', 'new', 100), lead('b', 'Thumbtack', 'new', 100)], {});
  const r = t.rows[0];
  ok('0 sold → costPerWonCents null (screens show —)', r && r.won === 0 && r.costPerWonCents === null && t.totals.costPerWonCents === null);
}
{
  const t = N.sourceTable([lead('a', 'Thumbtack', WON, 100), lead('b', 'Thumbtack', WON, 100), lead('c', 'Thumbtack', WON, 101)], {});
  ok('result is whole cents (30100 / 3 rounds)', t.rows[0].costPerWonCents === Math.round(30100 / 3));
}
{
  const t = N.sourceTable([lead('a', 'Referral', WON, 0)], {});
  ok('no spend → null, never $0', t.rows[0].costPerWonCents === null);
}
const ROI = read('docs/pro/js/lead-source-roi.js'), WR = read('docs/pro/js/week-review.js');
ok('Reports > Lead Sources shows Cost / job won with — for null',
  ROI.indexOf("'Cost / job won'") > 0 && /costPerWonCents == null \? '—'/.test(ROI));
ok('Sunday week review shows Cost / job won with — for null',
  WR.indexOf('<th>Cost / job won</th>') > 0 && /costPerWonCents == null \? '—'/.test(WR));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }

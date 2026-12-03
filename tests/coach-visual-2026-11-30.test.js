/**
 * tests/coach-visual-2026-11-30.test.js
 *
 * The coach's one small token sheet (audit 2026-11-29, coach big upgrade 6), in docs/pro/daily-success/css/workout-coach.css:
 *   1. a five-step type scale on :root with a 12px floor, and every font size in the sheet reads it (the 18px / 28px glyphs and
 *      big number excepted, and the workout clock's face, .wc-clk-time, read across the gym: coach-12, and the guided set's weight x reps, .wc-gd-target: coach-16)
 *   2. the lines a lifter reads mid-set (target, last time, previous set, plates) are on the 13px step
 *   3. one button base: every .btn on the card and in the logger is a 44px target at 13px
 *   4. one chip on the light cards: the food and progress chips share a rule
 * Screenshots: documentation/qa/coach-visual-2026-11-30/.
 *
 * Run: node tests/coach-visual-2026-11-30.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

// a small rule reader: [{ selectors: [...], decls: { prop: value } }], comments and @media blocks left out; a comma inside
// :where(...) does not split a selector
const splitSel = (sel) => {
  const out = []; let depth = 0, cur = '';
  for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; }
  out.push(cur.trim()); return out;
};
function readRules(file) {
const CSS = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'css', file), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [];
{
  let depth = 0, buf = '', sel = '';
  for (const ch of CSS) {
    if (ch === '{') { if (depth === 0) { sel = buf.trim(); buf = ''; } else buf += ch; depth++; }
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        if (!sel.startsWith('@')) {
          const decls = {};
          buf.split(';').forEach((d) => { const i = d.indexOf(':'); if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim(); });
          rules.push({ selectors: splitSel(sel), decls });
        }
        buf = '';
      } else buf += ch;
    } else buf += ch;
  }
}
return rules;
}
const rules = readRules('workout-coach.css');
const decl = (s) => Object.assign({}, ...rules.filter((r) => r.selectors.includes(s)).map((r) => r.decls));
const root = decl(':root');
const size = (v) => { const t = /^var\((--wc-fs-\d)\)$/.exec(String(v || '')); const px = /^(\d+)px$/.exec(t ? root[t[1]] : String(v || '')); return px ? Number(px[1]) : NaN; };

console.log('\n1. the scale');
{
  const steps = [1, 2, 3, 4, 5].map((n) => size(root['--wc-fs-' + n]));
  ok('five steps on :root, 12px and up, rising', steps.every((x) => x >= 12) && steps.every((x, i) => i === 0 || x > steps[i - 1]), JSON.stringify(steps));
  const all = rules.flatMap((r) => r.decls['font-size'] ? [{ sel: r.selectors.join(','), v: r.decls['font-size'] }] : []);
  const loose = all.filter((x) => !/^var\(--wc-fs-[1-5]\)$/.test(x.v) && !['18px', '28px'].includes(x.v) && x.sel !== '.wc-clk-time' && x.sel !== '.wc-gd-target');
  ok('every font size reads the scale (' + all.length + ' rules)', all.length > 50 && loose.length === 0, JSON.stringify(loose.slice(0, 5)));
  ok('nothing in the sheet is under 12px', all.every((x) => size(x.v) >= 12), JSON.stringify(all.filter((x) => !(size(x.v) >= 12)).slice(0, 5)));
}

console.log('\n2. the lines read mid-set');
for (const [s, what] of [['.wc-target', 'target'], ['.wc-last', 'last time'], ['.wc-prev', 'previous set'], ['.wc-plates', 'plates']]) {
  ok(what + ' (' + s + ') is 13px or more', size(decl(s)['font-size']) >= 13, decl(s)['font-size']);
}

console.log('\n3. one button base');
{
  const BASE = ':where(#wcCard, #wcOverlay) .btn';
  const d = decl(BASE);
  ok('every .btn on the coach card (#wcCard) and in its logger (#wcOverlay) is a 44px target at 13px', /^44px$/.test(d['min-height'] || '') && size(d['font-size']) >= 13, JSON.stringify(d));
  // .wc-card and .wc-ov are also the shells of the other Daily Success cards and sheets: the base is not put on those
  ok('...and only there, not on every card and sheet of the page', !rules.some((r) => r.selectors.some((x) => /^\.wc-(card|ov) \.btn$/.test(x))));
  // :where() adds no weight, so the base beats the page .btn only by coming later, and a one-class rule further down wins over it
  ok('the base adds no weight of its own', BASE.replace(/:where\([^)]*\)/, '').trim() === '.btn');
  const i = rules.findIndex((r) => r.selectors.includes(BASE));
  for (const sel of ['.wc-fat-btn', '.wc-restore-pick']) {
    const j = rules.findIndex((r) => r.selectors.includes(sel) && r.decls['font-size']);
    ok(sel + ' keeps its own 14px (a one-class rule after the base)', i >= 0 && j > i && size(rules[j].decls['font-size']) === 14, j + ' vs ' + i);
  }
  const lb = Object.assign({}, ...readRules('layouts.css').filter((r) => r.selectors.includes('[data-ui="logbook"] .wc-lb-l')).map((r) => r.decls));
  ok('the coach\'s logbook layout keeps the 12px floor too (layouts.css .wc-lb-l)', size(lb['font-size']) >= 12, lb['font-size']);
}

console.log('\n4. one chip on the light cards');
{
  const r = rules.find((x) => x.selectors.includes('.pg-chip') && x.selectors.includes('.fl-chip'));
  ok('the food and progress chips share one rule, a 44px target', !!r && r.decls['min-height'] === '44px', r && JSON.stringify(r.selectors));
  ok('...and one "on" state', rules.some((x) => x.selectors.includes('.pg-chip.on') && x.selectors.includes('.fl-meal.on')));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

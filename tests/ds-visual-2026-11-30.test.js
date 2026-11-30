/**
 * tests/ds-visual-2026-11-30.test.js
 *
 * Daily Success visual pass, the scoped slice Joe chose (2026-11-30; audit 2026-11-29 daily big upgrade 8):
 *   1. surface tokens on :root for the day page's dark panels (cover, Floor Score, week at a glance), the dashboard's week strip
 *      and the onboarding banner, with the old fixed values, so the dark skins look the same
 *   2. Light and Warm Paper put those panels on their own bar / tab-bar colours (no near-black islands on a light page), and
 *      every on-dark ink of those skins reads >= 4.5:1 there
 *   3. the hard-coded panel colours, grey and green are gone from the page, app.js and the strip / flow stylesheets (only the
 *      token line and var() fallbacks keep them)
 *   4. the week-at-a-glance panel is classes, not inline styles, and its heading is the same after a floor tap (it switched to
 *      another font)
 * Screenshots: documentation/qa/ds-visual-2026-11-30/.
 *
 * Run: node tests/ds-visual-2026-11-30.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const read = (p) => stripComments(fs.readFileSync(path.join(DIR, p), 'utf8').replace(/\r\n/g, '\n'));
const HTML = read('index.html'), APP = read('js/app.js'), WS = read('css/week-strip.css'), FB3 = read('css/flow-batch-3.css');
// every <style ...> block's body (a block may carry attributes: <style id="ds-theme-system">)
const CSS = HTML.split('<style').slice(1).map((s) => s.slice(s.indexOf('>') + 1).split('</style>')[0]).join('\n');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

// top-level rules of the page's style blocks: [{ sels: [...], decls: {...} }] (media blocks skipped)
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
          rules.push({ sels: sel.split(',').map((x) => x.trim()), decls });
        }
        buf = '';
      } else buf += ch;
    } else buf += ch;
  }
}
const vars = (sel) => Object.assign({}, ...rules.filter((r) => r.sels.includes(sel)).map((r) => r.decls));
const skin = (id) => Object.assign({}, vars('[data-theme="' + id + '"]'), vars(':root[data-theme="' + id + '"]'));
const root = vars(':root');
const lum = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); const c = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const OLD = { '--ui-panel': '#0a1018', '--ui-panel-2': '#0d1928', '--ui-panel-line': '#1e2d40', '--ui-muted-on-panel': '#8fa1b8', '--ui-ok': '#4caf82', '--ui-banner': '#151e2b', '--ui-panel-ring': '#334455' };

console.log('\n1. the surface tokens keep the old values (dark skins unchanged)');
Object.keys(OLD).forEach((k) => ok(k + ' is ' + OLD[k], String(root[k] || '').toLowerCase() === OLD[k], root[k]));

console.log('\n2. Light and Warm Paper: panels on their own bar, every on-dark ink readable there');
{
  const both = rules.find((r) => r.sels.length === 2 && r.sels.includes('[data-theme="light"]') && r.sels.includes('[data-theme="paper"]'));
  ok('one rule for the two light skins', !!both, rules.filter((r) => r.decls['--ui-panel']).map((r) => r.sels.join()).join(' | '));
  const d = (both && both.decls) || {};
  ok('the panel is the bar, the banner the tab bar', d['--ui-panel'] === 'var(--bar)' && d['--ui-panel-2'] === 'var(--bar)' && d['--ui-banner'] === 'var(--tabbar)', JSON.stringify(d));
  // the empty day circles: the fixed #334455 was under 2:1 on those bars; a white ring of at least .2 alpha shows on them
  const ring = /^rgba\(255, ?255, ?255, ?(0?\.\d+)\)$/.exec(d['--ui-panel-ring'] || '');
  ok('the empty-circle ring is a light ring on those bars', !!ring && Number(ring[1]) >= 0.2, d['--ui-panel-ring']);
  ok('the other skins keep the fixed panel (no other skin sets it)', rules.filter((r) => r.decls['--ui-panel']).length === 2);
  for (const id of ['light', 'paper']) {
    const s = skin(id);
    ok(id + ': its bar and tab bar are plain colours', /^#[0-9a-f]{6}$/i.test(s['--bar'] || '') && /^#[0-9a-f]{6}$/i.test(s['--tabbar'] || ''), s['--bar'] + ' ' + s['--tabbar']);
    const inks = { '--on-dark': s['--on-dark'] || '#c3cfdf', '--ac-on-dark': s['--ac-on-dark'] || '#E4783F', '--gold-on-dark': s['--gold-on-dark'] || s['--gold'], '--ui-muted-on-panel': OLD['--ui-muted-on-panel'], '--ui-ok': OLD['--ui-ok'], white: '#ffffff' };
    const low = [];
    for (const [surface, bg] of [['bar', s['--bar']], ['tab bar', s['--tabbar']]]) {
      Object.keys(inks).forEach((k) => { if (!/^#/.test(inks[k] || '') || ratio(inks[k], bg) < 4.5) low.push(k + ' on ' + surface + ' ' + (/^#/.test(inks[k] || '') ? ratio(inks[k], bg).toFixed(2) : inks[k])); });
    }
    ok(id + ': every on-dark ink >= 4.5:1 on its bar and tab bar', low.length === 0, low.join('; '));
  }
}

console.log('\n3. no hard-coded panel colours left');
{
  const lits = Object.values(OLD);
  const loose = (src) => lits.filter((h) => new RegExp(h + '(?!\\))', 'i').test(src.replace(/var\(--[a-z-]+,\s*#[0-9a-fA-F]{6}\)/g, '')));
  const page = HTML.replace(/:root\{--ui-panel:[^}]*\}/, '');
  ok('index.html: only the token line has them', loose(page).length === 0, loose(page).join());
  ok('app.js: only as var() fallbacks', loose(APP).length === 0, loose(APP).join());
  ok('week-strip.css and flow-batch-3.css: only as var() fallbacks', loose(WS).length === 0 && loose(FB3).length === 0, loose(WS).concat(loose(FB3)).join());
  ok('the cover, the Floor Score panel and the banner read the tokens', /var\(--ui-panel\) 0%, var\(--ui-panel-2\) 100%/.test(vars('.cover').background || '') && vars('.dsc').background === 'var(--ui-panel)' && vars('.onboard-banner').background === 'var(--ui-banner)', [vars('.cover').background, vars('.dsc').background, vars('.onboard-banner').background].join(' | '));
  ok('the dashboard strip and the day glance panels read --ui-panel', /\.ws-panel \{[^}]*background: var\(--ui-panel,/.test(WS) && /\.wg-panel \{[^}]*background: var\(--ui-panel,/.test(WS));
}

console.log('\n4. the week-at-a-glance panel is classes');
{
  ok('the panel has no inline style', /id="week-glance-wrap" class="wg-panel">/.test(APP) && !/id="week-glance-wrap" style=/.test(APP));
  const heads = APP.match(/<div[^>]*>THIS WEEK AT A GLANCE<\/div>/g) || [];
  ok('the first draw and the redraw after a floor tap use the same heading (' + heads.length + ')', heads.length === 2 && heads.every((h) => h === '<div class="wg-h">THIS WEEK AT A GLANCE</div>'), heads.join(' | '));
  ok('the heading is 12px Barlow Condensed in the panel grey', /\.wg-h \{[^}]*font-family: 'Barlow Condensed'[^}]*font-size: 12px[^}]*color: var\(--ui-muted-on-panel/.test(WS));
}

console.log('\n5. the week glance on the panel');
{
  const some = (APP.match(/c\.level==='some'\)\{[^}]*\}/) || [''])[0];
  ok('a part-met day is drawn in the on-dark orange (--ac was 1.4:1 on Warm Paper\'s bar)', /color='var\(--ac-on-dark,var\(--ac\)\)'/.test(some) && !/color='var\(--ac\)'/.test(some), some);
  ok('the empty circles (glance cells, their dots, the Floor Score dots) use the ring token', /\.wg-dot \{[^}]*var\(--ui-panel-ring/.test(WS) && vars('.dsc-dot').border === '1.5px solid var(--ui-panel-ring)' && /border='var\(--ui-panel-ring,#334455\)'/.test(APP));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

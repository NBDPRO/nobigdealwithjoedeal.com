/**
 * tests/coach-theme-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 9 (coach-18): two looks for the logger, Dark (the default, exactly as before) and Light (the brand
 * light set), picked in settings under "Look". Every overlay colour in workout-coach.css reads a --wc-* token whose fallback is its
 * dark value; .wc-light on #wcOverlay swaps in the light set. This suite checks the tokens cover every colour, that every light
 * text colour reads (4.5:1 or better), and that the setting is kept and applied.
 *
 * Run: node tests/coach-theme-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const ROOT = path.join(__dirname, '..');
// The sheet as parsed rules (selectors -> declarations), not text: a reflow or a comment does not move these checks.
const RULES = K.cssRules(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'daily-success', 'css', 'workout-coach.css'), 'utf8'));
const DECLS = RULES.flatMap((r) => Object.keys(r.decls).map((k) => ({ sel: r.selectors.join(', '), k, v: r.decls[k] })));
const rule = (sel) => K.cssRule(RULES, sel) || {};
const count = (re) => DECLS.reduce((n, d) => n + (d.v.match(re) || []).length, 0);

// ── colour maths (WCAG 2) ─────────────────────────────────────────────
const hex = (h) => { const s = h.replace('#', ''); const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const lum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (rgb, a, bg) => rgb.map((c, i) => Math.round(c * a + bg[i] * (1 - a)));

console.log('1. every overlay colour reads a token');
// The logger's dark-only text colours: each may appear only as a token's fallback, never bare.
const DARK_TEXT = ['#eef2f7', '#cfd8e3', '#8b9bb4', '#9fb0c3', '#86efac', '#6ee7a0', '#fda4af', '#fca5a5', '#fcd9a0', '#7dd3fc', '#fcd34d', '#fde7c2', '#d9c49d', '#f2b8a2', '#b9a37a'];
const bare = [];
DECLS.forEach((d) => DARK_TEXT.forEach((h) => {
  const re = new RegExp(h, 'gi');
  let m;
  while ((m = re.exec(d.v))) { if (!/var\(--wc-[a-z0-9-]+, $/.test(d.v.slice(0, m.index))) bare.push(h + ' in ' + d.sel + ' { ' + d.k + ' }'); }
}));
ok('no dark-only text colour is left bare (each is a --wc-* fallback)', bare.length === 0, J(bare.slice(0, 5)));
const white = DECLS.filter((d) => /rgba\(255, ?255, ?255,/.test(d.v)).map((d) => d.sel + ' { ' + d.k + ' }');
ok('no white-alpha surface or line is left bare (each reads --wc-ink)', white.length === 0, J(white.slice(0, 5)));
ok('...and they do read it', count(/rgba\(var\(--wc-ink, 255, 255, 255\), \.\d+\)/g) >= 40);
ok('the yellow target text reads --wc-warn (its pill background stays yellow)', !DECLS.some((d) => d.k === 'color' && /^#f5c27a$/i.test(d.v)) && DECLS.some((d) => d.k === 'background' && /#f5c27a/i.test(d.v)));
// The overlay keeps its literal dark background (the skin sweeps read it as a plain hex); the light block sets its own.
ok('the overlay background stays #0A0C0F in dark, the light block sets --wc-bg; the sticky top reads --wc-top-bg', rule('.wc-ov').background === '#0A0C0F' && rule('.wc-ov.wc-light').background === 'var(--wc-bg)' && rule('.wc-top').background === 'var(--wc-top-bg, rgba(10, 12, 15, .98))', J([rule('.wc-ov').background, rule('.wc-ov.wc-light').background, rule('.wc-top').background]));
ok('set inputs read --wc-field and --wc-strong', ['.wc-in', '.wc-rpe'].every((s) => rule(s).background === 'var(--wc-field, rgba(0, 0, 0, .35))' && rule(s).color === 'var(--wc-strong, #fff)'), J([rule('.wc-in'), rule('.wc-rpe')]));
ok('the big numbers read --wc-strong', ['.wc-sum b', '.wc-prog-nums b', '.wc-cons-n b'].every((s) => rule(s).color === 'var(--wc-strong, #fff)'));
// The rest bars are navy in both looks: their pale-blue text stays literal (it would vanish if it turned navy on navy).
ok('the rest bars keep their own light text', rule('.wc-restbar-b').color === '#9fc3ff' && rule('.wc-restbar .wc-restbar-add').color === '#cfe3ff');
// Dark is exactly what it was: every fallback is the old literal.
const fb = {};
DECLS.forEach((d) => (d.v.match(/var\(--wc-(?!fs-)[a-z0-9-]+, [^()]*?(?:\([^)]*\))?\)/g) || []).forEach((v) => { const m = v.match(/var\((--wc-[a-z0-9-]+), (.*)\)$/); (fb[m[1]] = fb[m[1]] || new Set()).add(m[2]); }));
ok('the dark text token keeps #eef2f7, the dim one the old greys', [...fb['--wc-text']].includes('#eef2f7') && [...fb['--wc-dim']].every((v) => ['#8b9bb4', '#9fb0c3', '#b9a37a', '#d9c49d'].includes(v)), J({ text: [...(fb['--wc-text'] || [])], dim: [...(fb['--wc-dim'] || [])] }));

console.log('2. the light set');
const lightRules = RULES.filter((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === '.wc-ov.wc-light');
ok('there is one .wc-ov.wc-light block', lightRules.length === 1, String(lightRules.length));
const L = {};
lightRules.forEach((r) => Object.keys(r.decls).filter((k) => k.startsWith('--')).forEach((k) => { L[k] = r.decls[k]; }));
const used = [...new Set(DECLS.flatMap((d) => (d.v.match(/var\((--wc-(?!fs-)[a-z0-9-]+)/g) || []).map((x) => x.slice(4))))];
const missing = used.filter((k) => !(k in L));
ok('every --wc-* token the sheet reads has a light value', missing.length === 0, J(missing));
ok('the page tokens the overlay remaps are remapped for light too', ['--muted', '--ac-text', '--rule', '--ph'].every((k) => k in L), J(Object.keys(L)));
ok('brand: navy ink and navy strong text, the brand hover orange for accents', L['--wc-ink'] === '26, 48, 87' && L['--wc-strong'] === '#1A3057' && L['--ac-text'] === '#A14A22');
// The pages paint ghost buttons in the overlay with their on-dark ink (:root .wc-ov .btn-ghost, 0-3-0, later in the page): the light
// look needs a stronger selector, or Change workout / Guide me / Skip / Swap are pale grey on the wash.
const ghost = rule(':root .wc-ov.wc-light .btn-ghost');
ok('ghost buttons turn navy in the light look, above the pages\' own overlay rule', ghost.color === 'var(--wc-text-2)' && rule(':root .wc-ov.wc-light .btn-ghost:hover').color === 'var(--wc-strong)', J(ghost));
ok('no retired orange anywhere in the sheet', !DECLS.some((d) => /#E8720C|#F08030/i.test(d.v)));
const BG = hex(L['--wc-bg'] || '#000');
const TEXT = ['--wc-text', '--wc-text-2', '--wc-dim', '--wc-strong', '--wc-up', '--wc-down', '--wc-warn', '--wc-cool', '--wc-link', '--muted', '--ac-text'];
// The worst surface he reads text on: a card (ink at .06 at most) on the wash, and the amber notes (amber at .1).
const CARD = over(hex('#1A3057'), 0.06, BG), AMBER = over([245, 158, 11], 0.1, BG);
const low = TEXT.filter((k) => !/^#/.test(L[k] || '') || Math.min(ratio(hex(L[k]), BG), ratio(hex(L[k]), CARD), ratio(hex(L[k]), AMBER)) < 4.5)
  .map((k) => k + ' ' + L[k] + ' ' + (/^#/.test(L[k] || '') ? Math.min(ratio(hex(L[k]), BG), ratio(hex(L[k]), CARD), ratio(hex(L[k]), AMBER)).toFixed(2) : '?'));
ok('every light text colour is 4.5:1 or better on the wash, a card and an amber note', low.length === 0, J(low));
ok('placeholders and the focus ring read on a white field (4.5:1 / 3:1)', ratio(hex(L['--ph']), hex(L['--wc-field'])) >= 4.5 && ratio(hex(L['--wc-focus']), BG) >= 3);
ok('the field is lighter than the wash (a set input still looks like a box)', lum(hex(L['--wc-field'])) > lum(BG));
// Mirror check: the same sums in dark, so the light set is held to the bar the dark one meets.
ok('(the dark text it replaces met the same bar on #0A0C0F)', ratio(hex('#8b9bb4'), hex('#0A0C0F')) >= 4.5);

console.log('3. the setting');
const ov = (h) => h.sandbox.document.getElementById('wcOverlay');
const h = makeHarness({ load: [], today: '2026-12-03' });
h.click('start');
ok('(a workout is open)', !!h.live() && !!ov(h));
ok('Dark by default: no .wc-light on the overlay', !ov(h).classList.contains('wc-light'));
h.click('settings');
let chips = K.parseTags(h.html()).$$('[data-coach-action="set-theme"]');
ok('settings has a Look row: Dark and Light, Dark pressed', chips.length === 2 && chips.some((c) => c.attrs['data-val'] === 'dark' && c.attrs['aria-pressed'] === 'true') && chips.some((c) => c.attrs['data-val'] === 'light' && c.attrs['aria-pressed'] === 'false'), J(chips.map((c) => c.attrs)));
const before = h.settings() || {};
h.click('set-theme', { val: 'light' });
ok('Light is kept', (h.settings() || {}).theme === 'light');
ok('...and the overlay turns light at once', ov(h).classList.contains('wc-light'));
chips = K.parseTags(h.html()).$$('[data-coach-action="set-theme"]');
ok('...and Light is the pressed chip', chips.some((c) => c.attrs['data-val'] === 'light' && c.attrs['aria-pressed'] === 'true'));
ok('...and the rest of his settings are untouched', Object.keys(before).every((k) => k === 'theme' || J(before[k]) === J(h.settings()[k])), J(before));
ok('...and the live workout is still there', !!h.live());
h.click('set-theme', { val: 'dark' });
ok('Dark again: kept, and the class comes off', h.settings().theme === 'dark' && !ov(h).classList.contains('wc-light'));
h.click('set-theme', { val: 'neon' });
ok('an unknown value is Dark', h.settings().theme === 'dark' && !ov(h).classList.contains('wc-light'));

const h2 = makeHarness({ load: [], storage: { nbd_ds_coach: { theme: 'light', voice: true } }, today: '2026-12-03' });
h2.click('start');
ok('a saved Light opens light', ov(h2).classList.contains('wc-light'));
h2.click('settings');
h2.click('set-theme', { val: 'dark' });
ok('...switching keeps his other settings (voice stays on)', h2.settings().voice === true && h2.settings().theme === 'dark');
const h3 = makeHarness({ load: [], storage: { nbd_ds_coach: { theme: 'LIGHT' } }, today: '2026-12-03' });
h3.click('start');
ok('a stored value that is not exactly "light" opens dark', !ov(h3).classList.contains('wc-light'));

console.log('4. the pages load this sheet and script together');
// The pages' <link>/<script> tags, parsed: the ?v= of the coach sheet and script on each.
const ver = (file, name) => { const doc = K.parseTags(fs.readFileSync(path.join(ROOT, file), 'utf8')); const el = doc.$$('link, script').find((e) => String(e.attrs.href || e.attrs.src || '').split('?')[0].endsWith('/' + name)); return el ? +(String(el.attrs.href || el.attrs.src).split('?v=')[1] || 0) : 0; };
const pages = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'];
const cssV = pages.map((p) => ver(p, 'workout-coach.css')), jsV = pages.map((p) => ver(p, 'workout-coach.js'));
ok('both pages load the same sheet and script versions, new enough for the looks', cssV[0] === cssV[1] && jsV[0] === jsV[1] && cssV[0] >= 52 && jsV[0] >= 65, J({ cssV, jsV }));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

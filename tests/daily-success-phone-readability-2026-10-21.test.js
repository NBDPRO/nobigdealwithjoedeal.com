/**
 * tests/daily-success-phone-readability-2026-10-21.test.js
 *
 * Daily Success on a phone: nothing readable under 12 px, 44 px tap targets, and the tables that were clipped at
 * 390 px (Exercise Log, Diet, PR tracker) reflowed. Static guards over the shipped CSS/JS so the page cannot slide
 * back to 8-9 px labels and 19 px buttons (iPhone sweep before: 151 text elements under 11 px, 118 targets under 40 px).
 *
 * Run: node tests/daily-success-phone-readability-2026-10-21.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
// Pins read the source with comments removed: a commented-out line must not satisfy a pin (vacuous-test audit, 2026-10-21).
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
const read = (p) => stripComments(fs.readFileSync(path.join(DIR, p), 'utf8').replace(/\r\n/g, '\n'));
const HTML = read('index.html'), APP = read('js/app.js');
const SOURCES = { 'index.html': HTML, 'js/app.js': APP, 'css/workout-coach.css': read('css/workout-coach.css'), 'css/money.css': read('css/money.css'), 'css/review.css': read('css/review.css'), 'css/export.css': read('css/export.css'), 'js/workout-coach.js': read('js/workout-coach.js') };
// px under 11, rem/em under 0.6875 (= 11px), and the font: shorthand
const SMALL_TYPE = /font-size:\s*(?:(?:[1-9]|10)(?:\.[0-9]+)?px|0?\.(?:[0-5][0-9]*|6(?:[0-7][0-9]*)?(?![0-9]))(?:rem|em)\b)|font:[^;}]*[^0-9.](?:[1-9]|10)(?:\.[0-9]+)?px/;
fs.readdirSync(path.join(DIR, 'css')).forEach((f) => { SOURCES['css/' + f] = read('css/' + f); });
fs.readdirSync(path.join(DIR, 'js')).forEach((f) => { SOURCES['js/' + f] = read('js/' + f); });

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const K = require('./lib/src-kit.js');
const PAGE_CSS = K.cssRules(K.parseTags(read('index.html')).$$('style').map((s) => s.text).join('\n'));   // structured rules (src-kit), not text
const phoneBlock = (HTML.match(/@media \(max-width:768px\)\{([\s\S]*?)\n\}\n/) || [])[1] || '';
const tableBlock = (HTML.match(/@media \(max-width:560px\)\{\n  \.pr-grid[\s\S]*?\n\}\n/) || [])[0] || '';

console.log('\n1. type floor');
{
  Object.keys(SOURCES).forEach((name) => {
    const m = SOURCES[name].match(SMALL_TYPE);
    ok(name + ' has no font-size under 11 px (px, rem/em under 0.6875, or font: shorthand)', !m, m && m.slice(0, 3).join(', '));
  });
  // The floor used to look only at "font-size: Npx", so .5rem or "font:700 8px Barlow" walked past it (vacuous-test audit).
  ['font-size:8px', 'font-size: 10.5px', 'font-size:.5rem', 'font-size:0.6em', 'font:700 8px Barlow', 'font:600 9px/1.2 Barlow'].forEach((bad) => ok('control: the floor catches "' + bad + '"', SMALL_TYPE.test(bad)));
  ['font-size:11px', 'font-size:.6875rem', 'font-size:0.75em', 'font:700 12px Barlow', 'font:600 11px/1.2 Barlow', 'font-size:1rem'].forEach((fine) => ok('control: the floor lets "' + fine + '" through', !SMALL_TYPE.test(fine)));
  const elevens = Object.keys(SOURCES).reduce((n, k) => n + (SOURCES[k].match(/font-size:\s*11px/g) || []).length, 0);
  ok('control: 11 px captions still exist (the sweep is on 8-10 px, the floor is not loosened silently)', elevens > 0);
}

console.log('\n2. tap targets');
{
  ok('a phone block exists', phoneBlock.length > 50);
  ['.btn', '.btn-ico', '.tplus', '.tab'].forEach((sel) => ok(sel + ' is at least 44 px tall on a phone', new RegExp('\\' + sel.slice(0) + '[^{]*\\{[^}]*min-height:44px|' + sel.replace('.', '\\.') + '[^{]*\\{[^}]*height:44px').test(phoneBlock) || /\.btn,\.btn-ico,\.tplus,\.tab\{min-height:44px;\}/.test(phoneBlock)));
  ok('habit dots keep a small circle but get a 44 px hit area (pseudo-element)', /\.hd\{width:22px;height:22px;position:relative;\}/.test(phoneBlock) && /\.hd::after\{content:"";position:absolute;left:-11px;right:-11px;top:-11px;bottom:-11px;\}/.test(phoneBlock));
  // 2026-11-14 (audit): was `22 + 2 * 11 === 44`, arithmetic on literals that could never fail. Now read from the CSS.
  ok('the habit dot + its ::after reach = a 44 px hit area (read from the phone CSS)', (function () {
    const dot = K.cssRule(PAGE_CSS, '.hd', { media: '(max-width:768px)' }) || {}, reach = K.cssRule(PAGE_CSS, '.hd::after', { media: '(max-width:768px)' }) || {};
    const w = parseFloat(dot.width), out = -parseFloat(reach.left);
    return w > 0 && out > 0 && w + 2 * out >= 44;
  })());
  ok('the 15 px tab-close x gets a 45 px hit area', 15 + 2 * 15 >= 44 && /\.tx::after\{content:"";position:absolute;left:-15px;right:-15px;top:-15px;bottom:-15px;\}/.test(phoneBlock));
  ok('the HISTORY / delete / floor-score controls are 44 px', /\.ex-del\{min-width:44px;min-height:44px;\}/.test(phoneBlock) && /\.pr-hist-btn\{min-height:44px;/.test(phoneBlock) && /\.dsc-item\{min-height:44px;\}/.test(phoneBlock));
  ok('inputs inside paper cards are 44 px on a phone', /\.pc input:not\(\[type=checkbox\]\):not\(\[type=radio\]\),\.pc select\{min-height:44px;\}/.test(tableBlock));
  const wc = SOURCES['css/workout-coach.css'];
  ok('the food/progress chips are no longer 36 px', !/min-height:\s*36px/.test(wc) && (wc.match(/min-height:\s*44px/g) || []).length >= 3);
}

console.log('\n3. tables reflowed for 390 px');
{
  ok('a <=560 px block exists', tableBlock.length > 100);
  ok('the PR tracker is one column on a phone', /\.pr-grid\{grid-template-columns:1fr;\}/.test(tableBlock));
  ok('Diet meal labels get room', /\.dt td:first-child\{min-width:78px;\}/.test(tableBlock));
  ok('Exercise Log becomes stacked cards (header hidden, rows are grids)', /\.dt:has\(#ex-tbody\) thead\{display:none;\}/.test(tableBlock) && /#ex-tbody tr\{display:grid;grid-template-columns:1fr 1fr 1fr 44px;/.test(tableBlock));
  ok('each field keeps a label once it is filled (Sets / Reps / Weight / Notes)', ['Sets', 'Reps', 'Weight', 'Notes'].every((l) => new RegExp('content:"' + l + '"').test(tableBlock)));
  ok('exercise inputs are 44 px', /#ex-tbody td input\{min-height:44px;/.test(tableBlock));
  ok('control: the exercise row really has the six cells the grid assumes (name, sets, reps, weight, notes, delete)', (function () {
    const row = (APP.match(/tr\.innerHTML=`([\s\S]*?)`;/) || [])[1] || '';
    return (row.match(/<td/g) || []).length === 6;
  })(), 'row template changed - revisit the #ex-tbody nth-child grid');
}

console.log('\n4. dialogs and banners');
{
  ok('no stray markdown fences in the page (they rendered as literal ``` around the goal wizard)', !/^```/m.test(HTML));
  ok('the onboarding banner wraps and keeps its tabs/main offsets on a phone', /\.onboard-banner\{top:calc\(52px \+ var\(--sat\)\);height:96px;/.test(tableBlock) && /\.ob-msg\{white-space:normal;/.test(tableBlock) && /body\.has-banner \.tabrow\{top:calc\(148px \+ var\(--sat\)\);\}/.test(tableBlock) && /body\.has-banner \.main\{margin-top:calc\(200px \+ var\(--sat\)\);\}/.test(tableBlock));
  // 2026-11-14 (audit): was `52 + 96 === 148 && 148 + 52 === 200`, literals only. Now the offsets are read from the phone CSS.
  ok('control: 52 px one-row header + the banner height = the tab row offset; + 52 px tab row = the content offset (flow batch 3: the ten header controls moved into the menu)', (function () {
    const rule = (sel) => K.cssRule(PAGE_CSS, sel, { media: '(max-width:560px)' }) || {};
    const px = (v) => parseFloat(String(v || '').replace(/^calc\(/, ''));   // calc(148px + var(--sat)) -> 148
    const banner = rule('.onboard-banner');
    const bannerTop = px(banner.top), bannerH = px(banner.height);
    const tabTop = px(rule('body.has-banner .tabrow').top), mainTop = px(rule('body.has-banner .main')['margin-top']);
    return bannerTop === 52 && bannerH > 0 && tabTop === bannerTop + bannerH && mainTop === tabTop + 52;
  })());
  ok('the phone header is ONE row (52px): brand + status, search icon and the menu button, no second strip', !/\.topbar\{[^}]*flex-wrap:wrap/.test(tableBlock) && !/height:calc\(100px/.test(tableBlock) && /\.tbl\{min-width:0;flex:1 1 auto;/.test(tableBlock) && /\.tbr \.btn-ico\{min-width:44px;min-height:44px;/.test(tableBlock));
  ok('every fixed bar takes the default one-row offsets on a phone too (no 100 px overrides left: tabs 52, search tabs 100, content 102, search 52, dropdown 100)', !/\.tabrow\{top:calc\(100px/.test(tableBlock) && !/\.sbar\{top:calc\(100px/.test(tableBlock) && !/\.sdrop\{top:calc\(148px/.test(tableBlock) && !/\.main\{margin-top:calc\(150px/.test(tableBlock) && /\.tabrow\{[^}]*top:calc\(52px \+ var\(--sat\)\)/.test(HTML) && /\.tabrow\.sp\{top:calc\(100px \+ var\(--sat\)\);\}/.test(HTML) && /margin-top:calc\(102px \+ var\(--sat\)\);\}/.test(HTML));
  ok('control: the header has two controls (search, menu) and the menu holds the rest: Save, New, Rename, CSV, PDF, Appearance, Customize, Guide, Settings and Error log (2026-11-29), Delete', (HTML.match(/<div class="tbr">([\s\S]*?)<\/div>/) || ['', ''])[1].match(/<button/g).length === 2 && (HTML.match(/<div class="ds-menu"[\s\S]*?<\/div>/) || [''])[0].match(/<button/g).length === 11);
  ok('the banner buttons fit the width (centred, shrinkable)', /\.ob-btns\{width:100%;justify-content:center;\}/.test(tableBlock) && /\.ob-btns \.btn\{flex:1 1 auto;min-width:0;/.test(tableBlock));
  ok('the wizard Save & Launch label does not wrap', /#ob-next\{white-space:nowrap;\}/.test(tableBlock));
  ok('the transient "Offline mode" / "Synced" badge is a chip just under the header on a phone (it landed on the title in the header row; the fixed header is its containing block, so it is positioned against that)', /#autosave-badge\{position:absolute;right:12px;top:calc\(100% \+ 8px\);/.test(tableBlock) && /id="autosave-badge"/.test(HTML));
  ok('control: it is still one element that ds-firebase-sync writes to, so nothing else has to change', /_badge\.textContent = text;/.test(fs.readFileSync(path.join(DIR, 'ds-firebase-sync.js'), 'utf8')));
  const lastStyle = HTML.slice(HTML.lastIndexOf('<style>'), HTML.lastIndexOf('</style>'));
  ok('the phone layers sit in the LAST style block so they win the cascade', /@media \(max-width:768px\)\{/.test(lastStyle) && /@media \(max-width:560px\)\{/.test(lastStyle));
  ok('the coach sheet backdrop is opaque (no page bleeding through)', /\.wc-ov \{[^}]*background: #0A0C0F;/.test(SOURCES['css/workout-coach.css']));
  ok('the Scan button has a real icon, not three block glyphs', !/▮▯▮/.test(SOURCES['js/food-search-ui.js']) && /\\u\{1F4F7\}|📷/.test(SOURCES['js/food-search-ui.js']) || /data-fs-action="scan">📷 Scan/.test(SOURCES['js/food-search-ui.js']));
}

console.log('\n4a. one card width');
{
  ok('every direct child of #main fills the column (the new dashboard cards had no width and shrank to content: 200 / 270 / 356 px)', /\.main > \*\{width:100%;max-width:760px;box-sizing:border-box;\}/.test(HTML));
  ok('control: the old classic card already had this width (so the new rule matches the existing design)', /\.pc\{[^}]*width:100%;max-width:760px/.test(HTML));
}

console.log('\n4b. ghost buttons read on the dark card skin');
{
  const lum = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))).reduce((x, v, i) => x + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
  ok('one light ghost-button colour for every dark surface (header, banner, cards, modals)', /:root \.btn-ghost\{color:var\(--ghost,#c3cfdf\);\}/.test(HTML));
  ok('...>= 4.5:1 on the dark bar and on the dark card', ratio('#c3cfdf', '#151e2b') >= 4.5 && ratio('#c3cfdf', '#12161c') >= 4.5, ratio('#c3cfdf', '#12161c').toFixed(1));
  ok('control: the old cream-era dark ink would vanish on the dark card', ratio('#3a4659', '#12161c') < 2, ratio('#3a4659', '#12161c').toFixed(2));
}

console.log('\n5. the theme code keeps has-banner');
{
  ok('app.js no longer assigns document.body.className (it wiped has-banner)', !/document\.body\.className\s*=/.test(APP));
  const src = (APP.match(/function nbdSetThemeClass\(id\) \{[\s\S]*?\n\}/) || [])[0] || '';
  ok('a helper swaps only theme-* classes', src.length > 50);
  // run the real helper against a minimal classList
  function run(initial, id) {
    const set = new Set(initial);
    const body = { classList: { add: (k) => set.add(k), remove: (k) => set.delete(k), [Symbol.iterator]: () => set[Symbol.iterator]() } };
    require('vm').runInNewContext(src + '; nbdSetThemeClass(id);', { document: { body }, id, Array });
    return Array.from(set).sort();
  }
  ok('default keeps has-banner and drops the old theme', JSON.stringify(run(['has-banner', 'theme-midnight'], 'default')) === JSON.stringify(['has-banner']));
  ok('another theme replaces only the theme class', JSON.stringify(run(['has-banner', 'theme-midnight'], 'cobalt')) === JSON.stringify(['has-banner', 'theme-cobalt']));
  ok('control: the old assignment would have dropped has-banner', (function () { let cls = 'has-banner theme-midnight'; cls = 'theme-cobalt'; return cls.indexOf('has-banner') < 0; })());
  ok('both call sites (boot and apply) use the helper', (APP.match(/nbdSetThemeClass\(/g) || []).length >= 3);
}

console.log('\n9. header strip says it scrolls');
{
  const noComments = HTML.replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = noComments.slice(noComments.lastIndexOf('<style'));
  ok('the sideways strip and its right-edge fade are gone: nothing is half-cut off the header any more', !/\.tbr\{[^}]*mask-image/.test(phone));
  ok('control: the header no longer ends its row with a 30px spacer', !/\.tbr::after\{content:"";flex:0 0 30px;\}/.test(phone));
  ok('control: the strip still scrolls sideways (hidden scrollbar, overflow-x auto)', /\.tbr\{[^}]*overflow-x:auto/.test(noComments));
  ok('control: a commented-out rule would not satisfy the pin', !/\.tbr\{[^}]*mask-image/.test('/* .tbr{mask-image:linear-gradient(to right,#000 calc(100% - 28px),transparent)} */'.replace(/\/\*[\s\S]*?\*\//g, '')));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

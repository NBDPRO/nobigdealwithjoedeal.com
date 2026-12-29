'use strict';
/**
 * NBD Pro's menus use drawn icons, not emoji (Joe, 2026-12-26: "Yes to all five").
 * The side menu, the phone's "All Tools" menu and tab bar name a drawing with data-ic; css/nav-icons.css holds the
 * drawings, and the OS layout carries the same name from the side menu to its app icons.
 */
const fs = require('fs');
const path = require('path');

const PRO = path.join(__dirname, '..', 'docs', 'pro');
const L = require('../docs/pro/js/os/system-logic.js');
const WM = require('../docs/pro/js/layouts/os-wm-logic.js');
const load = (f) => fs.readFileSync(path.join(PRO, f), 'utf8');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
};

const EMOJI = /[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u231A-\u23FF\u2B00-\u2BFF]/u;
const spans = (html, cls) => html.match(new RegExp('<span class="' + cls + '"[^>]*>[^<]*</span>', 'g')) || [];
const bad = (list) => list.filter((s) => !/data-ic="[a-z]+"/.test(s) || !/><\/span>$/.test(s));
const names = (src) => [...src.matchAll(/data-ic="([a-z]+)"|\bic: '([a-z]+)'/g)].map((m) => m[1] || m[2]);

const html = load('dashboard.html');
const css = load('css/nav-icons.css');
const drawn = new Set([...css.matchAll(/^\[data-ic="([a-z]+)"\]\{--ic:url\("data:image\/svg\+xml,%3Csvg /gm)].map((m) => m[1]));

console.log('\nNBD Pro menu icons');
const side = spans(html, 'ni-icon'), phone = spans(html, 'mm-item-icon');
ok('the side menu items were found (' + side.length + ')', side.length >= 40);
ok('the phone menu items were found (' + phone.length + ')', phone.length >= 35);
ok('every side menu icon is a drawing', !bad(side).length, bad(side).join(' '));
ok('every phone menu icon is a drawing', !bad(phone).length, bad(phone).join(' '));

const tabs = load('js/mobile-nav-customizer.js');
const used = [html, tabs, load('js/layouts/os.js'), load('js/layouts/os-wm-logic.js'), load('js/whats-new.js')].flatMap(names);
const missing = [...new Set(used)].filter((n) => !drawn.has(n));
ok('every icon named has a drawing in nav-icons.css', used.length > 100 && !missing.length, missing.join(', '));
ok('the phone tab bar file holds no emoji', !EMOJI.test(tabs.replace(/\/\/.*$/gm, '').replace(/[✓✕]/g, '')));
ok('the dashboard loads nav-icons.css', /<link rel="stylesheet" href="css\/nav-icons\.css\?v=\d+">/.test(html));

const app = L.appsFromNav([{ id: 'home', label: 'Today', icon: '', ic: 'home' }, { id: 'x', label: 'X', icon: 'a', ic: '"><b>' }]);
ok('the OS layout gets the name of the drawing with the app', app[0].ic === 'home');
ok('...and only a plain name', !('ic' in app[1]));
ok('the Daily Success app has a drawing', WM.LINK_APPS.every((a) => drawn.has(a.ic)));

ok('control: an emoji icon is caught', bad(['<span class="ni-icon">🏠</span>']).length === 1 && EMOJI.test('🏠') && EMOJI.test('⚡'));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

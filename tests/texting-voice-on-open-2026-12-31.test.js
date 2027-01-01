/**
 * Settings > AI Texting: its editor (ai-texting-persona.js) loads when the tab opens, not with the dashboard
 * (2026-12-31, start-up size). Runs the real switchSettingsTab from ui.js. Zero deps.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs/pro', f), 'utf8').replace(/\r\n/g, '\n');
let passed = 0; const fails = [];
const ok = (name, v) => { if (v) { passed++; console.log('  ✓ ' + name); } else { fails.push(name); console.log('  ✗ ' + name); } };

const UI = read('js/ui.js'), ED = read('js/ai-texting-persona.js');
const from = UI.indexOf('function switchSettingsTab(tab) {'), to = UI.indexOf('\n}\n', from);
const fn = UI.slice(from, to + 3);

(async () => {
  const world = (arrives) => {
    const asked = [], mount = { textContent: '' }, w = { opened: 0 };
    w.ScriptLoader = { load: (s) => { asked.push(s); if (arrives) w.NBDAiPersona = { onTabOpen: () => { w.opened++; } }; return Promise.resolve(); } };
    const document = { querySelectorAll: () => [], getElementById: (id) => (id === 'aiPersonaMount' ? mount : null), body: { classList: { contains: () => false } } };
    vm.runInNewContext(fn + '\nrun = switchSettingsTab;', Object.assign(w, { window: w, document, console }));
    return { w, asked, mount };
  };
  let p = world(true); p.w.run('ai-texting'); await new Promise(setImmediate);
  ok('opening the tab loads the editor and paints it', p.asked.join() === 'js/ai-texting-persona.js?v=4' && p.w.opened === 1);
  p = world(true); p.w.run('billing'); await new Promise(setImmediate);
  ok('another tab does not', p.asked.length === 0);
  p = world(false); p.w.run('ai-texting'); await new Promise(setImmediate);
  ok('no signal: the tab says so, and opening it again tries again', /did not load/.test(p.mount.textContent) && (p.w.run('ai-texting'), p.asked.length === 2));
  ok('the dashboard has no start-up tag for it', !/<script[^>]+ai-texting-persona/.test(read('dashboard.html')));
  ok('the editor offers what the tab calls, and wraps nothing', /window\.NBDAiPersona = \{ onTabOpen: onTabOpen/.test(ED) && !/window\.switchSettingsTab/.test(ED));
  console.log(passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

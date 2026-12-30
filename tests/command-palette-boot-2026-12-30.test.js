/**
 * tests/command-palette-boot-2026-12-30.test.js: the search palette is no longer read at startup.
 *
 * command-palette-boot.js holds the shortcut and what other modules register until command-palette.js is in.
 * Runs the real starter and the real palette file in one sandbox; only the loader and the DOM are stand-ins.
 *
 * Zero deps. Run: node tests/command-palette-boot-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const tick = () => new Promise((r) => setImmediate(r));

const STARTER = read('docs/pro/js/command-palette-boot.js');
const PALETTE = read('docs/pro/js/command-palette.js');

// A page: keydown listeners, timers held in a list, and a loader the test lets through or fails.
function page(opts) {
  opts = opts || {};
  const keys = [], timers = [], loads = [], toasts = [], opened = [];
  const w = { showToast: (t) => toasts.push(t), localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, console };
  w.window = w;
  w.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  w.clearTimeout = () => {};
  w.addEventListener = (t, fn) => { if (t === 'load') w._onload = fn; };
  w.document = { readyState: opts.ready || 'complete', addEventListener: (t, fn) => { if (t === 'keydown') keys.push(fn); }, getElementById: () => null };
  w.ScriptLoader = { load: (src) => new Promise((res) => loads.push({ src, let: () => {
    if (!opts.fails || !opts.fails.shift()) {
      if (opts.palette === 'real') vm.runInContext(PALETTE, ctx);
      else w.NBDCommand = Object.assign({ __sentinel: 'nbd-cmd-v1', calls: [], open: () => opened.push(1), close: () => opened.push(0) },
        Object.fromEntries(['registerAction', 'registerLeadAction', 'registerProvider', 'noteUse', 'unregisterAction'].map((m) => [m, (a) => w.NBDCommand.calls.push([m, a])])));
    }
    res();
  } })) };
  const ctx = vm.createContext(w);
  vm.runInContext(STARTER, ctx);
  const press = (e) => { const ev = Object.assign({ target: null, prevented: false, preventDefault() { ev.prevented = true; } }, e); keys.forEach((k) => k(ev)); return ev; };
  return { w, press, timers, loads, toasts, opened };
}

(async () => {
  console.log('\n1. Both pages read the starter, never the palette, at startup');
  for (const f of ['dashboard', 'customer']) {
    const html = read('docs/pro/' + f + '.html');
    ok(f + '.html loads the starter once, deferred', (html.match(/<script defer src="[^"]*command-palette-boot\.js\?v=\d+"><\/script>/g) || []).length === 1);
    ok(f + '.html has no tag for the palette itself', !/src="[^"]*\/command-palette\.js/.test(html));
  }
  ok('the starter stays small', Buffer.byteLength(STARTER) < 6000, Buffer.byteLength(STARTER));

  console.log('\n2. The shortcuts work before the palette is in');
  let p = page();
  ok('nothing is fetched at once', p.loads.length === 0);
  let ev = p.press({ key: 'k', ctrlKey: true });
  ok('Ctrl+K is taken from the browser and asks for the palette', ev.prevented && p.loads.length === 1 && /\/pro\/js\/command-palette\.js\?v=\d+$/.test(p.loads[0].src));
  p.loads[0].let(); await tick(); await tick();
  ok('it opens as soon as it is in', p.opened.join() === '1');
  p.press({ key: 'k', ctrlKey: true });
  ok('from then on the palette owns the key: the starter stands down', p.opened.join() === '1' && p.loads.length === 1);

  p = page();
  ok('"/" opens it too', p.press({ key: '/', target: { tagName: 'DIV' } }).prevented && p.loads.length === 1);
  p = page();
  ['INPUT', 'TEXTAREA', 'SELECT'].forEach((tagName) => ok('"/" typed in a ' + tagName + ' is left alone', !p.press({ key: '/', target: { tagName } }).prevented));
  ok('"/" in editable text is left alone', !p.press({ key: '/', target: { tagName: 'DIV', isContentEditable: true } }).prevented && p.loads.length === 0);
  ok('Ctrl+Shift+K and a bare k are left alone', !p.press({ key: 'k', ctrlKey: true, shiftKey: true }).prevented && !p.press({ key: 'k' }).prevented);

  p = page();
  p.press({ key: 'k', metaKey: true }); p.press({ key: 'k', metaKey: true });
  p.loads[0].let(); await tick(); await tick();
  ok('pressed twice before it is in: it does not pop open later', p.loads.length === 1 && p.opened.length === 0);

  console.log('\n3. What other modules registered is there when it opens');
  p = page();
  const C = p.w.NBDCommand;
  C.registerAction({ id: 'a' }); C.registerAction({ id: 'gone' }); C.registerProvider({ id: 'p' }); C.registerLeadAction({ id: 'l' }); C.noteUse('x');
  C.unregisterAction('gone');
  const done = C.open();
  ok('open() says when it is in (typing on the desk waits for it)', done && typeof done.then === 'function');
  p.loads[0].let(); await done;
  ok('everything is handed over once, in order, less what was taken back', JSON.stringify(p.w.NBDCommand.calls) === JSON.stringify([['registerAction', { id: 'a' }], ['registerProvider', { id: 'p' }], ['registerLeadAction', { id: 'l' }], ['noteUse', 'x']]), p.w.NBDCommand.calls);
  C.registerAction({ id: 'late' }); C.unregisterAction('a');
  ok('a module that kept the starter still reaches the palette', JSON.stringify(p.w.NBDCommand.calls.slice(-2)) === JSON.stringify([['registerAction', { id: 'late' }], ['unregisterAction', 'a']]));
  C.open(); C.close();
  ok('and can still open and close it', p.opened.join() === '1,1,0');

  console.log('\n4. It also comes in by itself, once the page has settled');
  p = page();
  ok('a few seconds after the page is up', p.timers.length === 1 && p.timers[0].ms >= 2000);
  p.timers[0].fn(); ok('fetched then, without opening', p.loads.length === 1);
  p.loads[0].let(); await tick(); await tick(); ok('and it stays closed', p.opened.length === 0);
  p = page({ ready: 'interactive' });
  ok('a page still loading waits for its load event', p.timers.length === 0 && typeof p.w._onload === 'function');

  console.log('\n5. A failed fetch says so and can be tried again');
  p = page({ fails: [true, false] });
  p.press({ key: 'k', ctrlKey: true }); p.loads[0].let(); await tick(); await tick();
  ok('the person is told', p.toasts.length === 1 && /could not load/i.test(p.toasts[0]) && p.opened.length === 0);
  p.press({ key: 'k', ctrlKey: true }); ok('the next press asks again', p.loads.length === 2);
  p.loads[1].let(); await tick(); await tick(); ok('and it opens', p.opened.join() === '1');

  console.log('\n6. With the real palette file');
  p = page({ palette: 'real' });
  p.w.NBDCommand.registerAction({ id: 'late-one', label: 'Late one', run() {} });
  const starter = p.w.NBDCommand;
  p.timers[0].fn(); p.loads[0].let(); await tick(); await tick();
  ok('it replaces the starter', p.w.NBDCommand !== starter && p.w.NBDCommand.__sentinel === 'nbd-cmd-v1');
  const names = ['open', 'close', 'registerAction', 'unregisterAction', 'registerLeadAction', 'registerProvider', 'noteUse'];
  ok('the starter offers every function the palette does', names.every((n) => typeof starter[n] === 'function' && typeof p.w.NBDCommand[n] === 'function')
    && Object.keys(p.w.NBDCommand).sort().join() === Object.keys(starter).sort().join(), Object.keys(p.w.NBDCommand));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

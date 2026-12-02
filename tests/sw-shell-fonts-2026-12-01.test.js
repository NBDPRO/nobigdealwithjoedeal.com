/**
 * tests/sw-shell-fonts-2026-12-01.test.js - the font files of a stored app shell, in docs/pro/sw.js, run for real in a vm sandbox
 * (the harness of sw-tracker-shell-2026-10-21).
 *
 * The Workout app's fonts are self-hosted (/assets/css/nbd-fonts-pro.css -> /assets/fonts/*.woff2). Like its scripts before
 * 2026-11-29 they reached the worker's cache only when a page fetched them through the worker, and the first visit loads before the
 * worker controls the page: after one online visit, an offline open had every font answer 503 (measured in Chromium: 7 of 7) and
 * fell back to system fonts. Now, when the shell is stored, the same-origin .woff2 / .woff files its stylesheets name are stored
 * too, in the cache an offline font request is answered from.
 *   1. the fonts a stored shell's stylesheet names are stored, and answer offline
 *   2. only same-origin font files, only real font responses (a captive portal's page is not kept), each once
 *   3. a stylesheet that was already cached is still read for its fonts; the walk has a cap
 *
 * Run: node tests/sw-shell-fonts-2026-12-01.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'sw.js'), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

const ORIGIN = 'https://www.nobigdealwithjoedeal.com';

function makeCaches() {
  const store = new Map();
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      match: async (req) => { const r = m.get(keyOf(req)); return r ? r.clone() : undefined; },
      put: async (req, res) => { m.set(keyOf(req), res); },
      addAll: async (urls) => { urls.forEach((u) => m.set(keyOf(u), new Response('precached ' + u))); },
      keys: async () => [...m.keys()].map((u) => ({ url: u })),
      delete: async (req) => m.delete(keyOf(req)),
    };
  };
  return {
    store,
    api: {
      open,
      keys: async () => [...store.keys()],
      delete: async (n) => store.delete(n),
      match: async (req) => { for (const m of store.values()) { const r = m.get(keyOf(req)); if (r) return r.clone(); } return undefined; },
    },
  };
}

function boot(fetchImpl) {
  const handlers = {}, fetchLog = [], caches = makeCaches(), nav = { onLine: true };
  const self = {
    location: { origin: ORIGIN }, navigator: nav,
    addEventListener: (t, fn) => { handlers[t] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: async () => [] },
  };
  const ctx = {
    self, caches: caches.api, console: { log() {}, warn() {}, error() {} },
    fetch: (req, init) => { fetchLog.push(typeof req === 'string' ? req : req.url); return fetchImpl(req, init); },
    Response, Request, URL, Promise, Set, Map, Object, Array, String, Number, JSON, Date, Error,
    setTimeout, clearTimeout, indexedDB: undefined,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'sw.js' });
  return { handlers, fetchLog, caches, nav, ctx };
}
function dispatchMessage(sw, data) {
  let p = Promise.resolve();
  sw.handlers.message({ data, waitUntil: (x) => { p = Promise.resolve(x); } });
  return p;
}
function dispatchFetch(sw, url) {
  let responded = null;
  sw.handlers.fetch({ request: { url: new URL(url, ORIGIN).href, method: 'GET', mode: 'cors' }, respondWith: (p) => { responded = Promise.resolve(p); } });
  return responded;
}

const PAGE = '<!doctype html><html><head><title>Workout — NBD Pro</title>'
  + '<link rel="stylesheet" href="/assets/css/fonts.css"><link rel="stylesheet" href="/pro/workout/app.css?v=2">'
  + '<script src="/pro/workout/app.js?v=3"></script></head><body>workout</body></html>';
const FONT_CSS = "@font-face{font-family:'Barlow';src:url(/assets/fonts/barlow-400.woff2) format('woff2')}"
  + "@font-face{font-family:'Barlow';src:url('../fonts/barlow-700.woff2?x=1') format('woff2')}"
  + '@font-face{font-family:X;src:url("https://fonts.gstatic.com/s/x.woff2")}'
  + '.hero{background:url(/assets/img/bg.png)}';
const APP_CSS = "@font-face{font-family:'Mono';src:url(/assets/fonts/mono.woff) format('woff')}"
  + "@font-face{font-family:'Barlow';src:url(/assets/fonts/barlow-400.woff2)}";   // the same file named twice
const net = (opts) => async (req) => {
  const u = new URL(typeof req === 'string' ? req : req.url, ORIGIN);
  const o = opts || {};
  if (u.pathname === '/pro/workout') return new Response(o.page || PAGE, { status: 200, headers: { 'Content-Type': 'text/html' } });
  if (u.pathname === '/assets/css/fonts.css') return new Response(o.fontCss || FONT_CSS, { status: 200, headers: { 'Content-Type': 'text/css' } });
  if (u.pathname === '/pro/workout/app.css') return new Response(APP_CSS, { status: 200, headers: { 'Content-Type': 'text/css' } });
  if (u.pathname === '/pro/workout/app.js') return new Response('var x = 1;', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
  if (/\.woff2?$/.test(u.pathname)) {
    if (o.portal && o.portal.test(u.pathname)) return new Response('<html>Sign in to the Wi-Fi</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    return new Response('FONT:' + u.pathname, { status: 200, headers: { 'Content-Type': /\.woff2$/.test(u.pathname) ? 'font/woff2' : 'font/woff' } });
  }
  return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
};
const SHELL = 'nbd-shell-v32';
const fontsIn = (sw) => [...((sw.caches.store.get(SHELL) || new Map()).keys())].filter((k) => /\.woff2?/.test(k)).map((k) => new URL(k).pathname).sort();
const store = (sw) => dispatchMessage(sw, { type: 'CACHE_APP_SHELL', keys: ['/pro/__app-shell__/workout'] });

(async () => {
  console.log('\n1. the fonts a stored shell names are stored, and answer offline');
  {
    const sw = boot(net());
    await store(sw);
    ok('the shell itself was stored (control)', !!(sw.caches.store.get('nbd-appshell-v1') || new Map()).get(ORIGIN + '/pro/__app-shell__/workout'));
    ok('every same-origin font in its stylesheets is stored, relative paths resolved against the stylesheet', JSON.stringify(fontsIn(sw)) === JSON.stringify(['/assets/fonts/barlow-400.woff2', '/assets/fonts/barlow-700.woff2', '/assets/fonts/mono.woff']), JSON.stringify(fontsIn(sw)));
    // offline: the network fails, the font must come from the cache
    sw.ctx.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    sw.nav.onLine = false;
    const r = await dispatchFetch(sw, '/assets/fonts/barlow-400.woff2');
    ok('offline, a font request answers 200 from the cache', !!r && r.status === 200 && (await r.text()) === 'FONT:/assets/fonts/barlow-400.woff2', r && r.status);
    const miss = await dispatchFetch(sw, '/assets/fonts/never-named.woff2');
    ok('(control: a font no stylesheet names is still a 503 offline)', !!miss && miss.status === 503, miss && miss.status);
  }

  console.log('\n2. only same-origin font files, only real font responses, each once');
  {
    const sw = boot(net());
    await store(sw);
    ok('the font on another origin is not fetched', !sw.fetchLog.some((u) => /gstatic/.test(u)));
    ok('an image named in the CSS is not fetched by the font walk', !sw.fetchLog.some((u) => /bg\.png/.test(u)));
    ok('a font named in two stylesheets is fetched once', sw.fetchLog.filter((u) => /barlow-400\.woff2/.test(u)).length === 1, JSON.stringify(sw.fetchLog));
    const before = sw.fetchLog.length;
    await store(sw);
    ok('stored again: a font already in the cache is not fetched again', !sw.fetchLog.slice(before).some((u) => /\.woff2?/.test(u)), JSON.stringify(sw.fetchLog.slice(before)));
    const portal = boot(net({ portal: /barlow-700/ }));
    await store(portal);
    ok('a captive portal\'s HTML page answering a font URL is not kept as the font', !fontsIn(portal).includes('/assets/fonts/barlow-700.woff2') && fontsIn(portal).includes('/assets/fonts/barlow-400.woff2'), JSON.stringify(fontsIn(portal)));
  }

  console.log('\n3. an already-cached stylesheet is still read; the walk has a cap');
  {
    const sw = boot(net());
    // the stylesheet is already in the asset cache from an earlier visit (the common case on a second launch)
    await (await sw.caches.api.open('nbd-cdn-v31')).put(ORIGIN + '/assets/css/fonts.css', new Response(FONT_CSS, { headers: { 'Content-Type': 'text/css' } }));
    await store(sw);
    ok('its fonts are still stored', fontsIn(sw).includes('/assets/fonts/barlow-700.woff2'), JSON.stringify(fontsIn(sw)));
    ok('(and the cached stylesheet was not fetched again)', !sw.fetchLog.some((u) => /fonts\.css/.test(u)));
    const many = Array.from({ length: 120 }, (_, i) => "@font-face{font-family:F" + i + ";src:url(/assets/fonts/f" + i + ".woff2)}").join('');
    const big = boot(net({ fontCss: many }));
    await store(big);
    const n = fontsIn(big).length;
    ok('a stylesheet naming 120 fonts stores at most the cap', n > 0 && n <= 40, String(n));
  }

  console.log('\n4. the page that motivated it: the real Workout page and font sheet');
  {
    const page = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'workout', 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'docs', 'assets', 'css', 'nbd-fonts-pro.css'), 'utf8');
    const real = async (req) => {
      const u = new URL(typeof req === 'string' ? req : req.url, ORIGIN);
      if (u.pathname === '/pro/workout') return new Response(page, { status: 200, headers: { 'Content-Type': 'text/html' } });
      if (u.pathname === '/assets/css/nbd-fonts-pro.css') return new Response(css, { status: 200, headers: { 'Content-Type': 'text/css' } });
      if (/\.css$/.test(u.pathname)) return new Response('', { status: 200, headers: { 'Content-Type': 'text/css' } });
      if (/\.m?js$/.test(u.pathname)) return new Response('', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
      if (/\.woff2$/.test(u.pathname)) return new Response('F', { status: 200, headers: { 'Content-Type': 'font/woff2' } });
      return new Response('', { status: 404 });
    };
    const sw = boot(real);
    await store(sw);
    const got = fontsIn(sw);
    ok('the Workout app\'s ' + got.length + ' basic-Latin font files are stored with its shell (Barlow and Barlow Condensed among them)', got.length >= 7 && got.some((f) => /barlow-condensed-700-latin\.woff2/.test(f)) && got.some((f) => /barlow-400-latin\.woff2/.test(f)), JSON.stringify(got));
    ok('the latin-ext subsets (accented letters only) are not fetched ahead', got.length > 0 && !got.some((f) => /latin-ext/.test(f)) && !sw.fetchLog.some((u) => /latin-ext\.woff2/.test(u)), JSON.stringify(got.filter((f) => /latin-ext/.test(f))));
  }

  console.log('\n5. which faces count');
  {
    const css = "@font-face{font-family:A;src:url(/f/a.woff2);unicode-range:U+0000-00FF, U+0131}"
      + "@font-face{font-family:A;src:url(/f/b.woff2);unicode-range:U+0100-02BA, U+1E00-1E9F}"
      + "@font-face{font-family:C;src:url(/f/c.woff2)}"
      + ".x{background:url(/f/not-a-face.woff2)}";
    const sw = boot(net({ fontCss: css }));
    await store(sw);
    const got = fontsIn(sw).filter((f) => f.startsWith('/f/'));
    ok('a face covering basic Latin and a face with no range are stored; an accented-letters-only face and a url() outside @font-face are not', JSON.stringify(got) === JSON.stringify(['/f/a.woff2', '/f/c.woff2']), JSON.stringify(got));
    // the other ways a range can cover A-z (the review: a "starts at U+0" test skipped these)
    const forms = ['U+0-FF', 'U+00??', 'U+0020-007E', 'U+0041-005A, U+0061-007A', 'U+0100-024F, U+0000-00FF'];
    const formCss = forms.map((r, i) => '@font-face{font-family:R' + i + ';src:url(/r/' + i + '.woff2);unicode-range:' + r + '}').join('')
      + '@font-face{font-family:Z;src:url(/r/greek.woff2);unicode-range:U+0370-03FF}';
    const sw2 = boot(net({ fontCss: formCss }));
    await store(sw2);
    const got2 = fontsIn(sw2).filter((f) => f.startsWith('/r/'));
    ok('every basic-Latin range form counts (' + forms.join(' | ') + '), a Greek-only face does not', JSON.stringify(got2) === JSON.stringify(forms.map((_, i) => '/r/' + i + '.woff2').sort()), JSON.stringify(got2));
  }

  console.log('\n6. only font files, never a redirect');
  {
    const css = '@font-face{font-family:T;src:url(/t/face.ttf) format("truetype")}'
      + '@font-face{font-family:Q;src:url(/t/page?f=x.woff2)}'
      + '@font-face{font-family:M;src:url(/t/moved.woff2)}'
      + '@font-face{font-family:G;src:url(/t/good.woff2)}';
    const base = net({ fontCss: css });
    const sw = boot(async (req, init) => {
      const u = new URL(typeof req === 'string' ? req : req.url, ORIGIN);
      if (u.pathname === '/t/moved.woff2') { const r = new Response('FONT', { status: 200, headers: { 'Content-Type': 'font/woff2' } }); Object.defineProperty(r, 'redirected', { value: true }); return r; }
      if (u.pathname === '/t/face.ttf' || u.pathname === '/t/page') return new Response('X', { status: 200, headers: { 'Content-Type': 'font/ttf' } });
      return base(req, init);
    });
    await store(sw);
    const got = [...((sw.caches.store.get(SHELL) || new Map()).keys())].map((k) => new URL(k)).filter((u) => u.pathname.startsWith('/t/')).map((u) => u.pathname + u.search);
    ok('only the plain .woff2 is kept: not a .ttf, not a .woff2 in a query string, not a redirected answer', JSON.stringify(got) === JSON.stringify(['/t/good.woff2']), JSON.stringify(got));
    ok('(the .ttf and the query-string URL are not even fetched)', !sw.fetchLog.some((x) => /face\.ttf|page\?f=/.test(x)), JSON.stringify(sw.fetchLog.filter((x) => /\/t\//.test(x))));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });

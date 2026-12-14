/**
 * tests/standalone-compat-relative-links-2026-12-10.test.js — in the installed
 * app, a relative address opens the page next to the current one.
 *
 * docs/pro/js/standalone-compat.js keeps links and window.open() inside the
 * installed app by turning a same-origin address into a navigation of the app
 * window. It resolved the address against the site ROOT, not the current
 * page, so 'how-to.html' opened from /pro/dashboard went to /how-to.html (a
 * page that does not exist) instead of /pro/how-to.html. How-To and every "?"
 * help icon (help-icon.js) hit this from the installed app, on iPhone, Android
 * and desktop installs alike.
 *
 * Behaviour test: the real file runs in a fake window; nothing here reads its
 * text. Zero deps. Run: node tests/standalone-compat-relative-links-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('INSTALLED APP — a relative address resolves against the current page');
const { ok, section } = T;

const ORIGIN = 'https://app.test';

/** The real standalone-compat.js in a fake window. `page` is the address the app is on. */
function boot(page, mode) {
  const dom = K.makeDom();
  const went = [];      // every write to location.href
  const native = [];    // every call that reached the browser's own window.open
  const location = { origin: ORIGIN };
  Object.defineProperty(location, 'href', { get: () => ORIGIN + page, set: (v) => { went.push(String(v)); } });
  const nativeOpen = function (url, target, features) { native.push([url, target, features]); return null; };
  const win = K.loadInVm('docs/pro/js/standalone-compat.js', {
    console: { log() {}, warn() {}, error() {} },
    document: dom.document,
    navigator: { standalone: mode === 'iphone' ? true : undefined, maxTouchPoints: mode === 'iphone' ? 5 : 0 },
    matchMedia: () => ({ matches: mode === 'installed' }),
    location, URL, setTimeout, innerHeight: 800,
    addEventListener() {},
    open: nativeOpen,
  });
  const self = vm.runInContext('window', win);   // the app window as the page's own code sees it
  const link = (href) => { const a = dom.document.createElement('a'); a.setAttribute('href', href); dom.document.body.appendChild(a); return a; };
  return { win, self, dom, went, native, nativeOpen, link, tap: (a) => K.fire(dom, a, 'click') };
}

for (const mode of ['iphone', 'installed']) {
  const label = mode === 'iphone' ? 'installed iPhone app' : 'installed app on Android / desktop';

  section(label + ': window.open');
  {
    const w = boot('/pro/dashboard', mode);
    const r = w.win.open('how-to.html', '_blank', 'noopener');
    ok("'how-to.html' from /pro/dashboard opens /pro/how-to.html", w.went.join() === ORIGIN + '/pro/how-to.html', w.went.join());
    ok('...in the app window, without reaching the browser open', r === w.self && w.native.length === 0);
  }
  {
    const w = boot('/pro/dashboard', mode);
    w.win.open('how-to.html#estimates', '_blank', 'noopener');
    ok('a section link keeps its #part', w.went.join() === ORIGIN + '/pro/how-to.html#estimates', w.went.join());
  }
  {
    const w = boot('/pro/explore/dashboard', mode);
    w.win.open('customer.html?id=7', '_blank');
    ok('one folder deeper, the neighbour page is in that folder', w.went.join() === ORIGIN + '/pro/explore/customer.html?id=7', w.went.join());
  }
  {
    const w = boot('/pro/dashboard', mode);
    w.win.open('/pro/customer.html?id=7', '_blank');
    w.win.open('/sign.html?t=abc', '_blank');
    w.win.open(ORIGIN + '/pro/analytics.html', '_blank');
    ok('root-relative and full same-site addresses resolve as before',
      w.went.join() === [ORIGIN + '/pro/customer.html?id=7', ORIGIN + '/sign.html?t=abc', ORIGIN + '/pro/analytics.html'].join(), w.went.join());
  }
  {
    const w = boot('/pro/dashboard', mode);
    w.win.open('https://maps.google.com/?q=1', '_blank', 'noopener');
    w.win.open('tel:+15135550100');
    ok('another site and tel: still go to the browser open, untouched',
      w.went.length === 0 && w.native.length === 2 && w.native[0].join() === 'https://maps.google.com/?q=1,_blank,noopener');
  }

  section(label + ': a tapped link');
  {
    const w = boot('/pro/dashboard', mode);
    const ev = w.tap(w.link('how-to.html'));
    ok("<a href=\"how-to.html\"> on /pro/dashboard goes to /pro/how-to.html", ev.defaultPrevented && w.went.join() === ORIGIN + '/pro/how-to.html', w.went.join());
  }
  {
    const w = boot('/pro/dashboard', mode);
    w.tap(w.link('?view=pipeline'));
    w.tap(w.link('/privacy.html'));
    w.tap(w.link(ORIGIN + '/pro/customer.html?id=7'));
    ok('a query-only link stays on the page; root-relative and full links resolve as before',
      w.went.join() === [ORIGIN + '/pro/dashboard?view=pipeline', ORIGIN + '/privacy.html', ORIGIN + '/pro/customer.html?id=7'].join(), w.went.join());
  }
  {
    const w = boot('/pro/dashboard', mode);
    const out = w.tap(w.link('https://example.com/a'));
    const hash = w.tap(w.link('#top'));
    ok('a link to another site, and an in-page #link, are left to the browser', !out.defaultPrevented && !hash.defaultPrevented && w.went.length === 0);
  }
}

section('not installed (an ordinary browser tab)');
{
  const w = boot('/pro/dashboard', 'tab');
  ok('window.open is the browser\'s own', w.win.open === w.nativeOpen);
  const ev = w.tap(w.link('how-to.html'));
  ok('a tapped link is left to the browser', !ev.defaultPrevented && w.went.length === 0);
}

T.done();

/**
 * tests/load-status-banner-2026-12-12.test.js — first-load "Data not loaded"
 * pill and the "0 customers" header (Joe's live test, 2026-12-12, P3).
 *
 * What he saw: a "Data not loaded · Retry" pill on first load over a board
 * that had loaded, a Retry button that "detached", and the pipeline header
 * reading "0 customers · $0 pipeline" before the data arrived.
 *
 * Root causes, each driven against the real file below:
 *   1. dashboard-bootstrap.module.js set window._loadLeadsLastError in
 *      loadLeads' catch and cleared it only on an account switch, so a failed
 *      cold-start attempt followed by a good retry left the error standing and
 *      the banner's success gate (loaded && !err) never passed.
 *   2. A load answered from the device cache never sets _leadsLoaded (only a
 *      server answer does), so after the 6 s grace the pill showed over a
 *      board full of cards. Now: painted from cache = loaded, refreshing.
 *   3. Retry: the next 1 s tick handed back a live Retry while the load was
 *      still in flight. Now it reads "Retrying…" until loadLeads settles.
 *   4. The fade-out timer removed whatever `banner` was current 250 ms later,
 *      not the node it faded; a pill rebuilt in between was the one removed and
 *      the faded one was reused at opacity 0 (invisible, still taking taps).
 *   5. crm-pipeline.js wrote 0 counts before anything was loaded.
 *
 * Zero deps (tests/lib fake DOM). Run: node tests/load-status-banner-2026-12-12.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('LOAD STATUS — no false "Data not loaded", stable Retry, loading counts (2026-12-12)');
const { ok, section } = T;

const BANNER = K.read('docs/pro/js/dashboard-load-status-banner.js');

function boot(state) {
  const dom = K.makeDom();
  const clock = K.fakeClock(Date.UTC(2026, 11, 12, 15));
  const ctx = {
    document: dom.document, navigator: { onLine: true, serviceWorker: undefined }, console,
    Date: clock.Date, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clearTimeout, clearInterval: clock.clearInterval,
    matchMedia: () => ({ matches: false }), URL, location: { href: 'https://x.test/pro/dashboard.html' }, Promise,
  };
  ctx.window = ctx;
  Object.assign(ctx, state || {});
  vm.createContext(ctx);
  vm.runInContext(BANNER, ctx);
  const pill = () => dom.document.getElementById('nbd-load-status');
  const visible = () => { const b = pill(); return !!b && b.style.display === 'block' && b.style.opacity !== '0'; };
  return { dom, clock, ctx, pill, visible };
}
const flush = () => new Promise((r) => setImmediate(r));

(async () => {
  section('1. a failed first attempt, then a good retry: the pill goes (stale error cleared on success)');
  {
    const BOOT = K.read('docs/pro/js/dashboard-bootstrap.module.js');
    const at = BOOT.indexOf('window._leadsFromCache = _anyFromCache;');
    const clearAt = BOOT.indexOf('window._loadLeadsLastError = null;', at);
    const loadedAt = BOOT.indexOf('if (!_anyFromCache) { window._leadsLoaded = true;', at);
    ok('loadLeads clears _loadLeadsLastError on the success path, before marking the book loaded',
      at > 0 && clearAt > at && loadedAt > clearAt && clearAt - at < 600, [at, clearAt, loadedAt].join(','));
    // behaviour: error up, then the success path's two writes
    const h = boot({ _leadsLoaded: false, _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
    h.clock.tick(1000);
    ok('precondition: a real error shows the pill', h.visible());
    h.ctx._loadLeadsLastError = null; h.ctx._leadsLoaded = true; h.ctx._leads = [{ id: 'a' }];
    h.clock.tick(1000);
    ok('after the good retry the pill fades out', !h.visible());
    h.clock.tick(300);
    ok('…and is removed from the page', !h.pill());
  }

  section('2. a board painted from the device cache is "loaded, refreshing", not "Data not loaded"');
  {
    const h = boot({ _leadsLoaded: false, _leadsFromCache: true, _leads: [{ id: 'a' }, { id: 'b' }], _loadLeadsLastError: null });
    h.clock.tick(13000);
    ok('past the 12 s grace, no pill while the cache-painted board waits for the server', !h.pill());
    const e = boot({ _leadsLoaded: false, _leadsFromCache: true, _leads: [], _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
    e.clock.tick(1000);
    ok('a real error still shows it (cache or not)', e.visible());
    const n = boot({ _leadsLoaded: false, _leads: [] });
    n.clock.tick(13000);
    ok('a load that never answered still shows it after the grace', n.visible());
  }

  section('3. Retry stays "Retrying…" while the load is in flight, then comes back');
  {
    let resolveLoad;
    const h = boot({ _leadsLoaded: false, _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
    h.ctx.loadLeads = () => { h.ctx.loads = (h.ctx.loads || 0) + 1; return new Promise((r) => { resolveLoad = r; }); };
    h.clock.tick(1000);
    const b = h.pill();
    K.click(h.dom, b.querySelector('.nbd-ls-retry'));
    h.clock.tick(3000);
    const btn = b.querySelector('.nbd-ls-retry');
    ok('three ticks into the load: still "Retrying…" and disabled', /Retrying/.test(btn.textContent) && btn.hasAttribute('disabled'), btn.textContent);
    K.click(h.dom, btn);
    ok('a second tap does not start a second load', h.ctx.loads === 1, String(h.ctx.loads));
    resolveLoad();
    await flush();
    const again = b.querySelector('.nbd-ls-retry');
    ok('once the load settles (still failing), the live Retry is back', /^Retry$/.test(again.textContent) && !again.hasAttribute('disabled'), again.textContent);
  }

  section('4. the fade removes the node it faded, never a newer one');
  {
    const h = boot({ _leadsLoaded: false, _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
    h.clock.tick(1000);
    const first = h.pill();
    h.ctx._loadLeadsLastError = null; h.ctx._leadsLoaded = true;
    h.clock.tick(1000); // fade starts, removal due in 250 ms
    ok('the faded pill no longer takes taps', first.style.pointerEvents === 'none');
    h.ctx._leadsLoaded = false; h.ctx._loadLeadsLastError = { code: 'unavailable', message: 'again' };
    h.clock.tick(1000); // the next tick renders inside/after the 250 ms window
    const second = h.pill();
    ok('a new error after the fade builds a fresh, visible pill', !!second && second !== first && h.visible());
    h.clock.tick(2000);
    ok('…and the old timer did not remove it', h.pill() === second && h.visible());
    ok('…the faded one is gone from the page', !first.parentNode);
  }

  section('5. the pipeline header says "Loading…", not "0 customers", until the book is read');
  {
    const PIPE = K.read('docs/pro/js/crm-pipeline.js');
    const i = PIPE.indexOf("if (all.length === 0 && window._leadsLoaded !== true) {");
    const blk = i > 0 ? PIPE.slice(i, PIPE.indexOf('\n  }\n', i)) : '';
    ok('renderLeads has a not-loaded-yet branch after the counts are written', i > PIPE.indexOf("setEl('statLeads', openCount);"));
    // (what the branch writes is driven below, not pinned as text)
    // behaviour: run the branch with stub elements
    const els = {};
    const setEl = (id, v) => { els[id] = String(v); };
    const run = (all, loaded, err) => {
      const sub = { textContent: '3 customers' }; const lb = { textContent: '3' };
      const fn = new Function('all', 'window', 'setEl', 'lb', '_subLineEl', blk + '\n}');
      fn(all, { _leadsLoaded: loaded, _loadLeadsLastError: err }, setEl, lb, sub);
      return { sub: sub.textContent, lb: lb.textContent };
    };
    let r = run([], undefined, null);
    ok('nothing read yet: "Loading…" and no zeros', r.sub === 'Loading…' && els.statLeads === '…' && els.crmTotalLeads === '…' && r.lb === '…', JSON.stringify(r));
    r = run([], undefined, { code: 'unavailable' });
    ok('the read failed: "Not loaded yet"', r.sub === 'Not loaded yet');
    for (const k of Object.keys(els)) delete els[k];
    r = run([], true, null);
    ok('a confirmed empty book keeps its real zero (no override)', r.sub === '3 customers' && !('statLeads' in els));
    r = run([{ id: 'a' }], false, null);
    ok('a board painted from the cache keeps its real counts', r.sub === '3 customers' && !('statLeads' in els));
    const HTML = K.read('docs/pro/dashboard.html');
    ok('the static header placeholder is "Loading…", not "0 leads · $0 pipeline"', /id="crmSubLine">Loading…</.test(HTML) && !/0 leads · \$0 pipeline/.test(HTML));
    ok('the Active Leads tile placeholder is not 0', /id="statLeads">…</.test(HTML));
    ok('the banner is cache-busted past v4', (() => { const m = HTML.match(/dashboard-load-status-banner\.js\?v=(\d+)/); return !!m && Number(m[1]) >= 5; })());
  }

  section('6. the pill steps aside for the customer card (.ecl-back) like every other overlay (C4, replay 2026-12-14)');
  {
    // The Estimates-list Assign card and the job-template card are not .modal-bg
    // modals, and the pill (z-index 2147483646) painted over them.
    const h = boot({ _leadsLoaded: false, _loadLeadsLastError: { code: 'unavailable', message: 'x' } });
    h.clock.tick(1000);
    ok('precondition: a real error shows the pill', h.visible());
    const card = h.dom.document.createElement('div');
    card.className = 'dlg-back ecl-back';
    h.dom.document.body.appendChild(card);
    h.clock.tick(1000);
    ok('with the customer card up the pill is hidden', !h.visible(), h.pill() && h.pill().style.display);
    h.clock.tick(40000);
    ok('...and it does not burn its 30 s while hidden behind the card', !!h.pill(), 'the pill was removed');
    card.remove();
    h.clock.tick(1000);
    ok('the moment the card closes the pill is back', h.visible());

    // Every other behaviour stays: a standard modal still hides it, nothing open leaves it.
    const m = h.dom.document.createElement('div');
    m.className = 'modal-bg open';
    h.dom.document.body.appendChild(m);
    h.clock.tick(1000);
    ok('control: a standard modal still hides it', !h.visible());
    m.remove();
    h.clock.tick(1000);
    ok('control: with nothing open it shows', h.visible());
    // A class that only looks like it is not the card.
    const near = h.dom.document.createElement('div');
    near.className = 'ecl-backdrop';
    h.dom.document.body.appendChild(near);
    h.clock.tick(1000);
    ok('control: another class does not hide it', h.visible());
  }

  T.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });

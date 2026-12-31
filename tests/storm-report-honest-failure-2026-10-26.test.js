/**
 * tests/storm-report-honest-failure-2026-10-26.test.js — /storm-report says so
 * (2026-11-25: the page half now drives /roof-check, the merged tool that
 * shows the same storm history; roof-check.js replaced storm-report-page.js)
 * when the storm-data lookup failed, and a failure is never cached as "no
 * storms" (overnight pass, 2026-10-26, funnel-3).
 *
 * The defect: functions/storm-report.js swallowed every failed yearly IEM fetch
 * (`continue`), so an IEM outage returned a zero-count report with HTTP 200 and
 * wrote it to public_cache/storm_* for 24 h; and storm-report-page.js showed
 * "No major storm reports logged near this address" (and "Light storm history
 * on record", "No individual reports on file", "Report range: 5 years") for an
 * HTTP 500, an aborted request and the server's own empty:true fallback —
 * under a hero promising verified NOAA / NWS records. The lead story then read
 * "0 events/5yr" and the follow-up email repeated it as a real result.
 *
 *   SERVER   every year failed  -> the stale-or-empty path (empty:true, never
 *                                  cached, no-store); some years failed -> the
 *                                  events found, partial:true + failedYears,
 *                                  never cached; all years ok -> cached as before.
 *   PAGE     HTTP error / abort / empty:true / no counts / a partial lookup that
 *            found nothing -> "we couldn't check" with a Retry; the verdict,
 *            table row and source line say the same; the lead still goes in.
 *   EMAIL    a lead whose story says the lookup failed gets no "verified storm
 *            history" email (nothing to send), and the claim is not consumed.
 *
 * Every script is EXECUTED (vm + a fake DOM; the real handler with firebase
 * stubbed at the module loader and IEM stubbed at global fetch).
 * Zero deps. Run: node tests/storm-report-honest-failure-2026-10-26.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const F = (rel) => path.join(ROOT, 'functions', rel);

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

// ── module-loader stubs for the Cloud Functions ─────────────────────────────
const realLoad = Module._load;
let stubs = null;
Module._load = function (request) {
  if (stubs && Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return realLoad.apply(this, arguments);
};
function fresh(file) { delete require.cache[file]; return require(file); }
const noopLogger = { info() {}, warn() {}, error() {} };
function mkRes() {
  return { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
}

// ── SERVER: the stormReport handler, IEM stubbed at global fetch ────────────
const LAT = 39.087, LON = -84.39;
function loadServer(store) {
  const sets = [];
  const db = {
    doc: (p) => ({
      get: async () => ({ exists: store[p] !== undefined, data: () => store[p] }),
      set: async (v) => { sets.push({ path: p, value: v }); store[p] = v; },
    }),
  };
  stubs = {
    'firebase-functions/v2/https': { onRequest: (o, h) => ({ __opts: o, __handler: h }) },
    'firebase-functions/v2': { logger: noopLogger },
    'firebase-admin/firestore': { getFirestore: () => db },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true },
    './integrations/asos-gust': { gustsForTopStormDays: async () => [] },
  };
  const mod = fresh(F('storm-report.js'));
  stubs = null;
  return { handler: mod.stormReport.__handler, sets };
}
// plan[i] is what the i-th yearly request (newest year first) does:
// 'ok' = one hail report 2 mi away, '500' = HTTP 500, 'throw' = the request rejects (timeout).
function stubIem(plan) {
  const state = { calls: 0 };
  global.fetch = async () => {
    const i = state.calls++;
    const how = plan[i % plan.length];
    if (how === 'throw') throw new Error('The operation was aborted due to timeout');
    if (how === '500') return { ok: false, status: 500, json: async () => ({}) };
    return {
      ok: true, status: 200,
      json: async () => ({ features: [{ geometry: { coordinates: [LON + 0.02, LAT + 0.02] }, properties: { typetext: 'HAIL', magf: 1.25, valid: (2026 - i) + '-05-17T00:25:00Z', city: 'Cincinnati' } }] }),
    };
  };
  return state;
}
async function callServer(h) {
  const res = mkRes();
  await h({ query: { lat: String(LAT), lon: String(LON) } }, res);
  return res;
}
const CACHE_PATH = 'public_cache/' + require(F('asos-gust-logic')).stormReportCacheKey(LAT, LON);

// ── PAGE: roof-check.js in a vm with a fake DOM ─────────────────────────────
const HTML = read('docs/roof-check.html');
const textOf = (id) => {
  const m = HTML.match(new RegExp('id="' + id + '"[^>]*>([^<]*)<'));
  return m ? m[1].replace(/&amp;/g, '&').trim() : null;
};
function loadPage(fetchImpl, extra) {
  const els = {}; let active = null; let clickHandler = null; let posted = null;
  const fetches = [], fetchOpts = [];
  function el(id) {
    if (!els[id]) {
      let text = '', html = '';
      els[id] = {
        id, value: '', checked: true, hidden: false, disabled: false, style: {}, dataset: {},
        classList: { add(c) { if (c === 'active') active = id; }, remove() {} },
        get textContent() { return text; }, set textContent(v) { text = String(v); },
        get innerHTML() { return html; }, set innerHTML(v) { html = String(v); },
        appendChild() {}, addEventListener() {}, setAttribute() {}, querySelector() { return null; }, querySelectorAll() { return []; }, focus() {},
        get childElementCount() { return 0; },
      };
    }
    return els[id];
  }
  el('rc-submit').textContent = textOf('rc-submit') || '';
  if (/id="rc-retry"[^>]*\bhidden\b/.test(HTML)) el('rc-retry').hidden = true;
  const doc = {
    readyState: 'complete',
    getElementById: (id) => (/^(lf-css|lf-js|rc-map)$/.test(id) ? null : el(id)),
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener(t, fn) { if (t === 'click') clickHandler = fn; },
    createElement() { return { style: {} }; },
    head: { appendChild() {} },
  };
  const win = {
    __NBD_STORM_API: '/api/storm-report', scrollTo() {},
    submitPublicLead: (kind, payload) => { posted = { kind, payload }; return Promise.resolve({ ok: true }); },
  };
  win.window = win;
  const sandbox = {
    window: win, document: doc, console,
    fetch: (u, o) => { fetches.push(u); fetchOpts.push(o); return fetchImpl(u, o); },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
  };
  Object.assign(sandbox, extra || {});
  vm.runInNewContext(read('docs/pro/js/storm-time.js'), sandbox, { filename: 'storm-time.js' });
  vm.runInNewContext(read('docs/assets/js/roof-check.js'), sandbox, { filename: 'roof-check.js' });
  const click = (action) => clickHandler({ target: { closest: (sel) => (sel === '[data-action]' ? { dataset: { action } } : null) } });
  win._rcAc = [{ display_name: '123 Main St, Cincinnati, OH', lat: String(LAT), lon: String(LON) }];
  clickHandler({ target: { closest: (sel) => (sel.indexOf('rc-ac-item') >= 0 ? { dataset: { idx: '0' } } : null) } });
  return {
    el, click, fetches, fetchOpts,
    get active() { return active; },
    get posted() { return posted; },
    async generate() { click('generate'); await settle(); },
    // The roof answers (a 5-10 year roof, no signs) keep the verdict on the
    // storm data alone, then the contact step saves the lead.
    async unlock() {
      win.__nbdRoofCheck.state.roofAge = '5-10';
      el('rc-firstName').value = 'Pat'; el('rc-phone').value = '(513) 555-0101'; el('rc-email').value = 'pat@example.com';
      click('submit'); await settle();
    },
  };
}
const respond = (status, body) => () => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
const GOOD = { counts: { total: 3, hail: 2, wind: 1, tornado: 0, stormDays: 2 }, maxHail: 1.5, years: 5, radiusMi: 30, source: 'NWS Local Storm Reports (NOAA) via Iowa Environmental Mesonet',
  events: [{ date: '2026-05-17T00:25:00Z', type: 'hail', magnitude: 1.5, unit: 'in', distanceMi: 2, severity: 'significant' }] };
const ZERO = { counts: { total: 0, hail: 0, wind: 0, tornado: 0, stormDays: 0 }, maxHail: null, years: 5, radiusMi: 30, events: [], source: 'NWS Local Storm Reports (NOAA) via Iowa Environmental Mesonet' };
const SERVER_FALLBACK = Object.assign({}, ZERO, { empty: true, source: 'NWS LSR via IEM' });
const FALSE_ALL_CLEAR = /No hail, wind or tornado reports|No major storm reports|doesn.t rule out damage|Light storm history|No individual reports|Report range/;

let failedStory = null;   // the line the page really posts for a failed lookup
(async () => {
  // ═══════════════════════════════════════════════════════════════════════
  console.log('\nSERVER — a failed lookup is not cached as "no storms"');
  {
    // 1. IEM down: every yearly request fails (HTTP 500).
    const store = {};
    const { handler, sets } = loadServer(store);
    const iem = stubIem(['500']);
    const down = await callServer(handler);
    ok('IEM down: gives up after two yearly requests in a row fail (not five x 20 s)', iem.calls === 2, iem.calls);
    ok('IEM down: the response says the lookup failed (empty:true), zero counts, no events', down.code === 200 && down.body.empty === true && down.body.counts.total === 0 && down.body.events.length === 0, down.body);
    ok('IEM down: nothing is written to public_cache', sets.length === 0 && store[CACHE_PATH] === undefined, sets);
    ok('IEM down: not allowed to sit in a browser/CDN cache (no-store)', down.headers['Cache-Control'] === 'no-store', down.headers);

    // 2. IEM comes back: the same cell is looked up again, not served "0 events" from a poisoned cache.
    const iem2 = stubIem(['ok']);
    const back = await callServer(handler);
    ok('IEM back: the same cell is fetched fresh (no poisoned cache hit)', iem2.calls === 5 && back.body.cached === false, { calls: iem2.calls, cached: back.body.cached });
    ok('IEM back: the real events are returned', back.body.counts.total === 5 && !back.body.empty && !back.body.partial, back.body.counts);
    ok('IEM back: a complete report is cached once, with the public max-age', sets.length === 1 && sets[0].path === CACHE_PATH && back.headers['Cache-Control'] === 'public, max-age=300', { sets: sets.length, h: back.headers });
    ok('the cached doc keeps the shape it always had (no failure fields)', sets[0] && sets[0].value.data && !('failedYears' in sets[0].value.data) && !('partial' in sets[0].value.data), sets[0] && Object.keys(sets[0].value.data));

    // 3. A fresh cache hit still short-circuits IEM.
    const iem3 = stubIem(['500']);
    const hit = await callServer(handler);
    ok('a fresh cached report is served without touching IEM', iem3.calls === 0 && hit.body.cached === true && hit.body.counts.total === 5, { calls: iem3.calls });
  }
  {
    // 4. Aborted/timed-out requests are failures too.
    const store = {};
    const { handler, sets } = loadServer(store);
    stubIem(['throw']);
    const r = await callServer(handler);
    ok('IEM timeouts: empty:true and nothing cached', r.body.empty === true && sets.length === 0, r.body);
  }
  {
    // 5. IEM down but an older (expired) good report exists: serve it stale, keep it, do not overwrite.
    const old = { data: Object.assign({ lat: LAT, lon: LON, radiusMi: 30, years: 5, source: 's' }, { counts: { total: 7, stormDays: 3, hail: 4, wind: 3, tornado: 0, hailNear: 2 }, maxHail: 1.75, events: [] }), fetchedAt: Date.now() - 3 * 24 * 3600 * 1000 };
    const store = { [CACHE_PATH]: old };
    const { handler, sets } = loadServer(store);
    stubIem(['500']);
    const r = await callServer(handler);
    ok('IEM down + an expired good report: served as stale real data, not as zero', r.body.stale === true && r.body.cached === true && r.body.counts.total === 7 && !r.body.empty, r.body);
    ok('…and the good report is left in place', sets.length === 0 && store[CACHE_PATH] === old);
  }
  {
    // 6. Some years fail: what was found comes back, flagged, never cached.
    const store = {};
    const { handler, sets } = loadServer(store);
    stubIem(['ok', '500', 'ok', 'throw', 'ok']);
    const r = await callServer(handler);
    ok('2 of 5 years failed: the events from the other 3 are returned', r.code === 200 && r.body.counts.total === 3 && !r.body.empty, r.body.counts);
    ok('…flagged partial with the number of years lost', r.body.partial === true && r.body.failedYears === 2, { partial: r.body.partial, failedYears: r.body.failedYears });
    ok('…never cached, never shared (no-store)', sets.length === 0 && r.headers['Cache-Control'] === 'no-store', { sets: sets.length, h: r.headers });
    ok('…the five-year range is still what the page is told it asked for (years stays 5)', r.body.years === 5);
  }
  {
    // 7. 4 of 5 years fail and the survivor found nothing near the address: still partial, still not a clean zero.
    const store = {};
    const { handler, sets } = loadServer(store);
    let n = 0;
    global.fetch = async () => (n++ === 0 ? { ok: true, json: async () => ({ features: [] }) } : { ok: false, status: 502, json: async () => ({}) });
    const r = await callServer(handler);
    ok('4 of 5 years failed, 0 events in the one that worked: partial:true, not a cached zero', r.body.partial === true && r.body.failedYears === 4 && r.body.counts.total === 0 && sets.length === 0, r.body);
  }
  {
    // 8. Fail fast: two years lost in a row stop the lookup; the years never asked for count as lost.
    const store = {};
    const { handler, sets } = loadServer(store);
    const iem = stubIem(['ok', '500', 'throw', 'ok', 'ok']);
    const r = await callServer(handler);
    ok('a good year, then two lost in a row: stops after 3 requests (the last 2 years are never asked for)', iem.calls === 3, iem.calls);
    ok('…returns the year that worked as partial, with the 2 lost + 2 never-asked years counted as lost', r.body.partial === true && r.body.counts.total === 1 && r.body.failedYears === 4 && !r.body.empty, { partial: r.body.partial, failedYears: r.body.failedYears, total: r.body.counts.total });
    ok('…never cached, no-store', sets.length === 0 && r.headers['Cache-Control'] === 'no-store', { sets: sets.length, h: r.headers });
  }
  {
    // 9. Lost years that are not back to back do not stop the lookup (the streak resets on a good year).
    const store = {};
    const { handler, sets } = loadServer(store);
    const iem = stubIem(['500', 'ok', '500', 'ok', '500']);
    const r = await callServer(handler);
    ok('alternating lost / good years: all 5 are tried', iem.calls === 5, iem.calls);
    ok('…3 lost, 2 found, partial, not cached', r.body.partial === true && r.body.failedYears === 3 && r.body.counts.total === 2 && sets.length === 0, r.body);
  }
  {
    // 10. The same cell asked again while IEM is still down costs two requests each time, not five.
    const store = {};
    const { handler } = loadServer(store);
    const iem = stubIem(['throw']);
    const a = await callServer(handler), b = await callServer(handler);
    ok('two failed lookups of one cell: 2 + 2 IEM requests, both answered empty:true', iem.calls === 4 && a.body.empty === true && b.body.empty === true, iem.calls);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('\nPAGE — the markup carries the retry, and the free history promises nothing a failed lookup can\'t give');
  {
    ok('a Retry button exists in the teaser panel, wired to data-action="retry", shipped hidden', /<button[^>]*id="rc-retry"[^>]*data-action="retry"[^>]*hidden|<button[^>]*data-action="retry"[^>]*id="rc-retry"[^>]*hidden/.test(HTML));
    const teaserEl = require('./lib/src-kit').parseTags(HTML).byId('rc-teaser');
    ok('…inside the teaser panel', !!teaserEl && !!teaserEl.$('#rc-retry'));
    // The old gate promised "every event, a map" and an emailed copy, and had to
    // swap that copy out when the lookup failed. The merged teaser's only ask is
    // Joe's take, which a failed lookup can still give.
    ok('the teaser asks for nothing it cannot deliver after a failed lookup (no "every event" / "emails you a copy")', !!teaserEl && teaserEl.text.length > 0 && !/every event|emails you a copy/i.test(teaserEl.text), teaserEl && teaserEl.text.slice(0, 200));
    ok('the script is cache-busted (roof-check.js?v=N)', Number((HTML.match(/roof-check\.js\?v=(\d+)"/) || [])[1]) >= 1);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('\nPAGE — every kind of failed lookup shows "couldn\'t check", never "no storms"');
  const FAILURES = [
    ['HTTP 500', respond(500, { error: 'boom' })],
    ['HTTP 503 with an HTML body', () => Promise.resolve({ ok: false, status: 503, json: () => Promise.reject(new SyntaxError('Unexpected token <')) })],
    ['an aborted / offline request', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server\'s own empty:true fallback (HTTP 200)', respond(200, SERVER_FALLBACK)],
    ['a 200 with no counts at all', respond(200, {})],
    ['a partial lookup that found nothing', respond(200, Object.assign({}, ZERO, { partial: true, failedYears: 4 }))],
  ];
  for (const [label, impl] of FAILURES) {
    const p = loadPage(impl);
    await p.generate();
    const headline = p.el('rc-teaser-headline').textContent, sub = p.el('rc-teaser-sub').textContent;
    ok(label + ': the teaser opens', p.active === 'rc-teaser');
    ok(label + ': headline says the records could not be checked', /couldn.t check storm records/i.test(headline), headline);
    ok(label + ': no "no major storm reports" / "doesn\'t rule out damage" line', !FALSE_ALL_CLEAR.test(headline + ' ' + sub), headline + ' | ' + sub);
    ok(label + ': the sub-line says it is not a "no storms" result and offers a retry or a free look', /not a .no storms. result/i.test(sub) && /try again/i.test(sub) && /free/i.test(sub), sub);
    ok(label + ': no zero-count chips (0 hail / 0 wind / 0 storm days)', p.el('rc-teaser-chips').innerHTML === '', p.el('rc-teaser-chips').innerHTML);
    ok(label + ': Retry is shown', p.el('rc-retry').hidden === false);
  }

  console.log('\nPAGE — a real zero stays a real zero; a normal result is unchanged');
  {
    const p = loadPage(respond(200, ZERO));
    await p.generate();
    ok('a clean zero-event lookup says no reports were found (that IS the verified answer)', p.el('rc-teaser-headline').textContent === 'No hail, wind or tornado reports found near this address', p.el('rc-teaser-headline').textContent);
    ok('…with Retry hidden', p.el('rc-retry').hidden === true);
    const g = loadPage(respond(200, GOOD));
    await g.generate();
    ok('a normal result: "We found 3 storm reports", chips, no retry', g.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address' && /2 hail/.test(g.el('rc-teaser-chips').innerHTML) && g.el('rc-retry').hidden === true);
    ok('…and the sub-line carries no partial caveat', !/couldn.t be checked/.test(g.el('rc-teaser-sub').textContent), g.el('rc-teaser-sub').textContent);
    await g.unlock();
    ok('…the result, its storm table source line and the lead story carry the real numbers', g.active === 'rc-result'
      && g.posted && g.posted.payload.story === 'ROOF CHECK | 3 events/5yr (2 hail, 1 wind, 0 tornado, max 1.5″) | roof age: 5-10 (asphalt) | signs: none'
      && /Report range: 5 years within 30 miles\. The list shows 1 of the 3 reports\.$/.test(g.el('rc-rep-source').textContent), g.posted && g.posted.payload.story);
  }

  console.log('\nPAGE — an older kept result says how old it is');
  {
    const OLD_AT = Date.parse('2026-12-20T17:00:00Z');
    const LINE = 'These records were last checked Dec 20, 2026. We couldn’t check for newer ones just now.';
    const p = loadPage(respond(200, Object.assign({}, GOOD, { stale: true, cached: true, reportsThrough: OLD_AT })));
    await p.generate();
    ok('the counts still show, with the day they were checked and Retry', p.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address'
      && p.el('rc-teaser-sub').textContent.endsWith(LINE) && p.el('rc-retry').hidden === false, p.el('rc-teaser-sub').textContent);
    await p.unlock();
    ok('the full report says so too', p.el('rc-rep-source').textContent.endsWith(LINE), p.el('rc-rep-source').textContent);
    const z = loadPage(respond(200, Object.assign({}, ZERO, { stale: true, cached: true, reportsThrough: OLD_AT })));
    await z.generate();
    ok('an older "none found" says so as well', z.el('rc-teaser-sub').textContent.endsWith(LINE), z.el('rc-teaser-sub').textContent);
    const n = loadPage(respond(200, Object.assign({}, GOOD, { stale: true, reportsThrough: null })));
    await n.generate();
    ok('with no date kept it still says it may be out of date', /These records may be out of date\. We couldn’t check for newer/.test(n.el('rc-teaser-sub').textContent));
    const f = loadPage(respond(200, Object.assign({}, GOOD, { stale: false, reportsThrough: OLD_AT })));
    await f.generate();
    ok('a current result says nothing about age', !/last checked|out of date/.test(f.el('rc-teaser-sub').textContent) && f.el('rc-retry').hidden === true);
  }

  console.log('\nPAGE — Retry runs the lookup again and restores the normal teaser when it works');
  {
    let calls = 0;
    const p = loadPage(() => (calls++ === 0 ? respond(500, {})() : respond(200, GOOD)()));
    await p.generate();
    ok('first lookup fails: failed teaser + Retry', /couldn.t check/i.test(p.el('rc-teaser-headline').textContent) && p.el('rc-retry').hidden === false);
    p.click('retry'); await settle();
    ok('Retry fetched the same point again', p.fetches.length === 2 && p.fetches[0] === p.fetches[1] && /lat=39\.087&lon=-84\.39/.test(p.fetches[1]), p.fetches);
    ok('…and the teaser now shows the real result, Retry hidden', p.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address' && p.el('rc-retry').hidden === true);
  }

  console.log('\nPAGE — a hung lookup times out into the "couldn\'t check" state instead of spinning forever');
  {
    const mk = () => {
      const timers = [];
      return {
        timers,
        extra: {
          AbortController,
          setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
          clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
        },
      };
    };
    // a request that never answers and rejects when it is aborted
    const hung = (u, o) => new Promise((resolve, reject) => {
      o.signal.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })));
    });
    const t = mk();
    const p = loadPage(hung, t.extra);
    p.click('generate'); await settle();
    const lookupTimers = t.timers.filter((x) => x.ms === 60000);
    ok('the lookup carries an abort signal and arms one 60 s timer', !!(p.fetchOpts[0] && p.fetchOpts[0].signal) && lookupTimers.length === 1, { opts: !!p.fetchOpts[0], timers: t.timers.map((x) => x.ms) });
    ok('…while it is pending the page is on the loading panel', p.active === 'rc-loading', p.active);
    lookupTimers[0].fn(); await settle();
    ok('the timer firing aborts the request and opens the failed teaser with Retry', p.active === 'rc-teaser' && /couldn.t check storm records/i.test(p.el('rc-teaser-headline').textContent) && p.el('rc-retry').hidden === false, p.active);
    ok('…never the false all-clear', !FALSE_ALL_CLEAR.test(p.el('rc-teaser-headline').textContent + ' ' + p.el('rc-teaser-sub').textContent));

    // a lookup that answers in time clears the timer, so a late abort cannot hit a finished request
    const t2 = mk();
    const q = loadPage(respond(200, GOOD), t2.extra);
    await q.generate();
    const armed = t2.timers.filter((x) => x.ms === 60000);
    ok('an answered lookup clears its timer', armed.length === 1 && armed[0].cleared === true, armed);
    ok('…and shows the real result', q.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address');
    // a failed one clears it too
    const t3 = mk();
    const r = loadPage(respond(500, {}), t3.extra);
    await r.generate();
    const armed3 = t3.timers.filter((x) => x.ms === 60000);
    ok('a failed lookup clears its timer too', armed3.length === 1 && armed3[0].cleared === true, armed3);
    // no AbortController (old browser): the plain fetch still runs, no timer
    const u = loadPage(respond(200, GOOD));
    await u.generate();
    ok('without AbortController the lookup still works (no signal passed)', u.fetchOpts[0] === undefined && u.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address', u.fetchOpts[0]);
  }

  console.log('\nPAGE — a partial lookup that did find storms keeps them and says there may be more');
  {
    const PART = Object.assign({}, GOOD, { partial: true, failedYears: 2 });
    const p = loadPage(respond(200, PART));
    await p.generate();
    ok('teaser still leads with the events found', p.el('rc-teaser-headline').textContent === 'We found 3 storm reports near this address');
    ok('…and says some records could not be checked, so there may be more', /couldn.t be checked just now, so there may be more/.test(p.el('rc-teaser-sub').textContent), p.el('rc-teaser-sub').textContent);
    ok('…with Retry offered', p.el('rc-retry').hidden === false);
    await p.unlock();
    ok('full report: the table and stats are the real ones', /storm reports/.test(p.el('rc-rep-summary').innerHTML) && /rc-tag rc-hail/.test(p.el('rc-rep-rows').innerHTML));
    ok('full report: the source line no longer claims a clean five-year range', /there may be more/.test(p.el('rc-rep-source').textContent) && /Source: /.test(p.el('rc-rep-source').textContent), p.el('rc-rep-source').textContent);
    ok('lead story: counts the years actually checked (3, not 5)', p.posted && p.posted.payload.story === 'ROOF CHECK | 3 events/3yr (2 hail, 1 wind, 0 tornado, max 1.5″) | roof age: 5-10 (asphalt) | signs: none', p.posted && p.posted.payload.story);
    const light = loadPage(respond(200, { counts: { total: 2, hail: 0, wind: 2, tornado: 0, stormDays: 1 }, maxHail: null, years: 5, radiusMi: 30, partial: true, failedYears: 1, events: [{ date: '2026-05-17T00:25:00Z', type: 'wind', magnitude: 50, unit: 'mph', distanceMi: 4, severity: 'minor' }] }));
    await light.generate(); await light.unlock();
    ok('a partial result never gets the "Light storm history on record" verdict', !/Light storm history/.test(light.el('rc-result-detail').textContent) && /couldn.t be checked/.test(light.el('rc-result-detail').textContent), light.el('rc-result-detail').textContent);
  }

  console.log('\nPAGE — the full report after a failed lookup is honest in the verdict, table and source line');
  {
    const p = loadPage(respond(500, {}));
    await p.generate();
    await p.unlock();
    const head = p.el('rc-result-headline').textContent, detail = p.el('rc-result-detail').textContent;
    ok('the result opens', p.active === 'rc-result');
    ok('verdict headline says the records could not be checked', /couldn.t check storm records/i.test(head), head);
    ok('verdict body: not a "no storms" result; a Free Roof Check is the way to be sure', /not a .no storms. result/i.test(detail) && /free roof check/i.test(detail) && !/Light storm history/.test(detail), detail);
    ok('no zero stat tiles (0 storm reports / 0 hail / 0″ max hail)', p.el('rc-rep-summary').innerHTML === '', p.el('rc-rep-summary').innerHTML);
    ok('table: one honest row, not "No individual reports on file near this address"', /could(n.t| not) be checked/i.test(p.el('rc-rep-rows').innerHTML) && !/No individual reports/.test(p.el('rc-rep-rows').innerHTML), p.el('rc-rep-rows').innerHTML);
    ok('source line: says the lookup failed, no "Report range: 5 years within 30 miles"', /could not be checked/i.test(p.el('rc-rep-source').textContent) && !/Report range|NWS Local Storm Reports/.test(p.el('rc-rep-source').textContent), p.el('rc-rep-source').textContent);
    ok('nothing on the report reads as a verified all-clear', !FALSE_ALL_CLEAR.test([head, detail, p.el('rc-rep-rows').innerHTML, p.el('rc-rep-source').textContent].join(' ')));
    ok('the wind-gust block stays hidden', p.el('rc-rep-gusts').hidden === true);
    // The lead path itself is untouched: same call, same fields, the report point still rides along.
    const pl = p.posted && p.posted.payload;
    ok('lead capture: still submitPublicLead("inspect") with name, phone, email, source, consent, point', p.posted && p.posted.kind === 'inspect' && pl.name === 'Pat' && pl.phone === '(513) 555-0101' && pl.email === 'pat@example.com' && pl.source === '/roof-check' && pl.tcpaConsent === true && pl.lat === LAT && pl.lon === LON, pl);
    ok('the button does not say "Building your report…" for a report that has no data', p.el('rc-submit').textContent === 'Saving…', p.el('rc-submit').textContent);
    failedStory = pl.story;
    ok('lead story says the lookup was unavailable, never "0 events/5yr"', pl.story === 'ROOF CHECK | storm records unavailable | roof age: 5-10 (asphalt) | signs: none', pl.story);
    ok('no "could not auto-save" warning when the lead saved', p.el('rc-result-warn').style.display !== 'block');
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('\nEMAIL — no "verified storm history" email for a lookup that failed');
  {
    const sent = [], updates = [];
    let claimed = 0;
    stubs = {
      './messaging-controls': require('./lib/messaging-controls-stub'),
      'firebase-functions/v2/firestore': { onDocumentCreated: (o, h) => ({ __opts: o, __handler: h }) },
      'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => 'test-' + name }) },
      'firebase-functions/v2': { logger: noopLogger },
      resend: { Resend: class { constructor() { this.emails = { send: async (p) => { sent.push(p); return { data: { id: 'em' }, error: null }; } }; } } },
      'firebase-admin/firestore': {
        FieldValue: { serverTimestamp: () => '__ts__', delete: () => '__del__' },
        getFirestore: () => ({
          runTransaction: async (fn) => fn({ get: async () => ({ exists: true, get: () => null }), update() { claimed++; } }),
          doc: () => ({ get: async () => ({ exists: false }) }),
        }),
      },
      './integrations/asos-gust': { gustForAddressDay: async () => null },
      './rate-limit': { enforceRateLimit: async () => ({ allowed: true }), rateLimitIpKey: (x) => x },
    };
    const SR = fresh(F('storm-report-email.js'));
    stubs = null;
    const fire = (doc, id) => SR.stormReportEmail.__handler({ data: { data: () => doc, ref: { update: async (u) => { updates.push(u); } } }, params: { leadId: id } });
    const base = { source: '/roof-check', email: 'pat@example.com', name: 'Pat Q', address: '12 Oak St, Fort Thomas, KY 41075' };

    await fire(Object.assign({}, base, { story: failedStory }), 'f1');   // the exact line the page posted above
    ok('a lead whose storm lookup failed: no email is sent', sent.length === 0, sent.length);
    ok('…the one-shot claim is not consumed (nothing was "emailed")', claimed === 0 && !updates.some((u) => u && u.reportEmailedAt), { claimed, updates });
    ok('…and the lead is marked so the office can see why no copy went out', updates.some((u) => u && u.reportEmailHeld === 'storm_lookup_failed'), updates);

    await fire(Object.assign({}, base, { email: 'real@example.com', story: 'STORM REPORT | 42 events/5yr (3 hail, 38 wind, 1 tornado, max 1.75″)' }), 'f2');
    ok('a real report still gets its email, numbers intact', sent.length === 1 && /42 events\/5yr \(3 hail, 38 wind, 1 tornado, max 1\.75″\)/.test(sent[0].html));
    await fire(Object.assign({}, base, { email: 'partial@example.com', story: 'STORM REPORT | 3 events/3yr (2 hail, 1 wind, 0 tornado, max 1.5″)' }), 'f3');
    ok('a partial lookup\'s story (fewer years) still matches the email\'s shape', sent.length === 2 && /3 events\/3yr \(2 hail, 1 wind, 0 tornado, max 1\.5″\)/.test(sent[1].html));
    await fire(Object.assign({}, base, { email: 'junk@example.com', story: 'STORM REPORT | storm records unavailable http://evil.example' }), 'f4');
    ok('only the exact failed-lookup line suppresses the email (anything else is the old generic summary)', sent.length === 3 && /a multi-year history of hail and wind storms/.test(sent[2].html) && !/evil\.example/.test(sent[2].html));
    await fire(Object.assign({}, base, { email: 'rc@example.com', story: 'ROOF CHECK | 4 events/5yr (2 hail, 2 wind, 0 tornado, max 1.25″) | roof age: 20+ (asphalt) | signs: leak http://evil.example' }), 'f5');
    ok('a /roof-check story: numbers rebuilt, the roof-answer segments never echoed', sent.length === 4 && /4 events\/5yr \(2 hail, 2 wind, 0 tornado, max 1\.25″\)/.test(sent[3].html) && !/evil\.example|roof age/.test(sent[3].html), sent[3] && sent[3].html.slice(0, 80));
    await fire(Object.assign({}, base, { source: '/storm-report', email: 'old@example.com', story: 'STORM REPORT | 1 events/5yr (1 hail, 0 wind, 0 tornado, max 1″)' }), 'f6');
    ok('a pre-merge /storm-report lead still gets its email', sent.length === 5);
    await fire(Object.assign({}, base, { source: '/inspect', email: 'insp@example.com', story: 'ROOF CHECK | 1 events/5yr (1 hail, 0 wind, 0 tornado, max 1″)' }), 'f7');
    ok('a lead from any other page gets none', sent.length === 5);
    ok('the email links the merged tool', /\/roof-check"/.test(sent[0].html) && !/\/storm-report"/.test(sent[0].html));

    ok('the story under test is the one the page posts (not a literal the test made up)', typeof failedStory === 'string' && failedStory.length > 0);
  }

  Module._load = realLoad;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

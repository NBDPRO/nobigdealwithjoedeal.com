/**
 * offline-one-indicator-2026-12-10.test.js — one sync / connection indicator, one count.
 *
 * Field test (Jo, 2026-12-10, iPhone, weak signal): TWO notices at once — a top
 * strip ("Weak signal. 105 changes are saved on this phone…") and, right under
 * it, a pill ("115 changes waiting to sync"). Two modules each read
 * NBDOfflineSync.pending() on their own timer (offline-banner.js every 10 s,
 * offline-sync-status.js every 4 s), so they disagreed while the queue moved, and
 * both were role=status live regions.
 *
 * This suite composes the page's OWN script list (dashboard.html and
 * customer.html: whichever of offline-sync-status.js / offline-banner.js each
 * ships, in tag order) in a fake DOM over a fake Firestore mutation queue (the
 * IndexedDB rows countPending() reads) and a fake clock, then walks the field
 * timeline in 250 ms steps asserting at EVERY step:
 *   - at most one visible status indicator (what a rep, and a screen reader, is told);
 *   - the number it shows is NBDOfflineSync.pending() at that moment;
 *   - a notice only escalates pill -> strip after 30 s of an unmoved queue, and a
 *     draining queue (steady saving) never becomes "weak";
 *   - offline shows the one strip WITH the count;
 *   - the strip height is published as --nbd-top-chrome on <html> while a strip
 *     shows and removed otherwise (fixed things that must sit below it read it);
 *   - a live region's text is written only when it changes (no repeat announcements);
 *   - nothing here removes or rewrites a sticky #nbd-offline-banner that
 *     offline-manager.js owns (the id the old strip shared);
 *   - the 30 s clock sits at 30 s (not 29, not 31) and starts again when the waiting count drops, reaches zero, or the
 *     phone goes offline and comes back;
 *   - the one count is pending(): the larger of the queue rows and the saves settle() still waits on;
 *   - the exact sentences (singular and plural), the element's own contract (id, one polite status live region, its
 *     state in data-state) and the OS link rules (2g, a slow round trip, a desktop);
 *   - every event (offline, online, focus, resize, link change) redraws the one indicator at once, and a tab nobody is
 *     looking at does not read the on-phone queue.
 * Behavioural: it runs the shipped scripts; no source text is matched.
 *
 * Run: node tests/offline-one-indicator-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const TESTS = __dirname;
const K = require(path.join(TESTS, 'lib/src-kit.js'));
const H = require(path.join(TESTS, 'lib/nbd-os-home-harness.js'));

const T = K.suite('\noffline-one-indicator — one notice, one count, on the dashboard and the customer page\n');
const { ok, section } = T;

const T0 = 1_800_000_000_000;
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const STRIP_H = 94, PILL_H = 26;   // the layout the fake DOM reports for the two looks
const NOTICE_WORDS = /waiting to sync|saved on this phone|You.re offline|Weak signal/i;   // what every sync / connection notice says (the e2e spec counts the same words)

/** The page's own offline indicator scripts, in tag order, as repo-relative paths. */
function pageScripts(pageRel) {
  const doc = K.parseTags(K.read(pageRel));
  return doc.all
    .filter((e) => e.tag === 'script' && e.attrs.src && /(^|\/)(offline-sync-status|offline-banner)\.js(\?|$)/.test(e.attrs.src))
    .map((e) => 'docs/pro/' + e.attrs.src.split('?')[0].replace(/^\/pro\//, ''));
}

function world(pageRel, o) {
  o = o || {};
  const clock = K.fakeClock(T0);
  const dom = H.makeDom();
  const doc = dom.document;
  const writes = [];
  const rootProps = {};
  const layout = { strip: STRIP_H };   // the strip's height in the fake layout; a test changes it to turn the phone
  const origCreate = doc.createElement;
  doc.createElement = (t) => {
    const el = origCreate(t);
    const props = {};
    el.style = { _p: props, cssText: '', setProperty(k, v) { props[k] = String(v); }, removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ''; } };
    const isStrip = () => /(^|\s)is-strip(\s|$)/.test(el.className) || el.id === 'nbd-offline-banner';
    // A [hidden] element has no layout box (display:none), so it measures 0, as in a browser.
    Object.defineProperty(el, 'offsetHeight', { get() { return el.hidden ? 0 : (el.id === 'nbd-offline-banner' || el.id === 'nbdSyncBadge' ? (isStrip() ? layout.strip : PILL_H) : 0); } });
    const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'textContent');
    Object.defineProperty(el, 'textContent', {
      get() { return d.get.call(this); },
      set(v) {
        let live = false;
        for (let n = this; n; n = n.parentNode) if (n.getAttribute && n.getAttribute('aria-live')) { live = true; break; }
        writes.push({ live, same: d.get.call(this) === String(v) });
        d.set.call(this, v);
      },
    });
    return el;
  };
  doc.documentElement.style = { setProperty(k, v) { rootProps[k] = String(v); }, removeProperty(k) { delete rootProps[k]; }, getPropertyValue(k) { return rootProps[k] || ''; } };
  doc.visibilityState = 'visible';
  doc.readyState = 'complete';

  // Firestore's own IndexedDB mutation queue: countPending() reads these rows.
  const rows = [];
  const reads = { n: 0 };   // how many times the on-phone queue was opened
  const DB = 'firestore/[DEFAULT]/nobigdeal-pro/main';
  const indexedDB = {
    open(name) {
      reads.n++;
      const req = {};
      clock.setTimeout(() => {
        if (name !== DB) { req.onupgradeneeded && req.onupgradeneeded({ target: { transaction: { abort() {} } } }); req.onerror && req.onerror(); return; }
        const snapshot = rows.slice();
        req.result = {
          objectStoreNames: { contains: (s) => s === 'mutations' }, close() {},
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              openCursor() {
                const cur = {}; let i = 0;
                const step = () => clock.setTimeout(() => {
                  if (i < snapshot.length) cur.result = { value: snapshot[i++], continue: step };
                  else { cur.result = null; clock.setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); }
                  cur.onsuccess && cur.onsuccess();
                }, 0);
                step();
                return cur;
              },
            });
            return tx;
          },
        };
        req.onsuccess && req.onsuccess();
      }, 0);
      return req;
    },
  };

  const winL = {};
  const nav = { onLine: o.online !== false, connection: o.connection };
  const W = {
    document: doc, navigator: nav, Date: clock.Date, console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    addEventListener(t, fn) { (winL[t] = winL[t] || []).push(fn); },
    removeEventListener(t, fn) { winL[t] = (winL[t] || []).filter((f) => f !== fn); },
    dispatchEvent(ev) { (winL[ev.type] || []).slice().forEach((f) => f(ev)); return true; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    matchMedia: (q) => ({ matches: /coarse/.test(q) ? o.phone !== false : false }),
    indexedDB, _user: { uid: 'rep-a' }, _firebaseApp: { options: { projectId: 'nobigdeal-pro' } },
    __NBD_FS_CACHE: 'single',
    // The server never acknowledges: that is what a weak signal looks like to the app.
    NBDFirestoreSync: { waitForPendingWrites: () => new Promise(() => {}), cacheMode: () => 'single' },
    showToast() {},
    Number, String, Object, Array, Math, JSON, Promise, Set, Map, Error, RegExp,
  };
  const ctx = vm.createContext(W); ctx.window = ctx;
  const scripts = pageScripts(pageRel);
  const w = {
    scripts, doc, nav, rows, rootProps, writes, layout, reads, W,
    fire: (t) => (winL[t] || []).slice().forEach((fn) => fn({ type: t })),
    queue: (n) => { for (let i = 0; i < n; i++) rows.push({ userId: 'rep-a', batchId: rows.length + 1 }); },
    drain: (n) => { rows.splice(0, n == null ? rows.length : n); },
    pending: () => (W.NBDOfflineSync ? W.NBDOfflineSync.pending() : 0),
    boot() { for (const f of scripts) vm.runInContext(K.read(f), ctx, { filename: f }); },
    async advance(ms, each) {
      for (let left = ms; left > 0; left -= 250) { clock.tick(Math.min(250, left)); await flush(); if (each) each(); }
    },
    // Every element a rep (or a screen reader) is being told something by right now: a status / live region, or any
    // other element that carries sync / connection words (a second notice that is not a live region is still a second notice).
    indicators() {
      const out = [];
      const says = (c) => NOTICE_WORDS.test(H.text(c)) && !(c.children || []).some((k) => k.attrs && NOTICE_WORDS.test(H.text(k)));
      (function walk(n) {
        (n.children || []).forEach((c) => {
          if (!c.attrs) return;
          const live = c.getAttribute('role') === 'status' || c.getAttribute('aria-live') || says(c);
          if (live && !c.hidden && !(c.style && c.style.opacity === '0')) {
            out.push({ id: c.id, text: H.text(c), strip: /(^|\s)is-strip(\s|$)/.test(c.className) || c.id === 'nbd-offline-banner' });
          }
          walk(c);
        });
      })(doc.body);
      return out;
    },
  };
  return w;
}

/** Sample the invariants after every step of an advance(); returns the worst offenders. */
function watch(w) {
  const S = { max: 0, doubleAt: null, mismatchAt: null, chromeAt: null, stripAt: null, steps: 0 };
  S.each = () => {
    const vis = w.indicators();
    S.steps++;
    S.max = Math.max(S.max, vis.length);
    const at = Math.round((w.W.Date.now() - T0) / 100) / 10 + 's';
    if (vis.length > 1 && !S.doubleAt) S.doubleAt = at + ' ' + JSON.stringify(vis.map((v) => v.text));
    for (const v of vis) {   // EVERY visible notice that quotes a count must quote the current one
      const m = /(\d+) changes?\b/.exec(v.text);
      if (m && Number(m[1]) !== w.pending() && !S.mismatchAt) S.mismatchAt = at + ' "' + v.text + '" but pending() is ' + w.pending();
    }
    const strips = vis.filter((v) => v.strip);
    if (strips.length && !S.stripAt) S.stripAt = at + ' ' + JSON.stringify(strips.map((v) => v.text));
    const chrome = w.rootProps['--nbd-top-chrome'];
    if (strips.length && chrome !== STRIP_H + 'px' && !S.chromeAt) S.chromeAt = at + ' strip up, --nbd-top-chrome=' + chrome;
    if (!strips.length && chrome !== undefined && !S.chromeAt) S.chromeAt = at + ' no strip, --nbd-top-chrome=' + chrome;
  };
  return S;
}

const only = (w) => { const v = w.indicators(); return v.length === 1 ? v[0] : null; };

(async () => {
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    console.log('  ' + page.split('/').pop() + ' loads: ' + (pageScripts(page).map((f) => path.basename(f)).join(', ') || '(none)'));
  }
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    section(name + ' — the field timeline (weak signal, queue grows, offline, back, drains)');
    const w = world(page);
    w.queue(105);
    w.boot();
    const S = watch(w);

    await w.advance(28000, S.each);
    let one = only(w);
    ok(name + ': 28 s in, waiting changes show ONE small notice with the count', !!one && !one.strip && /^.{0,3}105 changes waiting to sync$/.test(one.text.trim()), JSON.stringify(w.indicators()));

    await w.advance(17000, S.each);       // t = 45 s: still not moving
    one = only(w);
    ok(name + ': 45 s unmoved, "weak" is ONE strip with the same count (no pill beside it)', !!one && one.strip && /Weak signal\. 105 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));

    w.queue(10);                           // the rep keeps working: 115
    await w.advance(6000, S.each);
    one = only(w);
    ok(name + ': the queue grew to 115, the one notice says 115 (and it equals pending())', !!one && /115 changes are saved on this phone/.test(one.text) && w.pending() === 115, JSON.stringify(w.indicators()) + ' pending ' + w.pending());

    w.nav.onLine = false; w.fire('offline');
    await w.advance(1000, S.each);
    one = only(w);
    ok(name + ': offline: one strip that says offline AND how many are saved on the phone', !!one && one.strip && /offline/i.test(one.text) && /115 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));

    w.nav.onLine = true; w.fire('online');
    for (let i = 0; i < 6; i++) { w.drain(20); await w.advance(2000, S.each); }   // syncing again, 20 rows per 2 s
    await w.advance(8000, S.each);
    ok(name + ': drained and online: nothing is shown', w.indicators().length === 0, JSON.stringify(w.indicators()));

    ok(name + ': at no step were two notices visible', S.max <= 1 && !S.doubleAt, S.doubleAt);
    ok(name + ': at no step did the shown count differ from NBDOfflineSync.pending()', !S.mismatchAt, S.mismatchAt);
    ok(name + ': --nbd-top-chrome is the strip height while a strip shows, absent otherwise', !S.chromeAt, S.chromeAt);

    // A long quiet spell with nothing waiting first: a clock that survived it would make 3 new saves an instant strip.
    await w.advance(40000);
    w.queue(3);
    await w.advance(6000, S.each);
    one = only(w);
    ok(name + ': a new small wait starts a fresh clock: a pill, not an instant strip', !!one && !one.strip && /3 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
  }

  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    section(name + ' — escalation, steady saving, the OS weak-link hint');

    let w = world(page); w.queue(2); w.boot();
    await w.advance(20000);
    let one = only(w);
    ok(name + ': 2 saves waiting 20 s on an "online" phone: still just the pill', !!one && !one.strip && /2 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    await w.advance(25000);
    one = only(w);
    ok(name + ': ...after 30+ s unmoved: one strip, "2 changes are saved on this phone"', !!one && one.strip && /Weak signal\. 2 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));
    w.drain();
    await w.advance(8000);
    ok(name + ': ...and it goes away once they have synced', w.indicators().length === 0 && w.rootProps['--nbd-top-chrome'] === undefined, JSON.stringify(w.indicators()) + ' ' + w.rootProps['--nbd-top-chrome']);

    w = world(page); w.queue(6); w.boot();
    const S = watch(w);
    for (let i = 0; i < 8; i++) { await w.advance(8000, S.each); w.drain(1); }   // saves keep landing: the count keeps dropping
    ok(name + ': steady saving on a good link (the count keeps dropping) never shows the weak strip, at any step', S.stripAt === null && S.max <= 1, S.stripAt);

    w = world(page, { connection: { effectiveType: '2g', addEventListener() {} } }); w.boot();
    await w.advance(12000);
    one = only(w);
    ok(name + ': a phone whose OS reports 2g: one weak-signal strip even with nothing waiting', !!one && one.strip && /Weak signal/.test(one.text), JSON.stringify(w.indicators()));

    w = world(page, { connection: { effectiveType: '2g', addEventListener() {} }, phone: false }); w.boot();
    await w.advance(12000);
    ok(name + ': the same 2g estimate on a desktop (VPN, Chrome guess) shows nothing', w.indicators().length === 0, JSON.stringify(w.indicators()));

    w = world(page); w.boot();
    await w.advance(12000);
    ok(name + ': online, nothing waiting: nothing is shown', w.indicators().length === 0 && w.rootProps['--nbd-top-chrome'] === undefined);

    w = world(page, { online: false }); w.boot();
    await w.advance(2000);
    one = only(w);
    ok(name + ': offline with nothing waiting: one strip that says saves will queue', !!one && one.strip && /offline/i.test(one.text) && /queue/i.test(one.text), JSON.stringify(w.indicators()));

    // Connection flapping (iOS fires online/offline in bursts): never two notices, ends on the truth.
    w = world(page); w.queue(4); w.boot();
    const F = watch(w);
    await w.advance(3000, F.each);
    for (let i = 0; i < 4; i++) { w.nav.onLine = false; w.fire('offline'); await w.advance(500, F.each); w.nav.onLine = true; w.fire('online'); await w.advance(500, F.each); }
    w.nav.onLine = false; w.fire('offline');
    await w.advance(2000, F.each);
    one = only(w);
    ok(name + ': flapping offline/online: never two notices, and it ends saying offline', F.max <= 1 && !!one && one.strip && /offline/i.test(one.text), F.doubleAt || JSON.stringify(w.indicators()));
  }

  section('the weak clock — 30 s of an unmoved queue, and what starts it again');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    let w, one;

    // Where the line is, to within half a second. The 4 s poll would blur it, so the checks are made by the 'focus'
    // redraw (same clock, same rule, no wait for a poll), measured from the moment the pill first showed.
    w = world(page); w.queue(3); w.boot();
    const msIn = () => w.W.Date.now() - T0;
    let shownAt = null;
    await w.advance(8000, () => { if (shownAt === null && w.indicators().length) shownAt = msIn(); });
    ok(name + ': (setup) 3 saves waiting on a good link: the pill shows within 8 s', shownAt !== null, 'shownAt ' + shownAt);
    await w.advance(shownAt + 29500 - msIn());
    w.fire('focus');
    one = only(w);
    ok(name + ': 29.5 s after they first showed, unmoved: still the pill', !!one && !one.strip && /3 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    await w.advance(1000);
    w.fire('focus');
    one = only(w);
    ok(name + ': 30.5 s after, unmoved: the one weak strip, same count', !!one && one.strip && /Weak signal\. 3 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));

    // Signal back after a long offline with the same unsent queue: the 30 s start again from the reconnect, so it does not
    // flash "weak signal" the moment the phone has signal.
    w = world(page); w.queue(3); w.boot();
    await w.advance(40000);
    one = only(w);
    ok(name + ': (setup) 40 s unmoved on a good link: the weak strip', !!one && one.strip && /Weak signal/.test(one.text), JSON.stringify(w.indicators()));
    w.nav.onLine = false; w.fire('offline'); await w.advance(120000);
    w.nav.onLine = true; w.fire('online'); await w.advance(2000);
    one = only(w);
    ok(name + ': back online after 2 minutes, the same 3 still waiting: the pill, not an instant weak strip', !!one && !one.strip && /3 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    await w.advance(26000);            // 28 s after the reconnect
    one = only(w);
    ok(name + ': ...and 28 s after the reconnect it is still the pill', !!one && !one.strip, JSON.stringify(w.indicators()));
    await w.advance(8000);             // 36 s after: a poll has run since the 30 s mark
    one = only(w);
    ok(name + ': ...and the strip once 30 s have passed since the reconnect', !!one && one.strip && /Weak signal\. 3 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));

    // A phone in a pocket: the page is suspended, no timers run, and the 30 s measure saves that did not move while
    // being WATCHED. Coming back, the first redraw (iOS can fire 'focus' before 'visibilitychange') must not call the
    // minutes nobody looked at a weak signal.
    const hide = () => { w.doc.visibilityState = 'hidden'; (w.doc.listeners.visibilitychange || []).slice().forEach((f) => f({ type: 'visibilitychange' })); };
    const show = () => { w.doc.visibilityState = 'visible'; };
    const visible = () => (w.doc.listeners.visibilitychange || []).slice().forEach((f) => f({ type: 'visibilitychange' }));
    w = world(page); w.queue(2); w.boot();
    await w.advance(6000);
    one = only(w);
    ok(name + ': (setup) 2 saves waiting on a good link: the pill', !!one && !one.strip && /2 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    hide(); await w.advance(300000); show();   // five minutes away
    w.fire('focus');
    one = only(w);
    ok(name + ': back after 5 minutes away, the first redraw (focus): the pill, not "Weak signal" for minutes nobody watched', !!one && !one.strip && /2 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    visible(); await w.advance(250);
    one = only(w);
    ok(name + ': ...and the queue read that follows agrees (still 2 waiting): still the pill', !!one && !one.strip && /2 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));
    await w.advance(34000);
    one = only(w);
    ok(name + ': ...and once they have really sat unmoved for 30 s of being watched: the strip', !!one && one.strip && /Weak signal\. 2 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));
    w = world(page); w.queue(2); w.boot();
    await w.advance(6000);
    hide(); await w.advance(300000); w.drain(); show();   // it synced while the phone was away
    w.fire('focus');
    ok(name + ': the queue emptied while away: the first redraw is not a "Weak signal" strip', !w.indicators().some((v) => v.strip), JSON.stringify(w.indicators()));
    visible(); await w.advance(1000);
    ok(name + ': ...and once the queue is read again there is nothing to say', w.indicators().length === 0, JSON.stringify(w.indicators()));
  }

  section('the one count — pending() is the larger of the queue rows and the saves settle() still waits on');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    // Two rows are in the on-phone queue but THREE saves are waiting (settle() counted them before the queue was re-read).
    const w = world(page); w.queue(2); w.boot();
    const S = watch(w);
    for (let i = 0; i < 3; i++) w.W.NBDOfflineSync.settle(new Promise(() => {}), { timeoutMs: 1000 });
    await w.advance(3000, S.each);
    let one = only(w);
    ok(name + ': 3 saves waiting, 2 rows read: the pill says 3, and that is pending()', !!one && !one.strip && /3 changes waiting to sync/.test(one.text) && w.pending() === 3, JSON.stringify(w.indicators()) + ' pending ' + w.pending());
    await w.advance(45000, S.each);
    one = only(w);
    ok(name + ': ...and 45 s later the strip says 3 too (= pending())', !!one && one.strip && /3 changes are saved on this phone/.test(one.text) && w.pending() === 3, JSON.stringify(w.indicators()) + ' pending ' + w.pending());
    ok(name + ': at no step did the shown count differ from pending()', !S.mismatchAt && S.max <= 1, S.mismatchAt || S.doubleAt);
  }

  section('the words, exactly (singular and plural), and the element they live in');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    const weak = { connection: { effectiveType: '2g', addEventListener() {} } };
    const offline = { online: false };
    const cases = [
      ['the pill, 1 waiting', {}, 1, '1 change waiting to sync'],
      ['the pill, 2 waiting', {}, 2, '2 changes waiting to sync'],
      ['the pill, 1000 waiting', {}, 1000, '1000 changes waiting to sync'],
      ['weak, nothing waiting', weak, 0, 'Weak signal. Saves may be slow; they are kept on this phone until they sync.'],
      ['weak, 1 waiting', weak, 1, 'Weak signal. 1 change is saved on this phone and will sync when the signal improves.'],
      ['weak, 115 waiting', weak, 115, 'Weak signal. 115 changes are saved on this phone and will sync when the signal improves.'],
      ['offline, nothing waiting', offline, 0, 'You\'re offline. Saves will queue and sync when you reconnect.'],
      ['offline, 1 waiting', offline, 1, 'You\'re offline. 1 change is saved on this phone and will sync when you reconnect.'],
      ['offline, 115 waiting', offline, 115, 'You\'re offline. 115 changes are saved on this phone and will sync when you reconnect.'],
    ];
    for (const [label, opts, n, want] of cases) {
      const w = world(page, opts); w.queue(n); w.boot();
      await w.advance(6000);
      const one = only(w);
      ok(name + ': ' + label + ' says exactly: ' + want, !!one && one.text.trim() === want, one ? one.text : JSON.stringify(w.indicators()));
    }

    // One element, one polite status live region; the look it has says which of the three states it is in.
    for (const [label, opts, ms, state, strip] of [
      ['the pill', {}, 6000, 'syncing', false],
      ['the weak strip', {}, 45000, 'weak', true],
      ['the offline strip', offline, 2000, 'offline', true],
    ]) {
      const w = world(page, opts); w.queue(2); w.boot();
      await w.advance(ms);
      const el = w.doc.getElementById('nbdSyncBadge');
      const mine = !!el && el.getAttribute('role') === 'status' && el.getAttribute('aria-live') === 'polite'
        && el.getAttribute('data-state') === state && /(^|\s)is-strip(\s|$)/.test(el.className) === strip;
      ok(name + ': ' + label + ': #nbdSyncBadge is a polite status live region, data-state "' + state + '"' + (strip ? ', .is-strip' : ', no .is-strip'), mine && w.indicators().length === 1, el ? JSON.stringify({ attrs: el.attrs, cls: el.className }) : 'no element');
    }
  }

  section('the OS link rules — what a phone that reports its link is told about it');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    for (const [label, conn, want] of [
      ['slow-2g', { effectiveType: 'slow-2g' }, true],
      ['2g', { effectiveType: '2g' }, true],
      ['4g with a 1.6 s round trip', { effectiveType: '4g', rtt: 1600 }, true],
      ['4g with a 1.4 s round trip', { effectiveType: '4g', rtt: 1400 }, false],
      ['4g with an 80 ms round trip', { effectiveType: '4g', rtt: 80 }, false],
    ]) {
      const w = world(page, { connection: Object.assign({ addEventListener() {} }, conn) }); w.boot();
      await w.advance(6000);
      const one = only(w);
      ok(name + ': a phone reporting ' + label + ': ' + (want ? 'the weak-signal strip' : 'nothing shown'),
        want ? (!!one && one.strip && /Weak signal/.test(one.text)) : w.indicators().length === 0, JSON.stringify(w.indicators()));
    }
  }

  section('announcements and the sticky banner id');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    // A live region is told the same words again only if they are rewritten: write on a change only.
    const w = world(page); w.queue(105); w.boot();
    await w.advance(28000);
    const redundant = w.writes.filter((x) => x.live && x.same).length;
    ok(name + ': 28 s with a steady queue: the live region is never rewritten with the same words', redundant === 0, redundant + ' redundant writes of ' + w.writes.filter((x) => x.live).length);

    // offline-manager.js owns a sticky #nbd-offline-banner ("N offline items were lost"): the indicator must leave it alone.
    const s = world(page); s.queue(5);
    const sticky = s.doc.createElement('div'); sticky.id = 'nbd-offline-banner'; sticky.setAttribute('role', 'alert');
    sticky.textContent = '3 offline items were lost'; s.doc.body.appendChild(sticky);
    s.boot();
    await s.advance(45000);
    s.nav.onLine = false; s.fire('offline'); await s.advance(2000);
    s.nav.onLine = true; s.fire('online'); s.drain(); await s.advance(10000);
    const still = s.doc.getElementById('nbd-offline-banner');
    ok(name + ': offline-manager\'s sticky #nbd-offline-banner survives every state change, text untouched', !!still && still === sticky && H.text(still) === '3 offline items were lost', still ? H.text(still) : 'removed');
  }

  section('events redraw the one indicator at once, not on the next 4 s poll');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html']) {
    const name = page.split('/').pop();
    const liveWrites = (x) => x.writes.filter((e) => e.live).length;

    // Opened with no signal: the first look is the page's own, not the 1.5 s poll's.
    let w = world(page, { online: false }); w.boot();
    let one = only(w);
    ok(name + ': opened offline: the strip is already up before any poll', !!one && one.strip && /offline/i.test(one.text), JSON.stringify(w.indicators()));

    // A frozen page that comes back (bfcache, a locked phone) does not always get an online / offline event: focus does it.
    w = world(page); w.queue(3); w.boot();
    await w.advance(5000);
    w.nav.onLine = false; w.fire('focus');
    one = only(w);
    ok(name + ': the signal went while the page was frozen (no offline event): focus redraws at once, with the count',
      !!one && one.strip && /offline/i.test(one.text) && /3 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));

    // The phone turns: the strip is a different height at the new width, and what sits below it reads that height.
    w = world(page); w.queue(105); w.boot();
    await w.advance(45000);
    const before = w.rootProps['--nbd-top-chrome'];
    w.layout.strip = 118; w.fire('resize');
    ok(name + ': the window resizes: --nbd-top-chrome follows the new strip height at once (was ' + before + ')', before === STRIP_H + 'px' && w.rootProps['--nbd-top-chrome'] === '118px', before + ' -> ' + w.rootProps['--nbd-top-chrome']);

    // The OS revises its link estimate (navigator.connection 'change'): the strip comes and goes with it.
    const cl = {};
    const connection = { effectiveType: '4g', rtt: 80, addEventListener(t, fn) { (cl[t] = cl[t] || []).push(fn); } };
    const linkChanged = () => (cl.change || []).forEach((fn) => fn({ type: 'change' }));
    w = world(page, { connection }); w.boot();
    await w.advance(5000);
    ok(name + ': a 4g phone with nothing waiting: nothing is shown', w.indicators().length === 0, JSON.stringify(w.indicators()));
    connection.effectiveType = '2g'; linkChanged();
    one = only(w);
    ok(name + ': the link drops to 2g: the one weak-signal strip is up at once', !!one && one.strip && /Weak signal/.test(one.text) && w.rootProps['--nbd-top-chrome'] === STRIP_H + 'px', JSON.stringify(w.indicators()) + ' ' + w.rootProps['--nbd-top-chrome']);
    connection.effectiveType = '4g'; linkChanged();
    ok(name + ': ...and it is gone the moment the link is back', w.indicators().length === 0 && w.rootProps['--nbd-top-chrome'] === undefined, JSON.stringify(w.indicators()) + ' ' + w.rootProps['--nbd-top-chrome']);

    // Hidden means emptied: when it shows again with the same words, that is a change a screen reader is told.
    w = world(page); w.queue(3); w.boot();
    await w.advance(5000);
    w.drain();
    await w.advance(6000);
    const el = w.doc.getElementById('nbdSyncBadge');
    ok(name + ': once synced it is hidden and its words are emptied', !!el && el.hidden === true && H.text(el) === '', el ? el.hidden + ' "' + H.text(el) + '"' : 'no element');
    const writtenBefore = liveWrites(w);
    w.queue(3);
    await w.advance(6000);
    one = only(w);
    ok(name + ': 3 more waiting later: the same words are written again, so they are announced again', !!one && /3 changes waiting to sync/.test(one.text) && liveWrites(w) > writtenBefore, JSON.stringify(w.indicators()) + ' live writes ' + writtenBefore + ' -> ' + liveWrites(w));

    // offline and online redraw the moment they fire; the checks are made with no clock advance, so a 4 s poll cannot cover for them.
    w = world(page); w.queue(3); w.boot();
    await w.advance(5000);
    w.nav.onLine = false; w.fire('offline');
    one = only(w);
    ok(name + ': the offline event: the strip is up at once, with the count', !!one && one.strip && /You.re offline\. 3 changes are saved on this phone/.test(one.text), JSON.stringify(w.indicators()));
    w.nav.onLine = true; w.fire('online');
    one = only(w);
    ok(name + ': the online event: the strip is gone at once, the pill is what is left', !!one && !one.strip && /3 changes waiting to sync/.test(one.text), JSON.stringify(w.indicators()));

    // A strip that comes back from [hidden] publishes its height at once: a hidden element has no box to measure.
    w = world(page); w.queue(3); w.boot();
    await w.advance(40000);
    w.drain();
    await w.advance(6000);
    ok(name + ': (setup) synced: hidden, and no --nbd-top-chrome', w.rootProps['--nbd-top-chrome'] === undefined && w.indicators().length === 0, String(w.rootProps['--nbd-top-chrome']));
    w.nav.onLine = false; w.fire('offline');
    ok(name + ': offline again, from hidden: --nbd-top-chrome is the strip height at once', w.rootProps['--nbd-top-chrome'] === STRIP_H + 'px', String(w.rootProps['--nbd-top-chrome']));

    // A tab nobody is looking at does not read the on-phone queue.
    w = world(page); w.doc.visibilityState = 'hidden'; w.queue(3); w.boot();
    await w.advance(60000);
    ok(name + ': a hidden tab never polls the on-phone queue', w.reads.n === 0, w.reads.n + ' reads');
  }

  section('css — one element, two looks (declarations, not text)');
  const css = K.read('docs/pro/css/offline-sync.css');
  const strip = K.cssRule(css, '.nbd-sync-badge.is-strip') || {};
  ok('the strip look is full width at the very top, above the toasts (--z-banner-status)',
    strip.top === '0' && strip.left === '0' && strip.right === '0' && strip['max-width'] === 'none' && strip['white-space'] === 'normal'
    && /^var\(--z-banner-status,\s*10006\)$/.test(strip['z-index'] || ''), JSON.stringify(strip));
  ok('the strip clears the notch and the landscape side insets',
    /safe-area-inset-top/.test(strip.padding || '') && /safe-area-inset-left/.test(strip.padding || '') && /safe-area-inset-right/.test(strip.padding || ''), strip.padding);
  ok('hidden means gone', (K.cssRule(css, '.nbd-sync-badge[hidden]') || {}).display === 'none');
  ok('reduced motion: the strip does not slide in', (K.cssRule(css, '.nbd-sync-badge.is-strip', { media: 'prefers-reduced-motion: reduce' }) || {}).animation === 'none');

  T.done();
})();

/* tests/phone-toast-top-2026-12-15.test.js
 *
 * 2026-12-15, owner (Joe): "on phones, show toast messages at the TOP of the
 * screen instead of the bottom". A message ("Estimate saved", "Link copied") sat
 * over the Send button for about 4 seconds. Joe knows this moves EVERY toast on
 * a phone to the top; it is his decision. Below 769px wide a toast now rides the
 * top edge, under the clock and any status strip, and the bottom is left to the
 * buttons.
 *
 * Moving the lane alone broke five things that this walk pins:
 *   - five toasts stacked from the top reach the estimate builder's Send button:
 *     the stack shows at most 3 toasts (2 while the builder is open);
 *   - a toast at the very top lies on the builder's Close button: while the
 *     builder (or the document viewer) is open the lane starts below its header;
 *   - the red delivery-health banner (alert-health-banner.js) is above the toast
 *     layer and hid a top toast: it publishes its height, the lane starts below it;
 *   - so are the two sticky banners, which stay until the rep taps X: offline-manager.js
 *     ("N offline items were lost", z-index 99000) and photo-queue-recovery.js ("N photos
 *     ... cleared by your browser", 99001). Each publishes the height of the banners that
 *     are up as --nbd-notice-chrome (the larger if both are) and takes it away on dismiss;
 *   - the customer page: its toast box is styled inline, swallowed taps once
 *     stretched, and the installed iPhone app's document-viewer rule pinned its
 *     bottom, which stretched it over the whole screen.
 *
 * Real Chromium on the real /pro/explore sample account (tests/lib/demo-hosting-
 * server.js serves docs/ with firebase.json's own rewrites; no network, no auth).
 * Runs in the "Pro demo zero-network walk (Chromium)" CI job. Every check is
 * behaviour (computed style, rects, elementFromPoint); the file reads no source
 * text. The installed iPhone app is Chromium with a real top inset from CDP
 * Emulation.setSafeAreaInsetsOverride (a positive control proves it is live) and
 * navigator.standalone forced on, as tests/installed-iphone-file-handoff-2026-
 * 12-10.test.js does.
 *
 *   1. Phone 390x844, no inset: a toast sits in the top fifth of the screen; the
 *      stack grows downward and shows at most 3; a status strip (--nbd-top-chrome)
 *      or the alert banner (--nbd-alert-chrome) moves the lane under it, the
 *      larger of the two and not their sum; no animation under reduced motion.
 *   2. The lane is a phone lane only: 768 wide is at the top, 769 and a desktop
 *      window are at the bottom as they were, with all 5 toasts and the same
 *      right edge. The Draw screen keeps its own lane.
 *   3. 59px top inset (an iPhone with a Dynamic Island): the lane is clear of the
 *      clock; a status strip's own height already holds the inset (not added twice).
 *   4. The estimate builder at the Finish step, with and without the inset: Send
 *      to homeowner stays tappable under 5 toasts (exactly 2 show), so does Close,
 *      and the screen centre is not a toast. 6c runs the same on the customer page,
 *      where customer-tasks.css carries its own copy of the rule.
 *      With the builder (or the viewer) open, a status strip, the red banner or a
 *      sticky banner of 85 / 100 / 140px moves the first toast to 93 / 108 / 148
 *      (inset 0), never header-plus-chrome: chromeTerms(), on both pages.
 *   5. The alert banner, the real script: it publishes its height, a toast sits
 *      under it, dismissing it takes the number away. 5b / 5c: the same for the
 *      sticky offline and photo-loss banners, each real script, one at a time and
 *      (5d) both at once in either order.
 *   6. The installed iPhone app with the document viewer open (the real viewer
 *      code, on the dashboard and on the customer page): the lane is at the top,
 *      below the viewer's header, never stretched over the screen. 6b: the viewer
 *      on a plain phone with no inset.
 *   7. The customer page: top lane, taps pass through the lane's box, at most 3
 *      toasts, the strip moves it; desktop and 769 wide unchanged.
 *
 * Not covered: real iOS / WebKit; #v2signBtn (Send for Signature), which the
 * sample account never shows (the Kentucky gate), so only Send to homeowner is
 * hit-tested here; --nbd-alert-chrome on the customer page (customer.html does not
 * load alert-health-banner.js, so its sheet does not read the variable).
 *
 * Known limit, not fixed: the cap limits how MANY toasts show, not how tall they
 * are. With the builder open, two stacked error toasts of about 150+ characters each
 * (4-5 lines apiece) reach down to Send to homeowner for their 9 seconds; one toast,
 * long or short, never does. Messages are not clamped: the words of an error are the
 * thing the rep needs, and CSS cannot cap a stack by its height.
 *
 * Locally it SKIPS when playwright is not resolvable; under CI=true that is a
 * failure.
 *   Run: cd tests && node phone-toast-top-2026-12-15.test.js
 */
'use strict';

const { start } = require('./lib/demo-hosting-server');

let passed = 0;
let failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail ? '\n       ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1500) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
}
/** One part of the walk; a part that cannot run is one failure, and the parts after it still run. */
async function part(name, fn) {
  console.log(name);
  try { await fn(); } catch (e) { ok(name + ' ran to its end', false, (e && e.stack) || e); }
}

const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const W = 390;
const H = 844;
const MIDDLE = H / 2;       // a toast "at the top" ends above the middle of the screen
const TOP_FIFTH = 120;      // ...and starts within the top 120px (no inset)
const INSET_TOP = 59;
const INSET_BOTTOM = 34;
const near = (a, b) => Math.abs(a - b) <= 1.5;
// The chrome variables that move the lane on each page. The red banner (--nbd-alert-chrome) is the dashboard's;
// customer.html does not load alert-health-banner.js, so nothing there publishes it and its sheet does not read it.
// --nbd-notice-chrome is the sticky offline / photo-loss banners' (offline-manager.js, photo-queue-recovery.js).
const DASH_CHROME = ['--nbd-alert-chrome', '--nbd-top-chrome', '--nbd-notice-chrome'];
const CUSTOMER_CHROME = ['--nbd-top-chrome', '--nbd-notice-chrome'];

/** A phone (or any window) on the sample account: the dashboard, or the customer page. */
async function open(browser, origin, o) {
  const opts = o || {};
  const ctxOpts = { serviceWorkers: 'allow', reducedMotion: opts.motion || 'reduce', viewport: { width: opts.width || W, height: opts.height || H }, deviceScaleFactor: 2, isMobile: !opts.desktop, hasTouch: !opts.desktop };
  if (opts.standalone) ctxOpts.userAgent = IPHONE_UA;
  const ctx = await browser.newContext(ctxOpts);
  if (opts.standalone) {
    await ctx.addInitScript(() => { if (window === window.top) Object.defineProperty(Navigator.prototype, 'standalone', { get() { return true; }, configurable: true }); });
  }
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith(origin + '/')) return route.continue();
    if (FONT_HOST.test(u)) {
      const css = /fonts\.googleapis\.com/.test(u);
      return route.fulfill({ status: 200, contentType: css ? 'text/css' : 'font/woff2', body: css ? '/* hermetic */' : '' });
    }
    return route.abort('blockedbyclient');
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e).slice(0, 300)));
  // The notch. Sent before the first load and again after each navigation (cheap, idempotent).
  const cdp = await ctx.newCDPSession(page);
  const applyInset = async () => { if (opts.inset) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: INSET_TOP, bottom: INSET_BOTTOM, left: 0, right: 0 } }); };
  await applyInset();
  await page.goto(origin + '/pro/explore');
  await page.waitForURL(origin + '/pro/explore/dashboard', { timeout: 40000 });
  await applyInset();
  if (opts.customer) {
    await page.goto(origin + '/pro/explore/customer?id=sample-lead-01');
    await applyInset();
    await page.waitForFunction(() => /Jordan Avery/.test(document.body.innerText) && typeof window.exportCustomerEstimate === 'function' && !!window.NBDDocViewer && typeof window.showToast === 'function', null, { timeout: 60000, polling: 200 });
  } else {
    await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function'
      && !document.querySelector('.view-scroll.tp-booting') && typeof window.showToast === 'function', null, { timeout: 40000, polling: 100 });
  }
  await page.waitForTimeout(800);
  return { ctx, page, cdp, pageErrors };
}

/** Raise n toasts at once (unique words), then let layout settle two frames. */
const fire = (page, n, type) => page.evaluate(async (a) => {
  for (let i = 1; i <= a.n; i++) window.showToast('Toast number ' + i + ' of ' + a.n, a.type);
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}, { n, type: type || 'info' });

/** Take every toast away (the page's own timers find nothing to close and go quiet). */
const clear = (page) => page.evaluate(() => { const c = document.getElementById('toastContainer'); if (c) c.replaceChildren(); });

/** Where the lane is: the container's box, and each toast's box and whether it is shown, in document order. */
const lane = (page) => page.evaluate(() => {
  const c = document.getElementById('toastContainer');
  if (!c) return { missing: true, toasts: [], shown: [] };
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height }; };
  const toasts = Array.from(c.children).map((t) => ({ text: (t.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), display: getComputedStyle(t).display, rect: box(t) }));
  const shown = toasts.filter((t) => t.display !== 'none' && t.rect.height > 0);
  const cs = getComputedStyle(c);
  return { container: box(c), pointerEvents: cs.pointerEvents, bottomValue: cs.bottom, rightValue: cs.right, toasts, shown, count: toasts.length };
});

/** The topmost thing at a point: whether it is inside the toast lane, and what it is. */
const hit = (page, x, y) => page.evaluate((p) => {
  const el = document.elementFromPoint(p.x, p.y);
  return { inToast: !!el && !!el.closest('#toastContainer'), what: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') : null };
}, { x, y });

/** Hit-test the middle of an element: is the topmost thing there the element itself (or inside it), and not a toast. */
const hitCentre = (page, selector) => page.evaluate((s) => {
  const t = document.querySelector(s);
  if (!t) return { found: false };
  const r = t.getBoundingClientRect();
  if (!r.width || !r.height) return { found: true, shown: false };
  const out = [];
  for (const f of [0.15, 0.5, 0.85]) {
    const el = document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2);
    out.push({ self: !!el && (el === t || t.contains(el)), inToast: !!el && !!el.closest('#toastContainer'), what: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') : null });
  }
  return { found: true, shown: true, rect: { top: r.top, bottom: r.bottom }, points: out, self: out.every((p) => p.self), inToast: out.some((p) => p.inToast) };
}, selector);

const setVar = (page, name, value) => page.evaluate((a) => { if (a.value === null) document.documentElement.style.removeProperty(a.name); else document.documentElement.style.setProperty(a.name, a.value); }, { name, value });
const resize = async (page, width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(250); };

/** The inset the browser reports for env(safe-area-inset-top), measured the way the page uses it. */
const insetTop = (page) => page.evaluate(() => {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;top:0;left:0;width:1px;visibility:hidden;height:env(safe-area-inset-top, 0px)';
  document.body.appendChild(p);
  const h = p.getBoundingClientRect().height;
  p.remove();
  return h;
});

/** The builder, open on the Finish step (Send to homeowner is there). On the customer page it opens for that page's lead. */
async function openBuilderAtFinish(page, leadId) {
  await page.evaluate(async (id) => { await window.ScriptLoader.loadBundle('estimates'); window.openEstimateV2Builder(id ? { leadId: id } : undefined); }, leadId || null);
  await page.waitForFunction(() => { const m = document.getElementById('estV2Modal'); return !!m && m.classList.contains('open'); }, null, { timeout: 25000, polling: 100 });
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('[data-v3-act="jump-open"]').click());
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('.v3-sheet-row[data-v3-val="finish"]').click());
  await page.waitForFunction(() => { const b = document.getElementById('v2sendHoBtn'); return !!b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().height > 0; }, null, { timeout: 15000, polling: 100 });
  await page.waitForTimeout(400);
}

/**
 * The builder's and the viewer's lane starts below their header (notch + 74px), or 8px under a status strip
 * (--nbd-top-chrome), the red banner (--nbd-alert-chrome) or a sticky banner (--nbd-notice-chrome), whichever
 * reaches lowest; never their sum. A banner
 * that outgrows the header offset (85px: a narrow screen wraps its words) must still move the lane down, or a
 * toast lies on the header's Close button. With no inset 85 gives 93 and 100 gives 108; 140 clears the 133 an
 * inset of 59 already has. The caller has the builder (or the viewer) open.
 */
async function chromeTerms(page, label, inset, names) {
  for (const [name, px] of names.flatMap((n) => [85, 100, 140].map((v) => [n, v]))) {
    await clear(page);
    await fire(page, 1, 'info');
    // Set, measure and unset in ONE evaluate: the page's own scripts (the offline strip) remove --nbd-top-chrome
    // on their timers, and a timer cannot run in the middle of a synchronous evaluate.
    const got = await page.evaluate((a) => {
      const st = document.documentElement.style;
      st.setProperty(a.name, a.px + 'px');
      const shown = Array.from(document.getElementById('toastContainer').children).filter((t) => getComputedStyle(t).display !== 'none' && t.getBoundingClientRect().height > 0);
      const top = shown.length ? shown[0].getBoundingClientRect().top : null;
      st.removeProperty(a.name);
      return { count: shown.length, top };
    }, { name, px });
    const want = Math.max(inset + 74, px + 8);
    ok(label + ' ' + name + ' ' + px + 'px: the first toast starts at ' + want + ' (under the larger of header and chrome, not their sum)', got.count === 1 && got.top !== null && near(got.top, want), got);
  }
  await clear(page);
}

/** What the builder checks say, run with the given top inset (0 or INSET_TOP); leadId opens it on the customer page. */
async function builderChecks(page, label, inset, leadId, chromeNames) {
  await openBuilderAtFinish(page, leadId);
  const send0 = await hitCentre(page, '#v2sendHoBtn');
  const close0 = await hitCentre(page, '.v2-close');
  ok(label + ' control: with no toast, Send to homeowner is the topmost thing at its own middle', send0.shown && send0.self, send0);
  ok(label + ' control: with no toast, the Close button is the topmost thing at its own middle', close0.shown && close0.self, close0);

  await clear(page);
  await fire(page, 5, 'info');
  const l5 = await lane(page);
  const send5 = await hitCentre(page, '#v2sendHoBtn');
  const close5 = await hitCentre(page, '.v2-close');
  ok(label + ' five toasts at once: Send to homeowner is still the topmost thing across its width, not a toast', send5.self && !send5.inToast, { send5, lane: l5.shown.map((t) => [Math.round(t.rect.top), Math.round(t.rect.bottom)]) });
  ok(label + ' five toasts at once: the Close button is still the topmost thing at its middle, not a toast', close5.self && !close5.inToast, close5);
  ok(label + ' five toasts at once: exactly 2 are shown while the builder is open (the rest wait their turn)', l5.count === 5 && l5.shown.length === 2, 'in the page ' + l5.count + ', shown ' + l5.shown.length);
  ok(label + ' the toasts start below the builder header\'s Close button', l5.shown.length > 0 && l5.shown[0].rect.top >= close5.rect.bottom, JSON.stringify({ toastTop: l5.shown[0] && l5.shown[0].rect.top, closeBottom: close5.rect && close5.rect.bottom }));
  ok(label + ' the toasts start below the notch', l5.shown.length > 0 && l5.shown[0].rect.top >= inset, 'top ' + (l5.shown[0] && l5.shown[0].rect.top));

  await clear(page);
  await fire(page, 1, 'success');
  const one = await lane(page);
  const closeOne = await hitCentre(page, '.v2-close');
  ok(label + ' one toast ("Estimate saved"): the Close button is still the topmost thing at its middle', closeOne.self && !closeOne.inToast && one.shown.length === 1, { closeOne, shown: one.shown.length });

  await clear(page);
  await fire(page, 3, 'info');
  const mid = await hit(page, W / 2, 600);
  ok(label + ' three toasts: a tap at (195, 600), where the old bottom lane lay, does not land on a toast', !mid.inToast, mid);
  await chromeTerms(page, label, inset, chromeNames);
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable - browser suite SKIPPED'); return report();
  }

  const srv = await start();
  const ORIGIN = srv.origin;
  const browser = await chromium.launch();
  try {
    // ── 1, 2. the phone with no inset, then the other window sizes ─────────
    await part('1. phone (' + W + 'x' + H + '), no inset: the lane is at the top', async () => {
      const s = await open(browser, ORIGIN);
      const { page } = s;
      ok('control: the browser reports no top inset', (await insetTop(page)) === 0);
      await fire(page, 1, 'success');
      let l = await lane(page);
      ok('one toast ("Estimate saved") is in the top fifth: it starts within ' + TOP_FIFTH + 'px and ends above the middle', l.shown.length === 1 && l.shown[0].rect.top <= TOP_FIFTH && l.shown[0].rect.bottom < MIDDLE, l.shown.map((t) => t.rect));
      ok('its box spans the screen with 12px at each side (it is full width, as before)', l.shown.length === 1 && near(l.shown[0].rect.left, 12) && near(l.shown[0].rect.right, W - 12), l.shown.map((t) => t.rect));
      ok('the lane\'s own box hugs the toast: it does not reach down the screen', l.container.bottom < MIDDLE && near(l.container.top, l.shown[0].rect.top) && near(l.container.bottom, l.shown[0].rect.bottom), l.container);
      ok('the lane does not take taps (taps pass through the gaps)', l.pointerEvents === 'none', l.pointerEvents);
      const anim = await page.evaluate(() => document.querySelector('#toastContainer .toast').getAnimations().length);
      ok('reduced motion: the toast has no running animation', anim === 0, 'animations ' + anim);

      await clear(page);
      await fire(page, 3, 'info');
      l = await lane(page);
      const tops = l.shown.map((t) => t.rect.top);
      ok('three toasts are all shown, lowest ends above the middle', l.shown.length === 3 && l.shown[2].rect.bottom < MIDDLE, l.shown.map((t) => t.rect));
      ok('the stack grows downward: the oldest is at the top edge, the newest below it (the order a reader and a screen reader get)', tops[0] < tops[1] && tops[1] < tops[2] && /1 of 3/.test(l.toasts[0].text) && /3 of 3/.test(l.toasts[2].text), l.toasts.map((t) => t.text + ' @' + Math.round(t.rect.top)));

      await clear(page);
      await fire(page, 6, 'info');
      l = await lane(page);
      ok('a burst of 6: the page keeps 5 (its own cap), and no more than 3 are shown', l.count === 5 && l.shown.length === 3, 'page ' + l.count + ', shown ' + l.shown.length);
      ok('...the 3 shown are the newest, the 2 hidden are the oldest', l.shown.length === 3 && l.toasts.slice(0, 2).every((t) => t.display === 'none') && l.toasts.slice(2).every((t) => t.display !== 'none'), l.toasts.map((t) => t.text + ' ' + t.display));
      ok('...and the lowest one shown ends above the middle of the screen', l.shown.length === 3 && l.shown[2].rect.bottom < MIDDLE && l.shown[0].rect.top <= TOP_FIFTH, l.shown.map((t) => t.rect));
      await clear(page);

      // A status strip (offline) publishes its height as --nbd-top-chrome; it already holds the notch.
      await fire(page, 1, 'info');
      await setVar(page, '--nbd-top-chrome', '98px');
      l = await lane(page);
      ok('a status strip 98px tall (--nbd-top-chrome): the toast starts below it (106)', l.shown.length === 1 && near(l.shown[0].rect.top, 106), l.shown.map((t) => t.rect));
      await setVar(page, '--nbd-top-chrome', null);
      await setVar(page, '--nbd-alert-chrome', '77px');
      l = await lane(page);
      ok('the red alert banner 77px tall (--nbd-alert-chrome): the toast starts below it (85)', l.shown.length === 1 && near(l.shown[0].rect.top, 85), l.shown.map((t) => t.rect));
      await setVar(page, '--nbd-top-chrome', '98px');
      l = await lane(page);
      ok('both at once: the lane starts under the taller of the two (106), the heights are not added', l.shown.length === 1 && near(l.shown[0].rect.top, 106), l.shown.map((t) => t.rect));
      await setVar(page, '--nbd-top-chrome', null);
      await setVar(page, '--nbd-alert-chrome', null);
      l = await lane(page);
      ok('strip and banner gone: the lane is back at 8px from the top', l.shown.length === 1 && near(l.shown[0].rect.top, 8), l.shown.map((t) => t.rect));
      await clear(page);

      // The breakpoint: 768 wide is a phone lane, 769 is the desktop lane.
      await resize(page, 768, H);
      await fire(page, 1, 'info');
      l = await lane(page);
      ok('768px wide: the toast is at the top', l.shown.length === 1 && l.shown[0].rect.top <= TOP_FIFTH && l.shown[0].rect.bottom < MIDDLE, l.shown.map((t) => t.rect));
      await clear(page);
      await resize(page, 769, H);
      await fire(page, 1, 'info');
      l = await lane(page);
      ok('769px wide: the toast is at the bottom, as before', l.shown.length === 1 && l.shown[0].rect.bottom > MIDDLE && H - l.shown[0].rect.bottom <= 24, l.shown.map((t) => t.rect));
      await clear(page);

      // A desktop window: nothing of the phone lane leaks.
      await resize(page, 1280, 800);
      await fire(page, 5, 'info');
      l = await lane(page);
      const railRight = await page.evaluate(() => {
        const p = document.createElement('div');
        p.style.cssText = 'position:fixed;top:0;width:1px;visibility:hidden;right:calc(var(--nbd-fab-rail, 94px) + env(safe-area-inset-right, 0px))';
        document.body.appendChild(p);
        const right = getComputedStyle(p).right;
        p.remove();
        return right;
      });
      ok('desktop 1280x800: the lane\'s bottom is 20px and its right edge is the FAB rail\'s, as before', l.bottomValue === '20px' && l.rightValue === railRight, 'bottom ' + l.bottomValue + ', right ' + l.rightValue + ', rail ' + railRight);
      ok('desktop: all 5 toasts are shown (the phone cap does not leak) and the stack ends at the bottom edge', l.shown.length === 5 && 800 - l.container.bottom <= 24, 'shown ' + l.shown.length + ', container ' + JSON.stringify(l.container));
      ok('desktop: the lane keeps its own tap rule (none on the lane, taps on the toasts)', l.pointerEvents === 'none' && (await page.evaluate(() => getComputedStyle(document.querySelector('#toastContainer .toast')).pointerEvents)) === 'auto');
      await clear(page);
      await resize(page, W, H);

      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 2b. the Draw screen keeps its own lane ─────────────────────────────
    await part('2. the Draw screen keeps its own lane (it was already at the top)', async () => {
      const s = await open(browser, ORIGIN);
      const { page } = s;
      await page.evaluate(async () => { await window.ScriptLoader.loadBundle('drawtool'); });
      await page.waitForFunction(() => Array.from(document.styleSheets).some((x) => /draw-reticle\.css/.test(x.href || '')), null, { timeout: 20000, polling: 100 });
      await page.evaluate(() => document.body.classList.add('dr-bar-on'));
      await fire(page, 5, 'info');
      let l = await lane(page);
      ok('Draw bar on, 5 toasts: the lane starts at its own 92px, all 5 are shown (compact, tap-through)', near(l.container.top, 92) && l.shown.length === 5, 'container ' + JSON.stringify(l.container) + ', shown ' + l.shown.length);
      await page.evaluate(() => document.body.style.setProperty('--dr-toast-top', '140px'));
      l = await lane(page);
      ok('Draw measures its own top (--dr-toast-top 140px) and the lane follows it, not the generic phone lane', near(l.container.top, 140), JSON.stringify(l.container));
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 3. the iPhone with a Dynamic Island ────────────────────────────────
    await part('3. phone with a ' + INSET_TOP + 'px top inset: the lane is clear of the clock', async () => {
      const s = await open(browser, ORIGIN, { inset: true });
      const { page } = s;
      ok('positive control: the browser reports the ' + INSET_TOP + 'px inset', (await insetTop(page)) === INSET_TOP);
      await fire(page, 1, 'success');
      let l = await lane(page);
      ok('one toast starts below the clock and ends above the middle', l.shown.length === 1 && l.shown[0].rect.top >= INSET_TOP && l.shown[0].rect.bottom < MIDDLE, l.shown.map((t) => t.rect));
      await clear(page);
      await fire(page, 3, 'info');
      l = await lane(page);
      ok('three toasts: all shown, the first below the clock, the last above the middle', l.shown.length === 3 && l.shown[0].rect.top >= INSET_TOP && l.shown[2].rect.bottom < MIDDLE, l.shown.map((t) => t.rect));
      await clear(page);
      await fire(page, 1, 'info');
      await setVar(page, '--nbd-top-chrome', '98px');
      l = await lane(page);
      ok('a 98px status strip (it already holds the 59px inset): the toast starts at 106, the inset is not added a second time', l.shown.length === 1 && near(l.shown[0].rect.top, 106), l.shown.map((t) => t.rect));
      await setVar(page, '--nbd-top-chrome', null);
      await clear(page);

      await part('4. the estimate builder at Finish, with the inset', async () => { await builderChecks(page, 'inset ' + INSET_TOP + ':', INSET_TOP, null, DASH_CHROME); });
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    await part('4. the estimate builder at Finish, no inset', async () => {
      const s = await open(browser, ORIGIN);
      await builderChecks(s.page, 'inset 0:', 0, null, DASH_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 5. the red delivery-health banner (the real script) ───────────────
    await part('5. the alert banner: it publishes its height, a toast sits under it', async () => {
      const s = await open(browser, ORIGIN);
      const { page } = s;
      await page.evaluate(() => {
        // A failed delivery in the last 48h, as the ledger would answer; the real banner script then draws its banner.
        window._db = {}; window._userClaims = { admin: true };
        const q = () => ({});
        window.collection = q; window.query = q; window.orderBy = q; window.limit = q; window.where = q;
        window.getDocs = async () => ({ forEach(cb) { cb({ data: () => ({ createdAt: { toMillis: () => Date.now() }, emailStatus: 'failed:test' }) }); } });
        try { localStorage.removeItem('nbd_alert_health_dismissed'); } catch (e) { /* none */ }
        if (window.__NBD_LOADED) delete window.__NBD_LOADED['alert-health-banner'];
      });
      await page.addScriptTag({ url: ORIGIN + '/pro/js/alert-health-banner.js' });
      await page.waitForSelector('#nbd-alert-health-banner', { timeout: 20000 });
      await page.waitForTimeout(300);
      const bar = await page.evaluate(() => {
        const b = document.getElementById('nbd-alert-health-banner');
        const r = b.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, published: document.documentElement.style.getPropertyValue('--nbd-alert-chrome').trim() };
      });
      ok('control: the red banner is on screen at the top of the page', bar.top === 0 && bar.height > 40, bar);
      ok('the banner publishes its own height as --nbd-alert-chrome', near(parseFloat(bar.published), bar.height), bar);
      await fire(page, 1, 'success');
      let l = await lane(page);
      ok('a toast starts below the banner, so the banner does not hide it', l.shown.length === 1 && l.shown[0].rect.top >= bar.bottom, JSON.stringify({ toast: l.shown.map((t) => t.rect), bar }));
      ok('...but only just below it (8px), not further down the screen', l.shown.length === 1 && near(l.shown[0].rect.top, bar.bottom + 8), JSON.stringify({ toast: l.shown.map((t) => t.rect), bar }));
      const under = await hit(page, W / 2, bar.height / 2);
      ok('the banner stays the topmost thing at its own middle', !under.inToast && /nbd-alert-health-banner/.test(under.what || ''), under);

      // The banner is taller on a narrower screen (its words wrap): the number follows it.
      await resize(page, 340, H);
      const narrow = await page.evaluate(() => ({ height: document.getElementById('nbd-alert-health-banner').getBoundingClientRect().height, published: document.documentElement.style.getPropertyValue('--nbd-alert-chrome').trim() }));
      ok('control: the banner is taller at 340px wide', narrow.height > bar.height, narrow);
      ok('the published height follows the banner when it changes', near(parseFloat(narrow.published), narrow.height), narrow);
      l = await lane(page);
      ok('...and the toast still starts just below it', l.shown.length === 1 && near(l.shown[0].rect.top, narrow.height + 8), JSON.stringify({ toast: l.shown.map((t) => t.rect), narrow }));
      await resize(page, W, H);

      await page.evaluate(() => document.querySelector('#nbd-alert-health-banner button').click());
      await page.waitForTimeout(300);
      const gone = await page.evaluate(() => ({ banner: !!document.getElementById('nbd-alert-health-banner'), published: document.documentElement.style.getPropertyValue('--nbd-alert-chrome') }));
      ok('dismissing the banner removes the number (not a 0, the page\'s own fallback applies)', !gone.banner && gone.published === '', gone);
      l = await lane(page);
      ok('...and the toast is back at 8px from the top', l.shown.length === 1 && near(l.shown[0].rect.top, 8), l.shown.map((t) => t.rect));
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 5b-5d. the two sticky banners that outrank the toast layer (z-index 99000 and 99001) ──
    // offline-manager.js ("N offline items were lost", customer page) and photo-queue-recovery.js ("N photos ...
    // cleared by your browser", dashboard and, through the photos bundle, the customer page) draw a fixed banner
    // at the top that stays until the rep taps X. Each file now publishes the height of the banners that are up as
    // --nbd-notice-chrome, the largest if both are, and takes the number away when the last one goes. The real
    // scripts run here, raised the way the pages raise them: both warn when a counter kept in localStorage is
    // above what IndexedDB really holds, so set the counter and let the script run (the page's own copy found
    // nothing at boot, so the file runs once more).
    const OFFLINE_ID = 'nbd-offline-banner';
    const PHOTO_ID = 'nbd-photo-loss-banner';
    const raiseOffline = async (page) => {
      await page.evaluate(() => localStorage.setItem('nbd_offline_queue_last_known_size', '3'));
      await page.addScriptTag({ url: ORIGIN + '/pro/js/offline-manager.js' });
      await page.waitForSelector('#' + OFFLINE_ID, { timeout: 20000 });
      await page.waitForTimeout(300);
    };
    const raisePhoto = async (page) => {
      await page.evaluate(() => { localStorage.setItem('nbd_photo_queue_last_known_size', '2'); delete window.__nbdPhotoQueueRecoveryBound; });
      if (!(await page.evaluate(() => !!window.NBDPhotoQueueStore))) await page.addScriptTag({ url: ORIGIN + '/pro/js/photo-queue-store.js' });
      await page.addScriptTag({ url: ORIGIN + '/pro/js/photo-queue-recovery.js' });
      await page.waitForSelector('#' + PHOTO_ID, { timeout: 20000 });
      await page.waitForTimeout(300);
    };
    const noticeFacts = (page, id) => page.evaluate((i) => {
      const b = document.getElementById(i);
      const r = b ? b.getBoundingClientRect() : null;
      return { present: !!b, top: r && r.top, bottom: r && r.bottom, height: r && r.height, published: document.documentElement.style.getPropertyValue('--nbd-notice-chrome').trim() };
    }, id);
    const published = (page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--nbd-notice-chrome').trim());
    const dismiss = async (page, id) => { await page.evaluate((i) => document.querySelector('#' + i + ' button').click(), id); await page.waitForTimeout(300); };
    // Both banners carry 10px of bottom padding; add px to it so the banner is px taller (set through the CSSOM, which the CSP allows).
    const stretch = async (page, id, px) => { await page.evaluate((a) => { document.getElementById(a.id).style.paddingBottom = (10 + a.px) + 'px'; }, { id, px }); await page.waitForTimeout(300); };
    const topmostAt = (page, id, y) => page.evaluate((a) => { const el = document.elementFromPoint(a.x, a.y); return { inBanner: !!el && !!el.closest('#' + a.id), inToast: !!el && !!el.closest('#toastContainer') }; }, { id, x: W / 2, y });

    /** One banner up on its own: it publishes, a toast sits under it, a taller banner moves it, dismissing takes the number away. */
    const noticeChecks = async (page, label, id, inset) => {
      const f = await noticeFacts(page, id);
      ok(label + ' control: the banner is at the very top of the screen and tall enough to hide a toast', f.present && f.top === 0 && f.height > 40, f);
      ok(label + ' the banner publishes its own height as --nbd-notice-chrome', near(parseFloat(f.published), f.height), f);
      if (inset) ok(label + ' control: its height holds the notch (its own padding), so the number does too', f.height > inset + 40, f);
      await clear(page);
      await fire(page, 1, 'success');
      let l = await lane(page);
      ok(label + ' a toast starts just below the banner (8px), so the banner does not hide it', l.shown.length === 1 && near(l.shown[0].rect.top, f.bottom + 8), JSON.stringify({ toast: l.shown.map((t) => t.rect), banner: f }));
      const mid = l.shown.length ? await topmostAt(page, id, (l.shown[0].rect.top + l.shown[0].rect.bottom) / 2) : {};
      ok(label + ' the toast is the topmost thing at its own middle', mid.inToast === true && mid.inBanner === false, mid);
      const under = await topmostAt(page, id, f.height / 2);
      ok(label + ' the banner stays the topmost thing at its own middle (no toast lies on it)', under.inBanner === true && under.inToast === false, under);
      await clear(page);
      await fire(page, 5, 'info');
      l = await lane(page);
      ok(label + ' five toasts: 3 are shown and every one starts below the banner', l.shown.length === 3 && l.shown.every((t) => t.rect.top >= f.bottom), JSON.stringify({ shown: l.shown.map((t) => t.rect), banner: f }));
      await clear(page);

      // A banner that grows (its words wrap on a narrow screen): the number and the toast follow it.
      await fire(page, 1, 'info');
      await stretch(page, id, 30);
      const tall = await noticeFacts(page, id);
      l = await lane(page);
      ok(label + ' control: the banner is 30px taller', near(tall.height, f.height + 30), tall);
      ok(label + ' the published height follows the banner when it changes', near(parseFloat(tall.published), tall.height), tall);
      ok(label + ' ...and the toast still starts just below it', l.shown.length === 1 && near(l.shown[0].rect.top, tall.bottom + 8), JSON.stringify({ toast: l.shown.map((t) => t.rect), tall }));

      await dismiss(page, id);
      const gone = await noticeFacts(page, id);
      ok(label + ' dismissing the banner removes the number (not a 0: the page\'s own fallback applies)', !gone.present && gone.published === '', gone);
      l = await lane(page);
      ok(label + ' ...and the toast is back at its own top (' + (inset + 8) + ')', l.shown.length === 1 && near(l.shown[0].rect.top, inset + 8), l.shown.map((t) => t.rect));
      await clear(page);
    };

    await part('5b. offline-manager.js\'s sticky banner (customer page, ' + INSET_TOP + 'px inset): it publishes its height, the toast sits under it', async () => {
      const s = await open(browser, ORIGIN, { customer: true, inset: true });
      await raiseOffline(s.page);
      await noticeChecks(s.page, 'offline banner:', OFFLINE_ID, INSET_TOP);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });
    await part('5c. photo-queue-recovery.js\'s sticky banner (dashboard): it publishes its height, the toast sits under it', async () => {
      const s = await open(browser, ORIGIN);
      await raisePhoto(s.page);
      await noticeChecks(s.page, 'photo-loss banner:', PHOTO_ID, 0);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // Both at once (the customer page loads offline-manager.js and, by bundle, photo-queue-recovery.js): they share
    // the top edge, so the lane clears the taller. Closing one must not take the other's number away, and the
    // number must fall to the one that is left when the taller goes. Each order is walked from a fresh page.
    const bothBanners = async (tallerId, label) => {
      const s = await open(browser, ORIGIN, { customer: true });
      const { page } = s;
      const shorterId = tallerId === OFFLINE_ID ? PHOTO_ID : OFFLINE_ID;
      await raiseOffline(page);
      await raisePhoto(page);
      const both = await Promise.all([noticeFacts(page, OFFLINE_ID), noticeFacts(page, PHOTO_ID)]);
      ok(label + ' control: both banners are up', both[0].present && both[1].present, both);
      await stretch(page, tallerId, 45);
      const t = await noticeFacts(page, tallerId);
      const sh = await noticeFacts(page, shorterId);
      ok(label + ' control: the ' + tallerId + ' banner is 45px taller than the other', near(t.height, sh.height + 45), { t, sh });
      ok(label + ' both up: the published height is the taller one\'s, not the shorter one\'s and not their sum', near(parseFloat(t.published), t.height) && near(parseFloat(sh.published), t.height), { t, sh });
      await fire(page, 1, 'info');
      let l = await lane(page);
      ok(label + ' both up: the toast starts just below the taller banner', l.shown.length === 1 && near(l.shown[0].rect.top, t.bottom + 8), JSON.stringify({ toast: l.shown.map((x) => x.rect), t }));

      await dismiss(page, shorterId);
      const afterShort = await published(page);
      ok(label + ' closing the SHORTER banner leaves the number at the taller one\'s height (it is still up)', near(parseFloat(afterShort), t.height), afterShort);
      l = await lane(page);
      ok(label + ' ...and the toast is still below the taller banner', l.shown.length === 1 && near(l.shown[0].rect.top, t.bottom + 8), l.shown.map((x) => x.rect));
      await dismiss(page, tallerId);
      const afterBoth = await published(page);
      ok(label + ' closing the last banner removes the number', afterBoth === '', afterBoth);
      l = await lane(page);
      ok(label + ' ...and the toast is back at 8px from the top', l.shown.length === 1 && near(l.shown[0].rect.top, 8), l.shown.map((x) => x.rect));
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    };
    await part('5d. both sticky banners up, the offline one taller (customer page)', async () => { await bothBanners(OFFLINE_ID, 'offline taller:'); });
    await part('5d. both sticky banners up, the photo-loss one taller (customer page)', async () => {
      // Here the taller banner goes FIRST: the number must fall to the shorter one's height, not stay stale or vanish.
      const s = await open(browser, ORIGIN, { customer: true });
      const { page } = s;
      await raiseOffline(page);
      await raisePhoto(page);
      await stretch(page, PHOTO_ID, 45);
      const t = await noticeFacts(page, PHOTO_ID);
      const sh = await noticeFacts(page, OFFLINE_ID);
      ok('photo taller: control: the photo-loss banner is 45px taller than the offline one', near(t.height, sh.height + 45), { t, sh });
      ok('photo taller: both up: the published height is the taller one\'s', near(parseFloat(t.published), t.height) && near(parseFloat(sh.published), t.height), { t, sh });
      await dismiss(page, PHOTO_ID);
      const afterTall = await published(page);
      ok('photo taller: closing the TALLER banner drops the number to the one left (not stale, not removed)', near(parseFloat(afterTall), sh.height), { afterTall, left: sh.height });
      await fire(page, 1, 'info');
      const l = await lane(page);
      ok('photo taller: ...and the toast moves up to sit under the one left', l.shown.length === 1 && near(l.shown[0].rect.top, sh.bottom + 8), JSON.stringify({ toast: l.shown.map((x) => x.rect), sh }));
      await dismiss(page, OFFLINE_ID);
      ok('photo taller: closing the last banner removes the number', (await published(page)) === '');
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 6. the installed iPhone app, the document viewer open ──────────────
    const openViewer = async (page) => {
      await page.waitForFunction(() => !!window.NBDDocViewer, null, { timeout: 30000, polling: 200 });
      await page.waitForTimeout(1500);
      await page.evaluate((u) => { window.NBDDocViewer.open({ url: u, title: 'Filed estimate', filename: 'Filed-estimate.pdf' }); }, ORIGIN + '/pro/no-such-file.pdf');
      await page.waitForSelector('#nbd-doc-viewer-overlay.open', { timeout: 20000 });
      await page.waitForTimeout(1200);
    };
    const viewerChecks = async (page, label, inset, chromeNames) => {
      await openViewer(page);
      ok(label + ' control: the installed-app rules are live (window._iosApp) and the viewer is open', await page.evaluate(() => !!window._iosApp && !!document.querySelector('#nbd-doc-viewer-overlay.open')));
      await clear(page);
      await fire(page, 1, 'success');
      let l = await lane(page);
      const closeBtn = await hitCentre(page, '#nbdv-close');
      ok(label + ' a message while the viewer is open: it is at the top, not stretched over the screen', l.shown.length === 1 && l.shown[0].rect.top < MIDDLE && l.container.bottom < MIDDLE, JSON.stringify({ container: l.container, shown: l.shown.map((t) => t.rect) }));
      ok(label + ' ...and the viewer\'s own Close button is still the topmost thing at its middle', closeBtn.shown && closeBtn.self && !closeBtn.inToast, closeBtn);
      ok(label + ' ...the toast starts below the notch and below the viewer\'s header', l.shown.length === 1 && l.shown[0].rect.top >= inset && (await page.evaluate(() => document.querySelector('.nbdv-header').getBoundingClientRect().bottom)) <= l.shown[0].rect.top, l.shown.map((t) => t.rect));
      const centre = await hit(page, W / 2, MIDDLE);
      ok(label + ' the middle of the screen is the viewer, not a layer of the lane (it takes no taps)', !centre.inToast, centre);
      await clear(page);
      await fire(page, 5, 'info');
      l = await lane(page);
      const centre5 = await hit(page, W / 2, MIDDLE);
      const foot = await hitCentre(page, '.nbdv-action-btn');
      ok(label + ' five messages: the viewer\'s footer buttons and the screen middle are still not under a toast', !centre5.inToast && foot.self && !foot.inToast, { centre5, foot });
      await chromeTerms(page, label, inset, chromeNames);
    };
    await part('6. installed iPhone app, the document viewer open (dashboard)', async () => {
      const s = await open(browser, ORIGIN, { standalone: true, inset: true });
      await viewerChecks(s.page, 'dashboard:', INSET_TOP, DASH_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 6b. the viewer on a plain phone browser (no inset): the chrome terms bite at 93 and 108 ──
    await part('6b. document viewer on a plain phone (dashboard), no inset: a tall banner or strip still moves the lane', async () => {
      const s = await open(browser, ORIGIN);
      await openViewer(s.page);
      await chromeTerms(s.page, 'dashboard viewer, inset 0:', 0, DASH_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });
    await part('6b. document viewer on a plain phone (customer page), no inset: a tall banner or strip still moves the lane', async () => {
      const s = await open(browser, ORIGIN, { customer: true });
      await openViewer(s.page);
      await chromeTerms(s.page, 'customer viewer, inset 0:', 0, CUSTOMER_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 6c. the estimate builder on the customer page ──────────────────────
    const CUSTOMER_LEAD = 'sample-lead-01';
    await part('6c. the customer page, estimate builder at Finish, no inset', async () => {
      const s = await open(browser, ORIGIN, { customer: true });
      await builderChecks(s.page, 'customer builder, inset 0:', 0, CUSTOMER_LEAD, CUSTOMER_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });
    await part('6c. the customer page, estimate builder at Finish, with the ' + INSET_TOP + 'px inset', async () => {
      const s = await open(browser, ORIGIN, { customer: true, inset: true });
      ok('positive control: the browser reports the ' + INSET_TOP + 'px inset', (await insetTop(s.page)) === INSET_TOP);
      await builderChecks(s.page, 'customer builder, inset ' + INSET_TOP + ':', INSET_TOP, CUSTOMER_LEAD, CUSTOMER_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    // ── 7. the customer page ───────────────────────────────────────────────
    await part('7. the customer page (' + W + 'x' + H + ')', async () => {
      const s = await open(browser, ORIGIN, { customer: true });
      const { page } = s;
      await fire(page, 1, 'success');
      let l = await lane(page);
      ok('one toast is at the top: its lane starts within ' + TOP_FIFTH + 'px and ends above the middle', l.shown.length === 1 && l.container.top <= TOP_FIFTH && l.container.bottom < MIDDLE && l.shown[0].rect.bottom < MIDDLE, JSON.stringify({ container: l.container, shown: l.shown.map((t) => t.rect) }));
      ok('the lane runs 12px in from each side and hugs its toast (it is not stretched down the screen)', near(l.container.left, 12) && near(l.container.right, W - 12) && near(l.container.top, l.shown[0].rect.top) && near(l.container.bottom, l.shown[0].rect.bottom), l.container);
      ok('the lane itself takes no taps (its toasts do)', l.pointerEvents === 'none' && (await page.evaluate(() => getComputedStyle(document.querySelector('#toastContainer > div')).pointerEvents)) === 'auto', l.pointerEvents);
      ok('the toast fills the lane, full width as on the dashboard (12px at each side)', l.shown.length === 1 && near(l.shown[0].rect.left, 12) && near(l.shown[0].rect.right, W - 12), l.shown.map((t) => t.rect));
      await clear(page);
      await fire(page, 2, 'info');
      l = await lane(page);
      const gapY = l.shown.length === 2 ? (l.shown[0].rect.bottom + l.shown[1].rect.top) / 2 : -1;
      const inGap = l.shown.length === 2 ? await hit(page, (l.shown[0].rect.left + l.shown[0].rect.right) / 2, gapY) : { inToast: true };
      ok('a tap in the gap between two toasts reaches the page under it, not the lane', l.shown.length === 2 && gapY > 0 && !inGap.inToast, JSON.stringify({ gapY, inGap, shown: l.shown.map((t) => t.rect) }));

      await clear(page);
      await fire(page, 5, 'info');
      l = await lane(page);
      ok('a burst of 5: no more than 3 are shown, the newest', l.count === 5 && l.shown.length === 3 && l.toasts.slice(0, 2).every((t) => t.display === 'none') && l.shown[2].rect.bottom < MIDDLE, 'page ' + l.count + ', shown ' + l.shown.length);
      await clear(page);
      await fire(page, 1, 'info');
      await setVar(page, '--nbd-top-chrome', '98px');
      l = await lane(page);
      ok('a 98px status strip: the lane starts below it (106)', l.shown.length === 1 && near(l.container.top, 106), JSON.stringify(l.container));
      await setVar(page, '--nbd-top-chrome', null);
      await clear(page);

      await resize(page, 769, H);
      await fire(page, 1, 'info');
      l = await lane(page);
      ok('769px wide: the toast is at the bottom, not stretched, taps on the lane as before', l.shown.length === 1 && l.container.top > MIDDLE && H - l.container.bottom <= 100, JSON.stringify(l.container));
      ok('769px wide: the lane is not the phone lane (it takes taps as it always did)', l.pointerEvents === 'auto', l.pointerEvents);
      await clear(page);
      await resize(page, 1280, 800);
      await fire(page, 5, 'info');
      l = await lane(page);
      ok('desktop 1280x800: all 5 toasts are shown, at the bottom right', l.shown.length === 5 && 800 - l.container.bottom <= 24 && l.container.right > 1280 - 120, JSON.stringify(l.container));
      await clear(page);
      await resize(page, W, H);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });

    await part('7b. the customer page, installed iPhone app with the inset, then the document viewer open', async () => {
      const s = await open(browser, ORIGIN, { customer: true, standalone: true, inset: true });
      const { page } = s;
      ok('positive control: the browser reports the ' + INSET_TOP + 'px inset', (await insetTop(page)) === INSET_TOP);
      await fire(page, 1, 'success');
      const l = await lane(page);
      ok('one toast starts below the clock and ends above the middle', l.shown.length === 1 && l.container.top >= INSET_TOP && l.container.bottom < MIDDLE, JSON.stringify(l.container));
      await clear(page);
      await viewerChecks(page, 'customer:', INSET_TOP, CUSTOMER_CHROME);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    });
  } finally {
    await browser.close();
    await srv.close();
  }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

/* tests/record-tab-catchup-2026-12-10.test.js
 *
 * The record button on Catch up my numbers, as PAINTED on the real
 * /pro/explore sample account (tests/lib/demo-hosting-server.js,
 * firebase.json's own rewrites, no network, no sign-in).
 *
 * The round record button is hidden on Catch up on a phone (it sat over the
 * cards, 2026-12-09). Review of that change (2026-12-10) found three things;
 * the checks marked [was red] failed before the fix.
 *
 *   1. With the Record tab in the bottom nav (flag recordVisitTab), a tap on
 *      the tab dimmed the whole screen and showed no menu: the rule hid the
 *      wrapper the menu lives in. [was red]
 *   2. The rule had no breakpoint, so a desktop lost the button too. It
 *      follows the bottom nav now: nav on screen, no round button. [was red]
 *   3. Catch up kept the 74 px of scroll room reserved for the hidden
 *      button. [was red] The last control still clears the bottom nav.
 *
 * The flag is turned on the way an account gets it: the page's own setDoc
 * writes feature_flags/_default, the sample store keeps it, and a reload reads
 * it back through feature-flags.js and dark-features.js.
 *
 * It reads no source file: every assertion is on the rendered page.
 * Locally it SKIPS when playwright is not resolvable; under CI=true that is
 * a failure.   Run: cd tests && node record-tab-catchup-2026-12-10.test.js
 */
'use strict';

const { start } = require('./lib/demo-hosting-server');

let passed = 0;
let failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 1200) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
}

const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

// Runs in the page: what is on screen right now.
function look() {
  const drawn = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && Number(getComputedStyle(e).opacity) > 0;
  const onTop = (e) => { const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (hit === e || e.contains(hit)); };
  const inView = (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight; };
  const nav = document.getElementById('mobile-nav');
  const menu = document.getElementById('nbd-vr-menu');
  const dim = document.querySelector('.nbd-vr-dim');
  const items = menu ? [...menu.querySelectorAll('[role="menuitem"]')] : [];
  return {
    view: [...document.querySelectorAll('.view.active')].map((v) => v.id).join(','),
    button: drawn(document.querySelector('#nbd-vr-fab .nbd-vr-fabbtn')),
    nav: !!nav && nav.getClientRects().length > 0,
    tab: drawn(document.getElementById('mni-record')),
    dim: !!dim && dim.getClientRects().length > 0,
    items: items.filter((b) => drawn(b) && inView(b) && onTop(b)).map((b) => b.textContent.trim())
  };
}

// Runs in the page: Catch up scrolled to its end. Where the last thing a
// finger can use sits against the bottom nav, and the room kept under it.
async function endOfCatchUp() {
  const sc = document.querySelector('#view-catchup .view-scroll');
  sc.scrollTop = sc.scrollHeight;
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise((r) => setTimeout(r, 250));
  let last = null;
  for (const e of sc.querySelectorAll('button, input, select, textarea, a[href]')) {
    // A control inside a closed <details> ("More details" on a job card, #3427)
    // cannot be tapped, so it is not "the last control a finger can use". The
    // browser still hands such a control a layout box, far below the page.
    if (e.closest('details:not([open])')) continue;
    if (e.getClientRects().length && (!last || e.getBoundingClientRect().bottom > last.getBoundingClientRect().bottom)) last = e;
  }
  const lr = last.getBoundingClientRect();
  const hit = document.elementFromPoint(lr.left + lr.width / 2, lr.top + lr.height / 2);
  const px = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).paddingBottom);
  return {
    last: last.textContent.trim().slice(0, 24),
    reachable: !!hit && (hit === last || last.contains(hit)),
    gapToNav: Math.round(document.getElementById('mobile-nav').getBoundingClientRect().top - lr.bottom),
    room: px('#view-catchup .view-scroll'),
    homeRoom: px('#view-home .view-scroll')
  };
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable — SKIPPED'); return report();
  }

  const srv = await start();
  const ORIGIN = srv.origin;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow', reducedMotion: 'reduce' });
    await ctx.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.startsWith(ORIGIN + '/')) return route.continue();
      if (FONT_HOST.test(u)) {
        const css = /fonts\.googleapis\.com/.test(u);
        return route.fulfill({ status: 200, contentType: css ? 'text/css' : 'font/woff2', body: css ? '/* hermetic */' : '' });
      }
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e).slice(0, 300)));

    const booted = async () => {
      await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function', null, { timeout: 40000, polling: 200 });
      // the launcher draws the button, then shows it once its stylesheet is in
      await page.waitForFunction(() => { const b = document.getElementById('nbd-vr-fab'); return !!b && !b.hidden; }, null, { timeout: 30000, polling: 200 });
    };
    const openCatchUp = async () => {
      await page.evaluate(() => window.goTo('catchup'));
      await page.waitForFunction(() => { const s = document.querySelector('#view-catchup.active .view-scroll'); return !!s && !!s.querySelector('button'); }, null, { timeout: 30000, polling: 200 });
      await page.waitForTimeout(300);
    };
    // the recorder's files and the menu's own file arrive on the first open
    const menuOpened = (ms) => page.waitForFunction(() => { const m = document.getElementById('nbd-vr-menu'); return !!m && !m.hidden; }, null, { timeout: ms || 30000, polling: 200 });

    await page.goto(ORIGIN + '/pro/explore');
    await page.waitForURL(ORIGIN + '/pro/explore/dashboard', { timeout: 40000 });
    await booted();

    // ── a phone, round button (the flag is off) ─────────────────────────
    console.log('1. Phone, round button: gone on Catch up, and so is its room');
    const home = await page.evaluate(look);
    ok('390 px: the round record button is drawn on Home, over the bottom nav', home.view === 'view-home' && home.button && home.nav && !home.tab, JSON.stringify(home));
    await openCatchUp();
    const cu = await page.evaluate(look);
    ok('390 px: it is not drawn on Catch up', cu.view === 'view-catchup' && !cu.button && cu.nav, JSON.stringify(cu));
    // The sample account's strip floats above the button's place and keeps its
    // own room (demo-mode.css). Set its class aside to measure what a signed-in
    // account gets, then put it back.
    await page.evaluate(() => document.documentElement.classList.remove('nbd-demo'));
    const signedIn = await page.evaluate(endOfCatchUp);
    await page.evaluate(() => document.documentElement.classList.add('nbd-demo'));
    ok('390 px: Catch up keeps the nav\'s room only, 74 px less than Home, which still clears the button [was red]', signedIn.homeRoom - signedIn.room === 74, JSON.stringify(signedIn));
    ok('390 px: its last control ends above the bottom nav and takes a tap', signedIn.reachable && signedIn.gapToNav >= 8, JSON.stringify(signedIn));
    const sample = await page.evaluate(endOfCatchUp);
    ok('390 px: in the sample account the last control is still clear of the nav and the strip', sample.reachable && sample.gapToNav >= 8, JSON.stringify(sample));

    // ── the breakpoint ──────────────────────────────────────────────────
    console.log('2. The button follows the bottom nav: nav on screen, no round button on Catch up');
    for (const w of [768, 769, 1280]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.waitForTimeout(300);
      const s = await page.evaluate(look);
      ok(w + ' px: ' + (w <= 768 ? 'bottom nav, no round button' : 'no bottom nav, and the round button is back') + (w > 768 ? ' [was red]' : ''), s.view === 'view-catchup' && s.nav === (w <= 768) && s.button === (w > 768), JSON.stringify(s));
    }
    // with no button to click the check below says so; it does not wait out the default 30 s first
    const clicked = await page.click('#nbd-vr-fab .nbd-vr-fabbtn', { timeout: 5000 }).then(() => true, () => false);
    if (clicked) await menuOpened();
    const desk = await page.evaluate(look);
    ok('1280 px: on Catch up the round button opens its menu, Record visit in it [was red]', desk.items.includes('Record visit'), JSON.stringify(desk));
    await page.keyboard.press('Escape');

    // ── a phone with the Record tab ─────────────────────────────────────
    console.log('3. Phone, Record tab (flag recordVisitTab on): the tab opens the menu on Catch up');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.setDoc(window.doc(window.db, 'feature_flags', '_default'), { recordVisitTab: true }));
    await page.waitForTimeout(600);   // the sample store writes itself down 150 ms after a change
    await page.reload();
    await booted();
    await page.waitForSelector('#mni-record', { timeout: 30000 });
    await openCatchUp();
    const tabbed = await page.evaluate(look);
    ok('390 px: the Record tab is in the bottom nav and no round button is drawn on Catch up', tabbed.view === 'view-catchup' && tabbed.tab && !tabbed.button, JSON.stringify(tabbed));
    await page.click('#mni-record');
    await menuOpened();
    await page.waitForTimeout(300);
    const open = await page.evaluate(look);
    ok('390 px: a tap on the tab shows the menu over the dim: Recent visits and Record visit, on screen and on top [was red]',
      open.dim && open.items.includes('Recent visits') && open.items.includes('Record visit') && !open.button, JSON.stringify(open));
    await page.mouse.click(195, 200);   // the dim
    await page.waitForTimeout(400);
    const shut = await page.evaluate(look);
    ok('390 px: a tap on the dim closes it and Catch up is back', !shut.dim && shut.items.length === 0 && shut.view === 'view-catchup', JSON.stringify(shut));

    ok('no page error on the way', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await browser.close();
    await srv.close();
  }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

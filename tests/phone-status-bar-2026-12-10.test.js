/* tests/phone-status-bar-2026-12-10.test.js
 *
 * 2026-12-10, "page content slides under the clock and battery". The installed
 * iPhone app (home-screen icon) draws the page under a see-through status bar.
 * The dark top bar was the only thing that kept that zone clear, and on a phone
 * the whole page scrolls, so the bar scrolled away and the page's own content
 * sat under the clock. Every screen of the dashboard did it. The Deleted and
 * Archived drawers open from the very top of the screen, so their title and
 * close button sat in the same zone.
 *
 * Real Chromium on the real /pro/explore sample account (tests/lib/demo-hosting-
 * server.js serves docs/ with firebase.json's own rewrites; no network, no
 * auth). Runs in the "Pro demo zero-network walk (Chromium)" CI job.
 *
 * The installed iPhone app is reproduced with the two things tests/e2e/phone-ux-
 * batch-2026-10-03.spec.js uses:
 *   - a real top inset from CDP Emulation.setSafeAreaInsetsOverride, so
 *     env(safe-area-inset-top) resolves to it. A positive control checks the
 *     inset is live first, so a browser that ignores the override fails loudly
 *     instead of passing every check at 0px;
 *   - the @media (display-mode: standalone) rules made unconditional in place,
 *     because a browser tab never matches display-mode: standalone.
 *
 *   1. Phone, 390x844, 59px top inset (an iPhone with a Dynamic Island):
 *      a. after scrolling, the 59px under the clock is one solid colour, the top
 *         bar's own #0A0C0F, on Home, Analytics, Catch up, Schedule and CRM
 *         (on CRM the closed drawers' shadow reaches the screen edge, so that
 *         screen is the one that needs the strip above them);
 *      b. a tap in that zone still reaches what is under it;
 *      c. element.scrollIntoView({block:'start'}) lands just below the zone, not
 *         behind it;
 *      d. the Deleted leads drawer's title and close button start below the zone.
 *   2. The same phone with no inset (a browser tab, Android): nothing is painted
 *      over the page and scrollIntoView still lands at the very top; the Deleted
 *      leads drawer has no top padding.
 *   3. Opening a screen on a phone (Jo, 2026-12-10, "open at the top"): switching to
 *      another screen with the bottom bar or the More menu opens it at the top, not
 *      at the scroll position of the screen just left; tapping the screen you are
 *      already on does not move the page; the browser's Back leaves the page alone
 *      (checked with the browser's own scroll restoration on and off).
 *   4. The same for an in-page link to another screen (Home's "Plan Jobs", the
 *      Money close-out list, the breadcrumb are <a href="#/...">): the browser
 *      changes the hash itself, so it reaches the app as a hashchange, the same
 *      event Back and Forward cause. The link opens Schedule at the top; Back
 *      and Forward after it still leave the page where the browser puts it.
 *
 * Not covered here: real iOS / WebKit. This is Chromium with a simulated inset.
 *
 * Locally it SKIPS when playwright is not resolvable; under CI=true that is a
 * failure. Every check is behaviour (pixels, rects, hit tests); the file reads
 * no source text.
 *   Run: cd tests && node phone-status-bar-2026-12-10.test.js
 */
'use strict';

const { start } = require('./lib/demo-hosting-server');

let passed = 0;
let failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 1500) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
}

const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const W = 390;
const H = 844;
const INSET_TOP = 59;
const INSET_BOTTOM = 34;
const BAR_COLOUR = '10,12,15'; // #0A0C0F: the top bar's base colour and the page's theme-color
const VIEWS = [['home', 'Home'], ['board', 'Analytics'], ['catchup', 'Catch up'], ['schedule', 'Schedule'], ['crm', 'CRM']];

async function openSample(browser, origin, inset) {
  const ctx = await browser.newContext({ serviceWorkers: 'allow', reducedMotion: 'reduce', viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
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
  // The notch. Sent before the first load and again after the redirect (cheap, idempotent).
  const cdp = await ctx.newCDPSession(page);
  const applyInset = async () => { if (inset) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: INSET_TOP, bottom: INSET_BOTTOM, left: 0, right: 0 } }); };
  await applyInset();
  await page.goto(origin + '/pro/explore');
  await page.waitForURL(origin + '/pro/explore/dashboard', { timeout: 40000 });
  await applyInset();
  await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function'
    && !document.querySelector('.view-scroll.tp-booting'), null, { timeout: 40000, polling: 100 });
  // A blank page of the same browser decodes the screenshots (the app page keeps its own CSP).
  const tool = await ctx.newPage();
  return { ctx, page, tool, pageErrors };
}

// The installed app's @media (display-mode: standalone) rules, made unconditional in place.
// Re-run after anything that may have added a stylesheet (idempotent). Returns how many it rewrote.
async function forceStandalone(page) {
  return page.evaluate(() => {
    let n = 0;
    for (const sheet of Array.from(document.styleSheets)) {
      let rules; try { rules = sheet.cssRules; } catch (_) { continue; }
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        if (r.type !== CSSRule.MEDIA_RULE || !/display-mode:\s*standalone/.test(r.conditionText)) continue;
        const rest = r.conditionText.replace(/\(\s*display-mode:\s*standalone\s*\)/, '').replace(/^\s*and\s+/, '').replace(/\s+and\s*$/, '').trim() || 'all';
        const text = '@media ' + rest + ' {' + Array.from(r.cssRules).map((x) => x.cssText).join('\n') + '}';
        sheet.deleteRule(i); sheet.insertRule(text, i); n++;
      }
    }
    return n;
  });
}

// Open a screen at its top and wait until its height stops changing (the views render late).
async function go(page, view, standalone) {
  await page.evaluate((v) => { window.scrollTo(0, 0); window.goTo(v); }, view);
  await page.waitForFunction((v) => { const a = document.querySelector('.view.active'); return !!a && a.id === 'view-' + v; }, view, { timeout: 15000, polling: 100 });
  let last = -1;
  let same = 0;
  for (let i = 0; i < 40 && same < 4; i++) {
    await page.waitForTimeout(150);
    const h = await page.evaluate(() => document.scrollingElement.scrollHeight);
    if (h === last) same++; else { same = 0; last = h; }
  }
  if (standalone) await forceStandalone(page);
  await page.evaluate(() => window.scrollTo(0, 0));
}

// Wait until the open screen's height stops changing (it renders late), as go() does.
async function settle(page) {
  let last = -1;
  let same = 0;
  for (let i = 0; i < 40 && same < 4; i++) {
    await page.waitForTimeout(150);
    const h = await page.evaluate(() => document.scrollingElement.scrollHeight);
    if (h === last) same++; else { same = 0; last = h; }
  }
}

const activeView = (page) => page.evaluate(() => (document.querySelector('.view.active') || {}).id || '');
const scrollY = (page) => page.evaluate(() => Math.round(window.scrollY));

async function scrollTo(page, y) {
  await page.evaluate((yy) => new Promise((done) => { window.scrollTo(0, yy); requestAnimationFrame(() => requestAnimationFrame(done)); }), y);
  await page.waitForTimeout(120);
  return page.evaluate(() => Math.round(window.scrollY));
}

// How many different colours are painted in the top INSET_TOP px of the screen, and which.
async function topZone(s) {
  const png = await s.page.screenshot({ clip: { x: 0, y: 0, width: W, height: INSET_TOP } });
  return s.tool.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const seen = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = d[i] + ',' + d[i + 1] + ',' + d[i + 2]; seen.set(k, (seen.get(k) || 0) + 1); }
    const list = Array.from(seen.entries()).sort((a, b) => b[1] - a[1]);
    return { colours: list.length, main: list[0][0], sample: list.slice(0, 3).map((x) => x[0] + ' x' + x[1]).join(' | ') };
  }, png.toString('base64'));
}

// What the page says about the zone: the inset the browser reports, the top bar, the strip, the scroll padding.
const facts = (page) => page.evaluate(() => {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;top:0;left:0;width:1px;visibility:hidden;height:env(safe-area-inset-top, 0px)';
  document.body.appendChild(p);
  const inset = p.getBoundingClientRect().height;
  p.remove();
  const strip = getComputedStyle(document.documentElement, '::after');
  return {
    inset,
    headerPadTop: parseFloat(getComputedStyle(document.querySelector('header')).paddingTop),
    // Height of whatever the root paints over the page (0 when there is no such layer).
    stripHeight: strip.content === 'none' ? 0 : (parseFloat(strip.height) || 0),
    canScroll: document.scrollingElement.scrollHeight - window.innerHeight
  };
});

// Scroll a section of the open screen to the top with scrollIntoView and say where it landed.
const landing = (page) => page.evaluate(() => {
  const max = document.scrollingElement.scrollHeight - window.innerHeight;
  const pick = Array.from(document.querySelectorAll('.view.active *')).find((el) => {
    if (!el.getClientRects().length || getComputedStyle(el).scrollMarginTop !== '0px') return false;
    const r = el.getBoundingClientRect();
    const docTop = r.top + window.scrollY;
    return r.height >= 24 && r.width >= 200 && docTop >= 500 && docTop <= max - 200;
  });
  if (!pick) return { found: false, max };
  window.scrollTo(0, 0);
  pick.scrollIntoView({ block: 'start', behavior: 'instant' });
  return { found: true, top: pick.getBoundingClientRect().top, scrollY: Math.round(window.scrollY), what: pick.tagName.toLowerCase() + (pick.id ? '#' + pick.id : '') + (typeof pick.className === 'string' && pick.className ? '.' + pick.className.trim().split(/\s+/)[0] : '') };
});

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
    // ── 1. the installed iPhone app ────────────────────────────────────────
    console.log('1. phone (' + W + 'x' + H + ') with a ' + INSET_TOP + 'px top inset: the zone under the clock stays clear');
    {
      const s = await openSample(browser, ORIGIN, true);
      const { page } = s;
      const rewrote = await forceStandalone(page);
      await go(page, 'home', true);
      const f = await facts(page);
      ok('positive control: the browser reports the ' + INSET_TOP + 'px inset and the top bar pads for it', f.inset === INSET_TOP && f.headerPadTop === INSET_TOP, JSON.stringify(f));
      ok('positive control: the installed-app rules were found and applied', rewrote > 0, 'rewrote ' + rewrote);
      const atTop = await topZone(s);
      ok('Home at the top of the page: the zone is one solid colour', atTop.colours === 1, atTop.sample);
      const hit = await page.evaluate((y) => { const el = document.elementFromPoint(window.innerWidth / 2, y); return !!el && !!el.closest('header'); }, Math.round(INSET_TOP / 2));
      ok('a tap in the zone still reaches the top bar under it (nothing in the zone takes taps)', hit);

      for (const [view, label] of VIEWS) {
        await go(page, view, true);
        const max = (await facts(page)).canScroll;
        ok(label + ' is long enough to scroll on a phone', max >= 150, 'scroll range ' + max);
        for (const want of [150, Math.min(700, max)]) {
          const y = await scrollTo(page, want);
          const z = await topZone(s);
          ok(label + ' scrolled ' + y + 'px: the ' + INSET_TOP + 'px under the clock is one solid colour, the top bar\'s own', y > 0 && z.colours === 1 && z.main === BAR_COLOUR, z.colours + ' colours: ' + z.sample);
        }
      }

      await go(page, 'board', true);
      const land = await landing(page);
      ok('Analytics: scrollIntoView({block:"start"}) lands just below the zone, not behind it', land.found && land.scrollY > 0 && Math.abs(land.top - INSET_TOP) <= 1, JSON.stringify(land));

      await go(page, 'crm', true);
      await page.evaluate(() => { document.querySelector('[data-fn="openDeletedDrawer"]').click(); });
      await page.waitForFunction(() => { const d = document.getElementById('deletedDrawer'); return !!d && d.classList.contains('open') && d.getBoundingClientRect().left <= 0.5; }, null, { timeout: 8000, polling: 100 });
      const drawer = await page.evaluate(() => {
        const d = document.getElementById('deletedDrawer');
        const x = d.querySelector('.deleted-drawer-close').getBoundingClientRect();
        return { top: Math.round(d.getBoundingClientRect().top), titleTop: d.querySelector('.deleted-drawer-title').getBoundingClientRect().top, closeTop: x.top, closeBottom: x.bottom };
      });
      ok('the Deleted leads drawer covers the screen from the top, and its title and close button start below the zone', drawer.top === 0 && drawer.titleTop >= INSET_TOP && drawer.closeTop >= INSET_TOP, JSON.stringify(drawer));
      await page.locator('#deletedDrawer .deleted-drawer-close').tap();
      const shut = await page.waitForFunction(() => !document.getElementById('deletedDrawer').classList.contains('open'), null, { timeout: 5000, polling: 100 }).then(() => true, () => false);
      ok('its close button closes it', shut);

      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    }

    // ── 2. no inset ────────────────────────────────────────────────────────
    console.log('2. the same phone with no inset (a browser tab, Android): nothing changes');
    {
      const s = await openSample(browser, ORIGIN, false);
      const { page } = s;
      await go(page, 'home', false);
      const f = await facts(page);
      ok('control: the browser reports no inset', f.inset === 0 && f.headerPadTop === 0, JSON.stringify(f));
      ok('with no inset the strip is 0px tall', f.stripHeight === 0, JSON.stringify(f));
      const y = await scrollTo(page, 150);
      const z = await topZone(s);
      ok('Home scrolled ' + y + 'px: the page shows right up to the top edge, nothing is painted over it', y > 0 && z.colours > 1, z.colours + ' colours: ' + z.sample);
      await go(page, 'board', false);
      const land = await landing(page);
      ok('Analytics: scrollIntoView({block:"start"}) still lands at the very top', land.found && land.scrollY > 0 && Math.abs(land.top) <= 1, JSON.stringify(land));

      // The Deleted leads drawer pads for the inset; with none it pads for nothing.
      await go(page, 'crm', false);
      await page.evaluate(() => { document.querySelector('[data-fn="openDeletedDrawer"]').click(); });
      await page.waitForFunction(() => { const d = document.getElementById('deletedDrawer'); return !!d && d.classList.contains('open') && d.getBoundingClientRect().left <= 0.5; }, null, { timeout: 8000, polling: 100 });
      const drawerPad = await page.evaluate(() => getComputedStyle(document.getElementById('deletedDrawer')).paddingTop);
      ok('the Deleted leads drawer has no padding at the top when there is no inset', drawerPad === '0px', 'padding-top ' + drawerPad);
      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    }

    // ── 3. opening a screen: at the top (Jo, 2026-12-10, "open at the top") ──
    console.log('3. phone: another screen opens at the top; the same screen and Back leave the page where it is');
    {
      const s = await openSample(browser, ORIGIN, false);
      const { page } = s;
      const SCROLLED = 400;
      // Tap a tab or menu entry and wait until its screen is open and has stopped changing height.
      const tapTo = async (selector, view) => {
        await page.locator(selector).tap();
        await page.waitForFunction((v) => { const a = document.querySelector('.view.active'); return !!a && a.id === 'view-' + v; }, view, { timeout: 15000, polling: 100 });
        await settle(page);
      };
      await settle(page);

      let y = await scrollTo(page, SCROLLED);
      ok('control: Home is scrolled ' + SCROLLED + 'px before the switch', y === SCROLLED, 'scrollY ' + y);
      await tapTo('#mni-crm', 'crm');
      y = await scrollY(page);
      ok('bottom bar, Home to Pipeline: Pipeline opens at the top', y === 0, 'scrollY ' + y);
      // The browser's own scroll restoration is switched off on this history entry (it is a per-entry setting),
      // so a Back to Pipeline further down moves the page only if the app does.
      await page.evaluate(() => { history.scrollRestoration = 'manual'; });

      y = await scrollTo(page, 300);
      ok('control: Pipeline is scrolled 300px before the switch', y === 300, 'scrollY ' + y);
      await tapTo('#mni-dash', 'home');
      y = await scrollY(page);
      ok('bottom bar, Pipeline to Home: Home opens at the top', y === 0, 'scrollY ' + y);
      // New entries start with the previous one's setting, so this one goes back to the browser's default.
      await page.evaluate(() => { history.scrollRestoration = 'auto'; });

      await scrollTo(page, SCROLLED);
      await page.locator('#mni-dash').tap();
      await page.waitForTimeout(500);
      await settle(page);
      y = await scrollY(page);
      ok('tapping the screen you are already on does not move the page', (await activeView(page)) === 'view-home' && y === SCROLLED, 'scrollY ' + y);

      await page.locator('#mni-more').tap();
      await page.waitForFunction(() => document.getElementById('mobile-more-menu').classList.contains('open'), null, { timeout: 5000, polling: 100 });
      await tapTo('#mobile-more-menu .mm-item[data-target="schedule"]', 'schedule');
      y = await scrollY(page);
      ok('More menu, Home to Schedule: Schedule opens at the top', y === 0, 'scrollY ' + y);

      // Back, as a user gets it: the browser puts Home back where it was left (the 400px it had when Schedule
      // was opened). That is only so because the scroll to the top comes after the new hash is written.
      const back = async (view) => {
        await page.evaluate(() => history.back());
        await page.waitForFunction((v) => { const a = document.querySelector('.view.active'); return !!a && a.id === 'view-' + v; }, view, { timeout: 15000, polling: 100 });
        await settle(page);
        return scrollY(page);
      };
      y = await scrollTo(page, 300);
      ok('control: Schedule is scrolled 300px before Back', y === 300, 'scrollY ' + y);
      y = await back('home');
      ok('the browser Back brings Home back where it was left, not at the top', y === SCROLLED, 'scrollY ' + y);

      // Back to the Pipeline entry, where the browser restores nothing: only the app could move the page, and
      // it must leave it where it is (200px: not the 300 Pipeline had when it was left, not the top).
      y = await scrollTo(page, 200);
      ok('control: Home is scrolled 200px before Back', y === 200, 'scrollY ' + y);
      y = await back('crm');
      ok('Back (Home to Pipeline) does not scroll the page to the top', y === 200, 'scrollY ' + y);

      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    }

    // ── 4. an in-page link to another screen ───────────────────────────────
    console.log('4. phone: an in-page link opens another screen at the top; Back and Forward after it leave the page alone');
    {
      const s = await openSample(browser, ORIGIN, false);
      const { page } = s;
      await settle(page);
      // The real link on Home, "N signed jobs need a week ... Plan Jobs": an <a href="#/schedule">, not a button.
      const link = page.locator('a.pr-needs-link');
      // Home draws that link again when its data arrives; wait until the same element has stood for a second.
      await page.waitForFunction(() => {
        const el = document.querySelector('a.pr-needs-link');
        const seen = window.__linkSeen;
        if (!el) return false;
        if (!seen || seen.el !== el) { window.__linkSeen = { el, at: performance.now() }; return false; }
        return performance.now() - seen.at > 1000;
      }, null, { timeout: 30000, polling: 100 });
      ok('control: Home shows the "Plan Jobs" link, a plain <a href="#/schedule">', (await link.count()) === 1 && (await link.getAttribute('href')) === '#/schedule');
      await link.scrollIntoViewIfNeeded();
      const homeY = await scrollY(page);
      ok('control: Home is scrolled down to the link before the tap', homeY > 0, 'scrollY ' + homeY);

      await link.tap();
      await page.waitForFunction(() => { const a = document.querySelector('.view.active'); return !!a && a.id === 'view-schedule'; }, null, { timeout: 15000, polling: 100 });
      await settle(page);
      let y = await scrollY(page);
      const range = await page.evaluate(() => document.scrollingElement.scrollHeight - window.innerHeight);
      ok('control: Schedule is long enough that "not at the top" would show', range >= 150, 'scroll range ' + range);
      ok('the link, Home to Schedule: Schedule opens at the top', y === 0, 'scrollY ' + y);

      const step = async (dir, view) => {
        await page.evaluate((d) => history[d](), dir);
        await page.waitForFunction((v) => { const a = document.querySelector('.view.active'); return !!a && a.id === 'view-' + v; }, view, { timeout: 15000, polling: 100 });
        await settle(page);
        return scrollY(page);
      };
      // History, as a user gets it: Chrome puts each page back where it was left, and the app must not undo that.
      y = await scrollTo(page, 300);
      ok('control: Schedule is scrolled 300px before Back', y === 300, 'scrollY ' + y);
      y = await step('back', 'home');
      ok('Back after the link brings Home back where it was left (the first entry, no hash)', y === homeY, 'scrollY ' + y + ', left at ' + homeY);
      y = await step('forward', 'schedule');
      ok('Forward to Schedule brings it back where it was left, not at the top', y === 300, 'scrollY ' + y);

      // Chrome applies its own restoration after the app's listener has run, so the checks above cannot see the app
      // move the page. With restoration off on both entries only the app could: Back and Forward must leave the page
      // exactly where it is (150px on both screens), and so must a link to the screen you are already on.
      await page.evaluate(() => { history.scrollRestoration = 'manual'; });
      await step('back', 'home');
      await page.evaluate(() => { history.scrollRestoration = 'manual'; });
      y = await scrollTo(page, 150);
      ok('control: Home is scrolled 150px, with the browser\'s restoration off on both entries', y === 150 && (await page.evaluate(() => history.scrollRestoration)) === 'manual', 'scrollY ' + y);
      y = await step('forward', 'schedule');
      ok('Forward leaves the page where it is: no scroll to the top', y === 150, 'scrollY ' + y);
      y = await step('back', 'home');
      ok('Back to the first entry (no hash) leaves the page where it is', y === 150, 'scrollY ' + y);
      await step('forward', 'schedule');
      // A link to the screen you are already on changes nothing, and must leave nothing behind for the Back after it.
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.id = 'sameScreenLink'; a.href = '#/schedule'; a.textContent = 'Schedule';
        a.style.cssText = 'position:fixed;top:80px;left:20px;z-index:99999;padding:14px;background:#fff;color:#000';
        document.body.appendChild(a);
      });
      await page.locator('#sameScreenLink').tap();
      await page.waitForTimeout(300);
      y = await scrollY(page);
      ok('a link to the screen you are already on does not move the page', (await activeView(page)) === 'view-schedule' && y === 150, 'scrollY ' + y);
      await page.evaluate(() => document.getElementById('sameScreenLink').remove());
      y = await step('back', 'home');
      ok('Back after a link to the screen you were already on leaves the page where it is', y === 150, 'scrollY ' + y);

      ok('no page error', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    }
  } finally {
    await browser.close();
    await srv.close();
  }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

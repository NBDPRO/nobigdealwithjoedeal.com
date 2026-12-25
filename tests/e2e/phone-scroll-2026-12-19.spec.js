// tests/e2e/phone-scroll-2026-12-19.spec.js — a finger swipe must scroll the
// dashboard on a phone, in a browser tab AND in the installed app.
//
// Joe, 2026-12-19 (OnePlus 9, the installed NBD Pro app): Job Templates and
// "lots of pages" stopped scrolling; taps on the header, the bottom nav and
// some buttons still worked. A fresh launch did not help.
//
// Cause: dashboard-app.css's @media (display-mode: standalone) block had
// `html, body { overscroll-behavior: none }`. On a phone (<=768px) the page
// scrolls on <html>, and <body> is an overflow-y:auto box with nothing of its
// own to scroll. Newer Chrome honours overscroll-behavior on such a box, so a
// swipe that started anywhere in the page stopped at <body> and never reached
// <html>. Reproduced with Chrome for Testing 159 (the build @playwright/test
// 1.65 drives): Job Templates, Home and D2D did not move in app mode and
// scrolled normally in a tab. Chrome 141 still scrolled, which is why nothing
// caught it until the phone's Chrome updated. The fix keeps the rule on the
// root only.
//
// Headless Chromium has no display-mode emulation, so "installed app" here
// switches every (display-mode: standalone) media rule on in place (the rule
// keeps its spot in the cascade); the swipe is a real touch sequence through
// CDP Input.dispatchTouchEvent (synthesizeScrollGesture does not drive touch
// in the headless shell).
//
// Tagged @shard1 (a required leg: this one guards every phone page).
// Run locally:
//   cd tests && npm run test:e2e:authed:emu   (PLAYWRIGHT_GREP=@phonescroll)
const { test, expect } = require('@playwright/test');
const { requireTestUser, loginAs } = require('./fixtures/auth');

const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; LE2115) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0 Mobile Safari/537.36';
// Joe's OnePlus at its two display sizes (412 default, 360 with "Display size" up).
const SIZES = [{ width: 412, height: 915 }, { width: 360, height: 800 }];
// Pages taller than the screen on a fresh account. CRM's list is empty there.
const VIEWS = ['job-templates', 'dash', 'd2d'];

test.use({ isMobile: true, hasTouch: true, serviceWorkers: 'block', userAgent: ANDROID_UA, actionTimeout: 15_000 });

/** Turn every (display-mode: standalone) media rule on, where it stands. Returns how many. */
async function actAsInstalledApp(page) {
  return page.evaluate(() => {
    let n = 0;
    const walk = (rules) => {
      for (const r of rules) {
        if (r.media && /\(\s*display-mode\s*:\s*standalone\s*\)/.test(r.media.mediaText)) {
          r.media.mediaText = r.media.mediaText.replace(/\(\s*display-mode\s*:\s*standalone\s*\)/g, '(min-width: 0px)');
          n++;
        }
        if (r.cssRules) walk(r.cssRules);
      }
    };
    for (const ss of document.styleSheets) { try { walk(ss.cssRules); } catch (_) { /* cross-origin sheet */ } }
    return n;
  });
}

/** One upward finger swipe in the middle of the screen; returns window.scrollY after it. */
async function swipeUp(page, cdp, width, height) {
  const x = Math.round(width / 2), y0 = Math.round(height * 0.7);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 - i * 35 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(600);
  return page.evaluate(() => window.scrollY);
}

test.describe.serial('phone pages scroll under a finger @shard1 @phonescroll', () => {
  for (const size of SIZES) {
    test(`Job Templates, Home and D2D scroll at ${size.width}px, tab and installed app`, async ({ page }, testInfo) => {
      test.setTimeout(240000);
      await page.setViewportSize(size);
      await page.addInitScript(() => { try { localStorage.setItem('nbd-onboarding-complete', '1'); } catch (_) { /* private mode */ } });
      await loginAs(page, requireTestUser());
      const cdp = await page.context().newCDPSession(page);

      const problems = [];
      for (const mode of ['tab', 'installed app']) {
        if (mode === 'installed app') {
          const n = await actAsInstalledApp(page);
          expect(n, 'display-mode:standalone rules found to switch on').toBeGreaterThan(0);
        }
        for (const view of VIEWS) {
          await page.evaluate((v) => window.goTo(v), view);
          // The page must be taller than the screen, or "it didn't move" proves nothing.
          await page.waitForFunction(() => document.documentElement.scrollHeight > window.innerHeight + 300, null, { timeout: 20000 })
            .catch(() => {});
          const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
          if (room < 300) { problems.push(`${mode} ${view}: page not taller than the screen (${room}px), cannot test`); continue; }
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(200);
          const y = await swipeUp(page, cdp, size.width, size.height);
          if (y < 100) {
            problems.push(`${mode} ${view}: a swipe moved the page ${y}px`);
            await testInfo.attach(`${mode}-${view}-${size.width}px`, { body: await page.screenshot(), contentType: 'image/png' });
          }
        }
      }
      expect(problems, `pages a finger could not scroll at ${size.width}px`).toEqual([]);
    });
  }
});

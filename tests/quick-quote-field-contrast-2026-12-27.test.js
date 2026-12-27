/* tests/quick-quote-field-contrast-2026-12-27.test.js
 *
 * What a rep typed in Quick Quote was black on dark navy (J-077, seen live 2026-12-26): .ui-input painted its own
 * background and left the text at the browser's black. Every other .ui-input on the dashboard sets a text colour of its
 * own; Quick Quote's boxes and Log Estimate's lines on the customer page did not.
 *
 * Real Chromium on the sample customer page (/pro/explore/customer). It types into the two sheets and measures the text
 * against the box it sits on, in the default theme and in three others, light ones included. WCAG AA is 4.5:1.
 *
 * Locally it SKIPS when playwright is not resolvable; under CI=true that is a failure.
 * Run: cd tests && node quick-quote-field-contrast-2026-12-27.test.js
 */
'use strict';
const { start } = require('./lib/demo-hosting-server');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 900) : '')); }
}
function report() { console.log('\n' + passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0); }

const THEMES = ['', 'daylight', 'jobsite', 'liveops'];   // '' = the page as it opens

// Contrast of every visible field in `scope`: the text colour over the first solid background behind it.
function measure(scope) {
  const rgba = (s) => { const m = (s.match(/[\d.]+/g) || []).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const lum = (c) => [c.r, c.g, c.b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c.a > 0.95) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  return [...document.querySelectorAll(scope + ' .ui-input')].filter((e) => e.getClientRects().length).map((e) => {
    const a = lum(rgba(getComputedStyle(e).color)), b = lum(behind(e));
    return { what: e.getAttribute('aria-label') || e.className, ratio: Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 10) / 10 };
  });
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable: SKIPPED'); return report();
  }
  const srv = await start();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
    await ctx.route('**/*', (r) => (r.request().url().startsWith(srv.origin + '/') ? r.continue() : r.abort('blockedbyclient')));
    const page = await ctx.newPage();
    await page.goto(srv.origin + '/pro/explore');
    await page.waitForURL(srv.origin + '/pro/explore/dashboard', { timeout: 40000 });
    await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length > 0, null, { timeout: 40000, polling: 200 });
    const id = await page.evaluate(() => window._leads[0].id);
    await page.goto(srv.origin + '/pro/explore/customer?id=' + encodeURIComponent(id));
    await page.waitForFunction((want) => window._customerId === want && typeof window.openQuickQuote === 'function', id, { timeout: 40000, polling: 200 });

    await page.evaluate(() => window.openQuickQuote());
    await page.waitForSelector('.qq-modal .qq-desc', { timeout: 20000 });
    await page.locator('.qq-modal .qq-desc').first().fill('New pipe boot');
    for (const theme of THEMES) {
      if (theme) await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      const got = await page.evaluate(measure, '.qq-modal');
      const low = got.filter((g) => !(g.ratio >= 4.5));
      ok('Quick Quote, ' + (theme || 'the default theme') + ': typed text reads on every box (' + got.length + ')', got.length >= 8 && !low.length, JSON.stringify(low));
    }

    // Log Estimate's line rows use the same boxes.
    await page.goto(srv.origin + '/pro/explore/customer?id=' + encodeURIComponent(id));
    await page.waitForFunction((want) => window._customerId === want && typeof window.openEstimateModal === 'function', id, { timeout: 40000, polling: 200 });
    await page.evaluate(() => window.openEstimateModal());
    await page.click('#estimateModal [data-log-est-add]');
    const rows = await page.evaluate(measure, '#estimateLinesWrap');
    const low = rows.filter((g) => !(g.ratio >= 4.5));
    ok('Log Estimate: typed text reads on every line box (' + rows.length + ')', rows.length >= 2 && !low.length, JSON.stringify(low));
  } finally { await browser.close(); if (srv.close) srv.close(); }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

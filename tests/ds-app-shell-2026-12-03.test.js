/**
 * tests/ds-app-shell-2026-12-03.test.js
 *
 * The Daily Success app shell (Joe, 2026-12-03: "make sure daily success itself has its own fully web app capable and comfortable
 * layout feel and design"; he chose a mix of a bottom tab bar, polish, and a wide desktop layout). js/app-shell-ui.js +
 * css/app-shell.css + the #dsNav markup in index.html.
 *   1. the markup: five places, each a real <button> with a label, the script external and deferred, the stylesheet linked
 *   2. a phone (390 px): the bar is at the bottom, full width, 44 px+ targets, above the home indicator; the old tab row and the
 *      floating Go button are gone; the content ends above the bar; no sideways scroll
 *   3. where you are: Dash / Today / Notebook (any other day) carry aria-current, and only one does; body.ds-on-dash follows
 *   4. every button does its job: Dash, Today, Workout (the coach opens), Notebook (the sheet opens), Jump (the sheet opens)
 *   5. an open coach hides the bar (it must not peek over the logger)
 *   6. a desktop (1440 px): the bar is a sidebar on the left, the content sits beside it, the Dashboard is two columns
 *
 * Run: cd tests && node ds-app-shell-2026-12-03.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { start } = require('./lib/demo-hosting-server.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const NAVS = ['dash', 'today', 'workout', 'notebook', 'jump'];

async function openPage(browser, srv, ctxOpts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 760 } }, ctxOpts || {}));
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.addInitScript(() => { localStorage.setItem('nbd-welcome-seen', '1'); localStorage.setItem('welcomeModal', 'none'); localStorage.setItem('nbd_ds_layout', 'classic'); });
  await page.goto(srv.origin + '/pro/daily-success/', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof switchTo === 'function' && window.NBDAppShell && window.NBDCoachUI && pages.length > 0);
  return { ctx, page, errs };
}
const current = (page) => page.evaluate(() => [...document.querySelectorAll('#dsNav [aria-current]')].map((b) => b.dataset.nav));
const rect = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; }, sel);
const shown = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; }, sel);

(async () => {
  console.log('\n1. the markup');
  const html = fs.readFileSync(path.join(DS, 'index.html'), 'utf8');
  const nav = (html.match(/<nav class="ds-nav" id="dsNav"[\s\S]*?<\/nav>/) || [''])[0];
  ok('#dsNav is a labelled <nav>', /aria-label="Daily Success"/.test(nav));
  ok('it holds the five places in order', JSON.stringify([...nav.matchAll(/data-nav="(\w+)"/g)].map((m) => m[1])) === JSON.stringify(NAVS));
  ok('each is a <button type="button">', (nav.match(/<button type="button"/g) || []).length === 5);
  ok('no inline handlers or styles in it', !/\son\w+=|\sstyle=/.test(nav));
  ok('app-shell-ui.js loads external and deferred', /<script src="\/pro\/daily-success\/js\/app-shell-ui\.js\?v=\d+" defer><\/script>/.test(html));
  ok('app-shell.css is linked after the last inline <style>', html.indexOf('app-shell.css') > html.lastIndexOf('</style>'));

  const srv = await start({ root: path.join(__dirname, '..', 'docs') });
  const browser = await chromium.launch();
  try {
    const { ctx, page, errs } = await openPage(browser, srv, { isMobile: true, hasTouch: true });
    await page.evaluate(() => { document.documentElement.style.setProperty('--sab', '34px'); });
    await page.evaluate(() => switchTo(-1));
    await page.waitForTimeout(300);

    console.log('\n2. a phone: the bottom tab bar');
    const bar = await rect(page, '#dsNav');
    ok('the bar is full width at the bottom', bar && bar.left === 0 && Math.round(bar.right) === 390 && Math.round(bar.bottom) === 760, JSON.stringify(bar));
    const btns = await page.evaluate(() => [...document.querySelectorAll('#dsNav .ds-nav-b')].map((b) => { const r = b.getBoundingClientRect(); return [b.dataset.nav, Math.round(r.width), Math.round(r.height), Math.round(r.bottom)]; }));
    ok('every button is at least 44 px each way', btns.length === 5 && btns.every(([, w, h]) => w >= 44 && h >= 44), JSON.stringify(btns));
    ok('the buttons end above a 34 px home indicator', btns.every(([, , , b]) => b <= 760 - 34 + 0.5), JSON.stringify(btns));
    ok('the old tab row is hidden', !(await shown(page, '#tabrow')));
    ok('the floating Go button is hidden', !(await shown(page, '.qj-go')));
    const pad = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.main')).paddingBottom));
    ok('the content scrolls clear of the bar (bottom padding covers it)', pad >= bar.height, pad + ' vs ' + bar.height);
    ok('no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

    console.log('\n3. where you are');
    ok('the Dashboard marks Dash', JSON.stringify(await current(page)) === '["dash"]', JSON.stringify(await current(page)));
    ok('body.ds-on-dash is on', await page.evaluate(() => document.body.classList.contains('ds-on-dash')));
    await page.click('#dsNav [data-nav="today"]');
    await page.waitForTimeout(400);
    ok('Today opens today\'s page and marks Today', JSON.stringify(await current(page)) === '["today"]' && await page.evaluate(() => cur >= 0 && pages[cur].dk === todayKey()), JSON.stringify(await current(page)));
    ok('body.ds-on-dash is off', !(await page.evaluate(() => document.body.classList.contains('ds-on-dash'))));
    const other = await page.evaluate(() => { const p = { id: 9.5, dk: '2025-01-06', suf: 1, name: '', data: {}, kpi: {}, exercises: [], objections: [], commissions: [] }; pages.push(p); switchTo(pages.length - 1); return pages[cur].dk; });
    await page.waitForTimeout(300);
    ok('an older day marks Notebook (it is filed there)', other === '2025-01-06' && JSON.stringify(await current(page)) === '["notebook"]', JSON.stringify(await current(page)));
    await page.click('#dsNav [data-nav="dash"]');
    await page.waitForTimeout(300);
    ok('Dash goes back to the Dashboard', await page.evaluate(() => cur === -1) && JSON.stringify(await current(page)) === '["dash"]');

    console.log('\n4. the sheets');
    await page.click('#dsNav [data-nav="notebook"]');
    await page.waitForTimeout(400);
    ok('Notebook opens the notebook sheet', await page.evaluate(() => document.body.classList.contains('nbk-open')));
    ok('...and the bar hides under it', !(await shown(page, '#dsNav')));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    ok('closing it brings the bar back', await shown(page, '#dsNav'));
    await page.click('#dsNav [data-nav="jump"]');
    await page.waitForTimeout(400);
    ok('Jump opens the jump sheet', await page.evaluate(() => { const s = document.querySelector('.qj-sheet, #qjSheet, [data-qj-sheet]'); return !!s && getComputedStyle(s).display !== 'none' && !s.hidden; }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    console.log('\n5. Workout');
    await page.click('#dsNav [data-nav="workout"]');
    await page.waitForTimeout(600);
    ok('Workout opens the coach', await page.evaluate(() => { const o = document.getElementById('wcOverlay'); return !!o && !o.hidden && getComputedStyle(o).display !== 'none'; }));
    ok('...on today\'s page', await page.evaluate(() => cur >= 0 && pages[cur].dk === todayKey()));
    ok('the bar is hidden under the open coach', !(await shown(page, '#dsNav')));
    await page.evaluate(() => window.NBDCoachUI.close());
    await page.waitForTimeout(300);
    ok('no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();

    console.log('\n6. a desktop: the sidebar');
    const wide = await openPage(browser, srv, { viewport: { width: 1440, height: 900 } });
    await wide.page.evaluate(() => switchTo(-1));
    await wide.page.waitForTimeout(300);
    const side = await rect(wide.page, '#dsNav');
    ok('the nav is a sidebar on the left under the header', side && side.left === 0 && side.width >= 180 && side.width <= 240 && side.top >= 40 && Math.round(side.bottom) === 900, JSON.stringify(side));
    const main = await rect(wide.page, '.main');
    ok('the content sits beside it, not under it', main && main.left >= side.right - 0.5, JSON.stringify(main));
    const cols = await wide.page.evaluate(() => getComputedStyle(document.querySelector('.main')).gridTemplateColumns.split(' ').length);
    ok('the Dashboard is two columns', cols === 2, String(cols));
    await wide.page.click('#dsNav [data-nav="today"]');
    await wide.page.waitForTimeout(400);
    ok('a day page is one column', await wide.page.evaluate(() => getComputedStyle(document.querySelector('.main')).display !== 'grid'));
    ok('no sideways scroll', await wide.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    ok('no page errors', wide.errs.length === 0, wide.errs.join(' | '));
    await wide.ctx.close();
  } finally { await browser.close(); if (srv.close) srv.close(); }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

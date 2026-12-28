#!/usr/bin/env node
/*
 * cpa-year-end-package-ui-2026-12-27.test.js: the CPA year-end package on the real Money page (flag
 * cpaYearEndPackage, J-086), on a phone and a desktop, dark and light.
 *
 * Presses the real button, makes the file, reads what is missing and downloads the spreadsheet. The server
 * behind it is functions/year-end-package.js itself on an in-memory Firestore. Every customer, payee and
 * amount is made up (lib/year-end-world.js).
 *
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml (E-sign suites job: it has a browser). The
 * figures have their own suite, cpa-year-end-package-2026-12-27.test.js, which needs none.
 * Run from tests/: node cpa-year-end-package-ui-2026-12-27.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const World = require('./lib/expense-import-world.js'), Y = require('./lib/year-end-world.js');
const { readZip } = require('../functions/zip-lite.js');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('CPA year-end package, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const W = { db: World.fakeDb(), logs: [], flags: { cpaYearEndPackage: true } };
const S = Y.loadServer(W);
Y.seed(W.db);

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'money-dashboard'];
const JS = ['nbd-modal', 'expense-config', 'script-loader', 'money-dashboard'];
const page = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Money</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}
<body><div id="view-money" style="display:block;padding:12px"><div class="view-scroll"></div></div>${JS.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [size, theme, width, height] of [['desktop', 'nbd-original', 1280, 900], ['phone', 'nbd-original', 390, 844], ['desktop-light', 'daylight', 1280, 900], ['phone-light', 'daylight', 390, 844]]) {
    section(size);
    W.flags.cpaYearEndPackage = true;
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'America/New_York', acceptDownloads: true });
    const pg = await ctx.newPage(), errors = [], asked = [];
    await pg.clock.setFixedTime(new Date(Y.NOW));
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') return r.abort();
      asked.push(u.pathname);
      if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: page(theme) });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.exposeFunction('__call', async (data) => {
      try { return { r: await S.yearEndPackage({ auth: { uid: Y.OWNER, token: {} }, data }) }; } catch (e) { return { code: 'functions/' + e.code, message: e.message }; }
    });
    await pg.goto('http://nbd.test/pro/');
    const start = (on, claims) => pg.evaluate(([flagOn, c]) => {
      window._user = { uid: 'owner-1' }; window._userClaims = c; window._leads = [];
      window.NBDFlags = { enabled: (n) => n === 'cpaYearEndPackage' && flagOn };
      window.db = {}; window.collection = (_d, n) => n; window.query = (n) => n; window.where = () => null; window.getDocs = async () => ({ docs: [] });
      window._functions = {}; window._httpsCallable = () => async (d) => { const a = await window.__call(d); if (a.code) throw Object.assign(new Error(a.message), { code: a.code }); return { data: a.r }; };
      return window.MoneyDashboard.refresh();
    }, [on, claims || {}]);
    const card = () => pg.locator('[data-target="MoneyDashboard.openYearEnd"]').count();
    const shot = async (n) => { await pg.waitForTimeout(350); if (OUT) await pg.screenshot({ path: path.join(OUT, size + '-' + n + '.png') }); };
    // Anything past the edge, a control too small to tap, or words too faint to read.
    const fit = async (n, root) => {
      await pg.waitForTimeout(400); // the window grows into place
      const bad = await pg.evaluate((sel) => {
        const out = [], w = document.documentElement.clientWidth, lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const rgb = (s) => { const v = (s.replace(/^color\(srgb/, '').match(/[\d.]+/g) || []).map(Number); return /^color\(srgb/.test(s) ? v.map((x, i) => (i < 3 ? x * 255 : x)) : v; };
        document.querySelectorAll(sel + ' *').forEach((el) => {
          const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
          if (r.right > w + 1 || r.left < -1) out.push('off the edge: ' + el.className);
          if (/^(BUTTON|SELECT)$/.test(el.tagName) && r.height < 43.5) out.push('small: ' + el.textContent.slice(0, 20) + ' ' + r.height);
          const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
          if (!own || el.tagName === 'OPTION' || el.disabled) return;
          let p = el, bg = null; while (p && !bg) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none') return; const c = rgb(s.backgroundColor); if (c.length === 3 || c[3] === 1) bg = c; p = p.parentElement; }
          const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg || [255, 255, 255]), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (k < 4.5) out.push('faint ' + k.toFixed(1) + ': ' + el.textContent.trim().slice(0, 30));
        });
        return out.slice(0, 5);
      }, root);
      ok(n + ': it fits, is easy to tap and easy to read' + (bad.length ? ' ' + JSON.stringify(bad) : ''), !bad.length);
    };

    await start(false);
    ok('switch off: Money has no card and loaded nothing for it', (await card()) === 0 && !asked.some((p) => /year-end-package/.test(p)));
    await start(true, { companyId: 'owner-9', role: 'manager' });
    ok('a manager sees no card', (await card()) === 0);
    await start(true);
    ok('the owner sees the card, and its files are still not loaded', (await card()) === 1 && !asked.some((p) => /year-end-package/.test(p)));
    await pg.locator('[data-target="MoneyDashboard.openYearEnd"]').scrollIntoViewIfNeeded();
    await shot('1-money');
    // The dashboard's own click handler lives in another file; call what the button names.
    await pg.evaluate(() => window.MoneyDashboard.openYearEnd());
    await pg.waitForSelector('#ypYear');
    ok('it starts on the year being closed', (await pg.inputValue('#ypYear')) === '2026');
    await fit('pick a year', '#ypOverlay'); await shot('2-pick');

    W.flags.cpaYearEndPackage = false;
    await pg.click('[data-yp=make]');
    await pg.waitForFunction(() => /not turned on/.test(document.querySelector('.yp-msg').textContent));
    ok('a refusal is shown in plain words and the button comes back', await pg.locator('[data-yp=make]').isEnabled());
    W.flags.cpaYearEndPackage = true;
    await pg.click('[data-yp=make]');
    await pg.waitForSelector('[data-yp=save]');
    const text = await pg.locator('#ypBody').innerText();
    ok('it shows the totals and what is missing before anything is downloaded', /\$47,750\.00/.test(text) && /2 costs with no job/.test(text) && /3 subs with no W-9/.test(text) && /can't see your bank/.test(text));
    await fit('the result', '#ypOverlay'); await shot('3-result');
    await pg.locator('[data-yp=save]').scrollIntoViewIfNeeded(); await shot('4-result-end');
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('[data-yp=save]')]);
    const zip = readZip(fs.readFileSync(await dl.path()));
    ok('Download saves a real spreadsheet, named for the company and the year', /^sample-roofing-co-year-end-2026-made-.*\.xlsx$/.test(dl.suggestedFilename()) && /Start here/.test(String(zip['xl/workbook.xml'])));
    await pg.click('[data-yp=again]');
    ok('another year can be picked', await pg.locator('#ypYear').isVisible());
    await pg.click('[data-yp=close]');
    ok('it closes', (await pg.locator('#ypOverlay').count()) === 0);
    ok('no page errors' + (errors.length ? ' ' + errors.join(' | ') : ''), !errors.length);
    await ctx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

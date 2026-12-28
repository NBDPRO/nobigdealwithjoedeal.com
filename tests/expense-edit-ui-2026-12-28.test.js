#!/usr/bin/env node
/*
 * expense-edit-ui-2026-12-28.test.js (J-094): the real Expenses page and Sunday review, in a browser.
 *
 *   - find a cost far past the newest 60, page the list, press Edit, correct it, read its history
 *   - a cost voided or changed meanwhile is not written over; a teammate's cost has no Edit
 *   - import a lead spend CSV with an amount of 0 and see that month go to $0
 *
 * Phone and desktop, dark and light. Every customer, payee and amount is made up.
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml (E-sign suites job: it has a browser).
 * The rules have their own suite, expense-edit-zero-spend-2026-12-28.test.js.
 * Run from tests/: node expense-edit-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Edit and find an expense, and a $0 spend month, on screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'expenses', 'numbers'].filter((c) => fs.existsSync(path.join(ROOT, 'docs/pro/css', c + '.css')));
const JS = ['nbd-modal', 'standalone-compat', 'expense-config', 'script-loader', 'profit-tracker', 'expenses', 'numbers-logic', 'numbers-data', 'week-review'];
const page = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Expenses</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}
<body><div id="view-expenses" style="display:block;padding:12px"><div class="view-scroll"></div></div>
<div id="view-weekreview" style="display:none;padding:12px"><div class="view-scroll"></div></div>${JS.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [size, theme, width, height] of [['desktop', 'nbd-original', 1280, 900], ['phone', 'nbd-original', 390, 844], ['desktop-light', 'daylight', 1280, 900], ['phone-light', 'daylight', 390, 844]]) {
    section(size);
    const cx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await cx.newPage(), errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') return r.abort();
      if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: page(theme) });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto('http://nbd.test/pro/');
    await pg.evaluate(() => {
      window._user = { uid: 'owner-1', displayName: 'Sample Owner' }; window._userClaims = {};
      window._leads = [['lead-1', 'NBD-0101', 'Pat', 'Example'], ['lead-2', 'NBD-0102', 'Sam', 'Sample'], ['lead-3', 'NBD-0103', 'Robin', 'Placeholder']]
        .map((l) => ({ id: l[0], customerId: l[1], firstName: l[2], lastName: l[3], activeJobId: 'job-' + l[0], companyId: 'owner-1', userId: 'owner-1', source: 'Yelp', createdAt: new Date() }));
      window.NBDFlags = { enabled: (n) => ['costCredits', 'costsPaidFrom'].includes(n) };
      // An in-page stand-in for the database: 200 made-up costs, newest first.
      const store = window.__store = {}, docs = window.__docs = { lead_spend: { months: { '2026-04': { yelp: 12000 }, '2026-05': { yelp: 9950 } } } };
      const who = ['Sample Roofing Supply', 'Sample Hardware', 'Sample Fuel Stop', 'Sample Software Co', 'Sample Dump Site'], cat = [['materials', 'direct'], ['materials', 'direct'], ['vehicle_fuel', 'overhead'], ['software', 'overhead'], ['disposal', 'direct']];
      for (let i = 0; i < 200; i++) {
        const k = i % 5, job = cat[k][1] === 'direct' ? 'lead-' + (1 + (i % 3)) : null;
        store['c' + i] = { userId: 'owner-1', companyId: 'owner-1', supplier: who[k], category: cat[k][0], costType: cat[k][1], amountCents: 2500 + i * 137, taxCents: k === 1 ? 150 : 0, leadId: job, jobId: job && 'job-' + job, paidFrom: 'business_debit_card', note: '', source: 'manual', date: new Date(2026, 11, 28 - i) };
      }
      Object.assign(store.c150, { supplier: 'Example Tool Barn', amountCents: 41000, taxCents: 0, note: 'Coil nailer', receiptStoragePath: 'receipts/owner-1/x', externalRef: 'TEST-150' });
      store.c3.userId = 'someone-else';
      window.db = {}; window.collection = (_d, n) => n; window.query = (n) => n; ['where', 'orderBy', 'limit'].forEach((k) => { window[k] = () => null; });
      const at = (d) => ({ toMillis: () => +d, toDate: () => new Date(+d) }), show = (x) => Object.assign({}, x, { date: at(x.date) });
      window.getDocs = async (n) => ({ docs: n === 'expenses' ? Object.keys(store).map((id) => ({ id, data: () => show(store[id]) })) : [] });
      window.doc = (_d, ...p) => p; window.serverTimestamp = () => new Date();
      window.getDoc = async (p) => { const d = docs[p[p.length - 1]]; return { exists: () => !!d, data: () => d }; };
      window.setDoc = async (p, d) => { const cur = docs[p[p.length - 1]] = docs[p[p.length - 1]] || { months: {} }; Object.keys(d.months || {}).forEach((m) => { cur.months[m] = Object.assign({}, cur.months[m], d.months[m]); }); };
      window.runTransaction = async (_db, fn) => fn({ get: async (p) => ({ exists: () => !!store[p[1]], data: () => show(store[p[1]]) }), update: (p, d) => { store[p[1]] = Object.assign({}, store[p[1]], d); } });
      window.fetch = async () => { throw new Error('offline'); };
      window.__said = []; window.showToast = (m) => window.__said.push(m);
      return window.Expenses.refresh();
    });
    const shot = async (n) => { await pg.waitForTimeout(350); if (OUT) await pg.screenshot({ path: path.join(OUT, size + '-' + n + '.png') }); };
    const body = () => pg.locator('#expListBody').innerText();
    // What a person would trip on: anything past the edge, or on a phone a new control too small to tap.
    const fit = async (n, sel, taps) => {
      const r = await pg.evaluate(([s, t, phone]) => {
        const m = document.querySelector(s), b = m.getBoundingClientRect();
        return { wide: document.documentElement.scrollWidth - innerWidth, past: [...m.querySelectorAll('*')].filter((x) => { const q = x.getBoundingClientRect(); return q.width && (q.right > Math.min(b.right, innerWidth) + 1 || q.left < b.left - 1); }).map((x) => x.outerHTML.slice(0, 80)).slice(0, 4),
          small: phone ? [...m.querySelectorAll(t)].filter((x) => x.offsetHeight && x.offsetHeight < 44).map((x) => x.offsetHeight + ' ' + x.outerHTML.slice(0, 80)).slice(0, 4) : [] };
      }, [sel, taps, width < 500]);
      ok(n + ': nothing past the edge, new controls are a full tap', r.wide <= 0 && !r.past.length && !r.small.length, JSON.stringify(r));
    };

    ok('the list opens on the newest 60 and says there are more', (await pg.locator('.exp-row').count()) === 60 && /60 of 200/.test(await body()));
    await fit('the list', '#expListBody', '.exp-edit');
    await pg.locator('.exp-find').scrollIntoViewIfNeeded(); await shot('1-list');
    await pg.click('[data-exp-action=find-more]');
    ok('Show 60 more', (await pg.locator('.exp-row').count()) === 120);
    await pg.click('[data-exp-action=find-all]');
    ok('Show all', (await pg.locator('.exp-row').count()) === 200 && !(await pg.locator('.exp-more').count()));
    ok('a teammate’s cost has no Edit; mine do', (await pg.locator('.exp-edit').count()) === 199);
    await pg.fill('#expFind', 'zzz');
    ok('no match says so', /Nothing matches/.test(await body()));
    await pg.click('[data-exp-action=find-clear]');
    await pg.selectOption('#expFindWhen', '2026-07');
    ok('one month', (await pg.locator('.exp-row').count()) === 31 && /31 of 200/.test(await body()), (await body()).slice(0, 80));
    await pg.selectOption('#expFindCat', 'materials');
    ok('and one category in it, with its total', /1[23] of 200 expenses, \$/.test(await body()), (await body()).slice(0, 80));
    await pg.click('[data-exp-action=find-clear]');
    ok('Clear empties all three', (await pg.inputValue('#expFind')) + (await pg.inputValue('#expFindWhen')) + (await pg.inputValue('#expFindCat')) === '' && (await pg.locator('.exp-row').count()) === 60);

    await pg.locator('#expFind').pressSequentially('tool barn');
    ok('typing finds the one from July and keeps the cursor in the box', (await pg.locator('.exp-row').count()) === 1 && await pg.evaluate(() => document.activeElement.id === 'expFind'));
    await pg.locator('.exp-find').scrollIntoViewIfNeeded(); await shot('2-found');
    const spend = () => pg.evaluate(() => window.Expenses.aggregate(window.Expenses.list()).totalCents);
    const before = await spend();
    await pg.click('.exp-edit');
    await pg.waitForSelector('#expEditOverlay.open');
    ok('the form opens on the saved values', (await pg.inputValue('#xeAmount')) === '410.00' && (await pg.inputValue('#xeTax')) === '' && (await pg.inputValue('#xeSupplier')) === 'Example Tool Barn' && (await pg.inputValue('#xeNote')) === 'Coil nailer');
    await pg.click('[data-xe=save]');
    ok('saving with nothing changed does nothing', /Nothing has changed/.test(await pg.innerText('#xeErr')));
    await pg.fill('#xeAmount', '402.80'); await pg.fill('#xeTax', '27.19');
    ok('the total to be counted is shown before saving', /\$429\.99 \(was \$410\.00\)/.test(await pg.innerText('#xeTotal')), await pg.innerText('#xeTotal'));
    await pg.selectOption('#xeJob', 'lead-2');
    await pg.fill('#xeWhy', 'Receipt says 429.99');
    await fit('the edit form', '.xe-modal', 'button,select,input'); await shot('3-edit');
    await pg.click('[data-xe=save]');
    await pg.waitForSelector('#expEditOverlay', { state: 'detached' });
    const row = await pg.evaluate(() => window.__store.c150);
    ok('the row is corrected in place: same record, receipt and bank reference kept', row.amountCents === 40280 && row.taxCents === 2719 && row.leadId === 'lead-2' && row.receiptStoragePath === 'receipts/owner-1/x' && row.externalRef === 'TEST-150' && row.firstSaved.amountCents === 41000 && row.editLog.length === 1);
    ok('the totals move by the difference', (await spend()) - before === 1999);
    ok('the search is still there after the save, and the row says edited', (await pg.inputValue('#expFind')) === 'tool barn' && /edited/.test(await body()) && /\$429\.99/.test(await body()), await body());
    await pg.click('.exp-edit'); await pg.waitForSelector('.xe-log');
    await pg.click('.xe-log summary');
    const log = await pg.innerText('.xe-log');
    ok('the history reads in plain words', /by you/.test(log) && /Amount: \$410\.00 to \$402\.80/.test(log) && /Sales tax: \$0\.00 to \$27\.19/.test(log) && /Receipt says 429\.99/.test(log), log);
    await pg.locator('.xe-log').scrollIntoViewIfNeeded(); await shot('4-history');
    // Changed on another device while this form was open, then voided.
    await pg.fill('#xeAmount', '1.00');
    await pg.evaluate(() => { window.__store.c150.amountCents = 50000; });
    await pg.click('[data-xe=save]');
    await pg.waitForFunction(() => /changed somewhere else/.test(document.getElementById('xeErr').textContent));
    ok('a cost changed elsewhere is not written over', (await pg.evaluate(() => window.__store.c150.amountCents)) === 50000);
    await pg.evaluate(() => { Object.assign(window.__store.c150, { amountCents: 40280, deleted: true }); });
    await pg.click('[data-xe=save]');
    await pg.waitForFunction(() => /taken out meanwhile/.test(document.getElementById('xeErr').textContent));
    ok('a voided cost stays voided', await pg.evaluate(() => window.__store.c150.deleted === true && window.__store.c150.amountCents === 40280));
    await pg.click('.xe-modal .modal-close');
    ok('the form closes', !(await pg.locator('#expEditOverlay').count()));

    await pg.evaluate(() => { document.getElementById('view-expenses').style.display = 'none'; document.getElementById('view-weekreview').style.display = 'block'; window.NBDWeekReview.init(); });
    await pg.waitForSelector('#wrCsvFile');
    await pg.selectOption('#wrCsvSource', 'yelp');
    await pg.setInputFiles('#wrCsvFile', { name: 'zero.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Amount\n2026-04-01,0\n2026-05-01,0.00\n') });
    await pg.waitForSelector('.wr-csv-preview');
    const pre = await pg.innerText('.wr-csv-preview');
    ok('a $0 month is accepted, and the preview says what it replaces', /2026-04: \$0\.00 replaces \$120\.00/.test(pre) && /2026-05: \$0\.00 replaces \$99\.50/.test(pre), pre);
    await pg.locator('.wr-csv-preview').scrollIntoViewIfNeeded(); await fit('the spend import', '.wr-csv-preview', '.none'); await shot('5-zero-month');
    ok('nothing is saved by looking', await pg.evaluate(() => window.__docs.lead_spend.months['2026-04'].yelp === 12000));
    await pg.click('[data-wr=csv-save]');
    await pg.waitForFunction(() => window.__docs.lead_spend.months['2026-04'].yelp === 0 && window.__docs.lead_spend.months['2026-05'].yelp === 0);
    ok('both months are $0', true);
    ok('no page errors', !errors.length, errors.join(' | '));
    await cx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/*
 * bulk-expense-import-ui-2026-12-27.test.js: the one-file cost import on the real Expenses page
 * (flag bulkExpenseImport, J-085), on a phone and a desktop, dark and light.
 *
 * Presses the real button, picks a file, answers what is missing, saves, loads the same file again and
 * undoes. The server behind it is functions/expense-import.js itself on an in-memory Firestore
 * (lib/expense-import-world.js). Every customer, payee and amount is made up.
 *
 * NBD_SHOTS=<folder> keeps the pictures, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has a browser). The rules and the server have their own
 * suite, bulk-expense-import-2026-12-27.test.js, which needs neither.
 * Run from tests/: node bulk-expense-import-ui-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const World = require('./lib/expense-import-world.js');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('One-file cost import, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const W = { db: World.fakeDb(), logs: [], flags: { bulkExpenseImport: true, costCredits: true } };
const S = World.loadServer(W);
const noon = (ymd) => new Date(ymd + 'T17:00:00Z');

const LEADS = [
  { id: 'lead-1', customerId: 'NBD-0101', firstName: 'Pat', lastName: 'Example', activeJobId: 'job-1' },
  { id: 'lead-2', customerId: 'NBD-0102', firstName: 'Sam', lastName: 'Sample' },
].map((l) => Object.assign({ companyId: 'owner-1', userId: 'owner-1' }, l));
const ROWS = [
  'job,vendor,date,amount,category,paidFrom,entryType,externalRef,note',
  'General Overhead,Sample Software Co,2026-01-05,49.00,Software & Subscriptions,Business credit card,,TEST-001,',
  ',Sample Phone Co,2026-01-12,85.50,phone_internet,business_debit_card,,TEST-002,',
  ',Sample Insurance Group,2026-02-01,410.00,insurance,check,,TEST-003,',
  'Overhead,Sample Office Store,2026-02-14,63.27,office_supplies,personal_card,,TEST-004,',
  ',Sample Software Co,2026-02-20,-49.00,software,business_credit_card,,TEST-005,Cancelled',
  'NBD-0101,Sample Roofing Supply,2026-03-03,1840.75,materials,business_debit_card,,TEST-006,',
  'Pat Example,Sample Roofing Supply,2026-03-09,112.40,materials,business_debit_card,credit,TEST-007,Two bundles back',
  'Sam Sample,Sample Dump Site,2026-04-02,96.00,disposal,cash,,TEST-008,',
  'Sam Smaple,Sample Roofing Supply,2026-04-03,322.18,materials,business_debit_card,,TEST-009,',
  ',Sample Hardware,2026-04-11,57.91,materials,personal_card,,TEST-010,',
  ',Cash withdrawal (payee unknown),2026-05-02,300.00,,atm,,TEST-011,',
  ...Array.from({ length: 6 }, (_, i) => ',Sample Ads,2026-05-20,3.00,marketing,business_debit_card,,TEST-02' + i + ','),
  'Overhead,Sample Fuel Stop,2026-06-05,48.10,vehicle_fuel,business_debit_card,,TEST-030,',
  ',Sample Internet Co,2026-06-15,70.00,phone_internet,check,,TEST-031,',
  ',Sample Tools,2026-13-40,25.00,tools_small_equipment,cash,,TEST-032,',
];

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'expenses'];
const JS = ['nbd-modal', 'standalone-compat', 'expense-config', 'script-loader', 'expenses'];
const page = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Expenses</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}
<body><div id="view-expenses" style="display:block;padding:12px"><div class="view-scroll"></div></div>${JS.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

async function seed() {
  W.db.store.clear();
  for (const l of LEADS) await W.db.doc('leads/' + l.id).set(l);
  // Typed in by hand earlier: the same bill as TEST-031, and TEST-030 logged with no "paid from".
  await W.db.doc('expenses/hand-1').set({ companyId: 'owner-1', userId: 'owner-1', supplier: 'Sample Internet Co', amountCents: 7000, taxCents: 0, category: 'phone_internet', costType: 'overhead', paidFrom: 'check', date: noon('2026-06-15'), source: 'manual' });
  await W.db.doc('expenses/hand-2').set({ companyId: 'owner-1', userId: 'owner-1', supplier: 'Sample Fuel Stop', amountCents: 4810, taxCents: 0, category: 'vehicle_fuel', costType: 'overhead', date: noon('2026-06-05'), source: 'manual' });
}
const live = async () => (await W.db.collection('expenses').where('companyId', '==', 'owner-1').get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [size, theme, width, height] of [['desktop', 'nbd-original', 1280, 900], ['phone', 'nbd-original', 390, 844], ['desktop-light', 'daylight', 1280, 900], ['phone-light', 'daylight', 390, 844]]) {
    section(size);
    await seed();
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await ctx.newPage(), errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') return r.abort();
      if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: page(theme) });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.exposeFunction('__docs', async (name) => (name === 'expenses' ? await live() : []).map((e) => Object.assign({}, e, { date: e.date.toMillis ? e.date.toMillis() : +e.date, createdAt: null, editLog: null })));
    await pg.exposeFunction('__call', async (data) => {
      try { return { r: await S.expenseImport({ auth: { uid: 'owner-1', token: {} }, data }) }; } catch (e) { return { code: 'functions/' + e.code, message: e.message }; }
    });
    await pg.goto('http://nbd.test/pro/');
    await pg.evaluate((leads) => {
      window._user = { uid: 'owner-1', displayName: 'Sample Owner' }; window._userClaims = {}; window._leads = leads;
      window.NBDFlags = { enabled: (n) => ['bulkExpenseImport', 'costCredits', 'costsPaidFrom'].includes(n) };
      window.db = {}; window.collection = (_d, n) => n; window.query = (n) => n;
      ['where', 'orderBy', 'limit'].forEach((k) => { window[k] = () => null; });
      const at = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
      window.getDocs = async (n) => { const d = await window.__docs(n); return { docs: d.map((x) => ({ id: x.id, data: () => Object.assign({}, x, { date: at(x.date) }) })) }; };
      window._functions = {}; window._httpsCallable = () => async (d) => { const a = await window.__call(d); if (a.code) throw Object.assign(new Error(a.message), { code: a.code }); return { data: a.r }; };
      window.showToast = () => {};
      return window.Expenses.refresh();
    }, LEADS);
    const shot = async (n) => { await pg.waitForTimeout(350); if (OUT) await pg.screenshot({ path: path.join(OUT, size + '-' + n + '.png') }); };
    // innerText reads the button's capitals from the stylesheet, so compare without case.
    const text = () => pg.locator('#xiBody').innerText();
    const tab = (t) => pg.click('[data-xi=tab][data-tab=' + t + ']');
    const pick = async () => {
      await pg.click('[data-exp-action=open-import]');
      await pg.waitForSelector('#xiFile');
      await pg.setInputFiles('#xiFile', { name: 'sample-costs.csv', mimeType: 'text/csv', buffer: Buffer.from(ROWS.join('\n')) });
      await pg.waitForSelector('.xi-stats');
    };
    // What a person would trip on: anything past the edge, or a control too small to tap.
    const fit = async (n) => {
      const r = await pg.evaluate(() => {
        const m = document.querySelector('.xi-modal'), b = m.getBoundingClientRect();
        const past = [...m.querySelectorAll('*')].filter((x) => { const q = x.getBoundingClientRect(); return q.width && (q.right > b.right + 1 || q.left < b.left - 1); }).map((x) => x.outerHTML.slice(0, 70));
        const small = [...m.querySelectorAll('button,select,input:not([type=checkbox]),.xi-keep')].filter((x) => x.offsetHeight && x.offsetHeight < 44).map((x) => x.offsetHeight + ' ' + x.outerHTML.slice(0, 70));
        // Words against what is really behind them, 4.5 to 1 (3 to 1 when large); switched-off controls are exempt.
        const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgba = (c) => { px.clearRect(0, 0, 1, 1); px.fillStyle = c; px.fillRect(0, 0, 1, 1); const d = px.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
        const over = (a, z) => [0, 1, 2].map((i) => a[i] * a[3] + z[i] * (1 - a[3])).concat(1);
        const lum = (c) => { const v = c.slice(0, 3).map((n) => (n / 255 <= 0.03928 ? n / 255 / 12.92 : Math.pow((n / 255 + 0.055) / 1.055, 2.4))); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const behind = (el) => { const up = []; for (let x = el; x; x = x.parentElement) up.push(rgba(getComputedStyle(x).backgroundColor)); return up.reverse().reduce((z, a) => over(a, z), [255, 255, 255, 1]); };
        const faint = [...m.querySelectorAll('*')].filter((x) => x.offsetHeight && !x.closest(':disabled') && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((x) => {
          const cs = getComputedStyle(x), z = behind(x), a = lum(over(rgba(cs.color), z)), b2 = lum(z), size = parseFloat(cs.fontSize);
          return { r: (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05), need: size >= 24 || (size >= 18.6 && +cs.fontWeight >= 700) ? 3 : 4.5, t: x.textContent.trim().slice(0, 30) };
        }).filter((x) => x.r < x.need).map((x) => x.r.toFixed(2) + ' ' + x.t);
        return { faint: [...new Set(faint)], wide: m.scrollWidth - m.clientWidth, off: b.right > innerWidth + 1 || b.left < -1, past, small };
      });
      ok(n + ': nothing past the edge, every control a full tap, every word readable', !r.faint.length && r.wide <= 0 && !r.off && !r.past.length && !r.small.length, JSON.stringify(r));
    };

    await pick();
    let t = await text();
    ok('the first look: 9 ready, and the button says how many and how much', /9 ready to save/.test(t) && /Save 9 costs, \$2,386\.12/i.test(t), t.slice(0, 500));
    ok('nothing is saved by looking', (await live()).length === 2);
    await fit('ready'); await shot('1-ready');

    await tab('review');
    t = await text();
    ok('the misspelled customer, the materials with no job and the cash with no payee wait here', /Sam Smaple/.test(await pg.inputValue('#xi-j-10')) && (await pg.locator('.xi-list > li').count()) === 3, t);
    await fit('needs an answer'); await shot('2-needs-an-answer');
    await pg.fill('#xi-j-10', 'NBD-0102'); await pg.press('#xi-j-10', 'Tab');
    await pg.waitForFunction(() => document.querySelectorAll('.xi-list > li').length === 2);
    await pg.fill('#xi-j-11', 'Overhead'); await pg.press('#xi-j-11', 'Tab');
    await pg.waitForFunction(() => document.querySelectorAll('.xi-list > li').length === 1);
    await pg.fill('#xi-v-12', 'Sample Crew'); await pg.press('#xi-v-12', 'Tab');
    ok('after a Tab the next box is still the one in focus', await pg.waitForFunction(() => document.activeElement && document.activeElement.id === 'xi-c-12', null, { timeout: 3000 }).then(() => true, () => false));

    await tab('check');
    t = await text();
    ok('six identical charges are one question', (await pg.locator('.xi-list > li').count()) === 2 && /6 charges of \$3\.00/.test(t), t);
    await fit('check these'); await shot('3-check-these');
    await pg.click('button:has-text("Yes, separate")');
    await tab('dup');
    ok('the bill typed in by hand is already in', /Sample Internet Co/.test(await text()));
    await tab('bad');
    ok("the impossible date is under can't read", /Sample Tools/.test(await text()));
    await tab('ready');
    t = await text();
    ok('the answers count: 16 ready', /Save 16 costs, \$2,781\.21/i.test(t), t.slice(-300));
    await pg.locator('[data-xi-keep]').first().uncheck();
    ok('a row can be left out', /Save 15 costs, \$2,732\.21/i.test(await text()));
    await pg.locator('[data-xi-keep]').first().check();

    await pg.click('[data-xi=save]');
    await pg.waitForSelector('#nbd-dialog-confirm'); await shot('4-one-yes');
    t = await pg.locator('#nbd-dialog').innerText();
    ok('the question says what will be saved, and both buttons say what they do', /Save 16 costs\?/.test(t) && /\$2,781\.21 in total/.test(t) && /Save them/.test(t) && /Not yet/.test(t) && !/object/i.test(t), t);
    await pg.click('#nbd-dialog-cancel');
    ok('"Not yet" saves nothing', (await live()).length === 2);
    await pg.click('[data-xi=save]');
    await pg.click('#nbd-dialog-confirm');
    await pg.waitForSelector('text=16 costs saved');
    ok('16 costs are in the ledger, and what is left is said', (await live()).length === 18 && /3 rows still need an answer/.test(await text()), await text());
    await fit('saved'); await shot('5-saved');
    await pg.click('[data-xi=close] >> text=Done');

    await pick();
    t = await text();
    ok('the same file again: nothing to save, and the button is off', /0 ready to save/.test(t) && await pg.locator('[data-xi=save]').isDisabled() && (await live()).length === 18, t.slice(0, 300));
    await pg.click('.xi-modal .modal-close');
    await pg.click('[data-exp-action=open-import]');
    await pg.waitForSelector('[data-xi=undo]'); await fit('past imports'); await shot('6-past-imports');
    await pg.click('[data-xi=undo]');
    t = await pg.locator('#nbd-dialog').innerText();
    ok('undo asks in plain words too', /Undo this import\?/.test(t) && /Undo it/.test(t) && /Keep it/.test(t), t);
    await pg.click('#nbd-dialog-confirm');
    await pg.waitForSelector('text=That import is undone');
    ok('undo takes all 16 back out', (await live()).filter((e) => e.deleted !== true).length === 2);
    ok('no page errors', !errors.length, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

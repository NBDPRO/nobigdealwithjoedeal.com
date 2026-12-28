#!/usr/bin/env node
/*
 * bank-feed-ui-2026-12-28.test.js: the bank feed on the real Expenses page (flag bankFeed, J-089), on a phone and a
 * desktop, dark and light.
 *
 * Presses the real buttons: connect with a made-up token, pick one account, review the charges in the cost import's
 * screen, save, call one "not a cost", bring a refund in, disconnect. Behind it are functions/bank-feed.js and
 * functions/expense-import.js themselves, on an in-memory Firestore and a stand-in SimpleFIN (lib/fake-simplefin.js).
 * Every bank, account, payee and amount is made up.
 *
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml, beside the cost import's screen test.
 * Run from tests/: node bank-feed-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { chromium } = require('playwright');
const World = require('./lib/expense-import-world.js');
const Fit = require('./lib/expense-screen-fit.js');
const { fakeSimplefin, token, at, PASS } = require('./lib/fake-simplefin.js');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Bank feed, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS, OWNER = 'owner-1';
const W = { db: World.fakeDb(), logs: [], flags: { bankFeed: true, bulkExpenseImport: true, costCredits: true } };
process.env.NBD_OWNER_UID = OWNER;
process.env.BANK_FEED_KEY = crypto.randomBytes(32).toString('base64');
const B = World.loadServer(W, 'bank-feed.js'), X = World.loadServer(W);

const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const tx = (id, days, amount, description) => ({ id, posted: at(ago(days)), amount, description });
const LINES = [
  tx('t1', 9, '-49.00', 'SAMPLE SOFTWARE CO'), tx('t2', 8, '-1840.75', 'SAMPLE ROOFING SUPPLY 0042 CINCINNATI OH'), tx('t3', 7, '-48.10', 'SAMPLE FUEL STOP 118'),
  tx('t4', 6, '-600.00', 'Zelle payment to Sample Crew JPM99x1y2'), tx('t5', 5, '-1200.00', 'Payment to Sample card ending in 0000'), tx('t6', 4, '-23.40', 'SAMPLE LUNCH PLACE'),
  tx('t7', 3, '-300.00', 'NON-CHASE ATM WITHDRAW'), tx('t8', 3, '4200.00', 'Zelle payment from Pat Example'), tx('t9', 2, '18.25', 'SAMPLE HARDWARE 0077'), tx('t10', 1, '-85.50', 'SAMPLE PHONE CO'),
];
const LEADS = [{ id: 'lead-1', customerId: 'NBD-0101', firstName: 'Pat', lastName: 'Example', activeJobId: 'job-1', companyId: OWNER, userId: OWNER }];
let F;
const money = (id, supplier, amountCents, category, costType, days) => W.db.doc('expenses/' + id).set({ companyId: OWNER, userId: OWNER, supplier, amountCents, taxCents: 0, category, costType, paidFrom: 'business_debit_card', date: new Date(ago(days) + 'T17:00:00Z'), source: 'manual' });
async function seed() {
  W.db.store.clear();
  F = fakeSimplefin({ accounts: [{ id: 'A1', name: 'Business Checking', conn_id: 'c1', transactions: LINES }, { id: 'A2', name: 'Personal Savings', conn_id: 'c1', transactions: [tx('p1', 4, '-77.00', 'PRIVATE THING')] }] });
  global.fetch = F.fetch;
  for (const l of LEADS) await W.db.doc('leads/' + l.id).set(l);
  await money('old-1', 'Sample Software Co', 4900, 'software', 'overhead', 40);
  await money('old-2', 'Sample Fuel Stop', 3911, 'vehicle_fuel', 'overhead', 38);
  // The phone bill, typed in by hand under another name two days before the bank posted it.
  await money('old-3', 'Sample Wireless', 8550, 'phone_internet', 'overhead', 3);
}
const live = async () => (await W.db.collection('expenses').where('companyId', '==', OWNER).get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'expenses'];
const JS = ['nbd-modal', 'nbd-dialog', 'expense-config', 'script-loader', 'expenses'];
const page = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Expenses</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}
<body><div id="view-expenses" style="display:block;padding:12px"><div class="view-scroll"></div></div>${JS.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [size, theme, width, height] of [['desktop', 'nbd-original', 1280, 900], ['phone', 'nbd-original', 390, 844], ['desktop-light', 'daylight', 1280, 900], ['phone-light', 'daylight', 390, 844]]) {
    section(size);
    await seed();
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await ctx.newPage(), errors = [], sent = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') return r.abort();
      if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: page(theme) });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.exposeFunction('__docs', async (name) => (name === 'expenses' ? await live() : []).map((e) => Object.assign({}, e, { date: e.date.toMillis ? e.date.toMillis() : +e.date, createdAt: null, editLog: null })));
    await pg.exposeFunction('__call', async (name, data) => {
      const fn = { bankFeed: B.bankFeed, expenseImport: X.expenseImport }[name];
      try { const r = await fn({ auth: { uid: OWNER, token: {} }, data }); sent.push(JSON.stringify(r)); return { r }; } catch (e) { return { code: 'functions/' + e.code, message: e.message }; }
    });
    await pg.goto('http://nbd.test/pro/');
    const start = (on) => pg.evaluate(([leads, on]) => {
      window._user = { uid: 'owner-1', displayName: 'Sample Owner' }; window._userClaims = {}; window._leads = leads;
      window.NBDFlags = { enabled: (n) => ['bulkExpenseImport', 'costCredits', 'costsPaidFrom'].concat(on ? ['bankFeed'] : []).includes(n) };
      window.db = {}; window.collection = (_d, n) => n; window.query = (n) => n;
      ['where', 'orderBy', 'limit'].forEach((k) => { window[k] = () => null; });
      const at = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
      window.getDocs = async (n) => { const d = await window.__docs(n); return { docs: d.map((x) => ({ id: x.id, data: () => Object.assign({}, x, { date: at(x.date) }) })) }; };
      window._functions = {}; window._httpsCallable = (_f, name) => async (d) => { const a = await window.__call(name, d); if (a.code) throw Object.assign(new Error(a.message), { code: a.code }); return { data: a.r }; };
      window.showToast = () => {};
      return window.Expenses.refresh();
    }, [LEADS, on]);
    const shot = async (n) => { await pg.waitForTimeout(350); if (OUT) await pg.screenshot({ path: path.join(OUT, size + '-' + n + '.png') }); };
    const text = () => pg.locator('.xi-modal').innerText();
    const fit = async (n) => { const r = await Fit.fit(pg); ok(n + ': nothing past the edge, every control a full tap, every word readable', r.good, r.said); };
    const press = (k) => pg.click('#bfBody [data-bf=' + k + ']');
    const row = (words) => pg.locator('.xi-list > li', { hasText: words });

    await start(false);
    ok('flag off: no button', (await pg.locator('[data-exp-action=open-bank-feed]').count()) === 0);
    await start(true);
    await pg.click('[data-exp-action=open-bank-feed]');
    await pg.waitForSelector('#bfToken');
    await fit('connect'); await shot('1-connect');
    await pg.fill('#bfToken', 'not a token at all!!'); await press('connect');
    await pg.waitForSelector('text=isn\'t a SimpleFIN setup token');
    ok('a wrong token is refused in plain words, and what was typed stays', (await pg.inputValue('#bfToken')).startsWith('not a token'));
    await pg.fill('#bfToken', token()); await press('connect');
    await pg.waitForSelector('[data-bf-acct]');
    ok('both accounts are listed and none is picked', (await pg.locator('[data-bf-acct]').count()) === 2 && (await pg.locator('[data-bf-acct]:checked').count()) === 0);
    await pg.locator('[data-bf-acct]').first().check();
    await pg.fill('#bfSince', ago(20));
    await fit('accounts'); await shot('2-accounts');
    await press('accounts');
    await pg.waitForSelector('.bf-count');
    let t = await text();
    ok('eight charges wait; the customer payment is left out', /^8$/m.test(t) && /Review 8 charges/i.test(t) && /Money in, left out \(2\)/i.test(t), t);
    await fit('waiting'); await shot('3-waiting');
    await pg.click('[data-bf-box=in] summary');
    await fit('money in');
    await row('SAMPLE HARDWARE').locator('button').click();
    await pg.waitForSelector('text=left out (1)');
    ok('a refund joins the charges, and the list stays open', (await pg.locator('[data-bf=review]').innerText()).toLowerCase() === 'review 9 charges' && await pg.locator('[data-bf-box=in]').evaluate((d) => d.open));

    await press('review');
    await pg.waitForSelector('.xi-stats');
    t = await text();
    ok('two are ready: the ones filed the same way before', /9 charges, 2 ready to save/.test(t) && /Save 2 costs, \$97\.10/i.test(t), t.slice(0, 400));
    await fit('ready'); await shot('4-ready');
    await pg.click('[data-xi=tab][data-tab=review]');
    ok('no download here: what is left stays in the feed', (await pg.locator('[data-xi=left]').count()) === 0);
    await fit('needs an answer'); await shot('5-needs-an-answer');
    const set = async (words, fix, v) => { const c = row(words).locator('[data-xi-fix=' + fix + ']'); if (fix === 'category') await c.selectOption(v); else { await c.fill(v); await c.press('Tab'); } await pg.waitForTimeout(60); };
    await set('SAMPLE ROOFING SUPPLY', 'category', 'materials');
    await set('SAMPLE ROOFING SUPPLY', 'job', 'NBD-0101');
    await set('Sample Crew', 'category', 'subcontractor');
    await set('Sample Crew', 'job', 'NBD-0101');
    await set('Payment to Sample card', 'category', 'office_supplies');
    await set('SAMPLE PHONE CO', 'category', 'phone_internet');
    await row('SAMPLE LUNCH PLACE').locator('[data-xi=skip]').click();
    await pg.waitForFunction(() => !/SAMPLE LUNCH/.test(document.querySelector('.xi-modal').innerText));
    await pg.click('[data-xi=tab][data-tab=check]');
    t = await text();
    ok('the card payment and the phone bill logged under another name are asked about', /transfer or a card payment/.test(t) && /already logged/.test(t) && /sample wireless/i.test(t), t);
    await fit('check these'); await shot('6-check-these');
    await pg.click('[data-xi=tab][data-tab=ready]');
    ok('four ready now', /Save 4 costs, \$2,537\.85/i.test(await text()), await text());
    await pg.locator('[data-xi=ask]').first().click();
    ok('a category from last time can be changed', (await row('SAMPLE SOFTWARE').locator('[data-xi-fix=category]').count()) === 1);
    await pg.locator('.xi-list > li', { hasText: 'SAMPLE SOFTWARE' }).locator('[data-xi-fix=category]').selectOption('office_supplies');
    await pg.waitForTimeout(60);
    await pg.click('[data-xi=tab][data-tab=ready]');
    await pg.click('[data-xi=save]'); await pg.click('#nbd-dialog-confirm');
    await pg.waitForSelector('text=4 costs saved');
    ok('four costs saved with the bank\'s reference, the crew paid by Zelle, not by card', (await live()).filter((e) => /^bank:/.test(e.externalRef || '')).length === 4 && (await live()).some((e) => e.supplier === 'Sample Crew' && e.paidFrom === 'other' && e.leadId === 'lead-1') && /stay in the bank feed/.test(await text()), await text());
    await fit('saved'); await shot('7-saved');
    await pg.click('[data-xi=close] >> text=Done');
    await pg.waitForSelector('.bf-count');
    t = await text();
    ok('back on the feed: four still wait, one is marked not a cost', /^4$/m.test(t) && /Not a cost" \(1\)/i.test(t), t);
    await pg.click('[data-bf-box=skip] summary');
    await pg.click('[data-bf=back]');
    await pg.waitForFunction(() => document.querySelector('.bf-count').textContent === '5');
    ok('"Put it back" works', true);
    await press('pick'); await pg.waitForSelector('[data-bf-acct]:checked');
    ok('Accounts shows the pick as it stands', (await pg.locator('[data-bf-acct]:checked').count()) === 1);
    await pg.waitForSelector('[data-bf=home]:not([disabled])'); await press('home'); await pg.waitForSelector('.bf-count');
    await press('disconnect'); await pg.waitForSelector('#nbd-dialog-confirm'); await shot('8-disconnect');
    await pg.click('#nbd-dialog-confirm');
    await pg.waitForSelector('text=Finish at the other end');
    await fit('disconnected'); await shot('9-disconnected');
    ok('the key is gone and the saved costs are not', ![...W.db.store.keys()].some((k) => /private\/key|bankFeedLines/.test(k)) && (await live()).length === 7);
    ok('the browser never saw the key, a balance or the account left out', !sent.some((x) => x.includes(PASS) || x.includes('98765') || x.includes('PRIVATE THING')));
    ok('no page errors', !errors.length, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

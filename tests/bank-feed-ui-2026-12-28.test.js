#!/usr/bin/env node
/*
 * bank-feed-ui-2026-12-28.test.js: the bank feed on the real Expenses page (flag bankFeed, J-089), on a phone and a
 * desktop, dark and light.
 *
 * Presses the real buttons: connect on /pro/bank-connect (with the headers firebase.json gives it), pick one account,
 * review the charges in the cost import's screen, save, call one "not a cost", bring a refund in, disconnect. Behind it
 * are functions/bank-feed.js and functions/expense-import.js themselves, on an in-memory Firestore, a stand-in Stripe
 * (lib/fake-stripe.js) and a stand-in for the script Stripe serves. Stripe's own window is not in this test.
 * Every bank, account, payee and amount is made up.
 *
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml, beside the cost import's screen test.
 * Run from tests/: node bank-feed-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const World = require('./lib/expense-import-world.js');
const Fit = require('./lib/expense-screen-fit.js');
const { fakeStripe, CLIENT_SECRET, PK } = require('./lib/fake-stripe.js');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('Bank feed, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS, OWNER = 'owner-1';
const W = { db: World.fakeDb(), logs: [], flags: { bankFeed: true, bulkExpenseImport: true, costCredits: true } };
process.env.NBD_OWNER_UID = OWNER;
process.env.STRIPE_SECRET_KEY = 'sk_' + 'live_MADEUPmadeup0001';
require('module')._load = ((real) => function (id) { return id === 'stripe' ? function () { return new Proxy({}, { get: (_t, k) => F.stripe[k] }); } : real.apply(this, arguments); })(require('module')._load);
const B = World.loadServer(W, 'bank-feed.js'), X = World.loadServer(W);

const ago = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const tx = (id, days, amount, description) => ({ id, day: ago(days), cents: Math.round(amount * 100), description });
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
  F = fakeStripe({ accounts: [{ id: 'fca_A1', display_name: 'Business Checking', transactions: LINES }, { id: 'fca_A2', display_name: 'Personal Savings', transactions: [tx('p1', 4, '-77.00', 'PRIVATE THING')] }] });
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

// The bank page as hosting serves it: its own file, with the headers firebase.json gives that address.
const HEADERS = {};
[].concat(JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8')).hosting).forEach((h) => h.headers.filter((x) => ['**', '/pro/bank-connect'].includes(x.source)).forEach((x) => x.headers.forEach((k) => { HEADERS[k.key] = k.value; })));
// Firebase in the browser, stood in for: who is signed in, and a callable that goes to the real server module.
const SDK = {
  'firebase-app': 'export const initializeApp = () => ({});',
  'firebase-app-check': 'export const initializeAppCheck = () => {}; export class ReCaptchaEnterpriseProvider {}',
  'firebase-auth': "export const getAuth = () => ({}); export const onAuthStateChanged = (_a, f) => { setTimeout(() => f(window.__signedOut ? null : { uid: 'owner-1' }), 0); };",
  'firebase-functions': 'export const getFunctions = () => ({}); export const httpsCallable = (_f, name) => async (d) => { const a = await window.__call(name, d); if (a.code) throw Object.assign(new Error(a.message), { code: a.code }); return { data: a.r }; };',
};
// The script Stripe serves, stood in for: it notes what it was given and answers as if the owner finished, or closed the window.
const STRIPE_JS = `window.Stripe = (key) => ({ collectFinancialConnectionsAccounts: (o) => window.__stripeWindow(key, o.clientSecret) });`;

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
      const u = new URL(r.request().url()), sdk = /\/firebase\/[\d.]+\/(.+)\.js$/.exec(u.pathname);
      if (u.href === 'https://js.stripe.com/v3/') return r.fulfill({ contentType: 'text/javascript', body: STRIPE_JS });
      if (u.hostname !== 'nbd.test') return r.abort();
      if (sdk) return r.fulfill({ contentType: 'text/javascript', body: SDK[sdk[1]] });
      if (/nbd-emulator-connect/.test(u.pathname)) return r.fulfill({ contentType: 'text/javascript', body: 'export const connectEmulatorsIfLocal = async () => {}; export const emulatorAppCheckIfLocal = async () => true;' });
      if (u.pathname === '/pro/bank-connect') return r.fulfill({ contentType: 'text/html', headers: HEADERS, body: fs.readFileSync(path.join(ROOT, 'docs/pro/bank-connect.html')) });
      if (u.pathname === '/pro/' || u.pathname === '/pro/dashboard') return r.fulfill({ contentType: 'text/html', body: page(theme) });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.exposeFunction('__docs', async (name) => (name === 'expenses' ? await live() : []).map((e) => Object.assign({}, e, { date: e.date.toMillis ? e.date.toMillis() : +e.date, createdAt: null, editLog: null })));
    await pg.exposeFunction('__call', async (name, data) => {
      const fn = { bankFeed: B.bankFeed, expenseImport: X.expenseImport }[name];
      try { const r = await fn({ auth: { uid: OWNER, token: {} }, data }); if (data.action !== 'connect') sent.push(JSON.stringify(r)); return { r }; } catch (e) { return { code: 'functions/' + e.code, message: e.message }; }
    });
    let share = []; const given = [];
    await pg.exposeFunction('__stripeWindow', async (key, secret) => { given.push([key, secret]); if (share === 'wrong key') return { error: { message: 'No such session for this key.' } }; F.signIn(share); return { financialConnectionsSession: { accounts: share.map((id) => ({ id })) } }; });
    await pg.goto('https://nbd.test/pro/dashboard#/expenses');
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
    await pg.waitForSelector('[data-bf=connect]');
    await fit('connect'); await shot('1-connect');
    await press('connect'); await pg.waitForURL('**/pro/bank-connect');
    await pg.waitForSelector('#bcGo:not([disabled])');
    ok('the bank page asks for the publishable key the first time', await pg.locator('#bcKey').isVisible());
    { const m = await pg.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll('button,a.bc-btn,input')].filter((x) => x.getBoundingClientRect().height < 44).length })); ok('bank page: nothing past the edge, every control a full tap', !m.wide && !m.small, JSON.stringify(m)); }
    { const t = await pg.innerText('.bc-box'); ok('bank page says what the code does: money in is read too, digits come out, no promise about the password', /money in and money out/.test(t) && /5 or more digits/.test(t) && !/never sees/.test(t), t); }
    await shot('1b-bank-page');
    await pg.click('#bcGo'); ok('no key: asked for, and Stripe is not called', /Paste the publishable key first/.test(await pg.innerText('#bcMsg')) && !F.calls.length);
    await pg.fill('#bcKey', 'sk_' + 'live_MADEUPmadeup0001'); await pg.click('#bcGo');
    ok('the secret key is taken out of the box and never sent', (await pg.inputValue('#bcKey')) === '' && /wasn't sent anywhere/.test(await pg.innerText('#bcMsg')) && !F.calls.length);
    await pg.fill('#bcKey', PK); share = 'wrong key'; await pg.click('#bcGo'); await pg.waitForSelector('text=No such session');
    ok('when Stripe refuses the key it can be changed', await pg.locator('#bcKey').isVisible());
    share = []; await pg.click('#bcGo'); await pg.waitForSelector('text=nothing changed');
    ok('closing the bank window changes nothing', F.linked.length === 0);
    share = ['fca_A1', 'fca_A2']; await pg.click('#bcGo');
    await pg.waitForURL('**/pro/dashboard#/expenses');
    ok("Stripe's window got the publishable key and the one-time secret", given.every(([k, x]) => k === PK && x === CLIENT_SECRET) && given.length === 3);
    ok('nothing of the sign-in is left in the browser', await pg.evaluate((x) => !JSON.stringify([{ ...sessionStorage }, { ...localStorage }, location.href]).includes(x), CLIENT_SECRET));
    await start(true);
    await pg.waitForSelector('[data-bf-acct]');
    ok('back on Expenses the feed opens by itself, once', (await pg.evaluate(() => sessionStorage.getItem('nbd_bank_feed'))) === null);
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
    await pg.waitForSelector('text=If you want to go further');
    await fit('disconnected'); await shot('9-disconnected');
    ok('Stripe let both accounts go, the waiting charges are gone and the saved costs are not', F.linked.every((x) => x.status === 'disconnected') && ![...W.db.store.keys()].some((k) => /bankFeedLines/.test(k)) && (await live()).length === 7);
    ok('the feed screen never saw a key, the sign-in secret or the charges of the account left out', !sent.some((x) => /pk_live|sk_live|cus_MADEUP|PRIVATE THING/.test(x) || x.includes(CLIENT_SECRET)));
    await pg.goto('about:blank'); await pg.addInitScript(() => { window.__signedOut = true; }); await pg.goto('https://nbd.test/pro/bank-connect').catch(() => {});
    await pg.waitForURL('**/pro/login').catch(() => {}); ok('signed out: the bank page sends you to sign in', /\/pro\/login$/.test(pg.url()), pg.url());
    ok('no page errors', !errors.length, errors.join(' | '));
    await ctx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

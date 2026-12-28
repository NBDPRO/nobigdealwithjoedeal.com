#!/usr/bin/env node
/*
 * review-keeps-typing-ui-2026-12-28.test.js (J-095): the real Sunday review page, in a browser.
 *
 * The page redraws itself whenever the customer list or a cost changes, and after each fix made on it. Every
 * redraw used to rebuild the boxes from what was last saved, so a weekly decision still being typed went back to
 * blank and Save stored the blank (nightly signed-in test, Dec 27 2026).
 *
 *   - the weekly decision keeps its words, cursor and place through every kind of redraw, and saves them
 *   - Save never writes a blank over a saved decision unless he emptied the box himself
 *   - the lead spend, close date, lost reason and CSV source boxes keep what is typed too
 *
 * Phone and desktop. Every customer and amount is made up.
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml (E-sign suites job: it has a browser).
 * Run from tests/: node review-keeps-typing-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('The Sunday review keeps what is typed');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'numbers'];
const JS = ['nbd-modal', 'numbers-logic', 'numbers-data', 'week-review'];
const HTML = `<!doctype html><html lang="en" data-theme="nbd-original"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Review</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}
<body><div id="view-weekreview" class="active" style="display:block;padding:12px"><div class="view-scroll"></div></div>${JS.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;
const WORDS = 'Call every open quote from last week before Tuesday noon';

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [size, width, height] of [['phone', 390, 844], ['desktop', 1280, 900]]) {
    const cx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: size === 'phone', timezoneId: 'America/New_York' });
    const errors = [];
    // A fresh page with a stand-in database. o.saved: this week's saved decision. o.down: reading it fails.
    const open = async (o = {}) => {
      const pg = await cx.newPage();
      pg.on('pageerror', (e) => errors.push(String(e.message)));
      await pg.route('**/*', (r) => {
        const u = new URL(r.request().url());
        if (u.hostname !== 'nbd.test') return r.abort();
        if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: HTML });
        const f = path.join(ROOT, 'docs', u.pathname);
        return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
      });
      await pg.goto('http://nbd.test/pro/');
      await pg.evaluate((opt) => {
        const day = 86400000, now = Date.now();
        window._user = { uid: 'owner-1', displayName: 'Sample Owner' }; window._userClaims = {};
        const L = (id, first, x) => Object.assign({ id, firstName: first, lastName: 'Example', companyId: 'owner-1', userId: 'owner-1', source: 'Yelp', createdAt: new Date(now - 9 * day) }, x);
        window._leads = [
          L('won-1', 'Pat', { stage: 'contract_signed', jobValue: 1000, closedAt: new Date(now - 2 * day) }),
          L('won-2', 'Sam', { stage: 'closed', jobValue: 2000, createdAt: new Date(now - 40 * day), closedAt: new Date(now - 40 * day) }),
          L('lost-1', 'Robin', { stage: 'lost', closedAt: new Date(now - day) }),
          L('lost-2', 'Casey', { stage: 'lost', closedAt: new Date(now - day) }),
        ];
        const week = 'week_' + window.NBDNumbers.weekKey(now);
        const docs = window.__docs = { lead_spend: { months: {} } };
        if (opt.saved) docs[week] = { decision: opt.saved };
        window.__week = week; window.__down = !!opt.down; window.__writes = []; window.__gate = null;
        window.db = {}; window.collection = (_d, n) => n; window.query = (n) => n; ['where', 'orderBy', 'limit'].forEach((k) => { window[k] = () => null; });
        window.getDocs = async () => ({ docs: [] });
        window.doc = (_d, ...p) => p; window.serverTimestamp = () => new Date();
        window.getDoc = async (p) => { const k = p[p.length - 1]; if (k === week && window.__down) throw new Error('offline'); const d = docs[k]; return { exists: () => !!d, data: () => d }; };
        window.setDoc = async (p, d) => {
          const k = p[p.length - 1]; window.__writes.push([k, d]);
          if (window.__gate) await window.__gate;
          const cur = docs[k] = docs[k] || {};
          Object.keys(d).forEach((x) => { if (x !== 'months') cur[x] = d[x]; });
          Object.keys(d.months || {}).forEach((m) => { cur.months = cur.months || {}; cur.months[m] = Object.assign({}, cur.months[m], d.months[m]); });
        };
        window.updateDoc = async () => { if (window.__gate) await window.__gate; };
        window.fetch = async () => { throw new Error('offline'); };
        window.__said = []; window.showToast = (m) => window.__said.push(m);
        window.NBDWeekReview.init();
      }, o);
      await pg.waitForSelector('#wrDecision');
      await pg.waitForTimeout(100);
      return pg;
    };
    // The ways the page redraws while someone is on it. lead(): the live customer list changed.
    const lead = (pg) => pg.evaluate(() => { window._leads.push({ id: 'n' + Math.random(), firstName: 'New', lastName: 'Example', companyId: 'owner-1', userId: 'owner-1', source: 'Yelp', stage: 'new', createdAt: new Date() }); window.dispatchEvent(new CustomEvent('nbd:data-refreshed', { detail: { source: 'leads' } })); });
    const settle = (pg) => pg.waitForTimeout(150);
    const cost = async (pg) => { await pg.evaluate(() => window.dispatchEvent(new CustomEvent('nbd:expenses-changed'))); await settle(pg); };
    const back = async (pg) => { await pg.evaluate(() => window.NBDWeekReview.init()); await settle(pg); };
    const box = (pg) => pg.inputValue('#wrDecision');
    const saved = (pg) => pg.evaluate(() => (window.__docs[window.__week] || {}).decision);
    const save = async (pg) => { await pg.click('[data-wr=save-decision]'); await settle(pg); };
    const shot = async (pg, n) => { if (!OUT) return; await pg.locator('#wrDecision').scrollIntoViewIfNeeded(); await settle(pg); await pg.screenshot({ path: path.join(OUT, size + '-' + n + '.png') }); };

    section(size + ': the weekly decision');
    let pg = await open();
    await pg.click('#wrDecision');
    await pg.keyboard.type(WORDS.slice(0, 20));
    await lead(pg);
    ok('a new lead arriving while he types keeps the words', (await box(pg)) === WORDS.slice(0, 20), JSON.stringify(await box(pg)));
    ok('and the cursor stays in the box', await pg.evaluate(() => document.activeElement.id === 'wrDecision'));
    await pg.keyboard.type(WORDS.slice(20));
    ok('so he can carry on typing', (await box(pg)) === WORDS, JSON.stringify(await box(pg)));
    await cost(pg);
    ok('a cost added elsewhere keeps the words', (await box(pg)) === WORDS, JSON.stringify(await box(pg)));
    await pg.click('[data-wr=toggle][data-key=pkg]');
    ok('opening a list on the page keeps the words', (await box(pg)) === WORDS, JSON.stringify(await box(pg)));
    await pg.click('[data-wr=refresh]'); await settle(pg);
    ok('Refresh keeps the words', (await box(pg)) === WORDS, JSON.stringify(await box(pg)));
    await back(pg);
    ok('leaving the page and coming back keeps the words', (await box(pg)) === WORDS, JSON.stringify(await box(pg)));
    await shot(pg, '1-typed');
    await save(pg);
    ok('Save stores the words, not a blank', (await saved(pg)) === WORDS, JSON.stringify(await saved(pg)));
    ok('and says so', /Saved for the week of/.test(await pg.innerText('#wrDecisionState')));
    await shot(pg, '2-saved');
    await lead(pg); await cost(pg);
    ok('the saved words stay through the next redraw', (await box(pg)) === WORDS);
    await pg.locator('#wrDecision').fill(WORDS + ', then rest');
    ok('typing again takes the "Saved" line away', (await pg.innerText('#wrDecisionState')) === '');
    // Words typed while the save is still on its way are not lost or marked saved.
    await pg.evaluate(() => { window.__gate = new Promise((r) => { window.__let = r; }); });
    await pg.click('[data-wr=save-decision]');
    await pg.locator('#wrDecision').fill(WORDS + ', then rest up');
    await pg.evaluate(() => { window.__gate = null; window.__let(); }); await settle(pg);
    await lead(pg); await cost(pg);
    ok('words added while a save is on its way are kept', (await box(pg)) === WORDS + ', then rest up' && (await saved(pg)) === WORDS + ', then rest', await box(pg));
    await pg.close();

    section(size + ': never a blank over his words');
    pg = await open({ saved: 'Raise the gutter price' });
    ok('a saved decision shows', (await box(pg)) === 'Raise the gutter price');
    await pg.evaluate(() => { window.__docs[window.__week].decision = 'Typed on the desktop'; }); await cost(pg);
    ok('one saved on another device shows on the next refresh', (await box(pg)) === 'Typed on the desktop', await box(pg));
    await pg.locator('#wrDecision').fill(''); await save(pg);
    ok('emptying the box himself still clears it', (await saved(pg)) === '');
    await pg.close();
    pg = await open();
    await save(pg);
    ok('Save on an untouched empty box writes nothing', !(await pg.evaluate(() => window.__writes.length)));
    await pg.close();
    pg = await open({ saved: 'Raise the gutter price', down: true });
    await save(pg);
    ok('the saved decision could not be read: Save on the empty box writes nothing', !(await pg.evaluate(() => window.__writes.length)) && (await saved(pg)) === 'Raise the gutter price');
    await pg.locator('#wrDecision').fill('New words'); await save(pg);
    ok('and typed words wait instead of going over it unseen', !(await pg.evaluate(() => window.__writes.length)) && (await box(pg)) === 'New words');
    await pg.evaluate(() => { window.__down = false; });
    await pg.click('[data-wr=save-decision]'); await pg.waitForSelector('#nbdConfirmModal.open');
    ok('back online, it shows the one already saved and asks', /Raise the gutter price/.test(await pg.innerText('#nbdConfirmModal')));
    await shot(pg, '3-asks');
    await pg.click('.nbd-confirm-cancel'); await settle(pg);
    ok('Keep: nothing is written, his new words stay in the box', !(await pg.evaluate(() => window.__writes.length)) && (await box(pg)) === 'New words');
    await pg.click('[data-wr=save-decision]'); await pg.waitForSelector('#nbdConfirmModal.open'); await pg.click('.nbd-confirm-ok'); await settle(pg);
    ok('Replace: the new words are saved', (await saved(pg)) === 'New words', await saved(pg));
    await pg.close();

    section(size + ': the other boxes');
    pg = await open();
    const cell = (n) => pg.locator('[data-wr=spend]').nth(n);
    await cell(0).click(); await pg.keyboard.type('12'); await lead(pg); await pg.keyboard.type('5');
    ok('a spend amount keeps its digits through a redraw', (await cell(0).inputValue()) === '125', await cell(0).inputValue());
    // Tab to the next amount and type there while the first one is still saving.
    await pg.evaluate(() => { window.__gate = new Promise((r) => { window.__let = r; }); });
    await cell(0).press('Tab'); await pg.keyboard.type('40');
    await pg.evaluate(() => { window.__gate = null; window.__let(); }); await settle(pg);
    ok('the first amount saves and reads back', (await cell(0).inputValue()) === '125.00', await cell(0).inputValue());
    ok('the next one, half typed, is still there with the cursor in it', (await cell(1).inputValue()) === '40' && await pg.evaluate(() => document.activeElement === document.querySelectorAll('[data-wr=spend]')[1]), await cell(1).inputValue());
    await cell(1).press('Tab'); await settle(pg);
    const spent = await pg.evaluate(() => Object.values(window.__docs.lead_spend.months).flatMap((m) => Object.values(m)).filter(Boolean).sort((a, b) => a - b));
    ok('and it is saved when he leaves it, though the page redrew under it', JSON.stringify(spent) === '[4000,12500]', JSON.stringify(spent));
    ok('each amount is saved once', (await pg.evaluate(() => window.__writes.length)) === 2, JSON.stringify(await pg.evaluate(() => window.__writes)));

    await pg.click('[data-wr=toggle][data-key=close]');
    await pg.fill('[data-wr=close-date][data-id=won-2]', '2026-11-20');
    await pg.click('[data-wr=toggle][data-key=lost]');
    await pg.check('[data-wr=lost-pick][data-id=lost-1]');
    await pg.selectOption('#wrLostReason', 'other'); await pg.fill('#wrLostNote', 'Sold the house');
    await pg.selectOption('#wrCsvSource', { index: 1 });
    const src = await pg.inputValue('#wrCsvSource');
    await lead(pg); await cost(pg);
    ok('a picked close date is kept', (await pg.inputValue('[data-wr=close-date][data-id=won-2]')) === '2026-11-20');
    ok('the checked loss, its reason and its note are kept', (await pg.isChecked('[data-wr=lost-pick][data-id=lost-1]')) && !(await pg.isChecked('[data-wr=lost-pick][data-id=lost-2]')) && (await pg.inputValue('#wrLostReason')) === 'other' && (await pg.inputValue('#wrLostNote')) === 'Sold the house');
    ok('the billing file’s source is kept, so the file is not read as another one', (await pg.inputValue('#wrCsvSource')) === src);
    await pg.click('[data-wr=lost-apply]'); await settle(pg);
    ok('setting the reason works, and the reason boxes start empty for the next one', (await pg.evaluate(() => window._leads.find((l) => l.id === 'lost-1').lostReasonKey)) === 'other'
      && !(await pg.locator('[data-wr=lost-pick][data-id=lost-1]').count()) && (await pg.inputValue('#wrLostReason')) + (await pg.inputValue('#wrLostNote')) === '');
    await pg.click('[data-wr=save-close][data-id=won-2]'); await settle(pg);
    ok('Save on the close date uses the kept date', await pg.evaluate(() => { const d = window._leads.find((l) => l.id === 'won-2').closedAt; return d.getMonth() === 10 && d.getDate() === 20; }));
    await pg.close();
    ok('no page errors', !errors.length, errors.join(' | '));
    await cx.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

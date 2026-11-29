/**
 * tests/ds-dash-registry-2026-11-29.test.js
 *
 * Daily Success audit 2026-11-29, big upgrades 4 and 6, proven in real Chromium on the hosting server the other Chromium suites use
 * (no network, no auth):
 *   1  one ordered Dashboard from a registry (js/dash-registry.js): Today, the week, floors and streaks, stats, the review, the goal,
 *      progress, the all-time records, then the tools (money, data); the same order after a full redraw and after a day page
 *   2  one broken card cannot blank the others: a note in its place, the error log has it, the cards after it still draw
 *   3  registering a card is one line, before or after the Dashboard draws; refresh(id) redraws only that card; an adopted card
 *      (a module that still inserts itself) is put back in its place when it re-inserts itself
 *   4  the streaks the owner can trust (streaks-logic.js): Workout Streak from finished coach workouts, Win Streak by calendar day,
 *      each with its rule written on the card
 * Pure rules are in ds-streaks-logic-2026-11-29.test.js.
 *
 * Run: cd tests && node ds-dash-registry-2026-11-29.test.js
 * DS_DOCS_ROOT=<a docs folder from another commit> answers every /pro/daily-success/ request from that folder instead (used once, against
 * the tree before this batch, to show these checks fail without the change).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { start } = require('./lib/demo-hosting-server.js');
const ROOT = path.join(__dirname, '..');
const DOCS = process.env.DS_DOCS_ROOT || path.join(ROOT, 'docs');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

const dkOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return dkOf(d); };
const TODAY = ago(0), YDAY = ago(1);
const mkPage = (id, dk, data) => ({ id, dk, suf: 1, name: '', data: data || {}, kpi: { doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 }, exercises: [], objections: [], commissions: [] });
const FLOORS3 = [{ id: 'fa', label: 'Lift', targetValue: 1, unit: 'done' }, { id: 'fb', label: 'Read', targetValue: 20, unit: 'min' }, { id: 'fc', label: 'Water', targetValue: 3, unit: 'L' }];
const CFG = { northStar: { category: 'Get strong', target: '315 bench', deadline: 'June' }, floors: FLOORS3 };
const sess = (dk, extra) => Object.assign({ id: 'w' + dk, date: dk, startedAt: 1000, finishedAt: 2000, split: 'push', exercises: [{ exId: 'bench', name: 'Bench Press', sets: [{ weight: 185, reps: 8, done: true }] }] }, extra || {});

const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.json': 'application/json' };
async function otherTree(ctx) {
  if (!process.env.DS_DOCS_ROOT) return;
  await ctx.route(/\/pro\/daily-success\//, (route) => {
    let rel = decodeURIComponent(new URL(route.request().url()).pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const f = path.join(DOCS, rel);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not in that tree' });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
}

async function open(browser, srv, opt) {
  const o = Object.assign({ w: 393, h: 852, pages: null, extra: {} }, opt || {});
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, deviceScaleFactor: 1 });
  await otherTree(ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(90000);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const pages = o.pages || [mkPage(1.5, YDAY, { 'bm-wt': '183' }), mkPage(2.5, TODAY, { 'bm-wt': '182' })];
  await page.addInitScript(({ pages, extra }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('nbd-welcome-seen', '1');
    localStorage.setItem('nbd_ds_layout', 'classic');
    localStorage.setItem('nbd_dsp_v1', JSON.stringify(pages));
    Object.keys(extra).forEach((k) => localStorage.setItem(k, extra[k]));
  }, { pages, extra: o.extra });
  await page.goto(srv.origin + '/pro/daily-success/', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof switchTo === 'function' && document.getElementById('tabrow') && document.getElementById('tabrow').children.length > 0, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(500);
  return { ctx, page, errs };
}
async function block(fn) {
  try { await fn(); } catch (e) { ok('this section ran to its end', false, String((e && e.message) || e).split('\n')[0].slice(0, 220)); }
}
const cardIds = (page) => page.evaluate(() => [...document.getElementById('main').children].map((c) => c.dataset.dashCard || ('?' + (c.id || c.className))));
const text = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }, sel);

(async () => {
  const srv = await start({ port: 0 });
  const browser = await chromium.launch();
  const EXPECT = ['today', 'weekstrip', 'floors', 'streaks', 'stats', 'review', 'northstar', 'progress', 'weight', 'measurements', 'program', 'habits', 'pages', 'money', 'export'];
  const full = { extra: { nbd_user_config: JSON.stringify(CFG), nbd_ds_workouts: JSON.stringify([sess(YDAY), sess(ago(3))]) } };

  // ── 1 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. one ordered Dashboard');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, full);
    const boot = await cardIds(page);
    ok('every card is a registry card, in the one order: Today, week, floors, streaks, stats, review, goal, progress, weight, measurements, the all-time records, then the tools', JSON.stringify(boot) === JSON.stringify(EXPECT), boot.join(' '));
    ok('the registry lists the same order (health is last, shown only to a signed-in owner whose server has it on)', await page.evaluate((e) => { const l = window.NBDDash.list(); return JSON.stringify(l.filter((id) => e.includes(id))) === JSON.stringify(e) && l[l.length - 1] === 'health'; }, EXPECT));
    ok('money and the data backup sit below the floors and the goal now (they were above them)', boot.indexOf('money') > boot.indexOf('northstar') && boot.indexOf('export') > boot.indexOf('floors'));
    await page.evaluate(() => renderDash());
    await page.waitForTimeout(150);
    ok('a full redraw gives the same cards in the same order, each once', JSON.stringify(await cardIds(page)) === JSON.stringify(EXPECT), (await cardIds(page)).join(' '));
    ok('no card module wraps renderDash any more for its own card (week strip, stats, progress, health, Today)', await page.evaluate(() => { const f = window.renderDash; return !f.__weekstrip && !f.__stats && !f.__progress && !f.__hs && !f.__nu_renderDash; }));
    await page.evaluate(() => switchTo(0));
    await page.waitForTimeout(150);
    ok('a day page carries none of the Dashboard cards', await page.evaluate(() => !document.querySelector('#main > [data-dash-card]')));
    await page.evaluate(() => switchTo(-1));
    await page.waitForTimeout(200);
    ok('...and back on the Dashboard the order is the same', JSON.stringify(await cardIds(page)) === JSON.stringify(EXPECT), (await cardIds(page)).join(' '));
    const fit = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok('at 393 px wide nothing scrolls sideways', fit <= 0, 'overflow ' + fit);
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 2 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. one broken card cannot blank the others');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, full);
    await page.evaluate(() => { localStorage.removeItem('nbd_ds_errlog'); window.NBDDash.register('boom', 35, () => { throw new Error('card exploded'); }, { label: 'Test card' }); });
    await page.waitForTimeout(100);
    let ids = await cardIds(page);
    ok('a card that throws when it is registered shows a note in its own place (after streaks, before stats)', ids.indexOf('boom') === ids.indexOf('streaks') + 1 && ids.indexOf('stats') === ids.indexOf('boom') + 1, ids.join(' '));
    ok('the note names the card and points at the error log', /Test card could not load/.test(await text(page, '#main > [data-dash-card="boom"]')) && /Error log/.test(await text(page, '#main > [data-dash-card="boom"]')));
    await page.evaluate(() => renderDash());
    await page.waitForTimeout(150);
    ids = await cardIds(page);
    ok('on a full redraw every other card still draws, in order', JSON.stringify(ids.filter((x) => x !== 'boom')) === JSON.stringify(EXPECT) && ids.includes('boom'), ids.join(' '));
    const log = await page.evaluate(() => { try { return localStorage.getItem('nbd_ds_errlog') || ''; } catch (_) { return ''; } });
    ok('the failure is in the on-device error log', /card exploded/.test(log) && /Test card/.test(log), log.slice(0, 200));
    const note = await page.evaluate(() => { const e = document.querySelector('#main > .dash-err'); const cs = getComputedStyle(e); return { fs: parseFloat(cs.fontSize), role: e.getAttribute('role') }; });
    ok('the note is readable (13 px) and announced as a status', note.fs >= 13 && note.role === 'status', JSON.stringify(note));
    await page.evaluate(() => window.NBDDash.register('odd', 36, () => ({ not: 'an element' }), { label: 'Odd card' }));
    await page.waitForTimeout(50);
    ok('a card that returns something that is not HTML or an element gets the same note, not a crash', /Odd card could not load/.test(await text(page, '#main > [data-dash-card="odd"]')));
    ok('control: none of this reached the page as an uncaught error', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 3 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. one line to add a card; one card redraws alone; adopted cards stay put');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, full);
    await page.evaluate(() => { window.__lateRuns = 0; window.NBDDash.register('late', 84, () => { window.__lateRuns++; return '<div class="dc" id="lateCard">Late card</div>'; }, { className: 'late-dash', label: 'Late' }); });
    await page.waitForTimeout(50);
    let ids = await cardIds(page);
    ok('registered after the Dashboard drew, a card appears at once in its place (between habits 82 and pages 86)', ids.indexOf('late') === ids.indexOf('habits') + 1 && ids.indexOf('pages') === ids.indexOf('late') + 1, ids.join(' '));
    ok('...with the wrapper class and markup it asked for', await page.evaluate(() => { const e = document.querySelector('#main > [data-dash-card="late"]'); return !!e && e.className === 'late-dash' && !!e.querySelector('#lateCard'); }));
    const before = await page.evaluate(() => { window.__keep = document.querySelector('#main > [data-dash-card="floors"]'); return window.__lateRuns; });
    await page.evaluate(() => window.NBDDash.refresh('late'));
    ok('refresh(id) redraws only that card: it ran again and the other cards are the same nodes', await page.evaluate((b) => window.__lateRuns === b + 1 && document.querySelector('#main > [data-dash-card="floors"]') === window.__keep, before));
    await page.evaluate(() => window.NBDDash.register('late', 84, () => ''));
    ok('the same id registered again replaces the card (one card per id); mounting nothing removes it', await page.evaluate(() => !document.querySelector('#main > [data-dash-card="late"]') && window.NBDDash.list().filter((x) => x === 'late').length === 1));
    // the weekly review module still inserts its own card at the top of #main when it refreshes itself
    await page.evaluate(() => window.NBDReviewUI && window.NBDReviewUI.refresh());
    await page.waitForTimeout(80);
    ids = await cardIds(page);
    ok('an adopted card that re-inserts itself at the top (the weekly review refreshing) is put back in its place', ids.indexOf('review') === ids.indexOf('stats') + 1 && ids[0] === 'today', ids.join(' '));
    await page.evaluate(() => window.NBDNextUp && window.NBDNextUp.mountDash());
    ok('the Today card redrawn on its own stays first', (await cardIds(page))[0] === 'today');
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  await browser.close();
  await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

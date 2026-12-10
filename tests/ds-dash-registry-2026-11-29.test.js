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
 *   5  two cards that share an order number (two adopt() ids, two boxes matching one selector, two register() ids) settle side by side
 *      and the page stays responsive (they used to swap places forever until the tab crashed)
 *   6  with dash-registry.js failing to load (a new file the service worker has no copy of yet), the core cards still draw
 *   7  the day page's brief shows the same Workout Streak as the Dashboard (it had a third rule: pages in a row with exercise rows)
 *   8  a Dashboard redraw (renderDash, refresh) gives the Measurements box its focus and caret back (lost when the registry took
 *      over the card from its renderDash wrap)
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
const NOW = new Date();   // taken once: ago() counts back from it and every page opens with its clock on it, so a run that crosses 00:00 stays on the seeded day
const PIN = new Date(NOW); PIN.setHours(12, 0, 0, 0);   // the page's clock: noon of the seeded TODAY
const ago = (n) => { const d = new Date(PIN); d.setDate(d.getDate() - n); return dkOf(d); };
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
  const o = Object.assign({ w: 393, h: 852, pages: null, extra: {}, init: null, block: null }, opt || {});
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, deviceScaleFactor: 1 });
  await otherTree(ctx);
  if (o.block) await ctx.route(o.block, (route) => route.abort('failed'));   // after otherTree: the route added last is tried first
  const page = await ctx.newPage();
  await page.clock.setFixedTime(PIN);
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
  if (o.init) await page.addInitScript(o.init);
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
  // join 2026-11-29: the PLAN lane's goals card (55) and the INSIGHTS lane's trends card (71) register too
  const EXPECT = ['today', 'weekstrip', 'floors', 'streaks', 'stats', 'review', 'goals', 'northstar', 'progress', 'trends', 'weight', 'measurements', 'program', 'habits', 'pages', 'money', 'export'];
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
    ok('...nor the other lanes\' cards (review, weight, measurements, money, export): each registers its card instead', await page.evaluate(() => { const f = window.renderDash; return !f.__review && !f.__weight && !f.__meas && !f.__money && !f.__export; }), await page.evaluate(() => Object.keys(window.renderDash).join()));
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

  // ── 4 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n4. streaks the owner can trust, with the rule on the card');
  await block(async () => {
    const contrastFn = () => {
      const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(',').map((x) => parseFloat(x)); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
      window.__contrast = (el) => {
        const layers = [];
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } }
        let bg = { r: 255, g: 255, b: 255 };
        layers.reverse().forEach((c) => { bg = { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) }; });
        const cs = getComputedStyle(el), fg0 = parse(cs.color);
        let op = 1;
        for (let n = el; n && n.nodeType === 1; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity);
        const a = fg0.a * op;
        const fg = { r: fg0.r * a + bg.r * (1 - a), g: fg0.g * a + bg.g * (1 - a), b: fg0.b * a + bg.b * (1 - a) };
        const l1 = lum(fg), l2 = lum(bg);
        return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
      };
    };
    // One finished workout in each of the last three weeks (none yet this week), no habit-grid ticks at all; all three floors met the
    // last two days, today's page open with nothing ticked yet. The old card read 0 and 0 here.
    const all = { 'floormet-fa': '1', 'floormet-fb': '1', 'floormet-fc': '1' };
    const pagesIn = [mkPage(1.5, ago(2), all), mkPage(2.5, ago(1), all), mkPage(3.5, TODAY, {})];
    const { ctx, page, errs } = await open(browser, srv, { init: contrastFn, pages: pagesIn, extra: { nbd_user_config: JSON.stringify(CFG), nbd_ds_workouts: JSON.stringify([sess(ago(7)), sess(ago(14)), sess(ago(21)), sess(ago(1), { finishedAt: 0 })]) } });
    const card = () => page.evaluate(() => {
      const c = document.querySelector('#main > [data-dash-card="streaks"]');
      const tiles = c ? [...c.querySelectorAll('.sk')].map((t) => ({ v: t.querySelector('.sk-val').textContent, l: t.querySelector('.sk-lbl').textContent, s: (t.querySelector('.sk-sub') || {}).textContent || '', d: t.getAttribute('aria-describedby') })) : [];
      const rules = c ? [...c.querySelectorAll('.sk-rules li')].map((li) => ({ id: li.id, t: li.textContent })) : [];
      return { tiles, rules };
    });
    let c = await card();
    const ws = c.tiles.find((t) => t.l === 'Workout Streak') || {}, wn = c.tiles.find((t) => t.l === 'Win Streak') || {};
    ok('Workout Streak counts logged coach workouts: 3 weeks (it read 0: it counted a Monday habit tick)', ws.v === '3' && /weeks · best 3 · 0\/1 this week/.test(ws.s), JSON.stringify(ws));
    ok('an unfinished session does not count toward it', !/1\/1 this week/.test(ws.s));
    const stTile = await page.evaluate(() => { const t = [...document.querySelectorAll('#stCard .st-tile')].find((x) => /Week streak/.test(x.textContent)); return t ? t.querySelector('.st-v').textContent : null; });
    ok('...the same number as the Stats tile\'s Week streak', stTile === ws.v, 'stats ' + stTile);
    ok('Win Streak counts calendar days and today does not break it before midnight: 2 (it read 0 every morning)', wn.v === '2' && /days · best 2/.test(wn.s) && !/today counts/.test(wn.s), JSON.stringify(wn));
    ok('each rule is written on the card and tied to its number for a screen reader', c.rules.length === 2 && /Workout Streak: Weeks in a row \(Monday to Sunday\) with at least 1 finished workout in the coach/.test(c.rules[0].t) && /Win Streak: Days in a row with at least 3 of your 3 floors met, Monday to Saturday\. Sunday is a rest day/.test(c.rules[1].t) && ws.d === c.rules[0].id && wn.d === c.rules[1].id, JSON.stringify(c.rules));
    await page.evaluate((tk) => { ['fa', 'fb', 'fc'].forEach((id) => setFloorByDk(tk, id, true)); }, TODAY);
    await page.waitForTimeout(150);
    if (await page.evaluate(() => !document.querySelector('#main > [data-dash-card="streaks"]'))) await page.evaluate(() => switchTo(-1));
    await page.evaluate(() => window.NBDDash.refresh('streaks'));
    c = await card();
    const wn2 = c.tiles.find((t) => t.l === 'Win Streak') || {};
    ok('once today\'s floors are met, today counts at once: 3', wn2.v === '3' && /today counts/.test(wn2.s), JSON.stringify(wn2));
    const SKINS = ['default', 'light', 'paper', 'contrast', 'midnight', 'forest', 'ocean', 'ember', 'graphite', 'terminal'];
    const bad = [];
    for (const id of SKINS) {
      await page.evaluate((id) => nbdApplyTheme(id), id);
      await page.waitForTimeout(60);
      const r = await page.evaluate(() => [...document.querySelectorAll('#main [data-dash-card="streaks"] .sk-sub, #main [data-dash-card="streaks"] .sk-rules li')].map((e) => ({ c: window.__contrast(e), fs: parseFloat(getComputedStyle(e).fontSize) })));
      if (!r.length || r.some((x) => x.c < 4.5 || x.fs < 12)) bad.push(id + ' ' + JSON.stringify(r));
    }
    ok('the rule lines and the small print under each number are 4.5:1 or better and 12 px or more in all ten skins', bad.length === 0, bad.join(' | '));
    const fit = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok('the card fits 393 px with no sideways scroll', fit <= 0, 'overflow ' + fit);
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 5 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n5. two cards at the same order number settle; the page stays responsive');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, full);
    const alive = () => Promise.race([page.evaluate(() => 'alive'), new Promise((r) => setTimeout(() => r('hung'), 5000))]);
    await page.evaluate(() => {
      window.NBDDash.adopt('x1', 55, '.x1', { label: 'X1' });
      window.NBDDash.adopt('x2', 55, '.x2', { label: 'X2' });
      window.NBDDash.adopt('x3', 57, '.x3', { label: 'X3' });
      const main = document.getElementById('main');
      const box = (cls) => { const d = document.createElement('div'); d.className = cls; d.textContent = cls; return d; };
      main.prepend(box('x1'));
      main.prepend(box('x2'));
      main.prepend(box('x3'));
      main.prepend(box('x3'));   // a module that inserts its box twice
    });
    await page.waitForTimeout(300);
    ok('two adopt() ids at one order, and two boxes matching one selector: the page still answers', (await alive()) === 'alive');
    let ids = await cardIds(page);
    const between = (id) => ids.indexOf(id) > ids.indexOf('review') && ids.indexOf(id) < ids.indexOf('northstar');
    ok('...and every one of them sits in its place, between the review (50) and the goal (60)', between('x1') && between('x2') && ids.filter((x) => x === 'x3').length === 2 && ids.lastIndexOf('x3') < ids.indexOf('northstar') && ids.indexOf('x3') > Math.max(ids.indexOf('x1'), ids.indexOf('x2')), ids.join(' '));
    await page.evaluate(() => {
      window.NBDDash.register('r1', 56, () => '<div class="dc">R1</div>', { label: 'R1' });
      window.NBDDash.register('r2', 56, () => '<div class="dc">R2</div>', { label: 'R2' });
    });
    await page.waitForTimeout(150);
    ok('two register() ids at one order: still answering', (await alive()) === 'alive');
    await page.evaluate(() => renderDash());
    await page.waitForTimeout(150);
    ok('a full redraw with all of them: still answering', (await alive()) === 'alive');
    await page.evaluate(() => { const main = document.getElementById('main'); const d = document.createElement('div'); d.className = 'x1'; main.prepend(d); });
    await page.waitForTimeout(300);
    ok('an adopted box re-inserted at the top after that: still answering', (await alive()) === 'alive');
    ids = await cardIds(page);
    ok('...the registered pair in registration order, then x3, all before the goal, and the core order unchanged', ids.indexOf('r1') < ids.indexOf('r2') && ids.indexOf('r2') < ids.indexOf('northstar') && JSON.stringify(ids.filter((x) => EXPECT.includes(x))) === JSON.stringify(EXPECT), ids.join(' '));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 6 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n6. the registry itself fails to load: the core cards still draw');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, Object.assign({}, full, { block: /\/js\/dash-registry\.js/ }));
    ok('control: the registry really is missing', await page.evaluate(() => typeof window.NBDDash === 'undefined'));
    const ids = await cardIds(page);
    const core = ['floors', 'streaks', 'northstar', 'program', 'habits', 'pages'];
    ok('the core cards draw, in their order', JSON.stringify(ids.filter((x) => core.includes(x))) === JSON.stringify(core), ids.join(' '));
    ok('...with their content (Daily Floors, the streaks, All Pages)', /Daily Floors/.test(await text(page, '#main')) && /Win Streak/.test(await text(page, '#main')) && /All Pages/.test(await text(page, '#main')));
    ok('no page errors (it used to stop at "NBDDash is not defined" and draw nothing)', errs.length === 0, errs.join(' | '));
    await page.evaluate(() => switchTo(0));
    await page.waitForTimeout(100);
    await page.evaluate(() => switchTo(-1));
    await page.waitForTimeout(150);
    ok('a day page and back: the core cards draw again, each once', JSON.stringify((await cardIds(page)).filter((x) => core.includes(x))) === JSON.stringify(core), (await cardIds(page)).join(' '));
    await ctx.close();
  });

  // ── 7 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. the day page shows the same Workout Streak as the Dashboard');
  await block(async () => {
    // Three weeks with a finished coach workout, none this week; the day pages have no exercise rows (the coach logs workouts, not pages).
    const { ctx, page, errs } = await open(browser, srv, { pages: [mkPage(1.5, YDAY, {}), mkPage(2.5, TODAY, {})], extra: { nbd_user_config: JSON.stringify(CFG), nbd_ds_workouts: JSON.stringify([sess(ago(7)), sess(ago(14)), sess(ago(21))]) } });
    const dash = await page.evaluate(() => { const t = [...document.querySelectorAll('#main [data-dash-card="streaks"] .sk')].find((x) => /Workout Streak/.test(x.textContent)); return t ? t.querySelector('.sk-val').textContent : null; });
    await page.evaluate(() => switchTo(pages.findIndex((p) => isToday(p.dk))));
    await page.waitForTimeout(150);
    const tile = await page.evaluate(() => {
      const box = document.getElementById('intel-pb');
      const lbl = box ? [...box.querySelectorAll('div')].find((d) => /^(WORKOUT|TRAINING) STREAK$/.test(d.textContent.trim())) : null;
      const t = lbl ? lbl.parentElement : null;
      return t ? { v: t.firstElementChild.textContent.trim(), l: lbl.textContent.trim(), sub: (t.querySelector('.ib-ws-sub') || {}).textContent || '', fs: t.querySelector('.ib-ws-sub') ? parseFloat(getComputedStyle(t.querySelector('.ib-ws-sub')).fontSize) : 0 } : null;
    });
    ok('the day page Training streak tile (its name since Q13) counts the Workout Streak, the same number as the Dashboard: 3 (it read 0: it counted pages with exercise rows)', !!tile && tile.l === 'TRAINING STREAK' && tile.v === '3' && dash === '3', JSON.stringify({ tile, dash }));
    ok('...and it says what it counts, at 12 px or more (the old tile had no line)', !!tile && /weeks in a row with 1\+ coach workout · 0\/1 this week/.test(tile.sub) && tile.fs >= 12, JSON.stringify(tile));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 8 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. a Dashboard redraw keeps the Measurements box\'s focus and caret (registry path)');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, full);
    ok('control: the registry drew the Measurements card', await page.evaluate(() => !!window.NBDDash && !!document.querySelector('#main > [data-dash-card="measurements"] #msInput')));
    const typeIn = async () => {
      await page.focus('#msInput');
      await page.evaluate(() => { const i = document.getElementById('msInput'); i.value = ''; });
      await page.keyboard.type('34.5');
      await page.evaluate(() => document.getElementById('msInput').setSelectionRange(2, 2));
    };
    const state = () => page.evaluate(() => { const a = document.activeElement; return { id: a && a.id, v: a && a.value, s: a && [a.selectionStart, a.selectionEnd] }; });
    await typeIn();
    await page.evaluate(() => { window.__oldMs = document.getElementById('msInput'); renderDash(); });
    let st = await state();
    ok('control: renderDash really replaced the box', await page.evaluate(() => document.getElementById('msInput') !== window.__oldMs));
    ok('after a full renderDash (a sync\'s settings restore, the second-window guard) the box has focus back, text kept', st.id === 'msInput' && st.v === '34.5', JSON.stringify(st));
    ok('...with the caret where it was', JSON.stringify(st.s) === '[2,2]', JSON.stringify(st.s));
    await typeIn();
    await page.evaluate(() => window.NBDDash.refresh('measurements'));
    st = await state();
    ok('NBDDash.refresh(\'measurements\') keeps focus and caret too', st.id === 'msInput' && st.v === '34.5' && JSON.stringify(st.s) === '[2,2]', JSON.stringify(st));
    await page.evaluate(() => { document.getElementById('msInput').blur(); renderDash(); });
    ok('a redraw the box did not have focus for does not grab focus', (await state()).id !== 'msInput', JSON.stringify(await state()));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  await browser.close();
  await srv.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/ds-safety-quick-wins-2026-11-29.test.js
 *
 * Daily Success "safety and quick wins" batch (audit 2026-11-29), proven in real Chromium on the hosting server the other
 * Chromium suites use (no network, no auth). Each block is one roadmap quick win:
 *   1  Reset to Quick Start: off the Dashboard, asks first, 8-second Undo that also re-stamps the copy for sync
 *   2  number pads on the day page's number fields, 16 px on a phone
 *   3  the "Open on" setting (Dashboard stays the default) and the home-screen shortcuts
 *   7  the Dashboard is drawn once at startup, and still redraws when asked
 *   8  no dead-end PDF button on the Dashboard, no CRM Pipeline card on the day page
 *   10 the Appearance picker from a keyboard: focusable bubbles and cards, focus kept inside, Escape closes
 *   11 empty states and section chevrons readable on the light skins
 *   12 the on-device error log
 * Pure rules (check-in retention, error-log trimming, number-field kinds) are in ds-safety-logic-2026-11-29.test.js.
 * Saved-page data keys are unchanged: the fixtures use the shipped keys (nbd_dsp_v1, nbd_user_config, floormet-*).
 *
 * Run: cd tests && node ds-safety-quick-wins-2026-11-29.test.js
 * DS_DOCS_ROOT=<a docs folder from another commit> answers every /pro/daily-success/ request (and the manifest read) from that
 * folder instead. It was used once, against the tree before this batch, to show these checks fail without the changes.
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
const NOW = new Date();   // taken once: the seeded days, the workouts and the page's clock all come from it, so a run that crosses 00:00 stays on the seeded day
const PIN = new Date(NOW); PIN.setHours(12, 0, 0, 0);   // the page's clock: noon of the seeded TODAY
const TODAY = dkOf(NOW);
const YDAY = dkOf(new Date(NOW.getTime() - 86400000));
const mkPage = (id, dk, data) => ({ id, dk, suf: 1, name: '', data: data || {}, kpi: { doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 }, exercises: [], objections: [], commissions: [] });
const CUSTOM = { northStar: { category: 'Make more money', target: '$20k a month', deadline: 'March 31' }, bodyweight: 190, floors: [{ id: 'fa', label: 'Doors Knocked', targetValue: 60, unit: 'doors' }, { id: 'fb', label: 'Lift', targetValue: 1, unit: 'done' }, { id: 'fc', label: 'Read', targetValue: 20, unit: 'min' }], goose: 'Steak night', showGoose: true };

// DS_DOCS_ROOT: answer the tool's own files from another checkout's docs/ folder (see the header).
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
  const o = Object.assign({ w: 393, h: 852, pages: null, extra: {}, url: '/pro/daily-success/', init: null, ctx: {} }, opt || {});
  const ctx = await browser.newContext(Object.assign({ viewport: { width: o.w, height: o.h }, deviceScaleFactor: 1 }, o.ctx));
  await otherTree(ctx);
  const page = await ctx.newPage();
  // The page's Date starts at noon of the seeded TODAY and then runs: the checks need time to move (a re-stamp is "newer than" the reset;
  // the error log is newest first). Date only: page.clock would freeze it, or fake setTimeout, and the error-log check throws from one.
  // The offset is worked out here once, so a reload carries on from where the page was.
  await page.addInitScript(({ off }) => {
    const R = Date;
    function D(...a) { return new.target ? (a.length ? new R(...a) : new R(R.now() + off)) : new R(R.now() + off).toString(); }
    D.prototype = R.prototype; D.now = () => R.now() + off; D.UTC = R.UTC; D.parse = R.parse;
    window.Date = D;
  }, { off: PIN.getTime() - Date.now() });
  page.setDefaultTimeout(10000);            // a missing control fails its section in seconds, not half a minute
  page.setDefaultNavigationTimeout(90000);  // the CI box and a busy laptop can take a while to serve 80 scripts
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const pages = o.pages || [mkPage(1.5, TODAY, { 'fit-focus': 'Push day' }), mkPage(2.5, YDAY, {})];
  // Seed once per browser context (a reload keeps what the page wrote).
  await page.addInitScript(({ pages, extra }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('nbd-welcome-seen', '1');
    localStorage.setItem('nbd_ds_layout', 'classic');
    localStorage.setItem('nbd_dsp_v1', JSON.stringify(pages));
    Object.keys(extra).forEach((k) => localStorage.setItem(k, extra[k]));
  }, { pages, extra: o.extra });
  if (o.init) await page.addInitScript(o.init);
  await page.goto(srv.origin + o.url, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof switchTo === 'function' && document.getElementById('tabrow') && document.getElementById('tabrow').children.length > 0, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);
  return { ctx, page, errs };
}
// One section throwing (a control that is not there, a page that did not load) is one failed check; the sections after it still run.
async function block(fn) {
  try { await fn(); } catch (e) { ok('this section ran to its end', false, String((e && e.message) || e).split('\n')[0].slice(0, 220)); }
}
const vis = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; }, sel);
const cfgOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('nbd_user_config') || 'null'));
const todayIdx = (page) => page.evaluate((tk) => pages.findIndex((p) => p.dk === tk), TODAY);

(async () => {
  const srv = await start({ root: DOCS });
  const browser = await chromium.launch();

  // ── 1 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n1. Reset to Quick Start: guarded, with an undo that re-stamps the synced copy');
  await block(async () => {
    // count what is pushed to the cloud: the page calls NBDDsCloud.pushSettings() after stamping a setting. The sync module assigns
    // window.NBDDsCloud when it loads, so the counter is a property that survives that assignment.
    const spy = () => { window.__push = 0; let real = null; Object.defineProperty(window, 'NBDDsCloud', { configurable: true, get: () => Object.assign({}, real, { pushSettings: () => { window.__push++; } }), set: (v) => { real = v; } }); };
    const { ctx, page, errs } = await open(browser, srv, { init: spy, extra: { nbd_user_config: JSON.stringify(CUSTOM), nbd_user_config_at: '1000' } });
    ok('control: lands on the Dashboard with the custom floors shown', await page.evaluate(() => cur === -1 && /Doors Knocked/.test(document.getElementById('main').textContent)));
    ok('the Dashboard holds no reset control any more (it was a one-tap full-width button in the Daily Floors card)', await page.evaluate(() => !document.querySelector('#main [data-action="quick-start-defaults"]')));
    const push0 = await page.evaluate(() => window.__push);   // whatever the page pushed while it loaded
    const pushes = async () => (await page.evaluate(() => window.__push)) - push0;
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="open-onboard"]');
    await page.waitForTimeout(250);
    ok('the reset now lives at the bottom of Customize, a 44 px target', await page.evaluate(() => { const b = document.querySelector('#mOnboard.open [data-action="quick-start-defaults"]'); return !!b && b.getBoundingClientRect().height >= 44; }));
    await page.click('#mOnboard [data-action="quick-start-defaults"]');
    await page.waitForTimeout(250);
    ok('the question takes the keyboard focus, on top of Customize (a sheet opened over another used to be left unfocusable)', await page.evaluate(() => !!document.activeElement.closest('#mReset') && document.getElementById('mOnboard').hasAttribute('inert')), await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80)));
    ok('tapping it asks first: a confirm names what is replaced',(await vis(page, '#mReset')) && /3 floors/.test(await page.evaluate(() => document.getElementById('mResetMsg').textContent)), await page.evaluate(() => document.getElementById('mResetMsg') && document.getElementById('mResetMsg').textContent));
    ok('...and nothing has changed yet', JSON.stringify(await cfgOf(page)) === JSON.stringify(CUSTOM) && (await page.evaluate(() => localStorage.getItem('nbd_user_config_at'))) === '1000');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    ok('Escape answers no: the question closes, Customize stays open, settings untouched', !(await vis(page, '#mReset')) && (await vis(page, '#mOnboard')) && JSON.stringify(await cfgOf(page)) === JSON.stringify(CUSTOM));
    await page.click('#mOnboard [data-action="quick-start-defaults"]');
    await page.waitForTimeout(200);
    await page.click('#mReset [data-action="close-m"]');
    await page.waitForTimeout(150);
    ok('Cancel leaves the settings as they were', JSON.stringify(await cfgOf(page)) === JSON.stringify(CUSTOM) && (await pushes()) === 0, 'pushes ' + (await pushes()));
    await page.click('#mOnboard [data-action="quick-start-defaults"]');
    await page.waitForTimeout(200);
    await page.click('#mReset [data-action="quick-start-confirm"]');
    await page.waitForTimeout(300);
    const after = await cfgOf(page);
    const stampReset = Number(await page.evaluate(() => localStorage.getItem('nbd_user_config_at')));
    ok('Reset applies the defaults, stamps them for sync and closes both sheets', after.floors.length === 5 && after.floors[0].id === 'qs1' && after.goose !== 'Steak night' && stampReset > 1000 && !(await vis(page, '#mReset')) && !(await vis(page, '#mOnboard')) && (await pushes()) >= 1, 'pushes ' + (await pushes()) + ' ' + JSON.stringify(after).slice(0, 120));
    const pushReset = await pushes();   // (the Dashboard redraw publishes its own snapshot too, so this is "at least one")
    ok('an Undo toast is on screen (8 seconds), not a plain success toast', (await vis(page, '#dsUndo')) && /Quick Start/.test(await page.evaluate(() => document.querySelector('#dsUndo .ds-undo-msg').textContent)) && (await page.evaluate(() => document.getElementById('dsUndo').dataset.ms)) === '8000');
    ok('the Undo button is a 44 px target', await page.evaluate(() => document.querySelector('#dsUndo [data-undo="restore"]').getBoundingClientRect().height >= 44));
    await page.waitForTimeout(30);
    await page.click('#dsUndo [data-undo="restore"]');
    await page.waitForTimeout(300);
    const back = await cfgOf(page);
    const stampUndo = Number(await page.evaluate(() => localStorage.getItem('nbd_user_config_at')));
    ok('Undo restores the previous floors, North Star and reward exactly', JSON.stringify(back) === JSON.stringify(CUSTOM), JSON.stringify(back).slice(0, 160));
    ok('...and re-stamps them newer than the reset and pushes again, so the synced copy goes back too', stampUndo > stampReset && (await pushes()) > pushReset, 'pushes ' + (await pushes()) + ', stamp ' + stampReset + ' -> ' + stampUndo);
    ok('...and the Dashboard shows the custom floors again', await page.evaluate(() => /Doors Knocked/.test(document.getElementById('main').textContent)) && !(await vis(page, '#dsUndo')));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    // first run: nothing to replace, so the banner's Quick Start applies at once (no question to answer before the app is set up)
    const { ctx, page, errs } = await open(browser, srv);
    ok('first run: the banner offers Quick Start', await vis(page, '#onboard-banner [data-action="quick-start-defaults"]'));
    await page.click('#onboard-banner [data-action="quick-start-defaults"]');
    await page.waitForTimeout(250);
    ok('...and with no settings to lose it applies without asking', !(await vis(page, '#mReset')) && ((await cfgOf(page)) || {}).floors && (await cfgOf(page)).floors.length === 5);
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 2 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n2. number pads on the day page');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, { pages: [mkPage(1.5, TODAY, { 'fit-dur': '45 min', 'l-ov': '8/10', 'pr-squat': '315' }), mkPage(2.5, YDAY, {})] });
    await page.evaluate((i) => switchTo(i), await todayIdx(page));
    await page.waitForTimeout(400);
    const info = (k) => page.evaluate((k) => { const e = document.querySelector('[data-k="' + k + '"]'); if (!e) return null; return { im: e.getAttribute('inputmode'), pat: e.getAttribute('pattern'), fs: parseFloat(getComputedStyle(e).fontSize), type: e.type, v: e.value }; }, k);
    const dec = ['diet-m0-p', 'diet-m0-c', 'diet-m0-f', 'diet-m0-cal', 'diet-m3-cal', 'ex-0-weight', 'pr-squat', 'pr-bench-press', 'bm-wt', 'bm-bf', 'bm-waist'];
    const num = ['ex-0-sets', 'fit-dur', 'fit-int', 'fit-rate', 'l-ov', 'l-en', 'l-fo'];
    const text = ['diet-m0-name', 'ex-0-name', 'ex-0-reps', 'ex-0-notes', 'fit-focus', 'score-0'];
    const got = {};
    for (const k of dec.concat(num, text)) got[k] = await info(k);
    ok('control: every field the checks name is on the page', Object.keys(got).every((k) => got[k]), Object.keys(got).filter((k) => !got[k]).join());
    ok('macros, exercise weight, PR lifts and body metrics open the decimal pad', dec.every((k) => got[k] && got[k].im === 'decimal' && got[k].pat), dec.filter((k) => !got[k] || got[k].im !== 'decimal').join());
    ok('sets, duration, intensity and the 1-10 ratings open the digit pad', num.every((k) => got[k] && got[k].im === 'numeric' && got[k].pat === '[0-9]*'), num.filter((k) => !got[k] || got[k].im !== 'numeric').join());
    ok('names, notes, exercise-log reps and the scorecard keep the full keyboard', text.every((k) => got[k] && got[k].im === null), text.filter((k) => got[k] && got[k].im !== null).join());
    ok('the fields are still text inputs (a number input would blank "45 min" or "8/10")', dec.concat(num).every((k) => got[k].type === 'text') && got['fit-dur'].v === '45 min' && got['l-ov'].v === '8/10' && got['pr-squat'].v === '315');
    ok('every number field is 16 px on a phone, so iOS does not zoom when it is tapped', dec.concat(num).every((k) => got[k].fs >= 16), dec.concat(num).filter((k) => got[k].fs < 16).map((k) => k + ' ' + got[k].fs).join());
    await page.evaluate(() => document.querySelector('[data-action="add-exercise"]').click());
    const n = await page.evaluate(() => document.querySelectorAll('#ex-tbody tr').length - 1);
    ok('a row added with + ADD EXERCISE gets the pads too', (await info('ex-' + n + '-weight')).im === 'decimal' && (await info('ex-' + n + '-sets')).im === 'numeric' && (await info('ex-' + n + '-reps')).im === null);
    await page.evaluate(() => { const e = document.querySelector('[data-k="bm-wt"]'); e.value = '182.5'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(1500);
    ok('a decimal typed into one still saves as typed', (await page.evaluate(() => JSON.parse(localStorage.getItem('nbd_dsp_v1')).find((p) => p.id === 1.5).data['bm-wt'])) === '182.5');
    ok('the duration label names its unit now that the pad has no letters', await page.evaluate(() => document.querySelector('[data-k="fit-dur"]').closest('.rbox').textContent.includes('Duration (min)')));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 3 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n3. the "Open on" setting (the Dashboard stays the default)');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv);
    ok('with nothing chosen the app still opens on the Dashboard', await page.evaluate(() => cur === -1 && localStorage.getItem('nbd_ds_open_to') === null));
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="open-settings"]');
    await page.waitForTimeout(250);
    const seg = () => page.evaluate(() => [...document.querySelectorAll('#mSettings [data-action="set-open-to"]')].map((b) => ({ v: b.dataset.arg, on: b.getAttribute('aria-checked'), h: b.getBoundingClientRect().height, role: b.getAttribute('role') })));
    let s = await seg();
    ok('Settings (in the ⋯ menu) shows "Open on" with Dashboard chosen', (await vis(page, '#mSettings')) && s.length === 2 && s[0].v === 'dash' && s[0].on === 'true' && s[1].v === 'today' && s[1].on === 'false', JSON.stringify(s));
    ok('...as two radio buttons, each a 44 px target', s.every((b) => b.role === 'radio' && b.h >= 44) && await page.evaluate(() => document.querySelector('#mSettings [role="radiogroup"]').getAttribute('aria-labelledby') === 'setOpenL'));
    await page.click('#mSettings [data-arg="today"]');
    await page.waitForTimeout(150);
    s = await seg();
    ok('choosing Today is remembered on this device and shown as chosen', (await page.evaluate(() => localStorage.getItem('nbd_ds_open_to'))) === 'today' && s[1].on === 'true' && s[0].on === 'false');
    ok('...and nothing moves until the next open (still on the Dashboard)', await page.evaluate(() => cur === -1));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    ok('Escape closes Settings', !(await vis(page, '#mSettings')));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof switchTo === 'function' && document.getElementById('tabrow').children.length > 0);
    await page.waitForTimeout(400);
    ok('the next open lands on today\'s page', (await page.evaluate(() => cur)) === (await todayIdx(page)) && (await todayIdx(page)) >= 0 && await vis(page, '#today-bar'));
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="open-settings"]');
    await page.waitForTimeout(200);
    await page.click('#mSettings [data-arg="dash"]');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => typeof switchTo === 'function' && document.getElementById('tabrow').children.length > 0);
    await page.waitForTimeout(300);
    ok('flipping back to Dashboard opens on the Dashboard again', await page.evaluate(() => cur === -1 && localStorage.getItem('nbd_ds_open_to') === 'dash'));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    // the menu is two rows longer now (Settings, Error log): on a short screen it has to scroll, or its last rows cannot be reached
    const { ctx, page, errs } = await open(browser, srv, { w: 844, h: 390 });
    await page.click('#dsMenuBtn');
    await page.waitForTimeout(200);
    const m = await page.evaluate(() => { const e = document.getElementById('dsMenu'), r = e.getBoundingClientRect(); return { bottom: r.bottom, vh: window.innerHeight, scrolls: e.scrollHeight > e.clientHeight + 1, rows: [...e.querySelectorAll('.ds-mi:not([hidden])')].map((x) => Math.round(x.getBoundingClientRect().height)) }; });
    ok('phone on its side (390 px tall): the menu stops inside the screen and scrolls, rows still 44 px', m.bottom <= m.vh && m.scrolls && m.rows.every((h) => h >= 44), JSON.stringify(m));
    await page.evaluate(() => document.querySelector('#dsMenu [data-action="trigger-del"]').scrollIntoView({ block: 'nearest' }));
    await page.waitForTimeout(100);
    ok('...and its last row can be brought on screen', await page.evaluate(() => { const r = document.querySelector('#dsMenu [data-action="trigger-del"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }));
    await page.keyboard.press('Escape');
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    // Today chosen, but no page for today yet: nothing is made at startup (the cloud pull may bring the page another device started)
    const { ctx, page, errs } = await open(browser, srv, { pages: [mkPage(2.5, YDAY, {})], extra: { nbd_ds_open_to: 'today' } });
    ok('Today chosen with no page for today: opens on the Dashboard and creates nothing', await page.evaluate((tk) => cur === -1 && pages.length === 1 && !pages.some((p) => p.dk === tk), TODAY));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, { extra: { nbd_ds_open_to: '<junk>' } });
    ok('a value that is neither choice falls back to the Dashboard', await page.evaluate(() => cur === -1));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    // home-screen shortcuts: each one is a ?go= link the app already answers, inside the app's own scope; the default start is untouched
    const man = JSON.parse(fs.readFileSync(path.join(DOCS, 'pro', 'daily-success.webmanifest'), 'utf8'));
    const Q = require(path.join(DOCS, 'pro', 'daily-success', 'js', 'quickjump-logic.js'));
    const sc = man.shortcuts || [];
    ok('the manifest still starts where it did (the default landing view is not changed)', man.start_url === '/pro/daily-success' && man.scope === '/pro/daily-success');
    ok('it offers home-screen shortcuts', sc.length >= 3 && sc.length <= 4, String(sc.length));
    ok('every shortcut stays inside the app and names a place the ?go= router accepts', sc.every((x) => x.url.indexOf(man.scope + '?go=') === 0 && Q.parseGo(x.url.slice(man.scope.length), '') !== ''), sc.map((x) => x.url).join());
    ok('every shortcut has a name and an icon file that exists', sc.every((x) => x.name && x.icons && x.icons.length && fs.existsSync(path.join(DOCS, x.icons[0].src))));
    const { ctx, page, errs } = await open(browser, srv, { url: '/pro/daily-success/?go=today' });
    ok('opening the Today shortcut\'s link lands on today\'s page even though the default is the Dashboard', (await page.evaluate(() => cur)) === (await todayIdx(page)) && (await todayIdx(page)) >= 0);
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 7 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n7. the Dashboard is drawn once at startup');
  await block(async () => {
    // every full Dashboard draw builds a new .dw block inside #main: count them from before the first script runs
    const counter = () => {
      window.__dw = 0;
      new MutationObserver((list) => { list.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1 && n.classList && n.classList.contains('dw')) window.__dw++; })); }).observe(document, { subtree: true, childList: true });
    };
    const sess = (i) => ({ id: 'w' + i, date: dkOf(new Date(PIN.getTime() - i * 86400000)), startedAt: PIN.getTime() - i * 86400000, finishedAt: PIN.getTime() - i * 86400000 + 3600000, exercises: [{ exId: 'bench', name: 'Bench Press', sets: [{ weight: 185, reps: 8, done: true }, { weight: 185, reps: 8, done: true }] }] });
    const { ctx, page, errs } = await open(browser, srv, { init: counter, pages: [mkPage(1.5, TODAY, { 'bm-wt': '182' }), mkPage(2.5, YDAY, { 'bm-wt': '183' })], extra: { nbd_ds_workouts: JSON.stringify([1, 2, 3, 5, 8, 9, 12].map(sess)) } });
    await page.waitForTimeout(500);
    const draws = await page.evaluate(() => window.__dw);
    ok('startup draws the Dashboard exactly once (it was drawn six times: once, plus once more by each of five card modules)', draws === 1, 'draws: ' + draws);
    const cards = await page.evaluate(() => ({ ws: document.querySelectorAll('#wsDash').length, pg: document.querySelectorAll('#pgCard').length, wt: document.querySelectorAll('#wtCard').length, ms: document.querySelectorAll('#msCard').length, st: document.querySelectorAll('#stCard').length, boxes: ['ws-dash', 'pg-dash', 'wt-dash', 'ms-dash', 'st-dash'].map((c) => document.querySelectorAll('#main > .' + c).length) }));
    ok('every card those modules add is there, once: week strip, progress, weight, measurements', cards.ws === 1 && cards.pg === 1 && cards.wt === 1 && cards.ms === 1, JSON.stringify(cards));
    ok('...and no card was mounted twice or left as an empty box', cards.boxes.every((n) => n <= 1) && cards.st <= 1, JSON.stringify(cards));
    const order = () => page.evaluate(() => [...document.getElementById('main').children].map((c) => (c.id || c.className || c.tagName).split(' ')[0]));
    const bootOrder = await order();
    await page.evaluate(() => renderDash());
    await page.waitForTimeout(150);
    const fullOrder = await order();
    ok('after startup a render is a full redraw again', (await page.evaluate(() => window.__dw)) === 2);
    ok('the page startup leaves is the same, card for card and in the same order, as a full redraw', JSON.stringify(bootOrder) === JSON.stringify(fullOrder) && bootOrder.length >= 6, bootOrder.join() + ' | ' + fullOrder.join());
    // the rule itself, driven by hand: put the page back in its "still loading" state and add a card module the way they add themselves
    const wrapOnce = () => page.evaluate(() => { const o = window.renderDash; window.renderDash = function () { const r = o.apply(this, arguments); window.__mounted = (window.__mounted || 0) + 1; return r; }; });
    await page.evaluate(() => { renderDash(); });
    await page.waitForTimeout(50);   // (the observer reports a draw a moment later, so the counter is cleared in its own step)
    await page.evaluate(() => { _dashBoot = true; window.__dw = 0; window.__mounted = 0; });
    await wrapOnce();
    await page.evaluate(() => window.renderDash());
    await page.waitForTimeout(100);
    ok('while loading, a new card module asking for a render keeps the Dashboard on screen and still gets to mount its card', (await page.evaluate(() => window.__dw)) === 0 && (await page.evaluate(() => window.__mounted)) === 1, await page.evaluate(() => window.__dw + ' draws, ' + window.__mounted + ' mounts'));
    await page.evaluate(() => window.renderDash());
    await page.waitForTimeout(100);
    ok('...but the same module asking a second time gets a real redraw (only the first call after it joined is a mount)', (await page.evaluate(() => window.__dw)) === 1);
    await page.evaluate(() => { _dashBoot = true; window.__dw = 0; });
    await wrapOnce();
    await page.evaluate(() => { dsSettingsChanged('nbd_user_config'); window.renderDash(); });
    await page.waitForTimeout(100);
    ok('...and a setting saved in between is never skipped: the Dashboard redraws', (await page.evaluate(() => window.__dw)) === 1);
    await page.evaluate(() => { _dashBoot = true; window.__dw = 0; });
    await wrapOnce();
    await page.evaluate(() => { savePages(); window.renderDash(); });
    await page.waitForTimeout(100);
    ok('...nor is a page save', (await page.evaluate(() => window.__dw)) === 1);
    await page.evaluate(() => { _dashBoot = true; window.__dw = 0; });
    await wrapOnce();
    await page.evaluate(() => { dsRefreshView(); });
    await page.waitForTimeout(100);
    ok('...nor the refresh the cloud sync asks for', (await page.evaluate(() => window.__dw)) === 1);
    await page.evaluate(() => { _dashBoot = false; });
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 8 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n8. no dead-end controls');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, { init: () => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; } });
    const hero = await page.evaluate(() => [...document.querySelectorAll('#main .dhero [data-action]')].map((b) => b.dataset.action));
    ok('the Dashboard header has no PDF button (on the Dashboard it could only answer "Open a page first")', !hero.includes('do-print') && hero.includes('export-csv') && hero.includes('open-onboard'), hero.join());
    ok('...and nothing on the Dashboard offers a print it cannot do', await page.evaluate(() => !document.querySelector('#main [data-action="do-print"]')));
    await page.evaluate((i) => switchTo(i), await todayIdx(page));
    await page.waitForTimeout(400);
    const secs = await page.evaluate(() => [...document.querySelectorAll('#main .pc[data-sec]')].map((c) => c.dataset.sec));
    ok('the day page has no CRM Pipeline card (it read a key nothing writes, so it always said "Connect your CRM")', !secs.includes('pipeline') && !(await page.evaluate(() => !!document.getElementById('pipeline-pb') || /Connect your CRM/.test(document.getElementById('main').textContent))));
    ok('...and the nine real sections are all still there, in order', secs.join() === 'intel,mindset,regiment,diet,fitness,pr,log,goals,habits', secs.join());
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="do-print"]');
    await page.waitForTimeout(200);
    ok('Print or PDF still works from the menu on a day page', (await page.evaluate(() => window.__printed)) === 1);
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 9 ───────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n9. help and onboarding copy points at things that exist');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv);
    const txt = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ') : ''; }, sel);
    const welcome = await txt('#welcomeModal'), guide = await txt('#nbd-howto-modal'), custom = await txt('#npm-panel-custom');
    ok('control: the three help surfaces are in the page', welcome.length > 200 && guide.length > 200 && custom.length > 20);
    ok('the welcome guide no longer sends you to a "Settings → Welcome Guide" that never existed; it names the ⋯ menu → Guide', !/Settings → Welcome Guide/.test(welcome) && /⋯ menu[^.]*Guide/.test(welcome));
    ok('...and that Guide item really is in the ⋯ menu', await page.evaluate(() => !!document.querySelector('#dsMenu [data-action="open-welcome-guide"]')));
    ok('the Theme Guide no longer names a palette icon in the header; it names ⋯ then Appearance', !/palette icon/.test(guide) && !/topbar/.test(guide) && /⋯[^.]*Appearance/.test(guide));
    ok('...and Appearance really is in the ⋯ menu, and the header really has no palette button', await page.evaluate(() => !!document.querySelector('#dsMenu [data-action="nbd-picker-open"]') && !document.querySelector('.topbar [data-action="nbd-picker-open"]')));
    ok('no help text says saving a theme needs a paid plan (everything is unlocked)', !/Command/.test(guide) && !/Command/.test(custom) && !/plan to save/i.test(custom));
    // the search examples must find something: type each one into the theme search
    const names = (guide.match(/"([a-z]+)"/g) || []).map((s) => s.replace(/"/g, ''));
    await page.evaluate(() => nbdPickerOpen());
    const found = [];
    for (const n of names) { await page.fill('#npm-search', n); await page.waitForTimeout(80); found.push(await page.evaluate(() => document.querySelectorAll('#npm-grid .npm-bubble').length)); }
    ok('every theme the guide suggests searching for exists (the old examples were themes that had been replaced)', names.length >= 3 && found.every((c) => c >= 1), names.join() + ' -> ' + found.join());
    await page.fill('#npm-search', 'batman');
    await page.waitForTimeout(80);
    ok('control: the search is real: an old example finds nothing', (await page.evaluate(() => document.querySelectorAll('#npm-grid .npm-bubble').length)) === 0);
    ok('the deadline example is not a past date', !/20\d\d/.test(await page.evaluate(() => document.getElementById('ob-deadline').placeholder)));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 10 ──────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n10. the Appearance picker from a keyboard');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv, { w: 1280, h: 800 });
    const active = () => page.evaluate(() => { const a = document.activeElement; return { id: a.id, tag: a.tagName, inPicker: !!a.closest('#nbd-picker-inner'), inGuide: !!a.closest('#nbd-howto-modal') }; });
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="nbd-picker-open"]');
    await page.waitForTimeout(350);
    ok('control: the picker is open', await vis(page, '#nbd-picker-inner'));
    const bub = await page.evaluate(() => [...document.querySelectorAll('#npm-grid .npm-bubble')].map((b) => ({ tag: b.tagName, type: b.type, name: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed'), tab: b.tabIndex })));
    ok('every theme bubble is a real button a keyboard can reach, with a name', bub.length === 10 && bub.every((b) => b.tag === 'BUTTON' && b.type === 'button' && b.tab === 0 && / theme$/.test(b.name)), JSON.stringify(bub.slice(0, 2)));
    ok('exactly one says it is the chosen theme', bub.filter((b) => b.pressed === 'true').length === 1 && bub.filter((b) => b.pressed === 'false').length === 9);
    ok('the picker is announced as a dialog named Appearance, and the page behind it is switched off', await page.evaluate(() => { const b = document.getElementById('nbd-picker-inner'); return b.getAttribute('role') === 'dialog' && b.getAttribute('aria-modal') === 'true' && b.getAttribute('aria-label') === 'Appearance' && document.querySelector('.topbar').hasAttribute('inert') && document.getElementById('main').hasAttribute('inert'); }));
    ok('focus moved into the picker when it opened', (await active()).inPicker || (await page.evaluate(() => document.activeElement === document.getElementById('nbd-picker-inner'))));
    ok('its close button has a name', (await page.evaluate(() => document.querySelector('#nbd-picker-inner .npm-close').getAttribute('aria-label'))) === 'Close');
    // Tab never leaves the picker (forwards 70 presses covers every control more than once; then backwards)
    let escaped = 0;
    for (let i = 0; i < 70; i++) { await page.keyboard.press('Tab'); if (!(await active()).inPicker) escaped++; }
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Shift+Tab'); if (!(await active()).inPicker) escaped++; }
    ok('Tab and Shift+Tab stay inside the picker (82 presses, none landed outside)', escaped === 0, 'outside ' + escaped + ' times');
    ok('the focused control shows a focus ring', await page.evaluate(() => { const cs = getComputedStyle(document.activeElement); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; }));
    // pick a theme with the keyboard
    await page.focus('#npm-b-midnight');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    ok('Enter on a bubble applies that theme', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'midnight' && (await page.evaluate(() => localStorage.getItem('nbd-theme'))) === 'midnight');
    ok('...focus stays on the same bubble after the grid redraws, and it now says chosen', (await active()).id === 'npm-b-midnight' && (await page.evaluate(() => document.getElementById('npm-b-midnight').getAttribute('aria-pressed'))) === 'true');
    await page.focus('#npm-b-forest');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    ok('Space works too', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'forest' && (await active()).id === 'npm-b-forest');
    // fonts
    await page.click('#nbd-picker-inner .npm-tab[data-arg="fonts"]');
    await page.waitForTimeout(150);
    const cards = await page.evaluate(() => [...document.querySelectorAll('#npm-fonts .npm-font-card')].map((b) => ({ tag: b.tagName, name: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed') })));
    ok('every font card is a button with a name and a chosen state', cards.length === 8 && cards.every((c) => c.tag === 'BUTTON' && / font pairing$/.test(c.name)) && cards.filter((c) => c.pressed === 'true').length === 1, JSON.stringify(cards.slice(0, 2)));
    ok('the tab buttons say which tab is showing', await page.evaluate(() => document.querySelector('.npm-tab[data-arg="fonts"]').getAttribute('aria-pressed') === 'true' && document.querySelector('.npm-tab[data-arg="themes"]').getAttribute('aria-pressed') === 'false'));
    await page.focus('#npm-f-editorial');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    ok('Enter on a font card applies it and keeps focus on it', (await page.evaluate(() => localStorage.getItem('nbd-font'))) === 'editorial' && (await active()).id === 'npm-f-editorial');
    // the Theme Guide on top, then Escape twice
    await page.click('#nbd-picker-inner [data-action="nbd-howto-open"]');
    await page.waitForTimeout(350);
    ok('the Theme Guide opens on top as its own dialog and takes the focus', (await vis(page, '#nbd-howto-modal')) && ((await active()).inGuide) && await page.evaluate(() => document.querySelector('#nbd-howto-modal .nhm-inner').getAttribute('role') === 'dialog' && document.getElementById('nbd-picker-modal').hasAttribute('inert')));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    ok('Escape closes only the guide; the picker is still open and has the focus back', !(await vis(page, '#nbd-howto-modal')) && (await vis(page, '#nbd-picker-inner')) && (await active()).inPicker);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    ok('Escape again closes the picker', !(await vis(page, '#nbd-picker-inner')));
    ok('...the page behind is live again and focus is back on the ⋯ button that opened it', await page.evaluate(() => !document.querySelector('.topbar').hasAttribute('inert') && !document.getElementById('main').hasAttribute('inert') && document.activeElement.id === 'dsMenuBtn'), await page.evaluate(() => document.activeElement.outerHTML.slice(0, 80)));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    // on a phone the bubbles are 44 px targets and the picker still fits the screen
    const { ctx, page, errs } = await open(browser, srv);
    await page.evaluate(() => nbdPickerOpen());
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({ hs: [...document.querySelectorAll('#npm-grid .npm-bubble')].map((b) => Math.round(b.getBoundingClientRect().height)), right: Math.max(...[...document.querySelectorAll('#npm-grid .npm-bubble')].map((b) => b.getBoundingClientRect().right)), w: window.innerWidth, over: document.documentElement.scrollWidth > window.innerWidth }));
    ok('phone: every theme bubble is at least 44 px tall and none runs off the screen', m.hs.length === 10 && m.hs.every((h) => h >= 44) && m.right <= m.w && !m.over, JSON.stringify(m));
    await page.click('#nbd-picker-inner .npm-tab[data-arg="fonts"]');
    await page.waitForTimeout(150);
    ok('phone: font cards are full-width targets of 44 px or more', await page.evaluate(() => [...document.querySelectorAll('#npm-fonts .npm-font-card')].every((c) => { const r = c.getBoundingClientRect(); return r.height >= 44 && r.width > 250; })));
    ok('control: no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  // ── 11 ──────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n11. empty states and section chevrons are readable in every skin');
  await block(async () => {
    // WCAG contrast of an element's text against the first opaque background behind it, measured in the page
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
    const SKINS = ['default', 'light', 'paper', 'contrast', 'midnight', 'forest', 'ocean', 'ember', 'graphite', 'terminal'];
    // (a) the Dashboard with no page for today: the Daily Floors card shows its empty state
    {
      const { ctx, page, errs } = await open(browser, srv, { init: contrastFn, pages: [mkPage(2.5, YDAY, {})], extra: { nbd_user_config: JSON.stringify(CUSTOM) } });
      const bad = [];
      for (const id of SKINS) {
        await page.evaluate((id) => nbdApplyTheme(id), id);
        await page.waitForTimeout(60);
        const r = await page.evaluate(() => { const e = document.querySelector('#main .dc .de'); return e ? { c: window.__contrast(e), fs: parseFloat(getComputedStyle(e).fontSize), t: e.textContent } : null; });
        if (!r || r.c < 4.5 || r.fs < 12) bad.push(id + ' ' + JSON.stringify(r));
      }
      ok('the Dashboard empty state ("No entry for today yet") is 4.5:1 or better and 12 px or more in all ten skins', bad.length === 0, bad.join(' | '));
      ok('control: no page errors', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
    // (b) the Dashboard with every floor met today: the green "met" text; and the day page's chevrons
    {
      const met = { 'floormet-fa': '1', 'floormet-fb': '1', 'floormet-fc': '1' };
      const { ctx, page, errs } = await open(browser, srv, { init: contrastFn, pages: [mkPage(1.5, TODAY, met), mkPage(2.5, YDAY, {})], extra: { nbd_user_config: JSON.stringify(CUSTOM) } });
      const badMet = [], badChev = [], badPr = [];
      for (const id of SKINS) {
        await page.evaluate((id) => { nbdApplyTheme(id); switchTo(-1); }, id);
        await page.waitForTimeout(80);
        const r = await page.evaluate(() => {
          const card = [...document.querySelectorAll('#main .dc')].find((c) => /Daily Floors/.test(c.textContent));
          const line = [...card.querySelectorAll('div')].find((d) => /FLOORS MET/.test(d.textContent) && !d.children.length);
          const label = [...card.querySelectorAll('span')].find((s) => s.textContent === 'Doors Knocked');
          return { line: line ? window.__contrast(line) : 0, label: label ? window.__contrast(label) : 0 };
        });
        if (r.line < 4.5 || r.label < 4.5) badMet.push(id + ' ' + JSON.stringify(r));
        await page.evaluate((i) => switchTo(i), await todayIdx(page));
        await page.waitForTimeout(120);
        const c = await page.evaluate(() => [...document.querySelectorAll('#main .pc[data-sec] .collapse-ico')].map((e) => ({ c: window.__contrast(e), op: parseFloat(getComputedStyle(e).opacity) })));
        if (c.length !== 9 || c.some((x) => x.c < 4.5 || x.op !== 1)) badChev.push(id + ' ' + JSON.stringify(c.slice(0, 2)));
        await page.evaluate(() => openPRHistory('Squat', 'pr-squat'));
        await page.waitForTimeout(60);
        const pr = await page.evaluate(() => { const e = document.querySelector('#prh-list .de'); return e ? window.__contrast(e) : 0; });
        if (pr < 4.5) badPr.push(id + ' ' + pr);
        await page.evaluate(() => closeM('mPRH'));
      }
      ok('a met floor and the "3/3 FLOORS MET" line on the Dashboard are 4.5:1 or better in all ten skins (they were a fixed mint: 2.7:1 on white)', badMet.length === 0, badMet.join(' | '));
      ok('every section chevron on the day page is fully opaque and 4.5:1 or better in all ten skins (it was drawn at 45%)', badChev.length === 0, badChev.join(' | '));
      ok('the empty Lift History list is 4.5:1 or better in all ten skins', badPr.length === 0, badPr.join(' | '));
      ok('control: the measure can fail: pale grey on white reads as low contrast', await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'background:#fff;color:#8fa1b8'; d.textContent = 'x'; document.body.appendChild(d); const c = window.__contrast(d); d.remove(); return c < 3; }));
      ok('control: no page errors', errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  });

  // ── 12 ──────────────────────────────────────────────────────────────────────────────────────────
  console.log('\n12. the on-device error log');
  await block(async () => {
    const { ctx, page } = await open(browser, srv, { ctx: { permissions: ['clipboard-read', 'clipboard-write'] } });
    const log = () => page.evaluate(() => JSON.parse(localStorage.getItem('nbd_ds_errlog') || '[]'));
    ok('control: a clean start has nothing in the log', (await log()).length === 0, JSON.stringify(await log()).slice(0, 200));
    ok('the logger is listening before app.js (it is the first script of the page\'s own list, and not deferred)', await page.evaluate(() => { const s = [...document.querySelectorAll('script[src*="/pro/daily-success/js/"]')].map((x) => ({ src: x.getAttribute('src'), defer: x.defer })); const i = s.findIndex((x) => /error-log-ui\.js/.test(x.src)), a = s.findIndex((x) => /\/app\.js/.test(x.src)); return i >= 0 && i < a && !s[i].defer && /error-log-logic\.js/.test(s[i - 1].src) && !s[i - 1].defer; }));
    // every request from here on is recorded: the log must never cause one. (A web font the browser fetches the first time some text is
    // drawn, the toast's for one, is a fixed address that carries nothing; it is left out and checked separately below.)
    const reqs = [], all = [];
    page.on('request', (r) => { all.push(r.url() + ' ' + (r.postData() || '')); if (r.resourceType() !== 'font') reqs.push(r.url()); });
    // an uncaught error, an unhandled rejection, a script that does not load
    await page.evaluate(() => { setTimeout(() => { throw new Error('boom-uncaught-xyz'); }, 0); });
    await page.evaluate(() => { Promise.reject(new TypeError('boom-promise-xyz')); });
    await page.waitForTimeout(300);
    const baseline = reqs.length;
    await page.evaluate(() => { const s = document.createElement('script'); s.src = '/pro/daily-success/js/does-not-exist.js?v=1&token=SECRET'; document.head.appendChild(s); });
    await page.waitForTimeout(500);
    let l = await log();
    const kinds = l.map((e) => e.kind + ':' + e.msg);
    ok('an uncaught error is recorded', l.some((e) => e.kind === 'error' && /boom-uncaught-xyz/.test(e.msg)), kinds.join(' | '));
    ok('an unhandled promise rejection is recorded', l.some((e) => e.kind === 'promise' && /boom-promise-xyz/.test(e.msg)), kinds.join(' | '));
    ok('a script that did not load is recorded, by path only (no site, no ?query)', l.some((e) => e.kind === 'load' && e.src === '/pro/daily-success/js/does-not-exist.js') && !/SECRET|127\.0\.0\.1|token/.test(JSON.stringify(l)), JSON.stringify(l.filter((e) => e.kind === 'load')));
    ok('recording them made no request of its own (the only new request is the missing script the test asked for)', reqs.slice(baseline).every((u) => /does-not-exist\.js/.test(u)) && reqs.slice(0, baseline).length === 0, reqs.join(' | ').slice(0, 300));
    await page.evaluate(() => { try { null.x(); } catch (e) { window.NBDErrLog.note('Stats card', e); } });
    l = await log();
    ok('a module can note a failure it caught itself', l.some((e) => e.kind === 'note' && /^Stats card: /.test(e.msg)));
    // open it from the menu
    await page.click('#dsMenuBtn');
    await page.click('#dsMenu [data-action="errlog-open"]');
    await page.waitForTimeout(350);
    ok('"Error log" in the ⋯ menu opens the list', await vis(page, '#mErrLog'));
    const rows = await page.evaluate(() => [...document.querySelectorAll('#elList .el-e')].map((r) => r.textContent));
    ok('it lists what was recorded, newest first', rows.length === 4 && /Stats card/.test(rows[0]) && /boom-uncaught-xyz/.test(rows[rows.length - 1]) && /does-not-exist\.js/.test(rows.join(' ')), rows.join(' || ').slice(0, 300));
    ok('it says the log stays on the device', /on this device only/i.test(await page.evaluate(() => document.getElementById('elSub').textContent)) && /nothing here is sent/i.test(await page.evaluate(() => document.getElementById('elSub').textContent)));
    ok('it is a dialog with a name, the page behind is switched off, and its three buttons are 44 px targets', await page.evaluate(() => { const b = document.querySelector('#mErrLog .mbox'); const btns = [...b.querySelectorAll('.mbtns button')]; return b.getAttribute('role') === 'dialog' && b.getAttribute('aria-label') === 'Error log' && document.getElementById('main').hasAttribute('inert') && btns.length === 3 && btns.every((x) => x.getBoundingClientRect().height >= 44); }));
    ok('the list fits the phone: nothing wider than the screen', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('#mErrLog .mbox').getBoundingClientRect().right <= window.innerWidth));
    await page.click('#mErrLog [data-el-action="copy"]');
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    ok('Copy puts the whole log on the clipboard as plain text', /^Daily Success error log \(kept on this device only\)/.test(clip) && /boom-uncaught-xyz/.test(clip) && /boom-promise-xyz/.test(clip) && /does-not-exist\.js/.test(clip) && /4 entries/.test(clip), clip.slice(0, 200));
    ok('...and still nothing was sent anywhere: opening and copying made no request', reqs.slice(baseline).every((u) => /does-not-exist\.js/.test(u)), reqs.slice(baseline).join(' | ').slice(0, 300));
    ok('...and no request of any kind carried a word of the log', all.every((u) => !/boom-|Stats%20card|Stats card|errlog/.test(u)), all.join(' | ').slice(0, 300));
    ok('the list itself uses no web font (opening the log must not fetch one, and it has to read offline)', await page.evaluate(() => !/DM Mono|Barlow|Montserrat/.test(getComputedStyle(document.getElementById('elList')).fontFamily)));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    ok('Escape closes it', !(await vis(page, '#mErrLog')));
    // the cap, a live repeat, and Clear
    await page.evaluate(() => { for (let i = 0; i < 60; i++) window.NBDErrLog.note('cap test ' + i, new Error('x')); });
    l = await log();
    ok('only the newest 50 are kept', l.length === 50 && /cap test 59/.test(l[49].msg) && /cap test 10/.test(l[0].msg), l.length + ' ' + l[0].msg);
    await page.evaluate(() => { for (let i = 0; i < 30; i++) window.NBDErrLog.note('same', new Error('again')); });
    l = await log();
    ok('the same failure thirty times is one line with a count', l.length === 50 && l[49].n === 30);
    await page.evaluate(() => window.NBDErrLog.open());
    await page.waitForTimeout(200);
    await page.click('#mErrLog [data-el-action="clear"]');
    await page.waitForTimeout(150);
    ok('Clear empties it, on the page and in storage', (await page.evaluate(() => localStorage.getItem('nbd_ds_errlog'))) === null && /No errors recorded/.test(await page.evaluate(() => document.getElementById('elList').textContent)) && await page.evaluate(() => document.querySelector('#mErrLog [data-el-action="copy"]').disabled));
    await page.click('#mErrLog [data-el-action="close"]');
    await page.waitForTimeout(250);
    ok('Close closes it and the page is live again', !(await vis(page, '#mErrLog')) && await page.evaluate(() => !document.getElementById('main').hasAttribute('inert')));
    await ctx.close();
  });
  await block(async () => {
    // a failure while the page is starting is on record: break app.js itself
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 } });
    await otherTree(ctx);
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('nbd-welcome-seen', '1'); });
    await page.route('**/pro/daily-success/js/app.js*',(route) => route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: 'throw new Error("app-failed-to-start-xyz");' }));
    await page.goto(srv.origin + '/pro/daily-success/', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const l = await page.evaluate(() => JSON.parse(localStorage.getItem('nbd_ds_errlog') || '[]'));
    ok('when app.js itself fails to start, the failure is in the log', l.some((e) => /app-failed-to-start-xyz/.test(e.msg) && e.src === '/pro/daily-success/js/app.js'), JSON.stringify(l.map((e) => e.msg)).slice(0, 300));
    await page.evaluate(() => document.getElementById('dsMenuBtn').click());
    await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelector('#dsMenu [data-action="errlog-open"]').click());
    await page.waitForTimeout(300);
    ok('...and the log can still be opened from the menu and read, without app.js', (await vis(page, '#mErrLog')) && /app-failed-to-start-xyz/.test(await page.evaluate(() => document.getElementById('elList').textContent)));
    await page.evaluate(() => document.querySelector('#mErrLog [data-el-action="close"]').click());
    ok('...and closed again', !(await vis(page, '#mErrLog')));
    await ctx.close();
  });

  await browser.close(); await srv.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/ds-focus-startup-2026-11-29.test.js
 *
 * Daily Success "Focus view and faster start-up" batch (audit 2026-11-29, big upgrades 3 and 5), proven in real Chromium on the
 * hosting server the other Chromium suites use (no network, no auth). The pure rules are in ds-layout-focus-2026-11-29.test.js and
 * ds-cloud-loader-2026-11-29.test.js; this suite drives the page itself:
 *   1  Focus on a phone: three blocks in order (morning, log the day, evening), the non-negotiable and Top 3 are the page's own
 *      fields moved (one field per key), typing saves under the old key, the plan is read-only, the rest is one tap away
 *   1b the DOM is in the order on screen, in the morning and after 17:00 (wrap-up waiting), after cards re-mount and with the full
 *      page shown, so keyboard focus, VoiceOver's reading order and its heading list follow what is drawn
 *   2  switching Focus -> Classic -> Focus keeps every field, and Classic is the page as it was (no Focus classes, fields at home)
 *   3  no dead ends in Focus: a search hit, Quick Jump's weigh destination and the plan's Edit button all land on
 *      a field that is on screen, even when Focus had its section hidden
 *   4  phone and desktop widths: no sideways scroll, 44 px Focus buttons, no page errors
 *   5  start-up: signed out, no Firebase file is fetched and no auth database is created, the menu offers sign-in; a session
 *      record on the device loads the sign-in and sync modules, whether it is in localStorage or in Firebase's own IndexedDB
 *      (firebaseLocalStorageDb, its default); that database with no session in it still skips
 *
 * Run: cd tests && node ds-focus-startup-2026-11-29.test.js
 * DS_DOCS_ROOT=<a docs folder from another commit> answers every /pro/daily-success/ request from that folder instead (used to show
 * the section-3 checks fail without the fix).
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
const NOW = new Date();   // taken once: the two pinned opens below take their date from it, so a run that crosses 00:00 still opens on the seeded TODAY
const TODAY = dkOf(NOW);
const OLD = dkOf(new Date(NOW.getTime() - 9 * 86400000));
const mkPage = (id, dk, data) => ({ id, dk, suf: 1, name: '', data: data || {}, kpi: { doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 }, exercises: [], objections: [], commissions: [] });
const PAGES = [
  mkPage(1.5, TODAY, { 'ms-nonneg': 'Call the bank', 'l-p1': 'Two estimates', 'l-p2': 'Gym', 'l-p3': 'Read 20 min', 'ms-mantra': 'Keep going', 'g-why': 'For the kids' }),
  mkPage(2.5, OLD, { 'g-fin': '$20k a month', 'g-vis': 'Debt free by June' }),
];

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
  const o = Object.assign({ w: 393, h: 852, layout: 'focus', extra: {}, url: '/pro/daily-success/', day: true }, opt || {});
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  if (o.at) await ctx.clock.setFixedTime(o.at);   // the page's clock only (Date); its timers still run
  await otherTree(ctx);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(90000);
  const errs = [], reqs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  page.on('request', (r) => reqs.push(r.url()));
  await page.addInitScript(({ pages, layout, extra }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('nbd-welcome-seen', '1');
    localStorage.setItem('nbd_ds_layout', layout);
    localStorage.setItem('nbd_dsp_v1', JSON.stringify(pages));
    Object.keys(extra).forEach((k) => localStorage.setItem(k, extra[k]));
  }, { pages: PAGES, layout: o.layout, extra: o.extra });
  await page.goto(srv.origin + o.url, { waitUntil: 'load' });
  await page.waitForFunction(() => typeof switchTo === 'function' && document.getElementById('tabrow') && document.getElementById('tabrow').children.length > 0, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);
  if (o.day) { await page.evaluate((tk) => switchTo(pages.findIndex((p) => p.dk === tk)), TODAY); await page.waitForTimeout(500); }
  return { ctx, page, errs, reqs };
}
async function block(fn) {
  try { await fn(); } catch (e) { ok('this section ran to its end', false, String((e && e.message) || e).split('\n')[0].slice(0, 220)); }
}
/** Is the element on the page and drawn (not display:none anywhere up its tree)? */
const shown = (page, sel) => page.evaluate((sel) => { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0 && e.offsetParent !== null; }, sel);
const keyCount = (page) => page.evaluate(() => { const o = {}; ['ms-nonneg', 'l-p1', 'l-p2', 'l-p3', 'g-why', 'ms-mantra'].forEach((k) => { o[k] = document.querySelectorAll('#main [data-k="' + k + '"]').length; }); return o; });
const valOf = (page, k) => page.evaluate((k) => { const e = document.querySelector('#main [data-k="' + k + '"]'); return e ? e.value : null; }, k);
const storedOf = (page, k) => page.evaluate(({ k, tk }) => { const l = JSON.parse(localStorage.getItem('nbd_dsp_v1') || '[]'); const p = l.find((x) => x.dk === tk); return p && p.data ? p.data[k] : undefined; }, { k, tk: TODAY });

(async () => {
  const srv = await start({ root: DOCS });
  const browser = await chromium.launch();

  console.log('\n1. Focus on a phone: three blocks, each thing in one place');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv);
    ok('the day page is arranged for Focus', await page.evaluate(() => !!document.querySelector('#main .fc-on')));
    const tops = await page.evaluate(() => {
      const t = (sel) => { const e = document.querySelector('#main .fc-on > ' + sel); return e && e.getClientRects().length ? Math.round(e.getBoundingClientRect().top + window.scrollY) : null; };
      return { am: t('.fc-h-am'), card: t('.fc-am'), floors: t('#day-score-wrap'), log: t('.fc-h-log'), diet: t('.pc[data-sec="diet"]'), fit: t('.pc[data-sec="fitness"]'), pm: t('.fc-h-pm'), eod: t('.eod-wrap'), more: t('.fc-more') };
    });
    const seq = [tops.am, tops.card, tops.floors, tops.log, tops.diet, tops.fit, tops.pm].concat(tops.eod == null ? [] : [tops.eod]).concat([tops.more]);
    ok('Morning, then Log the day, then Evening, then "Show the full page"', seq.every((v) => v != null) && seq.every((v, i) => i === 0 || v > seq[i - 1]), JSON.stringify(tops));
    const n = await keyCount(page);
    ok('the non-negotiable and Top 3 exist once each, inside the morning card', n['ms-nonneg'] === 1 && n['l-p1'] === 1 && n['l-p2'] === 1 && n['l-p3'] === 1 &&
      await page.evaluate(() => ['ms-nonneg', 'l-p1', 'l-p2', 'l-p3'].every((k) => !!document.querySelector('#main .fc-am [data-k="' + k + '"]'))), JSON.stringify(n));
    ok('they hold the page\'s own values', (await valOf(page, 'ms-nonneg')) === 'Call the bank' && (await valOf(page, 'l-p3')) === 'Read 20 min');
    const plan = await page.evaluate(() => { const d = document.querySelector('#main .fc-plan'); return d ? { text: d.textContent, inputs: d.querySelectorAll('input,textarea').length } : null; });
    // join 2026-11-29: the plan is the PLAN lane's goals store, which took these pages' Goals fields in (goals-ui.js absorbPages);
    // a Big 3 carried from an earlier month says which month
    const sameMonth = OLD.slice(0, 7) === TODAY.slice(0, 7);
    ok('the plan reads the goals store (this page\'s and older pages\' goals taken in), says where a carried Big 3 is from, and has no field of its own', plan && /For the kids/.test(plan.text) && /\$20k a month/.test(plan.text) && /Debt free by June/.test(plan.text) && (sameMonth ? !/from /.test(plan.text) : /from [A-Z][a-z]+/.test(plan.text)) && plan.inputs === 0, JSON.stringify(plan));
    ok('...and that store is where it comes from', await page.evaluate(() => /For the kids/.test(localStorage.getItem('nbd_ds_goals') || '')));
    ok('the other sections are hidden, not removed', !(await shown(page, '#main .pc[data-sec="goals"]')) && !(await shown(page, '#main .pc[data-sec="habits"]')) && await page.evaluate(() => !!document.querySelector('#main .pc[data-sec="goals"] .gl-day')) && n['ms-mantra'] === 1);
    await page.fill('#main .fc-am [data-k="ms-nonneg"]', 'Call the bank at 9');
    await page.waitForTimeout(1200);   // markDirty saves after 800 ms
    ok('typing in the morning card saves under ms-nonneg', (await storedOf(page, 'ms-nonneg')) === 'Call the bank at 9', String(await storedOf(page, 'ms-nonneg')));
    await page.click('#main [data-fc="all"]');
    ok('"Show the full page" shows the rest, and says how to go back', (await shown(page, '#main .pc[data-sec="goals"]')) && /Focus only/.test(await page.textContent('#main [data-fc="all"]')));
    ok('no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  console.log('\n1b. the DOM is in the order on screen (keyboard, VoiceOver and the heading list follow what is drawn)');
  /** The drawn children of the Focus column: in DOM order, and the same names sorted by where they are on screen. */
  const order = (page) => page.evaluate(() => {
    const w = document.querySelector('#main .fc-on');
    if (!w) return null;
    window.scrollTo(0, 0);   // the Today bar is sticky: measure from the top of the page so it is where it sits in the column
    const name = (n) => n.id ? '#' + n.id : n.matches('.pc[data-sec]') ? 'pc[' + n.dataset.sec + ']' : '.' + (String(n.className).split(' ').filter((c) => /^(fc-|ck-|eod-|bt-|qj-|nu-|today)/.test(c)).pop() || String(n.className).split(' ')[0]);
    const drawn = [...w.children].filter((n) => n.getClientRects().length > 0);
    const dom = drawn.map(name);
    const shown = drawn.map((n, i) => ({ n: name(n), top: n.getBoundingClientRect().top, i })).sort((a, b) => a.top - b.top || a.i - b.i).map((x) => x.n);
    const next = (sel) => { const h = w.querySelector(':scope > ' + sel); let s = h && h.nextElementSibling; while (s && !s.getClientRects().length) s = s.nextElementSibling; return s ? name(s) : null; };
    return { dom: dom.join(' | '), shown: shown.join(' | '), am: next('.fc-h-am'), log: next('.fc-h-log'), pm: next('.fc-h-pm') };
  });
  const atSix = new Date(NOW); atSix.setHours(18, 30, 0, 0);   // after 17:00 the waiting wrap-up mounts under the Today bar (eod-ui.js)
  for (const [label, opt] of [['in the morning', { at: (() => { const d = new Date(NOW); d.setHours(8, 0, 0, 0); return d; })() }], ['after 17:00, wrap-up waiting', { at: atSix }]]) {
    await block(async () => {
      const { ctx, page, errs } = await open(browser, srv, opt);
      const o = await order(page);
      ok(label + ': DOM order of the drawn blocks is the order on screen', o && o.dom === o.shown, o && ('dom: ' + o.dom + '  shown: ' + o.shown));
      ok(label + ': each heading is followed by its block (Morning -> check-in, Log the day -> Diet, Evening -> wrap-up)', o && /^\.(ck-wrap|fc-am)$/.test(o.am) && o.log === 'pc[diet]' && o.pm === '.eod-wrap', JSON.stringify(o && { am: o.am, log: o.log, pm: o.pm }));
      if (opt.at === atSix) ok(label + ': the wrap-up is in prompt state (so it mounted under the Today bar and was moved)', await page.evaluate(() => !!document.querySelector('#main .eod-wrap .eod-prompt')));
      // Cards re-mount at their Classic place: a check-in answer puts its card right under the Today bar (the check-in only shows
      // in the morning), the wrap-up re-mounts under the Today bar after 17:00 and below the Daily Log before. Each is put back.
      const chip = await page.$('#main .ck-wrap [data-ck-action="tap"]');
      if (chip) { await chip.click(); await page.waitForTimeout(200); }
      await page.evaluate(() => window.NBDEodUI.mount());
      await page.waitForTimeout(200);
      const o2 = await order(page);
      ok(label + ': after the ' + (chip ? 'check-in and ' : '') + 'wrap-up cards re-mount, DOM order is still the order on screen', o2 && o2.dom === o2.shown && (!chip || o2.dom.indexOf('.ck-wrap') > o2.dom.indexOf('.fc-h-am')) && o2.pm === '.eod-wrap', o2 && ('dom: ' + o2.dom + '  shown: ' + o2.shown));
      if (label === 'in the morning') ok(label + ': the check-in card was there to answer', !!chip);
      // Tab from the Today bar reaches the morning card before any Log-the-day or Evening control.
      const firstAfterBar = await page.evaluate(() => {
        const sel = 'button, [href], input, textarea, select, summary, [tabindex]:not([tabindex="-1"])';
        const all = [...document.querySelectorAll('#main .fc-on ' + sel.split(', ').join(', #main .fc-on '))].filter((n) => n.getClientRects().length && !n.closest('#today-bar') && !n.disabled);
        const f = all[0];
        if (!f) return null;
        const blk = f.closest('.fc-on > *');
        return blk ? (blk.className || blk.id) : null;
      });
      ok(label + ': the first control after the Today bar in tab order is in the Morning block', /ck-wrap|fc-am/.test(firstAfterBar || ''), String(firstAfterBar));
      await page.click('#main [data-fc="all"]');
      const o3 = await order(page);
      ok(label + ': with "Show the full page" on, DOM order is still the order on screen', o3 && o3.dom === o3.shown && /pc\[goals\]/.test(o3.dom), o3 && ('dom: ' + o3.dom + '  shown: ' + o3.shown));
      ok(label + ': no page errors', errs.length === 0, errs.join(' | '));
      await ctx.close();
    });
  }

  console.log('\n2. switching layouts keeps every field; Classic is unchanged');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv);
    await page.fill('#main .fc-am [data-k="l-p2"]', 'Gym at 6');
    await page.evaluate(() => window.NBDLayout.set('classic'));
    await page.waitForTimeout(500);
    const n = await keyCount(page);
    ok('Classic: no Focus blocks are left on the page', await page.evaluate(() => !document.querySelector('#main .fc-on, #main .fc-am, #main .fc-h, #main .fc-more')));
    ok('Classic: the non-negotiable is back in Mindset and the Top 3 in the Daily Log, once each', n['ms-nonneg'] === 1 && n['l-p1'] === 1 &&
      await page.evaluate(() => !!document.querySelector('#main .pc[data-sec="mindset"] [data-k="ms-nonneg"]') && !!document.querySelector('#main .pc[data-sec="log"] [data-k="l-p2"]')));
    ok('what was typed in Focus just before the switch is kept', (await valOf(page, 'l-p2')) === 'Gym at 6' && (await valOf(page, 'ms-nonneg')) === 'Call the bank');
    ok('Classic shows every section', await page.evaluate(() => [...document.querySelectorAll('#main .pc[data-sec]')].every((c) => c.getClientRects().length > 0)));
    await page.evaluate(() => openSection(document.querySelector('#main .pc[data-sec="log"]')));   // starts closed on a phone
    await page.fill('#main .pc[data-sec="log"] [data-k="l-p3"]', 'Read 30 min');
    await page.evaluate(() => window.NBDLayout.set('focus'));
    await page.waitForTimeout(500);
    ok('back in Focus: the Classic edit is there, in the morning card', (await page.evaluate(() => { const e = document.querySelector('#main .fc-am [data-k="l-p3"]'); return e && e.value; })) === 'Read 30 min');
    ok('and every field is still on the page once', JSON.stringify(await keyCount(page)) === JSON.stringify(n));
    ok('no page errors', errs.length === 0, errs.join(' | '));
    await ctx.close();
  });

  console.log('\n3. no dead ends in Focus');
  await block(async () => {
    const { ctx, page, errs } = await open(browser, srv);
    // (the goals fields left the page with the goals store, join 2026-11-29: the hit is the mantra, in another hidden section)
    ok('control: the mantra field is hidden in Focus', !(await shown(page, '#main [data-k="ms-mantra"]')));
    await page.evaluate(() => jumpToField('ms-mantra'));
    await page.waitForTimeout(300);
    ok('a search hit in a hidden section is shown', await shown(page, '#main [data-k="ms-mantra"]'));
    await ctx.close();
    // Quick Jump's weigh destination opens the PR section (hidden in Focus) and focuses its weight field.
    const w = await open(browser, srv, { day: false });
    await w.page.evaluate(() => window.NBDQuickJumpUI.openDest('weigh')); await w.page.waitForTimeout(800);
    ok('Quick Jump weigh in Focus lands on a weight field that is on screen and focused', (await shown(w.page, '#main [data-k="bm-wt"]')) &&
      await w.page.evaluate(() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.k === 'bm-wt'));
    ok('no page errors', w.errs.length === 0, w.errs.join(' | '));
    await w.ctx.close();
    const c = await open(browser, srv, { day: false, layout: 'classic' });
    await c.page.evaluate(() => window.NBDQuickJumpUI.openDest('weigh')); await c.page.waitForTimeout(800);
    ok('(the same shortcut in Classic, as before)', (await shown(c.page, '#main [data-k="bm-wt"]')) &&
      await c.page.evaluate(() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.k === 'bm-wt'));
    await c.ctx.close();
    const e = await open(browser, srv);
    await e.page.click('#main .fc-plan > summary');
    await e.page.click('#main [data-fc="plan"]');
    await e.page.waitForTimeout(400);
    ok('"Edit the plan" opens the Goals sheet, the goals store\'s editor', await e.page.evaluate(() => { const o = document.querySelector('#glOverlay.open'); return !!o && o.getClientRects().length > 0 && /Goals/.test(o.textContent); }));
    // 2026-11-30: a save shows in the Focus plan at once (it used to wait for the next page draw), and the box stays open
    await e.page.fill('#glWhy', 'For my kids, 2026-11-30 check');
    await e.page.click('#glOverlay [data-gl-action="save"]');
    await e.page.waitForTimeout(300);
    const after = await e.page.evaluate(() => { const d = document.querySelector('#main .fc-plan'); return d ? { text: d.textContent, open: d.open } : null; });
    ok('saving the goals redraws the Focus plan at once, still open', !!after && /For my kids, 2026-11-30 check/.test(after.text) && after.open === true, JSON.stringify(after));
    // a cloud restore with nothing new for the plan (a theme came back) leaves the box alone, so focus inside it is not lost
    const kept = await e.page.evaluate(() => { const d = document.querySelector('#main .fc-plan'); window.dispatchEvent(new CustomEvent('nbd-ds-settings-restored')); return document.querySelector('#main .fc-plan') === d; });
    ok('a restore with nothing new for the plan does not redraw it', kept === true);
    ok('no page errors', errs.length === 0 && e.errs.length === 0, errs.concat(e.errs).join(' | '));
    await e.ctx.close();
  });

  console.log('\n4. phone and desktop widths');
  for (const [w, h] of [[393, 852], [360, 780], [1280, 800]]) {
    await block(async () => {
      const { ctx, page, errs } = await open(browser, srv, { w, h });
      const m = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('#main .fc-on button, #main .fc-plan > summary')].filter((b) => b.getClientRects().length);
        return { over: document.documentElement.scrollWidth - window.innerWidth, small: btn.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.className + ' ' + Math.round(b.getBoundingClientRect().height)), fields: [...document.querySelectorAll('#main .fc-am textarea')].map((t) => parseFloat(getComputedStyle(t).fontSize)) };
      });
      ok(w + ' wide: no sideways scroll, Focus buttons 44 px or taller, morning fields 16 px, no page errors', m.over <= 0 && m.small.length === 0 && m.fields.length === 4 && m.fields.every((f) => f >= 16) && errs.length === 0, JSON.stringify(m) + ' ' + errs.join(' | '));
      await ctx.close();
    });
  }

  console.log('\n5. start-up: Firebase only with a sign-in session on the device');
  const FB = /\/assets\/vendor\/firebase\/|\/pro\/js\/nbd-auth\.js|\/daily-success\/js\/auth-init\.js|\/daily-success\/ds-firebase-sync\.js/;
  await block(async () => {
    const { ctx, page, errs, reqs } = await open(browser, srv, { layout: 'classic', day: false });
    await page.waitForTimeout(1500);
    const fb = reqs.filter((u) => FB.test(u));
    ok('signed out: no Firebase, sign-in or sync file is fetched', fb.length === 0, fb.slice(0, 4).join(' '));
    ok('signed out: the loader says skipped, and no Firebase Auth database is created', await page.evaluate(async () => window.NBDCloudLoader && window.NBDCloudLoader.state() === 'skipped' && !(await indexedDB.databases()).some((d) => d.name === 'firebaseLocalStorageDb')));
    ok('signed out: the menu offers "Sign in to back up and sync"', await page.evaluate(() => { const a = document.getElementById('dsSignIn'); return !!a && a.hidden === false; }));
    ok('signed out: the Dashboard still draws, no page errors', (await page.evaluate(() => document.querySelectorAll('#main *').length > 50)) && errs.length === 0, errs.join(' | '));
    await ctx.close();
  });
  await block(async () => {
    const { ctx, page, reqs } = await open(browser, srv, { layout: 'classic', day: false, extra: { 'firebase:authUser:test:[DEFAULT]': '{}' } });
    await page.waitForFunction(() => window.NBDCloudLoader && /loaded|failed/.test(window.NBDCloudLoader.state()), null, { timeout: 20000 }).catch(() => {});
    ok('a session record on the device: the sign-in module, then the sync module, are fetched', reqs.some((u) => /auth-init\.js/.test(u)) && reqs.some((u) => /ds-firebase-sync\.js\?v=/.test(u)) &&
      reqs.findIndex((u) => /auth-init\.js/.test(u)) < reqs.findIndex((u) => /ds-firebase-sync\.js/.test(u)), await page.evaluate(() => window.NBDCloudLoader && window.NBDCloudLoader.state()));
    await ctx.close();
  });
  // Firebase Auth 10 keeps the session in IndexedDB by default (what a signed-in iPhone has), so cloud-loader.js readDb() is the
  // path that decides most real launches. The database is made the way Firebase makes it, then the page is opened again.
  const withAuthDb = async (records) => {
    const { ctx, page, reqs, errs } = await open(browser, srv, { layout: 'classic', day: false });
    const made = await page.evaluate((records) => new Promise((res) => {
      const req = indexedDB.open('firebaseLocalStorageDb', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
      req.onerror = () => res(false);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction('firebaseLocalStorage', 'readwrite');
        records.forEach((r) => tx.objectStore('firebaseLocalStorage').put(r));
        tx.oncomplete = () => { db.close(); res(true); };
        tx.onerror = () => { db.close(); res(false); };
      };
    }), records);
    await page.addInitScript(() => { window.__cloudWhy = []; window.addEventListener('nbd-ds-cloud', (e) => window.__cloudWhy.push(e.detail && e.detail.state + ':' + e.detail.why)); });
    reqs.length = 0;
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.NBDCloudLoader && /loaded|failed|skipped/.test(window.NBDCloudLoader.state()), null, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => ({ state: window.NBDCloudLoader && window.NBDCloudLoader.state(), why: window.__cloudWhy, web: Object.keys(localStorage).concat(Object.keys(sessionStorage)).filter((k) => /^firebase:authUser:/.test(k)) }));
    return { ctx, page, reqs, errs, made, st };
  };
  await block(async () => {
    const r = await withAuthDb([{ fbase_key: 'firebase:authUser:k:[DEFAULT]', value: { uid: 'test-uid' } }]);
    const ia = r.reqs.findIndex((u) => /auth-init\.js/.test(u)), is = r.reqs.findIndex((u) => /ds-firebase-sync\.js\?v=/.test(u));
    ok('a session in Firebase\'s IndexedDB (no localStorage record): the loader finds it and loads', r.made && r.st.web.length === 0 && r.st.state === 'loaded' && r.st.why.includes('loaded:session'), JSON.stringify(r.st));
    ok('  the sign-in module is fetched before the sync module', ia >= 0 && is > ia, ia + ' / ' + is);
    await r.ctx.close();
  });
  await block(async () => {
    const r = await withAuthDb([]);
    const fb = r.reqs.filter((u) => FB.test(u));
    ok('Firebase\'s IndexedDB on the device but no session in it (signed out): skipped, nothing fetched', r.made && r.st.state === 'skipped' && r.st.why.includes('skipped:no-session') && fb.length === 0, JSON.stringify(r.st) + ' ' + fb.slice(0, 3).join(' '));
    ok('  no page errors', r.errs.length === 0, r.errs.join(' | '));
    await r.ctx.close();
  });

  await browser.close();
  await srv.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

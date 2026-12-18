/**
 * tests/ds-phone-fit-2026-11-14.test.js
 *
 * Audit 2026-11-14, phone UX:
 *   - The Workout Coach overlay had no top safe-area inset: on an iPhone the Close and settings buttons sat under the
 *     status bar / Dynamic Island. Its sticky header now clears it.
 *   - The toast sat 24 px from the bottom, under the home indicator. It now clears the bottom inset.
 *   - The 16 px "no zoom on focus" rule only applied under 768 px wide, so a phone turned sideways (844 px) zoomed again
 *     on every field. It now also applies to any touch (coarse pointer) screen.
 *   - Small tap targets: the food row's remove x (32 px) and the help sheet's close (28 px) are now 44 px.
 * 2026-11-29, section 5 (foodListChecks): the food log as a list of items, on a phone. One Add button, each food its own
 *   item that is added, edited, moved, removed and undone on its own; a found food is an item; old single-row meals still
 *   read; the stored shape; 390 and 360 px with no sideways scroll, 44 px controls, 16 px fields, numeric keyboards.
 * Chromium has no notch, so the insets are set through the page's own --sat / --sab variables (which read env()).
 *
 * Run: cd tests && node ds-phone-fit-2026-11-14.test.js
 */
'use strict';
const path = require('path');
const { chromium } = require('playwright');
const { start } = require('./lib/demo-hosting-server.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

async function openPage(browser, srv, ctxOpts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 760 } }, ctxOpts || {}));
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => { localStorage.setItem('nbd-welcome-seen', '1'); localStorage.setItem('welcomeModal', 'none'); localStorage.setItem('nbd_ds_layout', 'classic'); });
  await page.goto(srv.origin + '/pro/daily-success/', { waitUntil: 'load' });
  await page.waitForFunction(() => typeof switchTo === 'function' && window.NBDCoachUI && pages.length > 0);
  return { ctx, page };
}

// ── 5. the food log as a list of items (2026-11-29) ────────────────────────────────────────────────────────────────
// On a phone: one Add button, each food its own item that can be edited or removed, a subtotal per meal, nothing wider
// than the screen, every control 44 px, every field 16 px, number fields with the numeric keyboard. The old five-column
// meal table stays in the page as the stored meal totals. Self-contained (its own seeded pages and its own contexts), so
// it can be lifted into its own suite with its own CI step.
async function foodListChecks(browser, srv) {
  const dkOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const TODAY = dkOf(new Date()), YDAY = dkOf(new Date(Date.now() - 86400000));
  const mk = (id, dk, data) => ({ id, dk, suf: 1, name: '', data, kpi: { doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 }, exercises: [], objections: [], commissions: [] });
  // today's breakfast and yesterday's dinner are OLD single rows (no item list)
  const seed = [mk(1.5, TODAY, { 'diet-m0-name': 'Eggs and oatmeal', 'diet-m0-p': '38', 'diet-m0-c': '52', 'diet-m0-f': '18', 'diet-m0-cal': '522' }), mk(2.5, YDAY, { 'diet-m2-name': 'Steak dinner', 'diet-m2-p': '58', 'diet-m2-cal': '640' })];
  const food = { favorites: [{ name: 'Protein shake', p: 24, c: 3, f: 1.5, cal: 120 }], targets: { protein: 180, calories: 2400 } };
  const open = async (w) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: 760 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
    await page.addInitScript(({ seed, food }) => {
      if (sessionStorage.getItem('seeded')) return;      // a reload keeps what the test did
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('nbd-welcome-seen', '1'); localStorage.setItem('welcomeModal', 'none'); localStorage.setItem('nbd_ds_layout', 'classic');
      localStorage.setItem('nbd_dsp_v1', JSON.stringify(seed));
      localStorage.setItem('nbd_ds_food', JSON.stringify(food));
    }, { seed, food });
    const show = async (id) => { await page.evaluate((id) => switchTo(pages.findIndex((p) => String(p.id) === id)), String(id)); await page.waitForTimeout(400); };
    const load = async () => { await page.goto(srv.origin + '/pro/daily-success/', { waitUntil: 'load' }); await page.waitForFunction(() => typeof switchTo === 'function' && window.NBDFoodLogUI && window.NBDFoodSearchUI && pages.length > 0); await show(1.5); };
    await load();
    return { ctx, page, errs, show, load };
  };
  const stored = (page, id) => page.evaluate((id) => (JSON.parse(localStorage.getItem('nbd_dsp_v1') || '[]').find((p) => String(p.id) === id) || {}).data || {}, String(id));
  const meals = (page) => page.evaluate(() => [...document.querySelectorAll('#flCard .fli-meal')].map((m) => ({ sub: m.querySelector('.fli-sub').textContent, items: [...m.querySelectorAll('.fli-main')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()) })));
  const tap = async (page, sel) => { await page.click(sel); await page.waitForTimeout(150); };
  const fit = (page) => page.evaluate(() => {
    const card = document.getElementById('flCard'), vw = document.documentElement.clientWidth;
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const name = (e) => e.dataset.flAction || e.dataset.fsAction || e.dataset.flF || e.id || e.className;
    const out = { sideways: document.documentElement.scrollWidth - vw, past: [], small: [], font: [], keypad: [] };
    card.querySelectorAll('*').forEach((e) => { const r = e.getBoundingClientRect(); if (vis(e) && (r.right > vw + 0.5 || r.left < -0.5)) out.past.push(name(e)); });
    card.querySelectorAll('button, input, select, summary').forEach((e) => { const r = e.getBoundingClientRect(); if (vis(e) && (r.height < 43.5 || r.width < 43.5)) out.small.push(name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); });
    card.querySelectorAll('input, select').forEach((e) => { if (vis(e) && parseFloat(getComputedStyle(e).fontSize) < 16) out.font.push(name(e)); });
    // join 2026-11-29: the same keypad attributes as the day page's number fields (numeric-fields-logic.js attrsFor: the pattern older iOS needs)
    const NF = window.NBDNumericFields, want = { decimal: NF && NF.attrsFor('diet-m0-p').pattern, numeric: NF && NF.attrsFor('l-ov').pattern };
    card.querySelectorAll('input').forEach((e) => { const k = e.dataset.flF || e.id; const im = e.getAttribute('inputmode') || ''; if (vis(e) && (/^(cal|p|c|f|flTgtP|flTgtCal|fsCode)$/.test(k) || e.dataset.fsQty != null) && (!/^(decimal|numeric)$/.test(im) || !want[im] || e.getAttribute('pattern') !== want[im] || e.getAttribute('autocomplete') !== 'off')) out.keypad.push(k); });
    return out;
  });
  const clean = (m) => m.sideways <= 0 && !m.past.length && !m.small.length && !m.font.length && !m.keypad.length;
  const type = async (page, form, values) => { for (const k of Object.keys(values)) await page.fill(form + ' [data-fl-f="' + k + '"]', values[k]); };

  console.log('\n5. the food log is a list of items');
  const { ctx, page, errs, show, load } = await open(390);
  const first = await page.evaluate(() => ({ add: document.querySelectorAll('#flCard [data-fl-action="add-open"]').length, table: getComputedStyle(document.querySelector('#diet-pb .tbl-wrap')).display, rows: document.querySelectorAll('#diet-pb [data-k^="diet-m"]:not([data-k$="-items"])').length, open: !document.querySelector('.pc[data-sec="diet"]').classList.contains('collapsed') }));
  ok('one Add button; the old meal table is off screen but still in the page (it holds the stored totals); the section is open', first.add === 1 && first.table === 'none' && first.rows === 20 && first.open, JSON.stringify(first));
  let m = await meals(page);
  ok('an old single-row meal shows as one item with its numbers, and a subtotal', m.length === 4 && m[0].items.length === 1 && /Eggs and oatmeal/.test(m[0].items[0]) && /522 cal · 38p · 52c · 18f/.test(m[0].items[0]) && /522 cal/.test(m[0].sub) && m[1].sub === 'nothing yet', JSON.stringify(m));
  ok('the day reads against its targets (522 of 2,400 calories, 38 of 180 g protein)', await page.evaluate(() => { const t = document.getElementById('flSum').textContent.replace(/\s+/g, ' '); return /522 \/ 2,400/.test(t) && /1,878 to go/.test(t) && /38 \/ 180 g/.test(t); }));
  await show(2.5); await show(1.5); await page.waitForTimeout(900);
  const looked = [await stored(page, 1.5), await stored(page, 2.5)];
  ok('looking at two days writes no list into either (an old row is upgraded only when that meal is changed)', looked.every((d) => !Object.keys(d).some((k) => /-items$/.test(k))) && looked[1]['diet-m2-name'] === 'Steak dinner', JSON.stringify(looked.map((d) => Object.keys(d).filter((k) => /-items$/.test(k)))));

  await tap(page, '[data-fl-action="add-open"]');
  await tap(page, '#flAdd [data-fl-action="meal"][data-i="1"]');
  await type(page, '#flAdd', { name: 'Cottage cheese', amount: '1 cup', cal: '180', p: '25' });
  const addOpen = await fit(page);
  ok('390 px, add panel open: nothing past the edge, every control 44 px, every field 16 px, number fields open the number pad', clean(addOpen), JSON.stringify(addOpen));
  await tap(page, '[data-fl-action="add-go"]');
  m = await meals(page);
  let d = await stored(page, 1.5);
  ok('typing a food in adds it as its own item under the picked meal', m[1].items.length === 1 && /Cottage cheese 1 cup/.test(m[1].items[0]) && /180 cal · 25p/.test(m[1].items[0]), JSON.stringify(m[1]));
  ok('...saved at once: the meal row is the total and the list rides beside it', d['diet-m1-name'] === 'Cottage cheese' && d['diet-m1-cal'] === '180' && d['diet-m1-p'] === '25' && d['diet-m1-c'] === '' && JSON.stringify(JSON.parse(d['diet-m1-items']).i) === JSON.stringify([{ n: 'Cottage cheese', a: '1 cup', p: 25, k: 180 }]), JSON.stringify([d['diet-m1-name'], d['diet-m1-cal'], d['diet-m1-items']]));
  ok('...the Today bar total follows (522 + 180), and the form is ready for the next food', await page.evaluate(() => document.getElementById('ms-cal').textContent === '702' && document.querySelector('#flAdd [data-fl-f="name"]').value === ''));
  await tap(page, '#flAdd [data-fl-action="meal"][data-i="0"]');
  await type(page, '#flAdd', { name: 'Banana', cal: '105', c: '27' });
  await tap(page, '[data-fl-action="add-go"]');
  m = await meals(page); d = await stored(page, 1.5);
  ok('adding to the old-row meal keeps the old row as the first item and writes its list', m[0].items.length === 2 && /Eggs and oatmeal/.test(m[0].items[0]) && /Banana/.test(m[0].items[1]) && d['diet-m0-name'] === 'Eggs and oatmeal + Banana' && d['diet-m0-cal'] === '627' && d['diet-m0-c'] === '79' && JSON.parse(d['diet-m0-items']).i[0].k === 522, JSON.stringify([m[0], d['diet-m0-name'], d['diet-m0-cal']]));

  // search: a found food is an item (the servings in the amount), not text joined onto the meal name. No network: fetch is answered here.
  await page.evaluate(() => { window.fetch = async () => ({ ok: true, json: async () => ({ products: [{ code: '111', product_name: 'Skyr Vanilla', brands: 'Acme', serving_size: '150 g', serving_quantity: 150, nutriments: { proteins_serving: 17.4, carbohydrates_serving: 8.1, 'energy-kcal_serving': 100 } }] }) }); });
  await page.fill('#fsQuery', 'skyr');
  await tap(page, '[data-fs-action="search"]');
  await page.waitForSelector('#flAdd .fs-item');
  await page.fill('[data-fs-qty="0"]', '2');
  await tap(page, '#flAdd [data-fl-action="meal"][data-i="3"]');
  const kept = await page.evaluate(() => ({ results: document.querySelectorAll('#flAdd .fs-item').length, qty: document.querySelector('[data-fs-qty="0"]').value, q: document.getElementById('fsQuery').value, btn: document.querySelector('[data-fs-action="add"]').textContent }));
  ok('picking another meal keeps the search, its results and the servings typed', kept.results === 1 && kept.qty === '2' && kept.q === 'skyr' && kept.btn === 'Add to Snacks', JSON.stringify(kept));
  const withResults = await fit(page);
  ok('390 px, search results showing: still clean', clean(withResults), JSON.stringify(withResults));
  await tap(page, '[data-fs-action="add"][data-i="0"]');
  m = await meals(page); d = await stored(page, 1.5);
  ok('a found food is added as an item: its own name, "2 × 150 g" as the amount, the numbers doubled', m[3].items.length === 1 && /Acme Skyr Vanilla 2 × 150 g/.test(m[3].items[0]) && /200 cal · 34.8p · 16.2c/.test(m[3].items[0]) && d['diet-m3-name'] === 'Acme Skyr Vanilla' && JSON.parse(d['diet-m3-items']).i[0].a === '2 × 150 g', JSON.stringify([m[3], d['diet-m3-name']]));
  await tap(page, '[data-fl-action="panel-close"]');

  await tap(page, '[data-fl-action="item-edit"][data-m="1"][data-i="0"]');
  const editing = await fit(page);
  ok('390 px, an item open for editing: still clean', clean(editing), JSON.stringify(editing));
  await type(page, '#flMeals .fli-editing', { cal: '200' });
  await tap(page, '[data-fl-action="edit-save"]');
  m = await meals(page); d = await stored(page, 1.5);
  ok('editing one item changes that item and the meal total, nothing else', /200 cal · 25p/.test(m[1].items[0]) && d['diet-m1-cal'] === '200' && d['diet-m0-cal'] === '627' && d['diet-m3-cal'] === '200', JSON.stringify([m[1], d['diet-m1-cal']]));
  await tap(page, '[data-fl-action="item-edit"][data-m="0"][data-i="1"]');
  await page.selectOption('#flMeals .fli-editing [data-fl-f="meal"]', '3');
  await tap(page, '[data-fl-action="edit-save"]');
  m = await meals(page); d = await stored(page, 1.5);
  ok('an item can be moved to another meal from its editor', m[0].items.length === 1 && m[3].items.length === 2 && /Banana/.test(m[3].items[1]) && d['diet-m0-name'] === 'Eggs and oatmeal' && d['diet-m0-cal'] === '522' && d['diet-m3-cal'] === '305', JSON.stringify([m[0], m[3], d['diet-m3-cal']]));

  await tap(page, '.fli-del[data-m="1"][data-i="0"]');
  m = await meals(page); d = await stored(page, 1.5);
  const undoRow = await page.evaluate(() => { const u = document.querySelector('#flMeals [data-fl-meal="1"] [data-fl-action="undo"]'); const r = u && u.getBoundingClientRect(); return !!u && r.top >= 0 && r.bottom <= innerHeight && document.activeElement === u; });
  ok('the x removes one item at once: the meal is empty again, row and list both', m[1].items.length === 0 && d['diet-m1-name'] === '' && d['diet-m1-cal'] === '' && d['diet-m1-items'] === '', JSON.stringify([m[1], d['diet-m1-cal'], d['diet-m1-items']]));
  ok('...with Undo right where the item was, on screen and focused', undoRow);
  await tap(page, '[data-fl-action="undo"]');
  m = await meals(page); d = await stored(page, 1.5);
  ok('Undo puts it back', m[1].items.length === 1 && /Cottage cheese 1 cup/.test(m[1].items[0]) && d['diet-m1-cal'] === '200' && JSON.parse(d['diet-m1-items']).i.length === 1, JSON.stringify(m[1]));
  await tap(page, '.fli-del[data-m="3"][data-i="0"]');
  const place = await page.evaluate(() => [...document.querySelectorAll('#flMeals [data-fl-meal="3"] .fli-items > li')].map((li) => (li.querySelector('[data-fl-action="undo"]') ? 'UNDO' : li.querySelector('.fli-name').textContent.trim().slice(0, 6))));
  await tap(page, '[data-fl-action="undo"]');
  m = await meals(page);
  ok('removing the first of two items leaves Undo in ITS place, and Undo restores the order', JSON.stringify(place) === JSON.stringify(['UNDO', 'Banana']) && /^Acme Skyr/.test(m[3].items[0]) && /^Banana/.test(m[3].items[1]), JSON.stringify([place, m[3].items]));

  // an OLDER copy of the app adds a favorite: it sums into the row and joins the name, and knows nothing about the list
  await page.evaluate(() => { const set = (k, v) => { const e = document.querySelector('[data-k="diet-m1-' + k + '"]'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('name', 'Cottage cheese + Tuna'); set('p', '55'); set('cal', '400'); });
  await page.waitForTimeout(200);
  m = await meals(page);
  ok('a row changed underneath the list (an older copy added a food) shows the extra as its own item, total = the row', m[1].items.length === 2 && /^Tuna/.test(m[1].items[1]) && /200 cal · 30p/.test(m[1].items[1]) && /400 cal · 55p/.test(m[1].sub), JSON.stringify(m[1]));

  const calBefore = await page.evaluate(() => parseFloat(document.getElementById('ms-cal').textContent.replace(/,/g, '')));
  const chip = await page.evaluate(() => { const b = document.querySelector('[data-fl-action="add"][data-i="0"]'); return !!b && !document.getElementById('flAdd') && b.getBoundingClientRect().height >= 44; });
  await tap(page, '[data-fl-action="add"][data-i="0"]');
  m = await meals(page);
  ok('a favorite is one tap from the card with the add panel closed (Quick jump taps the same chip)', chip && m.filter((x) => x.items.some((t) => /^Protein shake/.test(t))).length === 1 && (await page.evaluate(() => parseFloat(document.getElementById('ms-cal').textContent.replace(/,/g, '')))) === calBefore + 120, JSON.stringify(m.map((x) => x.items.length)));

  await page.evaluate(() => window.scrollTo(0, 0));
  await tap(page, '#today-bar button[data-go="cal"]');
  await page.waitForTimeout(600);
  ok('the Today bar calories number opens the add panel on the food search', await page.evaluate(() => !!document.getElementById('flAdd') && document.activeElement && document.activeElement.id === 'fsQuery'));

  const before = await meals(page);
  await page.waitForTimeout(1000);
  await load();
  const after = await meals(page);
  ok('after a reload the list is the same, all six items (it is the page\'s own data)', JSON.stringify(after) === JSON.stringify(before) && before.reduce((n, x) => n + x.items.length, 0) === 6, JSON.stringify(after));
  await page.evaluate(() => { window.scrollTo(0, 0); toggleSearch(); const i = document.getElementById('sinp'); i.value = 'cottage'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(250);
  await page.evaluate(() => document.querySelector('#sdrop [data-action="search-jump"]').click());
  await page.waitForTimeout(700);
  const landed = await page.evaluate(() => { const g = document.querySelector('#flCard [data-fl-meal="1"]'); const r = g.getBoundingClientRect(); return { ring: g.classList.contains('srch-flash'), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; });
  ok('a page-search hit on a food lands on that meal of the list, ringed (the row field it points at is hidden)', landed.ring && landed.top < landed.vh && landed.bottom > 0, JSON.stringify(landed));

  // Two Recent chips in a row: the first add moves that food to the front of Recent, and the second chip still adds what it says.
  await page.evaluate(() => window.scrollTo(0, 0));
  await tap(page, '[data-fl-action="add-open"]');
  await tap(page, '#flAdd [data-fl-action="meal"][data-i="3"]');
  // a chip's visible label: "＋ Steak dinner 58p" -> "Steak dinner"
  const recentLabels = () => page.evaluate(() => [...document.querySelectorAll('#flAdd [data-fl-action="add-recent"]')].map((b) => b.textContent.replace(/^＋\s*/, '').replace(/\s*\d[\d.,]*p$/, '').trim()));
  const tapChip = async (sel, name) => { await page.locator(sel).filter({ hasText: name }).first().click(); await page.waitForTimeout(150); };
  const L = await recentLabels();
  const firstPick = L[L.length - 1], secondPick = L[L.length - 2];
  await tapChip('#flAdd [data-fl-action="add-recent"]', firstPick);
  const focusKept = await page.evaluate(() => { const a = document.activeElement; return a && a.dataset.flAction === 'add-recent' ? a.textContent.replace(/^＋\s*/, '').replace(/\s*\d[\d.,]*p$/, '').trim() : null; });
  await tapChip('#flAdd [data-fl-action="add-recent"]', secondPick);
  m = await meals(page);
  const lastTwo = m[3].items.slice(-2).map((t) => t.split(/\s\d/)[0].trim());
  ok('two Recent chips tapped in a row add the two foods their labels show (' + firstPick + ', then ' + secondPick + ')', L.length >= 3 && lastTwo[0].indexOf(firstPick) === 0 && lastTwo[1].indexOf(secondPick) === 0, JSON.stringify([L, m[3].items]));
  const L2 = await recentLabels();
  ok('...the Recent chips are drawn again after each add (the newest first), and the tapped chip keeps focus', L2[0] === secondPick && L2[1] === firstPick && focusKept === firstPick, JSON.stringify([L2, focusKept]));
  // a chip whose place is out of date (as if drawn before the list changed) still adds the food it names
  const third = L2[2];
  await page.evaluate((n) => { const b = [...document.querySelectorAll('#flAdd [data-fl-action="add-recent"]')].find((x) => x.dataset.name === n); if (b) b.dataset.i = '0'; }, third);
  await tapChip('#flAdd [data-fl-action="add-recent"]', third);
  m = await meals(page);
  ok('a Recent chip with an out-of-date place adds the food its label shows (' + third + '), found by name', m[3].items[m[3].items.length - 1].indexOf(third) === 0, JSON.stringify([third, m[3].items]));
  await tap(page, '[data-fl-action="panel-close"]');

  // Save an item as a favorite from its editor (it goes to the front of Favorites), then tap a quick chip by its label.
  const calB = await page.evaluate(() => parseFloat(document.getElementById('ms-cal').textContent.replace(/,/g, '')));
  await tap(page, '[data-fl-action="item-edit"][data-m="1"][data-i="0"]');
  const savedName = await page.evaluate(() => document.querySelector('#flMeals .fli-editing [data-fl-f="name"]').value);
  await tap(page, '[data-fl-action="edit-fav"]');
  await tap(page, '[data-fl-action="edit-cancel"]');
  const quickAfter = await page.evaluate(() => [...document.querySelectorAll('#flCard .fli-quick .fl-chip')].map((b) => b.dataset.name || b.textContent));
  await tapChip('#flCard .fli-quick .fl-chip', 'Protein shake');
  m = await meals(page);
  const calA = await page.evaluate(() => parseFloat(document.getElementById('ms-cal').textContent.replace(/,/g, '')));
  ok('after saving ' + savedName + ' as a favorite, the quick chips are drawn again with it first', quickAfter[0] === savedName && quickAfter[1] === 'Protein shake', JSON.stringify(quickAfter));
  ok('...and the Protein shake chip still adds a Protein shake (120 cal), not the favorite now in its old place', calA === calB + 120 && m.reduce((n, x) => n + x.items.filter((t) => /^Protein shake/.test(t)).length, 0) === 2, JSON.stringify([calB, calA, m.map((x) => x.items)]));
  ok('no page errors', errs.length === 0, errs.join(' | '));
  await ctx.close();

  const small = await open(360);
  await tap(small.page, '[data-fl-action="add-open"]');
  const s1 = await fit(small.page);
  await tap(small.page, '[data-fl-action="panel-close"]');
  await tap(small.page, '[data-fl-action="item-edit"][data-m="0"][data-i="0"]');
  const s2 = await fit(small.page);
  await tap(small.page, '[data-fl-action="edit-cancel"]');
  await tap(small.page, '[data-fl-action="panel"]');
  const s3 = await fit(small.page);
  ok('360 px: the add panel, the editor and the targets panel are all clean too', clean(s1) && clean(s2) && clean(s3) && small.errs.length === 0, JSON.stringify([s1, s2, s3, small.errs]));
  await small.ctx.close();
}

(async () => {
  const srv = await start({ root: path.join(__dirname, '..', 'docs') });
  const browser = await chromium.launch();
  try {
    const { ctx, page } = await openPage(browser, srv);
    // an iPhone with a Dynamic Island and a home indicator
    await page.evaluate(() => { document.documentElement.style.setProperty('--sat', '59px'); document.documentElement.style.setProperty('--sab', '34px'); });

    console.log('\n1. the coach header clears the status bar');
    await page.evaluate(() => window.NBDCoachUI.start());
    await page.waitForTimeout(200);
    const top = await page.evaluate(() => { const x = document.querySelector('#wcOverlay .wc-x'); return x ? x.getBoundingClientRect().top : -1; });
    ok('the Close button sits below a 59 px top inset', top >= 59, String(top));
    await page.evaluate(() => { const o = document.getElementById('wcOverlay'); o.scrollTop = 2000; });
    await page.waitForTimeout(100);
    const topScrolled = await page.evaluate(() => document.querySelector('#wcOverlay .wc-x').getBoundingClientRect().top);
    ok('...and still does once the logger is scrolled (sticky header)', topScrolled >= 59, String(topScrolled));
    await page.evaluate(() => window.NBDCoachUI.close());

    console.log('\n2. the toast clears the home indicator');
    await page.evaluate(() => toast('Saved'));
    await page.waitForTimeout(400);
    const gap = await page.evaluate(() => { const t = document.getElementById('nbd-toast'); return parseFloat(getComputedStyle(t).bottom); });   // the resting offset (the slide-in transform is animation)
    ok('at least 24 px above a 34 px bottom inset', gap >= 24 + 34 - 1, String(gap));

    console.log('\n3. tap targets');
    const sizes = await page.evaluate(() => {
      const m = (cls) => { const e = document.createElement('button'); e.className = cls; e.textContent = '×'; document.body.appendChild(e); const r = e.getBoundingClientRect(); e.remove(); return [Math.round(r.width), Math.round(r.height)]; };
      return { flx: m('fl-x'), nhm: m('nhm-close') };
    });
    ok('the food row remove x is at least 44 px', sizes.flx[0] >= 44 && sizes.flx[1] >= 44, JSON.stringify(sizes.flx));
    ok('the help sheet close is at least 44 px', sizes.nhm[0] >= 44 && sizes.nhm[1] >= 44, JSON.stringify(sizes.nhm));
    await page.evaluate(() => switchTo(-1));
    await page.waitForTimeout(300);
    // the week strip only: the tab row (hidden under the app shell) and the shell's own Dash button carry the same action (2026-12-03)
    const week = await page.evaluate(() => [...document.querySelectorAll('[data-action="switch-to"][data-page-idx]')].filter((e) => !e.closest('#tabrow, #dsNav')).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
    ok('the week strip days are at least 44 px tall (the whole column is the button)', week.length >= 1 && week.every(([w, h]) => h >= 44), JSON.stringify(week));
    await ctx.close();

    console.log('\n4. a phone turned sideways does not zoom into fields');
    const land = await openPage(browser, srv, { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    const fs16 = await land.page.evaluate(() => { const i = document.createElement('input'); i.type = 'text'; document.body.appendChild(i); const v = getComputedStyle(i).fontSize; i.remove(); const t = document.createElement('textarea'); document.body.appendChild(t); const w = getComputedStyle(t).fontSize; t.remove(); return [v, w]; });
    ok('text fields are 16 px at 844 px wide on a touch screen', fs16[0] === '16px' && fs16[1] === '16px', JSON.stringify(fs16));
    await land.ctx.close();

    await foodListChecks(browser, srv);
  } finally { await browser.close(); if (srv.close) srv.close(); }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

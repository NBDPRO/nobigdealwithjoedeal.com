/**
 * tests/template-pricing-crew-load-2026-12-21.test.js — Settings > Company
 * Profile > Template Job Pricing, crew day-rate boxes, when Settings is the
 * first view opened (Joe's account, 2026-12-21).
 *
 * The crew rates live in the private cost book (catalog-costs.js), which
 * rides the estimates bundle. With Settings opened first the book was not on
 * the page: the crew boxes showed blank and Save skipped them without a word.
 * template-pricing-settings.js now loads and reads the book itself.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/template-pricing-crew-load-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'template-pricing-settings.js'), 'utf8');
const CREW_IDS = ['cp_crew_one', 'cp_crew_two', 'cp_crew_oneShort', 'cp_crew_twoShort'];
const OTHER_IDS = ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount',
  'cp_pricing_lineItem_markupPct', 'cp_pricing_lineItem_overheadPct', 'cp_pricing_lineItem_profitPct'];

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const tick = () => new Promise((r) => setImmediate(r));

// opts.book: the crew rates the cost book holds; opts.loads: whether ScriptLoader.load brings the book.
function page(opts) {
  const els = {};
  CREW_IDS.concat(OTHER_IDS).forEach((id) => { els[id] = { id, value: '', dataset: {} }; });
  const listeners = {};
  const toasts = [];
  const writes = [];
  const loads = [];
  const book = Object.assign({}, opts.book || {});
  const win = {};
  function installBook() {
    win.NBDCatalogCosts = {
      hydrate: () => Promise.resolve(book),
      crewDayRates: () => (Object.keys(book).length ? Object.assign({}, book) : null),
      recordCrewDayRates: (r) => { writes.push(r); Object.assign(book, r); return Promise.resolve(true); },
    };
  }
  if (opts.bookOnPage) installBook();
  win.ScriptLoader = { load: (src) => { loads.push(src); if (opts.loads !== false) installBook(); return Promise.resolve(); } };
  win.showToast = (m, k) => toasts.push([m, k]);
  win._companyProfile = { pricing: {} };
  const document = {
    getElementById: (id) => els[id] || null,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
  };
  vm.runInNewContext(SRC, { window: win, document, console, Promise, setTimeout, Number, String, Math, Object });
  return {
    win, els, toasts, writes, loads,
    type(id, v) { els[id].value = v; (listeners.input || []).forEach((fn) => fn({ target: els[id] })); },
    crew: () => CREW_IDS.map((id) => els[id].value),
  };
}

(async function main() {
  // 1. Settings first: the boxes fill from the book once it has loaded.
  {
    const p = page({ book: { one: 100, two: 200, oneShort: 75, twoShort: 150 } });
    await tick(); await tick();
    ok('Settings first: the cost book is loaded from the page', p.loads.length >= 1 && /catalog-costs\.js\?v=\d+$/.test(p.loads[0]), p.loads);
    ok('Settings first: the crew boxes show the saved rates', p.crew().join() === '100,200,75,150', p.crew());
  }

  // 2. The book already on the page (estimates opened first): no second load, boxes fill at once.
  {
    const p = page({ book: { one: 100 }, bookOnPage: true });
    p.win._templatePricingFill({ pricing: {} });
    ok('book on the page: the box fills straight away', p.els.cp_crew_one.value === 100, p.crew());
    await tick(); await tick();
    ok('book on the page: no second load', p.loads.length === 0, p.loads);
  }

  // 3. A box the user typed in before the book arrived keeps what they typed.
  {
    const p = page({ book: { one: 100, two: 200 } });
    p.type('cp_crew_one', '125');
    await tick(); await tick();
    ok('a typed box is not overwritten by the late fill', p.els.cp_crew_one.value === '125', p.crew());
    ok('an untouched box still fills', p.els.cp_crew_two.value === 200, p.crew());
  }

  // 4. Save with Settings first: the book loads, and only the changed rate is written.
  {
    const p = page({ book: { one: 100, two: 200 } });
    await tick(); await tick();
    p.type('cp_crew_two', '250');
    const res = await p.win._templatePricingSaveCrew();
    ok('save: resolves true when written', res === true, res);
    ok('save: writes only the changed rate', p.writes.length === 1 && JSON.stringify(p.writes[0]) === JSON.stringify({ two: 250 }), p.writes);
  }

  // 5. Save before any fill ran (book never on the page): it loads the book first, then compares.
  {
    const p = page({ book: { one: 100 }, loads: true });
    // Fresh boxes, as if Save were pressed before the late fill landed.
    p.type('cp_crew_one', '100');
    p.type('cp_crew_oneShort', '80');
    const res = await p.win._templatePricingSaveCrew();
    ok('save before fill: compares against the loaded book', res === true && p.writes.length === 1 && JSON.stringify(p.writes[0]) === JSON.stringify({ oneShort: 80 }), p.writes);
    ok('save before fill: the unchanged rate is not rewritten', p.writes.length === 1 && !('one' in p.writes[0]), p.writes);
    ok('save before fill: the new short-day rate is written', p.writes.length === 1 && p.writes[0].oneShort === 80, p.writes);
  }

  // 6. The book cannot load: nothing is written, and the user is told when they typed a rate.
  {
    const p = page({ loads: false });
    await tick(); await tick();
    p.type('cp_crew_one', '100');
    const res = await p.win._templatePricingSaveCrew();
    ok('no book: nothing written', p.writes.length === 0, p.writes);
    ok('no book: resolves null (no owner-or-admin warning)', res === null, res);
    ok('no book: the user is told the crew rates were not saved', p.toasts.length === 1 && /not saved/i.test(p.toasts[0][0]), p.toasts);
  }

  // 7. The book cannot load and no crew box is filled: no warning at all.
  {
    const p = page({ loads: false });
    await tick(); await tick();
    const res = await p.win._templatePricingSaveCrew();
    ok('no book, empty boxes: no warning', res === null && p.toasts.length === 0, p.toasts);
  }

  // 8. A later load can succeed after a failed one (the promise is not cached on failure).
  {
    let bringBook = false;
    const p = page({ book: { one: 90 }, loads: false });
    await tick(); await tick();
    const first = p.loads.length;
    p.win.ScriptLoader.load = (src) => { p.loads.push(src); if (bringBook) p.win.NBDCatalogCosts = { hydrate: () => Promise.resolve(), crewDayRates: () => ({ one: 90 }), recordCrewDayRates: () => Promise.resolve(true) }; return Promise.resolve(); };
    bringBook = true;
    p.win._templatePricingFill({ pricing: {} });
    await tick(); await tick();
    ok('a failed load is retried on the next fill', p.loads.length > first && p.els.cp_crew_one.value === 90, { loads: p.loads.length, crew: p.crew() });
  }

  console.log(`template-pricing-crew-load-2026-12-21: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

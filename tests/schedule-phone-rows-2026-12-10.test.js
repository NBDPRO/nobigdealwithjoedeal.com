/* tests/schedule-phone-rows-2026-12-10.test.js
 *
 * Schedule > Plan Jobs rows on a phone, as PAINTED on the real /pro/explore
 * sample account (tests/lib/demo-hosting-server.js, firebase.json's own
 * rewrites, no network, no sign-in). Review of the two-column phone layout
 * (2026-12-10) found three things; each check below failed before the fix.
 *
 *   1. At 360 and 375 px the Date box was half the row (105 to 113 px on the
 *      real dashboard) and cut its own "mm/dd/yyyy" under the calendar icon;
 *      Start beside it lost its AM/PM. Every date, time and number field in a
 *      row must be at least as wide as the control itself asks for, at 320,
 *      360, 375, 390, 414 and 430 px, empty and filled.
 *   2. Save and Clear fill their grid cells; their labels sat at the left edge.
 *   3. css/sub-payments.css (lazy, loads with Expenses) has its own .sp-in, a
 *      bordered and padded field. After a visit to Expenses it drew a box
 *      around these rows and narrowed them. Schedule must look the same before
 *      and after.
 * Desktop keeps the wrapping strip: one line of fields at 1280 px.
 *
 * It reads no source file: every assertion is on the rendered page.
 * Locally it SKIPS when playwright is not resolvable; under CI=true that is
 * a failure.   Run: cd tests && node schedule-phone-rows-2026-12-10.test.js
 */
'use strict';

const { start } = require('./lib/demo-hosting-server');

let passed = 0;
let failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 1200) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
}

const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const PHONES = [320, 360, 375, 390, 414, 430];

// Runs in the page. Every Plan Jobs row: its fields against what each control
// asks for, anything past the row's edge, and where the button labels sit.
function measureRows() {
  const TIMES = ['', '08:00', '10:58', '12:45', '20:08', '23:59'];
  const rows = [];
  for (const row of document.querySelectorAll('#schedPlanPanel .sp-row')) {
    const box = row.querySelector('.sp-in');
    const rr = row.getBoundingClientRect();
    const cs = getComputedStyle(box);
    const fields = [...box.querySelectorAll('input')].map((inp) => {
      // the same field, in the same label, left to size itself
      const twin = inp.cloneNode(true);
      twin.style.cssText = 'width:auto;min-width:0;max-width:none;position:absolute;visibility:hidden;left:0;top:0';
      inp.parentNode.appendChild(twin);
      let need = twin.getBoundingClientRect().width;
      if (inp.type === 'time') for (const v of TIMES) { twin.value = v; need = Math.max(need, twin.getBoundingClientRect().width); }
      twin.remove();
      return { cls: inp.className, value: inp.value, width: Math.round(inp.getBoundingClientRect().width * 10) / 10, need: Math.round(need * 10) / 10 };
    });
    const buttons = [...box.querySelectorAll('button')].map((b) => {
      const rg = document.createRange(); rg.selectNodeContents(b);
      const t = rg.getBoundingClientRect(); const r = b.getBoundingClientRect();
      return { label: b.textContent.trim(), width: Math.round(r.width), off: Math.round(((t.left + t.right) / 2 - (r.left + r.right) / 2) * 10) / 10 };
    });
    const past = [...row.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > rr.right + 0.5 || b.left < rr.left - 0.5); }).map((e) => e.tagName.toLowerCase() + '.' + e.className);
    rows.push({
      id: row.dataset.id, display: cs.display, fields, buttons, past,
      box: [cs.borderTopWidth, cs.borderTopStyle, cs.paddingLeft, cs.paddingRight, cs.backgroundColor, cs.minHeight].join(' '),
      lines: new Set([...box.querySelectorAll('label, button')].map((c) => Math.round(c.getBoundingClientRect().bottom))).size
    });
  }
  return { rows, docW: document.documentElement.scrollWidth, vw: window.innerWidth };
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable — SKIPPED'); return report();
  }

  const srv = await start();
  const ORIGIN = srv.origin;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow', reducedMotion: 'reduce' });
    await ctx.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.startsWith(ORIGIN + '/')) return route.continue();
      if (FONT_HOST.test(u)) {
        const css = /fonts\.googleapis\.com/.test(u);
        return route.fulfill({ status: 200, contentType: css ? 'text/css' : 'font/woff2', body: css ? '/* hermetic */' : '' });
      }
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e).slice(0, 300)));

    await page.goto(ORIGIN + '/pro/explore');
    await page.waitForURL(ORIGIN + '/pro/explore/dashboard', { timeout: 40000 });
    await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function', null, { timeout: 40000, polling: 200 });
    await page.waitForTimeout(800);

    const openSchedule = async () => {
      await page.evaluate(() => window.goTo('schedule'));
      await page.waitForSelector('#schedPlanPanel .sp-row', { timeout: 20000 });
      // a typed, unsaved day on the first Needs-a-date row: a full date and a wide time
      await page.evaluate(() => {
        const row = [...document.querySelectorAll('#schedPlanPanel .sp-row')].find((r) => !r.querySelector('.sp-clear'));
        if (!row) return;
        const set = (sel, v) => { const el = row.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
        set('.sp-date', '2026-12-23'); set('.sp-start', '10:58');
      });
      await page.waitForTimeout(300);
    };
    await openSchedule();

    const first = await page.evaluate(measureRows);
    ok('the sample account shows Plan Jobs rows with and without a Clear button, empty and filled', first.rows.length >= 2
      && first.rows.some((r) => r.buttons.some((b) => b.label === 'Clear')) && first.rows.some((r) => !r.buttons.some((b) => b.label === 'Clear'))
      && first.rows.some((r) => r.fields.some((f) => /sp-date/.test(f.cls) && f.value)) && first.rows.some((r) => r.fields.some((f) => /sp-week-in/.test(f.cls) && !f.value)),
    JSON.stringify(first.rows.map((r) => [r.id, r.buttons.map((b) => b.label), r.fields.map((f) => f.value)])));

    // ── 1 + 2. every phone width ────────────────────────────────────────
    console.log('1. Phone widths: no field narrower than its control, nothing past the row, labels centred');
    const before = {};
    for (const w of PHONES) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.waitForTimeout(250);
      const m = await page.evaluate(measureRows);
      before[w] = m;
      const tight = [];
      const off = [];
      const past = [];
      for (const r of m.rows) {
        for (const f of r.fields) if (f.width < f.need - 0.5) tight.push(r.id + ' ' + f.cls + ' "' + f.value + '" is ' + f.width + 'px, needs ' + f.need);
        for (const b of r.buttons) if (Math.abs(b.off) > 1.5) off.push(r.id + ' ' + b.label + ' label sits ' + b.off + 'px off centre in a ' + b.width + 'px button');
        for (const p of r.past) past.push(r.id + ' ' + p);
      }
      ok(w + ' px: every date, time and number field is as wide as its control asks for', m.rows.length >= 2 && tight.length === 0, tight.join('; '));
      ok(w + ' px: nothing reaches past its row and the page does not scroll sideways', past.length === 0 && m.docW <= m.vw, past.join('; ') + ' doc ' + m.docW + ' / ' + m.vw);
      ok(w + ' px: the Save and Clear labels are centred in their buttons', off.length === 0, off.join('; '));
    }

    // ── 3. the same rows after a visit to Expenses ──────────────────────
    console.log('2. After a visit to Expenses (css/sub-payments.css loaded) the rows are unchanged');
    await page.evaluate(() => window.goTo('expenses'));
    await page.waitForFunction(() => [...document.styleSheets].some((s) => /sub-payments\.css/.test(s.href || '')), null, { timeout: 30000, polling: 200 });
    await page.waitForTimeout(500);
    await openSchedule();
    const shape = (m) => JSON.stringify(m.rows.map((r) => [r.id, r.box, r.fields.map((f) => f.width), r.buttons.map((b) => b.width)]));
    for (const w of [430, 360]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.waitForTimeout(250);
      const m = await page.evaluate(measureRows);
      ok(w + ' px: no border, padding or fill appears on a row\'s field strip', m.rows.length >= 2 && m.rows.every((r) => /^0px none 0px 0px rgba\(0, 0, 0, 0\) /.test(r.box)), JSON.stringify(m.rows.map((r) => r.box)));
      ok(w + ' px: every field and button is the width it was before the visit', shape(m) === shape(before[w]), 'before ' + shape(before[w]) + '\n       after  ' + shape(m));
    }

    // ── desktop keeps its strip ─────────────────────────────────────────
    console.log('3. Desktop: the fields stay one wrapping strip');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(250);
    const wide = await page.evaluate(measureRows);
    ok('1280 px: each row\'s fields and buttons sit on one line, in a flex strip with no box around it', wide.rows.length >= 2 && wide.rows.every((r) => r.display === 'flex' && r.lines === 1 && /^0px none 0px 0px rgba\(0, 0, 0, 0\) /.test(r.box)), JSON.stringify(wide.rows.map((r) => [r.display, r.lines, r.box])));

    ok('no page error on the way', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await browser.close();
    await srv.close();
  }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

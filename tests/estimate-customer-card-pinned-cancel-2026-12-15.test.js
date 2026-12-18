/* tests/estimate-customer-card-pinned-cancel-2026-12-15.test.js
 *
 * Cancel stays on screen (owner decision, 2026-12-15, follow-up to the estimate-to-customer link).
 * The customer picker card ("Assign to a customer", "Create without a customer", the Update-the-
 * customer confirm) scrolls inside itself, and Cancel is its LAST child. With the whole customer
 * list in it (browse: 100) Cancel sat 6463px down on an 844px phone: a person who opened the card by
 * mistake had to scroll past a hundred rows to leave it. With the keyboard up (search box) it sat
 * under the keyboard even at the end of the scroll, and a real tap on it did nothing.
 *
 * The footer row (.ecl-btns) is now position: sticky at the bottom of the card, with two strips of
 * its own (pseudo-elements, hit-testable) over the row margin above it and the card padding below it,
 * a card-coloured ground, scroll-padding-bottom so a row reached with Tab is not left under it, and
 * rules that fit the card to the visible area while the keyboard is up (the --nbd-vv-h / --nbd-vv-top
 * keyboard-viewport.js already sets). Pure CSS: the markup, the Tab order and the 500ms tap guard are
 * unchanged.
 *
 * Layout needs a real engine, so this drives Chromium over the real sample account (/pro/explore,
 * tests/lib/demo-hosting-server.js, no network, no auth) with the real module and the real
 * stylesheets: the dashboard loads estimate-send.css late, the page's own late-css.js applies it.
 * The card is opened with the real window.NBDEstimateCustomerLink and a customer list of 100+ rows.
 *
 * Every check is behaviour: rectangles, elementFromPoint, a real touchscreen tap, real Tab and Escape
 * keys, pixels. The file reads no source text. Numbers are RELATIVE (against the viewport, the
 * card, the footer, the same card with the footer left in the flow), never a pixel count that a font
 * or a theme could move.
 *
 * Phones: 390x844 and 320x568, touch, a 34px home-indicator inset from CDP
 * Emulation.setSafeAreaInsetsOverride (sent before the viewport is applied; a positive control
 * checks env(safe-area-inset-bottom) really resolves to it). The keyboard is simulated: a
 * visualViewport whose height shrinks and that fires 'resize' (what iOS does) drives the REAL
 * js/keyboard-viewport.js, which sets html.nbd-kb-open.
 *
 *   1. Whole list, the one Cancel (Assign): the card scrolls; at open, mid-list and at the end Cancel
 *      is fully on screen, is what a hit test finds at its centre and its two ends, is at least 44px
 *      tall, sits at the foot of the card (card padding below it) and clears the home indicator.
 *   2. The footer's strips: a tap just above or just below the footer reaches NOTHING under it (a row
 *      scrolling past, found with elementsFromPoint, is NOT picked); the pixels of both strips and of
 *      the footer's own corners are the card's colour at nine scroll offsets; a tap on a row still picks it.
 *   3. A real touch tap on Cancel mid-list closes the card with { action: 'cancel' }; Esc and a tap on
 *      the backdrop still cancel; the card opens at the top; the last row, the "Showing 100 of N" label
 *      and the note all end above the footer at the end of the scroll.
 *   4. Tab through every row: no focused row is left under the footer or the strip above it, its own
 *      focus ring included (the ring and the strip are read from the page); Tab from Cancel wraps to
 *      the search box (the trap is unchanged).
 *   5. The keyboard up (search box focused, with the visual viewport at the top and scrolled 60px):
 *      Cancel and the card are inside the visible area at the top and the end of the scroll; the
 *      card is fitted to it and the layout comes back when the keyboard goes; a search that narrows the
 *      list keeps Cancel in the visible area.
 *   6. With Create without a customer (two buttons): the same checks, and both buttons are 44px.
 *   7. A short confirm (Update the customer?): nothing changes: no scrolling, the footer where it is in
 *      the flow, the card the height it is with the footer left unpinned.
 *   8. Shift+Tab into the footer (review of 2026-12-15): the keyboard focus ring of the last button is
 *      drawn above and below it as well as at the sides (pixels), on the long list, with a second
 *      button and on the short confirm; and focusing a footer button does not scroll the list.
 *
 * Not covered: real iOS / WebKit and a real keyboard. This is Chromium with a simulated visual
 * viewport; sticky inside a padded scroller is assumed to match WebKit (the same caveat as the
 * invoice pipeline's Save). Locally it SKIPS when playwright is not resolvable; under CI=true that
 * is a failure.   Run: cd tests && node estimate-customer-card-pinned-cancel-2026-12-15.test.js
 */
'use strict';

const { start } = require('./lib/demo-hosting-server');

let passed = 0;
let failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail !== undefined ? '\n       ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
}

const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const INSET_TOP = 59;
const INSET_BOTTOM = 34;   // the iPhone home indicator
const TAP_WAIT_MS = 620;   // a finger's tap only looks for the first 500ms after the card opens (TAP_GUARD_MS)
// kb: a plausible iOS keyboard height in CSS px (the visible area is what is left of the screen)
const PHONES = [{ w: 390, h: 844, kb: 336 }, { w: 320, h: 568, kb: 291 }];
const EXTRA_CUSTOMERS = 140;

// The keyboard: a visualViewport whose height is innerHeight minus the keyboard and that fires 'resize', before any page script runs.
function installFakeVisualViewport() {
  const vv = new EventTarget();
  let kb = 0;
  let top = 0;
  Object.defineProperty(vv, 'height', { get() { return window.innerHeight - kb; } });
  Object.defineProperty(vv, 'width', { get() { return window.innerWidth; } });
  Object.defineProperty(vv, 'offsetTop', { get() { return top; } });
  vv.offsetLeft = 0; vv.scale = 1; vv.pageTop = 0; vv.pageLeft = 0;
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  window.__setKb = (px, offsetTop) => { kb = px; top = offsetTop || 0; vv.dispatchEvent(new Event('resize')); };
}

async function openSample(browser, origin, vp) {
  const ctx = await browser.newContext({ serviceWorkers: 'allow', reducedMotion: 'reduce', viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript(installFakeVisualViewport);
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith(origin + '/')) return route.continue();
    if (FONT_HOST.test(u)) {
      const css = /fonts\.googleapis\.com/.test(u);
      return route.fulfill({ status: 200, contentType: css ? 'text/css' : 'font/woff2', body: css ? '/* hermetic */' : '' });
    }
    return route.abort('blockedbyclient');
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String((e && e.message) || e).slice(0, 300)));
  // The home-indicator inset goes in BEFORE the viewport is applied (the other order loses it), and again after the redirect (idempotent).
  const cdp = await ctx.newCDPSession(page);
  const applyInset = () => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: INSET_TOP, bottom: INSET_BOTTOM, left: 0, right: 0 } });
  await applyInset();
  await page.setViewportSize({ width: vp.w, height: vp.h });
  await page.goto(origin + '/pro/explore');
  await page.waitForURL(origin + '/pro/explore/dashboard', { timeout: 40000 });
  await applyInset();
  await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function'
    && !document.querySelector('.view-scroll.tp-booting'), null, { timeout: 40000, polling: 100 });
  // The card's module and its sheet: the estimates bundle, and the dashboard's own late-css.js applying the late sheets (idle, 2s at most).
  await page.evaluate(() => window.ScriptLoader.loadBundle('estimates'));
  await page.waitForFunction(() => window.NBDEstimateCustomerLink && typeof window.NBDEstimateCustomerLink.suggest === 'function'
    && window.NBDLateCss && window.NBDLateCss.isDone(), null, { timeout: 20000, polling: 100 });
  // A book of 100+ customers, so the card holds the whole list (browse: 100). Fictional names, no phones.
  await page.evaluate((n) => {
    for (let i = 1; i <= n; i++) window._leads.push({ id: 'ZZ' + i, firstName: 'Sample', lastName: 'Customer ' + i, address: i + ' Example Rd, Mason, OH 45040' });
    window._saveLead = async () => 'Lmade';
  }, EXTRA_CUSTOMERS);
  // A blank page of the same browser decodes the screenshots (the app page keeps its own CSP).
  const tool = await ctx.newPage();
  return { ctx, page, tool, pageErrors };
}

// Opens a card with the real module; the promise's answer lands in window.__r.
async function openCard(page, kind) {
  await page.evaluate((k) => {
    const L = window.NBDEstimateCustomerLink;
    window.__r = undefined;
    const done = (r) => { window.__r = r || null; };
    if (k === 'lone') {
      L.suggest({ typed: { name: 'Pat Marlowe', address: '77 Typed Ave, Mason, OH 45040' }, browse: 100, title: 'Assign to a customer', allowSkip: false }).then(done);
    } else if (k === 'skip') {
      L.suggest({ typed: {}, noNew: true, browse: 100, allowSkip: true, skipLabel: 'Create without a customer' }).then(done);
    } else {
      L.ask({
        title: 'Update the customer?',
        body: ['The record has a different email.', 'On record: pat@example.test', 'Typed here: pat2@example.test', 'Update the customer to this one? The old one is kept as a second email.'],
        buttons: [{ id: 'yes', label: 'Update customer', primary: true }, { id: 'no', label: 'Keep the one on record' }], escId: 'esc'
      }).then(done);
    }
  }, kind);
  await page.waitForSelector('.ecl-back .ecl-btns', { timeout: 8000 });
  await page.waitForTimeout(TAP_WAIT_MS);
}

async function closeCard(page) {
  await page.evaluate(() => window.__setKb(0, 0));
  if (await page.evaluate(() => !!document.querySelector('.ecl-back'))) {
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ecl-back'), null, { timeout: 5000, polling: 50 }).catch(() => {});
  }
  await page.waitForTimeout(80);
}

async function scrollCard(page, to) {
  return page.evaluate((t) => new Promise((done) => {
    const d = document.querySelector('.ecl-dlg');
    d.scrollTop = t === 'end' ? d.scrollHeight : t === 'mid' ? Math.round((d.scrollHeight - d.clientHeight) / 2) : t;
    requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(d.scrollTop))));
  }), to);
}

// What the checks need, measured in the page. The "Cancel" is the card's last button (the confirm's Keep button is its last).
function snap() {
  const back = document.querySelector('.ecl-back');
  if (!back) return null;
  const dlg = back.querySelector('.ecl-dlg');
  const foot = back.querySelector('.ecl-btns');
  const btns = Array.from(foot.querySelectorAll('button'));
  const cancel = btns[btns.length - 1];
  const R = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height, width: b.width }; };
  const c = R(cancel);
  const hitAt = (x, y) => { const t = document.elementFromPoint(x, y); return t === cancel || (!!t && cancel.contains(t)); };
  const vv = window.visualViewport;
  const cs = getComputedStyle(dlg);
  const rows = Array.from(dlg.querySelectorAll('button.ecl-row'));
  const labels = Array.from(dlg.querySelectorAll('.ecl-label'));
  const note = dlg.querySelector('.dlg-note');
  const rootStyle = document.documentElement.style;
  return {
    inner: [window.innerWidth, window.innerHeight],
    vv: { top: vv ? vv.offsetTop : 0, bottom: (vv ? vv.offsetTop + vv.height : window.innerHeight) },
    kbOpen: document.documentElement.classList.contains('nbd-kb-open'),
    kbVars: { h: rootStyle.getPropertyValue('--nbd-vv-h'), top: rootStyle.getPropertyValue('--nbd-vv-top') },
    zIndex: getComputedStyle(back).zIndex,
    card: R(dlg), back: R(back), foot: R(foot), cancel: c,
    btnHeights: btns.map((b) => b.getBoundingClientRect().height),
    hit: { centre: hitAt((c.left + c.right) / 2, (c.top + c.bottom) / 2), left: hitAt(c.left + 8, (c.top + c.bottom) / 2), right: hitAt(c.right - 8, (c.top + c.bottom) / 2) },
    st: dlg.scrollTop, sh: dlg.scrollHeight, ch: dlg.clientHeight,
    below: parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth),   // the card's own padding and border under the footer
    rowCount: rows.length,
    lastRowBottom: rows.length ? rows[rows.length - 1].getBoundingClientRect().bottom : null,
    labelBottom: labels.length ? labels[labels.length - 1].getBoundingClientRect().bottom : null,
    noteBottom: note ? note.getBoundingClientRect().bottom : null,
  };
}

// Colours at points of the screen (the page is 1:1, deviceScaleFactor 1).
async function pixelsAt(s, points) {
  const png = await s.page.screenshot();
  return s.tool.evaluate(async ({ b64, pts }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, px: pts.map(([x, y]) => { const d = g.getImageData(Math.round(x), Math.round(y), 1, 1).data; return [d[0], d[1], d[2]]; }) };
  }, { b64: png.toString('base64'), pts: points });
}
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

const r1 = (n) => Math.round(n * 10) / 10;
// Cancel is entirely inside the visible area, nothing is over it, and the footer sits where the card's own padding leaves it.
function reachable(m) {
  const c = m.cancel;
  const inView = c.top >= m.vv.top - 0.5 && c.bottom <= m.vv.bottom + 0.5 && c.left >= -0.5 && c.right <= m.inner[0] + 0.5;
  const hit = m.hit.centre && m.hit.left && m.hit.right;
  const footed = Math.abs((m.card.bottom - m.below) - m.foot.bottom) <= 1.5;
  return { inView, hit, footed, why: JSON.stringify({ cancel: [r1(c.top), r1(c.bottom)], visible: [m.vv.top, m.vv.bottom], card: [r1(m.card.top), r1(m.card.bottom)], foot: [r1(m.foot.top), r1(m.foot.bottom)], scrollTop: Math.round(m.st), hit: m.hit }) };
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable - browser suite SKIPPED'); return report();
  }

  const srv = await start();
  const browser = await chromium.launch();
  try {
    for (const vp of PHONES) {
      const tag = vp.w + 'x' + vp.h + ': ';
      console.log('\n=== phone ' + vp.w + 'x' + vp.h + ', touch, ' + INSET_BOTTOM + 'px home-indicator inset ===');
      const s = await openSample(browser, srv.origin, vp);
      const { page } = s;

      // Positive controls: the things every number below stands on.
      const env = await page.evaluate(() => {
        const p = document.createElement('div');
        p.style.cssText = 'position:fixed;top:0;left:0;width:1px;visibility:hidden;height:env(safe-area-inset-bottom, 0px)';
        document.body.appendChild(p);
        const h = p.getBoundingClientRect().height;
        p.remove();
        return { inset: h, leads: window._leads.length, kbScript: typeof window.NBDKeyboardViewport, fakeVv: typeof window.__setKb };
      });
      ok(tag + 'control: the browser reports the ' + INSET_BOTTOM + 'px home-indicator inset, and the sample account holds 100+ customers', env.inset === INSET_BOTTOM && env.leads >= 120, JSON.stringify(env));
      ok(tag + 'control: the page loads the real keyboard-viewport.js and the visual viewport is the simulated one', env.kbScript === 'object' && env.fakeVv === 'function', JSON.stringify(env));

      // ── 1. whole list, one Cancel ──────────────────────────────────────
      console.log('\n1. the whole list, one Cancel (Assign to a customer)');
      await openCard(page, 'lone');
      let m = await page.evaluate(snap);
      ok(tag + 'control: the card\'s stylesheet is applied (z-index 10510) and the list is long enough to scroll (3+ screens)', m.zIndex === '10510' && m.sh >= m.ch * 3 && m.rowCount >= 100, JSON.stringify({ z: m.zIndex, sh: m.sh, ch: m.ch, rows: m.rowCount }));
      ok(tag + 'the card opens at the top of its list', m.st === 0, m.st);
      ok(tag + 'the card is no taller than the screen (it scrolls inside itself)', m.card.top >= -0.5 && m.card.bottom <= m.inner[1] + 0.5, JSON.stringify(m.card));
      for (const where of ['open', 'mid', 'end']) {
        if (where !== 'open') await scrollCard(page, where);
        m = await page.evaluate(snap);
        const q = reachable(m);
        const t = tag + where + ' (scrolled ' + Math.round(m.st) + ' of ' + Math.round(m.sh - m.ch) + 'px): ';
        ok(t + 'Cancel is fully on screen', q.inView, q.why);
        ok(t + 'a hit test at the middle and both ends of Cancel finds Cancel (nothing over it)', q.hit, q.why);
        ok(t + 'it sits at the foot of the card, the card\'s own padding below it', q.footed, q.why);
        ok(t + 'it is at least 44px tall and clears the home indicator (' + INSET_BOTTOM + 'px)', m.cancel.height >= 44 && m.inner[1] - m.cancel.bottom >= INSET_BOTTOM, JSON.stringify({ h: m.cancel.height, gap: m.inner[1] - m.cancel.bottom }));
      }
      m = await page.evaluate(snap);
      ok(tag + 'end: the last customer, the "Showing 100 of N" label and the note all end above the footer', m.lastRowBottom !== null && m.labelBottom !== null && m.noteBottom !== null
        && m.lastRowBottom <= m.foot.top + 0.5 && m.labelBottom <= m.foot.top + 0.5 && m.noteBottom <= m.foot.top + 0.5, JSON.stringify({ lastRow: m.lastRowBottom, label: m.labelBottom, note: m.noteBottom, footTop: m.foot.top }));

      // ── 2. the strips round the footer ─────────────────────────────────
      console.log('\n2. nothing shows through, or is hit through, the footer and its strips');
      await closeCard(page);
      // A scroll offset where a customer row lies right under a point of one of the strips: a tap there must NOT pick that row. (Chromium moves a
      // finger's tap to the nearest thing that takes taps, so a tap a few px above Cancel may land on Cancel and close the card: the check is
      // "never the customer under the strip", not "nothing happens".)
      const tapStrip = async (what, edge, dy, said) => {
        await openCard(page, 'lone');
        const from = await scrollCard(page, 'mid');
        let at = null;
        for (let k = 0; k < 40 && !at; k++) {
          await scrollCard(page, from + k * 4);
          at = await page.evaluate(([e, d]) => {
            const f = document.querySelector('.ecl-btns').getBoundingClientRect();
            const x = f.left + 40, y = (e === 'top' ? f.top : f.bottom) + d;
            const stack = document.elementsFromPoint(x, y);
            return stack.some((n) => n.matches && n.matches('button.ecl-row')) ? { x, y, top: stack[0].tagName + '.' + stack[0].className, onTop: !!(stack[0] && stack[0].closest('.ecl-btns')) } : null;
          }, [edge, dy]);
        }
        ok(tag + 'control: a customer row is scrolling ' + what, !!at, 'no scroll offset found');
        if (at) {
          ok(tag + 'the footer, not that row, is what a hit test finds there', at.onTop, at.top);
          await page.touchscreen.tap(at.x, at.y);
          await page.waitForTimeout(300);
          const got = await page.evaluate(() => ({ open: !!document.querySelector('.ecl-back'), r: window.__r === undefined ? 'unanswered' : window.__r }));
          ok(tag + 'a tap ' + said + ' does not pick the customer under it', !(got.r && got.r.action === 'attach'), JSON.stringify(got));
        }
        await closeCard(page);
      };
      await tapStrip('right under the strip above the footer', 'top', -5, '5px above the footer');
      await tapStrip('under the card\'s padding strip below the footer', 'bottom', 9, '9px under the footer, in the card\'s padding');

      // Pixels: both strips and the footer's own corners are the card's colour whatever is scrolling behind them.
      await openCard(page, 'lone');
      const base = await scrollCard(page, 'mid');
      const ref0 = await page.evaluate(snap);
      // the card's own colour, taken from its side padding (the card scrolls, so its top padding is not always bare)
      const refPoint = [ref0.card.left + 10, (ref0.card.top + ref0.card.bottom) / 2];
      const rowPoint = await page.evaluate(() => {
        const row = Array.from(document.querySelectorAll('.ecl-dlg button.ecl-row')).find((b) => { const r = b.getBoundingClientRect(); return r.top > 0 && r.bottom < window.innerHeight - 160; });
        if (!row) return null; const r = row.getBoundingClientRect(); return [r.left + 4, r.top + r.height / 2];
      });
      const ctl = rowPoint ? await pixelsAt(s, [refPoint, rowPoint]) : null;
      ok(tag + 'control: the screenshot is 1:1 and a customer row is a different colour from the card (the colour checks below can tell)', !!ctl && ctl.w === vp.w && ctl.h === vp.h && !same(ctl.px[0], ctl.px[1]), ctl && JSON.stringify(ctl));
      if (ctl) {
        const card = ctl.px[0];
        let bad = null, looked = 0;
        for (let k = 0; k < 9; k++) {
          const st = await scrollCard(page, base + k * 7);
          const f = (await page.evaluate(snap)).foot;
          const x1 = f.left + 30, x2 = f.right - 30;
          const pts = [
            [x1, f.top - 9], [x1, f.top - 5], [x1, f.top - 2], [x2, f.top - 9], [x2, f.top - 5], [x2, f.top - 2],                       // the strip above
            [x1, f.bottom + 4], [x1, f.bottom + 9], [x1, f.bottom + 14], [x2, f.bottom + 4], [x2, f.bottom + 9], [x2, f.bottom + 14],  // the padding strip below
            [Math.ceil(f.left), Math.ceil(f.top)], [Math.floor(f.right) - 1, Math.ceil(f.top)], [Math.ceil(f.left), Math.floor(f.bottom) - 1], [Math.floor(f.right) - 1, Math.floor(f.bottom) - 1],   // the footer's own corners (outside Cancel's rounded ones)
          ];
          const got = await pixelsAt(s, pts);
          looked += pts.length;
          const i = got.px.findIndex((p) => !same(p, card));
          if (i !== -1 && !bad) bad = { scrollTop: st, point: pts[i].map(r1), colour: got.px[i], card, zone: i < 6 ? 'above the footer' : i < 12 ? 'below the footer' : 'a corner of the footer' };
        }
        ok(tag + 'at nine scroll offsets the strips above and below the footer and its corners are the card\'s own colour (' + looked + ' pixels)', !bad, bad);
      }
      // A tap on a row that is clear of the footer still picks it (so the two taps above did not pass because taps do nothing).
      await scrollCard(page, 'mid');
      const rowTap = await page.evaluate(() => {
        const f = document.querySelector('.ecl-btns').getBoundingClientRect(), d = document.querySelector('.ecl-dlg').getBoundingClientRect();
        const rows = Array.from(document.querySelectorAll('.ecl-dlg button.ecl-row')).filter((b) => { const r = b.getBoundingClientRect(); return r.top >= Math.max(d.top, 0) + 120 && r.bottom <= Math.min(f.top - 14, window.innerHeight); });
        if (!rows.length) return null;
        const r = rows[rows.length - 1].getBoundingClientRect();
        return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
      });
      ok(tag + 'control: a customer row is in clear view above the footer', !!rowTap, 'none');
      if (rowTap) {
        await page.touchscreen.tap(rowTap.x, rowTap.y);
        await page.waitForFunction(() => window.__r !== undefined, null, { timeout: 3000, polling: 50 }).catch(() => {});
        const got = await page.evaluate(() => window.__r);
        ok(tag + 'a tap on a customer in clear view above the footer picks that customer', !!got && got.action === 'attach' && /^ZZ\d+$|^L/.test(String(got.id || '')), JSON.stringify(got));
      }
      await closeCard(page);

      // ── 3. Cancel, Esc, the backdrop ───────────────────────────────────
      console.log('\n3. a real tap on Cancel, Esc and the backdrop');
      await openCard(page, 'lone');
      await scrollCard(page, 'mid');
      m = await page.evaluate(snap);
      if (m.cancel.bottom <= m.inner[1]) await page.touchscreen.tap((m.cancel.left + m.cancel.right) / 2, (m.cancel.top + m.cancel.bottom) / 2);
      await page.waitForFunction(() => window.__r !== undefined, null, { timeout: 3000, polling: 50 }).catch(() => {});
      let res = await page.evaluate(() => ({ r: window.__r, open: !!document.querySelector('.ecl-back') }));
      ok(tag + 'a real touch tap on Cancel, mid-list, closes the card and answers cancel', !!res.r && res.r.action === 'cancel' && !res.open, JSON.stringify(res));
      await closeCard(page);

      await openCard(page, 'lone');
      await scrollCard(page, 'mid');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => window.__r !== undefined, null, { timeout: 3000, polling: 50 }).catch(() => {});
      res = await page.evaluate(() => ({ r: window.__r, open: !!document.querySelector('.ecl-back') }));
      ok(tag + 'Esc still cancels, mid-list', !!res.r && res.r.action === 'cancel' && !res.open, JSON.stringify(res));

      await openCard(page, 'lone');
      await scrollCard(page, 'mid');
      await page.touchscreen.tap(6, Math.round(vp.h / 2));
      await page.waitForFunction(() => window.__r !== undefined, null, { timeout: 3000, polling: 50 }).catch(() => {});
      res = await page.evaluate(() => ({ r: window.__r, open: !!document.querySelector('.ecl-back') }));
      ok(tag + 'a tap on the backdrop (outside the card) still cancels', !!res.r && res.r.action === 'cancel' && !res.open, JSON.stringify(res));
      await closeCard(page);

      // ── 4. Tab ─────────────────────────────────────────────────────────
      console.log('\n4. Tab through the whole list');
      await openCard(page, 'lone');
      // `strip` is the height of the footer's strip above it (::before) and `ring` how far the focus ring reaches outside the focused box (outline width + offset):
      // both are read from the page, so the numbers follow the theme. `under` is how far the ring's lower edge is below the TOP OF THE STRIP (<= 0 is clear of it).
      const probe = () => page.evaluate(() => {
        const a = document.activeElement, f = document.querySelector('.ecl-btns'), d = document.querySelector('.ecl-dlg');
        if (!a || !f || !d) return null;
        const r = a.getBoundingClientRect(), fr = f.getBoundingClientRect(), dr = d.getBoundingClientRect();
        const acs = getComputedStyle(a), strip = parseFloat(getComputedStyle(f, '::before').height) || 0;
        const ring = acs.outlineStyle === 'none' ? 0 : (parseFloat(acs.outlineWidth) || 0) + (parseFloat(acs.outlineOffset) || 0);
        return { row: !!(a.closest && a.closest('.ecl-rows')), foot: !!(a.closest && a.closest('.ecl-btns')), search: a.classList.contains('ecl-search'),
          bottom: r.bottom, top: r.top, footTop: fr.top, cardTop: dr.top, st: d.scrollTop, strip, ring, under: r.bottom + ring - (fr.top - strip) };
      });
      let rowsSeen = 0, worstUnder = -1e9, worstAbove = -1e9, maxSt = 0, reachedFoot = null, stripH = 0, ringW = 0;
      for (let i = 0; i < 160 && !reachedFoot; i++) {
        await page.keyboard.press('Tab');
        const p = await probe();
        if (!p) break;
        maxSt = Math.max(maxSt, p.st);
        if (p.row) { rowsSeen++; worstUnder = Math.max(worstUnder, p.under); worstAbove = Math.max(worstAbove, p.cardTop - p.top); stripH = p.strip; ringW = p.ring; }
        if (p.foot) reachedFoot = p;
      }
      ok(tag + 'control: Tab walked all 100+ rows and the list scrolled to follow it', rowsSeen >= 100 && maxSt > 0, JSON.stringify({ rowsSeen, maxSt }));
      ok(tag + 'control: the footer has a strip above it and a focused row has a focus ring (the two numbers the next check stands on)', stripH > 0 && ringW > 0, JSON.stringify({ stripH, ringW }));
      ok(tag + 'no row Tab reaches is left under the footer or its strip, focus ring included (WCAG 2.2 focus not obscured)', rowsSeen >= 100 && stripH > 0 && ringW > 0 && worstUnder <= 0.5, 'the worst row\'s ring ends ' + r1(worstUnder) + 'px below the top of the strip above the footer (strip ' + stripH + 'px, ring ' + ringW + 'px)');
      ok(tag + 'the first footer button Tab reaches is on screen', !!reachedFoot && reachedFoot.top >= 0 && reachedFoot.bottom <= vp.h, JSON.stringify(reachedFoot));
      // From the last button the trap wraps to the search box, as before.
      for (let i = 0; i < 4; i++) {
        const last = await page.evaluate(() => { const b = Array.from(document.querySelectorAll('.ecl-btns button')); return document.activeElement === b[b.length - 1]; });
        if (last) break;
        await page.keyboard.press('Tab');
      }
      await page.keyboard.press('Tab');
      ok(tag + 'Tab from Cancel wraps to the search box (the focus trap is unchanged)', await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('ecl-search')), 'focus is on ' + await page.evaluate(() => document.activeElement && document.activeElement.className));
      await closeCard(page);

      // ── 5. the keyboard ────────────────────────────────────────────────
      console.log('\n5. the keyboard up (search box focused)');
      for (const scrolled of [0, 60]) {
        const kt = tag + 'keyboard' + (scrolled ? ' (visual viewport scrolled ' + scrolled + 'px)' : '') + ': ';
        await openCard(page, 'lone');
        await page.evaluate((a) => { document.querySelector('.ecl-search').focus(); window.__setKb(a.kb, a.top); }, { kb: vp.kb, top: scrolled });
        await page.waitForFunction(() => document.documentElement.classList.contains('nbd-kb-open'), null, { timeout: 4000, polling: 50 }).catch(() => {});
        await page.waitForTimeout(150);
        m = await page.evaluate(snap);
        ok(kt + 'control: keyboard-viewport.js noticed it (nbd-kb-open, --nbd-vv-h ' + (vp.h - vp.kb) + 'px, --nbd-vv-top ' + scrolled + 'px)', m.kbOpen && m.kbVars.h === (vp.h - vp.kb) + 'px' && m.kbVars.top === scrolled + 'px', JSON.stringify(m.kbVars));
        for (const where of ['top', 'end']) {
          await scrollCard(page, where === 'top' ? 0 : 'end');
          m = await page.evaluate(snap);
          const q = reachable(m);
          const t = kt + where + ' of the list: ';
          ok(t + 'Cancel is fully above the keyboard, inside the visible area', q.inView, q.why);
          ok(t + 'a hit test at Cancel finds Cancel', q.hit, q.why);
          ok(t + 'the whole card is inside the visible area (fitted to it, not the whole screen)', m.card.top >= m.vv.top - 0.5 && m.card.bottom <= m.vv.bottom + 0.5, JSON.stringify({ card: [r1(m.card.top), r1(m.card.bottom)], visible: [m.vv.top, m.vv.bottom] }));
          ok(t + 'Cancel is at least 44px tall', m.cancel.height >= 44, m.cancel.height);
        }
        await page.evaluate(() => window.__setKb(0, 0));
        await page.waitForFunction(() => !document.documentElement.classList.contains('nbd-kb-open'), null, { timeout: 4000, polling: 50 }).catch(() => {});
        await page.waitForTimeout(100);
        m = await page.evaluate(snap);
        const q = reachable(m);
        ok(kt + 'when the keyboard goes the card has the whole screen again, with Cancel in place', !m.kbOpen && q.inView && q.hit && m.back.top <= 0.5 && m.back.bottom >= m.inner[1] - 0.5, JSON.stringify({ kb: m.kbOpen, back: [r1(m.back.top), r1(m.back.bottom)], why: q.why }));
        await closeCard(page);
      }
      // a search that narrows the list, then the keyboard
      await openCard(page, 'lone');
      await page.fill('.ecl-search', 'Customer 1');
      await page.waitForTimeout(250);
      await page.evaluate((kb) => window.__setKb(kb, 0), vp.kb);
      await page.waitForFunction(() => document.documentElement.classList.contains('nbd-kb-open'), null, { timeout: 4000, polling: 50 }).catch(() => {});
      await page.waitForTimeout(150);
      m = await page.evaluate(snap);
      ok(tag + 'control: the search narrowed the list to a few dozen customers and the keyboard is up', m.rowCount >= 10 && m.rowCount < 100 && m.kbOpen, JSON.stringify({ rows: m.rowCount, kb: m.kbOpen }));
      for (const where of ['top', 'end']) {
        await scrollCard(page, where === 'top' ? 0 : 'end');
        m = await page.evaluate(snap);
        const q = reachable(m);
        ok(tag + 'a search, keyboard up, ' + where + ': Cancel is fully above the keyboard and is what a hit test finds', q.inView && q.hit, q.why);
      }
      await closeCard(page);

      // ── 6. Create without a customer: two buttons ──────────────────────
      console.log('\n6. with a second button (Create without a customer)');
      await openCard(page, 'skip');
      m = await page.evaluate(snap);
      ok(tag + 'control: two buttons in the footer, and the list scrolls', m.btnHeights.length === 2 && m.sh >= m.ch * 3, JSON.stringify({ btns: m.btnHeights, sh: m.sh, ch: m.ch }));
      for (const where of ['open', 'mid', 'end']) {
        if (where !== 'open') await scrollCard(page, where);
        m = await page.evaluate(snap);
        const q = reachable(m);
        const t = tag + 'two buttons, ' + where + ': ';
        ok(t + 'the whole footer, Cancel included, is on screen and Cancel is what a hit test finds', q.inView && q.hit && m.foot.top >= 0 && m.foot.bottom <= m.inner[1], q.why);
        ok(t + 'the footer is at the foot of the card, both buttons are 44px or taller and it clears the home indicator', q.footed && m.btnHeights.every((h) => h >= 44) && m.inner[1] - m.foot.bottom >= INSET_BOTTOM, JSON.stringify({ btns: m.btnHeights, gap: m.inner[1] - m.foot.bottom, why: q.why }));
      }
      m = await page.evaluate(snap);
      ok(tag + 'two buttons, end: the last customer, the label and the note end above the (taller) footer', m.lastRowBottom <= m.foot.top + 0.5 && m.labelBottom <= m.foot.top + 0.5 && m.noteBottom <= m.foot.top + 0.5, JSON.stringify({ lastRow: m.lastRowBottom, label: m.labelBottom, note: m.noteBottom, footTop: m.foot.top }));
      await closeCard(page);
      // Tab with the taller footer: scroll-padding-bottom must clear the two-button footer too.
      await openCard(page, 'skip');
      let under2 = -1e9, rows2 = 0, foot2 = false;
      for (let i = 0; i < 160 && !foot2; i++) {
        await page.keyboard.press('Tab');
        const p = await probe();
        if (!p) break;
        if (p.row) { rows2++; under2 = Math.max(under2, p.under); }
        if (p.foot) foot2 = true;
      }
      ok(tag + 'two buttons: no row Tab reaches is left under the taller footer or its strip, focus ring included', rows2 >= 100 && under2 <= 0.5, 'rows ' + rows2 + ', the worst ring ends ' + r1(under2) + 'px below the top of the strip above the footer');
      await closeCard(page);

      // ── 7. the short confirm ───────────────────────────────────────────
      console.log('\n7. a short confirm card: nothing changes');
      await openCard(page, 'short');
      const flat = () => page.evaluate(() => {
        const d = document.querySelector('.ecl-dlg'), f = document.querySelector('.ecl-btns');
        const cs = getComputedStyle(d), dr = d.getBoundingClientRect(), fr = f.getBoundingClientRect();
        return { cardH: dr.height, cardTop: dr.top, sh: d.scrollHeight, ch: d.clientHeight, footTop: fr.top, footBottom: fr.bottom, below: dr.bottom - fr.bottom, own: parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth), position: getComputedStyle(f).position };
      });
      const pinned = await flat();
      ok(tag + 'control: the footer is the pinned kind here (position: sticky)', pinned.position === 'sticky', pinned.position);
      ok(tag + 'the card does not scroll, and its footer sits at the card\'s padding where the flow puts it', pinned.sh <= pinned.ch + 0.5 && Math.abs(pinned.below - pinned.own) <= 1, JSON.stringify(pinned));
      m = await page.evaluate(snap);
      ok(tag + 'both buttons are on screen, 44px or taller, and a hit test finds the last one', reachable(m).inView && reachable(m).hit && m.btnHeights.every((h) => h >= 44), JSON.stringify({ btns: m.btnHeights, why: reachable(m).why }));
      await page.evaluate(() => document.querySelector('.ecl-btns').style.setProperty('position', 'static', 'important'));
      const loose = await flat();
      ok(tag + 'control: with the footer left in the flow the same card is the same size (the pin moved nothing)', loose.position === 'static' && Math.abs(loose.cardH - pinned.cardH) <= 0.5 && Math.abs(loose.sh - pinned.sh) <= 0.5 && Math.abs(loose.footTop - pinned.footTop) <= 0.5, JSON.stringify({ pinned, loose }));
      await closeCard(page);

      // the same comparison on the long list at rest: pinning costs the card no height and no scroll length
      await openCard(page, 'lone');
      const longPinned = await flat();
      await page.evaluate(() => document.querySelector('.ecl-btns').style.setProperty('position', 'static', 'important'));
      const longLoose = await flat();
      ok(tag + 'the long list scrolls exactly as far with the footer pinned as with it left in the flow', longPinned.position === 'sticky' && longLoose.position === 'static' && Math.abs(longLoose.sh - longPinned.sh) <= 0.5 && Math.abs(longLoose.cardH - longPinned.cardH) <= 0.5, JSON.stringify({ longPinned, longLoose }));
      await closeCard(page);

      // ── 8. keyboard focus on the footer buttons ────────────────────────
      console.log('\n8. Shift+Tab into the footer: the focus ring is drawn all round, and the list does not move');
      // The theme's ring is a 2px outline with a 2px offset, so it lies 2 to 4px outside the button, inside the 12px strip above the footer and the 18px strip below
      // it. The strips are boxes of the footer drawn over the rows; they must sit BEHIND the footer's own content, or they paint over the top and bottom of the ring.
      // Each point is read before the focus (bare card) and after it (the ring); the card's own colour, taken from its side padding, is the reference.
      for (const kind of ['lone', 'skip', 'short']) {
        const kt = tag + { lone: 'one Cancel', skip: 'two buttons', short: 'short confirm' }[kind] + ': ';
        await openCard(page, kind);
        const where0 = () => page.evaluate(() => {
          const b = Array.from(document.querySelectorAll('.ecl-btns button')), a = b[b.length - 1], r = a.getBoundingClientRect(), d = document.querySelector('.ecl-dlg').getBoundingClientRect();
          return { l: r.left, t: r.top, r: r.right, b: r.bottom, cardLeft: d.left, cardTop: d.top, cardBottom: d.bottom };
        });
        const g = await where0();
        const w = g.r - g.l, cy = (g.t + g.b) / 2;
        const pts = [
          [g.l + w * 0.25, g.t - 3], [g.l + w * 0.5, g.t - 3], [g.l + w * 0.75, g.t - 3],     // 3px above the button: the middle of the ring's top edge
          [g.l + w * 0.25, g.b + 3], [g.l + w * 0.5, g.b + 3], [g.l + w * 0.75, g.b + 3],     // 3px below it: the middle of the ring's bottom edge
          [g.l - 3, cy], [g.r + 3, cy],                                                       // 3px left and right of it
          [g.cardLeft + 6, (g.cardTop + g.cardBottom) / 2],                                   // the card's own colour
        ];
        const bare = await pixelsAt(s, pts);
        const cardColour = bare.px[8];
        // (the points to the left and right of it can carry the faint glow of a primary button next to it, so only the strips above and below are held to the exact colour)
        ok(kt + 'control: before the focus the points 3px above and 3px below the last footer button are the card\'s own colour', bare.px.slice(0, 6).every((p) => same(p, cardColour)), JSON.stringify(bare.px));
        await page.keyboard.press('Shift+Tab');   // from the card: a keyboard focus on the last footer button, so :focus-visible matches
        await page.waitForTimeout(150);
        const f = await page.evaluate(() => {
          const b = Array.from(document.querySelectorAll('.ecl-btns button')), a = document.activeElement, cs = getComputedStyle(a);
          return { last: a === b[b.length - 1], fv: a.matches(':focus-visible'), outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0, offset: parseFloat(cs.outlineOffset) || 0 };
        });
        const g2 = await where0();
        ok(kt + 'control: Shift+Tab lands on the last footer button as a keyboard focus (:focus-visible) with a 2px-or-wider outline, and the button did not move',
          f.last && f.fv && f.outline !== 'none' && f.width >= 2 && Math.abs(g2.t - g.t) <= 0.5 && Math.abs(g2.l - g.l) <= 0.5, JSON.stringify({ f, g, g2 }));
        const ringed = await pixelsAt(s, pts);
        ok(kt + 'control: the ring is drawn at the left and right of the button (those two points changed with the focus: the screenshot can see it)', !same(ringed.px[6], bare.px[6]) && !same(ringed.px[7], bare.px[7]), JSON.stringify({ left: [bare.px[6], ringed.px[6]], right: [bare.px[7], ringed.px[7]] }));
        ok(kt + 'the ring is drawn above the button: the strip above the footer is not painted over it', [0, 1, 2].every((i) => !same(ringed.px[i], cardColour)), JSON.stringify({ above: ringed.px.slice(0, 3), card: cardColour }));
        ok(kt + 'the ring is drawn below the button: the strip below the footer is not painted over it', [3, 4, 5].every((i) => !same(ringed.px[i], cardColour)), JSON.stringify({ below: ringed.px.slice(3, 6), card: cardColour }));
        await closeCard(page);
      }
      // The footer is pinned, so a button in it is already on screen; focusing it must not scroll the list underneath it. (scroll-padding-bottom, which keeps a
      // tabbed-to ROW clear of the footer, counts the pinned buttons as sitting in the part of the card a focus scrolls away from, and Chromium moves the list
      // by about half a screen per press to centre a button that cannot move.)
      for (const kind of ['lone', 'skip']) {
        for (const at of ['open', 'mid', 'end']) {
          const kt = tag + (kind === 'lone' ? 'one Cancel' : 'two buttons') + ', ' + at + ': ';
          await openCard(page, kind);
          if (at !== 'open') await scrollCard(page, at);
          const st0 = await page.evaluate(() => document.querySelector('.ecl-dlg').scrollTop);
          const nb = await page.evaluate(() => document.querySelectorAll('.ecl-btns button').length);
          const moved = [];
          let inFoot = 0;
          for (let i = 0; i < nb; i++) {
            await page.keyboard.press('Shift+Tab');
            await page.waitForTimeout(80);
            const p = await probe();
            if (p && p.foot) inFoot++;
            moved.push(p ? Math.round(p.st - st0) : 'none');
          }
          ok(kt + 'control: Shift+Tab walked back through all ' + nb + ' footer button' + (nb > 1 ? 's' : ''), inFoot === nb, JSON.stringify({ inFoot, nb }));
          ok(kt + 'Shift+Tab to ' + (nb > 1 ? 'each footer button' : 'Cancel') + ' leaves the list where it was (it moved ' + moved.join(', ') + 'px)', moved.every((d) => typeof d === 'number' && Math.abs(d) <= 1), JSON.stringify(moved));
          // one more press: back into the list. The list still follows the keyboard there (the last row is brought clear of the footer and its strip, ring included).
          await page.keyboard.press('Shift+Tab');
          await page.waitForTimeout(120);
          const back = await probe();
          ok(kt + 'control: the next Shift+Tab lands on the last customer, and that row is clear of the footer and its strip, ring included', !!back && back.row && back.under <= 0.5, JSON.stringify(back));
          if (at === 'open') ok(kt + 'control: the list does follow the keyboard into the list (it scrolled to that last row)', !!back && back.st - st0 > 100, JSON.stringify({ from: st0, to: back && back.st }));
          await closeCard(page);
        }
      }

      ok(tag + 'no page errors', s.pageErrors.length === 0, s.pageErrors.join(' | '));
      await s.ctx.close();
    }
  } finally {
    await browser.close();
    await srv.close();
  }
  report();
})().catch((e) => { console.error(e); process.exit(1); });

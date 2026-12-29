/**
 * tests/portal-jump-bar-2026-12-22.test.js
 *
 * The customer's project page in Chromium: the jump bar (Sign, Pay, Photos,
 * Message), the long photo gallery folded to its newest six, and the one quiet
 * "Need something else?" line. The page and its scripts are the real files in
 * docs/ with the headers they are served with; the view the server would send
 * is made up here. No network.
 *
 * Needs a browser, so it runs in ci.yml's "E-sign suites" job beside
 * portal-page-polish, not in the node bucket.
 * Run: node tests/portal-jump-bar-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { effectiveHeaders } = require('./lib/hosting-headers');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); }
}

// ── a made-up job ──────────────────────────────────────────────────────
const HOST = 'https://nobigdealwithjoedeal.com';
const TOKEN = 'JumpBarTok0123456789';
const SIGN = HOST + '/pro/esign.html?t=SignTok0123456789';
const DAY = 86400000;
// Newest first, as the server sends them: p1 is the newest.
const photos = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), url: HOST + '/assets/images/roofing-1.webp', phase: ['After', 'During', 'Before'][i % 3], atMs: Date.now() - i * DAY, source: 'rep' }));
const BAL = { kind: 'balance', amountCents: 100000, totalOwedCents: 100000, stripePaymentLink: 'https://buy.stripe.com/test_abc' };
const job = (over) => Object.assign({
  homeowner: { firstName: 'Pat', address: '1 Test St, Loveland, OH 45140' }, rep: { displayName: 'Casey Test', phone: '5555550188' },
  company: { name: 'Test Exteriors', isNbd: false, colors: { accent: '#F2C14E' } },
  estimate: { id: 'e1', grandTotal: 5000, signatureStatus: 'sent', signUrl: SIGN }, balance: BAL, photos: photos(20),
}, over || {});
const signed = { id: 'e1', grandTotal: 5000, signatureStatus: 'signed' };

const FB = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const phone = (width, height) => ({ viewport: { width: width || 375, height: height || 812 }, isMobile: true, hasTouch: true });
const DESK = { viewport: { width: 1280, height: 900 } };
let browser;
// views: the view on open, then the one each later refresh gets (the last one repeats).
async function portal(views, opts) {
  const o = opts || {};
  const list = [].concat(views);
  const ctx = await browser.newContext(Object.assign({ serviceWorkers: 'block' }, o.ctx || phone()));
  const errors = [];
  let n = 0;
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    if (/^(data|blob|about):/.test(req.url())) return route.continue();
    const u = new URL(req.url());
    if (/cloudfunctions\.net$/.test(u.hostname)) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const body = u.pathname === '/getHomeownerPortalView' ? list[Math.min(n++, list.length - 1)] : { ok: true, messages: [] };
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
    }
    const file = path.join(ROOT, 'docs', u.pathname);
    if (u.origin === HOST && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const h = {};
      for (const [k, v] of Object.entries(effectiveHeaders(FB, u.pathname.replace(/\.html$/, '')))) h[k] = v && typeof v === 'object' ? v.value : v;
      return route.fulfill({ status: 200, headers: Object.assign(h, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }), body: fs.readFileSync(file) });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  if (o.clock) await page.clock.install();
  await page.goto(HOST + '/pro/portal.html?token=' + TOKEN + (o.query || ''));
  await page.waitForSelector('#mainWrap .card');
  await page.waitForTimeout(o.clock ? 0 : 150);
  return { ctx, page, errors };
}
const shown = (page) => page.locator('#jumpBar a:visible').allInnerTexts().then((t) => t.map((s) => s.trim()).join(' '));
const box = (page, sel) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width }; });
const contrast = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
  const layers = []; for (let p = el; p; p = p.parentElement) layers.unshift(getComputedStyle(p).backgroundColor);
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1);
  layers.forEach((c) => { g.fillStyle = c; g.fillRect(0, 0, 1, 1); });
  const lum = () => { const d = g.getImageData(0, 0, 1, 1).data; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(d[0]) + 0.7152 * f(d[1]) + 0.0722 * f(d[2]); };
  const bg = lum(); g.fillStyle = getComputedStyle(el).color; g.fillRect(0, 0, 1, 1); const fg = lum();
  return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
});
async function section(name, fn) {
  console.log('\n' + name);
  try { await fn(); } catch (e) { ok(name + ': got to the end', false, e.message.split('\n')[0]); }
}

(async () => {
  browser = await chromium.launch();

  await section('Only what this job has right now', async () => {
    const cases = [
      ['everything', job(), 'Sign Pay Photos Message'],
      ['signed and paid up', job({ estimate: signed, balance: null }), 'Photos Message'],
      ['the signing link is not here yet', job({ estimate: { id: 'e1', grandTotal: 5000, signatureStatus: 'sent' }, balance: null }), 'Photos Message'],
      ['an add-on waits for a signature', job({ estimate: signed, balance: null, photos: [], otherEstimates: [{ id: 'e2', grandTotal: 900, signatureStatus: 'sent', signUrl: SIGN }] }), 'Sign Message'],
      ['nothing is due yet', job({ estimate: signed, photos: photos(2), balance: { kind: 'held', amountCents: 0 } }), 'Photos Message'],
      ['a bank payment is on its way', job({ estimate: signed, photos: photos(2), balance: Object.assign({}, BAL, { processingCents: 100000 }) }), 'Photos Message'],
      ['a balance with no way to pay it here', job({ estimate: signed, photos: photos(2), balance: Object.assign({}, BAL, { stripePaymentLink: null, linkPending: true }) }), 'Photos Message'],
      ['a second invoice is the one to pay', job({ estimate: signed, photos: [], balance: { kind: 'held', amountCents: 0 }, otherBalances: [BAL] }), 'Pay Message'],
      ['one thing only', job({ estimate: signed, balance: null, photos: [] }), ''],
    ];
    for (const [name, v, want] of cases) {
      const p = await portal(v);
      ok(name + ': ' + (want || 'no bar'), (await shown(p.page)) === want && (await p.page.isVisible('#jumpBar')) === !!want, await shown(p.page));
      await p.ctx.close();
    }
    const r = await portal(job(), { query: '&preview=1' });
    ok('the rep’s preview: no Message', (await shown(r.page)) === 'Sign Pay Photos', await shown(r.page));
    await r.ctx.close();
  });

  for (const [name, ctx] of [['320px phone', phone(320, 568)], ['375px phone', phone()], ['desktop', DESK]]) {
    await section('Going there: ' + name, async () => {
      const p = await portal(job(), { ctx: Object.assign({ reducedMotion: 'reduce' }, ctx) });
      const desk = name === 'desktop';
      ok('it is a named navigation', (await p.page.getByRole('navigation', { name: 'Jump to' }).count()) === 1);
      const small = await p.page.locator('#jumpBar a').evaluateAll((a) => a.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length);
      ok('every link is finger-sized and nothing is wider than the page', small === 0 && (await p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, small);
      ok('another company’s light colour reads on it (4.5:1)', (await contrast(p.page, '#jumpBar a')) >= 4.5, await contrast(p.page, '#jumpBar a'));
      for (const [label, card] of [['Sign', '[data-jump="sign"]'], ['Pay', '[data-jump="pay"]'], ['Photos', '#portalPhotoCard'], ['Message', '#pm-card']]) {
        await p.page.locator('#jumpBar a', { hasText: label }).click();
        const at = await p.page.locator(card).evaluate((c) => { const h = document.activeElement; const r = h.getBoundingClientRect(); const top = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
          return { heading: h.getAttribute('role') === 'heading' && c.contains(h), clear: h.contains(top) }; });
        ok(label + ': focus is on the section’s heading, and the bar does not cover it', at.heading && at.clear, JSON.stringify(at));
      }
      const bar = await box(p.page, '#jumpBar');
      ok(desk ? 'it stays at the top' : 'it stays at the bottom', desk ? bar.top === 0 : Math.abs(bar.bottom - ctx.viewport.height) < 1, JSON.stringify(bar));
      const pill = await box(p.page, '#livePill');
      ok('the Live label is clear of it', pill.bottom <= bar.top || pill.top >= bar.bottom, JSON.stringify(pill));
      await p.page.evaluate(() => scrollTo(0, 1e6)); await p.page.waitForTimeout(100);
      const end = await box(p.page, '#portalFooter');
      ok('at the end of the page the footer is clear of it', desk || end.bottom <= (await box(p.page, '#jumpBar')).top + 1, JSON.stringify(end));
      ok('the address does not change, so Back still leaves the page', !(await p.page.evaluate(() => location.hash)));
      await p.page.locator('#portalPhotoGrid .ph-tile').first().click(); await p.page.waitForSelector('#ph-viewer[open]');
      ok('the photo viewer is on top of it', await p.page.evaluate(() => { const r = document.getElementById('jumpBar').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#ph-viewer'); }));
      ok('no page error', p.errors.length === 0, p.errors.join(' | '));
      await p.ctx.close();
    });
  }

  await section('Moving there', async () => {
    const jumps = async (reducedMotion) => {
      const p = await portal(job(), { ctx: Object.assign({ reducedMotion }, phone()) });
      const y = await p.page.evaluate(() => { document.querySelector('#jumpBar [data-jump-to="message"]').click(); return scrollY; });
      await p.ctx.close(); return y;
    };
    ok('it glides', (await jumps('no-preference')) < 50);
    ok('…and with reduced motion it is there at once', (await jumps('reduce')) > 500);
  });

  await section('The keyboard on a phone', async () => {
    const p = await portal(job());
    await p.page.locator('#pm-text').tap();
    ok('while a box is being typed in, the bar steps aside', !(await p.page.isVisible('#jumpBar')));
    await p.page.locator('#pm-text').pressSequentially('Hello');
    await p.page.evaluate(() => { document.getElementById('pm-text').blur(); });
    ok('…it does not jump back under a tap on Send', !(await p.page.isVisible('#jumpBar')));
    await p.page.waitForTimeout(600);
    ok('…and it comes back after', await p.page.isVisible('#jumpBar'));
    await p.ctx.close();
    const d = await portal(job(), { ctx: DESK });
    await d.page.locator('#pm-text').click();
    ok('CONTROL: with a real keyboard it stays', await d.page.isVisible('#jumpBar'));
    await d.ctx.close();
  });

  await section('The 30-second refresh', async () => {
    const paid = job({ estimate: signed, balance: null, photos: photos(21) });
    const p = await portal([job(), paid, job({ estimate: signed, balance: null, photos: photos(22) })], { clock: true });
    await p.page.evaluate(() => { const b = document.getElementById('jumpBar'); b.dataset.same = '1'; window.blinks = 0;
      new MutationObserver((m) => { if (b.hidden || m.some((x) => x.target === b)) window.blinks++; }).observe(b, { attributes: true, attributeFilter: ['hidden'], childList: true }); });
    await p.page.locator('#jumpBar [data-jump-to="photos"]').focus();
    await p.page.clock.runFor(31000);
    await p.page.waitForFunction(() => document.querySelectorAll('#portalPhotoGrid .ph-tile').length === 21);
    ok('signed and paid meanwhile: Sign and Pay go', (await shown(p.page)) === 'Photos Message', await shown(p.page));
    ok('…it is the same bar, it never blinked, and focus is where it was', await p.page.evaluate(() => document.getElementById('jumpBar').dataset.same === '1' && window.blinks === 0 && document.activeElement.getAttribute('data-jump-to') === 'photos'));
    await p.page.keyboard.press('Enter');
    await p.page.locator('#portalPhotoMore').click();
    await p.page.locator('#portalPhaseTabs [data-phase="During"]').click();
    await p.page.locator('#jumpBar [data-jump-to="photos"]').click();
    await p.page.clock.runFor(31000);
    await p.page.waitForFunction(() => /22 photos/.test(document.getElementById('portalPhotoCard').textContent));
    ok('focus on a section’s heading is on the same heading after', await p.page.evaluate(() => document.activeElement.matches('#portalPhotoCard > .card-label')));
    ok('the gallery stays open, on the tab the customer picked', !(await p.page.isVisible('#portalPhotoMore')) && (await p.page.locator('.ph-tile:visible').count()) === 7
      && (await p.page.getAttribute('[data-phase="During"]', 'aria-pressed')) === 'true', await p.page.locator('.ph-tile:visible').count());
    await p.ctx.close();

    const q = await portal([job(), paid], { clock: true });
    await q.page.locator('#jumpBar [data-jump-to="pay"]').focus();
    await q.page.clock.runFor(31000);
    await q.page.waitForFunction(() => document.querySelectorAll('.ph-tile').length === 21);
    ok('the focused link went away: focus is on the next one, not lost', await q.page.evaluate(() => document.activeElement.getAttribute('data-jump-to') === 'photos'));
    await q.ctx.close();
  });

  await section('A long gallery', async () => {
    const ids = (page) => page.locator('.ph-tile:visible').evaluateAll((t) => t.map((e) => e.dataset.photoId).join(' '));
    const p = await portal(job());
    ok('the newest six first', (await ids(p.page)) === 'p1 p2 p3 p4 p5 p6', await ids(p.page));
    ok('…and a button that says how many there are', (await p.page.textContent('#portalPhotoMore')) === 'See all 20 photos', await p.page.textContent('#portalPhotoMore'));
    await p.page.locator('#portalPhaseTabs [data-phase="Before"]').click();
    ok('a tab with six or fewer shows them all, no button', (await p.page.locator('.ph-tile:visible').count()) === 6 && !(await p.page.isVisible('#portalPhotoMore')));
    await p.page.locator('#portalPhaseTabs [data-phase="After"]').click();
    ok('a tab with seven: the six newest, and its own count', (await ids(p.page)) === 'p1 p4 p7 p10 p13 p16' && (await p.page.textContent('#portalPhotoMore')) === 'See all 7 photos', await ids(p.page));
    await p.page.locator('#portalPhaseTabs [data-phase="all"]').click();
    await p.page.locator('.ph-tile').nth(5).click(); await p.page.locator('.ph-viewer-next').click();
    ok('the viewer goes on past the six', (await p.page.textContent('.ph-viewer-count')) === '7 of 20', await p.page.textContent('.ph-viewer-count'));
    await p.page.locator('.ph-viewer-close').click();
    await p.page.locator('#portalPhotoMore').click();
    ok('the button opens the rest behind them, and focus is on the first new one', (await ids(p.page)).startsWith('p1 p2 p3 p4 p5 p6 p7 ') && (await p.page.locator('.ph-tile:visible').count()) === 20 && !(await p.page.isVisible('#portalPhotoMore'))
      && await p.page.evaluate(() => document.activeElement.dataset.photoId === 'p7'));
    await p.ctx.close();
    const s = await portal(job({ photos: photos(6) }));
    ok('CONTROL: six photos are as before: Before, During, After, no button', (await ids(s.page)) === 'p3 p6 p2 p5 p1 p4' && !(await s.page.isVisible('#portalPhotoMore')), await ids(s.page));
    await s.ctx.close();
    const pr = await portal(job());
    await pr.page.emulateMedia({ media: 'print' });
    ok('on paper: every photo, no bar', (await pr.page.locator('.ph-tile:visible').count()) === 20 && !(await pr.page.isVisible('#jumpBar')));
    await pr.ctx.close();
  });

  await section('Need something else?', async () => {
    const p = await portal(job({ company: { name: 'No Big Deal Home Solutions', isNbd: true }, rep: { displayName: 'Casey Test', calcomUsername: 'casey' }, bookingUrl: 'https://cal.com/casey' }));
    const n = await p.page.locator('.book-more a').count();
    ok('one closed line in place of the row of buttons', n > 0 && (await p.page.locator('.book-more a:visible').count()) === 0 && (await p.page.locator('#book-card a.btn').count()) === 1, n);
    await p.page.click('.book-more summary');
    const h = await p.page.locator('.book-more a').evaluateAll((a) => Math.min(...a.map((e) => e.getBoundingClientRect().height)));
    ok('…a tap opens it, with finger-sized links', (await p.page.locator('.book-more a:visible').count()) === n && h >= 44, h);
    await p.ctx.close();
  });

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

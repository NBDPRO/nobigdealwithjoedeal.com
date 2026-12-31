/**
 * tests/portal-page-polish-2026-12-22.test.js
 *
 * The three pages a customer opens from a text (their project, the estimate,
 * the signing page), driven in Chromium the way a customer drives them:
 * typing, tapping, going offline, waiting for the 30-second refresh. The two
 * views come from the REAL handlers in functions/portal.js over the stubbed
 * world in tests/lib/doc-link-world.js. Made-up data, no network.
 *
 * Needs a browser and functions/ dependencies, so it runs in ci.yml's
 * "E-sign suites" job, not the node bucket.
 * Run: node tests/portal-page-polish-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ROOT, W, resetWorld, mkReq, mkRes, flush, Timestamp, fnPath } = require('./lib/doc-link-world');
const { effectiveHeaders } = require('./lib/hosting-headers');
const PORTAL = require(fnPath('portal.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); }
}

// ── made-up company, customer and estimate ─────────────────────────────
const DAY = 86400000;
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';   // the default company
const TEN = 'tenantTest01';
const TOKEN = 'PagePolishTok0123456789';
const HOST = 'https://nobigdealwithjoedeal.com';
const ago = (d) => Timestamp.fromMillis(Date.now() - d * DAY);
const LIGHT = '#F2C14E';
const estimate = (over, own) => Object.assign({ userId: own || NBD, companyId: own || NBD, leadId: 'L1', grandTotal: 5000, total: 5000, tier: 'better',
  createdAt: ago(5), number: 'EST-1', sentAt: ago(4), signatureStatus: 'none', rows: [{ desc: 'Shingles', qty: '10 SQ', total: 5000 }] }, over || {});
function world(own, leadOver, docs, brand) {
  resetWorld(Object.assign({
    ['portal_tokens/' + TOKEN]: { leadId: 'L1', ownerUid: own, companyId: own, expiresAt: Timestamp.fromMillis(Date.now() + 20 * DAY), uses: 0, maxUses: 100 },
    'leads/L1': Object.assign({ userId: own, companyId: own, firstName: 'Pat', lastName: 'Sample', address: '1 Test St, Loveland, OH 45140', stage: 'estimate_submitted' }, leadOver || {}),
    ['users/' + own]: { displayName: "Casey O'Test", phone: '5555550188', calcomUsername: 'casey' },
  }, own === TEN ? { ['companyProfile/' + TEN]: { brand: Object.assign({ legalName: 'Test Exteriors', colors: { accent: LIGHT } }, brand || {}) } } : {}, docs || {}));
}
async function handler(name, body) {
  const r = mkRes();
  await PORTAL[name](mkReq({ method: 'POST', body }), r); await flush();
  return { status: r.statusCode, body: r.body };
}
const view = async () => (await handler('getHomeownerPortalView', { token: TOKEN })).body;

// ── the site, from docs/, with the headers it is served with ───────────
const FB = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true };
let browser;
// api: { functionName: 'offline' | { status, body } | (n) => either }; opts: { ctx, clock }
async function open(url, api, opts) {
  const o = opts || {};
  const ctx = await browser.newContext(Object.assign({ serviceWorkers: 'block', timezoneId: 'America/New_York' }, o.ctx || PHONE));
  const calls = {};
  const errors = [];
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    if (/^(data|blob|about):/.test(req.url())) return route.continue();
    const u = new URL(req.url());
    if (/cloudfunctions\.net$/.test(u.hostname)) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const name = u.pathname.slice(1);
      calls[name] = (calls[name] || 0) + 1;
      let a = (api || {})[name];
      if (typeof a === 'function') a = await a(calls[name]);
      if (a === 'offline') return route.abort('internetdisconnected');
      if (!a) a = PORTAL[name] && /View$/.test(name) ? await handler(name, JSON.parse(req.postData() || '{}')) : { status: 200, body: name === 'getPortalMessages' ? { messages: [] } : { ok: true } };
      return route.fulfill({ status: a.status || 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(a.body) });
    }
    if (o.other) { const a = await o.other(u); if (a) return route.fulfill(a); }
    if (u.pathname === '/wide-logo.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="440" height="88"><rect width="440" height="88" fill="#0F4C5C"/></svg>' });
    const file = path.join(ROOT, 'docs', u.pathname);
    if (u.origin === HOST && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const h = {};
      for (const [k, v] of Object.entries(effectiveHeaders(FB, u.pathname.replace(/\.html$/, '')))) h[k] = v && typeof v === 'object' ? v.value : v;
      return route.fulfill({ status: 200, headers: Object.assign(h, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }), body: fs.readFileSync(file) });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  if (o.clock) await page.clock.install();
  await page.goto(HOST + url);
  return { ctx, page, calls, errors };
}
const PORTAL_URL = '/pro/portal.html?token=' + TOKEN;
const EST_URL = '/pro/estimate-view.html?token=' + TOKEN + '&estimateId=e1';
const portal = async (api, opts) => { const x = await open(PORTAL_URL, api, opts); await x.page.waitForSelector('#mainWrap .card'); return x; };
const estPage = async (opts) => { const x = await open(EST_URL, null, opts); await x.page.waitForSelector('.ev-grand'); return x; };

// Contrast of an element's text on what is painted behind it.
const contrast = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
  const layers = []; for (let p = el; p; p = p.parentElement) layers.unshift(getComputedStyle(p).backgroundColor);
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1);
  layers.forEach((c) => { g.fillStyle = c; g.fillRect(0, 0, 1, 1); });
  const lum = () => { const d = g.getImageData(0, 0, 1, 1).data; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(d[0]) + 0.7152 * f(d[1]) + 0.0722 * f(d[2]); };
  const bg = lum(); g.fillStyle = getComputedStyle(el).color; g.fillRect(0, 0, 1, 1); const fg = lum();
  return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
});
const bg = (page, sel) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);

const PNG = { name: 'roof.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

// A page that never gets to the next step fails its section, not the run.
async function section(name, fn) {
  console.log('\n' + name);
  try { await fn(); } catch (e) { ok(name + ': got to the end', false, e.message.split('\n')[0]); }
}

(async () => {
  browser = await chromium.launch();

  await section('Another company’s colours', async () => {
    world(TEN, null, { 'estimates/e1': estimate(null, TEN), 'leads/L1/documents/d1': { type: 'contract', htmlPath: 'documents/x/L1/d1.html', sharedWithHomeowner: true, createdAt: ago(1), userId: TEN } });
    for (const accent of [LIGHT, '#1f6f8b', '#808080']) {
      W.docs['companyProfile/' + TEN].brand.colors = { accent };
      const p = await portal();
      await p.page.locator('.cb-slot').first().click();
      await p.page.waitForTimeout(300);   // the chip fades to its picked colour
      const low = [];
      for (const s of ['.progress-action', '#est-card .btn', '#cuh-pick', '#cb-send', '.cb-slot', '.big-num', '.progress-all summary', '.hero-brand', '.btn-ghost', '.progress-next-label', '#portalFooter a']) {
        const c = await contrast(p.page, s); if (c < 4.5) low.push(s + ' ' + c.toFixed(2));
      }
      ok('project page, ' + accent + ': every button and coloured word reads (4.5:1)', low.length === 0, low.join(', '));
      ok('project page, ' + accent + ': the page’s own buttons and the generated ones are one colour', (await bg(p.page, '#est-card .btn')) === (await bg(p.page, '#cuh-pick')));
      await p.ctx.close();
      const e = await estPage();
      const lowE = [];
      for (const s of ['.ev-grand-val', '.ev-grand-lbl', '.ev-cta-row .ghost']) { const c = await contrast(e.page, s); if (c < 4.5) lowE.push(s + ' ' + c.toFixed(2)); }
      ok('estimate page, ' + accent + ': the total and the buttons read (4.5:1)', lowE.length === 0, lowE.join(', '));
      await e.ctx.close();
    }
    world(NBD, null, { 'estimates/e1': estimate() });
    const n = await portal();
    ok('CONTROL: the default company keeps its orange with white on it', (await bg(n.page, '#cuh-pick')) === 'rgb(189, 87, 40)' && (await n.page.locator('#cuh-pick').evaluate((x) => getComputedStyle(x).color)) === 'rgb(255, 255, 255)'
      && (await n.page.locator('.big-num').evaluate((x) => getComputedStyle(x).color)) === 'rgb(189, 87, 40)');
    await n.ctx.close();
  });

  await section('The 30-second refresh and what the customer is in the middle of', async () => {
    world(NBD, { stage: 'closed', warranty: { tier: 'preferred', installDate: '2026-11-20' } }, { 'estimates/e1': estimate({ signatureStatus: 'signed', signedAt: ago(60), signedPrice: { totalCents: 500000 } }) });
    const first = await view();
    const changed = JSON.parse(JSON.stringify(first));
    changed.photos = Array.from({ length: 9 }, (_, i) => ({ id: 'new' + i, url: HOST + '/assets/images/roofing-1.webp', phase: 'After' }));
    const p = await portal({ getHomeownerPortalView: (n) => ({ body: n > 1 ? changed : first }) }, { clock: true });
    await p.page.fill('#cb-note', 'call my cell');
    await p.page.locator('.cb-slot').nth(1).click();
    await p.page.fill('#wc-issue', 'drip by the chimney');
    await p.page.locator('.cr-star').nth(3).click();
    await p.page.setInputFiles('#cuh-file', PNG);
    await p.page.waitForSelector('#cuh-send');
    await p.page.locator('#pm-text').pressSequentially('We have a question');
    const top = await p.page.locator('#pm-text').evaluate((e) => e.getBoundingClientRect().top);
    await p.page.clock.runFor(31000);
    await p.page.waitForSelector('#portalPhotoGrid .ph-tile');
    const S = await p.page.evaluate(() => ({ msg: document.getElementById('pm-text').value, focus: document.activeElement.id, note: document.getElementById('cb-note').value, cb: document.getElementById('cb-send').disabled,
      issue: document.getElementById('wc-issue').value, stars: [...document.querySelectorAll('.cr-star')].filter((b) => b.textContent === '★').length, photo: !!document.getElementById('cuh-send'),
      ids: [...document.querySelectorAll('#mainWrap > .card')].map((c) => c.id).filter(Boolean), top: document.getElementById('pm-text').getBoundingClientRect().top }));
    ok('the refresh drew the nine new photos', (await p.page.locator('.ph-tile').count()) === 9);
    ok('…and the half-written message is still there, still being typed in', S.msg === 'We have a question' && S.focus === 'pm-text', JSON.stringify(S));
    ok('…so are the picked time and its note, the stars, the claim and the chosen photo', S.note === 'call my cell' && !S.cb && S.issue === 'drip by the chimney' && S.stars === 4 && S.photo, JSON.stringify(S));
    ok('…each card once, in the page’s order', S.ids.length === new Set(S.ids).size && S.ids.indexOf('portalPhotoCard') < S.ids.indexOf('cuh-card') && S.ids.indexOf('cuh-card') < S.ids.indexOf('pm-card') && S.ids.indexOf('pm-card') < S.ids.indexOf('cb-card'), S.ids.join());
    ok('…and the box did not move under the customer’s thumb', Math.abs(S.top - top) < 3, top + ' → ' + S.top);
    await p.page.locator('#pm-text').pressSequentially(' about gutters');
    await p.page.click('#pm-send');
    await p.page.waitForFunction(() => document.getElementById('pm-text').value === '');
    ok('…the kept Send button sends once', p.calls.sendPortalMessage === 1, p.calls.sendPortalMessage);
    await p.page.click('#cb-send'); await p.page.waitForSelector('#cb-status:visible');
    ok('a name with an apostrophe reads right in the thank-you', (await p.page.innerText('#cb-status')) === "✓ Got it! Casey O'Test will reach out.", await p.page.innerText('#cb-status'));
    await p.page.click('#wc-send'); await p.page.waitForSelector('#wc-status:visible');
    ok('…and in the claim’s', (await p.page.innerText('#wc-status')) === "✓ Got it! Casey O'Test will follow up.", await p.page.innerText('#wc-status'));
    ok('no page error', p.errors.length === 0, p.errors.join(' | '));
    await p.ctx.close();

    // A rating saved on the server replaces the stars, whatever was picked.
    const rated = JSON.parse(JSON.stringify(changed)); rated.rating = { canRate: true, submitted: true, stars: 5 };
    const q = await portal({ getHomeownerPortalView: (n) => ({ body: n > 1 ? rated : first }) }, { clock: true });
    await q.page.locator('.cr-star').nth(3).click();
    await q.page.clock.runFor(31000); await q.page.waitForSelector('.ph-tile');
    ok('a rating the server already has replaces the stars', (await q.page.locator('#cr-card').count()) === 0);
    await q.ctx.close();
  });

  await section('The link stops working while the page is open', async () => {
    world(NBD, null, { 'estimates/e1': estimate() });
    const p = await portal({ getHomeownerPortalView: async (n) => (n > 1 ? { status: 410, body: { code: 'expired' } } : { body: await view() }) }, { clock: true });
    ok('CONTROL: the Live label shows while it works', (await p.page.locator('#livePill').count()) === 1);
    await p.page.clock.runFor(31000); await p.page.waitForSelector('#liveBanner');
    ok('the notice is red and read out at once', (await bg(p.page, '#liveBanner')) === 'rgb(220, 38, 38)' && (await p.page.getAttribute('#liveBanner', 'role')) === 'alert', await bg(p.page, '#liveBanner'));
    await p.page.clock.runFor(20000);
    ok('it is still there 20 seconds later, and the Live label is gone', (await p.page.locator('#liveBanner').count()) === 1 && (await p.page.locator('#livePill').count()) === 0);
    await p.ctx.close();
  });

  await section('Offline, and the phone keyboard', async () => {
    world(NBD, { stage: 'closed', warranty: { tier: 'preferred' } }, { 'estimates/e1': estimate({ signatureStatus: 'signed', signedAt: ago(60), signedPrice: { totalCents: 500000 } }) });
    const p = await portal({ sendPortalMessage: 'offline', requestCallback: 'offline', reportWarrantyClaim: 'offline', submitCustomerRating: 'offline', uploadHomeownerPhoto: 'offline' });
    const said = [];
    await p.page.locator('.cb-slot').first().click(); await p.page.click('#cb-send');
    await p.page.fill('#wc-issue', 'drip'); await p.page.click('#wc-send');
    await p.page.locator('.cr-star').first().click(); await p.page.click('#cr-send');
    await p.page.setInputFiles('#cuh-file', PNG); await p.page.click('#cuh-send');
    for (const s of ['#cb-status', '#wc-status', '#cr-status', '#cuh-status']) { await p.page.waitForFunction((x) => /connection|error/i.test(document.querySelector(x).textContent), s); said.push(await p.page.innerText(s)); }
    ok('every form says to check the connection, in plain words', said.every((t) => t === 'Check your connection and try again.'), said.join(' | '));
    await p.page.locator('#pm-text').pressSequentially('First line'); await p.page.keyboard.press('Enter'); await p.page.keyboard.type('second');
    ok('on a phone Return starts a new line', (await p.page.inputValue('#pm-text')) === 'First line\nsecond' && !p.calls.sendPortalMessage, await p.page.inputValue('#pm-text'));
    ok('…and the box does not say Enter sends', !/Enter/.test(await p.page.getAttribute('#pm-text', 'placeholder')));
    await p.page.click('#pm-send'); await p.page.waitForSelector('.pm-bubble span');
    const retry = p.page.locator('.pm-bubble span', { hasText: 'Tap to retry' });
    await retry.waitFor();
    ok('“Tap to retry” is readable on the bubble', (await contrast(p.page, '.pm-bubble span')) >= 4.5, await contrast(p.page, '.pm-bubble span'));
    await p.page.fill('#pm-text', 'again'); await p.page.click('#pm-send'); await p.page.waitForTimeout(300);
    ok('two in a row that did not go both offer it', (await retry.count()) === 2, await retry.count());
    ok('the photo button does not force the camera', (await p.page.getAttribute('#cuh-file', 'capture')) === null);
    await p.ctx.close();
    const d = await portal(null, { ctx: { viewport: { width: 1280, height: 900 } } });
    await d.page.locator('#pm-text').pressSequentially('Hello'); await d.page.keyboard.press('Enter'); await d.page.waitForTimeout(300);
    ok('CONTROL: with a keyboard and mouse Enter still sends, and the box says so', d.calls.sendPortalMessage === 1 && /Enter to send/.test(await d.page.getAttribute('#pm-text', 'placeholder')));
    await d.ctx.close();

    let up = false;
    const x = await open(PORTAL_URL, { getHomeownerPortalView: () => (up ? null : 'offline') });
    await x.page.waitForSelector('.error-state'); up = true;
    await x.page.click('.error-state button'); await x.page.waitForSelector('#mainWrap .card');
    ok('a page that could not load has a Try again button, and it loads the project', true);
    await x.ctx.close();
    const y = await open(PORTAL_URL, { getHomeownerPortalView: { status: 410, body: { code: 'expired' } } });
    await y.page.waitForSelector('.error-state');
    ok('…and an expired link, where trying again cannot help, has none', (await y.page.locator('.error-state button').count()) === 0);
    await y.ctx.close();
  });

  // J-135 A17: the calendar was cut off in the middle of the month. Cal.com says how tall it is.
  await section('The booking calendar', async () => {
    world(NBD, { stage: 'new', trades: ['gutters'] });
    const cal = (msg) => ({ ctx: { viewport: { width: 1280, height: 900 } }, other: (u) => (u.hostname === 'cal.com'
      ? { contentType: 'text/html', body: '<body>calendar<script>parent.postMessage(' + JSON.stringify(msg) + ',"*")</script>' } : null) });
    const said = (h) => ({ originator: 'CAL', type: '__dimensionChanged', data: { iframeHeight: h, iframeWidth: 700 } });
    const tall = (p) => p.page.locator('.cal-embed').evaluate((f) => Math.round(f.getBoundingClientRect().height));
    const p = await portal(null, cal(said(1445)));
    ok('it is the gutter calendar', /\/gutter-siding-estimate\?/.test(await p.page.getAttribute('.cal-embed', 'src')), await p.page.getAttribute('.cal-embed', 'src'));
    await p.page.locator('#book-card').scrollIntoViewIfNeeded();
    await p.page.waitForFunction(() => document.querySelector('.cal-embed').style.height !== '');
    ok('the frame takes the height the calendar asks for', (await tall(p)) === 1445, await tall(p));
    ok('no adjuster meeting among the other visits (A20)', !/adjuster-meeting/.test(await p.page.innerHTML('#book-card')));
    await p.page.evaluate(() => window.postMessage({ originator: 'CAL', type: '__dimensionChanged', data: { iframeHeight: 60 } }, '*'));
    await p.page.waitForTimeout(100);
    ok('only the calendar’s own frame can set it', (await tall(p)) === 1445, await tall(p));
    await p.ctx.close();
    const q = await portal(null, cal(said(999999)));
    await q.page.locator('#book-card').scrollIntoViewIfNeeded();
    await q.page.waitForFunction(() => document.querySelector('.cal-embed').style.height !== '');
    ok('and never past a sane height', (await tall(q)) === 2600, await tall(q));
    await q.ctx.close();
  });

  // J-135 A18: the last photo stayed up under the next one's number, and the first opened on black.
  await section('The photo viewer', async () => {
    const shot = (id) => ({ ['photos/' + id]: { userId: NBD, companyId: NBD, leadId: 'L1', sharedWithHomeowner: true, createdAt: ago(1), url: 'https://firebasestorage.googleapis.com/v0/b/x/o/' + id + '.jpg?alt=media' } });
    world(NBD, { stage: 'new' }, Object.assign(shot('p1'), shot('p2'), shot('p3')));
    const held = [];
    let hold = false;
    const pic = { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#345"/></svg>' };
    const p = await portal(null, { other: async (u) => { if (!/^\/portal-file\//.test(u.pathname)) return null; if (hold) await new Promise((r) => held.push(r)); return pic; } });
    const stage = () => p.page.evaluate(() => { const s = document.querySelector('.ph-viewer-stage'), i = s.querySelector('.ph-viewer-img');
      return { state: s.dataset.photo, imgs: s.querySelectorAll('img').length, seen: i.getClientRects().length > 0, loading: s.querySelector('.ph-viewer-wait').getClientRects().length > 0, count: document.querySelector('.ph-viewer-count').textContent, src: i.getAttribute('src') }; });
    const hrefs = await p.page.locator('#portalPhotoGrid .ph-tile').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
    hold = true;
    await p.page.locator('#portalPhotoGrid .ph-tile').first().click();
    let s = await stage();
    ok('while a photo loads it says so, and shows no picture', s.state === 'loading' && s.loading && !s.seen, JSON.stringify(s));
    await p.page.keyboard.press('ArrowRight');
    s = await stage();
    ok('the next number never has the last photo under it', s.count === '2 of 3' && s.src === hrefs[1] && s.imgs === 1 && !s.seen, JSON.stringify(s));
    hold = false; held.splice(0).forEach((r) => r());
    await p.page.waitForSelector('.ph-viewer-stage[data-photo="shown"]');
    s = await stage();
    ok('it appears once it is in, and it is the right one', s.seen && !s.loading && s.src === hrefs[1], JSON.stringify(s));
    await p.ctx.close();
  });

  await section('What the page says for the job it is', async () => {
    const signed = { 'estimates/e1': estimate({ signatureStatus: 'signed', signedAt: ago(9), signedPrice: { totalCents: 500000 } }) };
    for (const [stage, before] of [['contract_signed', true], ['crew_scheduled', true], ['install_in_progress', false], ['closed', false]]) {
      world(NBD, { stage, scheduledDate: stage === 'crew_scheduled' ? '2027-02-01' : '' }, signed);
      const p = await portal();
      ok(stage + ': “Questions before we start?” ' + (before ? 'shows' : 'does not show'), /Questions Before We Start/i.test(await p.page.textContent('#mainWrap')) === before);
      if (stage === 'crew_scheduled') {
        const done = parseInt(await p.page.innerText('.progress-count'), 10);
        ok('the bar has as many green pieces as “' + done + ' done” says', (await p.page.locator('.progress-seg[data-state="done"]').count()) === done, await p.page.locator('.progress-seg[data-state="done"]').count());
        const small = await p.page.locator('.cb-slot').evaluateAll((b) => b.filter((e) => e.getBoundingClientRect().height < 44).length);
        ok('the callback times are finger-sized', small === 0, small);
        ok('every card has a heading', await p.page.evaluate(() => [...document.querySelectorAll('#mainWrap > .card')].every((c) => c.querySelector('[role="heading"][aria-level="2"]'))));
      }
      await p.ctx.close();
    }
    world(NBD, { firstName: '', stage: 'new' });
    const g = await portal();
    ok('no first name on file: “Your project”', (await g.page.innerText('#heroTitle')) === 'Your project', await g.page.innerText('#heroTitle'));
    await g.ctx.close();
  });

  await section('The estimate page without an amount to show', async () => {
    const PENDING = 'Your rep is confirming the signed price.', NONE = 'Your rep is still putting the numbers together.';
    const both = async (name, docs, lead, want) => {
      world(NBD, lead, docs);
      const card = (await view()).estimate;
      const api = (await handler('getEstimateForView', { token: TOKEN, estimateId: 'e1' })).body.estimate;
      const e = await estPage(); const text = await e.page.innerText('#evRoot'); const p = await portal(); const ptext = await p.page.innerText('#est-card');
      ok(name + ': both pages say “' + want + '”', text.includes(want) && ptext.includes(want), text.replace(/\n+/g, ' / '));
      ok('…and neither shows an amount', !/\$\d/.test(text) && !/\$\d/.test(ptext), (text.match(/\$[\d,.]+/g) || []).join());
      ok('…nor does what the server sends', api.grandTotal === null && api.total === null && !api.tiers && !api.depositPlan && api.lines.every((l) => l.lineTotal == null) && !!api.pricePending === !!card.pricePending, JSON.stringify(api).slice(0, 250));
      await e.ctx.close(); await p.ctx.close();
    };
    await both('no total saved', { 'estimates/e1': estimate({ grandTotal: null, total: null, rows: [] }) }, null, NONE);
    await both('e-signed, no signed price on file', { 'estimates/e1': estimate({ signatureStatus: 'signed', signedAt: ago(3) }) }, { stage: 'contract_signed' }, PENDING);
    await both('signed by the job’s stage alone', { 'estimates/e1': estimate({ prices: { good: 4000, better: 5000 } }) }, { stage: 'contract_signed' }, PENDING);
    await both('signed on the deal page, no price kept', { 'estimates/e1': estimate(), 'deal_rooms/d1': { userId: NBD, companyId: NBD, leadId: 'L1', status: 'accepted' } }, null, PENDING);

    const amount = async (docs, lead) => { world(NBD, lead, docs); return (await handler('getEstimateForView', { token: TOKEN, estimateId: 'e1' })).body.estimate; };
    let a = await amount({ 'estimates/e1': estimate() });
    ok('CONTROL: not signed → the amount as before', a.grandTotal === 5000 && a.pricePending === false && a.lines[0].lineTotal === 5000);
    a = await amount({ 'estimates/e1': estimate({ signatureStatus: 'sent' }) }, { stage: 'contract_signed' });
    ok('CONTROL: out for signature → the amount being signed', a.grandTotal === 5000 && a.pricePending === false);
    a = await amount({ 'estimates/e1': estimate({ createdAt: ago(1) }), 'estimates/roof': estimate({ createdAt: ago(9), signatureStatus: 'signed', signedAt: ago(8), signedPrice: { totalCents: 900000 } }) }, { stage: 'contract_signed' });
    ok('CONTROL: an add-on beside the signed estimate keeps its amount', a.grandTotal === 5000 && a.pricePending === false);
    world(NBD, null, { 'estimates/e1': estimate({ grandTotal: 0, total: 0 }) });
    const z = await estPage();
    ok('CONTROL: a real $0 total still prints', (await z.page.innerText('.ev-grand-val')) === '$0');
    await z.ctx.close();

    world(TEN, null, { 'estimates/e1': estimate(null, TEN) }, { logoUrl: HOST + '/wide-logo.svg' });
    for (const width of [320, 375]) {
      const e = await estPage({ ctx: Object.assign({}, PHONE, { viewport: { width, height: 700 } }) });
      await e.page.waitForFunction(() => { const i = document.querySelector('.ev-brand-logo'); return i && i.complete; });
      const m = await e.page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { w: r('.ev-brand-logo').width, right: r('.ev-doc-title').right, over: document.documentElement.scrollWidth - innerWidth }; });
      ok('a wide logo and the title both fit a ' + width + 'px phone', m.w > 40 && m.right <= width && m.over <= 0, JSON.stringify(m));
      await e.ctx.close();
    }
  });

  await section('The signing page', async () => {
    const html = '<!doctype html><html><body>' + '<p>The agreement, line after line.</p>'.repeat(60)
      + '<script>addEventListener("message", function (e) { if (e.data && e.data.__nbd_sig === "finalize") parent.postMessage({ __nbd_sig: "finalized", ok: true, html: "<p>signed</p>" }, "*"); });</scr' + 'ipt></body></html>';
    const sign = async (submit) => { const x = await open('/pro/sign.html?token=SIGNTOKEN0123456789', { getSignDocument: { body: { html, docTypeName: 'Contract', companyName: 'Test Exteriors' } }, submitSignature: submit }); await x.page.waitForSelector('#spFoot', { state: 'visible' }); return x; };
    const c = await sign({ status: 410, body: { reason: 'expired', error: 'Ask your rep for a new one.' } });
    ok('CONTROL: the contract shows first', await c.page.isVisible('#spFrame'));
    await c.page.click('#spSubmit'); await c.page.waitForSelector('#spMsg', { state: 'visible' });
    ok('a notice replaces the contract instead of printing over it', !(await c.page.isVisible('#spFrame')) && (await bg(c.page, '#spMsg')) !== 'rgba(0, 0, 0, 0)', await bg(c.page, '#spMsg'));
    await c.ctx.close();
    const t = await sign('offline');
    await t.page.click('#spSubmit'); await t.page.waitForSelector('#toastContainer > div'); await t.page.waitForTimeout(400);
    ok('a notice that comes and goes does not cover Submit', await t.page.evaluate(() => { const r = document.getElementById('spSubmit').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id === 'spSubmit'; }));
    await t.ctx.close();
  });

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

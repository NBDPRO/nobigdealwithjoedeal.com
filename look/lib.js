// Shared by the look specs: made-up data straight into the emulators, pictures, and a fit check.
const path = require('path');
const fs = require('fs');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('emulators only');
if (!getApps().length) initializeApp({ projectId: 'nobigdeal-pro' });
const db = getFirestore(), auth = getAuth(), now = () => FieldValue.serverTimestamp();
const OUT = process.env.LOOK_OUT; fs.mkdirSync(OUT, { recursive: true });
const PHONE = { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' };
const DESK = { viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' };
const SIZES = [['phone', PHONE], ['desk', DESK]];
const creds = { email: process.env.PLAYWRIGHT_TEST_USER_EMAIL, password: process.env.PLAYWRIGHT_TEST_USER_PASSWORD };
const ownerUid = async () => (await auth.getUserByEmail(creds.email)).uid;
function note(size, what, data) { const l = JSON.stringify({ size, what, data }); console.log('LOOK ' + l); fs.appendFileSync(path.join(OUT, 'notes.txt'), l + '\n'); }
function watch(page, size) {
  page.on('pageerror', (e) => note(size, 'page error', String(e && e.message).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') note(size, 'console error', m.text().slice(0, 260)); });
  page.on('response', (r) => { if (r.status() >= 400) note(size, 'http ' + r.status(), r.url().slice(0, 200)); });
}
let n = 0;
async function shot(page, size, name, sel) {
  n++; const f = String(n).padStart(2, '0') + '-' + size + '-' + name + '.png';
  await page.screenshot({ path: path.join(OUT, f), timeout: 20000 }).catch((e) => note(size, 'no picture ' + name, e.message.slice(0, 200)));
  if (!sel) return;
  const r = await page.evaluate((s) => {
    const root = document.querySelector(s); if (!root) return { missing: s };
    const w = document.documentElement.clientWidth, out = [], small = [];
    const vis = (e) => { const b = e.getBoundingClientRect(), c = getComputedStyle(e); return b.width > 1 && b.height > 1 && c.visibility !== 'hidden' && c.opacity !== '0'; };
    root.querySelectorAll('*').forEach((e) => { if (!vis(e)) return; const b = e.getBoundingClientRect(); if (b.right > w + 1 || b.left < -1) out.push((e.tagName + '.' + e.className).slice(0, 60) + ' ' + Math.round(b.left) + '..' + Math.round(b.right)); });
    root.querySelectorAll('button,select,input:not([type=checkbox]):not([type=radio]):not([type=file]),summary,a[href]').forEach((e) => { if (!vis(e)) return; const b = e.getBoundingClientRect(); if (b.height < 43) small.push((e.textContent || e.name || e.id || '').trim().slice(0, 30) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height)); });
    return { pageWide: document.documentElement.scrollWidth - w, inner: root.scrollWidth - root.clientWidth, off: out.slice(0, 8), small: small.slice(0, 14) };
  }, sel).catch((e) => ({ failed: e.message.slice(0, 200) }));
  note(size, 'fit ' + name, r);
}
/** One step: a failure is written down with a picture, and the rest of the look goes on. */
async function step(page, size, name, fn) {
  try { await fn(); note(size, 'ok ' + name); return true; }
  catch (e) { note(size, 'FAILED ' + name, String(e && e.message).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 2600)); await shot(page, size, 'failed-' + name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)); return false; }
}
const row = (code, desc, quantity, unit, total) => ({ code, desc, qty: quantity.toFixed(2) + unit, rate: '$' + (total / quantity).toFixed(2), quantity, unit, total, retailTotal: total, materialTotal: total * 0.4, laborTotal: total * 0.5, materialCostPerUnit: total * 0.4 / quantity, laborCostPerUnit: total * 0.5 / quantity });
async function seed(uid, more) {
  const lead = db.collection('leads').doc(), est = db.collection('estimates').doc(), addr = (Date.now() % 9000 + 100) + ' Made Up Ln, Milford, OH 45150';
  await lead.set(Object.assign({ firstName: 'Pat', lastName: 'Sample' + (Date.now() % 100000), address: addr, email: 'pat@nbd.test', phone: '5135550' + String(100 + n).slice(-3), stage: 'estimate_submitted', userId: uid, companyId: uid, primaryEstimateId: est.id, createdAt: now(), updatedAt: now(), e2eTestData: true }, more.lead));
  await est.set(Object.assign({ userId: uid, companyId: uid, leadId: lead.id, builder: 'v2', owner: 'Pat Sample', addr, name: 'Made up roof', priceMode: 'line-item', prices: null, tier: 'better', selectedTier: 'better', materialMarkupPct: 0.25, overhead: 0, profit: 0, minJobApplied: false, createdAt: now(), updatedAt: now(), e2eTestData: true }, more.est));
  return { leadId: lead.id, estId: est.id };
}
/** First-run tour off, nothing sent out to error or map services. */
async function calm(ctx) {
  ctx.setDefaultTimeout(20000);
  await ctx.addInitScript(() => { try { localStorage.setItem('nbd-onboarding-complete', '1'); } catch (e) { /* none */ } });
  await ctx.route(/sentry\.io|nominatim\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}
/** The start screen has gone and the page can be seen. */
const started = (page) => page.waitForFunction(() => { const e = [...document.querySelectorAll('body *')].find((x) => x.children.length === 0 && /Starting your workspace/.test(x.textContent)); return !e || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); }, null, { timeout: 40000 });
module.exports = { calm, started, db, auth, now, OUT, PHONE, DESK, SIZES, creds, ownerUid, note, watch, shot, step, row, seed, FieldValue };

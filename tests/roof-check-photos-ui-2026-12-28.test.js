#!/usr/bin/env node
/*
 * roof-check-photos-ui-2026-12-28.test.js: the guided roof check list on the job's Photos tab and over the camera
 * (flag roofCheckPhotos), on a phone and a desktop, dark and light. The real customer-photo-hub.js, photo-engine.js,
 * photo-queue-store.js, photo-cache.js, nbd-modal.js, script-loader.js and dark-features.js run, with Chromium's
 * own made-up camera picture. Storage and Firestore are stood in for, so nothing is uploaded anywhere.
 *
 * Every job and photo is made up. NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml (E-sign suites
 * job: it has a browser). The rules have their own suite, roof-check-photos-2026-12-28.test.js, which needs none.
 * Run from tests/: node roof-check-photos-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ok, section, done } = require('./lib/src-kit').suite('Guided roof check photos, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish'];
// localhost, because a browser only hands the camera to a secure address.
const HOST = 'http://localhost';
const html = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD Pro</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}<body style="overflow:auto"><main style="padding:16px;max-width:720px;margin:0 auto"><div id="photosTab"></div></main><script src="/seed.js"></script>
${['script-loader', 'nbd-modal', 'photo-cache', 'customer-photo-hub', 'dark-features'].map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;
const PIC = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#6B7280"/><path d="M0 100h400M0 200h400M0 300h400M100 0v100M300 0v100M200 100v100M100 200v100M300 200v100" stroke="#374151" stroke-width="6"/></svg>';

const P = (id, tags, location) => ({ id, data: { leadId: 'pat', userId: 'owner-1', tags, location: location || '', url: 'https://pics.test/' + id, createdAt: '2026-03-09T15:00:00Z', phase: 'Before' } });
const PHOTOS = [P('a1', ['front_slope', 'overview']), P('a2', ['front_slope']), P('a3', [], 'Ridge'), P('a4', ['chimney']), P('a5', ['back_slope'])];

function seed(o) {
  return `window._user={uid:'owner-1'};window._userClaims=${JSON.stringify(o.claims || {})};window.db={};window._db={};window._storage={};window._auth={};
window._leads=[{id:'pat',userId:'owner-1',firstName:'Pat',lastName:'Example',address:'12 Sample St',stage:'inspected'}];
window.__writes=[];window.__toasts=[];window.__asked=[];window.__docs=[];window.__files=[];window.__up=true;window.__photosDown=${!!o.photosDown};
window.showToast=(m)=>window.__toasts.push(m);window.nbdConfirm=async(q)=>{window.__asked.push(q);return true;};
window.doc=(db,...p)=>p.join('/');window.collection=(db,...p)=>p.join('/');window.query=(c)=>c;window.where=()=>null;
window.getDocs=async(c)=>{if(window.__photosDown)throw new Error('no connection');return {forEach(f){if(c==='photos')${JSON.stringify(PHOTOS)}.forEach((x)=>f({id:x.id,data:()=>x.data}));}};};
window.updateDoc=async(ref,patch)=>{if(window.__deny)throw new Error('no connection');window.__writes.push([ref,JSON.parse(JSON.stringify(patch))]);};
${o.noCamera ? "Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{throw new Error('refused');}}});" : ''}
window.NBDFlags={on:${o.flag !== false},enabled(n){return n==='roofCheckPhotos'&&this.on;},isLoaded(){return true;}};
document.addEventListener('DOMContentLoaded',()=>window.CustomerPhotoHub.mount('photosTab','pat',{}));`;
}
const FIRE = {
  storage: "const up=()=>{if(!window.__up)throw new Error('no connection')};export const ref=(s,p)=>({p});export const uploadBytes=async(r)=>{up();window.__files.push(r.p)};export const getDownloadURL=async(r)=>'https://pics.test/'+encodeURIComponent(r.p);export const deleteObject=async()=>{};",
  firestore: "export const doc=(db,c,id)=>c+'/'+id;export const serverTimestamp=()=>({});export const getDoc=async()=>({exists:()=>false,data:()=>null});export const setDoc=async(r,d)=>{if(!window.__up)throw new Error('no connection');window.__docs.push([r,d])};export const updateDoc=setDoc;export const deleteDoc=async()=>{};export const collection=()=>'';export const query=()=>'';export const where=()=>'';export const orderBy=()=>'';export const getDocs=async()=>({docs:[],forEach(){}});",
  functions: "export const getFunctions=()=>({});export const httpsCallable=()=>async()=>({data:{}});",
};

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  async function open(size, o) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, timezoneId: 'America/New_York', permissions: ['camera'] });
    const pg = await cx.newPage(), errors = [], got = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'pics.test') return r.fulfill({ contentType: 'image/svg+xml', body: PIC });
      if (u.protocol === 'blob:' || u.protocol === 'data:') return r.continue();
      if (u.hostname !== 'localhost') { got.push('OUTSIDE ' + u.href); return r.abort(); }
      if (u.pathname === '/pro/dashboard') return r.fulfill({ contentType: 'text/html', body: html(o.theme || 'nbd-original') });
      if (u.pathname === '/seed.js') return r.fulfill({ contentType: 'text/javascript', body: seed(o) });
      const fb = /\/firebase-(\w+)\.js$/.exec(u.pathname);
      if (fb) return r.fulfill({ contentType: 'text/javascript', body: FIRE[fb[1]] || '' });
      got.push(u.pathname);
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto(HOST + '/pro/dashboard');
    return { pg, errors, got, close: () => cx.close() };
  }
  const shot = async (pg, name) => { if (!OUT) return; await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(OUT, name + '.png') }); };
  const row = (pg, id) => pg.locator(`#roofCheckModal [data-rc-part="${id}"]`);
  const openList = async (pg) => { await pg.locator('.rc-card [data-rc="open"]').click(); await pg.locator('#roofCheckModal.open .rc-list').first().waitFor(); };
  const cameraUp = async (pg) => { await pg.locator('.rc-cam').waitFor(); await pg.waitForFunction(() => { const x = document.getElementById('camera-video'); return x && x.videoWidth > 0; }); };
  const press = async (pg, n) => { const was = Number(await pg.locator('#cam-count').innerText()); await pg.locator('#capture-btn').click(); await pg.waitForFunction((c) => Number(document.getElementById('cam-count').textContent) === c, was + (n || 1)); };

  section('Who sees it');
  for (const [why, o] of [['flag off', { flag: false }], ['a viewer', { claims: { role: 'viewer', companyId: 'owner-1' } }]]) {
    const s = await open([390, 844], o);
    await s.pg.locator('.cph-cap').waitFor();
    await s.pg.waitForTimeout(500);
    ok(why + ': the Photos tab has no list', !(await s.pg.locator('.rc-card').count()));
    if (o.flag === false) ok('flag off: the file is never fetched', !s.got.some((u) => /roof-check-photos/.test(u)), s.got.join());
    await s.close();
  }

  for (const [name, theme, size] of [['phone', 'nbd-original', [390, 844]], ['desktop', 'nbd-original', [1280, 900]], ['phone-light', 'daylight', [390, 844]], ['desktop-light', 'daylight', [1280, 900]]]) {
    section(name);
    const { pg, errors, got, close } = await open(size, { theme });
    await pg.getByText('3 of 24 parts have photos').waitFor();
    ok('photos already on the job count, by tag or by location', /Missing: Front of House, Back Slope, Left Slope, Right Slope and 17 more/.test(await pg.locator('.rc-card').innerText()), await pg.locator('.rc-card').innerText());
    await shot(pg, name + '-1-photos-tab');
    await openList(pg);
    ok('the list says what is there and what is missing', /3 of 24 parts have photos, 21 still missing/.test(await pg.locator('.rc-sum').innerText()) && /2 photos/.test(await row(pg, 'front_slope').innerText()) && /1 of 2/.test(await row(pg, 'back_slope').innerText()) && /Missing/.test(await row(pg, 'valley').innerText()));
    ok('it asks for the same photos on a roof in good shape', /when the roof is in good shape/.test(await pg.locator('.rc-note').innerText()));
    ok('a part with photos has no "Not on this roof", and neither has the front of the house', !(await row(pg, 'ridge').locator('[data-rc="skip"]').count()) && !(await row(pg, 'house_front').locator('[data-rc="skip"]').count()));
    ok('every button is at least 44px tall', await pg.evaluate(() => Array.from(document.querySelectorAll('#roofCheckModal button, .rc-card button')).every((b) => b.offsetHeight >= 43.5)) || size[0] > 600);
    ok('nothing runs off the side', await pg.evaluate(() => { const m = document.querySelector('.rc-modal'); return m.scrollWidth <= m.clientWidth && document.documentElement.scrollWidth <= innerWidth; }));
    await shot(pg, name + '-2-list');
    await row(pg, 'skylight').locator('[data-rc="skip"]').click();
    await row(pg, 'skylight').locator('[data-rc="back"]').waitFor();
    ok('"Not on this roof" leaves the count and is saved on that job', /3 of 23/.test(await pg.locator('.rc-sum').innerText()) && await pg.evaluate(() => { const [ref, p] = window.__writes[0]; return ref === 'leads/pat' && Object.keys(p).join() === 'roofCheckList' && p.roofCheckList.skip.skylight === true; }));
    await shot(pg, name + '-3-skipped');

    await row(pg, 'back_slope').locator('[data-rc="shoot"]').click();
    await cameraUp(pg);
    ok('the camera names the part, how many it has, and the next one missing', /Back Slope/.test(await pg.locator('.rc-cam').innerText()) && /1 of 2/.test(await pg.locator('.rc-cam').innerText()) && /Next: Left Slope/.test(await pg.locator('.rc-cam').innerText()), await pg.locator('.rc-cam').innerText());
    ok('no tag-later hint or mode button on a guided shoot', !(await pg.locator('#cam-hint').isVisible()) && !(await pg.locator('#mode-btn').isVisible()));
    await shot(pg, name + '-4-camera');
    await press(pg);
    await pg.waitForFunction(() => /✓ 2 photos/.test(document.querySelector('.rc-cam').innerText));
    ok('after the shot the camera stays open on the same part', /Back Slope/.test(await pg.locator('.rc-cam').innerText()));
    await shot(pg, name + '-5-camera-done');
    await pg.waitForFunction(() => window.__docs.some((d) => /^photos\//.test(d[0])));
    ok('what was saved: where it was taken, and no condition', await pg.evaluate(() => { const d = window.__docs.find((x) => /^photos\//.test(x[0]))[1]; return d.leadId === 'pat' && d.tags.join() === 'back_slope' && d.location === 'Back Slope' && !d.description && !d.damageType; }));
    await pg.locator('[data-rc-cam="next"]').click();
    await pg.evaluate(() => { window.__up = false; });
    await press(pg);
    await pg.locator('[data-rc-cam="next"]').click();
    await pg.locator('[data-rc-cam="next"]').click();
    ok('Next goes to the next one missing', /Hip/.test(await pg.locator('.rc-cam').innerText()), await pg.locator('.rc-cam').innerText());
    await pg.locator('[data-rc-cam="skip"]').click();
    ok('"Not on this roof" works from the camera and moves on', /Valley/.test(await pg.locator('.rc-cam').innerText()) && await pg.evaluate(() => window._leads[0].roofCheckList.skip.hip === true && window._leads[0].roofCheckList.skip.skylight === true));
    await pg.locator('#cam-back-btn').click();
    ok('back from the camera is the list, not the tag-later sheet', await pg.locator('#roofCheckModal.open').isVisible() && !(await pg.locator('#pe-burst-done').count()));
    ok('a shot with no signal still counts on the list', /1 of 2/.test(await row(pg, 'left_slope').innerText()) && /2 photos/.test(await row(pg, 'back_slope').innerText()), await row(pg, 'left_slope').innerText());
    await pg.locator('#roofCheckModal [data-rc="close"]').click();
    ok('the Photos tab says the same as the list', /4 of 22 parts have photos/.test(await pg.locator('.rc-card').innerText()), await pg.locator('.rc-card').innerText());
    await openList(pg);
    ok('opened again: the shot still waiting on the phone is counted once', await pg.waitForFunction(() => /1 of 2/.test(document.querySelector('[data-rc-part="left_slope"]').innerText)).then(() => true, () => false) && /2 photos/.test(await row(pg, 'back_slope').innerText()));

    await pg.locator('[data-rc="new"]').click();
    await pg.waitForFunction(() => /^0 of 22 parts have photos/.test(document.querySelector('#roofCheckModal .rc-sum').innerText));
    ok('a new check starts the count again and says every photo stays', await pg.evaluate(() => /Every photo stays on the job/.test(window.__asked[0]) && !!window._leads[0].roofCheckList.since && window._photoCache.pat.length >= 5) && /Counting photos since/.test(await pg.locator('.rc-note').innerText()));
    await pg.evaluate(() => { window.__deny = true; });
    await row(pg, 'porch').locator('[data-rc="skip"]').click();
    await pg.waitForFunction(() => window.__toasts.some((t) => /Not saved: no connection/.test(t)));
    ok('a mark that did not save says so and goes back', /Missing/.test(await row(pg, 'porch').innerText()) && await pg.evaluate(() => window._leads[0].roofCheckList.skip.hip === true));
    ok('no page errors, and nothing left the site', errors.length === 0 && !got.some((u) => /^OUTSIDE http/.test(u)), errors.concat(got.filter((u) => /^OUTSIDE/.test(u))).join(' | '));
    await close();
  }

  section('When things fail');
  {
    const s = await open([390, 844], { noCamera: true });
    await s.pg.getByText('3 of 24 parts have photos').waitFor();
    await openList(s.pg);
    const [chooser] = await Promise.all([s.pg.waitForEvent('filechooser'), row(s.pg, 'gutter').locator('[data-rc="shoot"]').click()]);
    await chooser.setFiles({ name: 'gutter.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a real picture') });
    await s.pg.waitForFunction(() => /1 photo/.test(document.querySelector('[data-rc-part="gutter"]').innerText));
    ok('no camera: it asks for a photo instead, and files it under the part that was pressed', await s.pg.evaluate(() => window.__asked.length === 1));
    await s.close();
  }
  {
    const s = await open([390, 844], { photosDown: true });
    await s.pg.locator('.rc-card [data-rc="open"]').click();
    await s.pg.getByText('did not load, so the list cannot say what is missing').waitFor();
    ok('photos that did not load are never called missing', !(await s.pg.locator('.rc-row').count()));
    await s.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

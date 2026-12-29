#!/usr/bin/env node
/*
 * shingle-color-check-ui-2026-12-28.test.js: the shingle color check on screen (flag shingleColorCheck), on a phone
 * and a desktop, dark and light: the panel under Production on the customer page, the job sheet's line, and the
 * line in "Tomorrow's installs" on the dashboard. The real production.js, script-loader.js and dark-features.js
 * load the real files, so "off" is checked by what the browser fetches.
 *
 * Every customer is made up; the clock is set to Mar 10, 2027. NBD_SHOTS=<folder> keeps the pictures.
 * Wired by name in ci.yml (E-sign suites job: it has a browser). The rules have their own suite,
 * shingle-color-check-2026-12-28.test.js, which needs none.
 * Run from tests/: node shingle-color-check-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Shingle color check, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const page = K.read('docs/pro/customer.html');
const STYLES = page.split('<style').slice(1).map((s) => '<style' + s.split('</style>')[0] + '</style>').join('');
const CSS = ['theme-system', 'ui-primitives', 'mobile-polish', 'production', 'customer-phone-order'];
const CUST = '<div class="ui-page" style="padding:16px;max-width:760px;margin:0 auto"><div class="content-grid cpo-overview" style="display:block"><div><div class="panel" id="productionPanel" hidden></div></div></div></div>';
const DASH = '<main style="padding:16px;max-width:760px;margin:0 auto"><div class="panel" id="schedPlanPanel"><div class="panel-body" id="schedTomorrow" hidden></div><div class="panel-body" id="schedBusyStrip" hidden></div></div></main>';
const html = (theme, kind) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD Pro</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}${kind === 'dash' ? '<link rel="stylesheet" href="/pro/css/dashboard-app.css">' : STYLES}<body style="overflow:auto">${kind === 'dash' ? DASH : CUST}<script src="/seed.js"></script>
${['script-loader', 'schedule-window', 'schedule-planner-logic', 'production-logic', 'production'].concat(kind === 'dash' ? ['dark-features'] : []).map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

// A made-up wrapper label, drawn, so nobody's real product photo is in the repo.
const label = (color, bg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 360"><rect width="480" height="360" fill="#6b7078"/><g transform="rotate(-4 240 180)"><rect x="50" y="70" width="380" height="220" fill="#f3efe6"/><rect x="50" y="70" width="380" height="54" fill="${bg}"/><text x="240" y="107" font-family="Arial" font-size="28" font-weight="700" fill="#fff" text-anchor="middle">SAMPLE SHINGLES</text><text x="240" y="190" font-family="Arial" font-size="${color.length > 10 ? 40 : 54}" font-weight="700" fill="#1c1c1c" text-anchor="middle">${color.toUpperCase()}</text><text x="240" y="235" font-family="Arial" font-size="20" fill="#444" text-anchor="middle">33.3 sq ft · 3 bundles per square</text><rect x="150" y="252" width="180" height="22" fill="#1c1c1c"/></g></svg>`;
const FILES = { '/made-up/charcoal.svg': label('Charcoal', '#4a4f57'), '/made-up/other.svg': label('Weathered Wood', '#6a5a48') };

const SHEET = { estimateId: 'e1', jobId: 'j1', shingle: 'GAF Timberline HDZ', color: 'Charcoal', text: 'Roof: 24 SQ with waste, 7/12 pitch\nShingle: GAF Timberline HDZ\nColor: Charcoal\nWork:\n- Tear off one layer' };
const LEAD = (x) => Object.assign({ id: 'job1', userId: 'owner-1', firstName: 'Pat', lastName: 'Example', address: '12 Sample St, Cincinnati, OH', phone: '555-0100', stage: 'crew_scheduled', activeJobId: 'j1', subType: 'full_replacement', scheduledDate: '2027-03-11', crewSheet: SHEET, permitNotRequired: true }, x);

function seed(o) {
  return `window._user={uid:'owner-1'};window._userClaims=${JSON.stringify(o.claims || {})};window.db={};window.serverTimestamp=()=>'ts';
window._leadDoc=${JSON.stringify(o.lead || LEAD())};window._customerId=window._leadDoc.id;window._customerEstimates=[];window._estimates=[];
window._leads=${JSON.stringify(o.leads || [])};if(${!!o.dash}){window._customerId=null;}
window._allPhotos=${JSON.stringify(o.photos || [])};window.__writes=[];window.__toasts=[];window.__up=[];window.showToast=(m)=>window.__toasts.push(m);
window.doc=(db,...p)=>p.join('/');window.collection=(db,...p)=>p.join('/');window.query=(c)=>c;window.where=()=>null;
window.getDocs=async()=>({forEach(){}});window.getDoc=async(r)=>({exists:()=>false,data:()=>null});
window.updateDoc=async(ref,patch)=>{if(window.__deny)throw new Error('no connection');window.__writes.push([ref,patch]);};
window.PhotoEngine={uploadFromFile:async(id,file,tags,desc)=>{window.__up.push([id,file.name,tags,desc]);const p={id:'new'+window.__up.length,leadId:id,url:'/made-up/'+(/other/.test(file.name)?'other':'charcoal')+'.svg'};window._allPhotos.unshift(p);return p;}};
window.NBDFlags={on:${o.flag !== false},enabled(n){return n==='shingleColorCheck'&&this.on;},isLoaded(){return true;}};`;
}

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  async function open(kind, size, o) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await cx.newPage(), errors = [], got = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.clock.setFixedTime(new Date('2027-03-10T14:00:00Z'));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') { if (!/fonts\.g/.test(u.hostname)) got.push('OUTSIDE ' + u.href); return r.abort(); }
      if (/^\/pro\/(customer|dashboard)$/.test(u.pathname)) return r.fulfill({ contentType: 'text/html', body: html(o.theme || 'nbd-original', kind) });
      if (u.pathname === '/seed.js') return r.fulfill({ contentType: 'text/javascript', body: seed(Object.assign({ dash: kind === 'dash' }, o)) });
      if (FILES[u.pathname]) return r.fulfill({ contentType: 'image/svg+xml', body: FILES[u.pathname] });
      got.push(u.pathname);
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto('http://nbd.test/pro/' + (kind === 'dash' ? 'dashboard#/schedule' : 'customer'));
    await pg.locator(kind === 'dash' ? '#schedTomorrow .pr-tom' : '#productionPanel .pr-strip').first().waitFor();
    return { pg, errors, got, close: () => cx.close() };
  }
  const panel = (pg) => pg.locator('#shingleCheck');
  const shot = async (pg, name) => { if (!OUT) return; await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true }); };
  const pick = (pg, name) => pg.locator('[data-sc-file]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('made up') });
  const jobSheet = async (pg) => { await pg.locator('[data-pr-action="sheet"]').click(); const t = await pg.locator('#prSheetPreview').innerText(); const st = pg.locator('[data-pr-step="permit"]'); await st.click(); await st.click(); return t; };

  section('Off');
  {
    const s = await open('cust', [1280, 900], { flag: false });
    await s.pg.waitForTimeout(400);
    ok('flag off: no panel, the file is never fetched, and the job sheet is as it was', await panel(s.pg).count() === 0 && !s.got.some((u) => /shingle-color/.test(u)) && !/Before tear-off/.test(await jobSheet(s.pg)), s.got.join());
    await s.pg.evaluate(() => { window.NBDFlags.on = true; window.dispatchEvent(new Event('nbd:flags-loaded')); });
    await panel(s.pg).waitFor();
    ok('switched on later, it appears without a reload', true);
    await s.close();
    const d = await open('dash', [1280, 900], { flag: false, leads: [LEAD()] });
    await d.pg.waitForTimeout(400);
    ok('flag off: nothing on the dashboard either', await d.pg.locator('.sc-tom').count() === 0 && !d.got.some((u) => /shingle-color/.test(u)));
    await d.close();
    const g = await open('cust', [1280, 900], { lead: LEAD({ crewSheet: null, subType: 'gutters' }) });
    await g.pg.waitForFunction(() => !!window.NBDShingleCheck);
    ok('a gutter job has no panel', !(await panel(g.pg).count()));
    await g.close();
    const v = await open('cust', [1280, 900], { claims: { role: 'viewer' }, lead: LEAD({ shingleCheck: { jobId: 'j1', photoId: 'gone', color: 'Charcoal', result: '' } }) });
    await panel(v.pg).waitFor();
    ok('a viewer sees it and cannot change it', await v.pg.locator('#shingleCheck input, #shingleCheck [data-sc-act="right"]').count() === 0);
    await v.pg.locator('.sc-empty', { hasText: 'deleted' }).waitFor();
    ok('a photo that was deleted says so', true);
    await v.close();
  }

  for (const [name, theme, size] of [['desktop', 'nbd-original', [1280, 900]], ['phone', 'nbd-original', [390, 844]], ['desktop-light', 'daylight', [1280, 900]], ['phone-light', 'daylight', [390, 844]]]) {
    section(name);
    const { pg, errors, got, close } = await open('cust', size, { theme, photos: [{ id: 'old1', url: '/made-up/charcoal.svg', thumbUrl: '/made-up/charcoal.svg', description: 'Bundles on the driveway' }] });
    await panel(pg).waitFor();
    ok('the day before, it says the photo is missing', /The crew starts tomorrow\. No photo of the shingle wrapper yet/.test(await panel(pg).innerText()), await panel(pg).innerText());
    ok('the ordered color is on the screen', /Charcoal/.test(await pg.locator('.sc-color').innerText()) && /Timberline HDZ/.test(await pg.locator('.sc-shingle').innerText()));
    ok('the job sheet asks the crew for the photo', /Before tear-off: check that the shingle wrapper says GAF Timberline HDZ, Charcoal/.test(await jobSheet(pg)));
    await shot(pg, name + '-1-missing');

    await pick(pg, 'other.png');
    await pg.locator('[data-sc-act="wrong"]').waitFor();
    ok('the photo goes on the job like any other, then it asks', await pg.evaluate(() => JSON.stringify(window.__up[0]) === JSON.stringify(['job1', 'other.png', ['material_sample'], 'Shingle wrapper'])) && /Is it the one that was ordered\?/.test(await panel(pg).innerText()));
    ok('and the photo shows beside the ordered color', await pg.evaluate(() => { const a = document.querySelector('.sc-order').getBoundingClientRect(), i = document.querySelector('.sc-photo img').getBoundingClientRect(); return i.width > 100 && i.left >= a.right && i.top < a.bottom; }));
    ok('it saves the photo with no answer, on this job only', await pg.evaluate(() => { const [ref, p] = window.__writes[0]; return window.__writes.length === 1 && ref === 'leads/job1' && Object.keys(p).sort().join() === 'shingleCheck,updatedAt' && p.shingleCheck.result === '' && p.shingleCheck.photoId === 'new1' && p.shingleCheck.jobId === 'j1'; }));
    await shot(pg, name + '-2-ask');
    await pg.locator('[data-sc-act="wrong"]').click();
    await pg.getByText('The wrapper is not the ordered color').waitFor();
    ok('wrong says to keep the old roof on', /Keep the old roof on until the right shingles are there/.test(await panel(pg).innerText()));
    await shot(pg, name + '-3-wrong');

    await pg.locator('[data-sc-act="pick"]').click();
    await pg.locator('.sc-thumb').last().click();
    await pg.locator('[data-sc-act="right"]').waitFor();
    ok('a photo already on the job can be used', await pg.evaluate(() => window.__writes.slice(-1)[0][1].shingleCheck.photoId === 'old1'));
    await pg.evaluate(() => { window.__deny = true; });
    await pg.locator('[data-sc-act="right"]').click();
    await pg.getByText('Not saved: no connection.').waitFor();
    ok('a refused save says so, and nothing reads as checked', !/✓ Right color/.test(await panel(pg).innerText()));
    await pg.evaluate(() => { window.__deny = false; });
    await pg.locator('[data-sc-act="right"]').click();
    await pg.locator('.sc-ok').waitFor();
    ok('right clears the warning and dates it', /✓ Right color, checked Mar 10/.test(await panel(pg).innerText()) && await pg.locator('#shingleCheck .pr-warn').count() === 0);
    ok('and the job sheet stops asking', !/Before tear-off/.test(await jobSheet(pg)));
    await shot(pg, name + '-4-right');

    await pg.evaluate(() => { window._leadDoc.crewSheet = Object.assign({}, window._leadDoc.crewSheet, { color: 'Slate' }); window.dispatchEvent(new Event('nbd:data-refreshed')); });
    await pg.getByText('Check it again').waitFor();
    ok('a color changed on the crew sheet asks again', /Now it is GAF Timberline HDZ, Slate/.test(await panel(pg).innerText()));

    await pg.evaluate(() => { Object.assign(window._leadDoc, { crewSheet: null, shingleCheck: null }); window.dispatchEvent(new Event('nbd:data-refreshed')); });
    await pg.locator('#scColor').waitFor();
    await pg.locator('#scColor').fill('Pewter <b>Gray</b>');
    await pg.evaluate(() => window.dispatchEvent(new Event('nbd:data-refreshed')));
    await pg.waitForTimeout(200);
    ok('a page refresh does not wipe a color being typed', await pg.locator('#scColor').inputValue() === 'Pewter <b>Gray</b>');
    await pg.getByRole('button', { name: 'Save color' }).click();
    await pg.locator('.sc-color', { hasText: 'Pewter' }).waitFor();
    ok('a missing color can be typed here, and shows as typed', await pg.locator('.sc-color').innerText() === 'Pewter <b>Gray</b>' && await pg.evaluate(() => window.__writes.slice(-1)[0][1].jobColorChoice === 'Pewter <b>Gray</b>'));

    ok('nothing runs off the side', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#shingleCheck').scrollWidth <= document.querySelector('#shingleCheck').clientWidth));
    ok('every button is at least 44px tall', await pg.evaluate(() => Array.from(document.querySelectorAll('#shingleCheck button, #shingleCheck .sc-file, #scColor')).every((b) => !b.offsetParent || b.offsetHeight >= 44)));
    ok('no page errors, and nothing left the site', errors.length === 0 && !got.some((u) => /^OUTSIDE/.test(u)), errors.concat(got.filter((u) => /^OUTSIDE/.test(u))).join(' | '));
    await close();

    const leads = [LEAD(), LEAD({ id: 'job2', firstName: 'Lee', lastName: 'Madeup', address: '40 Test Ave, Covington, KY', shingleCheck: { jobId: 'j1', photoId: 'p', shingle: 'GAF Timberline HDZ', color: 'Charcoal', result: 'right' } }), LEAD({ id: 'job3', firstName: 'Sam', lastName: 'Sample', address: '7 Pretend Ln', subType: 'gutters', crewSheet: null })];
    const d = await open('dash', size, { theme, leads });
    await d.pg.locator('.sc-tom').first().waitFor();
    const row = (id) => d.pg.locator(`.pr-tom[data-pr-lead="${id}"]`);
    ok('Tomorrow\'s installs says which photo is missing', /No photo of the shingle wrapper yet/.test(await row('job1').innerText()) && /Shingle color checked: Charcoal/.test(await row('job2').innerText()) && await row('job3').locator('.sc-tom').count() === 0);
    await d.pg.evaluate(() => window.NBDProduction.renderSchedExtras());
    await d.pg.waitForTimeout(200);
    ok('once each, also after the list is drawn again', await d.pg.locator('.sc-tom').count() === 2);
    await shot(d.pg, name + '-5-tomorrow');
    ok('no page errors there', d.errors.length === 0, d.errors.join(' | '));
    await d.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

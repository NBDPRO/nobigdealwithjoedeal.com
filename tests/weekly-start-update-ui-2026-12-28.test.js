#!/usr/bin/env node
/*
 * weekly-start-update-ui-2026-12-28.test.js: the weekly note for customers waiting to start, on screen (flag
 * weeklyStartUpdate), on a phone and a desktop, dark and light. The real production.js, phone-share.js,
 * script-loader.js and dark-features.js run; the server's "ok to text?" answer, Firestore and the phone's own
 * share sheet are stood in for. Nothing here can send: the page's one way out (sms: and mailto:) is recorded.
 *
 * Every customer is made up; the clock is set to Mar 10, 2027. NBD_SHOTS=<folder> keeps the pictures.
 * Wired by name in ci.yml (E-sign suites job: it has a browser). The rules have their own suite,
 * weekly-start-update-2026-12-28.test.js, which needs none.
 * Run from tests/: node weekly-start-update-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ok, section, done } = require('./lib/src-kit').suite('Weekly note for customers waiting to start, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'production'];
const HOME = '<section id="todayPlan" class="tp" aria-label="Today"></section>';
const SCHED = '<div class="panel" id="schedPlanPanel"><div class="panel-hdr"><div><div class="panel-label">Fill in your month</div><div class="panel-title">Plan Jobs</div></div></div><div class="panel-body" id="schedTomorrow" hidden></div><div class="panel-body" id="schedBusyStrip" hidden></div></div>';
const html = (theme) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD Pro</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}<body style="overflow:auto"><main id="view" style="padding:16px;max-width:820px;margin:0 auto">${HOME}</main><script src="/seed.js"></script>
${['script-loader', 'schedule-window', 'schedule-planner-logic', 'production-logic', 'production', 'phone-share', 'dark-features'].map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;

const at = (d) => d + 'T15:00:00Z';
const L = (id, firstName, lastName, x) => Object.assign({ id, userId: 'owner-1', firstName, lastName, activeJobId: 'j1', stage: 'contract_signed', trades: ['roofing'], phone: '513-555-0100', email: id + '@example.com', address: '12 Sample St', contractSignedAt: at('2027-02-20') }, x);
const LEADS = [
  L('pat', 'Pat', 'Example', { stage: 'materials_ordered', scheduledDate: '2027-03-18', permitFiledAt: at('2027-03-02'), startUpdate: { at: at('2027-03-01'), facts: { start: '2027-03-16', week: '', permit: true, materials: '', delivery: '' } } }),
  L('lee', 'Lee', 'Madeup', { scheduledWeek: '2027-03-22', trades: ['gutters'], phone: '', lastContactedAt: at('2027-03-02') }),
  L('sam', 'Sam', 'Sample', { contractSignedAt: at('2027-02-26') }),
  L('kim', 'Kim', 'Fictional', { scheduledDate: '2027-03-08' }),
  L('alex', 'Alex', 'Placeholder', { snoozedUntil: '2027-03-30T16:00:00Z' }),
  L('drew', 'Drew', 'Notreal', { doNotContact: true }),
  L('jess', 'Jess', 'Pretend', { lastContactedAt: at('2027-03-08') }),
  L('gail', 'Gail', 'Lead', { stage: 'estimate_sent' }),
];
const ORDERS = [{ id: 'o1', lead: 'pat', data: { store: 'QXO (Beacon)', status: 'ordered', orderedDate: '2027-03-05', deliveryDate: '2027-03-15', userId: 'owner-1' } }];

function seed(o) {
  return `window._user={uid:'owner-1',displayName:'Sample Owner'};window._userClaims=${JSON.stringify(o.claims || {})};window.db={};window.serverTimestamp=()=>'ts';
window._leads=${JSON.stringify(LEADS)};window._estimates=[];window.__writes=[];window.__toasts=[];window.__asked=[];window.__out=[];window.__calls=[];
window.showToast=(m)=>window.__toasts.push(m);window._msgBrand=()=>({legalName:'No Big Deal Home Solutions'});window._isNbdPlatformTenant=()=>true;
window.nbdConfirm=async(q)=>{window.__asked.push(q);return window.__went!==false;};
window.doc=(db,...p)=>p.join('/');window.collection=(db,...p)=>p.join('/');window.query=(c)=>c;window.where=()=>null;
window.getDocs=async(q)=>({forEach(f){if(q!=='GROUP orders')return;if(window.__ordersDown)throw new Error('down');${JSON.stringify(ORDERS)}.forEach((x)=>f({id:x.id,data:()=>x.data,ref:{parent:{parent:{id:'j1',parent:{parent:{id:x.lead}}}}}}));}});
window.getDoc=async()=>({exists:()=>false,data:()=>null});
window.updateDoc=async(ref,patch)=>{if(window.__deny)throw new Error('no connection');window.__writes.push([ref,patch]);};
window._functions={};window._httpsCallable=(f,name)=>async(p)=>{window.__calls.push([name,p.action,p.leadId,p.source]);return {data:p.action==='check'?(window.__no?{ok:false,reason:'They replied STOP.'}:{ok:true}):{}};};
Object.defineProperty(navigator,'share',{configurable:true,value:undefined});
window.NBDFlags={on:${o.flag !== false},enabled(n){return n==='weeklyStartUpdate'&&this.on;},isLoaded(){return true;}};
window.__goto=(html,hash)=>{document.getElementById('view').innerHTML=html;location.hash=hash;window.dispatchEvent(new CustomEvent('nbd:view-entered',{detail:{name:hash.slice(2)}}));};`;
}
// Messages and Mail are opened by address: keep the address, never leave the page.
const HOLD = () => { const go = window.NBDPhoneShare.share; window.NBDPhoneShare.share = function (opts) { window.__out.push(opts); return go.call(this, opts); }; };

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  async function open(size, o) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await cx.newPage(), errors = [], got = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.clock.setFixedTime(new Date(at('2027-03-10')));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') { got.push('OUTSIDE ' + u.href); return r.abort(); }
      if (u.pathname === '/pro/dashboard') return r.fulfill({ contentType: 'text/html', body: html(o.theme || 'nbd-original') });
      if (u.pathname === '/seed.js') return r.fulfill({ contentType: 'text/javascript', body: seed(o) });
      if (/firebase-firestore/.test(u.pathname)) return r.fulfill({ contentType: 'text/javascript', body: "export const collectionGroup=(db,n)=>'GROUP '+n;" });
      got.push(u.pathname);
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto('http://nbd.test/pro/dashboard');
    await pg.evaluate(HOLD);
    return { pg, errors, got, close: () => cx.close() };
  }
  const shot = async (pg, name) => { if (!OUT) return; await pg.waitForTimeout(300); await pg.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true }); };
  const row = (pg, id) => pg.locator(`#schedUpdates [data-su-lead="${id}"]`);
  const press = (pg, id, act) => row(pg, id).locator(`[data-su-act="${act}"]`).click();
  const schedule = async (pg) => { await pg.evaluate((h) => window.__goto(h, '#/schedule'), SCHED); await pg.getByText('with delivery expected on').waitFor(); };

  section('Who sees it');
  for (const [why, o] of [['flag off', { flag: false }], ['a viewer', { claims: { role: 'viewer', companyId: 'owner-1' } }]]) {
    const s = await open([1280, 900], o);
    await s.pg.evaluate((h) => window.__goto(h, '#/schedule'), SCHED);
    await s.pg.waitForTimeout(500);
    ok(why + ': nothing shows', !(await s.pg.locator('#schedUpdates:visible, #homeStartUpdate:visible').count()));
    if (o.flag === false) ok('flag off: the file is never fetched', !s.got.some((u) => /weekly-start/.test(u)), s.got.join());
    await s.close();
  }

  for (const [name, theme, size] of [['desktop', 'nbd-original', [1280, 900]], ['phone', 'nbd-original', [390, 844]], ['desktop-light', 'daylight', [1280, 900]], ['phone-light', 'daylight', [390, 844]]]) {
    section(name);
    const { pg, errors, got, close } = await open(size, { theme });
    await pg.locator('#homeStartUpdate a').waitFor();
    ok('Home has one line with the count', /3 weekly notes ready for customers waiting to start/.test(await pg.locator('#homeStartUpdate').innerText()), await pg.locator('#homeStartUpdate').innerText());
    await shot(pg, name + '-1-home');
    await schedule(pg);
    const all = await pg.locator('#schedUpdates').innerText();
    ok('three notes are ready', await pg.locator('.su-row').count() === 3 && /Nothing goes out until you send it/.test(all));
    ok('a moved day, and the materials ordered since the last note', /Hi Pat, a quick update\. Your roof is now planned to start on Thursday, March 18\. The materials are ordered, with delivery expected on Monday, March 15\./.test(await row(pg, 'pat').innerText()), await row(pg, 'pat').innerText());
    ok('every note is signed Joe Deal, then No Big Deal Home Solutions, on two lines', (await pg.locator('.su-text').allInnerTexts()).every((t) => /\n\s*Joe Deal\nNo Big Deal Home Solutions$/.test(t.trim())));
    ok('a customer with no phone number gets Email and no Text', await row(pg, 'lee').locator('[data-su-act="text"]').count() === 0 && await row(pg, 'lee').locator('[data-su-act="email"]').count() === 1);
    ok('a passed start day asks for a new one first', /The start day has passed for Kim Fictional\. Set a new day in Plan Jobs/.test(all));
    ok('on hold and do not contact are left out, by name', /Left out: Alex Placeholder \(on hold until Mar 30\), Drew Notreal \(asked not to be contacted\)/.test(all));
    ok('someone contacted this week is only counted', /1 more waiting to start was contacted or skipped/.test(all) && !/Jess/.test(all) && !/Gail/.test(all));
    ok('opening the page sent nothing, asked nothing and saved nothing', await pg.evaluate(() => !window.__out.length && !window.__writes.length && !window.__calls.length));
    await shot(pg, name + '-2-notes');

    await press(pg, 'pat', 'edit');
    const box = row(pg, 'pat').locator('textarea');
    await box.fill('Hi Pat, new words <b>here</b>.');
    await pg.evaluate(() => window.dispatchEvent(new Event('nbd:data-refreshed')));
    ok('a page refresh keeps what was typed', await box.inputValue() === 'Hi Pat, new words <b>here</b>.');
    await shot(pg, name + '-3-edit');
    await pg.evaluate(() => { window.__no = true; });
    await press(pg, 'pat', 'text');
    await pg.waitForFunction(() => window.__toasts.length > 0);
    ok('the server says no: nothing opens, nothing is saved, and the row stays', await pg.evaluate(() => /STOP/.test(window.__toasts[0]) && !window.__writes.length && !window.__asked.length) && await row(pg, 'pat').count() === 1);
    await pg.evaluate(() => { window.__no = false; window.__went = false; });
    await press(pg, 'pat', 'text');
    await pg.waitForFunction(() => window.__asked.length === 1);
    await pg.waitForTimeout(100);
    ok('it asks if the text went out; no means nothing is saved', await pg.evaluate(() => !window.__writes.length) && await row(pg, 'pat').count() === 1);
    await pg.evaluate(() => { window.__went = true; });
    await press(pg, 'pat', 'text');
    await row(pg, 'pat').waitFor({ state: 'detached' });
    ok('the typed words are what goes out, to that customer', await pg.evaluate(() => { const o = window.__out.slice(-1)[0]; return o.text === 'Hi Pat, new words <b>here</b>.' && o.leadId === 'pat' && o.source === 'start_update'; }));
    ok('once it went, the day and the facts are saved on that job and the row leaves', await pg.evaluate(() => { const [ref, p] = window.__writes[0]; return window.__writes.length === 1 && ref === 'leads/pat' && Object.keys(p).sort().join() === 'startUpdate,updatedAt' && p.startUpdate.via === 'sms' && p.startUpdate.facts.start === '2027-03-18' && p.startUpdate.facts.materials === 'ordered'; }));

    await press(pg, 'lee', 'email');
    await row(pg, 'lee').waitFor({ state: 'detached' });
    ok('Email goes to the address on file, with a subject', await pg.evaluate(() => { const o = window.__out.slice(-1)[0]; return o.email === 'lee@example.com' && !o.phone && o.subject === 'An update on your gutters from No Big Deal Home Solutions' && window.__writes[1][1].startUpdate.via === 'email'; }));

    await pg.evaluate(() => { window.__deny = true; });
    await press(pg, 'sam', 'skip');
    await row(pg, 'sam').getByText('Not saved: no connection.').waitFor();
    ok('a skip that did not save says so', true);
    await pg.evaluate(() => { window.__deny = false; });
    await press(pg, 'sam', 'skip');
    await row(pg, 'sam').waitFor({ state: 'detached' });
    ok('Skip this week sends nothing and waits seven days', await pg.evaluate(() => window.__out.length === 4 && !!window.__writes[2][1].startUpdate.skippedAt && !window.__writes[2][1].startUpdate.at) && /No notes are due right now/.test(await pg.locator('#schedUpdates').innerText()));
    ok('nothing runs off the side', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await pg.evaluate((h) => window.__goto(h, '#/home'), HOME);
    await pg.waitForTimeout(200);
    ok('the Home line goes away when none are left', !(await pg.locator('#homeStartUpdate').isVisible()));
    ok('no page errors, and nothing left the site', errors.length === 0 && !got.some((u) => /^OUTSIDE http/.test(u)), errors.concat(got.filter((u) => /^OUTSIDE/.test(u))).join(' | '));
    await close();
  }

  section('When things fail');
  {
    const s = await open([1280, 900], {});
    await s.pg.evaluate((h) => { window.__ordersDown = true; window.__goto(h, '#/schedule'); }, SCHED);
    await s.pg.getByText('The material orders did not load').waitFor();
    ok('orders that did not load: it says so, and the notes make no guess', !/delivery expected/.test(await s.pg.locator('#schedUpdates').innerText()));
    ok('every button is at least 44px tall', await s.pg.evaluate(() => Array.from(document.querySelectorAll('#schedUpdates button')).every((b) => b.offsetHeight >= 44)));
    await s.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

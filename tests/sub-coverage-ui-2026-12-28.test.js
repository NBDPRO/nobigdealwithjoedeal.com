#!/usr/bin/env node
/*
 * sub-coverage-ui-2026-12-28.test.js: the subcontractor coverage warning on screen (flag subCoverage), on a phone and
 * a desktop, dark and light: what the company asks for and each sub's answers on the Sub paperwork screen, and the
 * warning beside the sub on a job (customer page, Production). The real sub-paperwork.js, production.js,
 * script-loader.js and dark-features.js load the real file, so "off" is checked by what the browser fetches.
 *
 * Every company, sub and amount is made up; the clock is set to Mar 10, 2027. NBD_SHOTS=<folder> keeps the pictures.
 * Wired by name in ci.yml (E-sign suites job: it has a browser). The rules have their own suite,
 * sub-coverage-2026-12-28.test.js, which needs none.
 * Run from tests/: node sub-coverage-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Sub coverage, the screens');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const STYLES = K.read('docs/pro/customer.html').split('<style').slice(1).map((s) => '<style' + s.split('</style>')[0] + '</style>').join('');
const css = (l) => l.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join(''), js = (l) => l.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('');
const html = (theme, kind) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD Pro</title>
${css(['theme-system', 'ui-primitives', 'mobile-polish', 'production', 'sub-paperwork'])}${kind === 'dash' ? css(['dashboard-app']) : STYLES}<body style="overflow:auto">${kind === 'dash' ? '<main></main>' : '<div class="ui-page" style="padding:16px;max-width:760px;margin:0 auto"><div class="panel" id="productionPanel" hidden></div></div>'}<script src="/seed.js"></script>
${js(['script-loader', 'schedule-window', 'schedule-planner-logic', 'production-logic', 'production'].concat(kind === 'dash' ? ['sub-payments-logic', 'sub-paperwork-logic', 'sub-paperwork', 'dark-features'] : []))}</body></html>`;

const ASK = { glLimitCents: 100000000, named: ['Sample Shingle Co', 'Example Roofing LLC'], waiver: false, workersComp: true, tell: 'Sample Shingle Co' };
const PAPERS = { active: true, trade: 'Roofing', w9Status: 'on_file', w9ReceivedOn: '2027-01-04', glExpiry: '2027-12-01', insuranceExpiry: '2027-12-01', wcExpiry: '2027-12-01' };
const SUBS = {
  s1: Object.assign({ name: 'Bravo Crew' }, PAPERS, { glLimitCents: 50000000, coverageNamed: ['Example Roofing LLC'] }),
  s2: Object.assign({ name: 'Delta <i>Roofing</i>' }, PAPERS, { glLimitCents: 200000000, coverageNamed: ASK.named, coverageToldOn: '2027-02-01' })
};
const LEAD = (x) => Object.assign({ id: 'job1', userId: 'owner-1', firstName: 'Pat', lastName: 'Example', address: '12 Sample St, Cincinnati, OH', stage: 'crew_scheduled', activeJobId: 'j1', scheduledDate: '2027-03-15', subId: 's1', crew: 'Bravo Crew', permitNotRequired: true }, x);

// A tiny made-up database: paths to docs, with the calls the two screens make.
function seed(o) {
  const db = { 'companies/owner-1/settings/subCoverage': o.ask === undefined ? ASK : o.ask };
  Object.keys(SUBS).forEach((k) => { db['companies/owner-1/subs/' + k] = SUBS[k]; });
  return `window._user={uid:'owner-1'};window._userClaims=${JSON.stringify(o.claims || {})};window.db={};window.serverTimestamp=()=>'ts';window.__db=${JSON.stringify(db)};
window._leadDoc=${JSON.stringify(o.lead || LEAD())};window._customerId=${o.dash ? 'null' : "'job1'"};window._customerEstimates=[];window._estimates=[];window._leads=[];window.__writes=[];window.__toasts=[];window.showToast=(m)=>window.__toasts.push(m);
window.doc=(d,...p)=>p.join('/');window.collection=(d,...p)=>p.join('/');window.query=(c)=>c;window.where=()=>null;
const snap=(p)=>({id:p.split('/').pop(),exists:()=>!!window.__db[p],data:()=>window.__db[p]?JSON.parse(JSON.stringify(window.__db[p])):undefined});
window.getDoc=async(p)=>{if(window.__denyRead)throw Object.assign(new Error('no'),{code:'unavailable'});return snap(p);};
window.getDocs=async(c)=>({forEach(f){Object.keys(window.__db).filter((p)=>p.startsWith(c+'/')&&p.split('/').length===c.split('/').length+1).forEach((p)=>f(snap(p)));}});
window.setDoc=async(p,d,opt)=>{if(window.__deny)throw Object.assign(new Error('no'),{code:'permission-denied'});window.__writes.push([p,d]);window.__db[p]=Object.assign({},opt&&opt.merge?window.__db[p]:{},d);};
window.updateDoc=async(p,d)=>{window.__writes.push([p,d]);};window.__denyRead=${!!o.denyRead};
window.Expenses={list:()=>[],meta:()=>({capped:false,count:0})};window.NBDProofPhotos={thumbsHtml:()=>'',hydrate(){}};
window.NBDFlags={on:${o.flag !== false},enabled(n){return n==='subPaperwork'||(n==='subCoverage'&&this.on);},isLoaded(){return true;}};`;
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
      got.push(u.pathname);
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto('http://nbd.test/pro/' + (kind === 'dash' ? 'dashboard' : 'customer'));
    if (kind === 'dash') {
      if (o.flag !== false) await pg.waitForFunction(() => !!window.NBDSubCoverage);
      await pg.evaluate(async () => { if (window.NBDSubCoverage) await window.NBDSubCoverage.load(); await window.NBDSubPaperwork.open('list'); });
      await pg.locator('.spw-card').first().waitFor();
    } else await pg.locator('#productionPanel .pr-strip').first().waitFor();
    return { pg, errors, got, close: () => cx.close() };
  }
  const shot = async (pg, name) => { if (!OUT) return; await pg.waitForTimeout(300); await pg.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true }); };
  const card = (pg, id) => pg.locator(`.spw-card[data-spw-sub="${id}"]`), save = (pg) => pg.getByRole('button', { name: 'Save paperwork' }).click();

  section('Off, nothing asked, and who can change it');
  {
    const s = await open('dash', [1280, 900], { flag: false });
    ok('flag off: the paperwork screen is as it was, and the file is never fetched', await s.pg.locator('#scvAsk, #scvForm').count() === 0 && !/Coverage/.test(await card(s.pg, 's1').innerText()) && !s.got.some((u) => /sub-coverage/.test(u)));
    await card(s.pg, 's1').click();
    await save(s.pg);
    await card(s.pg, 's1').waitFor();
    ok('flag off: a save carries no coverage field', await s.pg.evaluate(() => window.__writes.length === 1 && !Object.keys(window.__writes[0][1]).some((k) => /^(coverage|glLimit)/.test(k))));
    await s.close();
    const c = await open('cust', [1280, 900], { flag: false });
    await c.pg.waitForTimeout(400);
    ok('flag off: nothing on the job either', !/Insurance:/.test(await c.pg.locator('#productionPanel').innerText()) && !c.got.some((u) => /sub-coverage/.test(u)));
    await c.close();
    const n = await open('dash', [1280, 900], { ask: null });
    ok('nothing asked: it says so, and no sub is marked', /Nothing set, so no sub is checked/.test(await n.pg.locator('#scvAsk').innerText()) && !/Coverage/.test(await card(n.pg, 's1').innerText()));
    await card(n.pg, 's1').click();
    ok('and the sub\'s form is as it was', await n.pg.locator('#scvForm').count() === 0);
    await n.close();
    const v = await open('dash', [1280, 900], { claims: { role: 'manager', companyId: 'owner-1' } });
    ok('a manager sees what is short and cannot change what is asked', /3 short/.test(await card(v.pg, 's1').innerText()) && await v.pg.locator('[data-scv-act="edit"]').count() === 0);
    await card(v.pg, 's1').click();
    ok('or a sub\'s answers', await v.pg.locator('#scvForm input:not([disabled])').count() === 0);
    await v.close();
    // The owner can also hold the platform admin role: on their own company they are the owner the rules admit.
    const a = await open('dash', [1280, 900], { ask: null, claims: { role: 'admin', companyId: 'owner-1' } });
    ok('an owner with the admin role can set what is asked', await a.pg.locator('[data-scv-act="edit"]').count() === 1);
    if (await a.pg.locator('[data-scv-act="edit"]').count()) {
      await a.pg.locator('[data-scv-act="edit"]').click();
      await a.pg.locator('#scvAskLimit').fill('1,000,000');
      await a.pg.locator('[data-scv-act="save"]').click();
      await a.pg.locator('.scv-list').waitFor();
    }
    ok('and it saves to their own company', await a.pg.evaluate(() => window.__writes.length === 1 && window.__writes[0][0] === 'companies/owner-1/settings/subCoverage' && window.__writes[0][1].glLimitCents === 100000000));
    await a.close();
    const f = await open('dash', [1280, 900], { denyRead: true });
    ok('a list that did not load says so, and never reads as "meets it"', /Could not load what you ask/.test(await f.pg.locator('.spw-sheet').innerText()) && !/Coverage/.test(await card(f.pg, 's2').innerText()));
    await f.pg.evaluate(() => { window.__denyRead = false; });
    await f.pg.locator('[data-scv-act="retry"]').click();
    await f.pg.locator('#scvAsk').waitFor();
    ok('Try again brings it back', /3 short/.test(await card(f.pg, 's1').innerText()));
    await f.close();
  }

  for (const [name, theme, size] of [['desktop', 'nbd-original', [1280, 900]], ['phone', 'nbd-original', [390, 844]], ['desktop-light', 'daylight', [1280, 900]], ['phone-light', 'daylight', [390, 844]]]) {
    section(name);
    const d = await open('dash', size, { theme }), pg = d.pg;
    ok('the short sub is first and counted, the other meets it', await pg.locator('.spw-card').first().getAttribute('data-spw-sub') === 's1' && /3 short/.test(await card(pg, 's1').innerText()) && /Meets what you ask/.test(await card(pg, 's2').innerText()) && /1 of 2 subs/.test(await pg.locator('.spw-lede').innerText()));
    ok('what the company asks is listed', /\$1,000,000 liability/.test(await pg.locator('#scvAsk').innerText()) && /Tell Sample Shingle Co/.test(await pg.locator('#scvAsk').innerText()));
    await shot(pg, name + '-1-list');
    await card(pg, 's1').click();
    const form = pg.locator('#scvForm');
    ok('the sub\'s page says exactly what is short', /limit is \$500,000\. You ask for \$1,000,000/.test(await form.innerText()) && /Sample Shingle Co is not confirmed/.test(await form.innerText()) && /has not been told/.test(await form.innerText()));
    await shot(pg, name + '-2-sub');
    await pg.locator('#scvLimit').fill('1000');
    await save(pg);
    ok('a missing zero is caught, and nothing is saved', /whole liability limit/.test(await pg.locator('#spwErr').innerText()) && await pg.evaluate(() => window.__writes.length === 0));
    await pg.locator('#scvLimit').fill('1,000,000');
    await pg.locator('[data-scv-named="Sample Shingle Co"]').check();
    await pg.locator('#scvTold').fill('2027-03-10');
    await save(pg);
    await card(pg, 's1').getByText('Meets what you ask').waitFor();
    ok('fixed: it meets what is asked, and one doc was written', await pg.evaluate(() => { const [p, x] = window.__writes[0]; return window.__writes.length === 1 && p === 'companies/owner-1/subs/s1' && x.glLimitCents === 100000000 && x.coverageNamed.length === 2 && x.coverageToldOn === '2027-03-10' && !('coverageWaiver' in x); }));

    await pg.locator('[data-scv-act="edit"]').click();
    await pg.locator('#scvAskNamed').fill('Sample Shingle Co\nMade <b>Up</b> Mutual');
    await pg.locator('#scvAskLimit').fill('lots');
    await pg.locator('[data-scv-act="save"]').click();
    ok('a bad limit is refused with the words still there', /whole liability limit/.test(await pg.locator('#scvErr').innerText()) && /Mutual/.test(await pg.locator('#scvAskNamed').inputValue()));
    await shot(pg, name + '-3-asks');
    await pg.locator('#scvAskLimit').fill('2m');
    await pg.evaluate(() => { window.__deny = true; });
    await pg.locator('[data-scv-act="save"]').click();
    await pg.getByText('Could not save. Nothing was changed.').waitFor();
    await pg.evaluate(() => { window.__deny = false; });
    await pg.locator('[data-scv-act="save"]').click();
    await pg.locator('#scvAsk', { hasText: '$2,000,000' }).waitFor();
    ok('asking for more marks the subs again, with a typed name shown as typed', /2 short/.test(await card(pg, 's1').innerText()) && /1 short/.test(await card(pg, 's2').innerText()) && /Made <b>Up<\/b> Mutual/.test(await pg.locator('#scvAsk').innerText()));
    ok('nothing runs off the side', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.spw-sheet').scrollWidth <= document.querySelector('.spw-sheet').clientWidth));
    ok('every button is at least 44px tall', await pg.evaluate(() => Array.from(document.querySelectorAll('#scvAsk button')).every((b) => b.offsetHeight >= 44)));
    ok('no page errors, and nothing left the site', d.errors.length === 0 && !d.got.some((u) => /^OUTSIDE/.test(u)), d.errors.join(' | '));
    await d.close();

    const c = await open('cust', size, { theme }), panel = c.pg.locator('#productionPanel');
    await panel.getByText('Insurance:').waitFor();
    ok('the job says it in one line', /⚠ Insurance: limit too low · Sample Shingle Co not on the policy · Sample Shingle Co not told/.test(await panel.innerText()), await panel.innerText());
    await c.pg.locator('[data-pr-step="sub"]').click();
    await c.pg.locator('#prSubWarn .pr-warn').first().waitFor();
    ok('opened, each one has its own line', await c.pg.locator('#prSubWarn .pr-warn').count() === 3);
    await shot(c.pg, name + '-4-job');
    ok('it blocks nothing: the sub can still be picked and saved', await c.pg.evaluate(() => Array.from(document.querySelectorAll('#productionPanel button, #productionPanel select')).every((b) => !b.disabled)));
    ok('nothing runs off the side, no page errors', await c.pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && c.errors.length === 0, c.errors.join(' | '));
    await c.close();
    const g = await open('cust', size, { theme, lead: LEAD({ subId: 's2', crew: 'Delta' }) });
    await g.pg.waitForFunction(() => !!window.NBDSubCoverage);
    await g.pg.evaluate(() => window.NBDSubCoverage.load());
    ok('a sub who meets it: no warning on the job', !/Insurance:/.test(await g.pg.locator('#productionPanel').innerText()));
    await g.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

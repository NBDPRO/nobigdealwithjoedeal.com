#!/usr/bin/env node
/*
 * tamko-registrations-ui-2026-12-28.test.js: the TAMKO registration tracker on screen (flag tamkoRegistrations,
 * J-090), on a phone and a desktop, dark and light: the board button, the Home line, the list, and the block in the
 * Finished-job check on a customer's page. Loads the real files through the real dark-features.js.
 *
 * Every customer is made up (lib/tamko-reg-world.js); the clock is set to its day.
 * NBD_SHOTS=<folder> keeps the pictures, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has a browser). The rules have their own suite,
 * tamko-registrations-2026-12-28.test.js, which needs none.
 * Run from tests/: node tamko-registrations-ui-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const W = require('./lib/tamko-reg-world');
const { ok, section, done } = require('./lib/src-kit').suite('TAMKO registration tracker, the screen');

const ROOT = path.join(__dirname, '..'), OUT = process.env.NBD_SHOTS;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const CSS = ['theme-system', 'dashboard-app', 'ui-primitives', 'mobile-polish', 'job-closeout'];
const html = (theme, js, body) => `<!doctype html><html lang="en" data-theme="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD Pro</title>
${CSS.map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}<body style="overflow:auto">${body}<script src="/seed.js"></script>${js.map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;
const BASE = ['tenant-rules', 'collected-revenue', 'review-engine', 'customer-estimate-rows', 'jobs-store', 'script-loader'];
const DASH = '<main style="padding:16px"><div class="crm-hdr" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px"><button class="btn btn-ghost crm-hdr-btn" id="speedToLeadBtn" type="button">⚡ Speed to lead</button></div><div id="homeAttention" class="ha-strip" hidden></div></main>';
const LATE = DASH.replace('<div class="crm-hdr"', '<template id="tplPipeline"><div class="crm-hdr"').replace('</button></div>', '</button></div></template>');
const CUST = '<main style="padding:16px;max-width:640px"><div class="panel" id="closeoutPanel" hidden style="padding:16px"></div></main>';
const OWNER = 'owner-1';          // the platform company in this made-up world (tenant-rules.js reads __NBD_OWNER_UID)

function seed(o) {
  const own = (x) => Object.assign({}, x, { userId: o.uid, companyId: o.uid });
  return `window.__NBD_OWNER_UID='owner-1';window._user={uid:${JSON.stringify(o.uid)}};window._userClaims=${JSON.stringify(o.claims || {})};window._companyProfile=${JSON.stringify(o.profile || {})};
window._leads=${JSON.stringify(W.leads.map(own))};window._estimates=${JSON.stringify(W.estimates.map(own))};window._customerEstimates=window._estimates;
window.__writes=[];window.__inv=${JSON.stringify(W.invoices)};window.db={};window.serverTimestamp=()=>'ts';window.doc=(db,...p)=>p.join('/');
window.updateDoc=async(ref,patch)=>{if(window.__deny)throw{code:'permission-denied'};window.__writes.push([ref,patch]);};
window._saveCompanyProfile=async(p)=>{window.__writes.push(['companyProfile',p]);};
window.NBDFlags={on:${JSON.stringify(o.flag !== false)},enabled(n){return n==='tamkoRegistrations'&&this.on;},isLoaded(){return true;}};`;
}
// The revenue cache answers from the made-up invoices, without Firestore.
const PAID = () => { window.NBDRevenue.cached = () => window.__inv; window.dispatchEvent(new Event('nbd:invoices-loaded')); };

(async () => {
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  async function open(kind, size, o) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, timezoneId: 'America/New_York' });
    const pg = await cx.newPage(), errors = [], got = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.clock.setFixedTime(new Date(W.at(W.TODAY)));
    await pg.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'nbd.test') { got.push('OUTSIDE ' + u.href); return r.abort(); }
      if (u.pathname === '/pro/') return r.fulfill({ contentType: 'text/html', body: html(o.theme || 'nbd-original', BASE.concat(kind === 'dash' ? ['dark-features'] : ['job-closeout']), kind === 'dash' ? (o.late ? LATE : DASH) : CUST) });
      if (u.pathname === '/seed.js') return r.fulfill({ contentType: 'text/javascript', body: seed(o) });
      got.push(u.pathname);
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: '' });
    });
    await pg.goto('http://nbd.test/pro/');
    return { pg, errors, got, close: () => cx.close() };
  }
  const text = (pg, sel) => pg.locator(sel).innerText();
  const group = (pg, name) => pg.locator('.tr-group', { has: pg.locator('.tr-gh, summary', { hasText: new RegExp('^' + name + ' \\(') }) });
  const shot = async (pg, name, full) => { if (!OUT) return; await pg.waitForTimeout(600); await pg.screenshot({ path: path.join(OUT, name + '.png'), fullPage: !!full }); };

  section('Who sees it');
  for (const [why, o] of [['flag off', { uid: OWNER, flag: false }], ['another company', { uid: 'someone-else' }], ['a sales rep', { uid: 'rep-1', claims: { role: 'sales_rep', companyId: OWNER } }], ['a manager', { uid: 'm-1', claims: { role: 'manager', companyId: OWNER } }], ['a viewer', { uid: 'v-1', claims: { role: 'viewer', companyId: OWNER } }]]) {
    const s = await open('dash', [1280, 900], o);
    await s.pg.waitForTimeout(400);
    ok(why + ': no button, no Home line, and it will not open', await s.pg.evaluate(() => (!document.getElementById('tamkoRegBtn') || document.getElementById('tamkoRegBtn').hidden) && !document.getElementById('homeTamkoReg') && !(window.NBDTamkoReg && window.NBDTamkoReg.open())));
    if (o.flag === false) ok('flag off: nothing of it is fetched', !s.got.some((u) => /tamko/.test(u)), s.got.join());
    await s.close();
    const c = await open('cust', [1280, 900], o);
    await c.pg.evaluate(() => { window._currentLead = window._leads.find((l) => l.id === 'late'); window.JobCloseout.render(window._currentLead); });
    await c.pg.waitForTimeout(300);
    ok(why + ': no block on the customer page', await c.pg.locator('#closeoutPanel').isVisible() && await c.pg.locator('.tr-card').count() === 0);
    await c.close();
  }

  section('The Pipeline drawn after the tracker loads');
  {
    // Joe's login, 2026-12-28: Home opens first, so the Pipeline (and its Filters menu) is still an inert <template>.
    const s = await open('dash', [1280, 900], { uid: OWNER, late: true });
    await s.pg.waitForFunction(() => !!window.NBDTamkoReg);
    await s.pg.evaluate(() => {
      const t = document.getElementById('tplPipeline');
      t.replaceWith(t.content.cloneNode(true));
      window.dispatchEvent(new CustomEvent('nbd:view-entered', { detail: { name: 'crm' } }));
    });
    ok('the button is there the first time the Pipeline opens', await s.pg.evaluate(() => { const b = document.getElementById('tamkoRegBtn'); return !!b && !b.hidden; }));
    await s.close();
  }

  for (const [name, theme, size] of [['desktop', 'nbd-original', [1280, 900]], ['phone', 'nbd-original', [390, 844]], ['desktop-light', 'daylight', [1280, 900]], ['phone-light', 'daylight', [390, 844]]]) {
    section(name);
    const { pg, errors, got, close } = await open('dash', size, { uid: OWNER, theme, profile: { tamkoRegistrations: { goal: 4, startMonth: 1, papers: ['Sample paper one', 'Sample paper two'] } } });
    await pg.locator('#tamkoRegBtn').waitFor();
    await pg.locator('#tamkoRegBtn').click();
    ok('before payments load, nothing is called ready', await group(pg, 'Ready to register').count() === 0 && /payments/i.test(await text(pg, '.tr-box')));
    await pg.evaluate(PAID);
    ok('the Home line says what needs doing', /1 past the 90 days, 3 ready to register, 1 unpaid with 14 days or fewer left, 1 without a finish date/.test(await pg.locator('#homeTamkoReg').textContent()), await pg.locator('#homeTamkoReg').textContent());
    ok('the button counts them', (await pg.locator('#tamkoRegBtn .tr-badge').textContent()) === '6');
    ok('the year\'s count shows against the goal', /1 of 4\s+registered this year/.test(await text(pg, '.tr-year')), await text(pg, '.tr-year'));
    ok('a late roof shows its real deadline', /Pat Example[\s\S]*Finished Sep 20, 2026[\s\S]*ended Dec 19, 2026, 27 days ago/.test(await group(pg, 'Past the 90 days').innerText()), await group(pg, 'Past the 90 days').innerText());
    ok('a paid roof counts down', /Lee Madeup[\s\S]*Register by Mar 10, 2027, 54 days left\. Paid in full/.test(await group(pg, 'Ready to register').innerText()));
    ok('an unpaid one waits', /Alex Placeholder[\s\S]*Not paid in full yet/.test(await group(pg, 'Waiting on final payment').innerText()));
    ok('nothing runs off the side', await pg.evaluate(() => document.querySelector('.tr-box').scrollWidth <= document.querySelector('.tr-box').clientWidth && document.querySelector('.tr-overlay').scrollWidth <= innerWidth));
    ok('every button and box is at least 44px tall', await pg.evaluate(() => Array.from(document.querySelectorAll('.tr-box button, .tr-box input, .tr-box select, .tr-box summary')).every((b) => !b.offsetParent || b.offsetHeight >= 44)));
    await shot(pg, name + '-1-list');

    const nodate = group(pg, 'Needs a finish date');
    await nodate.getByRole('button', { name: 'Save' }).click();
    ok('an empty date is refused in words, and nothing is saved', /Pick a date first/.test(await nodate.innerText()) && await pg.evaluate(() => window.__writes.length) === 0);
    await nodate.locator('input[type=date]').fill('2026-12-15');
    await nodate.getByRole('button', { name: 'Save' }).click();
    await nodate.waitFor({ state: 'detached' });
    ok('typing the finish day starts its 90 days', /Sam Sample[\s\S]*Register by Mar 15, 2027/.test(await group(pg, 'Ready to register').innerText()));
    ok('it writes that job\'s registration record and no other field', await pg.evaluate(() => { const [ref, p] = window.__writes[0]; return ref === 'leads/nodate' && Object.keys(p).sort().join() === 'updatedAt,warrantyReg' && p.warrantyReg.finishedOn === '2026-12-15' && p.warrantyReg.status === 'tracking'; }));

    const lee = () => group(pg, 'Ready to register').locator('.tr-row', { hasText: 'Lee Madeup' });
    await lee().getByRole('button', { name: 'Mark registered' }).click();
    ok('it asks for the day, today by default', await lee().locator('input[type=date]').inputValue() === W.TODAY);
    await lee().scrollIntoViewIfNeeded();
    await shot(pg, name + '-2-mark');
    await pg.evaluate(() => { window.__deny = true; });
    await lee().getByRole('button', { name: 'Save' }).click();
    await lee().locator('.tr-said').waitFor();
    ok('a refused save says so and changes nothing', /Not saved/.test(await lee().innerText()) && /1 of 4/.test(await text(pg, '.tr-year')));
    await pg.evaluate(() => { window.__deny = false; });
    await lee().getByRole('button', { name: 'Save' }).click();
    await lee().waitFor({ state: 'detached' });
    ok('registering moves the count', /2 of 4/.test(await text(pg, '.tr-year')) && (await pg.locator('#tamkoRegBtn .tr-badge').textContent()) === '5');
    await group(pg, 'Registered').locator('.tr-row', { hasText: 'Lee Madeup' }).getByRole('button', { name: 'Undo' }).click();
    await lee().waitFor();
    ok('and Undo takes it back', /1 of 4/.test(await text(pg, '.tr-year')));

    await pg.locator('.tr-group summary', { hasText: 'no shingle on file' }).click();
    await pg.getByRole('button', { name: 'Not TAMKO', exact: true }).click();
    await pg.locator('.tr-group summary', { hasText: 'no shingle on file' }).waitFor({ state: 'detached' });
    ok('a roof with no shingle on file can be ruled out', await pg.evaluate(() => window.__writes.slice(-1)[0][0] === 'leads/noest' && window.__writes.slice(-1)[0][1].warrantyReg.status === 'skipped'));

    await pg.locator('.tr-group summary', { hasText: 'Add an older TAMKO roof' }).click();
    await pg.locator('#trAdd').selectOption({ label: 'Olive Older' });
    await pg.getByRole('button', { name: 'Add', exact: true }).click();
    await group(pg, 'Ready to register').locator('.tr-row', { hasText: 'Olive Older' }).waitFor();
    ok('an older job can be added by hand', await pg.evaluate(() => window.__writes.slice(-1)[0][1].warrantyReg.status === 'tracking'));

    await pg.getByRole('button', { name: 'Goal and papers' }).click();
    await pg.locator('#trPapers').fill('One <b>thing</b>\n\n  Two  ');
    await pg.locator('#trGoal').fill('7');
    await pg.evaluate(() => window.dispatchEvent(new Event('nbd:data-refreshed')));
    ok('a background refresh does not wipe what is being typed', await pg.locator('#trGoal').inputValue() === '7');
    await pg.locator('[data-tr-act="save-settings"]').click();
    await pg.locator('#trGoal').waitFor({ state: 'detached' });
    ok('the goal, year and papers save to the company\'s own profile', await pg.evaluate(() => JSON.stringify(window.__writes.slice(-1)[0]) === JSON.stringify(['companyProfile', { tamkoRegistrations: { goal: 7, startMonth: 1, papers: ['One <b>thing</b>', 'Two'] } }])));
    ok('typed text is shown as text', await pg.locator('.tr-papers li').first().textContent() === 'One <b>thing</b>' && /1 of 7/.test(await text(pg, '.tr-year')));
    await pg.keyboard.press('Escape');
    ok('Escape closes it and focus goes back to the button', await pg.locator('.tr-overlay').count() === 0 && await pg.evaluate(() => document.activeElement.id === 'tamkoRegBtn'));
    await shot(pg, name + '-3-home');
    ok('no page errors, and nothing left the site', errors.length === 0 && !got.some((u) => /^OUTSIDE/.test(u)), errors.concat(got.filter((u) => /^OUTSIDE/.test(u))).join(' | '));
    await close();

    const c = await open('cust', size, { uid: OWNER, theme });
    await c.pg.evaluate(PAID);
    const show = (id) => c.pg.evaluate((i) => { window._currentLead = window._leads.find((l) => l.id === i); window.JobCloseout.render(window._currentLead); }, id);
    await show('ready');
    await c.pg.locator('.tr-card').waitFor();
    ok('the Finished-job check shows the countdown', /TAMKO warranty registration[\s\S]*TAMKO Titan XT[\s\S]*54 days left\. Paid in full/.test(await text(c.pg, '.tr-card')), await text(c.pg, '.tr-card'));
    await shot(c.pg, name + '-4-customer');
    await c.pg.getByRole('button', { name: 'Mark registered' }).click();
    await c.pg.locator('.tr-card').getByRole('button', { name: 'Save' }).click();
    await c.pg.locator('.tr-card', { hasText: 'Registered Jan 15, 2027' }).waitFor();
    ok('and it can be marked there', await c.pg.evaluate(() => window.__writes.length === 1 && window.__writes[0][0] === 'leads/ready'));
    await show('gaf');
    ok('a GAF roof has no such block', await c.pg.locator('.tr-card').count() === 0);
    ok('no page errors there either', c.errors.length === 0, c.errors.join(' | '));
    await c.close();
  }
  await browser.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
/*
 * customer-file-explorer-ui-2026-12-30.test.js: File Explorer on the real customer page (J-132, flag
 * customerFileExplorer, off), at 1440x900 and 390x844, dark and light. Real Chromium on the sample account
 * (/pro/explore, tests/lib/demo-hosting-server.js): the browser-only store stands in for Firebase, every customer in
 * it is made up, and nothing leaves 127.0.0.1 but the two font hosts.
 *
 *   1. flag off: the page is what it was and none of the new files are fetched
 *   2. flag on: Classic for a person with no saved choice; the switch keeps the customer; the choice survives a reload
 *      and holds on another customer; going back to Classic holds too
 *   3. every section opens alone, on a desktop and a phone, and nothing runs off the side
 *   4. phone: 44px targets, the folder drawer, Back closes it, Back returns to the section and the spot
 *   5. a link that used to scroll to a section opens it; keyboard alone works
 *   6. opening the look and every section in it writes nothing on any customer
 *
 * NBD_SHOTS=<folder> keeps the pictures. Wired by name in ci.yml (Pro demo zero-network job: it has the browser). The
 * rules need no browser: customer-file-explorer-2026-12-30.test.js. Skips when playwright is missing, except in CI.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { start } = require('./lib/demo-hosting-server');
const { ok, section, done } = require('./lib/src-kit').suite('Customer File Explorer, the screen');
const { SECTIONS } = require('../docs/pro/js/customer-explorer.js');
const OUT = process.env.NBD_SHOTS;
const FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const PAT = 'sample-lead-20', OTHER = 'sample-lead-01';

/** Made-up papers, so the Documents section has something in it. */
const DOCS = [['cfe-doc-1', { name: 'Sample signed agreement.pdf', type: 'application/pdf', uploadedAt: '2026-12-20T15:00:00Z' }], ['cfe-doc-2', { name: 'Sample shingle color sheet.pdf', type: 'application/pdf', uploadedAt: '2026-12-22T15:00:00Z', sharedWithHomeowner: true }]];

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (_) {
    if (process.env.CI) ok('playwright is installed (required in CI)', false); else console.log('  ! playwright unavailable: SKIPPED');
    return done();
  }
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const srv = await start(), browser = await chromium.launch(), O = srv.origin;

  async function account(size, mobile) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'allow', reducedMotion: 'reduce', timezoneId: 'America/New_York' });
    await cx.route('**/*', (r) => {
      const u = r.request().url();
      if (u.startsWith(O + '/')) return r.continue();
      if (FONT_HOST.test(u)) return OUT ? r.continue() : r.fulfill({ status: 200, contentType: /googleapis/.test(u) ? 'text/css' : 'font/woff2', body: '' });
      return r.abort('blockedbyclient');
    });
    const pg = await cx.newPage(), errors = [], got = [];
    pg.on('pageerror', (e) => errors.push(String((e && e.message) || e).slice(0, 200)));
    pg.on('request', (r) => got.push(new URL(r.url()).pathname));
    await pg.goto(O + '/pro/explore');
    await pg.waitForURL(O + '/pro/explore/dashboard', { timeout: 60000 });
    /** The sample account's store, straight: put, read one, or read every customer record there is. */
    const store = (op, p, data) => pg.evaluate(([o, at, v]) => import('/pro/demo-sdk/_store.js').then((S) => S.ready().then(() => {
      if (o === 'put') return S.rawSet(at, v, { merge: true });
      if (o === 'get') return S.rawGet(at) || null;
      return JSON.stringify(['leads', 'photos', 'notes', 'estimates', 'invoices', 'communications', 'customerAuditEvents', 'appointments'].map((c) => S.rawList(c)).concat([S.rawListGroup('documents'), S.rawListGroup('tasks')]));
    })), [op, p || '', data || null]);
    const go = async (id, extra) => {
      await pg.goto(O + '/pro/explore/customer?id=' + id + (extra || ''));
      await pg.waitForFunction(() => window._customerId && window._currentLead && document.getElementById('customerName').textContent.trim() !== 'Loading...', null, { timeout: 40000 });
    };
    for (const [id, d] of DOCS) await store('put', 'leads/' + PAT + '/documents/' + id, Object.assign({ userId: 'demo-owner', companyId: 'demo-owner', leadId: PAT }, d));
    return { pg, errors, got, store, go, close: () => cx.close() };
  }
  const shot = async (pg, name, full) => { if (!OUT) return; await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(OUT, name + '.png'), fullPage: !!full }); };
  const mode = (pg) => pg.evaluate(() => (document.documentElement.classList.contains('cfe') ? 'explorer' : 'classic'));
  const inView = (pg) => pg.waitForFunction(() => document.documentElement.classList.contains('cfe') && window.NBDCustomerExplorer && window.NBDCustomerExplorer.current());
  const cur = (pg) => pg.evaluate(() => window.NBDCustomerExplorer.current());
  const wide = (pg) => pg.evaluate(() => { const off = Array.from(document.querySelectorAll('.container *')).filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.right <= innerWidth + 1) return false; for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (/auto|scroll|hidden|clip/.test(o) && p !== document.body) return false; } return true; }); return document.documentElement.scrollWidth > innerWidth + 1 || off.length ? 'page ' + document.documentElement.scrollWidth + ' of ' + innerWidth + ': ' + off.slice(0, 4).map((e) => e.id || e.className || e.tagName).join(', ') : ''; });
  /** Which sections of the page are on screen: whole tabs by id, Overview's panels one by one. */
  const seen = (pg) => pg.evaluate(() => Array.from(document.querySelectorAll('.container > .tab-content:not(#overviewTab), .container > .customer-header, #overviewTab .content-grid > div > *')).filter((e) => e.offsetHeight > 4).map((e) => e.id || e.className.replace('panel ', '')));

  try {
    section('1. Flag off');
    let s = await account([1440, 900], false);
    await s.go(PAT);
    await s.pg.waitForTimeout(1500);
    ok('no switch, Classic as it was, and none of the new files fetched', !(await s.pg.locator('#cvsBox').count()) && (await mode(s.pg)) === 'classic' && !s.got.some((u) => /customer-(view-switch|explorer)/.test(u)), s.got.filter((u) => /customer-(view|expl)/.test(u)).join());

    section('2. The switch');
    await s.store('put', 'feature_flags/_default', { customerFileExplorer: true });
    await s.pg.waitForTimeout(600);
    await s.go(PAT);
    await s.pg.locator('#cvsBox').waitFor();
    ok('no saved choice: Classic, with the switch above the section links', (await mode(s.pg)) === 'classic' && await s.pg.evaluate(() => document.querySelector('.container').firstElementChild.id === 'cvsBox' && document.querySelector('[data-cvs="classic"]').getAttribute('aria-pressed') === 'true'));
    ok('the section code is not fetched until it is wanted', !s.got.some((u) => /customer-explorer\.js/.test(u)));
    ok('Classic still runs off no side', !(await wide(s.pg)), await wide(s.pg));
    await s.pg.waitForTimeout(3000);
    const was = await s.store('records');
    await shot(s.pg, 'desktop-0-classic-with-switch');
    await s.pg.locator('[data-cvs="explorer"]').click();
    await inView(s.pg);
    ok('it opens on the same customer, in Overview', (await cur(s.pg)) === 'overview' && await s.pg.evaluate((id) => window._customerId === id, PAT) && /folder=overview/.test(s.pg.url()));

    section('3. One section at a time, desktop');
    await s.pg.waitForTimeout(800);
    await shot(s.pg, 'desktop-1-overview');
    const nameAt = await s.pg.evaluate(() => [document.querySelector('.cfe-name').textContent, window._currentLead.name]);
    ok('the bar names the customer once', nameAt[0] === nameAt[1] && !(await s.pg.locator('#customerName').isVisible()), nameAt.join(' / '));
    for (const x of SECTIONS) {
      await s.pg.locator('#cfeTree [data-cfe="' + x.id + '"]').click();
      const on = await seen(s.pg), run = await wide(s.pg);
      const tabs = on.filter((n) => /Tab$/.test(n));
      ok(x.label + ' opens alone', (await cur(s.pg)) === x.id && tabs.length <= 1 && (x.tab ? on.length === 1 && x.tab.includes(tabs[0]) : !tabs.length) && (on.length > 0 || await s.pg.locator('#cfeNone').isVisible()), on.join());
      ok(x.label + ' runs off no side', !run, run);
      if (['documents', 'photos', 'notes', 'invoices'].includes(x.id)) await shot(s.pg, 'desktop-2-' + x.id);
    }
    const inLine = await s.pg.evaluate(() => { window.NBDCustomerExplorer.open('invoices'); const p = Array.from(document.querySelectorAll('.container .panel')).find((e) => e.offsetHeight); return Math.round(p.getBoundingClientRect().left - document.querySelector('.cfe-title').getBoundingClientRect().left); });
    ok('a section starts in line with its title', Math.abs(inLine) < 2, inLine + 'px off');
    ok('the folders and the customer stay put while the middle scrolls', await s.pg.evaluate(async () => { window.NBDCustomerExplorer.open('documents'); window.scrollTo(0, 900); await new Promise((r) => setTimeout(r, 100)); const b = document.getElementById('cfeBar').getBoundingClientRect(), t = document.getElementById('cfeTree').getBoundingClientRect(); return scrollY > 200 && Math.abs(b.top) < 2 && Math.abs(t.top - b.bottom) < 2 && t.bottom <= innerHeight + 2; }));
    await s.pg.locator('.cfe-up summary').click();
    ok('Upload offers photos and documents, each the page\'s own', await s.pg.locator('.cfe-menu [data-action="openUploadModal"]').isVisible() && await s.pg.locator('.cfe-menu [data-action="openDocUploadModal"]').isVisible());
    await s.pg.locator('.cfe-menu [data-action="openDocUploadModal"]').click();
    ok('and it opens over the page', await s.pg.locator('#docUploadModal').isVisible());
    await s.pg.keyboard.press('Escape');
    await s.pg.locator('[data-cfe-share]').click();
    ok('Portal link opens the page\'s own sharing panel and makes no link', (await cur(s.pg)) === 'overview' && await s.pg.locator('#gallerySharePanel').isVisible() && !(await s.pg.locator('#fullPortalUrl').inputValue()));

    section('5. Links and the keyboard');
    await s.pg.evaluate(() => window.switchTab('photos'));
    ok('code that scrolls to a section opens it', (await cur(s.pg)) === 'photos');
    await s.pg.evaluate(() => { const a = document.createElement('a'); a.href = '#documentsTab'; a.id = 'cfe-test-link'; a.textContent = 'x'; document.querySelector('.container').appendChild(a); a.click(); a.remove(); });
    ok('so does a link to one', (await cur(s.pg)) === 'documents');
    await s.pg.locator('#cfeTree [data-cfe="documents"]').focus();
    await s.pg.keyboard.press('ArrowDown');
    await s.pg.keyboard.press('ArrowDown');
    await s.pg.keyboard.press('Enter');
    ok('arrows move through the folders, Enter opens, and focus lands on its title', (await cur(s.pg)) === 'calls' && await s.pg.evaluate(() => document.activeElement.classList.contains('cfe-title')));
    await s.pg.keyboard.press('Shift+Tab');
    ok('focus can be seen', await s.pg.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'));

    section('6. Nothing written');
    ok('no customer record changed by opening the look and every section', (await s.store('records')) === was);
    ok('the choice is the person\'s own setting', (await s.store('get', 'userSettings/demo-owner')).customerViewMode === 'explorer');

    section('2b. The choice holds');
    await s.pg.waitForTimeout(600);
    await s.pg.reload();
    await inView(s.pg);
    ok('after a reload, on the folder that was open', (await cur(s.pg)) === 'calls' && s.pg.url().includes('id=' + PAT));
    await s.go(OTHER);
    await inView(s.pg);
    ok('on another customer', (await cur(s.pg)) === 'overview');
    await s.pg.evaluate(() => localStorage.removeItem('nbd_customer_view'));
    await s.go(OTHER);
    await inView(s.pg);
    ok('and on a device that has never used it', true);
    await s.pg.waitForTimeout(800);
    await s.pg.evaluate(() => document.documentElement.setAttribute('data-theme', 'daylight'));
    await shot(s.pg, 'desktop-3-light');
    await s.pg.locator('#cfeTree [data-cfe="photos"]').click();
    await s.pg.waitForTimeout(500);
    await shot(s.pg, 'desktop-4-light-photos');
    await s.pg.locator('[data-cvs="classic"]').click();
    await s.pg.waitForFunction(() => !document.documentElement.classList.contains('cfe'));
    ok('back to Classic: every section is there again and the address is clean', await s.pg.evaluate(() => !document.querySelector('.cfe-off, #cfeBar, #cfeTree') && !/folder=/.test(location.search) && document.querySelector('.jump-nav').offsetHeight > 0));
    await s.pg.waitForTimeout(600);
    await s.pg.reload();
    await s.pg.locator('#cvsBox').waitFor();
    await s.pg.waitForTimeout(800);
    ok('and Classic holds after a reload', (await mode(s.pg)) === 'classic');
    ok('no page errors', !s.errors.length, s.errors.join(' | '));
    await s.close();

    section('4. The phone');
    s = await account([390, 844], true);
    await s.store('put', 'feature_flags/_default', { customerFileExplorer: true });
    await s.pg.waitForTimeout(600);
    await s.go(OTHER);
    await s.pg.locator('#cvsBox').waitFor();
    ok('Classic with the switch runs off no side', !(await wide(s.pg)), await wide(s.pg));
    await s.pg.waitForTimeout(2500);
    await shot(s.pg, 'phone-0-classic-with-switch');
    await s.pg.locator('[data-cvs="explorer"]').tap();
    await inView(s.pg);
    await s.pg.waitForTimeout(500);
    await shot(s.pg, 'phone-1-overview');
    const bad = [];
    for (const x of SECTIONS) {
      await s.pg.locator('[data-cfe-drawer]').tap();
      await s.pg.locator('#cfeTree [data-cfe="' + x.id + '"]').tap();
      await s.pg.waitForFunction((id) => window.NBDCustomerExplorer.current() === id && !document.documentElement.classList.contains('cfe-drawer'), x.id);
      const run = await wide(s.pg), on = await seen(s.pg);
      if (run) bad.push(x.id + ': ' + run);
      if (on.filter((n) => /Tab$/.test(n)).length > 1) bad.push(x.id + ' stacked: ' + on.join());
      if (['documents', 'photos', 'estimates'].includes(x.id)) await shot(s.pg, 'phone-2-' + x.id);
    }
    ok('every section opens alone from the drawer and runs off no side', !bad.length, bad.join(' | '));
    const small = await s.pg.evaluate(() => Array.from(document.querySelectorAll('#cfeBar a, #cfeBar button, #cfeBar summary, #cfePills a, #cfePills button, #cfeHead button')).filter((e) => e.offsetHeight && (e.offsetHeight < 43.5 || e.offsetWidth < 43.5)).map((e) => e.className + ' ' + e.offsetWidth + 'x' + e.offsetHeight));
    ok('every control in the frame is at least 44px', !small.length, small.join(' | '));
    await s.pg.evaluate(() => { window.NBDCustomerExplorer.open('photos'); window.scrollTo(0, 420); });
    await s.pg.waitForTimeout(200);
    const spot = await s.pg.evaluate(() => scrollY);
    ok('the row of folders stays at the top', await s.pg.evaluate(() => Math.abs(document.getElementById('cfePills').getBoundingClientRect().top) < 2));
    await s.pg.evaluate(() => document.querySelector('#cfePills [data-cfe="calls"]').focus());
    await s.pg.waitForTimeout(200);
    ok('focus in that row leaves the page where it was', Math.abs((await s.pg.evaluate(() => scrollY)) - spot) < 3, (await s.pg.evaluate(() => scrollY)) + ' of ' + spot);
    await s.pg.locator('#cfePills [data-cfe="calls"]').tap();
    ok('a tap on another opens it', (await cur(s.pg)) === 'calls');
    await s.pg.goBack();
    await s.pg.waitForFunction(() => window.NBDCustomerExplorer.current() === 'photos');
    ok('Back returns to the section and the spot', Math.abs((await s.pg.evaluate(() => scrollY)) - spot) < 3, (await s.pg.evaluate(() => scrollY)) + ' of ' + spot);
    await s.pg.locator('[data-cfe-drawer]').tap();
    await s.pg.waitForTimeout(400);
    ok('the drawer takes the focus and says what it is', await s.pg.evaluate(() => { const t = document.getElementById('cfeTree'); return t.contains(document.activeElement) && t.getAttribute('role') === 'dialog' && !!t.getAttribute('aria-label') && t.getBoundingClientRect().left === 0; }));
    ok('the drawer ends at the bottom of the screen and scrolls to its last folder', await s.pg.evaluate(() => { const t = document.getElementById('cfeTree'), r = t.getBoundingClientRect(), a = t.querySelectorAll('.cfe-row'), last = a[a.length - 1]; t.scrollTop = 1e6; const b = last.getBoundingClientRect(), hit = document.elementFromPoint(b.left + 60, b.top + b.height / 2); const good = Math.abs(r.bottom - innerHeight) < 2 && b.bottom <= innerHeight && last.contains(hit); t.scrollTop = 0; return good; }));
    await shot(s.pg, 'phone-3-drawer');
    await s.pg.goBack();
    await s.pg.waitForFunction(() => !document.documentElement.classList.contains('cfe-drawer'));
    ok('Back closes the drawer and stays on the section', (await cur(s.pg)) === 'photos' && await s.pg.evaluate(() => document.getElementById('cfeTree').inert === true));
    await s.pg.evaluate(() => { document.documentElement.setAttribute('data-theme', 'daylight'); window.scrollTo(0, 0); });
    await shot(s.pg, 'phone-4-light');
    ok('no page errors', !s.errors.length, s.errors.join(' | '));
    await s.close();
  } catch (e) { ok('the walk ran to its end', false, (e && e.stack) || e); }
  await browser.close();
  if (srv.close) await srv.close();
  done();
  process.exit(process.exitCode || 0);
})();

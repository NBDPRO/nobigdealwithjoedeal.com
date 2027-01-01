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
 *   6. the file lists: badges, preview, the one question before sharing, a phone's preview sheet and Back
 *   7. opening the look and every section in it writes nothing on any customer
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
const DOCS = (O) => [
  ['cfe-doc-1', { name: 'Sample shingle color sheet.svg', type: 'image/svg+xml', url: O + '/pro/demo-sdk/media/roof-after.svg', uploadedAt: '2026-12-22T15:00:00Z', sharedWithHomeowner: true }],
  ['cfe-doc-2', { name: 'Sample measurement sheet.svg', type: 'image/svg+xml', url: O + '/pro/demo-sdk/media/test-square.svg', uploadedAt: '2026-12-21T15:00:00Z' }],
  ['cfe-doc-3', { name: 'Sample agreement', type: 'contract', typeName: 'Roofing Contract', htmlPath: 'documents/demo-owner/' + PAT + '/sample-agreement.html', createdAt: '2026-12-20T15:00:00Z', status: 'sent' }],
  ['cfe-doc-4', { name: 'Sample inspection report', type: 'inspection_report', typeName: 'Inspection Report', htmlPath: 'documents/demo-owner/' + PAT + '/sample-report.html', createdAt: '2026-12-18T15:00:00Z' }],
  ['cfe-doc-5', { name: 'Sample supplement', type: 'supplement_request', typeName: 'Supplement Request', htmlPath: 'documents/demo-owner/' + PAT + '/sample-supplement.html', createdAt: '2026-12-17T15:00:00Z', sharedWithHomeowner: true }]
];
const PAPER = '<!doctype html><body style="font:16px/1.6 sans-serif;margin:32px;color:#222"><h1 style="font-size:24px">Sample agreement</h1><p>Made-up paper for the sample account. It names nobody and promises nothing.</p><script>document.title="ran"</script></body>';

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (_) {
    if (process.env.CI) ok('playwright is installed (required in CI)', false); else console.log('  ! playwright unavailable: SKIPPED');
    return done();
  }
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const srv = await start(), browser = await chromium.launch(), O = srv.origin;

  /** A wait or a press that never comes is one miss that says where the page was, not the end of the walk: a run of this
   *  job is slow to come by. After ten the rest is not worth reading, and the walk stops. */
  let missed = 0;
  function soften(pg) {
    pg.setDefaultTimeout(15000);
    const soft = (what, run, give) => async (...a) => {
      try { return await run(...a); } catch (e) {
        if (++missed > 10) throw e;
        const at = await pg.evaluate(() => [location.pathname + location.search, (document.querySelector('.cfe-title') || {}).textContent, document.querySelectorAll('.cfe-file').length + ' files', (document.querySelector('.cfe-empty:not([hidden])') || {}).textContent, (document.getElementById('nbd-dialog') || {}).innerText].filter(Boolean).join(' / ')).catch(() => '');
        ok(what(a), false, String((e && e.message) || e).split('\n')[0] + ' at ' + at);
        return give;
      }
    };
    pg.waitForFunction = soft((a) => 'waited for ' + String(a[0]).replace(/\s+/g, ' ').slice(0, 140), pg.waitForFunction.bind(pg));
    const L = Object.getPrototypeOf(pg.locator('body'));
    if (L.softened) return;
    L.softened = true;
    for (const m of ['click', 'tap', 'fill', 'focus', 'waitFor', 'selectOption', 'innerText', 'inputValue', 'getAttribute']) {
      const real = L[m];
      L[m] = function (...a) { return soft(() => m + ' on ' + this, real.bind(this), '')(...a); };
    }
  }

  async function account(size, mobile) {
    const cx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'allow', reducedMotion: 'reduce', timezoneId: 'America/New_York' });
    await cx.route('**/*', (r) => {
      const u = r.request().url();
      if (u.startsWith(O + '/')) return r.continue();
      if (FONT_HOST.test(u)) return OUT ? r.continue() : r.fulfill({ status: 200, contentType: /googleapis/.test(u) ? 'text/css' : 'font/woff2', body: '' });
      return r.abort('blockedbyclient');
    });
    const pg = await cx.newPage(), errors = [], got = [];
    soften(pg);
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
      await pg.waitForTimeout(400);                // the sample store saves itself 150 ms after a change
      await pg.goto(O + '/pro/explore/customer?id=' + id + (extra || ''));
      await pg.waitForFunction(() => window._customerId && window._currentLead && document.getElementById('customerName').textContent.trim() !== 'Loading...', null, { timeout: 40000 });
    };
    for (const [id, d] of DOCS(O)) await store('put', 'leads/' + PAT + '/documents/' + id, Object.assign({ userId: 'demo-owner', companyId: 'demo-owner', leadId: PAT }, d));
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
      ok(x.label + ' opens alone', (await cur(s.pg)) === x.id && tabs.length <= 1 && (x.tab ? on.length === (x.also ? 2 : 1) && x.tab.includes(tabs[0]) : !tabs.length) && (x.list ? !on.length && await s.pg.locator('#cfeFiles').isVisible() : on.length > 0 || await s.pg.locator('#cfeNone').isVisible()), on.join());
      ok(x.label + ' runs off no side', !run, run);
      if (['docs-tools', 'photos-tools', 'invoices'].includes(x.id)) await shot(s.pg, 'desktop-2-' + x.id);
    }
    const inLine = await s.pg.evaluate(() => { window.NBDCustomerExplorer.open('invoices'); const p = Array.from(document.querySelectorAll('.container .panel')).find((e) => e.offsetHeight); return Math.round(p.getBoundingClientRect().left - document.querySelector('.cfe-title').getBoundingClientRect().left); });
    ok('a section starts in line with its title', Math.abs(inLine) < 2, inLine + 'px off');
    ok('the folders and the customer stay put while the middle scrolls', await s.pg.evaluate(async () => { window.NBDCustomerExplorer.open('docs-tools'); window.scrollTo(0, 900); await new Promise((r) => setTimeout(r, 100)); const b = document.getElementById('cfeBar').getBoundingClientRect(), t = document.getElementById('cfeTree').getBoundingClientRect(); return scrollY > 200 && Math.abs(b.top) < 2 && Math.abs(t.top - b.bottom) < 2 && t.bottom <= innerHeight + 2; }));
    await s.pg.locator('.cfe-up summary').click();
    ok('Upload offers photos and documents, each the page\'s own', await s.pg.locator('.cfe-menu [data-action="openUploadModal"]').isVisible() && await s.pg.locator('.cfe-menu [data-action="openDocUploadModal"]').isVisible());
    await s.pg.locator('.cfe-menu [data-action="openDocUploadModal"]').click();
    ok('and it opens over the page', await s.pg.locator('#docUploadModal').isVisible());
    await s.pg.keyboard.press('Escape');
    await s.pg.locator('[data-cfe-share]').click();
    ok('Portal link opens the page\'s own sharing panel and makes no link', (await cur(s.pg)) === 'overview' && await s.pg.locator('#gallerySharePanel').isVisible() && !(await s.pg.locator('#fullPortalUrl').inputValue()));

    ok('no customer record changed by opening the look and every section', (await s.store('records')) === was);

    section('5. Links and the keyboard');
    await s.pg.evaluate(() => window.switchTab('photos'));
    ok('code that scrolls to a section opens it', (await cur(s.pg)) === 'photos');
    await s.pg.evaluate(() => { const a = document.createElement('a'); a.href = '#documentsTab'; a.id = 'cfe-test-link'; a.textContent = 'x'; document.querySelector('.container').appendChild(a); a.click(); a.remove(); });
    ok('so does a link to one', (await cur(s.pg)) === 'documents');
    await s.pg.evaluate(() => document.getElementById('docTemplateGrid').scrollIntoView());
    ok('and to the tools inside one', (await cur(s.pg)) === 'docs-tools');
    await s.pg.locator('#cfeTree [data-cfe="photos-shared"]').focus();
    await s.pg.keyboard.press('ArrowDown');
    await s.pg.keyboard.press('ArrowDown');
    await s.pg.keyboard.press('Enter');
    ok('arrows move through the folders, Enter opens, and focus lands on its title', (await cur(s.pg)) === 'calls' && await s.pg.evaluate(() => document.activeElement.classList.contains('cfe-title')));
    await s.pg.keyboard.press('Shift+Tab');
    ok('focus can be seen', await s.pg.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'));

    section('6. The file lists');
    const list = (id) => s.pg.locator('#cfeTree [data-cfe="' + id + '"]').click();
    const rows = () => s.pg.evaluate(() => Array.from(document.querySelectorAll('.cfe-file')).map((b) => b.querySelector('.cfe-file-name').textContent + ' ' + b.querySelector('.cfe-badge').textContent));
    await s.pg.evaluate(([where, html]) => import('/assets/vendor/firebase/10.12.2/firebase-storage.js').then((S) => Promise.all(where.map((p) => S.uploadBytes(S.ref(S.getStorage(), p), new Blob([html], { type: 'text/html' }))))), [DOCS(O).map((x) => x[1].htmlPath).filter(Boolean), PAPER]);
    await list('documents');
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length >= 5);
    const inDocs = await rows();
    ok('Documents holds the papers, each marked INTERNAL or SHARED in words', DOCS(O).every((x) => inDocs.some((t) => t.startsWith(x[1].name))) && inDocs.every((t) => / (INTERNAL|SHARED)$/.test(t)), inDocs.join(' | '));
    ok('a kind the portal never shows reads INTERNAL though its switch is on', inDocs.includes('Sample supplement INTERNAL'));
    await s.pg.locator('.cfe-file', { hasText: 'Sample agreement' }).click();
    await s.pg.locator('.cfe-frame').waitFor();
    ok('the preview is beside the list, with the page\'s scripts off', await s.pg.evaluate(() => { const f = document.querySelector('.cfe-frame'), l = document.querySelector('.cfe-list').getBoundingClientRect(), p = document.querySelector('.cfe-pre').getBoundingClientRect(); return f.getAttribute('sandbox') === '' && /Sample agreement/.test(f.srcdoc) && p.left > l.right && p.right <= innerWidth; }));
    await shot(s.pg, 'desktop-5-documents-preview');
    await list('docs-internal');
    ok('Internal leaves out what is shared and what is a report', (await rows()).join('|') === 'Sample measurement sheet.svg INTERNAL|Sample agreement INTERNAL', (await rows()).join('|'));
    await list('docs-reports');
    ok('Reports holds the reports', (await rows()).length === 2, (await rows()).join('|'));
    await list('action');
    ok('Needs Action names what is waited for', /Waiting for the customer to sign/.test(await s.pg.locator('.cfe-list').innerText()));
    const beforeShare = await s.store('records');
    await list('docs-internal');
    await s.pg.locator('.cfe-file', { hasText: 'measurement' }).click();
    await s.pg.locator('.cfe-pre [data-doc-homeowner-share]').click();
    await s.pg.locator('#nbd-dialog').waitFor();
    ok('Share asks first and names the file', /Sample measurement sheet/.test(await s.pg.locator('#nbd-dialog').innerText()));
    await shot(s.pg, 'desktop-6-share-question');
    await s.pg.locator('#nbd-dialog-cancel').click();
    await s.pg.waitForTimeout(300);
    ok('Cancel changes nothing', (await s.store('records')) === beforeShare);
    await s.pg.locator('.cfe-pre [data-doc-homeowner-share]').click();
    await s.pg.locator('#nbd-dialog-confirm').click();
    await s.pg.waitForTimeout(700);
    const on = async (n) => (await s.store('get', 'leads/' + PAT + '/documents/cfe-doc-' + n)).sharedWithHomeowner === true;
    ok('yes shares that one file and no other', await on(2) && !(await on(3)) && !(await on(4)));
    await list('docs-shared');
    ok('it is in Shared now', (await rows()).some((t) => /measurement.* SHARED/.test(t)), (await rows()).join('|'));
    await s.pg.locator('.cfe-file', { hasText: 'measurement' }).click();
    await s.pg.locator('.cfe-pre [data-doc-homeowner-share]').click();
    await s.pg.locator('#nbd-dialog-confirm').click();
    await s.pg.waitForTimeout(700);
    ok('and stops again the same way', !(await on(2)));

    // A photo report's "Share link" puts the report on the portal, so it is asked about as well.
    await s.store('put', 'leads/' + PAT + '/documents/cfe-doc-6', { userId: 'demo-owner', companyId: 'demo-owner', leadId: PAT, name: 'Sample photo report', source: 'photo_report', url: O + '/pro/demo-sdk/media/test-square.svg?n=6', storagePath: 'documents/demo-owner/sample-photo-report.pdf', createdAt: '2026-12-16T15:00:00Z' });
    await s.pg.evaluate(() => { window.linked = []; window.realOpen = window.NBDDocOpen; window.NBDDocOpen = { share: (id) => { window.linked.push(id); } }; return window.NBDCustomerDocs.refresh(); });
    await s.pg.waitForFunction(() => document.querySelector('[data-doc-share="cfe-doc-6"]'));
    await s.pg.waitForTimeout(300);
    const press = (sel) => s.pg.evaluate((q) => document.querySelector(q).click(), sel);
    const linked = () => s.pg.evaluate(() => window.linked.join());
    await press('[data-doc-share="cfe-doc-6"]');
    await s.pg.locator('#nbd-dialog').waitFor();
    ok('a photo report\'s Share link asks first, and says who can open it', !(await linked()) && /Sample photo report[\s\S]*Anyone with the link[\s\S]*portal/.test(await s.pg.locator('#nbd-dialog').innerText()));
    await s.pg.locator('#nbd-dialog-cancel').click();
    await s.pg.waitForTimeout(300);
    ok('Cancel makes no link', !(await linked()));
    await press('[data-doc-share="cfe-doc-6"]');
    await s.pg.locator('#nbd-dialog-confirm').click();
    await s.pg.waitForTimeout(300);
    ok('yes makes that one link', (await linked()) === 'cfe-doc-6');

    // Slow starts: the look can open before the file lists are here, and before the sign-in is done.
    await s.pg.evaluate(async () => {
      const files = window.NBDExplorerFiles, load = window.ScriptLoader.load;
      await window.NBDCustomerView.choose('classic');
      window.NBDExplorerFiles = null;
      window.ScriptLoader.load = (u) => (/customer-explorer-files/.test(u) ? new Promise(() => {}) : load.call(window.ScriptLoader, u));
      await window.NBDCustomerView.choose('explorer');
      window.putBack = () => { window.NBDExplorerFiles = files; window.ScriptLoader.load = load; };
    });
    await press('[data-doc-share="cfe-doc-6"]');
    await press('[data-doc-homeowner-share="cfe-doc-2"]');
    await s.pg.waitForTimeout(500);
    ok('until the lists are here, a share button waits: nothing is shared unasked', (await linked()) === 'cfe-doc-6' && !(await on(2)) && !(await s.pg.locator('#nbd-dialog').isVisible()));
    await s.pg.evaluate(async () => {
      window.putBack();
      window.NBDDocOpen = window.realOpen;           // not there yet on this page: it is fetched on the first tap
      await window.NBDCustomerView.choose('classic');
      const real = window.auth;
      window.auth = { currentUser: null };
      await window.NBDCustomerView.choose('explorer');
      await new Promise((r) => setTimeout(r, 500));
      window.auth = real;
      window.NBDCustomerExplorer.open('docs-notes');
    });
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length > 0);
    ok('opened before the sign-in is done, the notes still arrive', (await rows()).length > 0);
    await s.store('put', 'leads/' + PAT + '/documents/cfe-doc-6', { deleted: true });
    await s.pg.evaluate(() => window.NBDCustomerDocs.refresh());

    section('6b. Permits and HOA');
    const file = (n) => s.store('get', 'leads/' + PAT + '/documents/cfe-doc-' + n), wasFiles = JSON.stringify([await file(2), await file(3)]);
    for (const [name, pick] of [['Permits', 'measurement'], ['HOA', 'agreement']]) {
      await s.pg.locator('#cfeTree .cfe-new').click();
      await s.pg.locator('#nbd-dialog-input').fill(name);
      await s.pg.locator('#nbd-dialog-confirm').click();
      await s.pg.waitForFunction((n) => document.querySelector('.cfe-title').textContent === n, name);
      ok(name + ' opens, empty', await s.pg.locator('.cfe-empty').isVisible());
      await list('documents');
      await s.pg.locator('.cfe-file', { hasText: pick }).click();
      await s.pg.locator('.cfe-move-to').selectOption({ label: name });
      await s.pg.waitForFunction((n) => { const x = Array.from(document.querySelectorAll('#cfeTree .cfe-own')).find((e) => e.textContent.startsWith(n)); return x && !x.querySelector('.cfe-n').hidden; }, name);
    }
    await shot(s.pg, 'desktop-8-own-folders');
    await s.pg.locator('#cfeTree .cfe-own', { hasText: 'Permits' }).locator('a').click();
    await s.pg.waitForTimeout(400);
    await s.pg.reload();
    await inView(s.pg);
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length === 1 && document.querySelector('.cfe-title').textContent === 'Permits');   // the name follows the rows by a moment
    ok('after a reload the file is in Permits, still INTERNAL', (await rows()).join() === 'Sample measurement sheet.svg INTERNAL' && (await s.pg.locator('.cfe-title').innerText()) === 'Permits', (await rows()).join());
    await s.pg.locator('#cfeTree .cfe-own', { hasText: 'HOA' }).locator('a').click();
    ok('and the other one in HOA', (await rows()).join() === 'Sample agreement INTERNAL', (await rows()).join());
    ok('the files themselves were not touched', JSON.stringify([await file(2), await file(3)]) === wasFiles);
    await list('docs-internal');
    ok('Internal holds neither now', !(await rows()).some((t) => /measurement|agreement/.test(t)), (await rows()).join());
    await list('all');
    const every = await rows();
    ok('All Files has the papers and the notes', every.length > 5 && await s.pg.evaluate(() => Array.from(document.querySelectorAll('.cfe-file-sub')).some((e) => /^Note/.test(e.textContent))), every.length + ' rows');
    await s.pg.locator('.cfe-file').first().focus();
    await s.pg.keyboard.press('ArrowDown');
    ok('arrows walk the files and the preview follows', await s.pg.evaluate(() => document.activeElement === document.querySelectorAll('.cfe-file')[1] && document.querySelector('.cfe-pre').getAttribute('data-shown') === document.activeElement.getAttribute('data-file')));
    ok('nothing runs off the side', !(await wide(s.pg)), await wide(s.pg));
    await shot(s.pg, 'desktop-7-all-files');
    await list('calls');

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

    section('6c. Photos');
    // with the two photos the sample customer already has: 300
    const PICS = ['roof-front.svg', 'hail-hits.svg', 'gutter-dent.svg', 'ridge-cap.svg', 'vent-boot.svg', 'test-square.svg', 'roof-after.svg'];
    await s.store('put', 'photos/cfe-pic-sorted', { leadId: PAT, userId: 'demo-owner', companyId: 'demo-owner', url: O + '/pro/demo-sdk/media/roof-after.svg', phase: 'After', location: 'Ridge', description: 'Finished ridge', tags: ['Ridge'], filename: 'IMG_9001.svg', uploadedAt: '2026-12-29T15:00:00Z', date: '2026-12-29T15:00:00Z', sharedWithHomeowner: true });
    for (let i = 0; i < 297; i++) await s.store('put', 'photos/cfe-pic-' + i, { leadId: PAT, userId: 'demo-owner', companyId: 'demo-owner', url: O + '/pro/demo-sdk/media/' + PICS[i % PICS.length] + '?n=' + i, phase: i % 9 ? ['Before', 'During'][i % 2] : '', location: ['North slope', 'South slope', 'Ridge', 'Front gutter'][i % 4], description: 'Sample photo ' + (i + 1), damageType: i % 3 ? '' : 'Hail', tags: i % 5 ? [] : ['Chalk'], filename: 'IMG_' + i + '.svg', uploadedAt: new Date(Date.UTC(2026, 11, 1) + i * 6e4).toISOString(), date: new Date(Date.UTC(2026, 11, 1) + i * 6e4).toISOString() });
    await s.pg.locator('[data-cvs="explorer"]').click();
    await inView(s.pg);
    await s.pg.waitForTimeout(700);
    const t0 = Date.now();
    await s.go(PAT, '&folder=photos');
    await inView(s.pg);
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length === 60, null, { timeout: 30000 });
    console.log('    300 photos: open to a drawn grid in ' + (Date.now() - t0) + ' ms');
    ok('300 photos: 60 are drawn', await s.pg.locator('.cfe-file').count() === 60);
    await s.pg.waitForFunction((n) => document.querySelector('#cfeTree [data-cfe-n="photos"]').textContent === n, '300');     // the counts follow the list by 80 ms
    ok('no number is shown while photo numbers are off', !(await s.pg.evaluate(() => /#\d/.test(document.getElementById('cfeFiles').innerText))));
    await s.pg.locator('.cfe-file').nth(1).click();
    await s.pg.waitForTimeout(400);
    await shot(s.pg, 'desktop-9-photos');
    ok('the grid runs off no side', !(await wide(s.pg)), await wide(s.pg));
    await s.pg.evaluate(() => { while (!document.querySelector('.cfe-more').hidden) document.querySelector('.cfe-more').click(); });
    ok('every one can be reached', await s.pg.locator('.cfe-file').count() === 300 && !(await s.pg.locator('.cfe-more').isVisible()));
    // Showing more moves the keyboard to the first new photo, and the page can be left scrolled there or at the top: it differs
    // from run to run. So go to the top, wait for what is on screen, then count what was never fetched.
    await s.pg.evaluate(() => window.scrollTo(0, 0));
    await s.pg.waitForFunction(() => document.querySelector('.cfe-thumb img').naturalWidth > 0, null, { timeout: 10000 }).catch(() => {});
    await s.pg.waitForTimeout(700);
    const pics = await s.pg.evaluate(() => { const i = Array.from(document.querySelectorAll('.cfe-thumb img')); return { all: i.length, lazy: i.every((x) => x.loading === 'lazy'), first: i[0].naturalWidth > 0, last: i[i.length - 1].naturalWidth > 0, fetched: i.filter((x) => x.naturalWidth > 0).length, y: Math.round(window.scrollY), tall: document.documentElement.scrollHeight }; });
    ok('pictures far below the screen are not fetched', pics.lazy && pics.first && pics.fetched < pics.all / 2, JSON.stringify(pics));
    await s.pg.locator('[data-cut="location"]').selectOption('Ridge');
    await s.pg.locator('[data-cut="phase"]').selectOption('After');
    ok('filters narrow it together', (await rows()).join() === 'Finished ridge SHARED', (await rows()).join().slice(0, 200));
    await s.pg.locator('[data-cut="phase"]').selectOption('');
    await s.pg.locator('[data-cut="location"]').selectOption('');
    await list('photos-shared');
    ok('the shared set holds the shared one', (await rows()).join() === 'Finished ridge SHARED');
    await list('photos');
    await s.pg.locator('.cfe-file', { hasText: 'Sample photo 297' }).click();
    await s.pg.locator('.cfe-pre [data-action="toggleHomeownerShare"]').click();
    await s.pg.locator('#nbd-dialog-cancel').click();
    await s.pg.waitForTimeout(300);
    ok('a photo asks first too, and Cancel changes nothing', !(await s.store('get', 'photos/cfe-pic-296')).sharedWithHomeowner);
    await s.pg.locator('.cfe-pre [data-action="toggleHomeownerShare"]').click();
    await s.pg.locator('#nbd-dialog-confirm').click();
    await s.pg.waitForTimeout(600);
    ok('yes shares that one photo only', (await s.store('get', 'photos/cfe-pic-296')).sharedWithHomeowner === true && !(await s.store('get', 'photos/cfe-pic-295')).sharedWithHomeowner);
    await list('photos-tools');
    await s.pg.waitForTimeout(500);
    const pill = s.pg.locator('#photosByPhase [data-action="toggleHomeownerShare"]').first();
    await pill.scrollIntoViewIfNeeded();
    await pill.click();
    ok('and so does the Share pill in the page\'s own grid', await s.pg.locator('#nbd-dialog').isVisible());
    await s.pg.locator('#nbd-dialog-cancel').click();
    await list('action');
    ok('photos nobody sorted are one line in Needs Action', (await s.pg.evaluate(() => Array.from(document.querySelectorAll('.cfe-file-name')).map((e) => e.textContent).filter((t) => /to sort/.test(t)).join())) === '33 photos to sort');

    section('6e. Search');
    const type = async (q, n) => { await s.pg.locator('.cfe-ask').fill(q); await s.pg.waitForFunction((x) => document.querySelector('.cfe-told').textContent === x, n + (n === 1 ? ' match' : ' matches')); };
    await list('photos');
    const t1 = Date.now();
    await type('sample photo 7', 57);          // every word on the row: 7, 17, 70 to 79 and so on
    console.log('    search over 300 photos: ' + (Date.now() - t1) + ' ms, typing pause included');
    await type('chalk slope', 30);
    ok('search looks past the 60 drawn and says where it found it', /In the (tags|location|file type): /.test(await s.pg.locator('.cfe-file-hit').first().innerText()), await s.pg.locator('.cfe-file-hit').first().innerText());
    await shot(s.pg, 'desktop-11-search');
    await type('zebra', 0);
    ok('no match says so, and offers every file', /Nothing in Photos matches “zebra”/.test(await s.pg.locator('.cfe-empty').innerText()) && await s.pg.locator('.cfe-wide').isVisible());
    await type('measurement', 0);
    await s.pg.locator('.cfe-wide').click();
    ok('and looks there with the same words', (await cur(s.pg)) === 'all' && (await rows()).some((r) => /measurement/.test(r)) && (await s.pg.locator('.cfe-ask').inputValue()) === 'measurement');
    await s.pg.locator('.cfe-ask').fill('');

    section('6d. Calls, recordings, transcripts');
    const T0 = Date.UTC(2026, 11, 28, 15), own = { leadId: PAT, userId: 'demo-owner', companyId: 'demo-owner' };
    await s.store('put', 'phone_calls/cfe-call-1', Object.assign({ contactName: 'Pat Sample', direction: 'inbound', startedAtMs: T0, durationSec: 125, storagePath: 'calls/demo-owner/cube-acr/cfe-call-1.wav', summary: 'Asked when the crew comes and what color was picked.', transcript: 'You: Good morning.\nPat: Which day does the crew come?\nYou: Tuesday, before eight.', promises: [{ who: 'jo', text: 'Text the crew time', due: '2026-12-29' }, { who: 'them', text: 'Move the cars' }], followUpDate: '2026-12-29', sharedWithHomeowner: true }, own));
    await s.store('put', 'phone_calls/cfe-call-2', Object.assign({ contactName: 'Pat Sample', direction: 'outbound', startedAtMs: T0 - 864e5, durationSec: 9, status: 'short', summary: '' }, own));
    await s.store('put', 'leads/' + PAT + '/recordings/cfe-rec-1', Object.assign({ status: 'complete', recordedAt: new Date(T0 - 2 * 864e5), audioPath: 'audio/demo-owner/' + PAT + '/cfe-rec-1.webm', audioDurationSec: 61, summary: { overview: 'Walked the back slope together.' }, segments: [{ speaker: 'A', text: 'This is the back slope.' }] }, own));
    await s.go(PAT, '&folder=calls');
    await inView(s.pg);
    // customer-calls.js leaves the sample account alone (its own address check), so it is run here by hand, the check widened
    const reader = fs.readFileSync(path.join(__dirname, '../docs/pro/js/customer-calls.js'), 'utf8'), widened = reader.replace('\\/pro\\/customer(', '\\/pro\\/explore\\/customer(');
    ok('the page\'s own call reader can be run on the sample customer', widened !== reader);
    await s.pg.evaluate(() => { delete window.__NBD_LOADED['customer-calls']; });
    await s.pg.evaluate(widened);
    await s.pg.evaluate(() => { const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), w = (o, x) => x.split('').forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0))); w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); w(36, 'data'); b.setUint32(40, n, true); for (let i = 0; i < n; i++) b.setUint8(44 + i, 128); return import('/assets/vendor/firebase/10.12.2/firebase-storage.js').then((S) => S.uploadBytes(S.ref(S.getStorage(), 'calls/demo-owner/cube-acr/cfe-call-1.wav'), new Blob([b.buffer], { type: 'audio/wav' }))).then(() => 1); });
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length >= 3, null, { timeout: 30000 });
    ok('Calls lists the calls and the recording, every one INTERNAL', (await rows()).length === 3 && (await rows()).every((r) => / INTERNAL$/.test(r)), (await rows()).join(' | '));
    await s.pg.locator('.cfe-file', { hasText: 'Incoming call' }).click();
    const said = await s.pg.locator('.cfe-pre').innerText();
    ok('the call opens with its summary, promises and transcript', /Asked when the crew/.test(said) && /You: Text the crew time \(by Dec 29/.test(said) && /before eight/.test(said), said);
    ok('no sound is fetched or drawn before Play', !(await s.pg.locator('#cfeFiles audio').count()));
    await s.pg.locator('.cfe-pre [data-cfe-do="play"]').click();
    await s.pg.locator('.cfe-tape audio').waitFor();
    ok('Play puts the player in place, from a copy in this tab', /^blob:/.test(await s.pg.locator('.cfe-tape audio').getAttribute('src')));
    await shot(s.pg, 'desktop-10-call');
    const noShare = () => s.pg.evaluate(() => Array.from(document.querySelectorAll('#cfeFiles button, #cfeFiles a, #cfeFiles select')).filter((e) => e.offsetHeight && (/share|send|portal|link/i.test(e.textContent) && !e.matches('[data-only], .cfe-file') || e.matches('[data-doc-homeowner-share], [data-action="toggleHomeownerShare"], .cfe-move-to'))).map((e) => e.outerHTML.slice(0, 80)).join());
    ok('nothing on a call can share it', !(await noShare()), await noShare());
    await list('recordings');
    ok('Recordings holds what can be played', (await rows()).length === 2, (await rows()).join(' | '));
    await s.pg.locator('.cfe-file', { hasText: 'Recorded call' }).click();
    ok('nothing on a recording can share it', !(await noShare()), await noShare());
    await list('transcripts');
    ok('Transcripts holds what was written down', (await rows()).length === 2, (await rows()).join(' | '));
    await type('before eight', 1);
    ok('search finds what was said', /In the transcript: .*before eight/.test(await s.pg.locator('.cfe-file-hit').innerText()), await s.pg.locator('.cfe-file-hit').innerText());
    await shot(s.pg, 'desktop-12-search-transcript');
    await list('portal');
    ok('and none is on the portal, whatever its record says', !(await rows()).some((r) => /Pat Sample|Recorded/.test(r)), (await rows()).join(' | '));
    await list('action');
    ok('the call to follow up is in Needs Action', /Follow up Dec 29/.test(await s.pg.locator('.cfe-list').innerText()));
    await list('calls');
    await s.pg.locator('.cfe-file', { hasText: 'Incoming call' }).click();
    await s.pg.locator('.cfe-pre [data-cfe-do="call"]').click();
    ok('Call actions opens that call on the page\'s own card', (await cur(s.pg)) === 'calls-tools' && await s.pg.locator('[data-call-card="phone:cfe-call-1"]').isVisible());
    await list('timeline');
    ok('Activity Timeline has the page\'s timeline and its filters', await s.pg.locator('#tlFilters').isVisible() && await s.pg.locator('#timelineTab').isVisible());
    await s.pg.locator('#tlFilters [data-filter="photo"]').click();
    ok('and a filter keeps you there', (await cur(s.pg)) === 'timeline');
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
      if (['photos', 'estimates'].includes(x.id)) await shot(s.pg, 'phone-2-' + x.id);
    }
    ok('every section opens alone from the drawer and runs off no side', !bad.length, bad.join(' | '));
    const small = await s.pg.evaluate(() => Array.from(document.querySelectorAll('#cfeBar a, #cfeBar button, #cfeBar summary, #cfePills a, #cfePills button, #cfeHead button')).filter((e) => e.offsetHeight && (e.offsetHeight < 43.5 || e.offsetWidth < 43.5)).map((e) => e.className + ' ' + e.offsetWidth + 'x' + e.offsetHeight));
    ok('every control in the frame is at least 44px', !small.length, small.join(' | '));
    await s.pg.evaluate(() => { window.NBDCustomerExplorer.open('docs-tools'); window.scrollTo(0, 420); });
    await s.pg.waitForTimeout(200);
    const spot = await s.pg.evaluate(() => scrollY);
    ok('the row of folders stays at the top', await s.pg.evaluate(() => Math.abs(document.getElementById('cfePills').getBoundingClientRect().top) < 2));
    await s.pg.evaluate(() => document.querySelector('#cfePills [data-cfe="calls"]').focus());
    await s.pg.waitForTimeout(200);
    ok('focus in that row leaves the page where it was', Math.abs((await s.pg.evaluate(() => scrollY)) - spot) < 3, (await s.pg.evaluate(() => scrollY)) + ' of ' + spot);
    await s.pg.locator('#cfePills [data-cfe="calls"]').tap();
    ok('a tap on another opens it', (await cur(s.pg)) === 'calls');
    await s.pg.goBack();
    await s.pg.waitForFunction(() => window.NBDCustomerExplorer.current() === 'docs-tools');
    ok('Back returns to the section and the spot', Math.abs((await s.pg.evaluate(() => scrollY)) - spot) < 3, (await s.pg.evaluate(() => scrollY)) + ' of ' + spot);
    await s.pg.locator('[data-cfe-drawer]').tap();
    await s.pg.waitForTimeout(400);
    ok('the drawer takes the focus and says what it is', await s.pg.evaluate(() => { const t = document.getElementById('cfeTree'); return t.contains(document.activeElement) && t.getAttribute('role') === 'dialog' && !!t.getAttribute('aria-label') && t.getBoundingClientRect().left === 0; }));
    ok('the drawer ends at the bottom of the screen and scrolls to its last folder', await s.pg.evaluate(() => { const t = document.getElementById('cfeTree'), r = t.getBoundingClientRect(), a = t.querySelectorAll('.cfe-row'), last = a[a.length - 1]; t.scrollTop = 1e6; const b = last.getBoundingClientRect(), hit = document.elementFromPoint(b.left + 60, b.top + b.height / 2); const good = Math.abs(r.bottom - innerHeight) < 2 && b.bottom <= innerHeight && last.contains(hit); t.scrollTop = 0; return good; }));
    await shot(s.pg, 'phone-3-drawer');
    await s.pg.goBack();
    await s.pg.waitForFunction(() => !document.documentElement.classList.contains('cfe-drawer'));
    ok('Back closes the drawer and stays on the section', (await cur(s.pg)) === 'docs-tools' && await s.pg.evaluate(() => document.getElementById('cfeTree').inert === true));
    await s.go(PAT);
    await inView(s.pg);
    await s.pg.locator('#cfePills [data-cfe="documents"]').tap();
    await s.pg.waitForFunction(() => document.querySelectorAll('.cfe-file').length >= 5);
    await s.pg.waitForTimeout(400);
    await shot(s.pg, 'phone-5-documents');
    ok('phone: the list runs off no side', !(await wide(s.pg)), await wide(s.pg));
    const at = await s.pg.evaluate(() => { window.scrollTo(0, 160); return scrollY; });
    await s.pg.locator('.cfe-file', { hasText: 'color sheet' }).tap();
    await s.pg.locator('.cfe-pre .cfe-pic').waitFor();
    ok('phone: the preview covers the screen and takes the focus', await s.pg.evaluate(() => { const p = document.querySelector('.cfe-pre'), r = p.getBoundingClientRect(); return r.left === 0 && Math.round(r.width) === innerWidth && p.getAttribute('role') === 'dialog' && p.contains(document.activeElement); }));
    const tiny = await s.pg.evaluate(() => Array.from(document.querySelectorAll('.cfe-pre button, .cfe-pre a')).filter((e) => e.offsetHeight && (e.offsetHeight < 43.5 || e.offsetWidth < 43.5)).map((e) => e.className + ' ' + e.offsetWidth + 'x' + e.offsetHeight));
    ok('phone: every button in it is at least 44px', !tiny.length, tiny.join(' | '));
    await shot(s.pg, 'phone-6-preview');
    await s.pg.goBack();
    await s.pg.waitForFunction(() => !document.documentElement.classList.contains('cfe-sheet'));
    ok('phone: Back closes it on the same list and spot', (await cur(s.pg)) === 'documents' && Math.abs((await s.pg.evaluate(() => scrollY)) - at) < 3);
    await s.pg.evaluate(() => window.NBDCustomerExplorer.open('docs-shared'));
    await s.pg.locator('.cfe-file', { hasText: 'color sheet' }).tap();
    const says = () => s.pg.evaluate(() => document.querySelector('.cfe-pre .cfe-badge').textContent + (document.documentElement.classList.contains('cfe-sheet') ? '' : ' and closed'));
    await s.pg.locator('.cfe-pre [data-doc-homeowner-share]').tap();
    await s.pg.locator('#nbd-dialog-confirm').tap();
    await s.pg.waitForFunction(() => !document.querySelector('.cfe-list .cfe-file'));
    ok('phone: a file that leaves the list stays open and says INTERNAL now', (await says()) === 'INTERNAL', await says());
    await s.pg.locator('.cfe-pre [data-doc-homeowner-share]').tap();
    await s.pg.locator('#nbd-dialog-confirm').tap();
    await s.pg.waitForFunction(() => document.querySelector('.cfe-list .cfe-file'));
    ok('phone: and SHARED once it is shared again', (await says()) === 'SHARED', await says());
    await s.pg.goBack();
    await s.pg.waitForFunction(() => !document.documentElement.classList.contains('cfe-sheet'));
    await s.pg.evaluate(() => window.NBDCustomerExplorer.open('documents'));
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

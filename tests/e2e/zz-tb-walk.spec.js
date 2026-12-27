// TEMPORARY, never merged: walks the Template Builder with made-up data and keeps pictures.
// @tbwalk
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const { loginAs, safeEvaluate, safeWaitForFunction } = require('./fixtures/auth');
const OUT = path.join(__dirname, '..', '..', 'tb-out'); fs.mkdirSync(OUT, { recursive: true });
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
function admin() {
  const { initializeApp, getApps } = require('firebase-admin/app');
  if (!getApps().length) initializeApp({ projectId: 'nobigdeal-pro', storageBucket: 'nobigdeal-pro.firebasestorage.app' });
  return { db: require('firebase-admin/firestore').getFirestore(), auth: require('firebase-admin/auth').getAuth(), bucket: require('firebase-admin/storage').getStorage().bucket('nobigdeal-pro.firebasestorage.app') };
}
const DESK = { viewport: { width: 1280, height: 860 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1' };
const creds = { email: 'owner-walk@nbd.test', password: 'nbd-e2e-password-1' };

for (const [size, use] of [['desk', DESK], ['phone', PHONE]].filter((x) => !process.env.TB_SIZE || x[0] === process.env.TB_SIZE)) {
  test.describe('walk ' + size + ' @tbwalk', () => {
    test.use(use);
    test('walk', async ({ page, context }) => {
      test.setTimeout(420_000); page.setDefaultTimeout(9000); page.setDefaultNavigationTimeout(40000);
      const log = []; const note = (...a) => { const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); log.push(s); console.log('WALK ' + size + ' ' + s); };
      page.on('pageerror', (e) => note('PAGEERROR', String(e && e.message)));
      page.on('console', (m) => { if (m.type() === 'error') note('CONSOLE', m.text().slice(0, 240)); });
      const { db, auth, bucket } = admin();
      try { await auth.createUser({ uid: NBD, email: creds.email, password: creds.password, emailVerified: true, displayName: 'Alex Owner' }); } catch (_) { /* there from the other size */ }
      await auth.setCustomUserClaims(NBD, { companyId: NBD, role: 'admin' });
      await db.doc('users/' + NBD).set({ firstName: 'Alex', lastName: 'Owner', onboarded: true, email: creds.email }, { merge: true });
      await db.doc('companies/' + NBD).set({ name: 'NBD', ownerId: NBD, status: 'active', plan: 'growth' }, { merge: true });
      await db.doc('subscriptions/' + NBD).set({ plan: 'growth', status: 'active' }, { merge: true });
      await db.doc('feature_flags/' + NBD).set({ templateBuilder: true }, { merge: true });
      const lead = 'walk-' + size;
      await db.doc('leads/' + lead).set({ firstName: 'Sam', lastName: 'Sample ' + size, address: '12 Test Lane', city: 'Milford', phone: '(555) 010-0100', email: 'sam@example.com', stage: 'new', jobType: 'cash', userId: NBD, companyId: NBD, deleted: false, e2eTestData: true, createdAt: new Date() });
      for (let i = 0; i < 12; i++) await db.doc('leads/walk-x' + i).set({ firstName: 'Made', lastName: 'Up ' + i, address: i + ' Nowhere Rd', userId: NBD, companyId: NBD, stage: 'new', deleted: false, createdAt: new Date() });

      const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
      const answer = (re, fn) => page.route(re, async (r) => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS }); const d = (JSON.parse(r.request().postData() || '{}').data) || {}; r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ result: await fn(d) }) }); });
      const renders = [];
      await answer(/\/listPdfTemplates/, async () => ({ templates: [{ id: 'pdfA', title: 'Our license and insurance', pageCount: 2, shared: true }, { id: 'pdfB', title: 'Fill me', pageCount: 1, shared: true, fillCount: 2 }, { id: 'pdfC', title: 'Not shared', pageCount: 1 }] }));
      await answer(/\/getDocumentHtml/, async (d) => { const row = (await db.doc('leads/' + d.leadId + '/documents/' + d.docId).get()).data(); const [b] = await bucket.file(row.htmlPath).download(); return { html: b.toString('utf8'), typeName: row.typeName, filename: row.filename, signedAt: null }; });
      await answer(/\/renderPdf/, async (d) => { renders.push(d); return { ok: true, url: 'http://127.0.0.1:5000/pro/favicon.svg', filename: 'x.pdf' }; });
      await page.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'application/json', body: '[]' }));
      await page.addInitScript(() => { try { localStorage.setItem('nbd-onboarding-complete', '1'); localStorage.setItem('nbd_push_optin_snoozed_until', String(Date.now() + 3600000)); } catch (_) {} });

      let n = 0;
      const shot = async (name, full) => { const f = path.join(OUT, size + '-' + String(++n).padStart(2, '0') + '-' + name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 62, fullPage: !!full, scale: size === 'phone' ? 'device' : 'css' }).catch((e) => note('SHOT', name, e.message)); };
      const step = async (name, fn) => { try { const r = await fn(); note('OK', name, r == null ? '' : r); } catch (e) { note('FAIL', name, String(e && e.message).slice(0, 700)); await shot('FAIL-' + name.replace(/\W+/g, '-')); } };
      const host = page.locator('#tbHost'), status = page.locator('#tbHost .tb-status'), paper = page.frameLocator('.tb-frame');
      const over = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const tab = async (t) => { const b = page.getByRole('tab', { name: t }); if (await b.isVisible()) await b.click(); };
      const small = () => page.locator('#tbHost button:visible, #tbHost a:visible').evaluateAll((b) => b.filter((x) => x.getBoundingClientRect().height < 43.5).map((x) => x.textContent));

      await loginAs(page, creds);
      await safeWaitForFunction(page, () => !!(window._user && window._user.uid && window.NBDFlags && window.NBDFlags.isLoaded()), null, { timeout: 60_000 });

      await step('dashboard row', async () => {
        await safeEvaluate(page, async () => { if (window.ScriptLoader && window.ScriptLoader.loadBundle) await window.ScriptLoader.loadBundle('docgen').catch(() => {}); window.goTo('docs'); });
        const row = page.locator('a.tl-doc-row[href="/pro/template-builder"]');
        await expect(row).toBeVisible({ timeout: 20_000 });
        await row.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
        await shot('docs-row');
        const counts = await page.evaluate(() => ({ all: (document.querySelector('.tl-filter-btn[data-arg="all"] .tl-filter-count') || {}).textContent, rows: document.querySelectorAll('#tlCategories .tl-doc-row').length, cats: [].map.call(document.querySelectorAll('.tl-category'), (c) => { const k = c.getAttribute('data-cat'), chip = document.querySelector('.tl-filter-btn[data-arg="' + k + '"] .tl-filter-count'); return [k, c.querySelectorAll('.tl-doc-row').length, (c.querySelector('.tl-cat-count') || {}).textContent, chip && chip.textContent]; }) }));
        await row.click();
        await expect(host).toContainText('Ready-made formats', { timeout: 40_000 });
        return counts;
      });
      await step('library', async () => { if (!/template-builder/.test(page.url())) await page.goto('/pro/template-builder'); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 }); await page.waitForTimeout(600); await shot('library'); await shot('library-full', true); return { over: await over(), small: await small() }; });

      const NAME = 'Work day letter ' + size;
      await step('make it yours', async () => {
        await page.locator('.tb-card', { hasText: 'What to expect on work day' }).getByRole('button', { name: 'Make it yours' }).click();
        await page.getByLabel('Template name').fill(NAME);
        await shot('editor');
        await page.locator('.tb-open').nth(3).click();                  // Before we get there, the checklist
        await page.waitForTimeout(300); await shot('editor-block');
        return { over: await over(), small: await small(), blocks: await page.locator('.tb-open').allInnerTexts() };
      });
      await step('add and remove a block', async () => {
        await page.locator('.tb-chip', { hasText: 'Note box' }).click();
        await page.getByLabel('Words').last().fill('**Parking:** please leave the street open for {{');
        await page.waitForTimeout(400);
        await page.getByLabel('Words').last().fill('**Parking:** leave room for the trailer.');
        const names = await page.locator('.tb-blockhead [aria-label^="Remove"]').count();
        await page.locator('.tb-blockhead [aria-label^="Remove"]').last().click();
        const saidRemoved = await status.innerText();
        await status.getByRole('button', { name: 'Undo' }).click();
        return { names, saidRemoved, after: await page.locator('.tb-blockhead [aria-label^="Remove"]').count() };
      });
      await step('look', async () => { await page.getByRole('tab', { name: 'Look' }).click(); await page.getByRole('button', { name: 'Bold', exact: true }).click(); await page.waitForTimeout(500); await shot('look'); await tab('See the page'); await page.waitForTimeout(700); await shot('see-page'); return { over: await over() }; });
      await step('save template', async () => { await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(status).toContainText('Saved.', { timeout: 20_000 }); await shot('saved'); });

      await step('fill for a customer', async () => {
        await page.getByRole('button', { name: '← Templates' }).click();
        await page.locator('.tb-card', { hasText: NAME }).getByRole('button', { name: 'Fill it in' }).click();
        await expect(page.locator('.tb-cust').first()).toBeVisible({ timeout: 15_000 });
        await shot('fill-pick');
        await page.locator('.tb-custs').waitFor(); await page.getByLabel('Customer', { exact: true }).first().fill('Sample ' + size);
        await page.locator('.tb-cust', { hasText: 'Sample ' + size }).click();
        await page.getByLabel('Planned start').fill('2027-01-12');
        await page.getByLabel('Crew arrives around').fill('7:30 AM');
        await page.waitForTimeout(500); await shot('fill'); await tab('See the page'); await page.waitForTimeout(700); await shot('fill-page');
        const text = await paper.locator('body').innerText();
        return { over: await over(), small: await small(), text: text.slice(0, 1200) };
      });
      const toPdf = async (html, name) => { if (!html) return 'no html'; const p2 = await context.newPage(); await p2.setContent(html, { waitUntil: 'load' }); await p2.waitForTimeout(800); await p2.pdf({ path: path.join(OUT, size + '-' + name + '.pdf'), preferCSSPageSize: true, printBackground: true }).catch((e) => note('PDF', e.message)); await p2.close(); return html.length; };
      await step('print', async () => { await page.getByRole('button', { name: 'Print or save PDF' }).click(); await page.waitForTimeout(800); return toPdf(await page.locator('.tb-printer').getAttribute('srcdoc'), 'print'); });
      await step('leave a half filled form', async () => {
        await page.getByRole('button', { name: '← Templates' }).click(); await page.waitForTimeout(300);
        const asked = await status.innerText().catch(() => ''), gone = await page.locator('.tb-cards').count() > 0; if (!gone) { await shot('leave-asks'); await status.getByRole('button', { name: 'Leave without saving' }).click(); }
        await page.locator('.tb-card', { hasText: NAME }).getByRole('button', { name: 'Fill it in' }).click();
        const kept = await page.getByLabel('Crew arrives around').inputValue();
        return { asked, wentToLibrary: gone, keptWhatITyped: kept };
      });
      await step('save to customer', async () => {
        await page.getByLabel('Customer', { exact: true }).first().fill('Sample ' + size); await page.locator('.tb-cust', { hasText: 'Sample ' + size }).click();
        await page.getByLabel('Planned start').fill('2027-01-12'); await page.getByLabel('Crew arrives around').fill('7:30 AM');
        await page.getByRole('button', { name: 'Save to customer' }).click();
        await expect(page.locator('.tb-filed')).toContainText('Nothing was sent.', { timeout: 30_000 }); await page.waitForTimeout(300); await shot('filed');
        const saved = (await db.collection('leads/' + lead + '/documents').get()).docs.map((d) => d.data()); 
        await page.getByRole('link', { name: 'Open their Documents' }).click();
        await page.waitForURL(/customer/, { timeout: 30_000 });
        await safeWaitForFunction(page, () => (window._customerDocs || []).length > 0, null, { timeout: 60_000 });
        await page.waitForTimeout(2500); await shot('customer-landing');
        return { url: page.url(), row: saved.map((x) => [x.type, x.typeName, x.filename, x.status]) };
      });
      await step('customer documents row', async () => {
        const row = page.locator('.doc-item[data-doc-id]:visible', { hasText: NAME }).first();
        await expect(row).toBeVisible({ timeout: 20_000 }); await row.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await shot('docs-tab');
        const buttons = (await row.locator('button:visible, a:visible').allInnerTexts()).map((x) => x.trim());
        await row.locator('[data-doc-view]').click();
        await expect(page.locator('#nbd-doc-viewer-overlay')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(2500); await shot('viewer');
        const foot = (await page.locator('#nbd-doc-viewer-overlay button:visible').allInnerTexts()).map((x) => x.trim());
        return { buttons, foot };
      });
      await step('viewer pdf', async () => {
        const b = page.locator('#nbd-doc-viewer-overlay button:visible', { hasText: /PDF/ }).first(); const label = await b.innerText();
        const dl = page.waitForEvent('download', { timeout: 45_000 }).catch(() => null); await b.click(); 
        const d = await Promise.race([dl, page.waitForTimeout(20_000).then(() => null)]); if (d) await d.saveAs(path.join(OUT, size + '-viewer.pdf')); await shot('viewer-pdf');
        return { label, downloaded: !!d };
      });
      await step('share with homeowner', async () => {
        await page.goto('/pro/customer.html?id=' + lead); await safeWaitForFunction(page, () => (window._customerDocs || []).length > 0, null, { timeout: 60_000 });
        const b = page.locator('[data-doc-homeowner-share]:visible').first(); if (!(await b.count())) return 'no share button';
        await b.click(); await page.waitForTimeout(2500); const label = await page.locator('[data-doc-homeowner-share]').first().innerText();
        const rowNow = (await db.collection('leads/' + lead + '/documents').get()).docs[0].data();
        const vis = require('../../functions/portal-doc-policy').isDocVisibleToHomeowner(rowNow);
        return { label, sharedFlag: rowNow.sharedWithHomeowner, customerCanSeeIt: vis };
      });

      const B = async () => { await page.goto('/pro/template-builder'); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 }); };
      await step('come back and edit', async () => {
        await B(); await page.locator('.tb-card', { hasText: NAME }).getByRole('button', { name: 'Edit' }).click();
        await page.locator('.tb-open').first().click(); const t = page.getByLabel('Words').first(); await t.fill((await t.inputValue()) + '\n\nWe text you the night before.');
        await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(status).toContainText('Saved.', { timeout: 20_000 });
        await B(); await page.locator('.tb-card', { hasText: NAME }).getByRole('button', { name: 'Edit' }).click(); await tab('See the page');
        const kept = /We text you the night before/.test(await paper.locator('body').innerText()), look = await paper.locator('.h-band').count();
        await tab('Blocks'); return { kept, look };
      });
      await step('phone back button from the editor', async () => {
        await page.getByLabel('Template name').fill(NAME + ' x'); let asked = '';
        const onD = async (d) => { asked = d.type(); await d.dismiss().catch(() => {}); }; page.on('dialog', onD);
        await page.goBack({ timeout: 8000 }).catch(() => {}); await page.waitForTimeout(1500); page.off('dialog', onD);
        return { asked, url: page.url() };
      });
      await step('table rows keep their cells', async () => {
        page.once('dialog', (d) => d.accept().catch(() => {})); await page.goto('/pro/template-builder').catch(() => {}); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 });
        await page.locator('.tb-filebtn input').first().setInputFiles(path.join(__dirname, '..', '..', '.tb-walk', 'walkaround.docx'));
        await expect(page.getByLabel('Template name')).toHaveValue('Pre-Job Walkaround', { timeout: 15_000 }); await page.waitForTimeout(400); await shot('word-in');
        await tab('See the page'); await page.waitForTimeout(500); await shot('word-page'); await tab('Blocks');
        const cells = async () => { await tab('See the page'); await page.waitForTimeout(500); const t = await paper.locator('table').innerText(); await tab('Blocks'); return t.replace(/\s+/g, ' '); };
        const before = await cells(); await page.locator('.tb-open', { hasText: 'Table' }).click(); await shot('table-edit', true);
        const area = page.getByLabel('Rows that are always there, one per line'); const v = await area.inputValue();
        await area.fill('Ridge cap\n' + v); const afterInsert = await cells();
        await area.fill(v.replace('Shingles', 'Shingle')); const afterRename = await cells();
        return { before, afterInsert, afterRename };
      });
      await step('removing a column', async () => {
        page.once('dialog', (d) => d.accept().catch(() => {})); await page.goto('/pro/template-builder').catch(() => {}); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 });
        await page.locator('.tb-card', { hasText: 'Material and color picks' }).getByRole('button', { name: 'Make it yours' }).click();
        await page.locator('.tb-open', { hasText: 'Table' }).click(); const a = await page.getByLabel('Rows that are always there, one per line').inputValue();
        await page.getByRole('button', { name: 'Remove Notes' }).click(); const b = await page.getByLabel('Rows that are always there, one per line').inputValue();
        return { a, b };
      });
      await step('estimate pages', async () => {
        page.once('dialog', (d) => d.accept().catch(() => {})); await page.goto('/pro/template-builder').catch(() => {}); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 });
        // About us, written
        await page.locator('.tb-card').filter({ has: page.getByRole('heading', { name: 'About us', exact: true }) }).last().getByRole('button', { name: 'Make it yours' }).click(); await page.waitForTimeout(300); await shot('about');
        await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(status).toContainText('Saved.', { timeout: 20_000 });
        const said = await page.locator('.tb-problems').first().innerText();
        await page.getByRole('button', { name: '← Templates' }).click(); await page.getByRole('button', { name: 'Set up estimate pages' }).click();
        await page.getByLabel('From your templates').selectOption({ label: 'About us' }); const warned = await host.innerText();
        await page.getByLabel('From your PDFs').selectOption({ label: 'Our license and insurance (2 pages)' });
        await page.getByLabel('Line on the cover').fill('Good roofs, plainly priced.'); await page.waitForTimeout(300); await shot('pages', true);
        await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(status).toContainText('Saved', { timeout: 20_000 });
        // finish the page's words, then the list stops complaining
        await page.goto('/pro/template-builder'); await expect(host).toContainText('Ready-made formats', { timeout: 40_000 });
        await page.locator('.tb-card').filter({ has: page.getByRole('heading', { name: 'About us', exact: true }) }).first().getByRole('button', { name: 'Edit' }).click();
        const opens = await page.locator('.tb-open').count(); let wrote = 0;
        for (let i = 0; i < opens; i++) { const o = page.locator('.tb-open').nth(i); await o.click(); const w = page.getByLabel('Words'); if (!(await w.count())) continue; if (/Write here/.test(await w.first().inputValue())) { await w.first().fill(wrote ? 'We walk the roof with you, write down what we found, and clean up every day.' : 'I started this company with one truck. We work on roofs, siding and gutters close to home.'); wrote++; } }
        await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(status).toContainText('Saved.', { timeout: 20_000 });
        await page.getByRole('button', { name: '← Templates' }).click(); await page.getByRole('button', { name: 'Set up estimate pages' }).click(); await page.waitForTimeout(300); await shot('pages-ready', true);
        const after = await host.innerText();
        return { said, wrote, stillStopped: /can’t print yet/.test(after), saysUnfinished: /Write here|not ready|can’t print/.test(warned), over: await over(), small: await small() };
      });
      await step('estimate builder shows them', async () => {
        await db.doc('leads/' + lead + '').set({ primaryEstimateId: null }, { merge: true });
        await page.goto('/pro/dashboard'); await safeWaitForFunction(page, () => !!(window._user && window.ScriptLoader && window.NBDFlags && window.NBDFlags.isLoaded()), null, { timeout: 60_000 });
        await safeEvaluate(page, async (id) => { await window.ScriptLoader.loadBundle('estimates'); window.openEstimateV2Builder({ leadId: id }); }, lead);
        await expect(page.locator('#estV2Modal.open')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(1500);
        const v3 = page.locator('#estV2Modal.v3-on #v3Toggle'); if (await v3.count()) { await v3.click(); await page.waitForTimeout(400); }
        const st = await page.evaluate(() => { const b = document.getElementById('v2ownPages'); return { hidden: b && b.hidden, text: b && b.textContent }; });
        await page.evaluate(() => { const b = document.getElementById('v2ownPages'); for (let p = b; p; p = p.parentElement) { if (p.classList && p.classList.contains('collapsed')) p.classList.remove('collapsed'); if (p.tagName === 'DETAILS') p.open = true; } b.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(600); await shot('builder-pages');
        return st;
      });
      if (size === 'desk') await step('stock formats on paper', async () => {
        const core = require('../../docs/pro/js/template-builder-core.js'), fm = require('../../docs/pro/js/template-builder-formats.js');
        const sharpLogo = await page.evaluate(() => (window._brandLogoSrc ? window._brandLogoSrc() : '')).catch(() => '');
        const brand = { legalName: 'No Big Deal Solutions LLC', displayName: 'No Big Deal Home Solutions', tagline: 'No Big Deal, We Got You Covered', colors: { primary: '#1a3057', accent: '#BD5728' }, contact: { phone: '(859) 420-7382', email: 'info@nobigdealwithjoedeal.com', website: 'nobigdealwithjoedeal.com' } };
        const p3 = await context.newPage(); await p3.setViewportSize({ width: 720, height: 960 }); await p3.emulateMedia({ media: 'print' }); const out = [];
        for (const f of fm) { const t = core.sanitizeTemplate(f); await p3.setContent(core.render(t, { brand, logoSrc: sharpLogo, answers: core.startAnswers(t, {}) }), { waitUntil: 'load' }); await p3.waitForTimeout(250); out.push([f.id, (await p3.evaluate(() => document.querySelector('.tb-page').scrollHeight)) / 960]); }
        await p3.close(); return { logo: sharpLogo.length, out };
      });
      await step('switch off again', async () => {
        await db.doc('feature_flags/' + NBD).set({ templateBuilder: false }, { merge: true }); await page.goto('/pro/template-builder'); await expect(host).toContainText('switched on for this account yet', { timeout: 30_000 }); await shot('off');
        const t = await db.collection('companies/' + NBD + '/docFormats').get(); await db.doc('feature_flags/' + NBD).set({ templateBuilder: true }, { merge: true }); return { templatesKept: t.size };
      });
      fs.writeFileSync(path.join(OUT, size + '-log.txt'), log.join('\n'));
    });
  });
}

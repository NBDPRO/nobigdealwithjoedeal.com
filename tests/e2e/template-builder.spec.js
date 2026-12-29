// @ts-check
// Template Builder (2026-12-22, J-055) in a real browser, signed in as a company
// that is not NBD: switched off it opens nothing; switched on, a ready-made format
// is made the company's own, saved, filled in for a customer and filed on that
// customer's Documents tab. A Word file opens as a template to edit. The page fits
// a phone and a desktop.
//
// Runs in the emulator harness: npm run test:e2e:authed:emu
// @engines

const { test, expect } = require('@playwright/test');
const { requireTestUser, loginAs, safeEvaluate, safeWaitForFunction } = require('./fixtures/auth');
const { p, docx } = require('../lib/make-docx');

// The customer and the switch are written with the emulator's admin SDK, as the other specs do.
function admin() {
  const { initializeApp, getApps } = require('firebase-admin/app');
  if (!getApps().length) initializeApp({ projectId: 'nobigdeal-pro' });
  return { db: require('firebase-admin/firestore').getFirestore(), auth: require('firebase-admin/auth').getAuth() };
}
// The switch is one field on this rep's own flags doc, and is put back at the end.
const setSwitch = (uid, on) => admin().db.doc('feature_flags/' + uid).set({ templateBuilder: on }, { merge: true });

test.describe('Template Builder @engines', () => {
  // A blank one is often printed and written on, so a last line on its own second sheet is wasted paper.
  test('every ready-made format prints on one letter page', async ({ page }) => {
    const B = require('../../docs/pro/js/template-builder-core.js'), formats = require('../../docs/pro/js/template-builder-formats.js');
    await page.setViewportSize({ width: 720, height: 960 });   // letter paper inside its half inch margins
    await page.emulateMedia({ media: 'print' });
    const brand = { legalName: 'Sample Roofing LLC', displayName: 'Sample Roofing', contact: { phone: '555-0100', email: 'office@example.com', website: 'example.com' } };
    const logo = 'data:image/png;base64,' + require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'docs/assets/images/nbd-logo.png')).toString('base64');
    const over = [];
    for (const f of formats) {
      const t = B.sanitizeTemplate(f);
      await page.setContent(B.render(t, { brand, logoSrc: logo, answers: B.startAnswers(t, {}) }), { waitUntil: 'load' });
      const tall = await page.evaluate(() => document.querySelector('.tb-page').scrollHeight);
      if (tall > 960) over.push(f.name + ': ' + tall);
    }
    expect(over).toEqual([]);
  });

  test('off, then on: format -> own template -> customer copy', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
    const creds = requireTestUser(), s = Date.now(), { db, auth } = admin();
    const user = await auth.getUserByEmail(creds.email), uid = user.uid;
    await db.doc('leads/zztb-' + s).set({ firstName: 'Pat', lastName: 'Builder' + s, address: '1 Sample St', userId: uid, companyId: (user.customClaims || {}).companyId || uid, stage: 'new', deleted: false, e2eTestData: true, createdAt: new Date() });
    await loginAs(page, creds);

    try {
      await setSwitch(uid, false);
      await page.goto('/pro/template-builder');
      await expect(page.locator('#tbHost')).toContainText('switched on for this account yet', { timeout: 30_000 });
      await expect(page.locator('.tb-card')).toHaveCount(0);

      await setSwitch(uid, true);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      const card = page.locator('.tb-card', { hasText: 'Crew work order' });
      await expect(card).toBeVisible({ timeout: 40_000 });
      const fits = async (where) => {
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(over, where + ' scrolls sideways').toBeLessThanOrEqual(0);
        const small = await page.locator('#tbHost button:visible').evaluateAll((bs) => bs.filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
        expect(small, where + ' has a button too small to tap').toEqual([]);
      };
      await fits('the library');

      // A Word file becomes a template in the browser, and nothing is saved until Save.
      await page.locator('.tb-filebtn input').setInputFiles({ name: 'pool-notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: docx(p('Pool care notes', { style: 'Title' }) + p('Pump room code: ________') + p('☐ Cover the pool')) });
      await expect(page.getByLabel('Template name')).toHaveValue('Pool care notes', { timeout: 15_000 });
      await expect(page.locator('#tbHost')).toContainText('Check it against the original');
      await fits('a Word file in the editor');
      page.once('dialog', (d) => d.accept());   // the browser's own "leave without saving?"
      await page.reload();
      await expect(card).toBeVisible({ timeout: 40_000 });

      // Make it the company's own, and save it.
      await card.getByRole('button', { name: 'Make it yours' }).click();
      const name = 'Our work order ' + s;
      await page.getByLabel('Template name').fill(name);
      await page.locator('.tb-open').first().click();
      await fits('the editor');
      await page.getByRole('tab', { name: 'Look' }).click();
      await page.getByRole('button', { name: 'Bold', exact: true }).click();
      await fits('the look tab');
      await page.getByRole('tab', { name: 'See the page' }).click();
      const paper = page.frameLocator('.tb-frame');
      await expect(paper.locator('h1')).toHaveText(name);
      // Another company's page wears its own name, never NBD's.
      expect(await paper.locator('body').innerText()).not.toMatch(/no big deal|nbd/i);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('.tb-status')).toContainText('Saved.', { timeout: 20_000 });

      // The pages around an estimate: the saved template goes above the estimate, and the list is kept.
      await page.getByRole('button', { name: '← Templates' }).click();
      await page.getByRole('button', { name: 'Set up estimate pages' }).click();
      await page.getByLabel('From your templates').selectOption({ label: name });
      await page.getByRole('button', { name: 'Move ' + name + ' up' }).click();
      await page.getByRole('button', { name: 'Move ' + name + ' up' }).click();
      await page.getByLabel('Line on the cover').fill('Good roofs, plainly priced.');
      await fits('the estimate pages');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('.tb-status')).toContainText('Saved.', { timeout: 20_000 });
      const kept = (await db.doc('companies/' + ((user.customClaims || {}).companyId || uid) + '/docFormats/estimate-pages').get()).data();
      expect(kept.blocks.map((b) => b.type)).toEqual(['cover', 'template', 'estimate', 'photos']);
      expect(kept.blocks[0].line).toBe('Good roofs, plainly priced.');

      // It is there after a reload, on a desktop, with the page beside the form.
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.reload();
      const own = page.locator('.tb-card', { hasText: name });
      await expect(own).toBeVisible({ timeout: 40_000 });
      await own.getByRole('button', { name: 'Fill it in' }).click();
      await page.getByLabel('Customer', { exact: true }).first().fill('Builder' + s);
      await page.locator('.tb-cust', { hasText: 'Builder' + s }).click();
      await expect(paper.locator('body')).toContainText('Pat Builder' + s);
      await expect(page.locator('.tb-frame')).toBeVisible();
      await fits('the fill form');

      await page.getByRole('button', { name: 'Save to customer' }).click();
      await expect(page.locator('.tb-status')).toContainText('Fill in');   // a required box is still empty
      await page.getByLabel('Work date (required)').fill('2027-01-08');
      await page.getByLabel('What to do (required)').fill('Replace the back slope.');
      await page.getByRole('button', { name: 'Save to customer' }).click();
      await expect(page.locator('.tb-filed')).toContainText('Nothing was sent.', { timeout: 30_000 });
      await expect(paper.locator('body')).toContainText('January 8, 2027');

      // The customer page can open what was filed.
      await page.goto('/pro/customer.html?id=zztb-' + s);
      await safeWaitForFunction(page, () => !!window._user && typeof window.getDocs === 'function' && !!window.storage, null, { timeout: 40_000 });
      const row = await safeEvaluate(page, async (id) => {
        const docs = (await window.getDocs(window.collection(window.db, 'leads', id, 'documents'))).docs.map((d) => d.data());
        return docs.map((d) => ({ type: d.type, typeName: d.typeName, status: d.status, path: d.htmlPath, url: d.url || d.htmlUrl || null }));
      }, 'zztb-' + s);
      expect(row).toEqual([{ type: 'custom_template', typeName: name, status: 'draft', path: expect.stringMatching(new RegExp('^documents/' + uid + '/zztb-' + s + '/d-')), url: null }]);
      expect(errors).toEqual([]);
    } finally {
      // Off again, and no page list left behind for the estimate specs that share this company.
      await db.doc('companies/' + ((user.customClaims || {}).companyId || uid) + '/docFormats/estimate-pages').delete();
      await setSwitch(uid, false);
    }
  });
});

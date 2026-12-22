// @ts-check
// Template Builder (2026-12-22, J-055) in a real browser, signed in as a company
// that is not NBD: switched off it opens nothing; switched on, a ready-made format
// is made the company's own, saved, filled in for a customer and filed on that
// customer's Documents tab. The page fits a phone and a desktop.
//
// Runs in the emulator harness: npm run test:e2e:authed:emu
// @engines

const { test, expect } = require('@playwright/test');
const { requireTestUser, loginAs, safeEvaluate, safeWaitForFunction } = require('./fixtures/auth');

// The switch is one field on this rep's own flags doc, written the way the console
// would (the emulator's admin token), and put back at the end.
async function setSwitch(uid, on) {
  const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const r = await fetch(`http://${host}/v1/projects/nobigdeal-pro/databases/(default)/documents/feature_flags/${uid}?updateMask.fieldPaths=templateBuilder`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { templateBuilder: { booleanValue: on } } }),
  });
  expect(r.ok, 'the flag write must land').toBe(true);
}

test.describe('Template Builder @engines', () => {
  test('off, then on: format -> own template -> customer copy', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
    await loginAs(page, requireTestUser());
    await safeWaitForFunction(page, () => !!window._user && typeof window.setDoc === 'function', null, { timeout: 30_000 });
    const s = Date.now();
    const uid = await safeEvaluate(page, async (a) => {
      const u = window._user.uid;
      await window.setDoc(window.doc(window.db, 'leads', 'zztb-' + a.s), { firstName: 'Pat', lastName: 'Builder' + a.s, address: '1 Sample St', userId: u, companyId: (window._userClaims || {}).companyId || u, stage: 'new', e2eTestData: true, createdAt: window.serverTimestamp() });
      return u;
    }, { s });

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
        console.log('SHOT ' + where.replace(/ /g, '-') + ' ' + (await page.screenshot({ type: 'jpeg', quality: 45 })).toString('base64')); // TEMP: first CI run only
        expect(over, where + ' scrolls sideways').toBeLessThanOrEqual(0);
        const small = await page.locator('#tbHost button:visible').evaluateAll((bs) => bs.filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
        expect(small, where + ' has a button too small to tap').toEqual([]);
      };
      await fits('the library');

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
      await setSwitch(uid, false);
    }
  });
});

const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
for (const [size, opts] of K.SIZES) test('prices ' + size, async ({ browser }) => {
  test.setTimeout(300000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(ctx); const page = await ctx.newPage();
  const uid = await K.ownerUid(), pid = size === 'phone' ? 'flash_003' : 'under_005';
  await K.db.doc('feature_flags/_default').set({ supplierPricing: true });
  await K.db.doc('companyProfile/' + uid).set({ pricing: { supplierCompare: { purchaseTaxPct: 7 } } }, { merge: true });
  await K.db.doc('catalogCosts/' + uid).set({ companyId: uid, costs: { [pid]: { cost: { good: 9.5, better: 9.5, best: 9.5 } } }, updatedAt: K.now() }, { merge: true });
  await loginAs(page, K.creds); K.watch(page, size); await K.started(page);
  const body = page.locator('#prlOverlay');
  await K.step(page, size, 'the product library has Stores & prices', async () => {
    await page.waitForFunction(() => window.NBDFlags && window.NBDFlags.enabled('supplierPricing') && window.goTo, null, { timeout: 40000 });
    await page.evaluate(() => window.goTo('products')); const b = page.locator('[data-prl-action="openProduct"][data-prl-id="' + pid + '"]').first();
    await b.waitFor({ state: 'attached', timeout: 30000 }); if (await b.isVisible()) { await b.scrollIntoViewIfNeeded(); await K.shot(page, size, 'pr-card'); await b.click(); } else { await K.shot(page, size, 'pr-folded'); await page.evaluate((p) => window.NBDPriceOffersUI.open(p), pid); } await expect(body).toBeVisible(); await page.waitForTimeout(1500); await K.shot(page, size, 'pr-empty', '#prlOverlay');
  });
  const form = (t) => page.locator('[data-prl-form="' + t + '"]');
  await K.step(page, size, 'one product unit in estimate units', async () => { const f = page.locator('[data-prl-form="ratio"]').first(); if (!(await f.count())) return; const r = f.locator('[name=ratio]'); if (!(await r.inputValue())) await r.fill('2'); await K.shot(page, size, 'pr-ratio', '#prlOverlay'); await f.locator('[type=submit]').click(); await page.waitForTimeout(2500); await K.shot(page, size, 'pr-ratio-saved', '#prlOverlay'); });
  await K.step(page, size, 'add a supplier', async () => { if (await page.locator('[data-prl-action="showAddOffer"]').count()) return; await page.locator('[data-prl-action="showAddSupplier"]').click(); await form('supplier').locator('[name=supplierId]').selectOption('custom'); await form('supplier').locator('[name=label]').fill('Made Up Supply'); await K.shot(page, size, 'pr-supplier', '#prlOverlay'); await form('supplier').locator('[type=submit]').click(); await expect(form('supplier')).toHaveCount(0, { timeout: 30000 }); });
  await K.step(page, size, 'add an item with its pack', async () => {
    await page.locator('[data-prl-action="showAddOffer"]').click(); const f = form('offer'); await f.locator('[name=title]').fill('Test item'); K.note(size, 'offer form', (await f.innerText()).slice(0, 900));
    const unit = await page.evaluate((p) => window._productLib.getProducts().find((x) => x.id === p).unit, pid); K.note(size, 'product unit', unit);
    await f.locator('[name=purchaseUnit]').selectOption('EA'); const num = f.locator('[name=num]'), den = f.locator('[name=den]'); if (await num.count()) { await num.fill('1'); await den.fill('1'); }
    await K.shot(page, size, 'pr-item', '#prlOverlay'); await f.locator('[type=submit]').click(); await expect(form('offer')).toHaveCount(0, { timeout: 30000 });
  });
  await K.step(page, size, 'add a price', async () => {
    await page.locator('[data-prl-action="showAddPrice"]').first().click(); const f = form('price'); K.note(size, 'price form', (await f.innerText()).slice(0, 900)); await f.locator('[name=priceText]').fill('12.50');
    const kind = f.locator('select[name=kind]'); if (await kind.count()) await kind.selectOption('paid').catch(() => {}); const tax = f.locator('[name=tax][value=no]'); if (await tax.count()) await tax.first().check({ force: true }); else await f.locator('select[name=tax]').selectOption('no');
    await K.shot(page, size, 'pr-price', '#prlOverlay'); await f.locator('[type=submit]').click(); await expect(form('price')).toHaveCount(0, { timeout: 30000 }); await K.shot(page, size, 'pr-item-priced', '#prlOverlay');
  });
  await K.step(page, size, 'update my cost and new quotes', async () => { const cp = page.locator('[data-prl-action="confirmPack"]').first(); if (await cp.count()) { await cp.click(); await expect(cp).toHaveCount(0, { timeout: 20000 }); } await page.locator('[data-prl-action="showCost"]').first().click(); await expect(body).toContainText('New quotes', { timeout: 20000 }); await page.locator('.prl-h3', { hasText: 'New quotes' }).scrollIntoViewIfNeeded(); await K.shot(page, size, 'pr-cost', '#prlOverlay'); K.note(size, 'cost panel', (await body.innerText()).slice(0, 3000)); });
  await K.step(page, size, 'approve', async () => {
    for (const b of await body.locator('[data-prl-change="quoteTick"]').all()) await b.check({ force: true });
    await page.locator('[data-prl-action="approveCost"]').scrollIntoViewIfNeeded(); await K.shot(page, size, 'pr-approve', '#prlOverlay'); await page.locator('[data-prl-action="approveCost"]').click(); await page.waitForTimeout(1500);
    const ask = page.locator('button', { hasText: /approve anyway|yes|continue|^ok$|confirm/i }).last(); if (await ask.isVisible().catch(() => false)) { await K.shot(page, size, 'pr-ask'); await ask.click(); }
    await expect(page.locator('[data-prl-action="approveCost"]')).toHaveCount(0, { timeout: 30000 }); await K.shot(page, size, 'pr-approved', '#prlOverlay'); const b = (await K.db.doc('catalogCosts/' + uid).get()).data() || {}; K.note(size, 'cost book codes', Object.keys(b.xactCosts || {}));
  });
  await K.step(page, size, 'undo for quotes is there', async () => { const u = page.locator('[data-prl-action="undoQuote"]').first(); await u.scrollIntoViewIfNeeded(); await K.shot(page, size, 'pr-undo', '#prlOverlay'); await u.click(); await page.locator('#nbd-dialog-confirm').click(); await page.waitForTimeout(2500); K.note(size, 'codes after undo', JSON.stringify((((await K.db.doc('catalogCosts/' + uid).get()).data()) || {}).xactCosts || {}).slice(0, 400)); await K.shot(page, size, 'pr-undone', '#prlOverlay'); });
  await ctx.close();
});

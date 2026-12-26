const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
const CER = require('../../docs/pro/js/customer-estimate-rows.js');
for (const [size, opts] of K.SIZES) test('paper ' + size, async ({ browser }) => {
  test.setTimeout(300000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL, timezoneId: 'America/New_York' }, opts)), page = await ctx.newPage();
  const uid = await K.ownerUid(), at = Math.max(Date.now(), Date.UTC(2026, 11, 26, 5) + 60000);
  await page.addInitScript(() => { try { localStorage.setItem('nbd-onboarding-complete', '1'); } catch (e) { /* none */ } });
  await K.db.doc('companyProfile/' + uid).set({ materialSupplier: '' }, { merge: true });
  const est = { userId: uid, companyId: uid, sq: 27.6, pl: '9/12', stories: 2, tearOffLayers: 1, grandTotal: 9120, subtotal: 9120, tax: 0, taxRate: 0, mode: 'cash',
    rows: [K.row('LAB TO1', 'Tear Off 1 Layer Comp Shingles', 24, 'SQ', 1250), K.row('RFG 240-TAMKO-HAIL', 'TAMKO HailGuard (Class 4, tested beyond)', 27.6, 'SQ', 4000), K.row('LAB INST-SH', 'Install Shingles (Labor Only)', 27.6, 'SQ', 1000), K.row('RFG IWS', 'Ice & Water Shield (Eave Protection)', 6, 'SQ', 400), K.row('RFG SYN', 'Synthetic Underlayment Standard', 27, 'SQ', 650), K.row('RFG DRPE-AL', 'Drip Edge Aluminum (F-Style)', 150, 'LF', 300)] };
  const s = await K.seed(uid, { lead: { stage: 'contract_signed', jobColorChoice: 'Made Up Grey', accessNotes: 'Gate code 0000, dog in the yard' }, est });
  const whole = (await K.db.doc('estimates/' + s.estId).get()).data();
  await K.db.doc('estimates/' + s.estId).update({ signedPrice: { at, totalCents: 912000, fields: JSON.parse(JSON.stringify(CER.signedPriceSnapshot(whole))), fingerprint: CER.pricedFingerprint(whole) } });
  await loginAs(page, K.creds); K.watch(page, size);
  await K.step(page, size, 'the company supplier in Settings', async () => {
    await page.waitForFunction(() => window.goTo && window.switchSettingsTab, null, { timeout: 40000 });
    await page.evaluate(async () => { window.goTo('settings'); await new Promise((r) => setTimeout(r, 1500)); window.switchSettingsTab('company-profile'); });
    const i = page.locator('#cp_materialSupplier'); await i.waitFor({ state: 'visible', timeout: 30000 }); await i.scrollIntoViewIfNeeded(); await i.fill('QXO'); await K.shot(page, size, 'pw-supplier'); await page.locator('#cp_materialSupplierSave').click(); await page.waitForTimeout(2500);
    expect((await K.db.doc('companyProfile/' + uid).get()).data().materialSupplier).toBe('QXO');
  });
  await page.goto('/pro/customer.html?id=' + s.leadId);
  const box = page.locator('#signedPaperwork'), act = (a) => box.locator('[data-pw-act="' + a + '"]');
  await K.step(page, size, 'the panel shows', async () => { await box.waitFor({ state: 'attached', timeout: 40000 }); if (!(await box.isVisible())) { const id = await box.evaluate((e) => { const p = e.closest('[role=tabpanel],[data-tab-panel],.tab-panel,.cust-tab'); return p && p.id; }); K.note(size, 'panel is under', id); const t = page.locator('[role=tab],[data-tab]').filter({ hasText: /job|production|overview/i }).first(); await t.click().catch(() => {}); } await box.scrollIntoViewIfNeeded(); await K.shot(page, size, 'pw-panel', '#signedPaperwork'); });
  await K.step(page, size, 'crew sheet', async () => { await box.locator('[data-pw-k=sheet]').click(); await expect(box.locator('[data-pw="sheet.sq"]')).toHaveValue('27.6', { timeout: 20000 }); await K.shot(page, size, 'pw-sheet', '#signedPaperwork'); K.note(size, 'sheet', await box.locator('[data-pw^="sheet."]').evaluateAll((x) => x.map((e) => e.dataset.pw + '=' + e.value))); await act('save-sheet').scrollIntoViewIfNeeded(); await K.shot(page, size, 'pw-sheet-end'); await act('save-sheet').click(); await page.waitForTimeout(2000); const l = (await K.db.doc('leads/' + s.leadId).get()).data(); K.note(size, 'crew text', l.crewSheet && l.crewSheet.text); expect(l.crewSheet.text).not.toContain('$'); });
  await K.step(page, size, 'material order, and the HailGuard question', async () => {
    await box.locator('[data-pw-k=order]').click(); await expect(box.locator('[data-pw="supplier"]')).toHaveValue('QXO', { timeout: 20000 }); await box.locator('[data-pw="supplier"]').scrollIntoViewIfNeeded(); await K.shot(page, size, 'pw-order', '#signedPaperwork'); K.note(size, 'order', await box.locator('[data-pw^="line."]').evaluateAll((x) => x.map((e) => e.value)));
    await act('save-order').scrollIntoViewIfNeeded(); await act('save-order').click(); await page.waitForTimeout(800); await K.shot(page, size, 'pw-order-stopped'); K.note(size, 'message', await box.locator('[data-pw-msg]').innerText()); await expect(box.locator('[data-pw-msg]')).toContainText('may not carry TAMKO HailGuard');
    const k = await box.locator('[data-pw$=".name"]').evaluateAll((x) => { const e = x.find((y) => /hailguard/i.test(y.value)); return e.dataset.pw.replace('.name', '.store'); }); await box.locator('[data-pw="' + k + '"]').fill('ABC Supply'); await act('save-order').scrollIntoViewIfNeeded(); await act('save-order').click(); await page.waitForTimeout(3000); await box.scrollIntoViewIfNeeded(); await K.shot(page, size, 'pw-order-saved', '#signedPaperwork');
    const o = await K.db.collection('leads/' + s.leadId + '/jobs/j1/orders').get(); K.note(size, 'orders', o.docs.map((d) => [d.data().store, d.data().status, d.data().items.length])); expect(o.size).toBe(2);
  });
  await K.step(page, size, 'it lands in the production strip', async () => { await page.reload(); await box.waitFor({ state: 'attached', timeout: 40000 }); await page.locator('#productionPanel').scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); await K.shot(page, size, 'pw-production', '#productionPanel'); });
  await ctx.close();
});

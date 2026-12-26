const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
for (const [size, opts] of K.SIZES) test('crew ' + size, async ({ browser }) => {
  test.setTimeout(300000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(ctx); const page = await ctx.newPage();
  const uid = await K.ownerUid();
  await loginAs(page, K.creds); K.watch(page, size); await K.started(page);
  await K.step(page, size, 'rates in Settings', async () => {
    await page.waitForFunction(() => window.goTo && window.switchSettingsTab, null, { timeout: 40000 });
    await page.evaluate(async () => { window.goTo('settings'); await new Promise((r) => setTimeout(r, 1500)); window.switchSettingsTab('company-profile'); });
    const base = page.locator('#cp_sub_base'); await base.waitFor({ state: 'visible', timeout: 30000 }); await base.scrollIntoViewIfNeeded(); await K.shot(page, size, 'cw-settings');
    for (const [id, v] of [['cp_crew_one', '100'], ['cp_crew_two', '200'], ['cp_crew_oneShort', '70'], ['cp_crew_twoShort', '140'], ['cp_sub_base', '10'], ['cp_sub_load', '50'], ['cp_sub_steep', '5'], ['cp_sub_story2', '3']]) await page.locator('#' + id).fill(v);
    await K.shot(page, size, 'cw-settings-filled'); const ok = await page.evaluate(() => window._templatePricingSaveCrew()); K.note(size, 'crew rates saved', ok); expect(ok).toBe(true);
    const fit = await page.locator('#cp_sub_base').evaluate((e) => { const p = e.closest('.panel'), w = document.documentElement.clientWidth; return { off: [...p.querySelectorAll('input')].filter((i) => i.getBoundingClientRect().right > w + 1).map((i) => i.id), boxes: p.querySelectorAll('[id^=cp_sub_]').length }; }); K.note(size, 'settings fit', fit);
  });
  const s = await K.seed(uid, { lead: {}, est: { deleted: true, rows: [] } });
  await K.step(page, size, 'an estimate with a roof on it', async () => {
    await page.evaluate(async (leadId) => { await window.ScriptLoader.loadBundle('estimates'); if (window.loadLeads) await window.loadLeads(); window.openEstimateV2Builder({ leadId }); }, s.leadId);
    await expect(page.locator('#estV2Modal.open')).toBeVisible({ timeout: 20000 }); await page.waitForFunction(() => window.NBD_XACT_CATALOG && window.EstimateV2UI, null, { timeout: 20000 }); await page.waitForTimeout(600);
    const t = page.locator('#estV2Modal.v3-on #v3Toggle'); if (await t.count()) await t.click(); await page.waitForTimeout(300);
    await page.evaluate(() => { const u = window.EstimateV2UI; u.updateMeasurement('rawSqft', 2400); u.updateMeasurement('eaveLf', 120); u.updateMeasurement('ridgeLf', 45); u.updateMeasurement('pitch', 9); u.updateMeasurement('stories', 2); u.loadPreset('standard-reroof'); });
    await expect(page.locator('#v2scopeList .v2-scope-item').first()).toBeAttached({ timeout: 15000 });
    const b = page.locator('#v2mStepBar [data-arg="3"]').first(); if (await b.isVisible().catch(() => false)) await b.click();
    K.note(size, 'total', await page.locator('#v2total').innerText());
  });
  const line = async () => (await page.locator('#v2crewLine').innerText()).trim();
  const see = async (n) => { await page.locator('#v2crew').scrollIntoViewIfNeeded(); await K.shot(page, size, n, '#v2crew'); await page.locator('#v2crewLine').scrollIntoViewIfNeeded(); await K.shot(page, size, n + '-line'); K.note(size, n, { line: await line(), total: await page.locator('#v2total').innerText() }); };
  await K.step(page, size, 'nothing picked yet', async () => { await expect(page.locator('#v2crewKind')).toBeAttached({ timeout: 15000 }); await see('cw-pick'); });
  await K.step(page, size, 'my own crew by the day', async () => { await page.locator('#v2crewKind').selectOption('own'); await page.locator('#v2crewPeople').fill('3'); await page.locator('#v2crewDays').fill('1.5'); await expect(page.locator('#v2crewLine')).toContainText('Profit per crew day', { timeout: 5000 }); await see('cw-own'); });
  await K.step(page, size, 'a hired crew at flat rates', async () => { await page.locator('#v2crewKind').selectOption('sub'); await expect(page.locator('#v2crewQ_base')).toBeVisible(); await see('cw-sub'); const base = page.locator('#v2crewQ_base'); await base.click(); await page.keyboard.type('31'); expect(await base.inputValue()).toBe('31'); expect(await base.evaluate((e) => document.activeElement === e)).toBe(true); await see('cw-sub-typed'); await page.locator('#v2crew summary').click(); await see('cw-sub-more'); });
  await K.step(page, size, 'one flat price', async () => { await page.locator('#v2crewFlat').fill('900'); await page.locator('#v2crewDays').fill('2'); await see('cw-flat'); });
  await K.step(page, size, 'saved, and it is there on reopening', async () => {
    await page.locator('#v2saveBtn').scrollIntoViewIfNeeded(); await page.locator('#v2saveBtn').click(); const ok = page.locator('#nbd-dialog-confirm'); await ok.waitFor({ state: 'visible', timeout: 8000 }).then(() => ok.click()).catch(() => {}); await expect(page.locator('#v2saveStatus')).toHaveText(/Saved/i, { timeout: 25000 }); await page.waitForTimeout(800);
    const q = await K.db.collection('estimates').where('leadId', '==', s.leadId).get(); const d = q.docs.map((x) => x.data()).find((x) => !x.deleted); K.note(size, 'saved crewPlan', d && d.crewPlan); expect(d.crewPlan.kind).toBe('sub'); await K.shot(page, size, 'cw-saved');
  });
  await ctx.close();
});

const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
for (const [size, opts] of K.SIZES) test('choices ' + size, async ({ browser }) => {
  test.setTimeout(300000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(ctx); const page = await ctx.newPage();
  const uid = await K.ownerUid();
  const s = await K.seed(uid, { lead: { jobType: 'cash', jobValue: 12000 }, est: { mode: 'cash', subtotal: 11215, tax: 785.05, taxRate: 0.07, grandTotal: 12000, deposit: 6000, rows: [K.row('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', 30, 'SQ', 7215), K.row('LAB INST-SH', 'Install Shingles (Labor Only)', 30, 'SQ', 4000)] } });
  await loginAs(page, K.creds); K.watch(page, size); await K.started(page);
  let deal = null, url = null;
  await K.step(page, size, 'a deal on the Close Board', async () => {
    await page.waitForFunction(() => window.ScriptLoader && window._user && window.goTo, null, { timeout: 40000 });
    deal = await page.evaluate(async ({ leadId, estId }) => {
      await window.ScriptLoader.loadBundle('closeboard'); if (window.loadLeads) await window.loadLeads(); if (window.loadEstimates) await window.loadEstimates().catch(() => {});
      const g = async (c, id) => { const x = await window.getDoc(window.doc(window.db, c, id)); return Object.assign({ id }, x.data()); };
      const est = await g('estimates', estId), lead = await g('leads', leadId); window._estimates = (window._estimates || []).filter((e) => e.id !== estId).concat([est]);
      window.goTo('closeboard'); await new Promise((r) => setTimeout(r, 1500)); if (window.CloseBoard.init) window.CloseBoard.init();
      const d = window.CloseBoard.createFromEstimate(Object.assign({}, est, { prices: { better: est.grandTotal } }), Object.assign({}, lead, { leadId })); window.CloseBoard.render && window.CloseBoard.render(); return { id: d.id, leadId: d.leadId, estimateId: d.estimateId };
    }, s); K.note(size, 'deal', deal);
    const b = page.locator('[data-cb-action="choices"][data-cb-id="' + deal.id + '"]'); await b.waitFor({ state: 'attached', timeout: 15000 }); await page.waitForTimeout(4000); await b.scrollIntoViewIfNeeded().catch(() => {}); await K.shot(page, size, 'ch-board', '#view-closeboard'); await b.click(); await expect(page.locator('#dealChoicesDialog')).toBeVisible(); await K.shot(page, size, 'ch-sheet', '#dealChoicesDialog');
  });
  const dlg = page.locator('#dealChoicesDialog');
  await K.step(page, size, 'offer add-ons and colors', async () => {
    const own = dlg.locator('[data-dc-own]').first(); await own.locator('[data-f=name]').fill('New skylight'); await own.locator('[data-f=detail]').fill('Replaces the one over the stairs.'); await own.locator('[data-f=price]').fill('900'); await dlg.locator('[data-dc=more]').click();
    const two = dlg.locator('[data-dc-own]').nth(1); await two.locator('[data-f=name]').fill('Bath fan vent through the roof'); await two.locator('[data-f=price]').fill('250.50'); await two.scrollIntoViewIfNeeded(); await K.shot(page, size, 'ch-addons', '#dealChoicesDialog');
    const c = dlg.locator('[data-dc-color]'); K.note(size, 'colors offered', await c.count()); for (let i = 0; i < 3; i++) await c.nth(i).check(); await c.first().scrollIntoViewIfNeeded(); await K.shot(page, size, 'ch-colors', '#dealChoicesDialog'); await dlg.locator('[data-dc=save]').scrollIntoViewIfNeeded(); await K.shot(page, size, 'ch-foot'); await dlg.locator('[data-dc=save]').click(); await expect(dlg).toBeHidden();
  });
  await K.step(page, size, 'make the link', async () => { await page.locator('[data-cb-action="copyLink"][data-cb-id="' + deal.id + '"]').click(); await page.waitForFunction((id) => (window.CloseBoard.getDeals().find((d) => d.id === id) || {}).acceptUrl, deal.id, { timeout: 30000 }); url = await page.evaluate((id) => window.CloseBoard.getDeals().find((d) => d.id === id).acceptUrl, deal.id); await K.shot(page, size, 'ch-copied');
    const { getStorage } = require('firebase-admin/storage'), at = 'deal_rooms/' + uid + '/' + deal.id + '.html'; const [buf] = await getStorage().bucket('nobigdeal-pro.firebasestorage.app').file(at).download(); await getStorage().bucket('nobigdeal-pro.appspot.com').file(at).save(buf, { contentType: 'text/html', resumable: false }); K.note(size, 'link made', !!url); expect(url).toBeTruthy(); });
  if (url) {
    const c2 = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL, bypassCSP: true }, opts)); await K.calm(c2); const cp = await c2.newPage(); K.watch(cp, size + ' customer');
    await c2.route('https://nobigdealwithjoedeal.com/**', async (r) => { const u = new URL(r.request().url()); r.fulfill({ response: await c2.request.get(process.env.PLAYWRIGHT_BASE_URL + u.pathname + u.search) }); });
    await K.step(cp, size, 'the customer page', async () => { const u = new URL(url); await cp.goto(u.pathname + u.search); await K.shot(cp, size, 'cu-top', 'body'); await cp.locator('.tier-card').first().click().catch(() => {}); const box = cp.locator('#dealChoices'); await box.waitFor({ timeout: 15000 }); await box.scrollIntoViewIfNeeded(); await K.shot(cp, size, 'cu-choices', '#dealChoices'); K.note(size, 'choices words', await box.innerText()); await expect(box.locator('input[type=checkbox]:checked')).toHaveCount(0); });
    await K.step(cp, size, 'tick and pick', async () => { const b = cp.locator('#dealChoices input[type=checkbox]'); await b.nth(0).check(); await b.nth(1).check(); const sel = cp.locator('#dealColor'); await sel.selectOption({ index: 2 }); await cp.locator('#dealAddOnTotal').scrollIntoViewIfNeeded(); await K.shot(cp, size, 'cu-ticked', '#dealChoices'); K.note(size, 'total line', await cp.locator('#dealAddOnTotal').innerText()); });
    await K.step(cp, size, 'sign and accept', async () => {
      const pad = cp.locator('#sigCanvas'); await pad.scrollIntoViewIfNeeded(); const b = await pad.boundingBox(); 
      if (opts.hasTouch) await pad.evaluate((c) => { const r = c.getBoundingClientRect(), t = (type, x, y) => { const p = new Touch({ identifier: 1, target: c, clientX: r.left + x, clientY: r.top + y }); c.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [p], changedTouches: [p], bubbles: true, cancelable: true })); }; t('touchstart', 20, 40); for (let i = 0; i < 12; i++) t('touchmove', 20 + i * 14, 40 + (i % 2) * 18); t('touchend', 190, 40); });
      else { await cp.mouse.move(b.x + 20, b.y + 40); await cp.mouse.down(); for (let i = 0; i < 12; i++) await cp.mouse.move(b.x + 20 + i * 14, b.y + 40 + (i % 2) * 18); await cp.mouse.up(); }
      for (const i of await cp.locator('input[type=text]:visible').all()) if (!(await i.inputValue())) await i.fill('Pat Sample'); const consent = cp.locator('input[type=checkbox]:visible').last(); if (!(await consent.isChecked())) await consent.check();
      await cp.locator('#submitBtn').scrollIntoViewIfNeeded(); await K.shot(cp, size, 'cu-ready', 'body'); await expect(cp.locator('#submitBtn')).toBeEnabled({ timeout: 5000 }); cp.on('dialog', (d) => d.accept()); await cp.locator('#submitBtn').click(); await cp.waitForTimeout(6000); await K.shot(cp, size, 'cu-done', 'body'); K.note(size, 'after accept', (await cp.locator('body').innerText()).slice(-1500));
      const e = (await K.db.doc('estimates/' + s.estId).get()).data(), l = (await K.db.doc('leads/' + s.leadId).get()).data(); K.note(size, 'estimate now', { total: e.grandTotal, rows: e.rows.length, jobValue: l.jobValue, color: l.shingleColor || l.color || Object.keys(l).filter((k) => /color/i.test(k)).map((k) => [k, l[k]]) });
    });
    await K.step(page, size, 'the board says what they picked', async () => { await page.reload(); await page.waitForFunction(() => window.ScriptLoader && window._user && window.goTo, null, { timeout: 40000 }); await page.evaluate(() => window.goTo('closeboard')); await page.waitForTimeout(5000); await K.shot(page, size, 'ch-after', '#view-closeboard'); K.note(size, 'board words', (await page.locator('#view-closeboard').innerText()).slice(0, 900)); });
    await c2.close();
  }
  await ctx.close();
});

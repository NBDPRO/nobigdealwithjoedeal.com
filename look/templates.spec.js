const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
async function openLib(page, find) {
  await page.waitForFunction(() => window.ScriptLoader && window.ScriptLoader.loadBundle && window._user, null, { timeout: 30000 });
  await page.evaluate(async () => { await window.ScriptLoader.loadBundle('estimates'); await window.JobTemplates.hydrateFromCloud(); window.JobTemplatesUI.openPicker({}); });
  await expect(page.locator('#jtModal.open')).toBeVisible({ timeout: 20000 });
  await page.locator('#jtSearch').fill(find); await page.waitForTimeout(700);
}
for (const [size, opts] of K.SIZES) test('templates ' + size, async ({ browser }) => {
  test.setTimeout(300000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(ctx); const page = await ctx.newPage();
  const uid = await K.ownerUid(), name = 'Made up gutter job ' + size;
  await loginAs(page, K.creds); K.watch(page, size); await K.started(page);
  let id = null;
  const card = page.locator('.jt-card', { hasText: name });
  await K.step(page, size, 'the owner has a template of their own', async () => {
    await openLib(page, '');
    id = await page.evaluate((nm) => { const t = JSON.parse(JSON.stringify(window.JobTemplates.list().find((x) => /gutter/i.test(x.name)))); t.id = 'jt_custom_look_' + Date.now(); t.name = nm; t.custom = true; window.JobTemplates.saveCustom(t); window.JobTemplatesUI.reRender({}); return t.id; }, name);
    await page.locator('#jtSearch').fill(name); await expect(card).toBeVisible({ timeout: 10000 }); await card.scrollIntoViewIfNeeded(); await K.shot(page, size, 'jt-mine', '#jtModal .jt-card'); K.note(size, 'card', await card.innerText());
  });
  const act = (a) => card.locator('[data-jt-action="' + a + '"]');
  const yes = async () => { const b = page.locator('#nbd-dialog-confirm'); if (await b.isVisible().catch(() => false)) { await K.shot(page, size, 'jt-ask'); await b.click(); } };
  await K.step(page, size, 'what sharing needs', async () => K.note(size, 'share parts', await page.evaluate(async (i) => {
    const W = window, SH = W.NBDSharedTemplates, race = (p) => Promise.race([Promise.resolve(p).then((v) => ({ ok: v === undefined ? true : (v && v.exists ? v.exists() : String(v).slice(0, 60)) }), (e) => ({ error: String((e && e.message) || e).slice(0, 200) })), new Promise((r) => setTimeout(() => r('hangs'), 6000))]);
    const cid = await W._resolveCompanyKey(), at = W.doc(W._db || W.db, 'companies', cid, 'jobTemplates', 'look_probe');
    const out = { cid: cid === W._user.uid, owner: SH.isOwner(), mine: !!W.JobTemplates.mine(i), types: ['getDoc', 'setDoc', 'getDocs', 'serverTimestamp'].map((k) => typeof W[k]) };
    out.read = await race(W.getDoc(at)); out.write = await race(W.setDoc(at, { id: 'look_probe', tpl: { id: 'look_probe', name: 'x' }, prev: null, version: 1, updatedAt: W.serverTimestamp(), updatedBy: W._user.uid }));
    return out;
  }, id)));
  await K.step(page, size, 'share with team', async () => { await act('share-template').click(); await page.waitForTimeout(600); await yes(); await expect(card).toContainText('Shared with your team', { timeout: 15000 }); await card.scrollIntoViewIfNeeded(); await K.shot(page, size, 'jt-shared', '#jtModal'); });
  const rep = await K.auth.createUser({ email: 'rep-' + size + Date.now() + '@nbd.test', password: 'look-password-1', emailVerified: true, displayName: 'Rep Sample' });
  await K.auth.setCustomUserClaims(rep.uid, { companyId: uid, role: 'sales_rep' });
  await K.db.doc('users/' + rep.uid).set({ firstName: 'Rep', lastName: 'Sample', email: rep.email, company: 'E2E Test Roofing', companyId: uid, onboarded: true, createdAt: K.now() });
  const c2 = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(c2); const p2 = await c2.newPage();
  await K.step(p2, size, 'a rep sees it and cannot edit it', async () => {
    await loginAs(p2, { email: rep.email, password: 'look-password-1' }); await openLib(p2, name);
    const c = p2.locator('.jt-card', { hasText: name }); await expect(c).toBeVisible({ timeout: 15000 }); await c.scrollIntoViewIfNeeded(); await K.shot(p2, size, 'jt-rep', '#jtModal'); K.note(size, 'rep card', await c.innerText());
    await expect(c.locator('[data-jt-action="edit-template"]')).toHaveCount(0); await expect(c.locator('[data-jt-action="share-template"]')).toHaveCount(0);
  });
  await K.step(page, size, 'the owner edits it: a private draft', async () => {
    await act('edit-template').click(); await page.waitForTimeout(1200); await K.shot(page, size, 'jt-edit', '#jtModal'); K.note(size, 'editor words', (await page.locator('#jtModal').innerText()).slice(0, 1500));
    const back = page.locator('[data-jt-action="cancel-edit"], [data-jt-action="back-to-list"], [data-jt-action="close-editor"], button:has-text("Cancel")').first(); if (await back.isVisible().catch(() => false)) await back.click(); await page.waitForTimeout(400);
    await page.evaluate((i) => { const t = JSON.parse(JSON.stringify(window.JobTemplates.get(i))); t.description = 'Changed by the owner'; window.JobTemplates.saveCustom(t); window.JobTemplatesUI.reRender({}); }, id);
    await page.locator('#jtSearch').fill(name); await expect(card).toContainText('with changes only you see', { timeout: 10000 }); await card.scrollIntoViewIfNeeded(); await K.shot(page, size, 'jt-draft', '#jtModal');
  });
  await K.step(page, size, 'share changes, then undo', async () => {
    await act('share-template').click(); await page.waitForTimeout(600); await yes(); await expect(card).toContainText('Shared with your team', { timeout: 15000 }); await expect(card).toContainText('Changed by the owner');
    await act('undo-template').click(); await page.waitForTimeout(600); await yes(); await expect(card).not.toContainText('Changed by the owner', { timeout: 15000 }); await card.scrollIntoViewIfNeeded(); await K.shot(page, size, 'jt-undone', '#jtModal');
  });
  await K.step(page, size, 'stop sharing', async () => { await act('stop-template').click(); await page.waitForTimeout(600); await yes(); await expect(card).toContainText('Only you see this', { timeout: 15000 }); await card.scrollIntoViewIfNeeded(); await K.shot(page, size, 'jt-stopped', '#jtModal'); });
  await K.step(p2, size, 'the rep no longer has it', async () => { await p2.evaluate(() => window.NBDSharedTemplates.refresh(true)); await expect(p2.locator('.jt-card', { hasText: name })).toHaveCount(0, { timeout: 10000 }); });
  await c2.close(); await ctx.close();
});

const { test, expect } = require('@playwright/test');
const { loginAs } = require('./fixtures/auth');
const K = require('./look-lib');
/** A small PDF with made-up lines, each figure placed in its own column as a carrier's paper has it. */
function pdf(rows) {
  const t = rows.map((r, i) => r.map(([x, s]) => 'BT /F1 9 Tf 1 0 0 1 ' + x + ' ' + (760 - i * 16) + ' Tm (' + s.replace(/[\\()]/g, '\\$&') + ') Tj ET').join('\n')).join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', '<< /Length ' + t.length + ' >>\nstream\n' + t + '\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = out.length;
  return Buffer.from(out + 'xref\n0 6\n0000000000 65535 f \n' + at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer << /Size 6 /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF', 'latin1');
}
const L = (d, q, u, p, tax, rcv, dep, acv) => [[30, d], [290, q + ' ' + u], [350, p], [400, tax], [450, rcv], [510, dep], [560, acv]];
const PAPER = [[[30, 'MADE UP INSURANCE']], [[30, 'Main Roof']], [[30, 'DESCRIPTION'], [290, 'QUANTITY'], [350, 'UNIT PRICE'], [400, 'TAX'], [450, 'RCV'], [510, 'DEPREC.'], [560, 'ACV']],
  L('1. Tear off, haul and dispose of comp. shingles - Laminated', '25.00', 'SQ', '50.00', '0.00', '1,250.00', '(0.00)', '1,250.00'), L('2. Laminated - comp. shingle rfg. - w/out felt', '28.00', 'SQ', '200.00', '210.00', '5,810.00', '(1,936.67)', '3,873.33'),
  L('3. Roofing felt - 15 lb.', '25.00', 'SQ', '30.00', '10.50', '760.50', '(0.00)', '760.50'), L('4. R&R Drip edge', '150.00', 'LF', '2.00', '9.00', '309.00', '(0.00)', '309.00'), [[30, '5. Asphalt starter - universal starter']],
  L('course', '150.00', 'LF', '2.00', '6.00', '306.00', '(0.00)', '306.00'), L('6. R&R Flashing - pipe jack', '3.00', 'EA', '40.00', '2.00', '122.00', '(0.00)', '122.00'), L('7. Digital satellite system - Detach & reset', '1.00', 'EA', '60.00', '0.00', '60.00', '(0.00)', '60.00'),
  [[30, 'Line Item Totals: MADE_UP'], [400, '237.50'], [450, '8,617.50'], [510, '1,936.67'], [560, '6,680.83']], [[30, 'Overhead'], [450, '861.75']], [[30, 'Profit'], [450, '861.75']], [[30, 'Replacement Cost Value'], [450, '$10,341.00']], [[30, 'Less Depreciation'], [450, '(1,936.67)']], [[30, 'Actual Cash Value'], [450, '$8,404.33']]];
for (const [size, opts] of K.SIZES) test('carrier ' + size, async ({ browser }) => {
  test.setTimeout(240000);
  const ctx = await browser.newContext(Object.assign({ baseURL: process.env.PLAYWRIGHT_BASE_URL }, opts)); await K.calm(ctx); const page = await ctx.newPage();
  const uid = await K.ownerUid();
  const s = await K.seed(uid, { lead: { jobType: 'insurance', insCarrier: 'Made Up Mutual', claimNumber: 'TEST-1' }, est: { mode: 'insurance', overhead: 760, profit: 760, tax: 0, taxRate: 0, subtotal: 9120, grandTotal: 9125,
    rows: [K.row('LAB TO1', 'Tear Off 1 Layer Comp Shingles', 25, 'SQ', 1250), K.row('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', 30, 'SQ', 4000), K.row('LAB INST-SH', 'Install Shingles (Labor Only)', 25, 'SQ', 1000), K.row('RFG IWS', 'Ice & Water Shield (Eave Protection)', 6, 'SQ', 400), K.row('RFG SYN', 'Synthetic Underlayment Standard', 28, 'SQ', 650), K.row('RFG DRPE-AL', 'Drip Edge Aluminum (F-Style)', 150, 'LF', 300)] } });
  await loginAs(page, K.creds); K.watch(page, size); await K.started(page);
  await page.goto('/pro/customer.html?id=' + s.leadId);
  const btn = page.locator('.nbd-cc-trigger').first();
  await K.step(page, size, 'button on the estimate row', async () => {
    await btn.waitFor({ state: 'attached', timeout: 40000 });
    if (!(await btn.isVisible())) { const tab = page.locator('[data-tab="estimates"], button:has-text("Estimates")').first(); await tab.click(); }
    await btn.scrollIntoViewIfNeeded(); await K.shot(page, size, 'cc-row', '.nbd-est-row');
  });
  await K.step(page, size, 'opens', async () => { await btn.click(); await expect(page.locator('.cc-dialog')).toContainText('Choose the carrier', { timeout: 20000 }); await K.shot(page, size, 'cc-empty', '.cc-dialog'); });
  await K.step(page, size, 'reads the PDF', async () => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-cc="pick"]').click()]);
    await fc.setFiles({ name: 'carrier.pdf', mimeType: 'application/pdf', buffer: pdf(PAPER) });
    await expect(page.locator('.cc-dialog')).toContainText('7 lines read. They add up', { timeout: 30000 }); await K.shot(page, size, 'cc-result', '.cc-dialog');
  });
  await K.step(page, size, 'lines and totals', async () => {
    await page.locator('.cc-row summary').first().click(); await K.shot(page, size, 'cc-lines', '.cc-dialog');
    for (let i = 1; i <= 4; i++) { await page.locator('.cc-dialog').evaluate((d, k) => { d.scrollTop = k * d.clientHeight * 0.9; }, i); await K.shot(page, size, 'cc-down' + i); }
    K.note(size, 'words', (await page.locator('.cc-dialog').innerText()).slice(0, 3000));
  });
  await K.step(page, size, 'moving a line keeps the place on screen', async () => {
    const sel = page.locator('[data-cc-kind="theirs"]').last(); await sel.scrollIntoViewIfNeeded().catch(() => {});
    const d = page.locator('.cc-row').filter({ has: page.locator('.cc-name', { hasText: /^Detach and reset$/ }) }); await d.locator('summary').click(); await d.locator('select').selectOption('labor');
    await expect(page.locator('.cc-dialog')).toContainText('Labor and set up', { timeout: 10000 }); await K.shot(page, size, 'cc-moved', '.cc-dialog');
    const saved = (await K.db.doc('companies/' + uid + '/carrierScopes/' + s.leadId).get()).data(); K.note(size, 'saved', { lines: saved.lines.length, last: saved.lines[6].kind, keys: Object.keys(saved) });
  });
  await K.step(page, size, 'by hand, and a wrong price', async () => {
    const add = page.locator('summary', { hasText: 'Add a line by hand' }); await add.scrollIntoViewIfNeeded(); await add.click(); await page.locator('#ccDesc').fill('Permit'); await page.locator('#ccQty').fill('1'); await page.locator('#ccUnit').selectOption('EA'); await page.locator('#ccEach').fill('75'); await K.shot(page, size, 'cc-add', '.cc-dialog');
    await page.locator('[data-cc="add"]').click(); await expect(page.locator('.cc-dialog')).toContainText('Permits and inspections', { timeout: 10000 });
  });
  await K.step(page, size, 'closes and opens again with it saved', async () => {
    await page.locator('.cc-x').click(); await expect(page.locator('.cc-dialog')).toHaveCount(0); await btn.click(); await expect(page.locator('.cc-dialog')).toContainText('8 lines read', { timeout: 20000 });
    await page.emulateMedia({ media: 'print' }); K.note(size, 'print hides it', await page.locator('.cc-dialog').evaluate((d) => getComputedStyle(d).display)); await page.emulateMedia({ media: 'screen' });
    await page.keyboard.press('Escape'); await expect(page.locator('.cc-dialog')).toHaveCount(0);
  });
  await ctx.close();
});

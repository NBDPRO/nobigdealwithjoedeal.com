/* Job Profit (2026-12-27, J-078) as painted on the sample account with made-up costs: phone, tablet
 * and computer, dark and light, nothing sideways, tall buttons, readable words, a job opened to its
 * planned and spent bars. And a login that stops being the owner's loses the screen at once. */
'use strict';
module.exports = {
  name: 'Job Profit: phone, computer, dark, light, and the owner only',
  async run({ open, useLayout, ok, sideScroll }) {
    const init = () => {
      const est = (id, leadId, total, mat, lab, haul) => ({ id, leadId, userId: 'demo-owner', total, tax: 0, hardCost: mat + lab + haul, status: 'signed', signatureStatus: 'signed',
        lines: [{ code: 'MAT', name: 'Shingles', materialTotal: mat, laborTotal: 0 }, { code: 'LAB', name: 'Install labor', materialTotal: 0, laborTotal: lab }, { code: 'DUMPSTER', name: 'Dumpster', materialTotal: haul, laborTotal: 0 }] });
      const more = [est('jp-1', 'sample-lead-17', 17600, 6000, 3000, 500), est('jp-2', 'sample-lead-18', 14000, 5200, 2600, 450), est('jp-3', 'sample-lead-19', 15400, 5500, 2800, 500)];
      setInterval(() => { if (Array.isArray(window._estimates) && !window._estimates.some((e) => e.id === 'jp-1')) window._estimates.push(...more); }, 50);
    };
    const start = async (o) => {
      const P = await open(Object.assign({ init }, o));
      await P.page.evaluate(async () => {
        const add = (leadId, category, dollars, supplier) => window.addDoc(window.collection(window.db, 'expenses'), { userId: 'demo-owner', companyId: 'demo-owner', leadId, category, costType: 'direct', amount: dollars, amountCents: dollars * 100, date: new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10), supplier });
        for (const x of [['sample-lead-22', 'materials', 6100], ['sample-lead-22', 'subcontractor', 3300], ['sample-lead-22', 'dumpster', 475], ['sample-lead-23', 'materials', 640], ['sample-lead-17', 'materials', 6900], ['sample-lead-19', 'materials', 5350], ['sample-lead-19', 'subcontractor', 1400], ['sample-lead-20', 'materials', 5200], ['sample-lead-21', 'materials', 4900], ['sample-lead-21', 'subcontractor', 3100]]) await add(x[0], x[1], x[2], 'Sample Supply');
      });
      await useLayout(P.page, 'profit');
      await P.page.waitForSelector('#nbdProfitRoot .jp-tile', { timeout: 20000 }).catch(() => {});
      return P;
    };
    const look = (page) => page.evaluate(() => {
      const root = document.getElementById('nbdProfitRoot'), seen = (e) => e.getClientRects().length > 0;
      const words = [...root.querySelectorAll('.jp-title,.jp-line,.jp-num,.jp-lbl,.jp-sub,.jp-h,.jp-aside,.jp-name,.jp-why,.jp-chip,.jp-note,.jp-foot,.jp-btn,.jp-bars th,.jp-bars td,.jp-over')].filter((e) => seen(e) && e.textContent.trim());
      return { shown: !root.hidden, text: root.innerText, tiles: [...root.querySelectorAll('.jp-tile')].map((e) => e.innerText.replace(/\s+/g, ' ')), rows: root.querySelectorAll('.jp-row').length,
        low: [...root.querySelectorAll('button,a')].filter((e) => seen(e) && e.getBoundingClientRect().height < 44).map((e) => e.className), small: words.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className),
        bad: words.map((e) => ({ c: e.className, r: Math.round(window.__lx.contrast(e) * 10) / 10 })).filter((x) => x.r < 4.5).slice(0, 5),
        over: [...root.querySelectorAll('.jp-wrap *')].filter((e) => seen(e) && e.getBoundingClientRect().right > innerWidth + 1).map((e) => String(e.className)).slice(0, 5) };
    });
    const check = async (page, at) => {
      const r = await look(page), j = JSON.stringify(r);
      ok(at + ': four numbers and the job lists are up', r.shown && r.tiles.length === 4 && r.rows >= 4 && /\d%/.test(r.tiles[0]) && /\d%/.test(r.tiles[2]), j);
      ok(at + ': nothing runs past the edge or scrolls sideways', r.over.length === 0 && (await sideScroll(page)) === 0, j);
      ok(at + ': every button is at least 44 px tall, no text under 12 px, every word reads at 4.5:1', r.low.length === 0 && r.small.length === 0 && r.bad.length === 0, j);
      return r;
    };
    const SHOT = async (page, at, top) => { await page.evaluate((t) => { document.getElementById('nbdProfitRoot').scrollTop = t; }, top || 0); await page.waitForTimeout(500); const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css' })).toString('base64'); for (let i = 0; i < b.length; i += 8000) console.log('SHOT|' + at + '|' + i + '|' + b.slice(i, i + 8000)); await page.evaluate(() => { document.getElementById('nbdProfitRoot').scrollTop = 0; }); };

    const F = await start({ w: 390, h: 844, touch: true, scheme: 'light' });
    await check(F.page, 'phone');
    await SHOT(F.page, 'phone-top');
    ok('phone: a finished job with money still owed is not shown as a loss', /still owed/.test((await look(F.page)).text) && /once paid/.test((await look(F.page)).text));
    await F.page.click('#nbdProfitRoot .jp-head[data-id="sample-lead-17"]');
    const r = await check(F.page, 'phone, a job opened');
    ok('phone: planned beside spent, and the one that ran over says so', /Materials/.test(r.text) && /over/.test(r.text) && /Crew and subs/.test(r.text), r.text);
    await SHOT(F.page, 'phone-job', await F.page.evaluate(() => { const e = document.querySelector('#nbdProfitRoot .jp-open'), s = document.getElementById('nbdProfitRoot'); return e.getBoundingClientRect().top + s.scrollTop - 12; }));
    await F.page.click('#nbdProfitRoot [data-jp="cost"]');
    await F.page.waitForSelector('#expFormOverlay.open', { timeout: 20000 }).catch(() => {});
    ok('phone: Add a cost opens the expense form on top, on that customer', await F.page.evaluate(() => { const o = document.getElementById('expFormOverlay'); if (!o) return false; const b = o.querySelector('.modal').getBoundingClientRect(), e = document.elementFromPoint(b.left + b.width / 2, b.top + 30); return !!e && o.contains(e) && [...o.querySelectorAll('select')].some((s) => s.value === 'sample-lead-17'); }));
    ok('phone: no script errors', F.errors.length === 0, F.errors.join(' | '));
    await F.ctx.close();

    const T = await start({ w: 820, h: 1180, touch: true, scheme: 'dark' });
    await check(T.page, 'tablet, dark');
    await T.ctx.close();

    const C = await start({ w: 1440, h: 900, scheme: 'dark' });
    await C.page.click('#nbdProfitRoot .jp-head[data-id="sample-lead-17"]');
    await check(C.page, 'computer, dark');
    await SHOT(C.page, 'computer');
    ok('computer: offered to the owner in the quick switch', await C.page.evaluate(() => window.LayoutEngine.choices().some((c) => c.id === 'profit')));
    await C.page.evaluate(() => { window._userClaims = Object.assign({}, window._userClaims, { role: 'sales_rep', companyId: 'someone-else' }); });
    await C.page.waitForFunction(() => document.documentElement.getAttribute('data-layout') === 'classic', null, { timeout: 8000 }).catch(() => {});
    const gone = await C.page.evaluate(() => ({ id: document.documentElement.getAttribute('data-layout'), root: !!document.getElementById('nbdProfitRoot'), offered: window.LayoutEngine.choices().some((c) => c.id === 'profit') }));
    ok('a login that is no longer the owner\'s: the screen is gone, Classic is up, and it is not offered', gone.id === 'classic' && !gone.root && !gone.offered, JSON.stringify(gone));
    await C.page.evaluate(() => window.LayoutEngine.apply('profit')).catch(() => {});
    await C.page.waitForTimeout(1500);
    ok('and asking for it by name shows no figure', await C.page.evaluate(() => { const e = document.getElementById('nbdProfitRoot'); return !e || !/\$\d|\d%/.test(e.textContent); }));
    ok('computer: no script errors', C.errors.length === 0, C.errors.join(' | '));
    await C.ctx.close();
  },
};

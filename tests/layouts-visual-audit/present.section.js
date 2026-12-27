/* Kitchen-Table Presentation (2026-12-27, J-078) as painted on the sample account. A homeowner looks
 * at this screen, so first what must never be on it: while presenting, while a pop-up message
 * names somebody else, all through a reload, and when its script will not load. Then the look:
 * phone, tablet and computer, nothing sideways, tall buttons, readable words, the total in reach. */
'use strict';
module.exports = {
  name: 'Kitchen-Table Presentation: what a homeowner can see',
  async run({ open, useLayout, ok, sideScroll }) {
    // One made-up priced estimate on a sample customer, kept in the list across a reload; and, from the
    // first frame of every page load, a record of anything drawn that is not the homeowner's own page.
    const init = () => {
      const row = (code, desc, retail) => ({ code, desc, qty: '21 SQ', unit: 'SQ', retailTotal: retail, materialTotal: 4321.11, laborTotal: 4321.11, rate: '$4321.11', total: 4321.11 });
      const est = { id: 'pz-est-1', leadId: 'sample-lead-07', userId: 'demo-owner', selectedTier: 'better', tier: 'better', priceMode: 'per-sq', mode: 'cash', prices: { good: 14150, better: 15950, best: 19700 }, grandTotal: 15950,
        notes: 'PRIVATE rep note', internalCost: 4321.11, marginPct: 43.21, status: 'draft',
        rows: [row('RFG RMV', 'Remove old shingles to the deck and haul them away', 2100), row('RFG 240-GAF-HDZ', 'GAF Timberline HDZ shingles', 7000), row('RFG SYN-GAF-TP', 'Synthetic underlayment', 1100), row('RFG IWS-GAF-WW', 'Ice and water shield at the eaves and valleys', 900), row('RFG DRIP', 'New drip edge', 600), row('RFG BOOT', 'New pipe boots', 300), row('X', 'Margin PRIVATE', 1)] };
      const deal = { id: 'pz-deal-1', estimateId: est.id, status: 'sent', acceptUrl: 'https://nobigdealwithjoedeal.com/deal/sample_ABCDEFGH123456', tiers: { good: { price: 14150 }, better: { price: 15950 }, best: { price: 19700 } }, choices: { addOns: [{ id: 'a1', name: 'Gutter guards', cents: 125000 }] } };
      setInterval(() => {
        if (Array.isArray(window._estimates) && !window._estimates.some((e) => e.id === est.id)) window._estimates.push(est);
        const C = window.CloseBoard; if (C && !C.__pz) { const was = C.findOpenDealForEstimate; C.__pz = 1; C.findOpenDealForEstimate = (id) => (id === est.id ? deal : was(id)); }
      }, 50);
      window.__drawn = [];
      const started = (() => { try { return !!sessionStorage.getItem('nbd_presenting'); } catch (e) { return false; } })();
      if (started) (function look() {
        const b = document.body;
        if (b) for (const e of b.children) if (e.id !== 'nbdPresentRoot' && e.getClientRects().length && window.__drawn.length < 5) window.__drawn.push((e.id || e.className || e.tagName) + ': ' + e.textContent.trim().slice(0, 60));
        requestAnimationFrame(look);
      })();
    };
    const INSIDE = /PRIVATE|4,?321|43\.21/;
    const shown = (page) => page.evaluate(() => ({ text: document.body.innerText, page: (document.getElementById('nbdPresentRoot') || document.body).innerText, others: [...document.body.children].filter((e) => e.id !== 'nbdPresentRoot' && e.getClientRects().length).map((e) => e.id || e.className || e.tagName), locked: document.documentElement.classList.contains('pz-lock'), title: document.title, step: (document.getElementById('nbdPresentRoot') || { getAttribute: () => '' }).getAttribute('data-step') }));
    const others = (page) => page.evaluate(() => window._leads.filter((l) => l.id !== 'sample-lead-07').map((l) => (l.firstName + ' ' + l.lastName).trim()).filter((n) => / /.test(n)));
    const begin = async (page) => {
      await useLayout(page, 'present');
      await page.click('#nbdPresentRoot [data-pz="find"]');
      await page.fill('#pzFind', await page.evaluate(() => window._leads.find((l) => l.id === 'sample-lead-07').lastName));
      await page.click('#pzHits [data-id="pz-est-1"]');
      await page.waitForSelector('#nbdPresentRoot [data-pz="start"]:not([disabled])', { timeout: 20000 });
      await page.waitForFunction(() => /signing page is ready/.test(document.getElementById('nbdPresentRoot').innerText), null, { timeout: 8000 }).catch(() => {});
    };
    const look = (page) => page.evaluate(() => {
      const root = document.getElementById('nbdPresentRoot'), seen = (e) => e.getClientRects().length > 0, bar = root.querySelector('.pz-bar').getBoundingClientRect();
      const words = [...root.querySelectorAll('.pz-who,.pz-place,.pz-h,.pz-fine,.pz-tier,.pz-price,.pz-text,.pz-war,.pz-pick,.pz-list li,.pz-adds li,.pz-due,.pz-btn,.pz-exit,.pz-sum,.pz-lead,.pz-brand')].filter((e) => seen(e) && e.textContent.trim() && !e.disabled);
      return { head: (() => { const h = root.querySelector('.pz-cards .pz-h'), d = root.querySelector('.pz-deck'); return !h || !d || h.getBoundingClientRect().bottom <= d.getBoundingClientRect().top + 5; })(), onIn: (() => { const e = root.querySelector('.pz-card.is-on'); if (!e) return true; const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; })(),
        tier: [...root.querySelectorAll('.pz-card')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; }),
        low: [...root.querySelectorAll('button,a')].filter((e) => seen(e) && e.getBoundingClientRect().height < 44).map((e) => e.className), small: words.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 13).map((e) => e.className),
        bad: words.map((e) => ({ c: e.className, r: Math.round(window.__lx.contrast(e) * 10) / 10 })).filter((x) => x.r < 4.5).slice(0, 5), bar: Math.round(innerHeight - bar.bottom) === 0,
        over: [...root.querySelectorAll('*')].filter((e) => seen(e) && !e.closest('.pz-deck,.pz-strip') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => String(e.className)).slice(0, 5), pics: [...root.querySelectorAll('.pz-photo img')].filter((i) => i.naturalWidth > 0).length };
    });
    const fits = async (page, at) => {
      const r = await look(page), j = JSON.stringify(r);
      ok(at + ': each heading sits over its cards, and the picked package is in view', r.head && r.onIn, j);
      ok(at + ': nothing runs past the edge or scrolls sideways', r.over.length === 0 && (await sideScroll(page)) === 0, j);
      ok(at + ': every button is at least 44 px tall, no text under 13 px, every word reads at 4.5:1', r.low.length === 0 && r.small.length === 0 && r.bad.length === 0, j);
      return r;
    };

    const SHOT = async (page, at, top) => { await page.evaluate((t) => { document.getElementById('nbdPresentRoot').scrollTop = t; }, top || 0); await page.waitForTimeout(500); const b = (await page.screenshot({ type: 'jpeg', quality: 50, scale: 'css' })).toString('base64'); for (let i = 0; i < b.length; i += 8000) console.log('SHOT|' + at + '|' + i + '|' + b.slice(i, i + 8000)); await page.evaluate(() => { document.getElementById('nbdPresentRoot').scrollTop = 0; }); };
    // ── a tablet, turned around ──
    const T = await open({ w: 820, h: 1180, touch: true, scheme: 'dark', init });
    const P = T.page, names = await others(P);
    await useLayout(P, 'present');
    let s = await shown(P);
    ok('the first screen names no customer', names.length > 5 && !names.some((n) => s.page.indexOf(n) !== -1), s.page.slice(0, 300));
    await begin(P);
    await fits(P, 'tablet, setup');
    await SHOT(P, 'tablet-setup');
    await P.click('#nbdPresentRoot [data-pz="start"]');
    s = await shown(P);
    ok('presenting: only their page is drawn', s.locked && s.step === 'show' && s.others.length === 0, JSON.stringify(s.others));
    ok('their packages, their price, what is included, what is due', /Standard/.test(s.text) && /\$15,950/.test(s.text) && /drip edge/i.test(s.text) && /signing/i.test(s.text) && /Review and sign/.test(s.text), s.text);
    ok('no cost, margin or note, and nobody else\'s name', !INSIDE.test(s.text) && !names.some((n) => s.text.indexOf(n) !== -1) && !names.some((n) => s.title.indexOf(n) !== -1), s.text);
    let r = await fits(P, 'tablet, presenting');
    await SHOT(P, 'tablet-show'); await SHOT(P, 'tablet-show-low', 700);
    ok('tablet: three packages side by side, the total at the bottom, their photos up', r.tier.length === 3 && new Set(r.tier.map((x) => x[1])).size === 1 && r.tier.every((x) => x[0] >= 0 && x[0] + x[2] <= 820) && r.bar && r.pics > 0, JSON.stringify(r));
    await P.evaluate((n) => { if (window.showToast) window.showToast('New text from ' + n, 'info'); }, names[0]);
    await P.keyboard.press('Control+k');
    await P.waitForTimeout(600);
    s = await shown(P);
    ok('a message about another customer pops up, and somebody presses the search keys: neither is seen', s.others.length === 0 && s.text.indexOf(names[0]) === -1, JSON.stringify(s.others));
    await P.click('#nbdPresentRoot [data-id="best"]');
    ok('tapping Elite moves the total', /\$19,700/.test(await P.innerText('#nbdPresentRoot .pz-sum')));
    await P.reload();
    await P.waitForFunction(() => /\$19,700/.test((document.querySelector('#nbdPresentRoot .pz-sum') || {}).innerText || ''), null, { timeout: 45000 }).catch(() => {});
    s = await shown(P);
    ok('a reload comes back to their page, on the package they picked', s.locked && s.step === 'show' && /\$19,700/.test(s.text), s.text.slice(0, 400));
    ok('and at no frame on the way was anything else drawn', (await P.evaluate(() => window.__drawn)).length === 0, JSON.stringify(await P.evaluate(() => window.__drawn)));
    await P.click('#nbdPresentRoot .pz-exit');
    ok('a tap on Exit does not leave', (await shown(P)).step === 'show');
    const x = await P.locator('#nbdPresentRoot .pz-exit').boundingBox();
    await P.mouse.move(x.x + 20, x.y + 20); await P.mouse.down(); await P.waitForTimeout(1400); await P.mouse.up();
    s = await shown(P);
    ok('holding it does, and lands on the same customer with their last pick', !s.locked && s.step === 'setup' && /Elite, \$19,700/.test(s.page) && !names.some((n) => s.page.indexOf(n) !== -1), s.page.slice(0, 400));
    ok('tablet: no script errors', T.errors.length === 0, T.errors.join(' | '));
    await T.ctx.close();

    // ── its script will not load after a reload ──
    const B = await open({ w: 820, h: 1180, touch: true, scheme: 'dark', init });
    await begin(B.page);
    await B.page.click('#nbdPresentRoot [data-pz="start"]');
    await B.ctx.route('**/js/layouts/present.js*', (route) => route.abort());
    await B.page.evaluate(async () => { for (const g of await navigator.serviceWorker.getRegistrations()) await g.unregister(); for (const k of await caches.keys()) await caches.delete(k); }).catch(() => {});
    await B.page.reload();
    await B.page.waitForFunction(() => window._leadsLoaded === true, null, { timeout: 45000 }).catch(() => {});
    await B.page.waitForTimeout(9000);
    s = await shown(B.page);
    ok('its script won\'t load: a plain page, no Classic, no names', s.locked && s.others.length === 0 && !names.some((n) => s.text.indexOf(n) !== -1) && (await B.page.evaluate(() => window.__drawn)).length === 0, JSON.stringify(s));
    await B.ctx.unroute('**/js/layouts/present.js*');
    await B.page.waitForFunction(() => /\$15,950/.test((document.querySelector('#nbdPresentRoot .pz-sum') || {}).innerText || ''), null, { timeout: 30000 }).catch(() => {});
    ok('and it comes up by itself once the signal is back', /\$15,950/.test((await shown(B.page)).text));
    await B.ctx.close();

    // ── a phone, and a computer ──
    const F = await open({ w: 390, h: 844, touch: true, scheme: 'light', init });
    await begin(F.page);
    await fits(F.page, 'phone, setup');
    await SHOT(F.page, 'phone-setup');
    await F.page.click('#nbdPresentRoot [data-pz="start"]');
    r = await fits(F.page, 'phone, presenting');
    await SHOT(F.page, 'phone-show'); await SHOT(F.page, 'phone-show-mid', 420); await SHOT(F.page, 'phone-show-low', 900);
    ok('phone: the packages are a row to swipe, with the next one showing at the edge, and the total stays put', r.tier.length === 3 && new Set(r.tier.map((q) => q[1])).size === 1 && r.tier[0][2] < 340 && r.bar, JSON.stringify(r));
    ok('phone: no script errors', F.errors.length === 0, F.errors.join(' | '));
    await F.ctx.close();
    const C = await open({ w: 1440, h: 900, scheme: 'dark', init });
    await begin(C.page);
    await C.page.click('#nbdPresentRoot [data-pz="start"]');
    await fits(C.page, 'computer, presenting');
    await SHOT(C.page, 'computer-show');
    await C.page.focus('#nbdPresentRoot [data-id="better"]');
    await C.page.keyboard.press('ArrowRight');
    ok('keyboard: an arrow moves to the next package and focus goes with it', /\$19,700/.test(await C.page.innerText('#nbdPresentRoot .pz-sum')) && (await C.page.evaluate(() => document.activeElement.getAttribute('data-id'))) === 'best');
    await C.ctx.close();
  },
};

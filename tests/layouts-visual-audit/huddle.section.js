/* Morning Huddle (2026-12-27, J-078) as painted on the sample account: the phone is one column
 * with the next stop first, the computer puts the route beside the decisions, nothing scrolls
 * sideways, every control has its height, the words can be read in dark, light and sunlight,
 * and switching away and back works. */
'use strict';
module.exports = {
  name: 'Morning Huddle: phone, computer, dark, light and sunlight',
  async run({ open, useLayout, ok, sideScroll }) {
    const look = (page) => page.evaluate(() => {
      const root = document.getElementById('nbdHuddleRoot'), q = (s) => root.querySelector(s), box = (s) => { const e = q(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top + root.scrollTop), w: Math.round(b.width) }; };
      const all = [...root.querySelectorAll('.hu-wrap button, .hu-wrap a.hu-btn')].filter((e) => e.getClientRects().length && !e.closest('[data-cwk-slot],[data-cash-slot],[data-ns-slot],[data-stl-slot]'));
      const words = [...root.querySelectorAll('.hu-title,.hu-line,.hu-wx,.hu-h,.hu-aside,.hu-num,.hu-lbl,.hu-sub,.hu-name,.hu-why,.hu-time,.hu-chip,.hu-note,.hu-btn')].filter((e) => e.getClientRects().length && e.textContent.trim());
      const bad = words.map((e) => ({ c: e.className, r: Math.round(window.__lx.contrast(e) * 10) / 10, t: e.textContent.trim().slice(0, 24) })).filter((x) => x.r < 4.5);
      return { shown: !root.hidden, order: { ns: box('[data-ns-slot]'), tiles: box('.hu-tiles'), route: box('.hu-route'), needs: box('.hu-needs'), crews: box('.hu-crews') },
        ns: !!q('[data-ns-slot] .ns-card'), tiles: [...root.querySelectorAll('.hu-tile')].map((e) => e.innerText.replace(/\s+/g, ' ')), rows: root.querySelectorAll('.hu-row').length,
        low: all.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.className + ':' + e.textContent.trim().slice(0, 20)),
        small: words.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className), bad: bad.slice(0, 6),
        over: [...root.querySelectorAll('.hu-wrap *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map((e) => String(e.className).slice(0, 30)).slice(0, 5) };
    });
    const check = async (P, at) => {
      const TMP = (await P.page.screenshot({ type: 'jpeg', quality: 45, scale: 'css' })).toString('base64'); for (let i = 0; i < TMP.length; i += 8000) console.log('SHOT|' + at + '|' + i + '|' + TMP.slice(i, i + 8000));
      const more = await P.page.evaluate(() => { const r = document.getElementById('nbdHuddleRoot'); r.scrollTop = 760; return r.scrollTop; }); await P.page.waitForTimeout(400);
      const TM2 = (await P.page.screenshot({ type: 'jpeg', quality: 45, scale: 'css' })).toString('base64'); for (let i = 0; i < TM2.length; i += 8000) console.log('SHOT|' + at + ' low|' + i + '|' + TM2.slice(i, i + 8000));
      await P.page.evaluate(() => { document.getElementById('nbdHuddleRoot').scrollTop = 0; });
      const r = await look(P.page), j = JSON.stringify(r);
      ok(at + ': the screen is up with its four numbers and the next stop card', r.shown && r.tiles.length >= 3 && r.ns, j);
      ok(at + ': nothing runs past the edge or scrolls sideways', r.over.length === 0 && (await sideScroll(P.page)) === 0, j);
      ok(at + ': every button is at least 44 px tall, no text under 12 px', r.low.length === 0 && r.small.length === 0, j);
      ok(at + ': every word reads at 4.5:1 or better', r.bad.length === 0, j);
      return r.order;
    };
    const P = await open({ w: 390, h: 844, touch: true, scheme: 'dark' });
    await useLayout(P.page, 'huddle');
    await P.page.waitForSelector('#nbdHuddleRoot .ns-card', { timeout: 20000 }).catch(() => {});
    let o = await check(P, 'phone, dark');
    ok('phone: next stop, numbers, route, decisions, crews, top to bottom in one column', !!(o.ns && o.route && o.needs && o.crews) && o.ns.t < o.tiles.t && o.tiles.t < o.route.t && o.route.t < o.needs.t && o.needs.t < o.crews.t && o.route.l === o.needs.l, JSON.stringify(o));
    await P.page.click('#nbdHuddleRoot [data-hu="sun"]');
    await P.page.waitForTimeout(300);
    await check(P, 'phone, sunlight');
    await P.page.click('#nbdHuddleRoot [data-hu="sun"]');
    await P.page.click('#nbdHuddleRoot [data-hu="close"]');
    ok('phone: Close out the day opens the evening list', /Before you stop/.test(await P.page.innerText('#nbdHuddleRoot')));
    await P.page.click('#nbdHuddleRoot [data-hu="day"]');
    await useLayout(P.page, 'focus');
    ok('switching to Focus Mode takes the Huddle off the page', (await P.page.$('#nbdHuddleRoot')) === null);
    await useLayout(P.page, 'huddle');
    ok('and switching back brings it up again', (await look(P.page)).shown);
    ok('phone: no script errors', P.errors.length === 0, P.errors.join(' | '));
    await P.ctx.close();
    for (const scheme of ['dark', 'light']) {
      const D = await open({ w: 1440, h: 900, scheme });
      await useLayout(D.page, 'huddle');
      await D.page.waitForSelector('#nbdHuddleRoot .ns-card', { timeout: 20000 }).catch(() => {});
      o = await check(D, 'computer, ' + scheme);
      ok('computer, ' + scheme + ': the decisions sit beside the route, the crews under the route', !!(o.route && o.needs && o.crews) && o.route.t === o.needs.t && o.needs.l > o.route.l + o.route.w - 2 && o.crews.l === o.route.l && o.crews.t > o.route.t, JSON.stringify(o));
      if (scheme === 'dark') {
        await D.page.focus('#nbdHuddleRoot [data-hu="menu"]');
        await D.page.keyboard.press('Enter');
        const up = await D.page.$('#nbdHuddleRoot .hu-sheet');
        await D.page.keyboard.press('Escape');
        ok('keyboard: Enter opens the Menu, Escape closes it and focus stays on the button', !!up && (await D.page.$('#nbdHuddleRoot .hu-sheet')) === null && (await D.page.evaluate(() => document.activeElement.getAttribute('data-hu'))) === 'menu');
      }
      ok('computer, ' + scheme + ': no script errors', D.errors.length === 0, D.errors.join(' | '));
      await D.ctx.close();
    }
  },
};

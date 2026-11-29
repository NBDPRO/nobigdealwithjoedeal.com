// scripts/a11y-sweep/keyboard-pass.js — skip link, heading order, Tab through the page: a focus indicator on every stop,
// stops hidden under fixed bars (WCAG 2.4.11), small non-link targets, form labels + autocomplete (FIELDS=1).
// Serve docs/ first (node scripts/overnight-serve.mjs --port 8093). Env: PAGES, W, H, TABS, SETTLE (ms; use 900, smooth scroll).
const path = require('path');
const { chromium } = require(path.join((process.env.REPO || path.join(__dirname, '..', '..')), 'tests/node_modules/playwright'));
const PAGES = (process.env.PAGES || '/,/services/gutter-replacement,/areas/mason-oh,/inspect,/estimate,/blog/can-you-replace-a-roof-in-winter,/our-work').split(',');
const W = Number(process.env.W || 1280), H = Number(process.env.H || 900), TABS = Number(process.env.TABS || 80);
(async () => {
  const browser = await chromium.launch();
  for (const p of PAGES) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    await ctx.route('**/*', r => r.request().url().startsWith('http://localhost:8093') ? r.continue() : r.abort());
    const page = await ctx.newPage();
    await page.goto('http://localhost:8093' + p, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => {
      const skip = [...document.querySelectorAll('a[href^="#"]')].find(a => /skip/i.test(a.textContent));
      const tgt = skip && document.querySelector(skip.getAttribute('href'));
      const fields = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e => e.offsetParent || e.getClientRects().length).map(e => {
        const lab = e.labels && e.labels[0] ? e.labels[0].textContent.trim().replace(/\s+/g, ' ').slice(0, 30) : (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') ? 'labelledby' : 'NO LABEL'));
        return `${e.tagName.toLowerCase()}[${e.type}] #${e.id || e.name} label="${lab}" ac=${e.getAttribute('autocomplete') || '-'}${e.required ? ' req' : ''}`;
      });
      const vids = [...document.querySelectorAll('video')].map(v => `${v.className}: muted=${v.muted} autoplay=${v.autoplay} controls=${v.controls} loop=${v.loop} aria-hidden=${v.getAttribute('aria-hidden')}`);
      const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => h.getClientRects().length).map(h => +h.tagName[1]);
      const jumps = []; for (let i = 1; i < hs.length; i++) if (hs[i] > hs[i - 1] + 1) jumps.push(`h${hs[i - 1]}->h${hs[i]}`);
      return { skip: skip ? `${skip.textContent.trim()} -> ${skip.getAttribute('href')} ${tgt ? 'ok' : 'MISSING TARGET'}${tgt && tgt.tabIndex < 0 && !/^(MAIN|SECTION|DIV)$/.test(tgt.tagName) ? '' : ''}` : 'NO SKIP LINK', fields, vids, h1: hs.filter(x => x === 1).length, jumps };
    });
    const stops = []; const problems = [];
    for (let i = 0; i < TABS; i++) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(+(process.env.SETTLE||60));
      const r = await page.evaluate(() => {
        const el = document.activeElement; if (!el || el === document.body) return null;
        const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
        const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
        const name = (el.getAttribute('aria-label') || el.textContent || el.value || el.name || el.id || '').trim().replace(/\s+/g, ' ').slice(0, 34);
        // obscured: sample 5 points of the box; who's on top?
        const pts = [[.5, .5], [.15, .5], [.85, .5], [.5, .15], [.5, .85]].map(([fx, fy]) => [r.x + r.width * fx, r.y + r.height * fy]).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
        let covered = 0; let by = '';
        for (const [x, y] of pts) { const top = document.elementFromPoint(x, y); if (top && top !== el && !el.contains(top) && !top.contains(el)) { covered++; by = top.className || top.tagName; } }
        const offscreen = r.bottom < 0 || r.top > innerHeight || r.width === 0;
        return { tag: el.tagName.toLowerCase(), name, ring, w: Math.round(r.width), h: Math.round(r.height), covered, pts: pts.length, by: String(by).slice(0, 40), offscreen };
      });
      if (!r) continue;
      stops.push(`${r.tag}:${r.name}`);
      if (!r.ring) problems.push(`NO RING  #${i + 1} ${r.tag} "${r.name}"`);
      if (r.pts && r.covered === r.pts) problems.push(`HIDDEN   #${i + 1} ${r.tag} "${r.name}" under ${r.by}`);
      else if (r.covered) problems.push(`partly   #${i + 1} ${r.tag} "${r.name}" ${r.covered}/${r.pts} under ${r.by}`);
      if (r.offscreen) problems.push(`OFFSCRN  #${i + 1} ${r.tag} "${r.name}"`);
      if ((r.w < 24 || r.h < 24) && r.tag !== 'a') problems.push(`small    #${i + 1} ${r.tag} "${r.name}" ${r.w}x${r.h}`);
    }
    console.log(`\n== ${W} ${p}\n skip: ${info.skip}\n h1 count ${info.h1}; heading jumps: ${info.jumps.join(' ') || 'none'}\n first stops: ${stops.slice(0, 6).join(' | ')}`);
    info.vids.forEach(v => console.log(' video', v));
    if (process.env.FIELDS) info.fields.forEach(f => console.log(' field', f));
    problems.forEach(x => console.log(' ', x));
    await ctx.close();
  }
  await browser.close();
})();

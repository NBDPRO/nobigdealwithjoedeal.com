// scripts/a11y-sweep/axe-run.js — axe-core (WCAG 2.0-2.2 A/AA + best-practice) over the sweep pages at 1280 and 375.
// Serve docs/ first: node scripts/overnight-serve.mjs --port 8093. External hosts are blocked. Needs tests/node_modules.
// Env: PAGES=/,/inspect  WIDTHS=1280,375  INC=1 (list what axe could not decide)  CTRL=1 (plant a bad contrast + a missing alt: proves axe runs).
const path = require('path');
const repo = (process.env.REPO || path.join(__dirname, '..', '..'));
const { chromium } = require(path.join(repo, 'tests/node_modules/playwright'));
const axeSrc = require('fs').readFileSync(path.join(repo, 'tests/node_modules/axe-core/axe.min.js'), 'utf8');
const BASE = 'http://localhost:8093';
const PAGES = (process.env.PAGES || '/,/services/gutter-replacement,/areas/mason-oh,/inspect,/estimate,/blog/can-you-replace-a-roof-in-winter,/our-work').split(',');
const widths = (process.env.WIDTHS || '1280,375').split(',').map(Number);
(async () => {
  const browser = await chromium.launch();
  const out = {};
  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, reducedMotion: process.env.RM ? 'reduce' : 'no-preference' });
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());
    for (const p of PAGES) {
      const page = await ctx.newPage();
      await page.goto(BASE + p, { waitUntil: 'load' }).catch(e => console.log('nav', p, e.message));
      await page.waitForTimeout(800);
      if(process.env.CTRL) await page.evaluate(()=>{const d=document.createElement('p');d.textContent='ctrl';d.style.color='#ccc';d.style.background='#fff';document.querySelector('main,body').prepend(d);const i=document.createElement('img');i.src='/x.png';document.body.append(i);});
      await page.addScriptTag({ content: axeSrc });
      const res = await page.evaluate(async () => await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
      const key = w + ' ' + p; if(process.env.INC) for(const v of res.incomplete){ for(const n of v.nodes){ const m=(n.any[0]||n.all[0]||n.none[0]||{}); console.log('  INC',v.id,n.target.join(' '),'|',(m.message||'').slice(0,90),'|',JSON.stringify(m.data&&{fg:m.data.fgColor,bg:m.data.bgColor,r:m.data.contrastRatio,id:m.id}||'')); } } console.log('passes',res.passes.length,'incomplete', res.incomplete.map(v=>v.id+':'+v.nodes.length).join(' '));
      out[key] = res.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, nodes: v.nodes.slice(0, 6).map(n => ({ t: n.target.join(' '), s: (n.any[0] || n.all[0] || n.none[0] || {}).message })) }));
      console.log('\n==', key, res.violations.length ? '' : 'CLEAN');
      for (const v of out[key]) { console.log(` ${v.id} [${v.impact}] x${v.n}`); for (const n of v.nodes) console.log('    ', n.t, '|', (n.s || '').slice(0, 160)); }
      await page.close();
    }
    await ctx.close();
  }
  require('fs').writeFileSync(process.env.OUT || 'axe-out.json', JSON.stringify(out, null, 1));
  await browser.close();
})();

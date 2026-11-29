// scripts/a11y-sweep/hero-video-contrast.js — text over a hero video loop: plays the loop, pauses at N points, hides all
// text, screenshots each text box and measures its colour against the pixels behind it (10th percentile). Fixed/sticky bars
// are hidden so they do not count as background. Serve docs/ first (node scripts/overnight-serve.mjs --port 8093).
// Needs tests/node_modules (playwright) and functions/node_modules (pngjs). Env: PAGES, W, H, N, ALL=1, EXTRA_CSS (try a fix).
const path = require('path');
const repo = (process.env.REPO || path.join(__dirname, '..', '..'));
const { chromium } = require(path.join(repo, 'tests/node_modules/playwright'));
const { PNG } = require(path.join(repo, 'functions/node_modules/pngjs'));
const PAGES = (process.env.PAGES || '/').split(',');
const W = Number(process.env.W || 1280), H = Number(process.env.H || 900), N = Number(process.env.N || 8);
const lum = (r, g, b) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const cr = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
(async () => {
  const browser = await chromium.launch();
  for (const p of PAGES) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    await ctx.route('**/*', r => r.request().url().startsWith('http://localhost:8093') ? r.continue() : r.abort());
    const page = await ctx.newPage();
    await page.goto('http://localhost:8093' + p, { waitUntil: 'load' });
    const ok = await page.waitForSelector('video.hx-bg.is-playing', { timeout: 8000 }).then(() => true, () => false);
    await page.waitForTimeout(2500); if (process.env.EXTRA_CSS) await page.addStyleTag({ content: process.env.EXTRA_CSS }); console.log(await page.evaluate(()=>{const h=document.querySelector('.hx-hero');if(!h)return '';const r=h.getBoundingClientRect();const t=document.querySelector('.hx-hero h1 span');const q=t.getBoundingClientRect();return 'hero h='+Math.round(r.height)+' span top%='+Math.round((q.top-r.top)/r.height*100)+' bottom%='+Math.round((q.bottom-r.top)/r.height*100)}))
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    await page.evaluate(() => document.querySelectorAll('body *').forEach(e => { const p = getComputedStyle(e).position; if ((p === 'fixed' || p === 'sticky') && !e.querySelector('video.hx-bg')) e.style.setProperty('visibility', 'hidden', 'important'); }));
    await page.waitForTimeout(100);
    const items = await page.evaluate(() => {
      const v = document.querySelector('video.hx-bg'); if (!v) return [];
      const hero = v.closest('section,header,.hx-hero,[class*=hero]') || v.parentElement.parentElement;
      const out = [];
      hero.querySelectorAll('*').forEach((el, i) => {
        if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
        const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return;
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden') return;
        let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
        if (op < 0.05) return;
        el.setAttribute('data-fs', i);
        out.push({ id: i, text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 36), color: cs.color, size: parseFloat(cs.fontSize), weight: cs.fontWeight, op, tag: el.tagName.toLowerCase() + '.' + (el.className || '') });
      });
      return out;
    });
    await page.addStyleTag({ content: '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;transition:none!important;animation:none!important}' });
    const dur = await page.evaluate(() => { const v = document.querySelector('video.hx-bg'); v && v.pause(); return v ? v.duration : 0; });
    const worst = {};
    const frames = ok && dur ? Array.from({ length: N }, (_, k) => dur * (k + 0.5) / N) : [null];
    for (const t of frames) {
      if (t != null) await page.evaluate(ms => new Promise(res => { const v = document.querySelector("video.hx-bg"); v.play(); setTimeout(() => { v.pause(); requestAnimationFrame(() => res()); }, ms); }), dur * 1000 / N);
      for (const it of items) {
        const box = await page.evaluate(id => { const r = document.querySelector('[data-fs="' + id + '"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, it.id);
        if (box.y + box.height > H || box.y < 0) continue;
        // Inset 2px so a pill's own border (not behind any glyph) is not scored as background.
        const ins = box.width > 12 && box.height > 12 ? 2 : 0;
        const buf = await page.screenshot({ clip: { x: Math.max(0, box.x) + ins, y: box.y + ins, width: Math.min(box.width, W - Math.max(0, box.x)) - 2 * ins, height: box.height - 2 * ins } });
        const png = PNG.sync.read(buf); const m = it.color.match(/[\d.]+/g).map(Number); const a = (m[3] ?? 1) * it.op;
        const rs = []; for (let i = 0; i < png.data.length; i += 4) { const R = png.data[i], G = png.data[i + 1], B = png.data[i + 2]; rs.push(cr(lum(m[0] * a + R * (1 - a), m[1] * a + G * (1 - a), m[2] * a + B * (1 - a)), lum(R, G, B))); }
        rs.sort((x, y) => x - y); const p10 = rs[Math.floor(rs.length * 0.10)];
        if (!worst[it.id] || p10 < worst[it.id].p10) worst[it.id] = { p10, t };
      }
    }
    console.log(`\n== ${W} ${p} video=${ok} dur=${dur && dur.toFixed(1)} frames=${frames.length}`);
    for (const it of items) { const w = worst[it.id]; if (!w) continue; const large = it.size >= 24 || (it.size >= 18.66 && +it.weight >= 700); const need = large ? 3 : 4.5;
      if (process.env.ALL || w.p10 < need + 0.3) console.log(`  ${w.p10 < need ? 'FAIL' : 'ok  '} worst p10=${w.p10.toFixed(2)} need=${need} @t=${w.t && w.t.toFixed(1)} ${it.size}px/${it.weight} ${it.color} op=${it.op.toFixed(2)} | ${it.tag} | ${it.text}`); }
    await ctx.close();
  }
  await browser.close();
})();

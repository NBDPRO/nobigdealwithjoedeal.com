/**
 * tests/job-template-proposal-phone-fit-2026-12-10.test.js
 *
 * The Job Templates proposal is white paper, and its price table has five
 * columns (Item, Qty, Unit, Unit Price, Total). Four of them never wrap, so the
 * table cannot get narrower than the sum of their widths plus the longest word
 * in the Item column. On a 320 px phone (the paper is 300 wide, 272 inside its
 * padding) a full reroof proposal ran 15-21 px past the paper with web fonts
 * and 22-31 px with the fallback fonts, and the Total column was cut off (review of
 * PR 3423, 2026-12-10: older than the PR, smaller than before, still open).
 *
 * Layout needs a real engine, so this drives Chromium over the real sample
 * account (/pro/explore, served by tests/lib/demo-hosting-server.js with the
 * service worker running): open a roof-replacement job template, go to the
 * proposal, measure. Google Fonts is answered with a stylesheet that pins the
 * paper's fallback face (it names Montserrat and Lato), so the numbers do not
 * depend on the network or on the machine's fontconfig.
 *
 *   1. 320 px: three roof-replacement templates, the table and every Total end
 *      inside the paper's padding, nothing in a cell overflows it, no sideways scroll,
 *      and it stays readable (no Item word breaks mid-word). Every check runs twice,
 *      with the browser's text hinting off and fully on (the CI runner hints)
 *   1b. 320 px again in a much wider font (DejaVu Sans): the table still fits, because Item words
 *      break instead of pushing the Total out
 *   2. 360, 390 px and a desktop window: the same fit, and the phone-only rules
 *      stay out (Item words are not broken, "Unit Price" stays on one line)
 *
 * Run: cd tests && node job-template-proposal-phone-fit-2026-12-10.test.js
 */
'use strict';
const { chromium } = require('playwright');
const { start } = require('./lib/demo-hosting-server.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); failed++; }
}

// Roof replacement, as the library files them. full_redeck has the widest Qty
// ("2300"), asphalt_good the widest Item word ("Demobilization").
const REROOF = ['jt_fr_full_redeck', 'jt_fr_asphalt_good', 'jt_fr_storm_claim'];

// Fitting is not enough: the Item column gets what the four never-wrapping columns leave, so a
// word that does not fit breaks mid-word ("Underlayme/nt"). At 320, in the pinned font below, every
// Item word of the three proposals must stay whole, with the text unhinted and with it fully hinted.
// Measured: with the paper's side padding at 14 px (before this change) "Demobilization" broke in
// full_redeck unhinted, and "Demobilization", "Underlayment" and "Documentation" broke across the
// three hinted (2, 1 and 2 different words); at 10 px none break either way. Without the Unit
// column's own padding trim the three break 2, 1 and 1 (and "Underlayment" is one of them) unhinted;
// without the "Unit Price" header wrap "Underlayment" breaks in all three.
const MAX_BROKEN = { jt_fr_full_redeck: 0, jt_fr_asphalt_good: 0, jt_fr_storm_claim: 0 };
const SHORT_WORD = 12;

// The paper names Lato / Montserrat, then Helvetica Neue and Arial. Left alone, fontconfig decides what
// each name is: one machine maps "Helvetica Neue" to Inter, a stock runner has no such face and ends in
// Arial = Liberation Sans, and the CI runner image has Lato installed as a system font, so the paper
// paints in real Lato there (the first run of this suite on CI failed that way). Word counts move with
// the font. An @font-face rule outranks an installed font of the same name, so the stub stylesheet
// pins all three names to the same Arial-metric face, and paintedFont() checks that it took.
const PAPER_FAMILIES = ['Lato', 'Montserrat', 'Helvetica Neue'];
function pinnedFaces(regular, bold) {
  return PAPER_FAMILIES.map((f) =>
    '@font-face{font-family:"' + f + '";font-weight:400;src:' + regular + ';}' +
    '@font-face{font-family:"' + f + '";font-weight:700;src:' + bold + ';}').join('');
}
const ARIAL_METRIC = pinnedFaces('local("Liberation Sans"),local("Arimo"),local("Arial")', 'local("Liberation Sans Bold"),local("Arimo Bold"),local("Arial Bold")');

// The same stub with a font much wider than Arial: whether a word has to break at all depends on the
// font, so the fit check is repeated in DejaVu Sans, where the Item words must give way.
const WIDE_FONT = pinnedFaces('local("DejaVu Sans"),local("Verdana")', 'local("DejaVu Sans Bold"),local("Verdana Bold")');

// The family Chromium actually painted an Item cell in (the paper names Lato, then Helvetica Neue and Arial).
async function paintedFont(ctx, page) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#jtModal .jt-prop tbody tr:not(.jt-prop-grp) td:first-child' });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  return fonts.map((f) => f.familyName).join(', ');
}

// A fresh dashboard per proposal: the selection survives closing the modal,
// so a second template would stack into the first one's proposal.
async function openProposal(ctx, srv, id) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(40000);
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(srv.origin + '/pro/explore');
  await page.waitForURL(srv.origin + '/pro/explore/dashboard');
  await page.waitForFunction(() => Array.isArray(window._leads) && window._leads.length >= 20 && typeof window.goTo === 'function');
  await page.waitForTimeout(500);
  await page.evaluate(() => window.goTo('job-templates'));
  await page.waitForSelector('#jobTemplatesContainer .jt-card');
  await page.evaluate((tid) => {
    const b = document.querySelector('#jobTemplatesContainer [data-jt-action="quick-use"][data-id="' + tid + '"]');
    if (!b) throw new Error('no quick-use button for ' + tid);
    b.scrollIntoView({ block: 'center' }); b.click();
  }, id);
  await page.waitForSelector('#jtModal [data-jt-action="go-preview"]');
  await page.waitForSelector('#jtPermit [data-id="yes"]');   // every reroof asks about the permit first (2026-12-26)
  await page.evaluate(() => { document.querySelector('#jtPermit [data-id="yes"]').click(); });
  await page.evaluate(() => document.querySelector('#jtModal [data-jt-action="go-preview"]').click());
  await page.waitForSelector('#jtModal .jt-prop table');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return { page, errs };
}

// Everything the checks need, measured in the page.
function measure() {
  const paper = document.querySelector('#jtModal .jt-prop');
  const pr = paper.getBoundingClientRect(), cs = getComputedStyle(paper);
  const contentRight = pr.right - parseFloat(cs.paddingRight);
  const table = paper.querySelector('table'), tr = table.getBoundingClientRect();
  const rows = [...table.querySelectorAll('tr')].filter((r) => r.cells.length > 1);   // header + item rows, not the group bands
  const itemRows = rows.filter((r) => r.parentNode.tagName === 'TBODY');
  const items = itemRows.map((r) => r.cells[0]);
  const cells = rows.reduce((a, r) => a.concat([...r.cells]), []);
  const body = document.getElementById('jtModalBody');
  // a word split across two line boxes is a word broken mid-word
  const broken = [];
  const rg = document.createRange();
  items.forEach((td) => {
    const w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      const re = /[^\s\/\-—–()+,&]+/g; let m;
      while ((m = re.exec(n.data))) { rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length); if (rg.getClientRects().length > 1) broken.push(m[0]); }
    }
  });
  const up = [...table.querySelectorAll('thead th')].find((th) => /unit price/i.test(th.textContent));
  let upLines = 0;
  if (up) { const w = document.createTreeWalker(up, NodeFilter.SHOW_TEXT); const n = w.nextNode(); rg.selectNodeContents(n); upLines = rg.getClientRects().length; }
  return {
    scopes: paper.querySelectorAll('.jt-prop-scope').length,
    itemRows: itemRows.length,
    heads: [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()),
    paperW: pr.width, padR: parseFloat(cs.paddingRight),
    tablePastContent: tr.right - contentRight,
    tablePastPaper: tr.right - pr.right,
    totalPastContent: Math.max.apply(null, rows.map((r) => r.cells[r.cells.length - 1].getBoundingClientRect().right)) - contentRight,
    totalPastPaper: Math.max.apply(null, rows.map((r) => r.cells[r.cells.length - 1].getBoundingClientRect().right)) - pr.right,
    tots: [...paper.querySelectorAll('.jt-prop-tots .r')].map((r) => { const b = r.getBoundingClientRect(); return b.right - pr.right; }),
    spillingCells: cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent.trim().slice(0, 30)),
    pokingOut: [...paper.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > pr.right + 0.5 || b.left < pr.left - 0.5); }).length,
    sideways: { body: body.scrollWidth - body.clientWidth, doc: document.documentElement.scrollWidth - innerWidth },
    itemWrap: items.length ? getComputedStyle(items[0]).overflowWrap : '',
    upLines, broken: [...new Set(broken)],
  };
}

(async () => {
  const srv = await start({ port: Number(process.env.PORT || 0) });
  let browser = null;   // one browser per text-hinting mode, see the loop below
  const open = async (w, face) => {
    const phone = w <= 768;
    const ctx = await browser.newContext({ viewport: { width: w, height: phone ? 568 : 900 }, serviceWorkers: 'allow', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
    // Google Fonts answers with the pinned fallback face: the paper paints in its fallback stacks, so the run needs no network.
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(srv.origin + '/')) return route.continue();
      if (/^https:\/\/fonts\.googleapis\.com\//.test(u)) return route.fulfill({ status: 200, contentType: 'text/css', body: face || ARIAL_METRIC });
      return route.abort('blockedbyclient');
    });
    return ctx;
  };
  try {
    // The CI runner's Chromium hints its text (every glyph advance rounds to a whole pixel, so words run
    // wider); the machine the limits below were first measured on does not, and a phone differs again
    // (iPhone: no hinting, Android: some). Every check runs in both, so one environment cannot hide
    // what the other shows (the first CI run of this suite failed 4 word-break checks that way).
    for (const hinting of ['none', 'full']) {
      browser = await chromium.launch({ args: ['--font-render-hinting=' + hinting] });
      console.log('\n=== text hinting: ' + hinting + ' ===');
      console.log('\n1. 320 px wide, a full reroof proposal');
      {
        const ctx = await open(320);
        for (const id of REROOF) {
          const { page, errs } = await openProposal(ctx, srv, id);
          const m = await page.evaluate(measure);
          const tag = id + ': ';
          if (id === REROOF[0]) { const font = await paintedFont(ctx, page); ok('the paper\'s fallback paints in an Arial-metric font (the word counts below are measured in it)', /Liberation Sans|Arimo|Arial/.test(font), font); }
          ok(tag + 'the proposal is one template with its price table', m.scopes === 1 && m.itemRows >= 5 && m.heads.join('|') === 'Item|Qty|Unit|Unit Price|Total', JSON.stringify({ scopes: m.scopes, rows: m.itemRows, heads: m.heads }));
          ok(tag + 'the paper is the 300 px a 320 px phone leaves it', Math.round(m.paperW) === 300, m.paperW);
          ok(tag + 'the table ends inside the paper\'s padding', m.tablePastContent <= 0.5, 'table is ' + m.tablePastContent.toFixed(1) + ' px past the content edge, ' + m.tablePastPaper.toFixed(1) + ' px past the paper');
          ok(tag + 'every Total ends inside the paper\'s padding (nothing cut off)', m.totalPastContent <= 0.5, m.totalPastContent.toFixed(1) + ' px past the content edge, ' + m.totalPastPaper.toFixed(1) + ' px past the paper');
          ok(tag + 'the totals block sits inside the paper', m.tots.length >= 1 && m.tots.every((r) => r <= 0.5), JSON.stringify(m.tots));
          ok(tag + 'no cell\'s text spills out of its cell', m.spillingCells.length === 0, m.spillingCells.join(' | '));
          ok(tag + 'nothing in the paper pokes out past it', m.pokingOut === 0, m.pokingOut + ' elements');
          ok(tag + 'no more than ' + MAX_BROKEN[id] + ' different Item word(s) break mid-word', m.broken.length <= MAX_BROKEN[id], m.broken.length + ': ' + m.broken.join(' | '));
          ok(tag + 'a word of ' + SHORT_WORD + ' letters or fewer is never broken', m.broken.every((w) => w.length > SHORT_WORD), m.broken.filter((w) => w.length <= SHORT_WORD).join(' | '));
          ok(tag + 'the modal does not scroll sideways', m.sideways.body <= 0 && m.sideways.doc <= 0, JSON.stringify(m.sideways));
          ok(tag + 'no page errors', errs.length === 0, errs.join(' | '));
          await page.close();
        }
        await ctx.close();
      }

      console.log('\n1b. 320 px in a font much wider than Arial: the Item words give way, the table still fits');
      {
        const ctx = await open(320, WIDE_FONT);
        const { page, errs } = await openProposal(ctx, srv, 'jt_fr_full_redeck');
        const m = await page.evaluate(measure), font = await paintedFont(ctx, page);
        ok('the paper paints in the wide font (DejaVu Sans)', /DejaVu Sans|Verdana/.test(font), font);
        ok('the table and every Total end inside the paper\'s padding', m.scopes === 1 && m.tablePastContent <= 0.5 && m.totalPastContent <= 0.5, 'table ' + m.tablePastContent.toFixed(1) + ', total ' + m.totalPastContent.toFixed(1) + ' px past the content edge');
        ok('no cell\'s text spills out of its cell, nothing pokes out of the paper', m.spillingCells.length === 0 && m.pokingOut === 0, m.spillingCells.join(' | ') + ' / ' + m.pokingOut + ' elements');
        ok('the modal does not scroll sideways', m.sideways.body <= 0 && m.sideways.doc <= 0, JSON.stringify(m.sideways));
        ok('no page errors', errs.length === 0, errs.join(' | '));
        await ctx.close();
      }

      console.log('\n2. 360, 390 px and a desktop window: still fits, and the 320 px rules stay out');
      for (const w of [360, 390, 1280]) {
        const ctx = await open(w);
        const { page, errs } = await openProposal(ctx, srv, 'jt_fr_full_redeck');
        const m = await page.evaluate(measure);
        const tag = w + ' px: ';
        ok(tag + 'the table and every Total end inside the paper', m.scopes === 1 && m.tablePastPaper <= 0.5 && m.totalPastPaper <= 0.5, 'table ' + m.tablePastPaper.toFixed(1) + ', total ' + m.totalPastPaper.toFixed(1) + ' px past the paper');
        ok(tag + 'no cell\'s text spills out of its cell, nothing pokes out of the paper', m.spillingCells.length === 0 && m.pokingOut === 0, m.spillingCells.join(' | ') + ' / ' + m.pokingOut + ' elements');
        ok(tag + 'no sideways scroll', m.sideways.body <= 0 && m.sideways.doc <= 0, JSON.stringify(m.sideways));
        ok(tag + 'Item words are left whole (no mid-word breaks, wrapping as before)', m.broken.length === 0 && m.itemWrap === 'normal', m.itemWrap + ' ' + m.broken.join(' | '));
        ok(tag + '"Unit Price" stays on one line', m.upLines === 1, m.upLines + ' lines');
        ok(tag + 'no page errors', errs.length === 0, errs.join(' | '));
        await ctx.close();
      }
      await browser.close(); browser = null;
    }
  } finally { if (browser) await browser.close(); await srv.close(); }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

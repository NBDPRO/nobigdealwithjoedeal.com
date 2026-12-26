#!/usr/bin/env node
/**
 * check-site-look.js: the "does every page look like the same careful company" check.
 *
 * Joe, 2026-12-25: headers and footers have to match, no logo beside a typed "No Big Deal", one set of icons and
 * fonts, working links, no placeholders, and it has to be checked again and again. This is that check. It reads the
 * pages as they are committed, so it needs no browser and takes seconds.
 *
 *   node scripts/check-site-look.js            # the pages (CI runs this through tests/site-look.test.js)
 *   node scripts/check-site-look.js --links    # also opens every outside link (about a minute; needs the internet)
 *   node scripts/check-site-look.js --json     # machine-readable
 *
 * Exit 0 = clean, 1 = something to fix (each line names the page), 2 = the check itself broke.
 * An outside link is only called dead on a 404, a 410 or a name that does not resolve. A site that blocks robots, times
 * out or errors is listed as "could not confirm" and never fails the run.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');

// Separate products or client sites with their own look, plus files that are not pages.
const SKIP = /^(pro|admin|dev|assets|deploy|tools|sites)\//;
const NOT_PAGES = new Set(['googlee5b8f461f0f8e74b.html']);
const BARE = new Set(['offline.html']); // shown with no network: no header or footer on purpose
const LOGO_ONLY = new Set(['roof-health-report.html']); // lead form: logo and phone number, no menu, on purpose
const TEXTING = new Set(['terms.html', 'sms-program.html']);
const LOGO = '/assets/images/nbd-logo.png';
const FONTS = /^(montserrat|bebas neue|segoe ui|-apple-system|blinkmacsystemfont|system-ui|sans-serif|serif|monospace|arial|arial narrow|helvetica|helvetica neue|roboto|inherit|initial|georgia|impact|consolas|menlo|monaco|courier new|ui-monospace|sfmono-regular|sf mono|allura|var\(.*|times new roman|cursive|lucida console|dancing script|(?:bebas|mont)[a-z ]*fallback(?: [a-z])?|dancing script fallback)$/i; // Dancing Script is Joe's signature, nothing else

const EMOJI = /[\u{1F000}-\u{1FAFF}\u2600-\u2604\u260E\u2611-\u2712\u2714-\u2716\u2728-\u275A\u2795-\u2797\u2B00-\u2B55\u231A-\u23FF\u2139]/gu;
const PLAIN_MARKS = new Set([...'★☆✓✔✗✕✖✘❯❮']); // typed marks that draw the same everywhere
const PLACEHOLDER = [
  [/lorem ipsum/i, 'dummy text'],
  [/\b(?:photos?|images?|content|details|copy) (?:in progress|coming soon|to come|go(?:es)? here)\b/i, 'an unfinished box'],
  [/\b(?:TODO|FIXME|TKTK|XXXX)\b/, 'a note to self'],
  [/\bcoming next\b|\(phase \d\)/i, 'a build-plan note'],
  // The guides' "Printable PDF coming soon" lines are PR #3676's to remove; drop the lookbehind once it is in.
  [/(?<!printable pdf )\bcoming soon\b/i, 'something promised but not there'],
  [/\[(?:insert|your|name|city|date|pending)[^\]]*\]/i, 'a blank to fill in'],
  [/\{\{[^}]*\}\}/, 'an unfilled template slot'],
  [/\b(?:undefined|NaN|\[object Object\])\b/, 'a code error in the text'],
  [/\bas an ai\b|language model/i, 'AI wording'],
];

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript|svg)\b[\s\S]*?<\/\1>/gi, '');
const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = (s) => decode(strip(s).replace(/<[^>]*>/g, '\n')).replace(/[ \t]*\n\s*/g, '\n');

/** Everything wrong with one homeowner page: [{ kind, what }]. Pure, so the test can hand it a planted page. */
function checkPage(rel, html, footerBody) {
  const out = [];
  const add = (kind, what) => out.push({ kind, page: rel, what });
  const clean = strip(html);
  const visible = text(html);

  if (!BARE.has(rel)) {
    const nav = /<nav id="mainNav"[\s\S]*?<\/nav>/.exec(html);
    const top = /<header class="topbar"[\s\S]*?<\/header>/.exec(html);
    if (LOGO_ONLY.has(rel)) { if (!top) add('header', 'the logo-only header is missing'); }
    else if (!nav || !/<!-- nbd:partial nav-(?:standard|tool)\b/.test(html)) add('header', 'not the shared header');
    const head = (nav || top || [''])[0];
    const logoLink = /<a\b[^>]*class="(?:nav-)?logo"[\s\S]*?<\/a>/.exec(head);
    if (head && (!logoLink || !logoLink[0].includes(LOGO))) add('logo', 'the header has no logo picture, or a different one');
    if (logoLink && text(logoLink[0]).trim()) add('logo', `typed words beside the logo: "${text(logoLink[0]).trim().replace(/\n/g, ' ').slice(0, 40)}"`);

    const feet = html.match(/<footer\b[\s\S]*?<\/footer>/g) || [];
    if (feet.length !== 1) add('footer', `${feet.length} footers`);
    else if (footerBody !== undefined && footBody(feet[0]) !== footerBody) add('footer', 'not the shared footer');
    if (feet.length) {
      let after = html.slice(html.lastIndexOf('</footer>') + 9);
      after = after.replace(/<!-- nbd:partial mobile-cta[\s\S]*?<!-- \/nbd:partial mobile-cta -->/g, '')
        .replace(/<(?:a|button)\b[^>]*(?:back[- ]to[- ]top|scroll to top)[^>]*>[\s\S]*?<\/(?:a|button)>/gi, '')
        .replace(/<(div|section|dialog)\b[^>]*(?:role="dialog"|hidden|class="(?:stickybar|mobile-cta|lightbox|lb|modal)[^"]*")[\s\S]*/g, '');
      const words = text(after).trim();
      if (words) add('footer', `text under the footer: "${words.replace(/\n/g, ' ').slice(0, 50)}"`);
    }
  }

  const emoji = [...new Set((visible.match(EMOJI) || []).filter((c) => !PLAIN_MARKS.has(c)))];
  if (emoji.length) add('icons', `emoji used as icons: ${emoji.slice(0, 6).join(' ')}`);

  const fonts = new Set();
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/font-family\s*:\s*([^;}<]+)/gi)) {
    const f = m[1].replace(/&quot;/g, '"').replace(/!important/i, '').split(',').map((x) => x.trim().replace(/^["']+|["'\\]+$/g, '')).filter(Boolean);
    for (const x of f) if (!FONTS.test(x)) fonts.add(x);
  }
  if (fonts.size) add('fonts', `not a brand font: ${[...fonts].slice(0, 4).join(', ')}`);

  for (const [re, what] of PLACEHOLDER) { const m = re.exec(visible); if (m) add('placeholder', `${what}: "${m[0].slice(0, 40)}"`); }

  for (const m of clean.matchAll(/<a\b([^>]*)>/g)) {
    const h = /\bhref="([^"]*)"/.exec(m[1]);
    if (h && (h[1] === '' || /^javascript:/i.test(h[1]) || (h[1] === '#' && !/\b(?:data-|role=|id=)/.test(m[1])))) { add('links', `a link that goes nowhere: ${m[0].slice(0, 70)}`); break; }
  }
  // The two texting pages keep the address the texting carrier has on file (tests/terms-page, S9).
  if (!TEXTING.has(rel) && /\bjd@nobigdealwithjoedeal\.com/i.test(decode(html)) && !/zelle/i.test(visible)) add('contact', 'shows jd@ instead of info@');
  return out;
}

// NBD Pro: public pages carry the shared Pro menu and footer, the tools share one bar, and the sign-in screens (split
// screens with no menu) carry the same name mark. The dashboard, customer page and documents have their own shells.
const PRO_PUBLIC = ['index', 'pricing', 'sandbox', 'how-to', 'playbook', 'terms', 'blog/index', 'blog/ai-search-contractors-geo', 'blog/competition-crusher-contractor-marketing', 'blog/contractor-review-system', 'blog/contractor-seo-90-day-fix', 'blog/google-maps-contractor-ranking'];
const PRO_TOOLS = ['ai-tree', 'analytics', 'ask-joe', 'leaderboard', 'project-codex', 'understand'];
const PRO_MARK_ONLY = ['login', 'register', 'stripe-success'];
// Signed-in screens with their own header: they carry the name mark and nothing else of the shared chrome.
const PRO_APP = ['dashboard', 'customer', 'onboarding', 'ai-tool-finder', 'daily-success/index', 'vault'];

/** Everything wrong with one NBD Pro page. Pure, like checkPage. */
function checkProPage(rel, html, role) {
  const out = [];
  const add = (kind, what) => out.push({ kind, page: rel, what });
  if (!/href="\/pro\/css\/nbd-pro-chrome\.css/.test(html)) add('header', 'does not load the shared Pro header styles');
  if (role === 'public' && !/<!-- nbd:partial nav-pro /.test(html)) add('header', 'not the shared NBD Pro menu');
  if (role === 'public' && (!/<!-- nbd:partial footer-pro /.test(html) || (html.match(/<footer\b/g) || []).length !== 1)) add('footer', 'not the one shared NBD Pro footer');
  if (role === 'tool' && !/<!-- nbd:partial nav-pro-tools /.test(html)) add('header', 'not the shared tool bar');
  const marks = (html.match(/<(a|div) (?:href="[^"]*" )?class="(?:[\w-]+ )?nbdp\b[^>]*>[\s\S]*?<\/\1>/g) || []).map((m) => text(m).replace(/\s+/g, ' ').trim());
  if (!marks.length || marks.some((m) => m !== 'NBD PRO')) add('logo', 'the NBD Pro name mark is missing or different');
  // The app keeps a hidden older menu and a company seal that also read NBD, so there only the header's tile counts.
  const tile = role === 'app' ? /<div class="(?:logo-mark|brand-badge|logo-seal)">/ : />\s*NBD\s*<\/(?:div|span)>/;
  if (tile.test(strip(html))) add('logo', 'an old "NBD" tile beside the name');
  // The dashboard's and Daily Success's optional themes ship their own lettering.
  if (role !== 'app' && (/fonts\.googleapis\.com\/css2?\?[^"]*(?:Bebas|Montserrat)/.test(html) || /font-family:\s*'?(?:Bebas|Montserrat)/i.test(html))) add('fonts', 'homeowner lettering on a Pro page');
  return out;
}

/** The footer without its one optional line (town, or service and town). */
function footBody(f) { return f.replace(/\r/g, '').replace(/\n\s*<p class="nf-local">[\s\S]*?<\/p>/, '').trim(); }

function pages() {
  return walk(DOCS, []).map((f) => ({ f, rel: path.relative(DOCS, f).split(path.sep).join('/') }))
    .filter((p) => !SKIP.test(p.rel) && !NOT_PAGES.has(p.rel));
}

function run() {
  const problems = [];
  const dir = path.join(ROOT, 'site-src', 'partials');
  const bodies = new Map();
  for (const n of fs.readdirSync(dir).filter((x) => /^footer-(?!pro\.).*\.html$/.test(x))) bodies.set(n, footBody(fs.readFileSync(path.join(dir, n), 'utf8')));
  const want = bodies.get('footer-extended.html');
  for (const [n, b] of bodies) if (b !== want) problems.push({ kind: 'footer', page: 'site-src/partials/' + n, what: 'differs from footer-extended.html' });
  const list = pages();
  const outside = new Map();
  for (const p of list) {
    const html = fs.readFileSync(p.f, 'utf8');
    problems.push(...checkPage(p.rel, html, want));
  }
  for (const [names, role] of [[PRO_PUBLIC, 'public'], [PRO_TOOLS, 'tool'], [PRO_MARK_ONLY, 'mark'], [PRO_APP, 'app']]) {
    for (const n of names) { const rel = `pro/${n}.html`; problems.push(...checkProPage(rel, fs.readFileSync(path.join(DOCS, rel), 'utf8'), role)); }
  }
  // Outside links on every page, NBD Pro and the client sites included.
  for (const f of walk(DOCS, [])) {
    const rel = path.relative(DOCS, f).split(path.sep).join('/');
    for (const m of strip(fs.readFileSync(f, 'utf8')).matchAll(/<a\b[^>]*\bhref="(https?:\/\/[^"]+)"/g)) {
      const u = decode(m[1]);
      if (/^https?:\/\/(?:www\.)?nobigdealwithjoedeal\.com/.test(u)) continue;
      if (!outside.has(u)) outside.set(u, rel);
    }
  }
  // Newest blog post a visitor can read. The schedule is the POSTS array the blog page itself reads.
  const src = fs.readFileSync(path.join(DOCS, 'assets', 'js', 'inline', 'c00f1acac9.js'), 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  const live = [...src.matchAll(/^\s*published:\s*"(\d{4}-\d{2}-\d{2})"/gm)].map((m) => m[1]).filter((d) => d <= today).sort().pop();
  return { pages: list.length, proPages: PRO_PUBLIC.length + PRO_TOOLS.length + PRO_MARK_ONLY.length + PRO_APP.length, problems, outside, newestPost: live };
}

async function checkOutside(outside) {
  const dead = [], unsure = [], queue = [...outside];
  const one = async ([u, page]) => {
    for (let go = 0; go < 2; go++) {
      try {
        const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', accept: 'text/html,*/*' } });
        if (r.body) r.body.cancel().catch(() => {});
        if (r.status === 404 || r.status === 410) dead.push({ url: u, page, why: String(r.status) });
        else if (!r.ok) unsure.push({ url: u, page, why: String(r.status) });
        return;
      } catch (e) {
        const code = (e.cause && e.cause.code) || e.name;
        if (code === 'ENOTFOUND') { dead.push({ url: u, page, why: 'no such site' }); return; }
        if (go) unsure.push({ url: u, page, why: code });
      }
    }
  };
  await Promise.all(Array.from({ length: 24 }, async () => { while (queue.length) await one(queue.shift()); }));
  // Most names failing to resolve means this machine has no open internet, not that the sites are gone.
  const offline = dead.filter((d) => d.why === 'no such site').length > outside.size / 4;
  return offline ? { dead: [], unsure: [], offline: true } : { dead, unsure };
}

async function main() {
  const r = run();
  const links = process.argv.includes('--links') ? await checkOutside(r.outside) : null;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ pages: r.pages, proPages: r.proPages, newestPost: r.newestPost, problems: r.problems, outsideLinks: r.outside.size, ...(links || {}) }, null, 2));
  } else {
    const by = {};
    for (const p of r.problems) (by[p.kind] = by[p.kind] || []).push(p);
    console.log(`Site look: ${r.pages} homeowner pages and ${r.proPages} NBD Pro pages read. Newest blog post: ${r.newestPost}.`);
    for (const k of ['header', 'footer', 'logo', 'icons', 'fonts', 'placeholder', 'links', 'contact']) {
      const l = by[k] || [];
      console.log(`  ${l.length ? '✗' : '✓'} ${k}${l.length ? ': ' + l.length + ' to fix' : ''}`);
      for (const p of l.slice(0, 15)) console.log(`      ${p.page}: ${p.what}`);
      if (l.length > 15) console.log(`      …and ${l.length - 15} more`);
    }
    if (links && links.offline) console.log('  – outside links: this machine cannot reach other sites, so none were checked. The weekly link-check workflow does it.');
    else if (links) {
      console.log(`  ${links.dead.length ? '✗' : '✓'} outside links: ${r.outside.size} opened, ${links.dead.length} dead, ${links.unsure.length} could not confirm`);
      for (const d of links.dead) console.log(`      dead (${d.why}): ${d.url}  on ${d.page}`);
      for (const d of links.unsure) console.log(`      could not confirm (${d.why}): ${d.url}  on ${d.page}`);
    }
  }
  if (r.problems.length || (links && links.dead.length)) process.exitCode = 1;
}

module.exports = { checkPage, checkProPage, footBody, run, checkOutside };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(2); });

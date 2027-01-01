/**
 * tests/homeowner-claims-honesty-2026-10-05.test.js
 *
 * WHY THIS EXISTS
 * ────────────────
 * The 2026-10-05 homeowner-site honesty audit found public claims the
 * business and the code do not back up:
 *   - the Pledge page promised "Lifetime workmanship coverage" on EVERY
 *     estimate, while the CRM (docs/pro/js/estimate-config.js) writes 1 year
 *     on an Economy roof, 2-5 years on gutters and other installs, and 0-1
 *     year on repairs;
 *   - /storm-check and /storm-report predicted the claim ("You likely have a
 *     claimable loss", "Strong claim potential … exactly what insurers act
 *     on") and a blog FAQ said "insurance should cover it regardless of age".
 *     Jo: never promise an insurance outcome;
 *   - the NBD Guarantee page said the Pledge lasts "Forever" while the Pledge
 *     page itself says "as long as I'm in business";
 *   - "7 years" / "Seven years" / "7+ years" mixed across ~300 pages;
 *   - "Licensed & Insured" on ~200 pages, but Jo has no Ohio or Kentucky
 *     registration number to back "Licensed" (Jo, 2026-10-05: "Fully
 *     insured" instead);
 *   - llms.txt claimed "Founded: 2024", which is not true (Jo, 2026-10-05).
 *
 * Each pin checks the CORRECTED wording is present AND the false wording is
 * gone from the whole homeowner tree, so a revert, a partial revert, or a new
 * page copied from an old one all go red. Text is compared with HTML and JS
 * comments stripped, so a comment that merely quotes the old phrase can
 * neither satisfy a presence pin nor trip an absence pin.
 *
 * HOMEOWNER TREE = every .html/.js/.json/.txt/.xml file under docs/ except
 * the CRM and private trees (pro/, admin/, sites/, dev/) and vendored
 * libraries. Owned by other in-flight changes and skipped ONLY for the
 * "Licensed" and years pins (listed in PENDING_OWNER below; drop an entry
 * once its PR lands): the Roof Care Plan page, the nbd:partial
 * regions (partials PR) and llms-full.txt (regenerated at deploy from those
 * pages).
 *
 * 2026-10-06: the "Licensed" pin (section 5) no longer uses PENDING_OWNER —
 * #2203 fixed the partials and the SEO-audit PR fixed the homepage body and
 * regenerated llms-full.txt, so it reads the whole tree plus the partial and
 * generator sources. PENDING_OWNER now applies to the years pin only.
 *
 * Pure-Node, zero-dep. Run: node tests/homeowner-claims-honesty-2026-10-05.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; fails.push(label); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Comments out, so a pin reads only what ships to a visitor.
function stripComments(src, rel) {
  if (/\.js$/.test(rel)) {
    return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\'"])\/\/[^\n]*/g, '$1');
  }
  return src.replace(/<!--[\s\S]*?-->/g, ' ');
}
const PARTIAL = /<!-- nbd:partial ([\w-]+)[^>]*-->[\s\S]*?<!-- \/nbd:partial \1 -->/g;

const PENDING_OWNER = new Set([
  'services/roof-care-plan.html',
  'llms-full.txt',
]);

const FILES = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(DOCS, p).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (/^(pro|admin|sites|dev)$/.test(rel) || e.name === 'vendor' || e.name === 'node_modules') continue;
      walk(p);
    } else if (/\.(html|js|json|txt|xml)$/.test(e.name)) {
      const raw = fs.readFileSync(p, 'utf8');
      FILES.push({ rel, text: stripComments(raw, rel), own: stripComments(raw.replace(PARTIAL, ' '), rel) });
    }
  }
})(DOCS);

// [rel, matched text] for every hit of `re` (strict = whole tree; otherwise
// skip PENDING_OWNER files and partial regions).
function hits(re, strict) {
  const out = [];
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  for (const f of FILES) {
    if (!strict && PENDING_OWNER.has(f.rel)) continue;
    const t = strict ? f.text : f.own;
    let m; g.lastIndex = 0;
    while ((m = g.exec(t))) out.push(f.rel + ': ' + m[0]);
  }
  return out;
}
const show = (h) => h.slice(0, 5).map((x) => x.slice(0, 140)).join(' | ');

ok('walked a real homeowner tree (' + FILES.length + ' files)', FILES.length > 300);

// ── 1. Written labor warranty: in writing, no length printed ─────────
// 2026-12-21 (Joe, "Fix the site warranty"): marketing copy never prints a
// warranty length. The years below are history; the pins now read the
// approved line "manufacturer-backed warranty options, spelled out in your
// written estimate" instead (section 11 bans the lengths site-wide).
// 2026-10-06 (Jo's final warranty model): the site no longer calls any tier's
// labor warranty "lifetime". The written labor/workmanship warranty is by
// package, up to 20 years (Economy 1, Standard 5, Preferred 10, Elite 20);
// the Pledge is a separate promise; product warranties are the
// manufacturer's, per product/package. The old "code truth" pins against
// docs/pro/js/estimate-config.js were dropped here: that file still carries
// the older lifetime tiers and is the CRM's to update, not this page's.
console.log('\n1. written labor warranty terms on the Pledge page');
{
  const pledge = stripComments(read('docs/the-pledge/index.html'), 'x.html');
  ok('the Pledge page states the written labor warranty with no length', /your written labor warranty \(repairs and smaller jobs carry their own written terms\)/.test(pledge));
  ok('...and the manufacturer warranty per product/package', /the manufacturer warranty per product\/package on materials/.test(pledge));
  ok('...and no longer calls any roof tier lifetime', !/lifetime on our [^;)]+ roofs/i.test(pledge));
  const blanket = hits(/lifetime workmanship (coverage|warranty) on every (job|estimate|roof)|Every estimate spells out exactly what's covered and exactly what isn't\. Lifetime workmanship coverage/i, true);
  ok('no page promises lifetime workmanship on every job', blanket.length === 0, show(blanket));
}

// ── 2. Certifications ──────────────────────────────────────────────────
console.log('\n2. certifications: GAF Certified (System Plus), TAMKO Pro Gold, no OC cert, Hardie = membership');
{
  const ent = read('site-src/partials/schema-entity.html') + read('docs/about.html');
  ok('GAF Certified is claimed', /GAF Certified/.test(ent));
  ok('TAMKO Pro Gold is claimed', /TAMKO Pro Gold/.test(read('docs/about.html') + FILES.map((f) => f.rel.startsWith('services/') ? f.text : '').join('')));
  const me = hits(/[^.]{0,120}\bMaster Elite\b[^.]{0,120}/, true).filter((h) => !/requires|only|unless|isn|separate|not\b|n't|Silver Pledge|Golden Pledge/i.test(h));
  ok('no page claims GAF Master Elite (mentions only say it is required / not held)', me.length === 0, show(me));
  const oc = hits(/\b(I'm|I am|we're|we are|Joe is|NBD is|an?)\s+(an?\s+)?Owens Corning (Preferred|Platinum|certified|Certified)/i, true);
  ok('no page claims an Owens Corning certification', oc.length === 0, show(oc));
  const jh = hits(/James Hardie (Elite Preferred|Preferred Contractor|certified|Certified)/, true);
  ok('James Hardie is a membership (Alliance), never a certification', jh.length === 0, show(jh));
}

// ── 3. No insurance-outcome predictions anywhere under docs/ (not docs/pro) ─
console.log('\n3. no claim-outcome predictions');
{
  const bad = hits(/claimable loss|claim potential|insurers? act on|insurance should cover it regardless|full amount regardless of age|not a valid reason to deny|you have a valid claim\. Period/i, true);
  ok('no "claimable loss" / "claim potential" / "insurance should cover it regardless" anywhere', bad.length === 0, show(bad));
  const W = require(path.join(DOCS, 'pro', 'js', 'claim-wording-filter.js'));
  const ids = W.RULES.map((r) => r.id);
  ok('the public claim-wording gate carries the outcome rules', ids.includes('claim-outcome-prediction') && ids.includes('covers-regardless'));
  // 2026-11-25: /storm-check and /storm-report merged into /roof-check; one
  // verdict now covers both (the severe-storm case is its strong branch).
  const rc = stripComments(read('docs/assets/js/roof-check.js'), 'x.js');
  ok('/roof-check strong result recommends a Free Roof Check, not a claim', rc.includes("headline = 'Storm activity near you is worth a Free Roof Check.'"));
  // 2026-10-06 (Jo, #2233): "document anything claimable" predicted a claim
  // outcome (OH/KY wording rules). Neutral replacement pinned; the word is
  // banned anywhere in the page's shipped (comment-stripped) code.
  ok('/roof-check never says "claimable"', !/claimable/i.test(rc));
  ok('/roof-check middle verdict uses the neutral wording', rc.includes('Joe will get on the roof, document what he finds and tell you straight, so you can decide what to do next.'));
  const blog = read('docs/blog/my-roof-is-too-old-will-insurance-still-pay.html');
  // 2026-12-29 (J-114, Joe): the post is now "Repair or Replace an Older Roof?" and says nothing about coverage.
  ok('the old-roof post makes no coverage statement', !/depends on your policy|covered peril|\bACV\b|\bRCV\b|deductible/i.test(blog));
}

// ── 4. Years: one phrase ("7+ years"), no founding year ────────────────
console.log('\n4. years of experience + founding year');
{
  const bare = hits(/\b(?:7|[Ss]even) years (?:of|in) (?:prior )?(?:insurance )?restoration|Coming up on 7 years|\b(?:My|I have|with) 7 years\b/);
  ok('no bare "7 years" / "Seven years" experience line (it is "7+ years")', bare.length === 0, show(bare));
  const llms = read('docs/llms.txt');
  ok('llms.txt states 7+ years', (llms.match(/7\+ years/g) || []).length >= 3 && !/\b7 years\b/.test(llms));
  const founded = hits(/Founded:?\**\s*\d{4}|\bfounded (in|on) (19|20)\d\d\b|"foundingDate"|\bsince 202\d\b|\bestablished (in )?20\d\d\b/i, true)
    .filter((h) => !/^areas\/|towns\.json/.test(h) || /No Big Deal|NBD|Joe/.test(h));
  ok('no founding-year claim anywhere (llms.txt, JSON-LD, copy)', founded.length === 0, show(founded));
}

// ── 5. "Licensed": Jo has no OH/KY registration number ─────────────────
console.log('\n5. no "Licensed" claim (it is "Fully insured")');
{
  // A capital-L "Licensed" is a badge/label claim; the lowercase forms are
  // first-person claims. Advice ("pick anyone local, licensed …", "a licensed
  // public adjuster") passes.
  // STRICT since 2026-10-06 (#2203 + the SEO-audit PR): the whole tree —
  // partial regions, the homepage and llms-full.txt included. Nothing pending.
  const LIC_LABEL = /\bLicensed\b(?! under)/;
  const LIC_FIRST = /\b(?:we're|we are|I'm|I am|NBD is|Joe is|No Big Deal is|is)\s+(?:fully\s+)?licensed\b|\blicensed (?:roofing|roofer)\b|\bown licensed contractor\b|\bmy license\b|Kentucky licensing knowledge|\blicensed (?:and|&|&amp;) (?:fully )?insured\b/i; // the comma list ("pick anyone local, licensed, insured") is advice and passes
  const lic = hits(LIC_LABEL, true).concat(hits(LIC_FIRST, true));
  ok('no homeowner page claims a license (whole tree: partials, homepage, llms-full.txt)', lic.length === 0, show(lic));
  // The sources that stamp those pages can't bring it back either.
  const SRC = fs.readdirSync(path.join(ROOT, 'site-src', 'partials')).map((n) => 'site-src/partials/' + n)
    .concat(['scripts/build-town-pages.mjs', 'scripts/build-llms.mjs', 'scripts/build-projects.mjs', 'scripts/add-transparency-strip-services.js']);
  const srcHits = SRC.filter((rel) => { const t = stripComments(read(rel), rel.replace(/\.mjs$/, '.js')); return LIC_LABEL.test(t) || LIC_FIRST.test(t); });
  ok('no partial or page generator carries a "Licensed" claim', srcHits.length === 0, srcHits.join(', '));
  ok('the #org schema description says "Fully insured"', /"description": "[^"]*Fully insured[^"]*"/.test(read('site-src/partials/schema-entity.html')));
  const home = stripComments(read('docs/index.html'), 'x.html');
  ok('homepage FAQ asks "Are you insured and certified?" and answers "fully insured" (visible + JSON-LD)', (home.match(/Are you insured and certified\?/g) || []).length === 2 && (home.match(/No Big Deal is fully insured/g) || []).length === 2);
  ok('the replacement is in place (service-page transparency strip)', /Fully insured/i.test(read('docs/services/gutter-cleaning.html')));
  ok('the transparency-strip generator emits "Fully insured", not "Licensed"', /Fully insured/.test(read('scripts/add-transparency-strip-services.js')) && !/Licensed/.test(read('scripts/add-transparency-strip-services.js')));
}

// ── 6. The Pledge on the public site carries no time promise ─────────────
// 2026-11-14 (Joe, wave-3 review): "as long as you own the home" replaced
// "as long as I'm in business". 2026-12-21 (Joe: "Reword it", Lincoln J-049):
// the public site drops the duration too: no lifetime, "while you own" or
// "as long as" promise. It is still a promise, never "forever". (CRM paperwork
// keeps its own wording until the attorney review; see the warranty tests.)
console.log('\n6. Pledge carries no duration on the public site');
{
  const pledge = stripComments(read('docs/the-pledge/index.html'), 'x.html');
  // 2026-12-22 (Joe: "I'd use Lincoln's for the legal aspect"); 2026-12-25 (Joe: "Yes, all four") took Lincoln's tighter wording.
  ok('the Pledge page defines it with no duration', /NBD Pledge: Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate\./.test(pledge));
  // A manufacturer's own transfer term (Ply Gem siding: "defects, fade and hail for as long as you own the home") is not the Pledge.
  const owns = hits(/(?<!hail for |hail )(?:for )?as long as you own (?:the|this|your) (?:home|house)|while you own the home/i);
  ok('no public page ties the Pledge to "as long as you own the home"', owns.length === 0, show(owns));
  const inBusiness = hits(/as long as (I['’]m|I am|he is|he&rsquo;s|I&rsquo;m) (still )?in business|while (I['’]m|I&rsquo;m) in business/i);
  ok('no page ties the Pledge to "as long as I\'m in business"', inBusiness.length === 0, show(inBusiness));
  const forever = hits(/✓ Forever|reactive, forever|applies forever|free, forever|backed personally, forever|anytime, forever|Layer 2 · Forever|come back forever|honest answer forever/i);
  ok('no page says the Pledge lasts "forever"', forever.length === 0, show(forever));
  const g = stripComments(read('docs/services/the-nbd-guarantee/index.html'), 'x.html');
  ok('the Guarantee table says "On every job" in all three tiers', (g.match(/✓ On every job/g) || []).length === 3);
}

// ── 7. Pledge FAQ: JSON-LD questions = the visible questions ───────────
console.log('\n7. Pledge FAQ JSON-LD question text = visible text');
{
  const src = read('docs/the-pledge/index.html');
  const ld = [...src.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((j) => j['@type'] === 'FAQPage');
  const visible = [...src.matchAll(/<summary class="faq-q">([\s\S]*?)<\/summary>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim());
  const names = ld ? ld.mainEntity.map((q) => q.name) : [];
  const missing = names.filter((n) => !visible.includes(n));
  ok('every FAQPage question is a visible question, word for word', names.length >= 5 && missing.length === 0, missing.join(' | '));
}

// ── 8. Smaller items ───────────────────────────────────────────────────
console.log('\n8. financing, retired orange');
{
  const fin = hits(/several financing options/i, true);
  ok('no "several financing options" (financing is one marketplace, Acorn)', fin.length === 0, show(fin));
  ok('the Milford FAQ names Acorn Finance', /Financing is available through Acorn Finance/.test(read('docs/services/roof-replacement-milford-oh.html')));
  ok('roof-check.js uses no retired orange', !/#e8720c|#f08030/i.test(stripComments(read('docs/assets/js/roof-check.js'), 'x.js')));
}

// ── 9. "24-hour" means a 24-hour REPLY (what /roof-health-report promises) ────────
// The nav label lives in site-src/partials/ (another PR); this pins the
// /roof-health-report promise and the /free-tools card body copy only.
console.log('\n9. 24-hour promise = reply within 24 hours');
{
  const inspect = stripComments(read('docs/roof-health-report.html'), 'x.html');
  ok('/roof-health-report promises a reply within 24 hours', /within 24 (hours|hrs)/i.test(inspect));
  const tools = stripComments(read('docs/free-tools/index.html').replace(PARTIAL, ' '), 'x.html');
  const card = (/<a href="\/roof-health-report" class="tool-card"[\s\S]*?<\/a>/.exec(tools) || [''])[0];
  ok('/free-tools inspection card exists', card.length > 0);
  ok('...and promises a reply within 24 hrs, not a 24-hour inspection', /reply within 24 hrs/.test(card) && /replies within 24 hours/.test(card) && !/24-H(ou)?r Inspection|inspection[^.<]{0,30}within 24 hours/i.test(card));
  ok('/roof-health-report carries the shared footer, whose copy is light on navy (>= 75% white)', (K.parseTags(inspect).$('footer') || { attrs: {} }).attrs.class === 'nf'
    && Number(K.cssRule(K.read('docs/assets/css/nbd-footer.css'), 'footer.nf .nf-bottom p').color.replace(/^.*,|\).*$/g, '')) >= 0.75);
}

// ── 10. No promise about what the carrier pays or approves (2026-10-06) ─
// The Mason hail hero said "how to make sure your carrier pays what your
// Mason roof actually needs"; ~25 hail/storm/area pages sold the same result
// in other words ("what adjusters need to approve a complete scope",
// "Documentation is what gets a claim approved", "the threshold for full
// replacement under most policies", "build claims"). Jo: Joe inspects,
// photographs, documents and writes the estimate; what a claim pays is the
// insurer's call. The neutral line is "so you have clear photos and an
// itemized estimate to share with your insurer". Homeowner QUESTIONS ("How
// long does it take to get a claim approved?") and conditionals ("insurance
// covers the rest when a claim is approved") still pass.
console.log('\n10. no carrier-pays / claim-approval promises');
{
  const OUTCOME = new RegExp([
    /\b(make sure|ensure|so that)\b[^.;!?<]{0,40}\b(carriers?|insurers?|insurance|adjusters?)\b[^.;!?<]{0,30}\b(pays?|covers?|approves?)\b/,
    /\b(need|needs|require|requires)\b[^.;!?<]{0,25}\bto (approve|pay out)\b/,
    /\bgets? (a |the |your )?claims? approved\b(?!\s+in\b)/, // "get a claim approved in Ohio?" is the blog's question
    /\bgetting the claim paid\b/,
    /\bsupports? (the )?full replacement\b/,
    /\bthreshold (that triggers|for) full replacement\b/,
    /\bqualify as insurance work\b|\bstorm damage that qualifies for a claim\b|\boften qualifies for a claim\b/,
    /\bapproved at full value\b|\bpay out a legitimate claim in full\b/,
    /\bdifference between a partial and full approval\b/,
    /\binsurance companies take damage seriously and will pay\b/,
    /\bbuild claims\b/,
  ].map((r) => r.source).join('|'), 'i');
  const promise = hits(OUTCOME, true);
  ok('no homeowner page promises what the carrier pays or approves (whole tree)', promise.length === 0, show(promise));
  const SRC = ['scripts/merge-hail-claim-content.js', 'scripts/build-town-pages.mjs', 'site-src/data/towns.json']
    .concat(fs.readdirSync(path.join(ROOT, 'site-src', 'partials')).map((n) => 'site-src/partials/' + n));
  const srcHits = SRC.filter((rel) => OUTCOME.test(stripComments(read(rel), rel.replace(/\.mjs$/, '.js'))));
  ok('no partial, town data or page generator carries one either', srcHits.length === 0, srcHits.join(', '));
  // 2026-11-26: the Mason hail page was merged into storm-damage-mason-oh (GSC content merge).
  const mason = stripComments(read('docs/services/storm-damage-mason-oh.html'), 'x.html');
  ok('the Mason hail & storm page uses the neutral documentation line', /how to document every strike, so you have clear photos and an itemized estimate\./.test(mason));
  // 2026-12-29 (J-114, Joe): "to share with your insurer" came off the storm pages, so both forms count. A few pages dropped the
  // whole answer where the question was about coverage (15 files).
  const neutral = FILES.filter((f) => /so you have clear photos and an itemized estimate/.test(f.text)).length;
  // 2026-11-26: 18 after the hail-damage-<town> pages were folded into their storm twins (one file per town now carries both).
  ok('the neutral line replaced the promises across the hail/storm/area pages (>= 15 files)', neutral >= 15, String(neutral));
}

// ── 11. Jo's final warranty model (2026-10-06) ─────────────────────────
// The NBD Pledge line (Joe, 2026-12-25): "NBD Pledge:
// Written workmanship warranty and the manufacturer material warranty for your package, spelled
// out clearly in your estimate." It is never called a
// lifetime (workmanship) warranty. The written labor warranty is by package,
// up to 20 years. Manufacturer/product warranties are stated separately and
// are never called "lifetime". #2204/#2205/#2248/#2250 dropped the Pledge
// from trust rows, town pages and meta descriptions; these pins put it back
// and keep it there. Text is read with comments stripped AND with tags
// replaced by a space, so a split like "Lifetime</div><div>Shingle Warranty"
// still trips the ban.
console.log('\n11. Pledge promise, written labor warranty, no "lifetime" warranty');
{
  const PROMISE = "NBD Pledge: Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.";
  const untag = (t) => t.replace(/<[^>]+>/g, ' ').replace(/&rsquo;|&#8217;|’/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  // "lifetime" glued to a warranty word, with any product qualifiers between.
  const LIFETIME_WARRANTY = [
    /\blifetime[\s-]+(?:(?:limited|material|manufacturer|shingle|functionality|workmanship|labor|product|designer)[\s-]+)*(?:warrant\w*|coverage|guarantee)/i,
    /\blimited[\s-]+lifetime\b/i,
    /\blifetime[\s-]+(?:limited|functionality|workmanship)\b/i,
    /\bwarrant(?:y|ies)\s*:?\s*lifetime\b/i,
    /\bLIFETIME\s+Labor\b/i,
  ];
  const textOf = (raw, rel) => { const t = stripComments(raw, rel); return [t, untag(t)]; };
  const scan = (rel, raw) => {
    const out = [];
    for (const t of textOf(raw, rel)) for (const re of LIFETIME_WARRANTY) { const m = re.exec(t); if (m) out.push(rel + ': ' + t.slice(Math.max(0, m.index - 40), m.index + 60)); }
    return out;
  };
  // Whole homeowner tree (partial regions, homepage and llms-full.txt included)
  // plus the sources and generators that stamp those pages.
  const SRC = fs.readdirSync(path.join(ROOT, 'site-src', 'partials')).map((n) => 'site-src/partials/' + n)
    .concat(['site-src/data/towns.json', 'scripts/build-town-pages.mjs', 'scripts/build-llms.mjs', 'scripts/build-projects.mjs']);
  const bad = [];
  for (const f of FILES) bad.push(...scan(f.rel, fs.readFileSync(path.join(DOCS, f.rel), 'utf8')));
  for (const rel of SRC) bad.push(...scan(rel, read(rel)));
  ok('no "lifetime warranty" / "lifetime workmanship" / lifetime product warranty anywhere on the homeowner site or its sources', bad.length === 0, show([...new Set(bad)]));

  // The Pledge is a promise, not workmanship coverage.
  const asCoverage = hits(/(?:NBD |The )?Pledge on (?:my |all )?(?:installation )?workmanship|workmanship is covered (?:separately )?by (?:<a [^>]*>)?The Pledge/i, true);
  ok('the Pledge is never described as the workmanship coverage', asCoverage.length === 0, show(asCoverage));

  // The promise wording, word for word, where the Pledge is defined.
  const vis = (rel) => untag(stripComments(read(rel).replace(PARTIAL, ' '), rel));
  for (const rel of ['docs/the-pledge/index.html', 'docs/services/roof-replacement.html', 'docs/services/gutter-replacement.html', 'docs/services/siding-replacement.html']) {
    ok(rel.replace('docs/', '') + ' states the Pledge promise word for word', vis(rel).includes(PROMISE));
  }
  // Repair pages: not every repair gets a written warranty, so no page pairs the Pledge warranty line with the repair terms.
  const paired = hits(/Written workmanship warranty and the manufacturer material warranty for your package[^<]{0,200}(?:Not every repair gets one|Repairs carry a written labor warranty)|(?:Not every repair gets one|Repairs carry a written labor warranty)[^<]{0,200}(?:a )?written workmanship warranty and the manufacturer material warranty for your package/i);
  ok('no page pairs the Pledge warranty line with "not every repair gets one"', paired.length === 0, show(paired));
  // The Pledge appears on the roofing, gutters and siding pages (page body, not just nav/footer partials).
  for (const rel of ['docs/services/roof-replacement.html', 'docs/services/roof-repair.html', 'docs/services/gutter-replacement.html', 'docs/services/siding-replacement.html', 'docs/services/siding-repair.html', 'docs/services/wood-siding-repair.html']) {
    ok(rel.replace('docs/', '') + ' names the NBD Pledge in its own body', /\b(?:NBD|The) Pledge\b/.test(vis(rel)));
  }
  // Where warranty terms are discussed: the written labor warranty, spelled
  // out in the written estimate (2026-12-21: no length in marketing copy).
  for (const rel of ['docs/the-pledge/index.html', 'docs/services/the-nbd-guarantee/index.html', 'docs/services/roof-replacement.html', 'docs/llms.txt']) {
    ok(rel.replace('docs/', '') + ' says the written labor warranty is spelled out in the written estimate', /written labor warranty[^.]{0,120}spelled out in (?:your|the) written estimate|Written workmanship warranty[^.]{0,120}spelled out clearly in your estimate/i.test(vis(rel)));
  }
  // 2026-12-21 (Joe): no NBD labor/workmanship warranty length anywhere on the
  // homeowner site. Manufacturer program terms (GAF, TAMKO) are
  // covered by the next check.
  const LABOR_LENGTH = /(?:labor|workmanship) warranty[^.|]{0,60}?\b(?:\d+|one|two|five|ten|twenty)[- ]?(?:years?|yrs?)\b|\b(?:\d+|one|two|five|ten|twenty)[- ]?(?:years?|yrs?) (?:written )?labor warranty|up to 20 ?(?:years|yrs?)\b[^.]{0,30}(?:labor|by package)|5, 10 or 20 years/i;
  const LENGTH_SKIP = new Set(['llms-full.txt']); // the card came in 2026-12-22 (Lincoln F2-F4)
  const lengths = [];
  for (const f of FILES) {
    if (LENGTH_SKIP.has(f.rel)) continue;
    const u = untag(f.own); const m = LABOR_LENGTH.exec(u);
    if (m) lengths.push(f.rel + ': ' + u.slice(Math.max(0, m.index - 30), m.index + m[0].length + 20));
  }
  ok('no page prints a length for NBD\'s own labor warranty', lengths.length === 0, show(lengths));
  // 2026-12-21 (Joe: "Yes"): manufacturer warranty lengths come off too (GAF,
  // TAMKO HailGuard/ProShield, StainGuard, WindProven, Pivot boot, OC, Atlas,
  // siding makers). A roof's age or a product's lifespan is not a warranty term.
  const MAKER_LENGTH = /\b\d+(?:[–-]\d+)?[- ]?(?:years?|yrs?)\b[^.|]{0,40}(?:warrant|Full Start|hail (?:term|coverage)|material coverage|transferab|algae)|(?:warrant\w*|Full Start|StainGuard[^.|]{0,20}|WindProven[^.|]{0,40})[^.|]{0,25}?\b\d+[- ]?(?:years?|yrs?)\b/i;
  const makerLengths = [];
  for (const f of FILES) {
    if (LENGTH_SKIP.has(f.rel)) continue;
    const u = untag(f.own.replace(/<[^>]+>/g, " | ")); const m = MAKER_LENGTH.exec(u); // cells stay apart
    if (m) makerLengths.push(f.rel + ': ' + u.slice(Math.max(0, m.index - 30), m.index + m[0].length + 20));
  }
  ok('no page prints a manufacturer warranty length', makerLengths.length === 0, show(makerLengths));
  // 2026-10-15 (Joe, wording decision 5) gave gutter, siding and repair pages
  // their own trade's years; 2026-12-21 (Joe) took every length off. Each page
  // still states its own written labor warranty, with no number.
  const TRADE_TERMS = {
    'docs/services/gutter-replacement.html': [/Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate\./, /Written labor warranty, spelled out in your written estimate; manufacturer warranty per product/],
    'docs/services/siding-replacement.html': [/Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate\./, /Written labor warranty by package, spelled out in your written estimate; manufacturer warranty per product/],
    'docs/services/roof-repair.html': [/repairs carry a written labor warranty when it's written on your invoice\./i],
    'docs/services/siding-repair.html': [/repairs carry a written labor warranty when it's written on your invoice\./i],
  };
  for (const [rel, res] of Object.entries(TRADE_TERMS)) {
    const t = vis(rel);
    ok(rel.replace('docs/', '') + ' states its own written labor warranty, no length', res.every((re) => re.test(t)));
    ok(rel.replace('docs/', '') + ' no longer borrows the roof tiers\' "5, 10 or 20" / "up to 20 years"', !/5, 10 or 20 years|up to 20 years/i.test(t));
  }
  // Restored by this PR after #2204 / #2248 / #2250 dropped them.
  for (const s of ['hail-damage-insurance-claim', 'roof-cleaning-soft-wash', 'roof-inspection']) {
    ok(s + ': the hero proof row carries "Backed by the NBD Pledge"', /<ul class="svc-proof">[^\n]*<li>Backed by the NBD Pledge<\/li><\/ul>/.test(read('docs/services/' + s + '.html')));
  }
  for (const t of ['batavia', 'loveland', 'mason', 'west-chester']) {
    const src = read('docs/services/roof-replacement-' + t + '-oh.html');
    ok('roof-replacement-' + t + ': included list + schema carry the Pledge', /<strong>The NBD Pledge\.<\/strong> Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate\./.test(src) && /"description": "Roof replacement in [^"]*Backed by the NBD Pledge\."/.test(src));
  }
  // 2026-11-26: the hail-damage-<town> pages were merged into their storm twins (GSC content merge); storm-damage-maineville takes hail-damage-maineville's slot.
  const TOWNS = ['storm-damage-maineville',
    'storm-damage-batavia', 'storm-damage-cincinnati', 'storm-damage-fayetteville', 'storm-damage-loveland', 'storm-damage-mason', 'storm-damage-west-chester'];
  const noMeta = TOWNS.filter((t) => { const m = /<meta name="description" content="([^"]*)"/.exec(read('docs/services/' + t + '-oh.html')); return !m || !/NBD Pledge/.test(m[1]) || m[1].length > 160; });
  ok('hail/storm town pages: meta description names the NBD Pledge (<= 160 chars)', noMeta.length === 0, noMeta.join(', '));
}

// ── 12. Crews are independent subcontractors (Joe, 2026-11-14) ─────────
// "my crew"/"our crew" reads as Joe's own employees. The CRM's house rule:
// crews are independent subcontractors; never "in-house crews".
console.log('\n12. Crew wording fits independent subcontractors');
{
  const crew = hits(/\b(my|our) crews?\b|\bin-house crews?\b/i);
  ok('no "my crew" / "our crew" / "in-house crew" on homeowner pages', crew.length === 0, show(crew));
}

// ── 13. Claim slips found in the 2026-11-14 review ─────────────────────
console.log('\n13. Claim slips (2026-11-14 review)');
{
  const years = hits(/\b(1[0-9]|[2-9][0-9])\+? years (of )?roofing/i);
  ok('no "20+ years roofing"-style claim (the rule is "7+ years")', years.length === 0, show(years));
  const adjusters = hits(/meets adjusters on every claim/i);
  ok('no "Meets adjusters on every claim"', adjusters.length === 0, show(adjusters));
  const stars = hits(/5(-star|★)[\s\S]{0,60}?Google Rated/i);
  ok('no hard-coded "5-star Google Rated"', stars.length === 0, show(stars));
}

// ── 14. Claim-outcome near-misses: describe what Joe documents ─────────
console.log('\n14. No wording about what the insurer decides');
{
  const outcome = hits(/can change the outcome|how Joe accelerates|approved claim[^.<]{0,40}in about two weeks/i);
  ok('no "change the outcome" / "accelerates" / "approved in two weeks" wording', outcome.length === 0, show(outcome));
}

// ── 15. AI-written notes are labelled (2026-11-14) ─────────────────────
// /storm-check and /roof-score print a model-written first-person note; like
// /estimate, the box must say it is AI-drafted and Joe hasn't seen the roof.
console.log('\n15. AI-written notes say they are AI-drafted');
// (2026-11-15, source-pin ratchet) parsed: the note box is found by its class
// and its own text is read, so a label moved outside the box does not pass.
for (const page of ['roof-check.html', 'estimate.html']) {
  const doc = K.parseTags(read('docs/' + page));
  const box = doc.$('.rc-take') || doc.$('.joes-take');
  const words = box ? box.text.replace(/&#8217;|&rsquo;/g, '’') : '';
  ok(page + ': the AI note box says "AI-drafted" and that Joe hasn\'t seen the roof',
    !!box && words.includes('AI-drafted') && /hasn['’]t seen your roof/.test(words), words.slice(0, 160));
}

// ── 16. The TAMKO warranty Pro Gold can register (2026-12-28) ──────────
// tamko.com/strong lists TAMKO Shield for Pro Gold; ProShield starts at Pro
// Platinum. NBD is Pro Gold (credentials.json), so a homeowner page offers
// TAMKO Shield. The footers' trademark notice may still name ProShield.
console.log('\n16. TAMKO warranty name fits the Pro Gold level');
{
  const TM_NOTICE = /TAMKO®[^.]{0,80}?ProShield[^.]{0,80}?are trademarks/g;
  const bad = [];
  for (const f of FILES) {
    const t = f.own.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&reg;/g, '®').replace(/&trade;/g, '™').replace(TM_NOTICE, '');
    const at = t.search(/ProShield/i);
    if (at !== -1) bad.push(f.rel + ': ' + t.slice(Math.max(0, at - 40), at + 50));
  }
  ok('no homeowner page offers ProShield', bad.length === 0, show(bad));
  const creds = JSON.parse(read('docs/assets/data/credentials.json'));
  const gold = (creds.credentials || creds).find((c) => c.id === 'tamko-pro-gold');
  ok('the Pro Gold credential offers TAMKO Shield', !!gold && gold.summary.includes('TAMKO Shield'), gold && gold.summary);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('\nFailures:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }

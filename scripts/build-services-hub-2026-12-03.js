#!/usr/bin/env node
/**
 * build-services-hub-2026-12-03.js: one-time builder for docs/services/index.html
 * (the /services hub, site power session 2026-12-03). The nav's "Services" and
 * every breadcrumb's "Services" pointed at /#services, a homepage section, so
 * the service pages had no hub. This copies the /areas hub's shell (head CSS,
 * partial markers, footer) and swaps in a grouped list of every plain service
 * page. Partials are left for apply-partials.js to fill; page dates for
 * stamp-page-dates.mjs.
 *
 * Usage: node scripts/build-services-hub-2026-12-03.js [--write]
 * Without --write it prints what it would write and writes nothing.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'docs', 'areas', 'index.html');
const OUT = path.join(ROOT, 'docs', 'services', 'index.html');
const ORIGIN = 'https://nobigdealwithjoedeal.com';

const GROUPS = [
  ['Roofing', [
    ['roof-repair', 'Roof Repair'], ['roof-replacement', 'Roof Replacement'], ['roof-leak-repair', 'Roof Leak Repair'],
    ['roof-leaking-around-chimney', 'Leaks Around a Chimney'], ['flashing-repair', 'Chimney &amp; Skylight Flashing'],
    ['skylight-repair-replacement', 'Skylight Repair &amp; Replacement'], ['metal-and-low-slope-roofing', 'Metal &amp; Flat Roofing'],
    ['commercial-roofing', 'Commercial Roofing'], ['shed-roof-replacement', 'Shed, Garage &amp; Barn Roofs'],
    ['attic-ventilation', 'Attic Ventilation'], ['roof-cleaning-soft-wash', 'Roof Cleaning &amp; Soft Wash'],
    ['roof-care-plan', 'Roof Care Plan'],
  ]],
  ['Storms, Leaks &amp; Inspections', [
    ['roof-inspection', 'Roof Inspection'], ['hail-damage-insurance-claim', 'Hail Damage &amp; Claim Photos'],
    ['storm-damage', 'Storm Damage Repair'], ['emergency-roof-tarping', 'Emergency Roof Tarping'],
    ['real-estate-roof-inspection', 'Inspections for Buyers &amp; Sellers'], ['fire-water-smoke-damage', 'Fire, Water &amp; Smoke Damage'],
  ]],
  ['Siding, Gutters &amp; Interior', [
    ['siding-repair', 'Siding Repair'], ['siding-replacement', 'Siding Replacement'], ['wood-siding-repair', 'Wood Siding Repair'],
    ['soffit-fascia-repair', 'Soffit &amp; Fascia Repair'], ['gutter-replacement', 'Gutter Replacement'],
    ['gutter-guards', 'Gutter Guards'], ['gutter-cleaning', 'Gutter Cleaning'], ['interior-repair', 'Ceiling &amp; Drywall Repair'],
  ]],
  ['How I Build a Roof', [
    ['the-nbd-guarantee', 'The NBD Guarantee Tiers'], ['the-nbd-build', 'The NBD Build'], ['gaf-timberline', 'GAF Timberline Shingles'],
    ['tamko-impact-resistant-shingles', 'TAMKO Impact-Resistant Shingles'], ['ice-and-water-shield', 'Ice &amp; Water Shield'],
    ['drip-edge-and-starter-strip', 'Drip Edge &amp; Starter Strip'], ['gaf-pivot-boot', 'GAF Pivot Pipe Boots'],
    ['lumanail', 'LumaNail Roofing Nails'], ['roofivent', 'Roofivent'], ['financing', 'Financing'],
  ]],
  ['Before You Hire Anyone', [
    ['how-old-is-my-roof', 'How Old Is My Roof?'], ['roof-price-factors', 'What Sets a Roof&rsquo;s Price'],
    ['roof-warranty-explained', 'Roof Warranties Explained'], ['roof-install-day', 'What Install Day Looks Like'],
  ]],
];

const TITLE = 'Services | No Big Deal Home Solutions';
const DESC = 'Every roofing, storm, siding, gutter and interior repair service from Joe Deal, owner of No Big Deal, for Greater Cincinnati, NKY and the Lexington area.';
const ICON = '<svg viewBox="0 0 24 24"><path d="M3 11 L12 4 L21 11"/><path d="M5 10 V20 H19 V10"/></svg>';

function exists(slug) {
  const d = path.join(ROOT, 'docs', 'services');
  return fs.existsSync(path.join(d, slug + '.html')) || fs.existsSync(path.join(d, slug, 'index.html'));
}

function build() {
  let s = fs.readFileSync(SRC, 'utf8');
  const crlf = s.includes('\r\n');
  s = s.replace(/\r\n/g, '\n');
  const one = (re, val, label) => {
    const n = (s.match(re) || []).length;
    if (n !== 1) throw new Error(label + ': expected 1 match, got ' + n);
    s = s.replace(re, val);
  };
  for (const [, items] of GROUPS) for (const [slug] of items) if (!exists(slug)) throw new Error('no service page: ' + slug);

  one(/<title>[^<]*<\/title>/, '<title>' + TITLE + '</title>', 'title');
  one(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + DESC + '">', 'description');
  one(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + ORIGIN + '/services">', 'canonical');
  one(/<meta property="og:title" content="[^"]*">/, '<meta property="og:title" content="' + TITLE + '">', 'og:title');
  one(/<meta property="og:description" content="[^"]*">/, '<meta property="og:description" content="' + DESC + '">', 'og:description');
  one(/<meta property="og:url" content="[^"]*">/, '<meta property="og:url" content="' + ORIGIN + '/services">', 'og:url');
  one(/<meta name="twitter:title" content="[^"]*">/, '<meta name="twitter:title" content="' + TITLE + '">', 'twitter:title');
  one(/<meta name="twitter:description" content="[^"]*">/, '<meta name="twitter:description" content="' + DESC + '">', 'twitter:description');

  // Page-own JSON-LD: breadcrumb + the list of services. The updated-schema
  // region is stamp-page-dates.mjs's; drop the areas copy so it restamps ours.
  one(/<!-- nbd:updated-schema -->[\s\S]*?<!-- \/nbd:updated-schema -->\n?/, '', 'updated-schema');
  const all = GROUPS.flatMap(([, items]) => items);
  const ld = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN + '/' },
      { '@type': 'ListItem', position: 2, name: 'Services', item: ORIGIN + '/services' }] },
    { '@context': 'https://schema.org', '@type': 'ItemList', name: 'Services', itemListElement: all.map(([slug, name], i) => (
      { '@type': 'ListItem', position: i + 1, name: name.replace(/&amp;/g, '&').replace(/&rsquo;/g, '’'), url: ORIGIN + '/services/' + slug })) },
  ];
  one(/<link rel="stylesheet" href="\/assets\/css\/nbd-nav.css">\n/, '<link rel="stylesheet" href="/assets/css/nbd-nav.css">\n'
    + ld.map((o) => '<script type="application/ld+json">' + JSON.stringify(o) + '</script>\n').join(''), 'ld anchor');

  one(/<div class="breadcrumb">[\s\S]*?<\/div>/, '<div class="breadcrumb">\n  <a href="/">Home</a><span>›</span>Services\n</div>', 'breadcrumb');

  const hero = '<section class="hero">\n  <div class="hero-inner">\n'
    + '    <div class="hero-badge">Roofing, Siding, Gutters &amp; Storm Work</div>\n'
    + '    <h1>Everything I <span>Fix.</span></h1>\n'
    + '    <p class="lede">Every service I offer, in one place. Pick the one that matches what you&rsquo;re seeing at your house. Each page explains how I do the work, what it costs to get started, and what you get in writing. Not sure which one fits? A free inspection sorts it out.</p>\n'
    + '  </div>\n</section>';
  one(/<section class="hero">[\s\S]*?<\/section>/, hero, 'hero');

  const blocks = GROUPS.map(([label, items]) => '      <div class="state-block">\n'
    + '        <div class="state-head">\n          <h3 class="state-label">' + label + '</h3>\n'
    + '          <div class="state-count">' + items.length + ' pages</div>\n        </div>\n'
    + '        <div class="city-grid">\n'
    + items.map(([slug, name]) => '          <a href="/services/' + slug + '" class="city-tile">' + ICON + name + '</a>').join('\n')
    + '\n        </div>\n      </div>').join('\n');
  const list = '<section class="section">\n  <div class="section-inner">\n    <div class="section-header">\n'
    + '      <div class="eyebrow">All Services</div>\n      <h2 class="sec-title">What I <span>Do</span></h2>\n'
    + '      <p class="sec-desc">Owner on every job: I get on every roof myself and you deal with me from start to finish. Looking for your town instead? See <a href="/areas" style="color:#A14A22;text-decoration:underline">the areas I serve</a>.</p>\n'
    + '    </div>\n\n    <div class="states">\n' + blocks + '\n    </div>\n  </div>\n</section>';
  // The city lists and the "Every city. Every service." strip both go.
  one(/<section class="section">[\s\S]*?\n<\/div>(?=\n\n<section class="cta">)/, list, 'list section');

  one(/<h2>Don't See <span style="color:#BD5728">Your City\?<\/span><\/h2>\n  <p>[^<]*<\/p>/,
    '<h2>Not Sure <span style="color:#BD5728">What You Need?</span></h2>\n  <p>That&rsquo;s what the free inspection is for. I look, take photos, and tell you straight what needs fixing now, what can wait, and what doesn&rsquo;t need anything.</p>', 'cta copy');
  one(/<a href="\/estimate" class="btn-ghost">\n\s*<svg class="btn-ico"[^\n]*\n\s*Instant Estimate\n\s*<\/a>/,
    '<a href="/roof-health-report" class="btn-ghost">\n      Book a free inspection\n    </a>', 'cta ghost');
  one(/<!-- nbd:updated -->[\s\S]*?<!-- \/nbd:updated -->\n?/, '', 'updated');

  return crlf ? s.replace(/\n/g, '\r\n') : s;
}

const out = build();
if (process.argv.includes('--write')) {
  fs.writeFileSync(OUT, out);
  console.log('Wrote ' + path.relative(ROOT, OUT) + ' (' + out.length + ' bytes).');
} else {
  console.log('DRY-RUN: would write ' + path.relative(ROOT, OUT) + ' (' + out.length + ' bytes). Re-run with --write.');
}

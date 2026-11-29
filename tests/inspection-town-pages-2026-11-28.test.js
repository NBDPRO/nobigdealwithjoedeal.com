#!/usr/bin/env node
/**
 * inspection-town-pages-2026-11-28 — the eight roof-inspection town pages added
 * 2026-11-28 (Anderson Township, Blue Ash, Fairfield, Lebanon, Covington,
 * Erlanger, Florence, Fort Mitchell) and the `<!-- town-pages: no-permits -->`
 * opt-out that scripts/build-town-pages.mjs honours for them.
 *
 * The brief: no permit claims on these pages (the KY permit wording had just
 * been corrected in #3343/#3346). Checks the STAMPED pages, which is what ships:
 *   1. each page carries the flag and no "permit" anywhere in its text, the
 *      generated regions included;
 *   2. positive control: an unflagged inspection page (Mason) still has its
 *      permit card and permit FAQ, so check 1 can fail;
 *   3. the FAQPage JSON-LD lists exactly the visible questions, in order, with
 *      the visible answer text;
 *   4. each page is linked from its /areas page and the roof-inspection hub,
 *      and links to the same town's roof-repair page (inspection and repair
 *      stay separate pages, cross-linked).
 */
'use strict';
const { read, parseTags, suite } = require('./lib/src-kit');

const s = suite('inspection town pages (2026-11-28)');
const SLUGS = ['anderson-township-oh', 'blue-ash-oh', 'fairfield-oh', 'lebanon-oh', 'covington-ky', 'erlanger-ky', 'florence-ky', 'fort-mitchell-ky'];
const FLAG = '<!-- town-pages: no-permits -->';
const norm = (x) => String(x).replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '’').replace(/\s+/g, ' ').trim();
// Page text without the shared schema-entity partial (sitewide, not page copy).
const pageText = (html) => html.replace(/<!-- nbd:partial schema-entity -->[\s\S]*?<!-- \/nbd:partial schema-entity -->/, '').replace(FLAG, '');

function faq(html) {
  const doc = parseTags(html);
  const visible = doc.$$('.faq-item').map((it) => ({ q: norm(it.$('.faq-q').text.replace('▸', '')), a: norm(it.$('.faq-a').text) }));
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).filter((j) => j['@type'] === 'FAQPage');
  return { visible, ld };
}

const hrefs = (html) => new Set(parseTags(html).$$('a').map((a) => a.attr('href')));
const hub = hrefs(read('docs/services/roof-inspection.html'));
for (const slug of SLUGS) {
  const rel = `docs/services/roof-inspection-${slug}.html`;
  const html = read(rel);
  s.section(rel);
  s.ok('carries the no-permits flag', html.includes(FLAG));
  const hits = pageText(html).match(/.{0,50}permit.{0,50}/i);
  s.ok('no permit wording anywhere on the page', !hits, hits && hits[0]);
  const { visible, ld } = faq(html);
  s.ok('exactly one FAQPage block', ld.length === 1, ld.length);
  const q = ld[0] ? ld[0].mainEntity : [];
  s.ok('5 visible questions', visible.length === 5, visible.length);
  s.ok('JSON-LD questions match the visible ones, in order', JSON.stringify(q.map((x) => norm(x.name))) === JSON.stringify(visible.map((x) => x.q)));
  const bad = q.find((x, i) => !visible[i] || norm(x.acceptedAnswer.text) !== visible[i].a);
  s.ok('JSON-LD answers match the visible text', !bad, bad && bad.name);
  s.ok('linked from its /areas page', hrefs(read(`docs/areas/${slug}.html`)).has(`/services/roof-inspection-${slug}`));
  s.ok('linked from the roof-inspection hub', hub.has(`/services/roof-inspection-${slug}`));
  s.ok('links to the same town’s roof-repair page', hrefs(html).has(`/services/roof-repair-${slug}`));
}

s.section('positive control: an unflagged page keeps its permit copy');
const mason = read('docs/services/roof-inspection-mason-oh.html');
s.ok('Mason has no flag', !mason.includes(FLAG));
s.ok('Mason has the generated permit card', parseTags(mason).$$('h3').some((h) => /^(Permits, if it comes to that|If the inspection turns up work)$/.test(h.text.trim())));
s.ok('Mason FAQ has a permit question', faq(mason).visible.some((x) => /permit/i.test(x.q)));
s.ok('the permit-text check would fire on Mason', /permit/i.test(pageText(mason)));

// 5. (2026-11-29) The generated regions stay distinct from town to town.
// Before, towns in the same housing-era bucket got the same checklist notes,
// scope intro and FAQ bodies word for word: the TOWNLOCAL+TOWNSCOPE+TOWNSVCFAQ
// text of Anderson Township and Erlanger was 0.56 alike (5-gram Jaccard, own
// town name masked). build-town-pages.mjs now gives each peer town its own
// phrasing plus a sourced town-fact checklist item; the worst pair is 0.28.
// See documentation/audit/TOWN-PAGE-QUALITY-2026-11-29.md.
s.section('generated regions: no two roof-inspection pages read alike');
const MAX_GEN_PAIR = 0.35;
const fs = require('fs');
const path = require('path');
const towns = JSON.parse(read('site-src/data/towns.json')).towns;
const genShingles = (html, town) => {
  const text = ['TOWNLOCAL', 'TOWNSCOPE', 'TOWNSVCFAQ']
    .map((n) => (html.match(new RegExp(`<!-- ${n}:START -->([^]*?)<!-- ${n}:END -->`)) || [, ''])[1]).join(' ')
    .replace(/<script[^]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[#\w]+;/g, ' ')
    .toLowerCase().split(town.toLowerCase()).join(' town ');
  const w = text.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + 5 <= w.length; i++) set.add(w.slice(i, i + 5).join(' '));
  return set;
};
const jac = (a, b) => { let x = 0; for (const g of a) if (b.has(g)) x++; return x / (a.size + b.size - x || 1); };
const riPages = fs.readdirSync(path.join(__dirname, '..', 'docs', 'services'))
  .filter((f) => /^roof-inspection-[a-z-]+-(oh|ky)\.html$/.test(f))
  .map((f) => { const slug = f.slice('roof-inspection-'.length, -5); const t = towns.find((x) => x.slug === slug); return t && { slug, set: genShingles(read('docs/services/' + f), t.town) }; })
  .filter(Boolean);
s.ok('found the generated regions on every roof-inspection town page (>= 14)', riPages.length >= 14 && riPages.every((p) => p.set.size > 150), riPages.map((p) => p.slug + ':' + p.set.size).join(' '));
let worst = { j: 0, pair: '' };
for (let i = 0; i < riPages.length; i++) for (let j = i + 1; j < riPages.length; j++) {
  const v = jac(riPages[i].set, riPages[j].set);
  if (v > worst.j) worst = { j: v, pair: `${riPages[i].slug} / ${riPages[j].slug}` };
}
s.ok(`worst pair of generated regions stays under ${MAX_GEN_PAIR}`, worst.j < MAX_GEN_PAIR, `${worst.pair}: ${worst.j.toFixed(3)}`);
// positive control: a page compared with itself scores 1, so the gate can fail
s.ok('the overlap measure can fail (a page vs itself = 1)', riPages.length && jac(riPages[0].set, riPages[0].set) === 1);
s.done();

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
s.done();

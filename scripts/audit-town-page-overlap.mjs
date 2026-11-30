#!/usr/bin/env node
/**
 * audit-town-page-overlap.mjs — read-only doorway-page check for the
 * service x town pages (docs/services/<service>-<town>-<oh|ky>.html) and the
 * area pages (docs/areas/<town>-<oh|ky>.html).
 *
 * For each page it takes the text of <main>, drops the blocks that are the
 * same on every page by design (the transparency strip, the Google reviews
 * strip, the quick form, the "nearby cities" and "more services" link
 * lists), masks the town's own name / county / state, and splits the rest
 * into 5-word shingles. Against the OTHER pages of the same service it
 * reports:
 *   unique%  share of the page's shingles that appear on no sibling page
 *   maxJ     the highest Jaccard similarity with any single sibling (+ who)
 *   words    body word count after the strip
 * plus which local specifics the page actually shows (permit office, Census
 * housing age, NOAA storm record, a named neighborhood or local fact, and
 * an NBD job posted IN that town vs only "nearest" jobs).
 *
 * Written for documentation/audit/TOWN-PAGE-QUALITY-2026-11-29.md.
 *
 * Usage:
 *   node scripts/audit-town-page-overlap.mjs            # markdown table
 *   node scripts/audit-town-page-overlap.mjs --json     # raw rows
 *   node scripts/audit-town-page-overlap.mjs --only roof-repair
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVICES = path.join(ROOT, 'docs', 'services');
const AREAS = path.join(ROOT, 'docs', 'areas');
const towns = JSON.parse(readFileSync(path.join(ROOT, 'site-src', 'data', 'towns.json'), 'utf8')).towns;
const bySlug = new Map(towns.map((t) => [t.slug, t]));
const SERVICE_KEYS = ['wood-siding-repair', 'siding-replacement', 'siding-repair', 'roof-replacement', 'roof-inspection',
  'roof-repair', 'storm-damage', 'gutter-replacement'];
const N = 5;
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

function parse(file, dir) {
  const name = path.basename(file, '.html');
  if (dir === AREAS) return bySlug.has(name) ? { service: 'areas', slug: name } : null;
  const svc = SERVICE_KEYS.find((s) => name.startsWith(s + '-'));
  if (!svc) return null;
  const slug = name.slice(svc.length + 1);
  return /-(oh|ky)$/.test(slug) ? { service: svc, slug } : null;
}

// Remove a whole <section ...> element whose opening tag matches `re`,
// counting nested sections so we cut at the matching </section>.
function dropSections(html, re) {
  let out = html;
  for (;;) {
    const m = re.exec(out);
    if (!m) return out;
    let i = m.index + m[0].length;
    let depth = 1;
    const tag = /<(\/?)section\b[^>]*>/gi;
    tag.lastIndex = i;
    let t;
    while (depth > 0 && (t = tag.exec(out))) depth += t[1] ? -1 : 1;
    const end = t ? t.index + t[0].length : out.length;
    out = out.slice(0, m.index) + out.slice(end);
    re.lastIndex = 0;
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: ' ', larr: ' ', mdash: ' ', ndash: ' ', middot: ' ', hellip: ' ' };
function bodyText(html) {
  let m = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  let s = m ? m[1] : html;
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  for (const re of [/<section\b[^>]*data-nbd-transparency[^>]*>/i, /<section\b[^>]*reviews-strip[^>]*>/i,
    /<section\b[^>]*qlf-section[^>]*>/i, /<section\b[^>]*data-nbd-nearby[^>]*>/i, /<section\b[^>]*cta-section[^>]*>/i]) {
    s = dropSections(s, new RegExp(re.source, 'i'));
  }
  // "More services in <Town>" link grid: a section whose h2 starts "More Services in/for"
  s = s.replace(/<section\b[^>]*>(?:(?!<\/?section)[\s\S])*?More Services (?:in|for)[\s\S]*?<\/section>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ').replace(/&(#?\w+);/g, (_, e) => (e[0] === '#' ? ' ' : ENT[e] ?? ' '));
  return s.replace(/\s+/g, ' ').trim();
}

function mask(text, t) {
  let s = ' ' + text.toLowerCase() + ' ';
  const names = [t.town, t.county, t.town.replace(/ township$/i, ''), t.town.replace(/^mt\. /i, 'mount ')]
    .filter(Boolean).map((x) => x.toLowerCase()).sort((a, b) => b.length - a.length);
  for (const n of names) s = s.split(n).join(' TOWN ');
  s = s.replace(/\b(ohio|kentucky|oh|ky)\b/g, ' ST ');
  return s.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function shingles(text) {
  const w = text.split(' ').filter(Boolean);
  const set = new Set();
  for (let i = 0; i + N <= w.length; i++) set.add(w.slice(i, i + N).join(' '));
  return { set, words: w.length };
}

function localFlags(html, raw, t) {
  const low = raw.toLowerCase();
  const permit = !!(t.permit && t.permit.authority && low.includes(t.permit.authority.toLowerCase().slice(0, 18)));
  const housing = !!(t.housing && (low.includes(String(t.housing.medianYearBuilt)) || /census/.test(low)));
  const storm = /ncei\.noaa\.gov|storm events database/i.test(html);
  const areaNames = [...(t.depth?.areas || []).map((a) => a.name)];
  const hood = areaNames.some((n) => low.includes(n.toLowerCase())) ||
    (t.facts || []).some((f) => low.includes(f.text.toLowerCase().slice(0, 40)));
  const ow = html.match(/<!-- generated by build-projects\.mjs[^>]*-->/);
  let job = 'none';
  if (ow) job = /no live [^;]*job in/.test(ow[0]) ? 'nearby' : 'in-town';
  const generated = /TOWNLOCAL:START|TOWNFACTS:START/.test(html);
  return { permit, housing, storm, hood, job, generated };
}

const pages = [];
for (const dir of [SERVICES, AREAS]) {
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.html'))) {
    const p = parse(f, dir);
    if (!p || (ONLY && p.service !== ONLY)) continue;
    const t = bySlug.get(p.slug) || { town: p.slug.replace(/-(oh|ky)$/, '').replace(/-/g, ' '), slug: p.slug };
    const html = readFileSync(path.join(dir, f), 'utf8');
    const raw = bodyText(html);
    const { set, words } = shingles(mask(raw, t));
    pages.push({ ...p, file: path.relative(ROOT, path.join(dir, f)).replace(/\\/g, '/'), set, words,
      ...localFlags(html, raw, t), inData: bySlug.has(p.slug) });
  }
}

const rows = [];
for (const p of pages) {
  const sibs = pages.filter((q) => q.service === p.service && q !== p);
  const counts = new Map();
  for (const q of sibs) for (const s of q.set) counts.set(s, 1);
  let shared = 0;
  for (const s of p.set) if (counts.has(s)) shared++;
  let maxJ = 0, maxWith = '';
  for (const q of sibs) {
    let inter = 0;
    for (const s of p.set) if (q.set.has(s)) inter++;
    const j = inter / (p.set.size + q.set.size - inter || 1);
    if (j > maxJ) { maxJ = j; maxWith = q.slug; }
  }
  const unique = p.set.size ? 1 - shared / p.set.size : 0;
  const local = [p.permit, p.housing, p.storm, p.hood, p.job === 'in-town'].filter(Boolean).length;
  // Risk: low unique share and high max-pair similarity dominate; missing
  // local specifics add a little. Higher = worse.
  const risk = (1 - unique) * 60 + maxJ * 30 + (5 - local) * 2;
  rows.push({ file: p.file, service: p.service, slug: p.slug, words: p.words, unique, maxJ, maxWith, local,
    permit: p.permit, housing: p.housing, storm: p.storm, hood: p.hood, job: p.job, generated: p.generated,
    inData: p.inData, risk });
}
rows.sort((a, b) => b.risk - a.risk);

if (JSON_OUT) {
  process.stdout.write(JSON.stringify(rows, null, 1) + '\n');
} else {
  const pct = (x) => (x * 100).toFixed(0) + '%';
  const yn = (b) => (b ? 'Y' : '·');
  console.log('| # | Page | Words | Unique | Max pair (with) | Permit | Housing | Storm | Local fact | NBD job | Gen |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  rows.forEach((r, i) => console.log(`| ${i + 1} | ${r.service}/${r.slug} | ${r.words} | ${pct(r.unique)} | ${r.maxJ.toFixed(2)} (${r.maxWith}) | ${yn(r.permit)} | ${yn(r.housing)} | ${yn(r.storm)} | ${yn(r.hood)} | ${r.job} | ${yn(r.generated)} |`));
  const by = {};
  for (const r of rows) (by[r.service] ||= []).push(r);
  console.log('\n| Service | Pages | Mean unique | Worst unique | Mean max-pair |');
  console.log('|---|---|---|---|---|');
  for (const [s, rs] of Object.entries(by)) {
    const m = (f) => rs.reduce((a, r) => a + f(r), 0) / rs.length;
    console.log(`| ${s} | ${rs.length} | ${pct(m((r) => r.unique))} | ${pct(Math.min(...rs.map((r) => r.unique)))} | ${m((r) => r.maxJ).toFixed(2)} |`);
  }
}

#!/usr/bin/env node
// Compliance and brand gate for an nbd-explainer video project.
// Usage: node .claude/skills/nbd-explainer/compliance-check.mjs <project-dir>
// Reads script.md, scenes.js, nbd-kit.js, video.json and any look file in
// assets/. Exits 1 on any FAIL. REVIEW lines need a human read before render.
// It is a backstop, not the judge: the rules in SKILL.md still apply in full.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir || !existsSync(join(dir, 'script.md'))) {
  console.error('usage: compliance-check.mjs <project-dir with script.md>');
  process.exit(2);
}

const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
const script = read('script.md');
const scenes = read('scenes.js');
const kit = read('nbd-kit.js');
const videoJson = read('video.json');
const looks = existsSync(join(dir, 'assets'))
  ? readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.json')).map((f) => read(join('assets', f)))
  : [];

// What the viewer hears and reads: narration (both shown and spoken forms),
// plus every string literal in scenes.js.
const narration = script
  .split('\n')
  .filter((l) => !l.startsWith('>'))
  .join('\n')
  .replace(/\[[^\]]*\]/g, ' ');
const shownWords = script
  .split('\n')
  .filter((l) => !l.startsWith('#') && !l.startsWith('>'))
  .join(' ')
  .replace(/\[[^\]]*\]/g, ' ')
  .replace(/\{([^|}]*)\|[^}]*\}/g, '$1')
  .replace(/\*/g, '')
  .split(/\s+/)
  .filter((w) => /[A-Za-z0-9]/.test(w)).length;
const onScreen = (scenes.match(/(['"`])(?:(?!\1)[^\\]|\\.)*\1/g) || []).join('\n');
const viewer = `${narration}\n${onScreen}`;

const fails = [];
const reviews = [];
const hit = (re, text) => re.test(text);

const HARD = [
  [/\bmatch(?:ing|ed|es)?\b|mis-?match/i, 'uses "matching"; frame it as shingle compatibility, availability and repairability'],
  [/\blicen[cs]ed\b/i, 'says "Licensed"'],
  [/\byelp\b/i, 'mentions Yelp'],
  [/\$\s?\d|\b\d[\d,.]*\s?(?:dollars?|bucks|k)\b|\bper square\b|\bprice[sd]?\b|\bpricing\b|\bcosts?\b|\bmargins?\b|\bcheap(?:er|est)?\b|\bfree (?:roof|inspection|estimate)\b/i, 'shows or says a price, cost or margin'],
  [/\b(?:\d+|ten|fifteen|twenty|twenty[- ]five|thirty|fifty|lifetime)[- ]?(?:years?|yrs?)?[- ]?(?:warrant|guarant)|warrant\w*\s+(?:for|of|lasts?)\s+\w+\s+years?|\blifetime\b/i, 'gives a warranty duration'],
  [/\badjusters?\b/i, 'mentions adjusters (never advertise adjuster meetings)'],
  [/\bassignment of benefits\b|\bAOB\b/i, 'mentions assignment of benefits'],
  [/\bdeductible\b|\brebates?\b|\bwaiv(?:e|er|ed|ing)\b/i, 'mentions deductibles, rebates or waivers'],
  [/\b(?:we|i|we'll|i'll|let us|let me)\s+(?:will\s+)?(?:handle|negotiate|manage|file|fight)\b[^.]*\b(?:claim|insurance|insurer)/i, 'claims to handle, negotiate or manage an insurance claim'],
  [/\bguarantee\w*\b|\binsurance (?:will|should) (?:pay|cover)\b|\bget (?:it|your roof) (?:paid|covered|approved)\b|\bnew roof for free\b/i, 'promises an outcome'],
];
for (const [re, why] of HARD) if (hit(re, viewer)) fails.push(why);

const SOFT = [
  [/\binsurance\b|\binsurer\b|\bclaims?\b/i, 'mentions insurance or claims: keep it to homeowner education and contractor inspection only (Ohio UPPA, KRS 367.628)'],
  [/\bwarrant/i, 'mentions a warranty: no durations, no promises'],
  [/\bstorm chas/i, 'storm-chaser talk: keep it educational, no attacks on other contractors'],
];
for (const [re, why] of SOFT) if (hit(re, viewer)) reviews.push(why);

if (shownWords < 110 || shownWords > 130) fails.push(`script is ${shownWords} words; it must be 110 to 130`);
if (!/nobigdealwithjoedeal\.com\/inspect/.test(script)) fails.push('CTA missing nobigdealwithjoedeal.com/inspect in script.md');
if (!/859[-. ]?420[-. ]?7382/.test(script)) fails.push('CTA missing 859-420-7382 in script.md');

// Off-brand colors: every hex color in the scene code, kit, video.json and
// look files must be from the locked palette.
const PALETTE = new Set(['#1a3057', '#12223d', '#bd5728', '#f5f3ef', '#ffffff', '#fff', '#4c4c4d', '#dfe2e7']);
const OLD_ORANGES = new Set(['#e8720c', '#f08030']);
const codeText = [scenes, kit, videoJson, ...looks].join('\n');
for (const hex of new Set((codeText.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []).map((h) => h.toLowerCase()))) {
  if (OLD_ORANGES.has(hex)) fails.push(`uses the retired orange ${hex}`);
  else if (!PALETTE.has(hex)) fails.push(`off-brand color ${hex}`);
}
if (/"watermark"\s*:\s*true/.test(videoJson)) reviews.push('watermark is on');
// explainroo draws bold captions and the s.short hook, sticker and payoff in
// Inter with fixed blue, yellow and red colors, off brand. The kit replaces them.
if (/"captions"\s*:\s*"bold"/.test(videoJson)) fails.push('"captions": "bold" (Inter, yellow keywords); use "captions": true with the NBD look');
for (const m of new Set((scenes + '\n' + kit).match(/s\.short\.(hook|sticker|payoff)\s*\(/g) || [])) {
  fails.push(`${m.replace(/\s*\($/, '')} draws in Inter with off-brand colors; use the kit's hook, chip or closing`);
}

for (const f of fails) console.log(`FAIL    ${f}`);
for (const r of reviews) console.log(`REVIEW  ${r}`);
console.log(fails.length ? `compliance: ${fails.length} fail(s)` : `compliance: pass (${shownWords} words${reviews.length ? `, ${reviews.length} to review` : ''})`);
process.exit(fails.length ? 1 : 0);

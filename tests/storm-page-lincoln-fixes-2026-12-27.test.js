/**
 * tests/storm-page-lincoln-fixes-2026-12-27.test.js - follow-up to Lincoln's
 * Dec 27 read of the storm pages (J-080).
 *
 *  1. Every storm, service and area page keeps its job cards but shows no
 *     price range on them (ten town pages 2026-12-27; the rest 2026-12-29,
 *     J-114). The switch is prices="off" on the region's start marker, and a
 *     restamp has to keep it. Our Work and the job pages keep their ranges.
 *  2. No job write-up sells how well a repair blends in or matches.
 *  3. The storm pages describe photos and a written estimate. They don't say
 *     what an insurer will pay or whether a claim is worth filing.
 *
 * Run: node tests/storm-page-lincoln-fixes-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DOCS = path.join(__dirname, '..', 'docs');
const read = (rel) => fs.readFileSync(path.join(DOCS, rel), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

const storm = ['clarksville', 'fairfield', 'lebanon', 'monroe', 'mt-orab', 'springboro', 'wilmington'].map((t) => `services/storm-damage-${t}-oh.html`);
const PRICE_OFF = ['areas/franklin-oh.html', 'areas/springboro-oh.html', 'services/roof-repair-lebanon-oh.html', ...storm];
for (const rel of PRICE_OFF) {
  const m = /<!-- OURWORK-(LOCAL|AREA)-START prices="off" -->([\s\S]*?)<!-- OURWORK-\1-END -->/.exec(read(rel));
  ok(`${rel}: job cards stay, with no price range`,
    !!m && /class="project project-link"/.test(m[2]) && !/project-price|data-price-context|price range/.test(m[2]));
}
const regions = ['areas', 'services'].flatMap((d) => fs.readdirSync(path.join(DOCS, d)).filter((f) => f.endsWith('.html')).map((f) => d + '/' + f))
  .flatMap((rel) => [...read(rel).matchAll(/<!-- (OURWORK-(?:LOCAL|AREA|STRIP))-START([^>]*)-->([\s\S]*?)<!-- \1-END -->/g)].map((m) => ({ rel, attrs: m[2], body: m[3] })));
ok('job-card regions were found on the service and area pages', regions.length > 150, String(regions.length));
const priced = regions.filter((r) => !/prices="off"/.test(r.attrs) || /project-price|data-price-context|price range|hundred( and \w+)? dollars/.test(r.body));
ok('no service or area page shows a price on a job card', priced.length === 0, priced.map((r) => r.rel).slice(0, 8).join(', '));
ok('a newly stamped region starts with prices off', /const noPrice = !has \|\| src\.includes\(pricesOff\(start\)\);/.test(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-projects.mjs'), 'utf8')));
ok('control: Our Work still shows price ranges', /class="project-price"/.test(read('our-work.html')));

const jobs = JSON.stringify(JSON.parse(read('assets/data/projects.json')));
const blend = jobs.match(/painted to (match|blend)|to match the wall|mis-?matched|color-matched against|blending into|matching (the field|aluminum|ridge)|panels to match/gi) || [];
ok('no job write-up sells matching or blending', blend.length === 0, blend.join(', '));

const BANNED = [
  /what your carrier owes/i, /compensable damage/i, /adjusters need to pay/i, /claim preparation/i,
  /through final settlement/i, /approve full replacement/i, /threshold for a viable claim/i,
  /know whether to file and have/i, /hail events affect neighborhoods uniformly/i,
];
for (const rel of [...PRICE_OFF, 'services/storm-damage-lexington-ky.html']) {
  const hits = BANNED.filter((re) => re.test(read(rel))).map(String);
  ok(`${rel}: no promise about what an insurer will do`, hits.length === 0, hits.join(', '));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

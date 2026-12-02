/**
 * tests/coach-live-2026-12-02.test.js
 *
 * Live-workout feel (coach-8): the rest ring, the weight steppers on the set he is on, opt-in voice cues, and the tick under the thumb.
 * The coach's screen code is DOM-bound, so these read the shipped source and run its one pure helper pattern; each check names the
 * behaviour it protects and has a nearest case that must not pass.
 *
 * Run: node tests/coach-live-2026-12-02.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const src = fs.readFileSync(path.join(DS, 'js', 'workout-coach.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(DS, 'css', 'workout-coach.css'), 'utf8').replace(/\r\n/g, '\n');
const pages = [path.join(DS, 'index.html'), path.join(DS, '..', 'workout', 'index.html')].map((p) => fs.readFileSync(p, 'utf8'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const between = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i + a.length); return i > -1 && j > i ? src.slice(i, j) : ''; };

console.log('rest ring');
const ringFn = between('const ringOffset =', 'function restText()');
ok('the ring drains by attribute (pathLength 100), never by style', /stroke-dashoffset/.test(ringFn) && /pathLength=\\?"100/.test(ringFn) && !/style/.test(ringFn));
ok('the tick updates the ring with setAttribute, and "Go" turns it green by class', /ring\.setAttribute\('stroke-dashoffset'/.test(src) && /ring\.classList\.toggle\('go'/.test(src));
ok('every place a rest is made keeps its total (start, restore, +30 s)', (src.match(/total: seconds|rest\.total = Math\.max\(1|total: Math\.max\(rest\.total/g) || []).length === 3);
// the offset maths, copied from the source line and run: full ring at the start, empty at the end, never out of range
const m = /const ringOffset = \(\) => \{([^\n]*)\};/.exec(src);
const off = (rest, left) => require('vm').runInNewContext('(() => {' + m[1] + '})()', { rest, restLeft: () => left, Math });
ok('offset is 0 at the start, 50 halfway, 100 at the end', off({ total: 150 }, 150) === 0 && off({ total: 150 }, 75) === 50 && off({ total: 150 }, 0) === 100);
ok('a +30 s past the total cannot push the offset below 0', off({ total: 30 }, 90) === 0);
ok('reduced motion stops the ring transition', /prefers-reduced-motion: reduce\) \{ \.wc-ring-f \{ transition: none; \}/.test(css));

console.log('weight steppers');
const stepFn = between('function stepHtml(', 'const liftCtx');
ok('only the set he is on gets them: first open working set of the first lift with one', /open\(x\) !== j \|\| live\.exercises\.find\(\(e\) => open\(e\) > -1\) !== x\) return ''/.test(stepFn));
ok('warm-ups and ticked sets never get them', /if \(st\.warm \|\| st\.done/.test(stepFn));
ok('the jump is the lift\'s own plate step, 5 lb when it has none (bodyweight)', /lib\.inc > 0 \? lib\.inc : 5/.test(stepFn) && /lib\.inc > 0 \? lib\.inc : 5/.test(between("case 'wt-step':", "case 'set-restalert'")));
const stepAct = between("case 'wt-step':", "case 'set-restalert'");
ok('the weight starts from what is typed, then the target, then last time', /\[st\.weight, x\.target && x\.target\.weight, prevSet && prevSet\.weight\]/.test(stepAct));
ok('it never goes below 0 and is stored as text like a typed weight', /Math\.max\(0,/.test(stepAct) && /st\.weight = String\(nw\)/.test(stepAct));
ok('"Last" copies this set\'s previous weight and does nothing when there is none', /a === 'wt-last'\) nw = prevSet \? num\(prevSet\.weight\) : NaN/.test(stepAct) && /if \(isNaN\(nw\)\) return/.test(stepAct));
ok('the change is saved, redrawn in place, focus kept and said aloud', /persistLive\(\); patch\(\[i\]\)/.test(stepAct) && /again\.focus\(\)/.test(stepAct) && /say\('Weight '/.test(stepAct));
ok('each button is 44px and labelled for a screen reader', /\.wc-step-b \{ flex: 1; min-height: 44px/.test(css) && (stepFn.match(/aria-label=/g) || []).length >= 4);

console.log('voice cues');
ok('off until he turns it on (stored true only)', /voice: s\.voice === true/.test(src));
const speakFn = between('function speak(', 'function alertRestDone');
ok('nothing is spoken when the setting is off or the browser has no speech', /!settings\(\)\.voice/.test(speakFn) && /typeof window\.speechSynthesis === 'undefined'/.test(speakFn));
ok('speech is wrapped so a failure is silent', /catch \(_\)/.test(speakFn));
ok('rest over and a PR are spoken, the rest text and the PR line unchanged', /speak\('Rest over\. '/.test(src) && /speak\(msg\)/.test(src));
ok('the chips set it and a settings save keeps it', /case 'set-voice'/.test(src) && /s\.voice = t\.dataset\.val === 'on'/.test(src));
ok('turning it on says so, so he hears it works', /if \(s\.voice\) speak\('Voice cues on\.'\)/.test(src));

console.log('wiring');
const ver = (h, f) => (h.match(new RegExp(f.replace(/[.]/g, '\\.') + '\\?v=(\\d+)')) || [])[1];
ok('both pages carry the same coach versions', ['workout-coach.js', 'workout-coach.css'].every((f) => ver(pages[0], f) && ver(pages[0], f) === ver(pages[1], f)));
ok('no inline style attribute in the new markup', !/style="/.test(between('function stepHtml(', 'const liftCtx') + between('const ringHtml', 'function restText')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

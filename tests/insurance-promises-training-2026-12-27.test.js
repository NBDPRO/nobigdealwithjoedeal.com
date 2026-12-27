/**
 * tests/insurance-promises-training-2026-12-27.test.js - the sales trainer
 * never rewards a rep for promising what an insurer will do (J-080).
 *
 * It scored "by law, they can't raise your rates for weather claims" as the
 * right answer, and marked a rep down for saying "check with your agent". No
 * Ohio or Kentucky law was found that says that (ORC 3937.22 covers car
 * insurance only): documentation/audit/STORM-CLAIM-RATES-WORDING-2026-12-27.md
 *
 * It reads the content the trainer runs, not the source text: the wrong answers
 * still have to show the bad line, so the rule is about how it is SCORED.
 *
 * Run: node tests/insurance-promises-training-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

function load(file) {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(JS, file), 'utf8'), { window, console });
  return window;
}

// What a rep must not promise: rates first, then coverage and payouts.
const RATES = [
  /(can(no|')t|cannot|won't|will not|don't|not permitted to) (raise|increase|affect|penali[sz]e|touch)( your| you\b)?/i,
  /no-?fault|act.of.god|under (ohio|kentucky) law|by law/i,
  /can't single you out|no, it won't|myth/i,
];
const PAYS = [
  /insurance (covers|will (probably )?cover|pays (for|the|us))/i,
  /(exactly )?what homeowner's insurance covers/i,
  /insurance is about to pay|insurance approved a \$|100% covered/i,
  /covers storm damage|get your insurance to cover|typically the insurance pays|the insurance payout/i,
  /triples|comes back at \$/i,
  /covers future damage/i,
  /\$[\d,]+ (to get|for) a \$[\d,]+ roof/i,
];
const HONEST = /can't promise|can't tell you a storm claim won't|up to your insurer/i;
// "I can't tell you a storm claim won't touch your rates" is the honest line, not the promise.
const promise = (t, res) => res.map((re) => t.replace(/can't tell you a storm claim won't[^.]*\./i, '').match(re)).filter(Boolean).map((m) => m[0]);

ok('control: the old "by law" line trips the scan', promise("by law, they can't raise your rates for weather claims", RATES).length > 0);
ok('control: the old payout line trips the scan', promise('your insurance is about to pay $12-18K for a new roof', PAYS).length > 0);
ok('control: the honest line does not', promise("I can't promise what your insurer would do with your rates, so I won't.", RATES).length === 0);

const st = load('sales-training-engine.js')._SalesTrainingState;
const rows = [];
for (const s of st.SCENARIOS) {
  for (const n of Object.values(s.nodes)) {
    const max = Math.max(0, ...n.options.map((o) => o.score));
    n.options.forEach((o, i) => rows.push({ id: s.id + '/' + n.id + '/' + i, text: o.text, why: o.feedback, share: max ? o.score / max : 0, next: s.nodes[o.nextNode] }));
  }
}
for (const o of st.OBJECTIONS) o.options.forEach((x, i) => rows.push({ id: o.id + '/' + i, text: x.text, why: x.explanation, share: x.score / 3, correct: x.correct }));
ok('the scan reads the whole trainer (> 100 answers)', rows.length > 100, 'answers=' + rows.length);

// Half marks is the line: below it the trainer is telling the rep it was a bad answer.
const rewarded = rows.filter((r) => r.share >= 0.5);
const list = (res) => rewarded.map((r) => [r.id, promise(r.text, res)]).filter(([, p]) => p.length).map(([id, p]) => id + ': "' + p.join('", "') + '"');
let hits = list(RATES);
ok('no answer worth half marks or more promises what rates will do', hits.length === 0, hits.join('\n      '));
hits = list(PAYS);
ok('no answer worth half marks or more promises what insurance will pay', hits.length === 0, hits.join('\n      '));
hits = rows.filter((r) => /actual insurance law|no-fault|misconception|at-fault/i.test(r.why)).map((r) => r.id);
ok('no feedback teaches the "no-fault" rule', hits.length === 0, hits.join(', '));

// Wherever a homeowner raises rates, the best answer is honest and names the agent.
const asks = [];
for (const s of st.SCENARIOS) for (const n of Object.values(s.nodes)) if (/rates (went )?up|raise my rates/i.test(n.prompt) && n.options.length) asks.push([s.id + '/' + n.id, n.options.slice().sort((a, b) => b.score - a.score)[0].text]);
for (const o of st.OBJECTIONS) if (/rates/i.test(o.objection)) asks.push([o.id, o.options.find((x) => x.correct).text]);
const rep = load('pages/roof-rep-rules.js');
const objections = Object.values(rep).map((v) => v && v.OBJECTIONS).find(Array.isArray) || [];
const game = objections.find((o) => o.k === 'rates');
ok('the roofing game still has its rates objection', !!game);
if (game) asks.push(['roof-rep/rates', game.answers.find((a) => a.kind === 'best').say]);
ok('five places ask about rates', asks.length === 5, asks.map((a) => a[0]).join(', '));
for (const [id, text] of asks) {
  ok(id + ': the best answer is honest and sends them to their agent', HONEST.test(text) && /agent/i.test(text) && promise(text, RATES).length === 0, text);
}
const agentLine = st.OBJECTIONS.find((o) => o.id === 'obj_03').options.find((x) => /check with your agent/i.test(x.text));
ok('"check with your agent" is no longer worth zero', !!agentLine && agentLine.score > 0);

// The five changes Joe OK'd on 2026-12-27: payment timing, adjuster visits, whether
// to file, damage claims, and invented approvals or denials.
const LINCOLN = {
  'says payment waits until the job is done': /(don't|not) (collect|due)[^.]{0,60}(until|after)[^.]{0,20}(work|job) is (complete|done)|you don't pay (us )?(until|upfront)/i,
  'offers to meet the adjuster': /\b(I'll|I will|I can|we'll|we can|let me) (be there|meet|walk|go up)[^.]{0,40}adjuster|meet (your|the) adjuster/i,
  'judges whether a claim is worth filing': /a claim (is worth|isn't worth|may not help)|(not )?worth (a|filing a) claim/i,
};
const told = (re) => rewarded.filter((r) => re.test(r.text)).map((r) => r.id);
ok('control: the old payment line trips the scan', LINCOLN['says payment waits until the job is done'].test("we don't collect payment until the job is complete"));
ok('control: the old adjuster line trips the scan', LINCOLN['offers to meet the adjuster'].test("I'll meet your adjuster on the roof"));
ok('control: the old filing line trips the scan', LINCOLN['judges whether a claim is worth filing'].test('If the damage is small, a claim may not help you.'));
for (const [name, re] of Object.entries(LINCOLN)) {
  const bad = told(re);
  ok('no answer worth half marks or more ' + name, bad.length === 0, bad.join(', '));
}
const gameLines = objections.flatMap((o) => o.answers.filter((x) => x.kind === 'best' || x.kind === 'ok').map((x) => [o.k + '/' + x.kind, x.say]));
ok('the scan reads the roofing game too (> 20 answers)', gameLines.length > 20, 'answers=' + gameLines.length);
const gameBad = gameLines.filter(([, t]) => Object.values(LINCOLN).some((re) => re.test(t)) || /meet them on the roof|insurance pays (for the roof|most)/i.test(t)).map(([id]) => id);
ok('no good answer in the roofing game offers to meet the adjuster or says insurance pays for the job', gameBad.length === 0, gameBad.join(', '));
// Ohio follows section 3 of the roofing agreement (Joe, 2026-12-27): half before work
// begins over $2,000, insurance jobs too. Kentucky insurance jobs: nothing at signing.
const timing = rewarded.filter((r) => /In Ohio,/.test(r.text));
ok('answers that give the Ohio payment rule follow the contract, and give the Kentucky rule too', timing.length === 3 && timing.every((r) => /half of the contract price is due before work begins/.test(r.text) && /At \$2,000 or less, you pay when the work is complete/.test(r.text) && /In Kentucky, nothing is due at signing/.test(r.text) && /never waive/.test(r.text)), timing.map((r) => r.id).join(', '));
const atSigning = rewarded.concat(gameLines.map(([id, text]) => ({ id, text }))).filter((r) => /deductible (is due )?at signing|collect the deductible/i.test(r.text)).map((r) => r.id);
ok('no good answer says the deductible is due at signing', atSigning.length === 0, atSigning.join(', '));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

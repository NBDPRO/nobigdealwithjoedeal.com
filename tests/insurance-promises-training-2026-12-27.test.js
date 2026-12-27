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

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

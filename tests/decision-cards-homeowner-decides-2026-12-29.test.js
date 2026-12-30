#!/usr/bin/env node
/**
 * The Decision Engine's claim cards coach documenting the roof, not fighting
 * the claim (2026-12-29).
 *
 * The cards told a contractor to copy the insurance commissioner, demand a
 * supervisor, cite policy language, file a bad-faith claim, refer the customer
 * to a public adjuster and use the claim as leverage in a sale. In Ohio
 * (ORC 3951) and Kentucky (KRS 367.620 to .628) that work belongs to the
 * homeowner or someone licensed to do it. Loads the real module and reads
 * every card.
 *
 * Run: node tests/decision-cards-homeowner-decides-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + String(detail).slice(0, 300) : '')); }
}
const src = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/decision-engine.js'), 'utf8');
const w = { console: { log() {}, warn() {} }, document: { addEventListener() {}, getElementById: () => null } };
w.window = w; vm.createContext(w); vm.runInContext(src, w);
const DE = w.DecisionEngine;
const say = (id) => { const c = DE.findScenario(id); return c ? [c.title, c.tagline, c.situation, c.prompt].concat(c.playbook, c.codeRefs).join('\n') : ''; };

const FIGHT = /commissioner|bad[- ]faith|squeaky|rebuttal|stonewall|leverage|fighting for|owes you|over their head|supervisor or a|demand/i;
const CLAIM_CARDS = ['adjuster-denied-scope', 'partial-approval', 'supplement-denied', 'discovered-damage', 'acv-vs-rcv', 'customer-deductible-waiver', 'two-check-process', 'mortgage-company-on-check', 'reinspection-request', 'adjuster-escalation'];
for (const id of CLAIM_CARDS) {
  const t = say(id);
  ok(id + ' exists (positive control)', t.length > 200);
  ok(id + ': no claim-fighting coaching', t.length > 0 && !FIGHT.test(t), (t.match(FIGHT) || [])[0]);
  ok(id + ': never argues matching', t.length > 0 && !/\bmatch(ing|es)?\b|uniform (look|appearance)|line of sight/i.test(t));
}
for (const id of ['adjuster-denied-scope', 'supplement-denied', 'reinspection-request', 'adjuster-escalation']) {
  ok(id + ': says the next step on the claim is the homeowner\'s', /homeowner (decides|asks)|They own the claim|It\\?'s your claim|come from (you|them)/i.test(say(id)));
}
ok('a denied scope is answered with compatibility and repairability', /compatible shingle still available/.test(say('adjuster-denied-scope')) && /can the area be repaired/.test(say('adjuster-denied-scope')));
ok('no card quotes a filing deadline or pushes filing a claim to close a sale', !/filing deadline|get the claim filed|you have until \[date\]|nothing to lose|what do you have to lose/i.test(src));
ok('no supplement is sent by us: the homeowner submits it', !/Submit to adjuster|supplement submission/i.test(say('partial-approval') + say('supplement-denied')) && /homeowner to submit/.test(say('partial-approval')));
ok('ACV and RCV: the insurer explains the policy, we state our own schedule', !/where the policy says|worth TODAY|You get the ACV now/i.test(say('acv-vs-rcv')) && /insurer or agent can explain/.test(say('acv-vs-rcv')));
ok('the waiting card offers no financing and no warranty clock (Joe, 2026-12-29)', !/zero-down|warranty starts today|tax refund/i.test(say('customer-wants-to-wait')));
const ids = new Set((src.match(/\n {6}id: '([^']+)'/g) || []).map((m) => m.split("'")[1]));
ok('the rewritten cards link only to cards that exist', ['adjuster-denied-scope', 'supplement-denied', 'reinspection-request', 'adjuster-escalation', 'customer-wants-to-wait', 'new-roof-not-needed'].every((id) => DE.findScenario(id).relatedScenarios.every((r) => ids.has(r))));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

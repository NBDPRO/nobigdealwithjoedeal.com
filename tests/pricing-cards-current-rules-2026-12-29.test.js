#!/usr/bin/env node
/**
 * Two Decision Engine pricing cards follow the company's live rules (Joe,
 * 2026-12-29). They told staff a repair minimum that is no longer his, and to
 * take a percentage deposit to hold a price. The agreement (PRICE clause in
 * clause-set-text.js) holds the signed estimate's price with no fee, and only
 * a change order moves it. The cards name where the live number is, never a
 * number, so they cannot go stale and another company reads its own.
 *
 * Run: node tests/pricing-cards-current-rules-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' (' + String(detail).slice(0, 300) + ')' : '')); }
}
const w = { console: { log() {}, warn() {} }, document: { addEventListener() {}, getElementById: () => null } };
w.window = w; vm.createContext(w); vm.runInContext(read('docs/pro/js/decision-engine.js'), w);
const DE = w.DecisionEngine;
const say = (id) => { const c = DE.findScenario(id); return c ? [c.title, c.tagline, c.situation, c.prompt].concat(c.playbook).join('\n') : ''; };
const min = say('minimum-job-charge'), lock = say('customer-price-lock');

ok('both cards exist (positive control)', min.length > 400 && lock.length > 400);
ok('neither card states a dollar figure or a percentage', !/\$\d|\d+ ?%/.test(min + lock), ((min + lock).match(/\$\d[\d,]*|\d+ ?%/) || [])[0]);
ok('the minimum card points at the live setting, which exists under that name', /Settings, Estimates, as "Repair Minimum"/.test(min) && /<label>Repair Minimum/.test(read('docs/pro/dashboard.html')));
ok('the price card asks for no money to hold a price', /no fee and no extra deposit/.test(lock) && !/deposit required|price-locked/i.test(lock));
ok('the price card offers no clause that raises a signed price', !/escalation|renegotiat|protects me/i.test(lock) && /changes only by a change order/.test(lock));
const terms = read('docs/pro/js/clause-set-text.js');
ok('that is what the agreement says', /The contract price is the price on the signed estimate/.test(terms) && /Changes to the scope or price are made only by a change order/.test(terms) && /Start and finish dates are estimates/.test(terms));
ok('Kentucky insurance: nothing at signing', /Kentucky insurance job: collect nothing at signing/.test(lock));
ok('both link only to cards that exist', ['minimum-job-charge', 'customer-price-lock'].every((id) => DE.findScenario(id).relatedScenarios.every((r) => DE.findScenario(r))));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

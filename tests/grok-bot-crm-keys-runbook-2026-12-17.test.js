#!/usr/bin/env node
/**
 * Guard for documentation/runbooks/GROK-BOT-CRM-KEYS.md (2026-12-17): Grok's
 * notes say five Legends bots' CRM connectors fail (Ben Franklin = frank,
 * Henry Ford = marcus, Lincoln = quinn, Edison = theo, Dale Carnegie =
 * tucker). No code cause was found; the runbook tells Joe what to check and
 * re-issue for each. These checks keep the runbook's instructions true:
 *
 *   A. each of the five is still a house CRM bot (not personal), so
 *      Settings → Bots & API can mint it a new key, and the card name the
 *      runbook names is the one the page shows (L.BOTS[id].name)
 *   B. the runbook names every one of the five bot ids
 *   C. the read-only check it sends Joe to exists
 *   D. it explains the 401's invalid_token and the no-space header form (the
 *      door's own behaviour is run in agent-mcp-auth-challenge-2026-12-12)
 *   E. it is linked from documentation/INDEX.md, and holds no key
 *
 * Plain node, no functions/ dependencies (agent-mcp-logic.js is pure).
 * Run: node tests/grok-bot-crm-keys-runbook-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + JSON.stringify(detail) : '')); failed++; }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const L = require(path.join(ROOT, 'functions', 'agent-mcp-logic.js'));
const RUNBOOK = 'documentation/runbooks/GROK-BOT-CRM-KEYS.md';
const doc = fs.existsSync(path.join(ROOT, RUNBOOK)) ? read(RUNBOOK) : '';
const FIVE = ['frank', 'marcus', 'quinn', 'theo', 'tucker'];

console.log('A. the five are still house CRM bots');
FIVE.forEach((id) => {
  const b = L.BOTS[id];
  ok(id + ' is a house bot', !!b && Object.prototype.hasOwnProperty.call(L.BOTS, id));
  ok(id + ' is a CRM bot, not personal', !!b && !L.isPersonalBot(id) && b.scope !== 'personal');
  ok(id + ' has role tools', !!b && L.toolsForBot(id).length > 0);
});
ok('Chief of Staff (JFK) is a house bot too', !!L.BOTS.cos && !L.isPersonalBot('cos'));

console.log('B. the runbook names each bot by id and by its card name on the page');
ok('runbook exists', doc.length > 0);
FIVE.forEach((id) => {
  const b = L.BOTS[id] || {};
  ok('names `' + id + '` and "' + b.name + '"', doc.indexOf('`' + id + '`') !== -1 && !!b.name && doc.indexOf(b.name) !== -1);
});

console.log('C. the read-only key check');
const script = 'scripts/agent-keys-health.js';
ok('runbook sends Joe to ' + script, doc.indexOf('node ' + script) !== -1);
ok(script + ' exists', fs.existsSync(path.join(ROOT, script)));

console.log('D. the 401 the runbook explains');
// The door's behaviour itself (invalid_token on a refused key, the 150-an-hour limit)
// is run in tests/agent-mcp-auth-challenge-2026-12-12.test.js and agent-door-hardening.
ok('runbook explains invalid_token and gives the no-space header form',
  doc.indexOf('invalid_token') !== -1 && doc.indexOf('Authorization:Bearer ${CRM_KEY}') !== -1);

console.log('E. linked, and no secrets');
ok('INDEX.md links the runbook', read('documentation/INDEX.md').indexOf('(runbooks/GROK-BOT-CRM-KEYS.md)') !== -1);
ok('no bot key or email address in the runbook',
  !/nbdk_[A-Za-z0-9_-]{6,}/.test(doc) && !/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(doc));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

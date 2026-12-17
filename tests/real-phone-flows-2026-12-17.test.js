/* tests/real-phone-flows-2026-12-17.test.js
 *
 * 2026-12-17, owner (Joe): "start using the Artemis repo for real phone testing"
 * (J-025). tests/real-phone/flows.json holds plain-English flows that Google's
 * Artemis runs on a real Android phone against the live site, so the guard
 * rails live in data a later edit could drop. This suite pins them:
 *   - every instruction gets the fixed safety preamble (no Send, Call, Pay,
 *     password or code; only [E2E] records);
 *   - every address a flow opens is on nobigdealwithjoedeal.com;
 *   - only the cleanup flow may delete, and it names the [E2E] test lead;
 *   - the account check runs first and stops the run if it fails, even with --only;
 *   - no flow carries an email address, password or real phone number (the test
 *     email is filled in from NBD_E2E_EMAIL at run time).
 * Pure Node, no Artemis, no phone, no network.
 */
'use strict';
const assert = require('assert');
const path = require('path');
const R = require(path.join(__dirname, 'real-phone', 'run-flows.js'));

let n = 0;
function t(name, fn) { fn(); n++; console.log('  ok ' + name); }

const doc = R.loadFlows();
const ids = doc.flows.map((f) => f.id);

t('test name is an [E2E] record', () => assert.ok(doc.testName.startsWith('[E2E] ')));
t('flow ids are unique', () => assert.strictEqual(new Set(ids).size, ids.length));
t('account check is first and stops the run', () => {
  assert.strictEqual(ids[0], 'signed-in-check');
  assert.strictEqual(doc.flows[0].stopRunOnFail, true);
  assert.ok(doc.flows[0].instruction.includes('{{E2E_EMAIL}}'));
});
t('cleanup is last', () => assert.strictEqual(ids[ids.length - 1], 'cleanup'));

for (const f of doc.flows) {
  t(f.id + ': has title, instruction and passWhen', () => {
    for (const k of ['title', 'instruction', 'passWhen']) assert.ok(typeof f[k] === 'string' && f[k].length > 10, k);
  });
  t(f.id + ': every URL is on nobigdealwithjoedeal.com', () => {
    const urls = f.instruction.match(/https?:\/\/[^\s'")]+/g) || [];
    for (const u of urls) assert.strictEqual(new URL(u).hostname, 'nobigdealwithjoedeal.com', u);
  });
  t(f.id + ': no email, password or real phone number in the text', () => {
    assert.ok(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(f.instruction), 'email');
    assert.ok(!/password\s*[:=]/i.test(f.instruction), 'password');
    const phones = f.instruction.match(/\b\d{3}-\d{3}-\d{4}\b/g) || [];
    for (const p of phones) assert.ok(/^\d{3}-555-01\d\d$/.test(p), 'only fictional 555-01xx numbers: ' + p);
  });
  t(f.id + ': only the cleanup flow deletes', () => {
    const says = /\bdelete\b/i.test(f.instruction);
    if (f.id === 'cleanup') {
      assert.ok(says && f.deletes === true);
      assert.ok(f.instruction.includes('{{TEST_NAME}}'));
    } else {
      assert.ok(!says, 'mentions delete');
      assert.ok(!f.deletes);
    }
  });
  t(f.id + ': built instruction starts with the safety rules', () => {
    const s = R.buildInstruction(f, doc, 'e2e@example.test');
    assert.ok(s.startsWith(R.SAFETY_RULES));
    assert.ok(!s.includes('{{'), 'placeholder left');
  });
  if (f.enabled === false) t(f.id + ': off flows say why', () => assert.ok(f.disabledReason && f.disabledReason.length > 10));
}

t('safety rules cover sends, calls, pay, passwords and [E2E]', () => {
  for (const w of ['Send', 'Call', 'Pay', 'password', 'code', '[E2E]', 'delete']) assert.ok(R.SAFETY_RULES.includes(w), w);
});
t('--only still runs the account check first and skips off flows', () => {
  const picked = R.pickFlows(doc, 'customer-page,quick-quote').map((f) => f.id);
  assert.deepStrictEqual(picked, ['signed-in-check', 'customer-page']);
  assert.throws(() => R.pickFlows(doc, 'nope'), /unknown flow id/);
});
t('command is the documented Artemis CLI call', () => {
  const c = R.buildCommand('x', 'flash');
  assert.deepStrictEqual([c.cmd].concat(c.args), ['uv', 'run', 'artemis', 'run', 'x', '--profile', 'flash']);
  assert.throws(() => R.parseArgs(['--profile', 'max']), /flash or pro/);
});

console.log('real-phone-flows: ' + n + ' passed');

/* tests/real-phone-flows-2026-12-17.test.js
 *
 * 2026-12-17, owner (Joe): "start using the Artemis repo for real phone testing"
 * (J-027). tests/real-phone/flows.json holds plain-English flows that Google's
 * Artemis runs on a real Android phone against the live site, so the guard
 * rails live in data a later edit could drop. This suite pins them:
 *   - every instruction gets the fixed safety preamble (no Send, Call, Pay,
 *     password or code; only [E2E] records);
 *   - every address a flow opens is on nobigdealwithjoedeal.com;
 *   - only the cleanup flow may delete, and it names the [E2E] test lead;
 *   - the account check runs first and stops the run if it fails, even with --only;
 *   - no flow carries an email address, password or real phone number (the test
 *     email is filled in from NBD_E2E_EMAIL at run time).
 * Second pass, same day: Joe wants the next level of testing and QC above the
 * Playwright suite, on Gemini's free tier. Also pinned here:
 *   - every instruction ends with the phone QC checklist (layout, thumb-size
 *     taps, keyboard, errors, slowness, confusing copy, totals that don't add up);
 *   - every run asks Artemis for the same structured result (passed, summary,
 *     bugs with severity, screen, what happened, expected, step);
 *   - a flow passes only on Artemis's own passed:true, not on a clean exit;
 *   - a free-tier quota error is recognised so the run stops instead of
 *     failing every later flow; free pauses between flows, paid does not;
 *   - the report lists bugs worst first and shows AI-written text as plain
 *     text (no HTML, no links taken from it).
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
    assert.ok(s.endsWith(R.QC_CHECKLIST), 'QC checklist last');
    assert.ok(s.includes('Pass when: ' + f.passWhen));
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
  assert.deepStrictEqual([c.cmd].concat(c.args), ['uv', 'run', 'artemis', 'run', 'x', '--profile', 'flash',
    '--standalone', '--output-description', R.OUTPUT_DESCRIPTION, '--force-output-synthesis']);
  const full = R.buildCommand('x', 'pro', { testName: 'lead-intake', tracesPath: '/r/lead-intake', serial: 'ABC123' }).args;
  assert.deepStrictEqual(full.slice(-6), ['--test-name', 'lead-intake', '--traces-path', '/r/lead-intake', '--device-serial', 'ABC123']);
  assert.throws(() => R.parseArgs(['--profile', 'max']), /flash or pro/);
});
t('QC checklist covers the real-phone checks', () => {
  for (const w of ['cut off', 'sideways', 'thumb', 'keyboard', 'Save', 'undefined', 'NaN', '5 seconds', 'homeowner', 'total']) {
    assert.ok(R.QC_CHECKLIST.includes(w), w);
  }
});
t('structured result asks for pass, summary and bug fields', () => {
  for (const w of ['"passed"', '"summary"', '"bugs"', '"severity"', '"blocker"', '"major"', '"minor"', '"screen"', '"what_happened"', '"expected"', '"step"']) {
    assert.ok(R.OUTPUT_DESCRIPTION.includes(w), w);
  }
});
t('tier: free pauses between flows, paid does not, both overridable', () => {
  assert.strictEqual(R.parseArgs([]).tier, 'free');
  assert.ok(R.parseArgs([]).pause >= 20);
  assert.strictEqual(R.parseArgs(['--tier', 'paid']).pause, 0);
  assert.strictEqual(R.parseArgs(['--tier', 'free', '--pause', '5']).pause, 5);
  assert.throws(() => R.parseArgs(['--tier', 'gold']), /free or paid/);
  assert.throws(() => R.parseArgs(['--pause', '-1']), /seconds/);
});
t('quota errors are recognised, ordinary failures are not', () => {
  assert.ok(R.isQuotaError('google.genai.errors.ClientError: 429 RESOURCE_EXHAUSTED'));
  assert.ok(R.isQuotaError('Quota exceeded for metric generate_content_free_tier_requests'));
  assert.ok(!R.isQuotaError('Task failed: element not found'));
  assert.ok(!R.isQuotaError(''));
});
t('a clean exit is not a pass: the run reads passed from the result', () => {
  const src = require('fs').readFileSync(path.join(__dirname, 'real-phone', 'run-flows.js'), 'utf8');
  assert.ok(/output\.passed === true/.test(src));
});

const B = require(path.join(__dirname, 'real-phone', 'build-report.js'));
t('report: bugs worst first, AI text shown as plain text', () => {
  const run = {
    runId: 'r1', tier: 'free', profile: 'flash', stoppedAt: null, results: [
      { id: 'lead-intake', ok: true, seconds: 40, output: { passed: true, summary: 'Lead saved.', bugs: [
        { severity: 'minor', screen: 'Lead form', what_happened: 'Label says Adress.', expected: 'Address.', step: 3 },
      ] } },
      { id: 'customer-page', ok: false, seconds: 55, output: { passed: false, summary: 'Tabs <b>stuck</b> | broken', bugs: [
        { severity: 'blocker', screen: 'Customer page', what_happened: 'Photos tab never opens [click](https://evil.test)', expected: 'It opens.', step: 7 },
      ] } },
      { id: 'photo-upload', ok: false, exitCode: 1, seconds: 3, output: null },
    ],
  };
  const md = B.buildReport(run, null);
  assert.ok(md.indexOf('Blocker, Customer page') < md.indexOf('Minor, Lead form'), 'blocker before minor');
  assert.ok(md.includes('1 of 3 flows passed. 2 bugs: 1 blocker, 0 major, 1 minor.'));
  assert.ok(md.includes('Label says Adress. Expected: Address.'));
  assert.ok(md.includes('Photos tab never opens click(link removed). Expected: It opens.'), 'web address removed');
  assert.ok(!/https?:\/\//.test(md), 'no web address from AI text');
  assert.ok(!md.includes('<b>') && !md.includes('](https://evil.test)'), 'no HTML or links from AI text');
  assert.ok(md.includes('Artemis stopped with an error'));
  assert.ok(md.includes('Check each one on the phone'));
});

console.log('real-phone-flows: ' + n + ' passed');

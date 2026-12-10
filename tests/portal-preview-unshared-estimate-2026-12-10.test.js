/* portal-preview-unshared-estimate-2026-12-10.test.js
 *
 * The portal hides an estimate until the rep shares it (functions/portal.js
 * isSharedEstimate), so moving a lead to Est. Sent left the Portal preview
 * showing no estimate and no reason. The preview modal now says so and offers
 * the share. Also pins the two small fixes from the same report: the
 * two-story adder is priced per SQ (not "%"), and Duplicate is one-per-tap.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function assert(label, cond) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label); }
}

// ── _unsharedEstimate: which estimate does the banner offer to share? ──
const helpers = read('docs/pro/js/portal-preview-share.js');
const m = helpers.match(/function _unsharedEstimate\(lead\) \{[\s\S]*?\n  \}\n/);
assert('helper found', !!m);
const sb = { window: { _estimates: [] }, out: null };
vm.createContext(sb);
vm.runInContext(m[0] + '\nthis.f = _unsharedEstimate;', sb);
const ts = (ms) => ({ toMillis: () => ms });
const run = (ests) => { sb.window._estimates = ests; const r = sb.f({ id: 'L1' }); return r ? r.id : null; };

assert('private newest estimate is offered', run([{ id: 'a', leadId: 'L1', createdAt: ts(1) }]) === 'a');
assert('newest one wins', run([{ id: 'a', leadId: 'L1', createdAt: ts(1) }, { id: 'b', leadId: 'L1', createdAt: ts(2) }]) === 'b');
assert('already shared: no banner', run([{ id: 'a', leadId: 'L1', createdAt: ts(1), sharedWithHomeowner: true }]) === null);
assert('out for signature: no banner', run([{ id: 'a', leadId: 'L1', createdAt: ts(1), signatureStatus: 'sent' }]) === null);
assert('sentAt: no banner', run([{ id: 'a', leadId: 'L1', createdAt: ts(1), sentAt: ts(2) }]) === null);
assert('other lead / archived ignored', run([{ id: 'a', leadId: 'L2', createdAt: ts(1) }, { id: 'b', leadId: 'L1', createdAt: ts(2), deleted: true }]) === null);

// The gate it mirrors must stay what the server uses.
const server = read('functions/portal.js');
assert('mirrors server share signals', /SHARED_SIG = \['sent', 'viewed', 'signed', 'declined', 'expired'\]/.test(server));

// ── Two-story adder is a per-SQ dollar rate, not a percentage ──
const cat = read('docs/pro/js/estimate-catalog-xactimate.js');
assert('adder named per SQ, unit SQ', /code:'LAB ADR-2S', name:'Two-Story Labor Adder \(per SQ\)'[^\n]*unit:'SQ'/.test(cat));

// ── Duplicate: a double tap writes one copy ──
const ops = read('docs/pro/js/estimate-crm-ops.js');
const dm = ops.match(/const _duplicating[\s\S]*?\n\}\n/);
let calls = 0, release;
const sb2 = {
  window: { _estimates: [{ id: 'e1' }], _duplicateEstimate: () => { calls++; return new Promise((r) => { release = () => r('new'); }); } },
  showToast: () => {}
};
vm.createContext(sb2);
vm.runInContext(dm[0] + '\nthis.dup = duplicateEstimateAction;', sb2);
(async () => {
  const p1 = sb2.dup('e1'); const p2 = sb2.dup('e1');
  release(); await p1; await p2;
  assert('double tap duplicates once', calls === 1);
  const p3 = sb2.dup('e1'); release(); await p3;
  assert('a later tap works again', calls === 2);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

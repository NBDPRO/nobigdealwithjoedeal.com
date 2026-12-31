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
const server = read('functions/signing-records.js');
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

  // ── Opening a preview never depends on the share bar loading ──
  // _openPreviewModal puts the overlay on the page and then asks for the bar (a lazy script appended to
  // document.head). The bar is an extra: a document with no head, or an append that throws, must still
  // leave the preview open. (portal-preview-not-a-view-2026-12-10 loads this file with a head-less fake.)
  const nullEl = () => {
    const p = new Proxy(function () {}, {
      get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === 'style' || k === 'dataset' ? {} : p),
      apply: () => p, set: () => true, construct: () => p,
    });
    return p;
  };
  const previewWith = async (makeHead) => {
    const scripts = []; const onPage = [];
    const doc = {
      createElement: (tag) => (tag === 'script' ? { tagName: 'script' } : nullEl()), getElementById: () => null,
      body: { appendChild: (n) => { onPage.push(n); }, removeChild() {} },
      addEventListener() {}, removeEventListener() {}, execCommand: () => true,
    };
    if (makeHead) doc.head = makeHead(scripts);
    const win = {
      showToast() {}, _leads: [{ id: 'L1', firstName: 'Sam' }], navigator: {}, document: doc,
      location: { origin: 'https://example.test' }, setTimeout: () => 0, clearTimeout() {},
      addEventListener() {}, removeEventListener() {}, open() {}, console,
      _mintPortalUrl: async () => 'https://example.test/pro/portal.html?token=T1',
    };
    win.window = win;
    vm.runInContext(read('docs/pro/js/portal-link-helpers.js'), vm.createContext(win));
    let threw = null;
    try { await win.PortalLinkHelpers.previewForLead('L1'); } catch (e) { threw = e; }
    return { threw, onPage, scripts };
  };
  let pv = await previewWith(null);
  assert('no document.head: the preview still opens (the share bar is an extra)', !pv.threw && pv.onPage.length === 1);
  pv = await previewWith(() => ({ appendChild() { throw new Error('append refused'); } }));
  assert('a head whose append throws: the preview still opens', !pv.threw && pv.onPage.length === 1);
  pv = await previewWith((scripts) => ({ appendChild: (n) => { scripts.push(n); } }));
  assert('normal page: the share bar script is still requested once, from the lazy file',
    !pv.threw && pv.onPage.length === 1 && pv.scripts.length === 1 && /\/pro\/js\/portal-preview-share\.js\?v=\d+$/.test(pv.scripts[0].src));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

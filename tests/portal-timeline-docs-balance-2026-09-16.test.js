/* tests/portal-timeline-docs-balance-2026-09-16.test.js
 *
 * Covers the three server-side additions from the homeowner-portal deep
 * dive (2026-09-16): dated stage-history milestones, the documents shelf's
 * visibility gate, and the balance-due card never rendering a dead button.
 *
 * Same house style as portal-scheduled-date.test.js: lift the pure
 * functions out of functions/portal.js and docs/pro/js/portal.js with vm
 * rather than importing the file (portal.js pulls in firebase-admin at
 * module scope, which this suite has no emulator for), and assert wiring
 * shape against the raw source text for the parts that aren't standalone
 * functions.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const PORTAL_FN = read('functions/portal.js');
const PORTAL = read('docs/pro/js/portal.js');

let passed = 0, failed = 0;
function assert(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}
function group(name, fn) { console.log('\n' + name); fn(); }

function liftBetween(src, startMarker, endMarker, fromIndex) {
  const start = src.indexOf(startMarker, fromIndex || 0);
  if (start < 0) return null;
  const end = src.indexOf(endMarker, start);
  return end < 0 ? null : src.slice(start, end + endMarker.length);
}

/* ── milestoneDatesFor lives in functions/homeowner-progress.js since the
   2026-10-03 9-step rebuild and the document rule in
   functions/portal-doc-policy.js since 2026-12-22 (pure modules — required,
   not lifted) ── */
const { milestoneDatesFor } = require(path.join(ROOT, 'functions', 'homeowner-progress.js'));
const { isDocVisibleToHomeowner: isDocVisible } = require(path.join(ROOT, 'functions', 'portal-doc-policy.js'));

group('Both helpers are present', () => {
  assert('milestoneDatesFor is exported by homeowner-progress.js', typeof milestoneDatesFor === 'function');
  assert('portal.js uses it for the view', /milestoneDates: milestoneDatesFor\(lead\)/.test(PORTAL_FN));
  assert('the document rule is exported by portal-doc-policy.js', typeof isDocVisible === 'function');
});

/* ══════════════════════════════════════════════════════════════════
   1. milestoneDatesFor — first entry wins on a bounce-back
   ══════════════════════════════════════════════════════════════════ */
group('milestoneDatesFor: first-reached date, not last', () => {
  // A lead that reached "Build" (install_in_progress), got bounced back to
  // "Signed" (job_created — a stage that ALSO maps to signed) for a
  // re-schedule, then re-advanced. The date the homeowner sees for each step
  // must be the FIRST time they reached it, not overwritten by the bounce.
  const lead = {
    stageHistory: [
      { from: 'new', to: 'inspected', timestamp: '2026-09-01T12:00:00.000Z' },
      { from: 'inspected', to: 'contract_signed', timestamp: '2026-09-05T12:00:00.000Z' },
      { from: 'contract_signed', to: 'install_in_progress', timestamp: '2026-09-10T12:00:00.000Z' },
      // Bounce back to a stage that ALSO maps to signed — must NOT push the
      // signed date forward to this later time.
      { from: 'install_in_progress', to: 'job_created', timestamp: '2026-09-12T12:00:00.000Z' },
      { from: 'job_created', to: 'install_in_progress', timestamp: '2026-09-14T12:00:00.000Z' },
    ]
  };
  const dates = milestoneDatesFor(lead);
  assert('inspection keeps its one date', dates.inspection === '2026-09-01T12:00:00.000Z', JSON.stringify(dates));
  assert('signed keeps the FIRST time it was reached (Sept 5), not the Sept 12 bounce-back',
    dates.signed === '2026-09-05T12:00:00.000Z', JSON.stringify(dates));
  assert('build keeps the first time it was reached (Sept 10), not the Sept 14 re-entry',
    dates.build === '2026-09-10T12:00:00.000Z', JSON.stringify(dates));
  assert('review was never reached — no date at all (not null, not undefined-as-a-key)',
    !('review' in dates), JSON.stringify(dates));
});

group('milestoneDatesFor: defensive on malformed/absent history', () => {
  assert('no stageHistory at all → {}', JSON.stringify(milestoneDatesFor({})) === '{}');
  assert('stageHistory not an array → {}', JSON.stringify(milestoneDatesFor({ stageHistory: 'nope' })) === '{}');
  assert('a custom tenant stage not in STAGE_TO_STEP is skipped, not crashing',
    JSON.stringify(milestoneDatesFor({ stageHistory: [{ to: 'tenant_custom_stage_xyz', timestamp: '2026-09-01T00:00:00.000Z' }] })) === '{}');
  assert('a Firestore-Timestamp-shaped entry (not a plain string) is skipped — timestamp is always new Date().toISOString() per stage-write.js',
    JSON.stringify(milestoneDatesFor({ stageHistory: [{ to: 'inspected', timestamp: { seconds: 123, nanoseconds: 0 } }] })) === '{}');
  assert('an entry missing `to` is skipped',
    JSON.stringify(milestoneDatesFor({ stageHistory: [{ timestamp: '2026-09-01T00:00:00.000Z' }] })) === '{}');
});

/* ══════════════════════════════════════════════════════════════════
   2. _isDocVisibleToHomeowner — defaults closed for uploads
   ══════════════════════════════════════════════════════════════════ */
// 2026-12-22: nothing is visible by itself any more, generated or not (the
// `generated` flag this used to key on had no writer). Which kinds may be
// shared is covered in tests/portal-customer-view-2026-12-22.test.js.
group('_isDocVisibleToHomeowner: a generated document needs the rep\'s share too', () => {
  assert('a generated contract, not shared → NOT visible',
    isDocVisible({ generated: true, type: 'contract', htmlPath: 'documents/u/l/a.html' }) === false);
  assert('the same contract, shared → visible',
    isDocVisible({ type: 'contract', htmlPath: 'documents/u/l/a.html', sharedWithHomeowner: true }) === true);
});

group('_isDocVisibleToHomeowner: uploads default CLOSED', () => {
  assert('not generated, no sharedWithHomeowner field → NOT visible (the opt-in default)',
    isDocVisible({}) === false);
  assert('not generated, sharedWithHomeowner explicitly false → NOT visible',
    isDocVisible({ generated: false, sharedWithHomeowner: false }) === false);
  assert('not generated, sharedWithHomeowner true → visible (the rep opted it in)',
    isDocVisible({ generated: false, sharedWithHomeowner: true }) === true);
  // Truthy-but-not-boolean-true must NOT satisfy a strict === true gate —
  // this is exactly the kind of loose-equality drift that let a legacy
  // string stage slip through progressKeyFor's own gate (see that
  // function's 2026-09-08 comment in this same file).
  assert('sharedWithHomeowner as the STRING "true" does not count — strict boolean only',
    isDocVisible({ sharedWithHomeowner: 'true' }) === false);
});

group('_isDocVisibleToHomeowner: soft-delete overrides everything', () => {
  assert('deleted:true hides an otherwise-generated row',
    isDocVisible({ generated: true, deleted: true }) === false);
  assert('deleted:true hides an otherwise-shared row',
    isDocVisible({ sharedWithHomeowner: true, deleted: true }) === false);
  assert('null/undefined input does not throw and is not visible',
    isDocVisible(null) === false && isDocVisible(undefined) === false);
});

/* ══════════════════════════════════════════════════════════════════
   3. ONE gate, not two — the exact drift progressKeyFor's own history warns about
   ══════════════════════════════════════════════════════════════════ */
group('The visibility gate is defined once and reused, not re-implemented', () => {
  const defCount = (PORTAL_FN.match(/isDocVisibleToHomeowner: _isDocVisibleToHomeowner, docTitle, signedTitle \} = require\('\.\/portal-doc-policy'\)/g) || []).length;
  assert('_isDocVisibleToHomeowner has one definition, in portal-doc-policy.js', defCount === 1, 'found ' + defCount);
  const useCount = (PORTAL_FN.match(/_isDocVisibleToHomeowner(?!\s*\()/g) || []).length
    + (PORTAL_FN.match(/\.filter\(_isDocVisibleToHomeowner\)/g) || []).length;
  assert('used by both the shelf-list build and getPortalDocumentHtml\'s re-check',
    /\.filter\(_isDocVisibleToHomeowner\)/.test(PORTAL_FN) && /if \(!_isDocVisibleToHomeowner\(meta\)\)/.test(PORTAL_FN));
});

/* ══════════════════════════════════════════════════════════════════
   4. _milestoneDateLabel (client) — short dates, defensive on bad input
   ══════════════════════════════════════════════════════════════════ */
const labelSrc = liftBetween(PORTAL, 'function _milestoneDateLabel(iso) {', '\n  }');
group('_milestoneDateLabel is present and liftable', () => {
  assert('found _milestoneDateLabel in docs/pro/js/portal.js', !!labelSrc);
});
if (labelSrc) {
  const ctx2 = { Date, String, isNaN };
  vm.createContext(ctx2);
  vm.runInContext(labelSrc + '\nthis.__l = _milestoneDateLabel;', ctx2);
  const label = ctx2.__l;

  group('_milestoneDateLabel: formats and defends', () => {
    const year = new Date().getFullYear(), sep3 = (y) => label(y + '-09-03T12:00:00.000Z');   // was 2026 written in: red from 2027-01-01
    assert('a same-year ISO date formats without a year',
      /Sep/.test(sep3(year)) && !/\d{4}/.test(sep3(year)),
      sep3(year));
    assert('an earlier year is shown', sep3(year - 1).includes(String(year - 1)), sep3(year - 1));
    assert('non-string input returns null, not a thrown error', label(undefined) === null && label(123) === null);
    assert('an unparseable string returns null, never "Invalid Date"',
      label('not a date') === null, String(label('not a date')));
  });
}

/* ══════════════════════════════════════════════════════════════════
   5. The balance card never renders a dead "Pay Now" button
   ══════════════════════════════════════════════════════════════════ */
group('Balance card: no button at all without a real link', () => {
  // 2026-10-07: a "nothing is due yet" card (KY hold / waiting on the
  // carrier's numbers) renders first; the Balance/Deposit Due card follows.
  // 2026-10-07 (R6-2-6): the pay line moved into balancePayActionHtml(b),
  // which the card calls with its balance; its behaviour (pending / ask the
  // rep / Pay Now) is run in tests/portal-after-signing-2026-10-07.test.js.
  // 2026-11-04: a bank payment in flight (processingCents) gets its own card
  // first and this one is skipped (tests/portal-pay-panel-2026-11-04.test.js).
  const card = liftBetween(PORTAL, "if (bal && !_nothingDue && !_processingCents) {", "\n      }\n");
  const block = liftBetween(PORTAL, "function balancePayActionHtml(b) {", "\n  }\n");
  assert('found the balance-card render block', !!block && !!card && /balancePayActionHtml\(bal\)/.test(card));
  if (block) {
    assert('the Pay Now action is gated on the balance\'s stripePaymentLink specifically',
      /const url = b && safeUrl\(b\.stripePaymentLink\);\s*if \(url\)/.test(block), block);
    assert('the fallback branches are messages, not buttons — no <a> or <button> in them',
      /return '<p class="portal-pay-wait"[^']*'/.test(block) && !/return '<p[^;]*<(a|button)[ >]/.test(block), block);
    assert('the link branch actually renders an anchor to the link, target=_blank',
      /<a class="btn[^"]*" href="'\s*\+\s*esc\(url\)[\s\S]*?target="_blank"/.test(block), block);
  }
});

group('Balance card: server never mints a payment link, only reads one', () => {
  const buildBlock = liftBetween(PORTAL_FN, '// Balance due / pay (2026-09-16)', 'const view = {');
  assert('found the server-side balance build', !!buildBlock);
  if (buildBlock) {
    assert('no Stripe API call anywhere in the balance build (read-only, per the approved plan)',
      !/stripe\.paymentLinks\.create|getStripe\(\)/.test(buildBlock), buildBlock);
    // 2026-10-03: the link comes from ky-insurance-law.js payUrlUnlessHeld
    // (stripePaymentLink OR stripeHostedUrl, '' under the Kentucky hold) and
    // is still only accepted when it is an https URL. Behaviour is tested in
    // tests/money-getting-paid-2026-10-03.test.js.
    assert('the pay link is only accepted when it is already an https URL',
      // 2026-10-06 (R2-2-6): the https test lives in invoice-charge.js
      // portalBalanceCard, which the card is built from.
      /InvoiceCharge\.portalBalanceCard\(_unpaidInvoice, _payUrl, _kyHold\)/.test(buildBlock)
      && /\/\^https:\\\/\\\/\/i\.test\(String\(payUrl/.test(fs.readFileSync(path.join(__dirname, '..', 'functions', 'invoice-charge.js'), 'utf8'))
      && /KyLaw\.payUrlUnlessHeld\(lead, _unpaidInvoice,/.test(buildBlock), buildBlock);
  }
});

console.log('\n──────────────────────────────────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);

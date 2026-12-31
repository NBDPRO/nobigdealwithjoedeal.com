/**
 * tests/estimate-view-details-2026-12-21.test.js
 *
 * WHY (Grok QA 2026-12-20, sweep 4D, J-037): the homeowner's estimate page showed only a total. An estimate saved
 * without its own owner / address named neither, the page said "good for 30 days from the date issued" without
 * the dates, nothing said how to reach the company, and "Loading your estimate…" sat as one line for seconds.
 *
 * THE RULES
 *   A. functions/portal.js getEstimateForView: owner and address fall back to the token's own lead; the company
 *      block carries the tenant's own brand.contact phone and email, NBD's only for NBD, none for a tenant that
 *      set none.
 *   B. docs/pro/js/estimate-view.js: "Valid through" = the saved validThrough, else issued + 30 days, beside "Issued"; the footer names the
 *      company with tel: / mailto: links; the loading state is placeholder bars; a load gives up after 10 s.
 *   C. getHomeownerPortalView sends the same phone / email for the portal footer.
 *
 * Every rule runs the real code (the lift-and-run harness of tests/estimate-view-tenant-identity-2026-11-08).
 * Zero deps. Run: node tests/estimate-view-details-2026-12-21.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n       ' + String(detail).slice(0, 500) : '')); }
}
const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const portalSrc = read('functions/portal.js');

// ── A. server ─────────────────────────────────────────────────────────
// The handler's tail, from the redacted view to the response, run with stubbed pricing helpers.
const fnAt = portalSrc.indexOf('exports.getEstimateForView');
const start = portalSrc.indexOf('    const priced = portalPriced(est);', fnAt);
const end = portalSrc.indexOf('res.status(200).json({ estimate: safeEstimate, company })', start);
const tail = (fnAt >= 0 && start > fnAt && end > start) ? portalSrc.slice(start, end) : null;
const helper = (name) => { const m = new RegExp('function ' + name + '\\([^)]*\\) \\{[^\\n]*\\n').exec(portalSrc); return m ? m[0] : ''; };

async function view({ est, tokLead, profile }) {
  const tok = { leadId: 'L1', ownerUid: 'rep-1' };
  const db = { doc(p) { return { get: async () => (p.startsWith('companyProfile/')
    ? { exists: !!profile, data: () => profile } : { exists: !!tokLead, data: () => tokLead }) }; } };
  const sb = {
    db, tok, token: 'T', tokLead, est, estSnap: { id: 'est1' }, PORTAL_NBD_OWNER_UID: NBD_UID, PORTAL_TIERS: ['good', 'better'], logger: { warn() {} },
    portalPriced: (e) => e, buildDisplayRows: () => [], buildDocLineItems: () => [], tierApplies: () => false, minRoofNote: require('../functions/customer-estimate-rows').minRoofNote, taxNote: () => '', packageAddOns: () => null,
    safeDepositPlan: () => null, String, RegExp, Number, Array, Object, require: (m) => require(m.replace(/^\.\//, '../functions/')),
  };
  sb.PF = { estimatePhotos: () => [] };   // portal-files-2026-12-30.test.js runs the real one
  sb.estimatePageNextStep = async () => null;   // signed-work-2026-12-30.test.js runs the real one
  sb.estimatePricePending = async () => false;   // portal-page-polish-2026-12-22.test.js runs the real one
  return vm.runInNewContext('(async () => {\n' + helper('evLeadText') + tail + '\nreturn { safeEstimate, company };\n})()', sb, { filename: 'getEstimateForView-tail.js' });
}

async function serverSection() {
  console.log('\nA. getEstimateForView (functions/portal.js)');
  ok('the handler tail and evLeadText are found', !!tail && !!helper('evLeadText'));
  if (!tail) return;
  let r = await view({ est: { grandTotal: 100 }, tokLead: { companyId: 'co-x', firstName: 'Dana', lastName: 'Reyes', address: '12 Elm St, Mason, OH' }, profile: null });
  ok("an estimate with no owner / address shows the lead's own", r.safeEstimate.owner === 'Dana Reyes' && r.safeEstimate.addr === '12 Elm St, Mason, OH', JSON.stringify(r.safeEstimate));
  r = await view({ est: { grandTotal: 100, owner: 'Pat Lee', addr: '9 Oak Ave' }, tokLead: { companyId: 'co-x', firstName: 'Dana', address: 'x' }, profile: null });
  ok("the estimate's own owner / address win", r.safeEstimate.owner === 'Pat Lee' && r.safeEstimate.addr === '9 Oak Ave');
  ok('another company with no profile: no phone or email made up', r.company.phone === '' && r.company.email === '', JSON.stringify(r.company));
  r = await view({ est: {}, tokLead: { companyId: 'co-x' }, profile: { brand: { legalName: 'Oaks Roofing', contact: { phone: ' (513) 555-0100 ', email: 'office@oaks.example' } } } });
  ok("a tenant's own phone and email", r.company.phone === '(513) 555-0100' && r.company.email === 'office@oaks.example', JSON.stringify(r.company));
  r = await view({ est: {}, tokLead: { companyId: 'co-x' }, profile: { brand: { legalName: 'Oaks', contact: { email: 'not an email <x>' } } } });
  ok('a malformed email is dropped', r.company.email === '', JSON.stringify(r.company));
  r = await view({ est: {}, tokLead: { companyId: NBD_UID }, profile: null });
  ok("NBD with no profile contact: NBD's phone and info@", r.company.phone === '(859) 420-7382' && r.company.email === 'info@nobigdealwithjoedeal.com', JSON.stringify(r.company));
}

// ── B. client ─────────────────────────────────────────────────────────
async function renderView(payload, opts) {
  const o = opts || {};
  const root = { _h: '', set innerHTML(v) { this._h = String(v); }, get innerHTML() { return this._h; }, addEventListener() {}, querySelector() { return null; } };
  const timers = [];
  let abortedWith = null;
  const sb = {
    document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '', documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
    location: { hostname: 'example.test', search: '?token=abcdefghij1234&estimateId=est1', origin: 'https://example.test' },
    history: { length: 1, back() {} }, URLSearchParams, URL, JSON, Math, Number, String, Promise, Date, isNaN,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    AbortController: class { constructor() { this.signal = {}; } abort() { abortedWith = 'abort'; } },
    console: { log() {}, warn() {}, error() {} },
    fetch: () => (o.hang ? new Promise(() => {}) : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payload) })),
  };
  sb.window = sb;
  vm.runInNewContext(read('docs/pro/js/estimate-view.js'), sb, { filename: 'estimate-view.js' });
  const loadingHtml = root.innerHTML;
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  return { html: root.innerHTML, loadingHtml, timers, aborted: () => abortedWith };
}

async function clientSection() {
  console.log('\nB. estimate-view.js (homeowner page)');
  const nbd = { name: 'No Big Deal Home Solutions', isNbd: true, logoUrl: null, colors: null, phone: '(859) 420-7382', email: 'info@nobigdealwithjoedeal.com' };
  let r = await renderView({ estimate: { number: 'E-12', grandTotal: 100, createdAt: '2026-12-01T15:00:00.000Z' }, company: nbd });
  ok('the meta line has the number, issued day and the day it stops being good',
    r.html.includes('E-12 · Issued December 1, 2026 · Valid through December 31, 2026'), r.html.slice(0, 600));
  ok('the footer names the company with a tap-to-call and a mail link',
    r.html.includes('<span class="ev-foot-contact">No Big Deal Home Solutions · <a href="tel:8594207382">(859) 420-7382</a> · <a href="mailto:info@nobigdealwithjoedeal.com">info@nobigdealwithjoedeal.com</a></span>'),
    (r.html.match(/<div class="ev-foot">[\s\S]*$/) || [''])[0]);
  r = await renderView({ estimate: { number: 'E-13', grandTotal: 100, createdAt: '2026-12-01T15:00:00.000Z', validThrough: '2027-01-15' }, company: nbd });
  ok('a saved valid-through date wins over issued + 30 (Lincoln J-049 X2)',
    r.html.includes('E-13 · Issued December 1, 2026 · Valid through January 15, 2027'), r.html.slice(0, 600));
  r = await renderView({ estimate: { number: 'E-14', grandTotal: 100, createdAt: '2026-12-01T15:00:00.000Z', validThrough: '2027-02-30' }, company: nbd });
  ok('a saved date that is not a real day falls back to issued + 30',
    r.html.includes('Valid through December 31, 2026') && !r.html.includes('Good until'));
  r = await renderView({ estimate: { grandTotal: 100 }, company: { name: 'Oaks Roofing', isNbd: false, phone: '', email: '' } });
  ok('a company with no phone or email: no contact line, no Valid through without a date',
    !r.html.includes('ev-foot-contact') && !r.html.includes('Valid through'));

  // A roof billed at the company's minimum squares (2026-12-27): the page says so under the packages.
  const min = await view({ est: { grandTotal: 9000, prices: { good: 8000, better: 9000 }, roofMin: { sq: 14, sqft: 1000, cost: 1 } }, tokLead: { companyId: 'co-x' }, profile: null });
  const NOTE = 'Minimum pricing applies: priced at 14 roofing squares. Roof size used for this estimate: 1,000 square feet before waste. One roofing square = 100 square feet.';
  ok('the server sends the sentence, never the saved numbers behind it', min.safeEstimate.roofMinNote === NOTE && !('roofMin' in min.safeEstimate), JSON.stringify(min.safeEstimate));
  r = await renderView({ estimate: min.safeEstimate, company: nbd });
  ok('...and the homeowner page prints it once', r.html.split(NOTE).length === 2, r.html.slice(0, 900));
  r = await renderView(null, { hang: true });
  ok('while loading: placeholder bars, with the words kept for screen readers',
    (r.loadingHtml.match(/class="ev-skel /g) || []).length >= 5 && /<span class="ev-sr">Loading your estimate…<\/span>/.test(r.loadingHtml), r.loadingHtml);
  const t = r.timers.find((x) => x.ms === 10000);
  ok('a load that never answers gives up after 10 s', !!t, JSON.stringify(r.timers.map((x) => x.ms)));
  if (t) { t.fn(); ok('...by aborting the request', r.aborted() === 'abort'); }
}

// ── C. portal view ────────────────────────────────────────────────────
function portalSection() {
  console.log('\nC. getHomeownerPortalView (functions/portal.js)');
  // The company block of the portal response, run with the tenant's contact in scope.
  const at = portalSrc.indexOf('        // How to reach the company, for the portal footer');
  const stop = portalSrc.indexOf('        // NBD-only features', at);
  const lines = at > 0 && stop > at ? portalSrc.slice(at, stop) : '';
  ok('the portal footer contact fields are found', !!lines);
  if (!lines) return;
  const run = (tenantContact, isNbd) => vm.runInNewContext(helper('evLeadText') + helper('evEmail')
    + '({\n' + lines + '})', { tenantContact, _portalIsNbd: isNbd, EV_NBD_PHONE: '(859) 420-7382', EV_NBD_EMAIL: 'info@nobigdealwithjoedeal.com' });
  let c = run({ phone: '(513) 555-0100', email: 'office@oaks.example' }, false);
  ok("a tenant's portal: its own phone and email", c.phone === '(513) 555-0100' && c.email === 'office@oaks.example', JSON.stringify(c));
  c = run({}, false);
  ok("a tenant that set none: none (never NBD's)", c.phone === '' && c.email === '', JSON.stringify(c));
  c = run({}, true);
  ok("NBD's portal: NBD's phone and info@", c.phone === '(859) 420-7382' && c.email === 'info@nobigdealwithjoedeal.com', JSON.stringify(c));
}

(async () => {
  await serverSection();
  await clientSection();
  portalSection();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.error('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

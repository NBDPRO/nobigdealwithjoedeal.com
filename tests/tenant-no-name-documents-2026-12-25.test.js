/**
 * tests/tenant-no-name-documents-2026-12-25.test.js — J-006 SWP-007 (Lincoln, 2026-12-25).
 *
 * A signed-in company that is not NBD and never set a legal name got a blank
 * brand from _brand() (#3576), but the documents it generated still printed
 * NBD's name, phone, email, site and tagline: each renderer read a blank legal
 * name as "this is NBD". The brand now carries a notPlatform mark, and the
 * renderers honour it. This renders real output from the real files:
 * a change order and an invoice (document generator), the photo report brand
 * and a customer email, for that company and, as a control, for NBD.
 * Run: node tests/tenant-no-name-documents-2026-12-25.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, extra) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  — ' + String(extra).slice(0, 300) : '')); } }

const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const NBD_MARKS = ['No Big Deal', '420-7382', 'info@nobigdealwithjoedeal.com', 'nobigdealwithjoedeal.com', 'We\'ve Got You Covered'];
const leaks = (txt) => NBD_MARKS.filter((m) => String(txt).indexOf(m) !== -1);

// The real company-profile.js, signed in as `ident`, with no saved profile.
function profileWin(ident) {
  const store = {};
  const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const win = Object.assign({ addEventListener() {}, removeEventListener() {}, localStorage: ls }, ident || {});
  win.window = win;
  vm.runInNewContext(K.read('docs/pro/js/company-profile.js'), { window: win, localStorage: ls, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON }, { filename: 'company-profile.js' });
  win._companyProfile = win.NBD_COMPANY_PROFILE_DEFAULTS;
  return win;
}
const acme = profileWin({ _user: { uid: 'acme1' }, _userClaims: { companyId: 'acme1' } });
const nbd = profileWin({ _user: { uid: OWNER }, _userClaims: { companyId: OWNER } });

function docgen(pw) {
  const win = { _brand: () => pw._brand(), _isNbdPlatformTenant: () => pw._isNbdPlatformTenant() };
  win.window = win;
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
  const sb = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: el, body: el() }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON };
  vm.runInNewContext(K.read('docs/pro/js/document-generator.js'), sb, { filename: 'document-generator.js' });
  vm.runInNewContext(K.read('docs/pro/js/document-generator-templates.js'), sb, { filename: 'document-generator-templates.js' });
  return win.NBDDocGen;
}
const DATA = { homeownerName: 'Dana Smith', address: '123 Main St', leadId: 'L1', originalContractNumber: 'C-1', originalContractDate: '2026-12-01', changeOrderNumber: 'CO-1', changesDescription: 'Add drip edge', originalTotal: 10000, scheduleImpact: 'None' };
function render(dg, method) { try { return dg[method](Object.assign({}, DATA)); } catch (e) { return 'RENDER_ERROR: ' + e.message; } }

console.log('\nA company with no legal name: its documents carry none of NBD\'s details');
const aDg = docgen(acme), nDg = docgen(nbd);
const aCo = aDg._resolveCompany();
ok('control: that company\'s brand is blank and marked as not NBD', acme._brand().notPlatform === true && acme._brand().legalName === '');
ok('document company: blank name, phone, email, site and tagline', aCo.name === '' && aCo.phone === '' && aCo.email === '' && aCo.website === '' && aCo.tagline === '', JSON.stringify(aCo));
['renderChangeOrder', 'renderInvoice'].forEach((m) => {
  const a = render(aDg, m), n = render(nDg, m);
  ok(m + ': renders for that company', a.indexOf('RENDER_ERROR') !== 0 && a.length > 500, a.slice(0, 120));
  ok(m + ': no NBD name, phone, email, site or tagline', leaks(a).length === 0, leaks(a).join(', '));
  ok(m + ': NBD\'s own still prints NBD\'s name and phone', n.indexOf('No Big Deal') !== -1 && n.indexOf('420-7382') !== -1);
});

// Photo report: its BRAND block, run against each company's _brand().
function photoBrand(pw) {
  const src = K.read('docs/pro/js/photo-report.js');
  const a = src.indexOf('  function _isNbdBrand(b)'), b = src.indexOf('\n  };', a);
  return vm.runInNewContext('var window = this.win; function _brandRaw() { return window._brand() || {}; }\n' + src.slice(a, b + 5) + '\n({ name: BRAND.name, phone: BRAND.phone, email: BRAND.email, website: BRAND.website, tagline: BRAND.tagline });', { win: { _brand: () => pw._brand() } });
}
const pA = photoBrand(acme), pN = photoBrand(nbd);
ok('photo report: no NBD details for that company', leaks(JSON.stringify(pA)).length === 0 && pA.phone === '', JSON.stringify(pA));
ok('photo report: NBD unchanged', pN.name === 'No Big Deal Home Solutions' && pN.phone === '(859) 420-7382');

// Customer email: the real template filler.
function email(pw) {
  const win = { _brand: () => pw._brand(), _user: { displayName: 'Riley' }, addEventListener() {} };
  win.window = win;
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, querySelector() { return null; } });
  vm.runInNewContext(K.read('docs/pro/js/email_system.js'), { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, body: el() }, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON }, { filename: 'email_system.js' });
  return win.emailSystem.populateTemplate('estimateReady', { customerName: 'Dana', damageType: 'roof' });
}
const eA = email(acme), eN = email(nbd);
ok('customer email: no NBD name, phone, email or site for that company', eA && leaks(eA.subject + eA.body).length === 0, eA && leaks(eA.subject + eA.body).join(', '));
ok('customer email: NBD\'s still names NBD', eN && (eN.subject + eN.body).indexOf('No Big Deal') !== -1);

// ── Lincoln, 2026-12-26 recheck ──────────────────────────────────────────
console.log('\nThe options page, the proposal note and the signing email');
// 1-7: job-templates-ui.js companyName() (the homeowner options page and the
// "Prepared with ..." proposal note). Its two functions, run against each _brand().
function jtCompanyName(pw) {
  const src = K.read('docs/pro/js/job-templates-ui.js');
  const grab = (name) => { const a = src.indexOf('  function ' + name + '()'); return src.slice(a, src.indexOf('\n  }\n', a) + 4); };
  return vm.runInNewContext('var window = this.win;\n' + grab('brandCtx') + grab('companyName') + '\ncompanyName();', { win: { _brand: () => pw._brand(), _companyProfile: pw._companyProfile } });
}
ok('options page / proposal note: no company name for that company, never NBD\'s', jtCompanyName(acme) === '', jtCompanyName(acme));
ok('options page / proposal note: NBD keeps its name', /No Big Deal/.test(jtCompanyName(nbd)), jtCompanyName(nbd));
// Signing email (remote-signing.js): with no tenant name and no rep name it falls
// to esign-logic senderName(), which names NBD only for NBD's own key.
const ESL = require('../functions/esign-logic');
ok('signing email: a company with no name and no rep is not given NBD\'s name', ESL.senderName('', 'acme1') === '');
ok('signing email: NBD keeps its name', ESL.senderName('', OWNER) === 'No Big Deal Home Solutions');

// ── #3693's finding, 2026-12-26 ──────────────────────────────────────────
console.log('\nThe contract and proposal clauses that name the contractor');
// _legal() swapped "NBD" in three clauses for the merged legal name, which for a
// company with no name of its own is NBD's: "No Big Deal Home Solutions reserves
// the right to adjust pricing" on its contract and proposal.
const PARTY = ['changeOrderClause', 'materialsWarrantyDisclaimer', 'limitationOfLiability'];
const aL = acme._legal(), nL = nbd._legal(), D0 = nbd.NBD_COMPANY_PROFILE_DEFAULTS;
ok('clauses: that company\'s name NBD nowhere, by either name', PARTY.every((k) => !/No Big Deal|\bNBD\b/.test(aL[k])), PARTY.map((k) => aL[k]).join(' | '));
ok('clauses: NBD\'s own three clauses are unchanged', PARTY.every((k) => nL[k] === D0[k]));
const oaks = profileWin({ _user: { uid: 'oaks1' }, _userClaims: { companyId: 'oaks1' } });
oaks._companyProfile = Object.assign({}, oaks.NBD_COMPANY_PROFILE_DEFAULTS, { brand: Object.assign({}, oaks.NBD_COMPANY_PROFILE_DEFAULTS.brand, { legalName: 'Oaks Roofing LLC' }) });
ok('clauses: a named company still gets its own name', /Oaks Roofing LLC reserves the right/.test(oaks._legal().changeOrderClause), oaks._legal().changeOrderClause);
['renderProposal', 'renderContract'].forEach((m) => {
  let a; try { a = aDg[m](Object.assign({}, DATA, { companyProfile: aL })); } catch (e) { a = 'RENDER_ERROR: ' + e.message; }
    const hit = String(a).match(/(No Big Deal Home Solutions|NBD)('s)? (reserves the right|workmanship warranty|total liability)/);
  ok(m + ': its clauses name no NBD as the contractor', a.indexOf('RENDER_ERROR') !== 0 && !hit, hit ? hit[0] : a.slice(0, 160));
});

// ── Lincoln, 2026-12-26 recheck 2 (fixes 1-6) ────────────────────────────
console.log('\nThe extended documents, the document prefix and the proposal note');
// Every renderer below, for the company with no name and for NBD. The company's
// copies carry none of NBD's names, its Pledge or its "Fully Insured" line;
// NBD's still carry NBD's own.
const NBD_ID = /\bNBD\b|No Big Deal|Fully Insured|Why Choose \?|Prepared with \./i;
const PROBE = process.env.PROBE === '1';
['renderWarrantyCertificate', 'renderCompanyIntro', 'renderWorkAuthorization', 'renderCertificateOfCompletion', 'renderPaymentAgreement', 'renderDoorHanger', 'renderThankYou'].forEach((m) => {
  let a, n;
  try { a = aDg[m](Object.assign({}, DATA, { companyProfile: aL })); } catch (e) { a = 'RENDER_ERROR: ' + e.message; }
  try { n = nDg[m](Object.assign({}, DATA)); } catch (e) { n = 'RENDER_ERROR: ' + e.message; }
  a = String(a).replace(/<!--[\s\S]*?-->/g, ''); n = String(n).replace(/<!--[\s\S]*?-->/g, ''); // source comments are not on the paper
  const hit = String(a).match(/.{0,40}(\bNBD\b|No Big Deal|Fully Insured|Why Choose \?).{0,40}/i);
  if (PROBE && hit) console.log('    ' + m + ': ' + hit[0]);
  ok(m + ': none of NBD\'s names, Pledge or identifiers for that company', a.indexOf('RENDER_ERROR') !== 0 && !NBD_ID.test(a), hit ? hit[0] : a.slice(0, 120));
  ok(m + ': NBD\'s own still names NBD', n.indexOf('RENDER_ERROR') !== 0 && /\bNBD\b|No Big Deal/.test(n));
});
// A named company: its own name on the same papers, never NBD's.
const oDg = docgen(oaks);
['renderWarrantyCertificate', 'renderPaymentAgreement'].forEach((m) => {
  let o; try { o = String(oDg[m](Object.assign({}, DATA, { companyProfile: oaks._legal() }))).replace(/<!--[\s\S]*?-->/g, ''); } catch (e) { o = 'RENDER_ERROR: ' + e.message; }
  ok(m + ': a named company gets its own name and none of NBD\'s', /Oaks Roofing LLC/.test(o) && !NBD_ID.test(o), (o.match(/.{0,40}(\bNBD\b|No Big Deal).{0,40}/) || [o.slice(0, 120)])[0]);
});
ok('document prefix: a named company derives its own', oDg._docPrefix() === 'ORL', oDg._docPrefix());
const aPay = aDg.renderPaymentAgreement(Object.assign({}, DATA, { companyProfile: aL }));
ok('payment agreement: checks and card payments name "the Contractor"', /payable to <strong>the Contractor<\/strong>/.test(aPay) && /secure link provided by the Contractor\./.test(aPay));
ok('document prefix: CUS for that company, NBD for NBD', aDg._docPrefix() === 'CUS' && nDg._docPrefix() === 'NBD', aDg._docPrefix() + ' / ' + nDg._docPrefix());
// The three party clauses say "the Contractor" (Lincoln's note: assert the wording, not only NBD's absence).
ok('clauses: the new "the Contractor" wording is what prints', /The Contractor reserves the right/.test(aL.changeOrderClause) && /the Contractor's workmanship warranty/.test(aL.materialsWarrantyDisclaimer) && /^The Contractor's total liability/.test(aL.limitationOfLiability));
// Fix 1: the Project Proposal note (job-templates-ui.js), its expression run for a blank and a set name.
function propNote(name) {
  const src = K.read('docs/pro/js/job-templates-ui.js');
  const a = src.indexOf("'<div class=\"jt-prop-note\">'"), b = src.indexOf("</div>'", a) + 7;
  return vm.runInNewContext(src.slice(a, b), { companyName: () => name, esc: (x) => String(x), validity: 'valid for 30 days' });
}
ok('proposal note: no "Prepared with ." when the company has no name', propNote('') === '<div class="jt-prop-note">Pricing reflects the selected scope and is valid for 30 days. Final invoice follows the signed agreement.</div>', propNote(''));
ok('proposal note: a named company keeps "Prepared with <name>."', /^<div class="jt-prop-note">Prepared with No Big Deal Solutions LLC\. Pricing reflects/.test(propNote('No Big Deal Solutions LLC')));

// Fix 6: a secure link minted before noticeNeutral existed. The real serveSecureDoc,
// with a stub db and response: a company's old link reads neutral, NBD's old link
// keeps NBD's sentence, and a named company's link keeps its own name.
async function servedNotice(tok) {
  delete process.env.NBD_OWNER_UID;
  const S = require('../functions/doc-link-serve');
  const doc = (p) => ({ get: async () => ({ exists: true, data: () => ({ userId: tok.ownerUid }) }), set: async () => {}, update: async () => {} });
  let body = '';
  const res = { status() { return this; }, set() { return this; }, send(b) { body = b; return this; }, redirect() {} };
  await S.serveSecureDoc({ req: { method: 'GET', get: () => '' }, res, db: { doc }, token: 'tok_' + tok.companyId, sub: '',
    tok: Object.assign({ leadId: 'L1', storagePath: 'pdf-renders/' + tok.ownerUid + '/est.pdf', expiresAt: Date.UTC(2027, 0, 2, 17) }, tok),
    errPage: (c, m) => { body = 'ERR ' + c + ' ' + m; }, streamLeadPdf: async () => null, awaitBriefly: async () => {} });
  return body;
}

(async () => {
  const oldA = await servedNotice({ companyId: 'acme1', ownerUid: 'acme1' });
  const oldN = await servedNotice({ companyId: OWNER, ownerUid: OWNER });
  const named = await servedNotice({ companyId: 'oaks1', ownerUid: 'oaks1', noticeBrand: 'Oaks Roofing LLC', noticeRep: 'Sam' });
  ok('old secure link of a company with no name: neutral sentence, no NBD and no Joe', /This is a private link to your estimate\. It(?:&#0?39;|')s tracked: your contractor/.test(oldA) && !/No Big Deal|Joe/.test(oldA), oldA.slice(0, 200));
  ok('old secure link of NBD: NBD\'s own sentence', /your estimate from No Big Deal/.test(oldN), oldN.slice(0, 200));
  ok('named company\'s link: keeps its own name', /your estimate from Oaks Roofing LLC/.test(named), named.slice(0, 200));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();


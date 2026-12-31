/**
 * tests/estimate-signer-2026-12-31.test.js — J-146 (item 15). Every customer is
 * made up.
 *
 * An estimate's signature block said "Contractor — Joe Deal / No Big Deal Home
 * Solutions". The contract and the change order already sign with the legal
 * signer, title and company, so the estimate now prints that same line on the
 * on-screen copies and in the PDF payload. Another company signs with its own,
 * and keeps the line it had until it has set all three.
 *
 * Needs functions/ deps (handlebars) for the server PDF.
 * Run: node tests/estimate-signer-2026-12-31.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const t = K.suite('Who signs an estimate for the company (J-146)');
const ok = t.ok;
const NBD = 'Jonathan Deal, Managing Member, No Big Deal Solutions LLC';

function builder(brand) {
  const W = world(!brand), byId = {};
  W._userClaims = { companyId: brand ? 'someOtherCompany' : W.NBDTenantRules.OWNER_UID };
  if (brand) W._brand = () => brand;
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
  return { W, V2, EF: W.EstimateFinalization, est: V2._test.effectiveEstimate() };
}
const META = (by) => ({ customer: { name: 'Pat Sample', address: '100 Example St' }, estimate: { number: 'T-1', date: '2026-12-31', preparedBy: by } });
const block = (b, format, by) => {
  const box = K.parseTags(b.EF.formatEstimate(b.est, format, META(by)).html).$$('.sig-line').map((x) => x.text.replace(/\s+/g, ' ').trim());
  return box.find((x) => /^Contractor/.test(x)) || '';
};
const COPIES = ['retail-quote', 'single-quote', 'insurance-scope'];

const nbd = builder(null);
for (const f of COPIES) {
  const s = block(nbd, f, 'Joe Deal');
  ok(f + ': NBD signs with the legal signer, title and LLC', s.indexOf('Contractor — ' + NBD + ' Date:') === 0, s);
  ok(f + ': never "Owner", never the brand name in its place', !/Owner|Home Solutions|Joe Deal/.test(s), s);
}
const shared = K.read('docs/pro/js/clause-set.js');
ok('the same signer, title and company as NBD\'s contract', NBD.split(', ').every((p) => shared.indexOf('\'' + p + '\'') !== -1));

const bare = builder({ legalName: 'Oaks Roofing', displayName: 'Oaks', seal: 'OAK' });
for (const f of COPIES) ok(f + ': a company with no signer set keeps its rep and its name', block(bare, f, 'Sam Rep').indexOf('Contractor — Sam Rep Oaks Roofing Date:') === 0, block(bare, f, 'Sam Rep'));
ok('…and is never given NBD\'s', bare.EF.signerLine() === '' && COPIES.every((f) => !/Jonathan|No Big Deal/.test(block(bare, f, ''))));
const set = builder({ legalName: 'Oaks Roofing', seal: 'OAK', signerName: 'Sam <b> Oak', signerTitle: 'President', entityName: 'Oaks Roofing LLC' });
const html = set.EF.formatEstimate(set.est, 'retail-quote', META('Sam Rep')).html;
ok('a company that set all three signs with its own, escaped', html.indexOf('Contractor — Sam &lt;b&gt; Oak, President, Oaks Roofing LLC<br>') !== -1);
ok('the claim version still has no signature block', !/Contractor —/.test(nbd.EF.formatEstimate(nbd.est, 'claim-version', META('Joe Deal')).html));

const pay = (b) => b.V2._test.buildEstimatePayload('retail-quote', b.est, META('Joe Deal'));
ok('the PDF is handed the same line, or none', pay(nbd).signerLine === NBD && pay(bare).signerLine === null, [pay(nbd).signerLine, pay(bare).signerLine]);
let H = null;
try {
  H = require(path.join(ROOT, 'functions/node_modules/handlebars'));
  const R = require(path.join(ROOT, 'functions/render-pdf.js'));
  R._registerPartialsOnce(); R._registerHelpersOnce();
} catch (e) { H = null; }
ok('functions/ deps are here (handlebars, render-pdf.js)', !!H);
if (H) {
  const make = H.compile(K.read('functions/print/templates/estimate.hbs'));
  const cap = (p, name) => K.parseTags(make(Object.assign({}, p, { company: { isNbd: false, footerName: name, name, seal: 'X', affiliates: [] } }))).$$('.sig-caption').map((x) => x.text.replace(/\s+/g, ' ').trim()).pop();
  ok('downloaded PDF: NBD\'s signer line', cap(pay(nbd), 'No Big Deal Home Solutions') === NBD, cap(pay(nbd), 'x'));
  ok('downloaded PDF: another company as before', cap(Object.assign(pay(bare), { preparedBy: { name: 'Sam Rep' } }), 'Oaks Roofing') === 'Sam Rep · Oaks Roofing');
}
t.done();

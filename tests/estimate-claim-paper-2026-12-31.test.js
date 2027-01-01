/**
 * tests/estimate-claim-paper-2026-12-31.test.js — J-146, the wording check on
 * the estimate builder fixes. Every name, price and job is made up.
 *
 * Every copy that leaves the company carries overhead and profit in its line
 * prices, an insurance scope and the claim version included, and a page that
 * cannot do that is not made. Paper for an insurance job calls the two rot
 * repair items what the insurer calls them. "incl. tax" prints only over a
 * total with tax in it. A warranty the rep set to 0 says so.
 *
 * Zero deps. Run: node tests/estimate-claim-paper-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('Insurance paper, the tax label and "No workmanship warranty." (J-146)');
const ok = t.ok;

function builder(mode) {
  const W = world(true), byId = {};
  W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  W.EstimateV2UI.open({ leadId: 'L1' });
  W.EstimateV2UI.setJobMode(mode);
  return { W, V2: W.EstimateV2UI, EF: W.EstimateFinalization, est: () => W.EstimateV2UI._test.effectiveEstimate(),
    pay: (format) => W.EstimateV2UI._test.buildEstimatePayload(format, W.EstimateV2UI._test.effectiveEstimate(), META) };
}
const META = { customer: { name: 'Pat Sample', address: '100 Example St, Dayton, OH 45402' }, estimate: { number: 'T-1', date: '2026-12-31' } };
const textOf = (html) => K.parseTags(html).$('body').text.replace(/\s+/g, ' ');
const cents = (s) => Math.round(Number(s.replace(/[$,]/g, '')) * 100);
const lineTotals = (html) => html.split('<tr').filter((r) => /<td class="code">[^<]/.test(r)).map((r) => cents((r.split('</tr>')[0].split('<td').pop().match(/\$[\d,.]+/) || ['$0'])[0]));
const COMPANY_ONLY = /Overhead|Profit|O&P|industry standard/;
const sub = (p) => p.stats.find((s) => s.label === 'Estimate').sub;

// ── overhead and profit stay in the line prices ────────────────────────────
{
  const b = builder('insurance');
  b.V2.loadPreset('small-repair');
  const e = b.est();
  ok('control: this insurance estimate carries overhead and profit', e.overhead > 0 && e.profit > 0 && e.mode === 'insurance', [e.overhead, e.profit, e.mode]);
  ['insurance-scope', 'claim-version'].forEach((f) => {
    const html = b.EF.formatEstimate(e, f, META).html, text = textOf(html);
    ok(f + ': no overhead or profit row and no sentence about them', !COMPANY_ONLY.test(text), text.match(/.{30}(?:Overhead|Profit).{30}/));
    ok(f + ': its lines add up to the Subtotal, and the total does not move', lineTotals(html).reduce((x, y) => x + y, 0) === Math.round(e.subtotal * 100) && text.indexOf(b.EF.fmtMoneyBig ? b.EF.fmtMoneyBig(e.total) : '$') !== -1,
      [lineTotals(html), e.subtotal]);
  });
  ok('the Internal View keeps the breakdown', /OH \+ Profit/.test(textOf(b.EF.formatEstimate(e, 'internal-view', META).html)));
  const keep = b.W.NBDCustomerEstimateRows.spreadCents;
  b.W.NBDCustomerEstimateRows.spreadCents = undefined;
  let said = '';
  try { b.EF.formatEstimate(e, 'insurance-scope', META); } catch (x) { said = String(x.message); }
  b.W.NBDCustomerEstimateRows.spreadCents = keep;
  ok('the shared money code missing: no paper, never one with the company\'s figures on it', /not generated/.test(said), said);
}

// ── the two rot repair items on insurance paper ────────────────────────────
// The builder keeps one of the two on an estimate, so each gets its own.
[['RFG ROTR', 'Rot Repair Decking (Per SF Extra)', 'Decking Replacement (Per SF Extra)'], ['SFT DMG-R', 'Rot Repair Fascia/Soffit (HR)', 'Fascia/Soffit Repair (HR)']].forEach(([code, was, now]) => {
  const b = builder('insurance');
  b.V2.loadPreset('small-repair');
  b.V2.addScopeEntries([{ code, overrides: { qty: 10 } }]);
  const line = b.est().lines.find((l) => l.code === code);
  ok('control: ' + code + ' is on the estimate under its catalog name', !!line && line.name === was && line.quantity > 0, line && [line.name, line.quantity]);
  const e = b.est();
  ['insurance-scope', 'claim-version', 'retail-quote', 'single-quote'].forEach((f) => {
    const text = textOf(b.EF.formatEstimate(e, f, META).html);
    ok(f + ': ' + code + ' prints as the work, and "rot" is nowhere', !/\brot(?!r\b)|deteriorated/i.test(text) && text.indexOf(now) !== -1, text.match(/.{90}(?:\brot(?!r\b)|deteriorated).{30}/ig));
  });
  const pdf = JSON.stringify(b.pay('retail-quote')) + JSON.stringify(b.pay('insurance-scope'));
  ok('the server PDFs say the same', !/\brot\b/i.test(pdf) && pdf.indexOf(now) !== -1, pdf.match(/.{40}\brot\b.{30}/i));
  ok('the builder and the saved lines keep the catalog names', b.est().lines.some((l) => l.name === was));
  b.V2.setJobMode('cash');
  ok('a homeowner\'s cash quote still says rot', textOf(b.EF.formatEstimate(b.est(), 'retail-quote', META).html).indexOf(was) !== -1 && /hidden damage \(rot, structural issues\)/.test(textOf(b.EF.formatEstimate(b.est(), 'retail-quote', META).html)));
  ok('…and the claim version made from it does not', !/\brot(?!r\b)|deteriorated/i.test(textOf(b.EF.formatEstimate(b.est(), 'claim-version', META).html)));
});

// ── "incl. tax" ────────────────────────────────────────────────────────────
{
  const b = builder('cash');
  b.V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
  ok('tax in the total: "incl. tax"', b.est().tax > 0 && sub(b.pay('retail-quote')) === 'incl. tax');
  b.V2.getState().noSalesTax = true;
  ok('"No sales tax" ticked: it says none was added', b.est().tax === 0 && sub(b.pay('retail-quote')) === 'no sales tax added', sub(b.pay('retail-quote')));
  // ── a warranty set to 0 ──
  const quote = () => textOf(b.EF.formatEstimate(b.est(), 'retail-quote', META).html);
  ok('nothing set: no workmanship line, as before', !/Workmanship:/.test(quote()) && !b.pay('retail-quote').terms.warranty);
  b.V2.setWorkmanship({ years: '0' });
  ok('0 years: the quote and the PDF say there is none', /Workmanship: No workmanship warranty\./.test(quote()) && b.pay('retail-quote').terms.warranty === 'No workmanship warranty.', b.pay('retail-quote').terms.warranty);
  ok('the PDF does not name the company\'s overhead', [b.pay('retail-quote'), b.pay('single-quote'), b.pay('insurance-scope')].every((p) => !/overhead/i.test(p.summary.body)), b.pay('single-quote').summary.body);
}
t.done();

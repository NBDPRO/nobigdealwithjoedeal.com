/**
 * nbd-doc-templates-2026-12-19.test.js: Joe's Dec 19 document-template changes (J-032).
 *
 *   1. NBD's company signer line names its signer: "Jonathan Deal, Managing Member, No Big Deal
 *      Solutions LLC" (never "Owner"); another tenant keeps "Authorized <seal> Representative".
 *   2. Venue (clause set v1, flag docClauseSetV1): an NBD job on a Kentucky property is heard in
 *      Kenton County; Ohio keeps the property's county (ORC 4113.62(D)); a tenant never gets Kenton.
 *   3. Cancellation notices fail closed: no blank or SAMPLE homeowner, property, contract date or
 *      last day; the KRS 367.624(4) form still prints NBD's info@ address.
 *   4. NBD's card fee default is 3% (credit only); CHARGING_LIVE and the flag default stay off (NBD's invoice states it with no switch).
 *   5. "Roof System Options" is the proposal-options title.
 *   6. The brand tokens module matches the palette block; no Georgia left in the document generators.
 *   7. Low-pitch waste: today's factor is pinned while Joe decides (no change made).
 *
 * Needs functions/node_modules (pdf-lib), like the other docgen suites.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const H = require('./helpers/clause-v1-harness.js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + detail : '')); } }
const read = (p) => fs.readFileSync(path.join(H.ROOT, p), 'utf8');
const text = (h) => String(h).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const SIGNER = 'Jonathan Deal, Managing Member, No Big Deal Solutions LLC';

(async () => {
  // 1. signer line
  {
    const env = H.docs({});
    H.load(env, 'docs/pro/js/document-generator-library.js');
    const W = env.win;
    const DG = W.NBDDocGen;
    ok('NBD_REP_SIGNER is the Managing Member line', DG.NBD_REP_SIGNER === SIGNER);
    ok('NBD: _repSignerLabel names Jonathan Deal', DG._repSignerLabel() === SIGNER);
    ok('NBD: the default rep label is swapped for the named signer', DG._deBrandSignerLabel('Authorized NBD Representative') === SIGNER);
    ok('NBD: other labels are untouched', DG._deBrandSignerLabel('Homeowner') === 'Homeowner' && DG._deBrandSignerLabel('NBD Inspector') === 'NBD Inspector');
    const contract = H.render(env, 'renderContract', H.VARIANTS.oh_cash);
    ok('NBD contract execution line: "Contractor - Jonathan Deal, Managing Member, No Big Deal Solutions LLC"', contract.includes('Contractor - ' + SIGNER) && !/Contractor - NBD Home Solutions|Authorized NBD Representative/.test(contract));
    ok('NBD contract never signs as "Owner"', !/(Contractor|Representative|By)[^<]{0,40}\bOwner\b/.test(contract));
    ok('NBD: a seeded "Contractor - NBD Home Solutions" label is swapped too', DG._deBrandSignerLabel('Contractor - NBD Home Solutions') === 'Contractor - ' + SIGNER);
    const wa = H.render(env, 'renderWorkAuthorization', H.VARIANTS.oh_cash);
    ok('NBD work authorization carries the named signer', wa.includes(SIGNER));
    const lien = String(DG.getHTML('lien_waiver', { homeownerName: 'Jane Smith', address: H.OH_ADDR, amount: '1000', companyProfile: H.profileFor(W, H.BIZ_ADDR) }));
    ok('NBD lien waiver carries the named signer and no "Authorized NBD Representative"', lien.includes(SIGNER) && !lien.includes('Authorized NBD Representative'));
    // A tenant keeps the generic line.
    const tEnv = H.docs({ brand: { legalName: 'Oaks Roofing LLC', seal: 'ORC' } });
    H.load(tEnv, 'docs/pro/js/document-generator-library.js');
    const TDG = tEnv.win.NBDDocGen;
    ok('tenant: _repSignerLabel stays "Authorized ORC Representative"', TDG._repSignerLabel() === 'Authorized ORC Representative');
    ok('tenant: the NBD default label de-brands to the tenant, not to Jonathan Deal', TDG._deBrandSignerLabel('Authorized NBD Representative') === 'Authorized ORC Representative');
    const tc = H.render(tEnv, 'renderContract', H.VARIANTS.oh_cash);
    ok('tenant contract never names Jonathan Deal', !tc.includes('Jonathan Deal'));
    const CS = require('../functions/clause-set.js');
    const pNbd = CS.partyFor({}, true), pT = CS.partyFor({ legalName: 'Oaks Roofing LLC' }, false);
    ok('clause set party block: NBD signs "By: Jonathan Deal, Managing Member"', pNbd.byLine === 'By: Jonathan Deal, Managing Member');
    ok('clause set party block: a tenant gets a blank signer and no title of NBD\'s', pT.byLine === 'By: ______________' && pT.signer === '');
    const PD = W.NBD_COMPANY_PROFILE_DEFAULTS;
    ok('company profile: NBD signerTitle is Managing Member', PD.brand.signerTitle === 'Managing Member');
  }

  // 2. venue
  {
    const CS = require('../functions/clause-set.js');
    const terms = CS.paymentTermsFor({ deckingPerSheetCents: 10000 }, true);
    const disp4 = (state, party) => CS.textV1('DISP-4', { state, paymentSource: 'cash', terms, party }).join(' ');
    const nbd = CS.partyFor({}, true), ten = CS.partyFor({ legalName: 'Oaks Roofing LLC' }, false);
    ok('NBD + Kentucky property: Kenton County, Kentucky', /state courts of Kenton County, Kentucky/.test(disp4('KY', nbd)));
    ok('NBD + Kentucky property: the lien stays in the property\'s county', /lien is still recorded, and a lien case filed, in the county where the property is located/.test(disp4('KY', nbd)));
    ok('NBD + Ohio property: the Ohio county where the property is, never Kenton (ORC 4113.62(D))', /county where the property is located \(or in small claims there\)/.test(disp4('OH', nbd)) && !/Kenton/.test(disp4('OH', nbd)));
    ok('a tenant never gets Kenton County, in either state', !/Kenton/.test(disp4('KY', ten)) && !/Kenton/.test(disp4('OH', ten)));
    ok('DISP-1 governing law still follows the property\'s state', /law of the state where the property is located governs/.test(CS.textV1('DISP-1', { state: 'OH', paymentSource: 'cash', terms, party: nbd }).join(' ')));
    const r = CS.renderV1({ state: 'KY', paymentSource: 'cash', terms, party: nbd, facts: {} });
    ok('the KY contract records DISP-4 at version 2', r.refs.indexOf('DISP-4_V2') !== -1 && r.refs.indexOf('DISP-4_V1') === -1);
    const cText = require('../docs/pro/js/clause-set-text.js'), sText = require('../functions/clause-set-text.js');
    ok('client and server clause wording agree', JSON.stringify(cText.CLAUSES) === JSON.stringify(sText.CLAUSES));
  }

  // 3. cancellation notices fail closed
  {
    const CN = require('../functions/cancel-notice-pdf.js');
    const good = { homeownerName: 'Jane Smith', propertyAddress: H.KY_ADDR, transactionDate: '2026-12-19', timeZone: 'America/New_York' };
    ok('server: a complete notice has no blockers', CN.cancelNoticeBlockers(good).length === 0);
    ok('server: blank homeowner blocks', CN.cancelNoticeBlockers(Object.assign({}, good, { homeownerName: '' })).indexOf('homeownerName') !== -1);
    ok('server: SAMPLE homeowner blocks', CN.cancelNoticeBlockers(Object.assign({}, good, { homeownerName: 'SAMPLE CUSTOMER' })).indexOf('homeownerName') !== -1);
    ok('server: blank or sample property blocks', CN.cancelNoticeBlockers(Object.assign({}, good, { propertyAddress: ' ' })).indexOf('propertyAddress') !== -1
      && CN.cancelNoticeBlockers(Object.assign({}, good, { propertyAddress: '123 Sample St' })).indexOf('propertyAddress') !== -1);
    ok('server: a blank contract date blocks (no longer read as today), and so does the last day', JSON.stringify(CN.cancelNoticeBlockers(Object.assign({}, good, { transactionDate: '' }))) === '["transactionDate","lastDayToCancel"]');
    let refused = null;
    try { await CN.appendCancelNotice(Buffer.from(''), Object.assign({}, good, { homeownerName: '' })); } catch (e) { refused = e; }
    ok('server: appendCancelNotice refuses before reading the PDF', refused && refused.code === 'CANCEL_NOTICE_INCOMPLETE' && /homeownerName/.test(refused.message));
    const EE = read('functions/esign-envelope.js');
    ok('server: sending a contract envelope runs the same check', /cancelNoticeBlockers\(Object\.assign\(\{\}, po, \{ transactionDate: new Date\(\) \}\)\)/.test(EE));

    const env = H.docs({});
    H.load(env, 'docs/pro/js/document-generator-library.js');
    const W = env.win, DG = W.NBDDocGen;
    const cp = H.profileFor(W, H.BIZ_ADDR);
    const rtc = (d) => String(DG.renderRightToCancel(Object.assign({ companyProfile: cp }, d)));
    ok('client: no data = the refusal page, no notice and no forms', /data-nbd-cancel-refused/.test(rtc({})) && !/NOTICE OF CANCELLATION/i.test(rtc({})));
    ok('client: the bracketed placeholders are refused too', /data-nbd-cancel-refused/.test(rtc({ homeownerName: '[Homeowner Name]', address: '[Property Address]', contractDate: '2026-12-19' })));
    ok('client: a SAMPLE name is refused', /data-nbd-cancel-refused/.test(rtc({ homeownerName: 'Sample Homeowner', address: H.OH_ADDR, contractDate: '2026-12-19' })));
    ok('client: a missing contract date is refused', /data-nbd-cancel-refused/.test(rtc({ homeownerName: 'Jane Smith', address: H.OH_ADDR })));
    const full = rtc({ homeownerName: 'Jane Smith', address: H.OH_ADDR, contractDate: '2026-12-19' });
    ok('client: a complete notice renders with its last day to cancel', !/data-nbd-cancel-refused/.test(full) && /Last day to cancel/.test(text(full)) && /Jane Smith/.test(full));
    ok('client and server name the same four fields', JSON.stringify(DG.cancelNoticeBlockers({}, 'America/New_York')) === JSON.stringify(CN.cancelNoticeBlockers({})));

    // KRS 367.624(4): NBD's form keeps the info@ address verbatim (Joe, Dec 19).
    const KyLaw = require('../functions/ky-insurance-law.js');
    const lead = { id: 'L1', address: H.KY_ADDR, jobType: 'insurance', claimNumber: 'CLM-8' };
    W._leadDoc = lead;
    const kyHtml = rtc({ homeownerName: 'Jane Smith', address: H.KY_ADDR, contractDate: '2026-12-19', jobType: 'insurance', claimNumber: 'CLM-8' });
    ok('KY insurance notice: the KRS 367.624(4) form prints info@nobigdealwithjoedeal.com', /Kentucky insurance job/i.test(text(kyHtml)) && kyHtml.includes('info@nobigdealwithjoedeal.com'));
    ok('KRS 367.624(4) form body still has its email line (no N/A)', KyLaw.KY_FORM_BODY_PARTS && /or email a notice of cancellation to/.test(KyLaw.KY_FORM_BODY_PARTS.join('')) && !/N\/A/.test(KyLaw.KY_FORM_BODY_PARTS.join('')));
  }

  // 4. card fee default
  {
    const CS = require('../functions/clause-set.js');
    const CF = require('../functions/card-fee.js');
    const PD = H.docs({}).win.NBD_COMPANY_PROFILE_DEFAULTS;
    ok('NBD payment terms default to a 3% card fee', CS.NBD_PAYMENT_TERMS_DEFAULTS.cardFeePct === 3 && PD.paymentTerms.cardFeePct === 3);
    ok('a tenant never inherits NBD\'s card fee', CS.paymentTermsFor({}, false).cardFeePct == null || CS.paymentTermsFor({}, false).cardFeePct === 0);
    ok('CHARGING_LIVE stays false and the registry default stays off (NBD needs no switch, below)', CF.CHARGING_LIVE === false && CF.FLAG_DEFAULT === false);
    const terms = CS.paymentTermsFor({ deckingPerSheetCents: 10000 }, true);
    const party = CS.partyFor({}, true);
    const r = (state, source) => JSON.stringify(CS.renderV1({ state, paymentSource: source, terms, party, facts: {} }).sections);
    ok('the contract card-fee paragraph prints on cash jobs and never on Kentucky insurance', /3% of the amount/.test(r('OH', 'cash')) && /3% of the amount/.test(r('KY', 'cash')) && !/3% of the amount/.test(r('KY', 'insurance')));
    // Joe 2026-12-19 "Print it now": the sentence needs a clause the job carries; with none it stays off.
    ok('no fee sentence without a contract clause, even with the fee on', CF.disclosureLine({ flagOn: true, cardFeePct: 3 }) === '');
  }

  // 5. title
  {
    const env = H.docs({});
    H.load(env, 'docs/pro/js/document-generator-library.js');
    ok('proposal_options is titled "Roof System Options"', env.win.NBDDocGen.DOCUMENT_TYPES.proposal_options.name === 'Roof System Options');
    ['docs/pro/js/document-generator-library.js', 'docs/pro/js/doc-preflight.js', 'docs/pro/js/customer-tasks-ui.js', 'docs/pro/js/form-numbers.js', 'docs/pro/customer.html', 'docs/pro/index.html'].forEach((f) => {
      ok(f + ': no "Good-Better-Best Options" title left', !/Good-Better-Best Options/.test(read(f)));
    });
  }

  // 6. brand tokens + fonts
  {
    const T = require('../docs/pro/js/nbd-brand-tokens.js');
    const env = H.docs({});
    const B = env.win.NBDDocGen._tpl.brand();
    const want = { P: 'navy', S: 'navyDeep', A: 'orange', G: 'grey', RL: 'rule', WSH: 'wash', INK: 'ink' };
    Object.keys(want).forEach((v) => {
      ok('NBD palette ' + v + ' matches NBDBrandTokens.' + want[v], String(B[v]).toUpperCase() === T.COLORS[want[v]].toUpperCase(), B[v]);
    });
    ok('NBD document fonts match the token stacks', B.FD === T.FONTS.display && B.FB === T.FONTS.body, B.FD + ' / ' + B.FB);
    ['docs/pro/js/document-generator.js', 'docs/pro/js/document-generator-templates.js', 'docs/pro/js/photo-report.js', 'docs/pro/js/warranty-cert.js', 'docs/pro/js/invoice-pipeline.js', 'docs/pro/js/roof-report.js'].forEach((f) => {
      ok(f + ': no Georgia serif', !/Georgia/.test(read(f)));
    });
    const logo = read('docs/pro/js/nbd-logo-asset.js');
    const b = Buffer.from(/data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(logo)[1], 'base64');
    ok('the inline logo is print grade (at least 1800 px wide)', b.readUInt32BE(16) >= 1800, b.readUInt32BE(16));
  }

  // 7. low-pitch waste: Joe 2026-12-19 locked a 15% floor (tests/jt-roof-pricing-2026-12-19 has the rest)
  {
    const src = read('docs/pro/js/estimate-builder-v2.js');
    const m = /function wasteFactorForPitch\(pitchRatio\) \{([\s\S]*?)\n  \}/.exec(src);
    const fn = new Function('pitchRatio', m[1]);
    ok('3/12 (and anything up to 4/12) takes the 1.15 floor', fn(3 / 12) === 1.15 && fn(0.33) === 1.15 && fn(0) === 1.15);
    ok('4/12 (0.333) takes 1.15', fn(4 / 12) === 1.15);
    ok('6/12 1.15, 9/12 1.17, 12/12 1.20, steeper 1.25', fn(6 / 12) === 1.15 && fn(9 / 12) === 1.17 && fn(1) === 1.20 && fn(14 / 12) === 1.25);
  }

  console.log('nbd-doc-templates-2026-12-19: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

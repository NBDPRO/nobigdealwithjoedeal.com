/**
 * tests/quote-link-last-day-2026-12-28.test.js
 *
 * A signing link never outlives the quote it is for (Joe, 2026-12-28): a new link
 * ends after 30 days or on the quote's own last day, whichever comes first, so
 * nobody can sign an expired price. An expired quote gets no new link at all, and
 * a link already out for it is left alone.
 *
 * Runs the real code for all three kinds of link: the e-sign envelope
 * (esign-io.js), the deal page (deal-acceptance.js) and a document
 * (remote-signing.js). Made-up numbers only.
 *
 * Run: node tests/quote-link-last-day-2026-12-28.test.js
 */
'use strict';

const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
const kit = require('./lib/doc-evidence-kit');
const ESL = require(path.join(FN, 'esign-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + JSON.stringify(detail))); }
}
const DAY = 86_400_000;
const at = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();
const NY = 'America/New_York';
const SIGNED = { signatureStatus: 'signed' };
// The company's own calendar day, n days from now, as YYYY-MM-DD.
const dayFromNow = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * DAY));
const lastSecond = (day) => ESL.quoteLastDay({ validThrough: day }, NY).endMs;

(async () => {
  console.log('\nA. the rule');
  {
    const end = (est, now, days, zone) => ESL.linkEnd({ nowMs: at(now), days: days || 30, est, timeZone: zone || NY });
    const now = '2027-03-01T15:00:00Z';
    let r = end({ validThrough: '2027-06-01' }, now);
    ok('a quote good for longer than 30 days: the link lasts its 30 days', r.ms === at(now) + 30 * DAY && r.days === 30 && r.refuse === '', r);
    r = end({ validThrough: '2027-03-08' }, now);
    ok('a quote good for a week: the link ends at the end of that day, where the company is', iso(r.ms) === '2027-03-09T04:59:59.000Z' && r.days === 8 && !r.refuse, [iso(r.ms), r.days]);
    r = end({ validThrough: '2027-03-14' }, now);
    ok('... also on the day the clocks go forward', iso(r.ms) === '2027-03-15T03:59:59.000Z', iso(r.ms));
    r = end({ validThrough: '2026-11-01' }, '2026-10-20T12:00:00Z');
    ok('... and on the day they go back', iso(r.ms) === '2026-11-02T04:59:59.000Z', iso(r.ms));
    r = end({ validThrough: '2027-03-08' }, now, 30, 'America/Los_Angeles');
    ok('a company out west gets its own midnight', iso(r.ms) === '2027-03-09T07:59:59.000Z', iso(r.ms));
    r = end({ validThrough: '2027-03-01' }, '2027-03-02T04:00:00Z');
    ok('11 PM on the last day still makes a link, for what is left of the day', !r.refuse && r.days === 1 && r.ms === at('2027-03-02T04:59:59Z'), r);
    r = end({ validThrough: '2027-03-01' }, '2027-03-02T05:00:00Z');
    ok('midnight after the last day: no link, and the rep is told the date and what to do',
      /good through March 1, 2027\./.test(r.refuse) && /valid through/.test(r.refuse) && /Nothing was sent\./.test(r.refuse), r.refuse);
    r = end({ createdAt: { toMillis: () => at('2027-02-10T03:00:00Z') } }, now);
    ok('no date on the quote: 30 days from the day it was made (Feb 9 in Ohio)', iso(r.ms) === '2027-03-12T04:59:59.000Z', iso(r.ms));
    r = end({ validThrough: '2027-02-31', createdAt: '2027-02-10T15:00:00Z' }, now);
    ok('a date that is not on the calendar is not used', iso(r.ms) === '2027-03-13T04:59:59.000Z', iso(r.ms));
    for (const [what, est] of [['no quote', null], ['a quote with no dates at all', {}], ['a quote already signed, which holds its price', Object.assign({ validThrough: '2027-01-01' }, SIGNED)]]) {
      r = end(est, now);
      ok(what + ' sets no limit', r.ms === at(now) + 30 * DAY && !r.refuse, r);
    }
    r = ESL.linkEnd({ nowMs: at(now), days: undefined, est: null, timeZone: NY });
    ok('no number of days given: 30, never a broken date', r.days === 30 && r.ms === at(now) + 30 * DAY && !r.refuse, r);
    r = end({ validThrough: '2027-06-01' }, now, 14);
    ok('a link with a shorter life of its own keeps it', r.days === 14, r);
  }

  console.log('\nB. the e-sign envelope');
  {
    const signer = { id: 's1', name: 'Dana Test', email: 'dana@example.test' };
    const mint = async (est, env) => {
      const db = kit.makeDb({ 'estimates/E1': est, 'esign_tokens/OLD': { envelopeId: 'ENV', status: 'pending' } });
      const IO = kit.loadHandler('esign-io.js', db, kit.makeStorage({}), {}, ['./esign-logic']).fns;
      const e = Object.assign({ kind: 'estimate', estimateId: 'E1', ownerUid: 'U1', leadId: 'L1', timeZone: NY }, env || {});
      let out = null, err = null;
      try { out = await IO.mintSignerLink(db, 'ENV', e, signer); } catch (x) { err = x; }
      return { out, err, old: db._get('esign_tokens/OLD').status, tok: out && db._get('esign_tokens/' + out.token) };
    };
    const soon = dayFromNow(6);
    let m = await mint({ validThrough: soon });
    ok('the saved link ends on the quote\'s last day', m.out && m.out.expiresAtMs === lastSecond(soon) && m.tok.expiresAt.toMillis() === lastSecond(soon), m.err && m.err.message);
    ok('... and the email is told the same number of days', m.out && (m.out.ttlDays === 6 || m.out.ttlDays === 7), m.out && m.out.ttlDays);
    ok('... in words', /expires in 1 day and/.test(ESL.linkEmail({ ttlDays: 1, link: 'x' }).html) && /expires in 7 days and/.test(ESL.linkEmail({ ttlDays: 7, link: 'x' }).html));
    m = await mint({ validThrough: dayFromNow(90) });
    ok('a quote good for months: 30 days', m.out && m.out.ttlDays === 30);
    m = await mint({ validThrough: dayFromNow(-2) });
    ok('an expired quote: refused, and the link already out is left as it was', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && m.old === 'pending', [m.err && m.err.message, m.old]);
    m = await mint(Object.assign({ validThrough: dayFromNow(-2) }, SIGNED));
    ok('a signed quote being sent again is not refused', m.out && m.out.ttlDays === 30, m.err && m.err.message);
    m = await mint({}, { kind: 'upload', estimateId: null, cancelFormsIncluded: true });
    ok('an uploaded contract: 30 days', m.out && m.out.ttlDays === 30, m.err && m.err.message);
    m = await mint({}, { kind: 'upload', estimateId: null });
    ok('any other uploaded PDF: 14 days, as before', m.out && m.out.ttlDays === 14, m.err && m.err.message);
  }

  console.log('\nC. the deal page');
  {
    const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-price', './deal-choices',
      './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window', './deposit-rule',
      './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic', './deal-accepted-tier'];
    const mint = async (est) => {
      const page = 'deal_rooms/U1/deal0001.html';
      const db = kit.makeDb({
        'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1' },
        'estimates/E1': Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', tier: 'better', mode: 'cash', grandTotal: 12000, subtotal: 12000, tax: 0,
          rows: [{ code: 'X', desc: 'Shingles', qty: '1', total: 12000, retailTotal: 12000 }] }, est),
        'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', estimateId: 'E1', status: 'draft', customerName: 'Dana Test', tiers: { better: { price: 12000 } } },
        'companyProfile/U1': { brand: { legalName: 'Acme Roofing LLC' }, timeZone: NY },
      });
      const { fns } = kit.loadHandler('deal-acceptance.js', db, kit.makeStorage({ [page]: '<html><body>x</body></html>' }), {
        './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' }, './attic-gate': {},
      }, REAL);
      let err = null;
      try { await fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' }, rawRequest: { headers: {} } }); } catch (x) { err = x; }
      return { err, toks: db._all('deal_accept_tokens') };
    };
    const soon = dayFromNow(4);
    let m = await mint({ validThrough: soon });
    ok('the link ends on the quote\'s last day', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(soon), m.err ? m.err.message : m.toks.length);
    m = await mint({ validThrough: dayFromNow(-1) });
    ok('an expired quote: refused, nothing saved', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
  }

  console.log('\nD. a contract sent as a document');
  {
    const REAL = ['./path-owner', './ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './customer-estimate-rows', './signed-price', './attic-ack', './esign-io'];
    const KY = require(path.join(FN, 'ky-insurance-law.js'));
    const p = 'documents/U1/L1/d1.html';
    const forms = '<div data-nbd-noc="ftc">a</div><div data-nbd-noc="ftc">b</div>';
    const html = '<html><body><h1>Contract</h1><!--nbd-cancel-packet:start-->' + forms + '<!--nbd-cancel-packet:end--></body></html>';
    const mint = async (est, type) => {
      const db = kit.makeDb({
        'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', email: 'dana@example.test', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1' },
        'leads/L1/documents/d1': { type: type || 'contract', typeName: 'Doc', htmlPath: p, userId: 'U1' },
        'estimates/E1': Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', grandTotal: 12000, subtotal: 12000, tax: 0, mode: 'cash', rows: [{ desc: 'Shingles', qty: '1', total: 12000, retailTotal: 12000 }] }, est),
        'companyProfile/U1': { timeZone: NY },
      });
      const { fns } = kit.loadHandler('remote-signing.js', db, kit.makeStorage({ [p]: html }), { './attic-gate': { gated: () => false }, './esign-io': { retireOtherOffers: async () => {} } }, REAL);
      let err = null;
      try { await fns.createSignRequest({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { leadId: 'L1', docId: 'd1', signerEmail: 'dana@example.test' } }); } catch (x) { err = x; }
      return { err, toks: db._all('doc_sign_tokens') };
    };
    ok('control: the made-up contract carries its cancellation forms', KY.hasCancelPacket(html));
    const soon = dayFromNow(3);
    let m = await mint({ validThrough: soon });
    ok('the link ends on the quote\'s last day', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(soon), m.err ? m.err.message : m.toks);
    m = await mint({ validThrough: dayFromNow(-1) });
    ok('an expired quote: refused, nothing saved', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
    m = await mint({ validThrough: dayFromNow(-1) }, 'certificate_of_completion');
    ok('a document that is not a contract has nothing to do with the quote\'s date', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() > Date.now() + 6 * DAY, m.err && m.err.message);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

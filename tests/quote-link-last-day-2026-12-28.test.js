/**
 * tests/quote-link-last-day-2026-12-28.test.js
 *
 * A signing link ends the same day as the quote it is for (Joe, 2026-12-28): the
 * day the quote prints, which the rep can change to any number of days or a date
 * when it is sent, 30 days unless they do. Nobody signs an expired price: an
 * expired quote gets no new link until the rep picks a new day, and a link already
 * out for it is left alone.
 *
 * Runs the real code for all three kinds of link: the e-sign envelope
 * (esign-io.js), the deal page (deal-acceptance.js) and a document
 * (remote-signing.js). Made-up numbers only.
 *
 * Run: node tests/quote-link-last-day-2026-12-28.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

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
const lastSecond = (day) => ESL.linkEnd({ nowMs: Date.now(), est: { validThrough: day }, timeZone: NY }).ms;

// esign-io.js itself needs the Functions SDK here; its own setQuoteDay is run in B.
const setQuoteDay = (db, id, est, day) => db.doc('estimates/' + id).update({ validThrough: day });

(async () => {
  console.log('\nA. the rule');
  {
    const end = (est, now, days, zone) => ESL.linkEnd({ nowMs: at(now), days: days || 30, est, timeZone: zone || NY });
    const now = '2027-03-01T15:00:00Z';
    let r = end({ validThrough: '2027-06-01' }, now);
    ok('a quote good for three months: so is the link', iso(r.ms) === '2027-06-02T03:59:59.000Z' && r.days === 92 && r.refuse === '', [iso(r.ms), r.days]);
    r = end({ validThrough: '2027-03-08' }, now);
    ok('a quote good for a week: the link ends at the end of that day, where the company is', iso(r.ms) === '2027-03-09T04:59:59.000Z' && r.days === 7 && !r.refuse, [iso(r.ms), r.days]);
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
      /good through March 1, 2027\./.test(r.refuse) && /pick a new last day/.test(r.refuse) && r.ended === '2027-03-01' && /Nothing was sent\./.test(r.refuse), r.refuse);
    r = end({ createdAt: { toMillis: () => at('2027-02-10T03:00:00Z') } }, now);
    ok('no date on the quote: 30 days from the day it was made (Feb 9 in Ohio)', iso(r.ms) === '2027-03-12T04:59:59.000Z', iso(r.ms));
    r = end({ validThrough: '2027-02-31', createdAt: '2027-02-10T15:00:00Z' }, now);
    ok('a date that is not on the calendar is not used', iso(r.ms) === '2027-03-13T04:59:59.000Z', iso(r.ms));
    for (const [what, est] of [['no quote', null], ['a quote with no dates at all', {}], ['a quote already signed, which holds its price', Object.assign({ validThrough: '2027-01-01' }, SIGNED)]]) {
      r = end(est, now);
      ok(what + ' sets no limit: 30 days, to the end of the day', iso(r.ms) === '2027-04-01T03:59:59.000Z' && r.days === 30 && !r.refuse, [iso(r.ms), r]);
    }
    r = end(null, now, 14);
    ok('no quote, and a company that starts its links at 14 days: 14', r.days === 14 && iso(r.ms) === '2027-03-16T03:59:59.000Z', [iso(r.ms), r]);
    const pick = (day, est) => ESL.linkEnd({ nowMs: at(now), pick: day, est, timeZone: NY });
    r = pick('2027-03-20', { validThrough: '2027-03-31' });
    ok('a picked day: the link ends then, and the quote is to take the day as its own', iso(r.ms) === '2027-03-21T03:59:59.000Z' && r.setDay === '2027-03-20', r);
    r = pick('2027-04-15', { validThrough: '2027-02-20' });
    ok('... also for a quote that had run out', iso(r.ms) === '2027-04-16T03:59:59.000Z' && r.setDay === '2027-04-15' && !r.refuse, r);
    r = pick('2027-03-20', Object.assign({ validThrough: '2027-01-01' }, SIGNED));
    ok('... a signed quote keeps its own date', r.setDay === '' && iso(r.ms) === '2027-03-21T03:59:59.000Z', r);
    ok('any day from tomorrow up to a year', !pick('2027-03-02').refuse && !pick('2028-02-29').refuse);
    for (const bad of ['2027-03-01', '2027-02-01', '2028-03-01', '2027-02-30', 'soon', 30, { a: 1 }]) ok('refused: ' + JSON.stringify(bad), /from tomorrow up to a year/.test(pick(bad).refuse));
  }

  console.log('\nA2. a year at most, however the day got on the quote (Joe, 2026-12-29)');
  {
    const end = (day, o) => ESL.linkEnd(Object.assign({ nowMs: at('2027-03-01T15:00:00Z'), est: { validThrough: day }, timeZone: NY }, o));
    ok('a year out: a link', !end('2028-02-29').refuse && end('2028-02-29').days === 365);
    const r = end('2028-03-01');
    ok('a day more: no link, and the rep is told what to pick', r.refuse === 'Pick a last day no more than a year from now. Nothing was sent.' && r.tooFar === true && r.ended === '2028-03-01', r);
    ok('... unless a new day is picked with it, which the quote takes', !end('2029-01-01', { pick: '2027-06-01' }).refuse && end('2029-01-01', { pick: '2027-06-01' }).setDay === '2027-06-01');
    ok('a signed quote holds its price, so its date is not looked at', !ESL.linkEnd({ nowMs: at('2027-03-01T15:00:00Z'), est: Object.assign({ validThrough: '2029-01-01' }, SIGNED), timeZone: NY }).refuse);
  }

  console.log('\nB. the e-sign envelope');
  {
    const signer = { id: 's1', name: 'Dana Test', email: 'dana@example.test' };
    const mint = async (est, env, opts) => {
      const db = kit.makeDb({ 'estimates/E1': est, 'esign_tokens/OLD': { envelopeId: 'ENV', status: 'pending' } });
      const IO = kit.loadHandler('esign-io.js', db, kit.makeStorage({}), {}, ['./esign-logic']).fns;
      const e = Object.assign({ kind: 'estimate', estimateId: 'E1', ownerUid: 'U1', leadId: 'L1', timeZone: NY }, env || {});
      let out = null, err = null;
      try { out = await IO.mintSignerLink(db, 'ENV', e, signer, opts); } catch (x) { err = x; }
      return { out, err, est: db._get('estimates/E1'), old: db._get('esign_tokens/OLD').status, tok: out && db._get('esign_tokens/' + out.token) };
    };
    const soon = dayFromNow(6);
    let m = await mint({ validThrough: soon });
    ok('the saved link ends on the quote\'s last day', m.out && m.out.expiresAtMs === lastSecond(soon) && m.tok.expiresAt.toMillis() === lastSecond(soon), m.err && m.err.message);
    ok('... and the email names that day', /This secure link ends on March 8, 2027 and can only be used once\./.test(ESL.linkEmail({ endsAtMs: at('2027-03-09T04:59:59Z'), timeZone: NY, link: 'x' }).html));
    m = await mint({ validThrough: dayFromNow(90) });
    ok('a quote good for months: so is the link', m.out && m.out.expiresAtMs === lastSecond(dayFromNow(90)));
    const day = dayFromNow(12);
    m = await mint({ validThrough: soon, total: 100 }, null, { pick: day });
    ok('the rep picks a day: the link ends then, and the quote prints it', m.out && m.out.expiresAtMs === lastSecond(day) && m.est.validThrough === day && m.est.total === 100 && !('validUntil' in m.est), m.err ? m.err.message : m.est);
    m = await mint({ validThrough: dayFromNow(-2), quickQuote: { number: 'Q1', validThrough: dayFromNow(-2) } }, null, { pick: day });
    ok('... a Quick Proposal that had run out, on every copy of its date', m.out && m.est.validThrough === day && m.est.validUntil === day && (m.est.quickQuote.validThrough === day || m.est['quickQuote.validThrough'] === day), m.err ? m.err.message : m.est);
    m = await mint({ validThrough: soon }, null, { pick: 'tomorrow' });
    ok('... a pick that is not a day: refused, nothing changed', m.err && m.err.code === 'failed-precondition' && m.est.validThrough === soon && m.old === 'pending', m.err && m.err.message);
    m = await mint({ validThrough: day }, null, { endsAtMs: lastSecond(soon) });
    ok('the next signer gets the first signer\'s last day, not a fresh one', m.out && m.out.expiresAtMs === lastSecond(soon), m.err && m.err.message);
    m = await mint({ validThrough: dayFromNow(-2) });
    ok('an expired quote: refused, and the link already out is left as it was', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && m.old === 'pending', [m.err && m.err.message, m.old]);
    m = await mint({ validThrough: dayFromNow(400) });
    ok('a quote saved with a day over a year away: refused, and the link already out is left as it was', m.err && /no more than a year/.test(m.err.message) && m.old === 'pending', [m.err && m.err.message, m.old]);
    m = await mint({ validThrough: dayFromNow(400) }, null, { endsAtMs: lastSecond(soon) });
    ok('... the next signer of one already going round still gets their link', m.out && m.out.expiresAtMs === lastSecond(soon), m.err && m.err.message);
    m = await mint(Object.assign({ validThrough: dayFromNow(-2) }, SIGNED));
    ok('a signed quote being sent again is not refused', m.out && m.out.expiresAtMs === lastSecond(dayFromNow(30)), m.err && m.err.message);
    m = await mint({}, { kind: 'upload', estimateId: null });
    ok('an uploaded PDF: 30 days', m.out && m.out.expiresAtMs === lastSecond(dayFromNow(30)), m.err && m.err.message);
    m = await mint({}, { kind: 'upload', estimateId: null }, { pick: day });
    ok('... or the day the rep picks', m.out && m.out.expiresAtMs === lastSecond(day), m.err && m.err.message);
  }

  console.log('\nC. the deal page');
  {
    const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-work', './two-option-gate', './signed-price', './deal-choices',
      './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window', './deposit-rule',
      './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic', './deal-accepted-tier'];
    const mint = async (est, pick) => {
      const page = 'deal_rooms/U1/deal0001.html';
      const db = kit.makeDb({
        'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1' },
        'estimates/E1': Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', tier: 'better', mode: 'cash', grandTotal: 12000, subtotal: 12000, tax: 0,
          rows: [{ code: 'X', desc: 'Shingles', qty: '1', total: 12000, retailTotal: 12000 }] }, est),
        'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', estimateId: 'E1', status: 'draft', customerName: 'Dana Test', tiers: { better: { price: 12000 } } },
        'companyProfile/U1': { brand: { legalName: 'Acme Roofing LLC' }, timeZone: NY },
      });
      const { fns } = kit.loadHandler('deal-acceptance.js', db, kit.makeStorage({ [page]: '<html><body>x</body></html>' }), {
        './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' }, './attic-gate': {}, './esign-io': { setQuoteDay },
      }, REAL);
      let err = null;
      try { await fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: Object.assign({ dealId: 'deal0001' }, pick ? { validThrough: pick } : {}), rawRequest: { headers: {} } }); } catch (x) { err = x; }
      return { err, toks: db._all('deal_accept_tokens'), est: db._get('estimates/E1') };
    };
    const soon = dayFromNow(4);
    let m = await mint({ validThrough: soon });
    ok('the link ends on the quote\'s last day', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(soon), m.err ? m.err.message : m.toks.length);
    m = await mint({ validThrough: dayFromNow(-1) });
    ok('an expired quote: refused, nothing saved', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
    ok('... and the rep\'s page is told which day, so it can ask for a new one', m.err && m.err.details && m.err.details.quoteEnded === dayFromNow(-1), m.err && m.err.details);
    m = await mint({ validThrough: dayFromNow(400) });
    ok('over a year away: refused the same way, so the page asks for a new day', m.err && /no more than a year/.test(m.err.message) && m.err.details.quoteEnded === dayFromNow(400) && !m.toks.length, m.err && m.err.message);
    m = await mint({ validThrough: dayFromNow(-1) }, dayFromNow(45));
    ok('a new day picked: the link ends then, and the quote prints it', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(dayFromNow(45)) && m.est.validThrough === dayFromNow(45), m.err ? m.err.message : m.est);
  }

  console.log('\nD. a contract sent as a document');
  {
    const REAL = ['./path-owner', './ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './customer-estimate-rows', './signed-price', './attic-ack', './esign-io'];
    const KY = require(path.join(FN, 'ky-insurance-law.js'));
    const p = 'documents/U1/L1/d1.html';
    const forms = '<div data-nbd-noc="ftc">a</div><div data-nbd-noc="ftc">b</div>';
    const html = '<html><body><h1>Contract</h1><!--nbd-cancel-packet:start-->' + forms + '<!--nbd-cancel-packet:end--></body></html>';
    const mint = async (est, type, pick, row) => {
      const db = kit.makeDb({
        'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', email: 'dana@example.test', address: '9 Elm St, Milford, OH 45150', state: 'OH', primaryEstimateId: 'E1' },
        'leads/L1/documents/d1': Object.assign({ type: type || 'contract', typeName: 'Doc', htmlPath: p, userId: 'U1' }, row),
        'estimates/E1': Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', grandTotal: 12000, subtotal: 12000, tax: 0, mode: 'cash', rows: [{ desc: 'Shingles', qty: '1', total: 12000, retailTotal: 12000 }] }, est),
        'companyProfile/U1': { timeZone: NY },
      });
      const { fns } = kit.loadHandler('remote-signing.js', db, kit.makeStorage({ [p]: html }), { './attic-gate': { gated: () => false }, './esign-io': { retireOtherOffers: async () => {}, setQuoteDay } }, REAL);
      let err = null;
      try { await fns.createSignRequest({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { leadId: 'L1', docId: 'd1', signerEmail: 'dana@example.test', ...(pick ? { validThrough: pick } : {}) } }); } catch (x) { err = x; }
      return { err, toks: db._all('doc_sign_tokens'), est: db._get('estimates/E1') };
    };
    ok('control: the made-up contract carries its cancellation forms', KY.hasCancelPacket(html));
    const soon = dayFromNow(3);
    let m = await mint({ validThrough: soon });
    ok('the link ends on the quote\'s last day', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(soon), m.err ? m.err.message : m.toks);
    m = await mint({ validThrough: dayFromNow(-1) });
    ok('an expired quote: refused, nothing saved', m.err && m.err.code === 'failed-precondition' && /good through/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
    m = await mint({ validThrough: dayFromNow(-1) }, 'certificate_of_completion');
    ok('a document that is not a contract has nothing to do with the quote\'s date', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(dayFromNow(30)), m.err && m.err.message);
    m = await mint({ validThrough: soon }, 'contract', dayFromNow(20));
    ok('a day picked for a contract: its link and the quote both take it', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(dayFromNow(20)) && m.est.validThrough === dayFromNow(20), m.err ? m.err.message : m.est);
    m = await mint({ validThrough: soon }, 'certificate_of_completion', dayFromNow(20));
    ok('... for any other document, only its link', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(dayFromNow(20)) && m.est.validThrough === soon, m.err ? m.err.message : m.est);
    m = await mint({ validThrough: soon }, 'proposal', null, { validThrough: dayFromNow(9) });
    ok('a proposal\'s link ends on the day the proposal prints', m.toks.length === 1 && m.toks[0].expiresAt.toMillis() === lastSecond(dayFromNow(9)), m.err && m.err.message);
    m = await mint({ validThrough: soon }, 'proposal', dayFromNow(20), { validThrough: dayFromNow(9) });
    ok('... and no other day can be put on it', m.err && /prints its own last day/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
    m = await mint({ validThrough: soon }, 'proposal', null, { validThrough: dayFromNow(-1) });
    ok('... a proposal past the day it prints: refused, make a new one', m.err && /has passed\. Make a new proposal/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
    m = await mint({ validThrough: soon }, 'proposal', null, { validThrough: dayFromNow(400) });
    ok('... one that prints a day over a year away: refused too', m.err && /more than a year from now\. Make a new proposal/.test(m.err.message) && !m.toks.length, m.err && m.err.message);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });

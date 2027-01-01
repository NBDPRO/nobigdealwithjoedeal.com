/**
 * tests/two-option-quotes-2026-12-30.test.js: a Quick Quote with two whole choices (J-135 Part B).
 *
 * Joe 2026-12-30: "Build it". Behind quickQuoteTwoOptions, off. This holds:
 *   - until someone picks, the quote has no price of its own anywhere;
 *   - the paper and the email say a pick is not a signature and not a payment;
 *   - the server refuses it with the switch off, on an insurance job, or half filled in.
 * All names and prices here are made up.
 *
 * Zero deps. Run: node tests/two-option-quotes-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const t = K.suite('Two-option quotes: setup, paper and price checks (J-135 Part B, off)');
const ok = t.ok;

const TO = require(path.join(FN, 'two-option-logic.js'));
const QQ = require(path.join(FN, 'quick-quote-logic.js'));
const Quote = require(path.join(FN, 'quick-quote.js'));
const Law = require(path.join(FN, 'ky-insurance-law.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js'));
const SP = require(path.join(FN, 'signed-price.js'));
const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));

const NBD = QQ.NBD_OWNER_UID, OTHER = 'co-other-roofer';
const LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', email: 'pat@example.com', jobType: 'cash', userId: NBD, companyId: NBD };
const TWO = { options: [{ name: 'Full roof replacement', price: '$9,000', items: 'Take off the old shingles\n- New underlayment\n\n• Clean up the yard' }, { name: 'Roof repair', price: '1200', items: 'Replace the damaged shingles' }], recommended: 'a' };
const input = (over) => Object.assign({ two: TWO, lead: LEAD, who: 'Joe', number: 'Q-1', quoteDate: '2026-12-30', validThrough: '2027-01-29', company: QQ.companyFor(NBD) }, over);
const model = (over) => TO.buildModel(input(over));
const record = (over) => JSON.parse(JSON.stringify(Object.assign({ userId: NBD, companyId: NBD, leadId: 'L1' }, TO.toEstimateRecord(model(over)))));
const words = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const code = async (p) => { try { await p; return ''; } catch (e) { return e.code || e.message; } };

function world(o) {
  o = Object.assign({ on: true }, o);
  const docs = { 'estimates/q1': Object.assign(record(), o.est), 'leads/L1': Object.assign({}, LEAD, o.lead), ['feature_flags/' + NBD]: { quickQuoteTwoOptions: o.on } };
  const deps = {
    docs, sent: [], env: {}, now: () => 1798600000000, logger: { info() {}, warn() {}, error() {} }, bucket: null,
    db: { collection: () => ({ get: async () => { if (o.jobs === null) throw new Error('down'); return { docs: (o.jobs || []).map((j, i) => ({ id: 'j' + i, data: () => j })) }; } }), doc: (p) => ({ get: async () => { if (o.flagsDown && p.startsWith('feature_flags/')) throw new Error('down'); return { exists: !!docs[p], data: () => docs[p] }; }, set: async () => { deps.wrote = true; } }) },
    KyLaw: Law, isPlatformTenant: () => true, SendGuard: { callerCanAccessLead: () => true, leadIsDoNotContact: () => false },
    stripeKey: () => 'sk_' + 'test_abc', isValidEmail: () => true, rateLimit: async () => {}, serverTimestamp: () => 'TS',
    renderPdf: async (html) => { deps.pdf = html; return new Uint8Array(4); },
    resend: () => ({ emails: { send: async (m) => { deps.sent.push(m); return { data: { id: 'em' } }; } } }), logEmail: async () => {},
  };
  deps.act = (body) => Quote.handle(deps, { uid: NBD, companyId: NBD, role: 'admin', email_verified: true }, Object.assign({ quoteId: 'q1' }, body));
  return deps;
}

(async () => {
  // ── One module, two copies ───────────────────────────────────────────────
  ok('docs and functions copies are the same', K.read('docs/pro/js/two-option-logic.js') === K.read('functions/two-option-logic.js'));
  ok('the switch is off for everyone until someone turns it on', require(path.join(FN, 'flags-registry.js')).FIRESTORE_FLAGS.some((f) => f.name === TO.FLAG && f.default === false && f.dark === true));

  // ── What was typed ───────────────────────────────────────────────────────
  {
    const n = TO.normalize(TWO);
    ok('prices are whole cents and the list drops blanks and bullets', n.options[0].cents === 900000 && n.options[1].cents === 120000 && n.options[0].items.join('|') === 'Take off the old shingles|New underlayment|Clean up the yard', n);
    ok('a good quote has no problems', TO.validate(TWO).length === 0, TO.validate(TWO));
    const bad = (i, o) => TO.validate({ options: TWO.options.map((x, k) => (k === i ? Object.assign({}, x, o) : x)) })[0] || '';
    ok('no name, no price, zero, words for a price, and nothing included are each stopped', /Option 1 needs a name/.test(bad(0, { name: ' ' })) && ['', '0', 'abc', '-5'].every((p) => /Option 2 needs a price/.test(bad(1, { price: p }))) && /what.s included/.test(bad(1, { items: '\n - \n' })));
    ok('a last day past what the customer\'s link can reach is stopped', TO.validate(TWO, { validThrough: '2027-01-29', now: new Date('2026-12-30T12:00:00') }).length === 0 && /within 80 days/.test(TO.validate(TWO, { validThrough: '2027-06-01', now: new Date('2026-12-30T12:00:00') })[0]));
    ok('two options with one name are stopped', /different names/.test(bad(1, { name: 'full roof REPLACEMENT' })));
    ok('one option, three options or none is not a two-option quote', !TO.isOpen({ type: 'quick_quote', quickQuote: { twoOptions: { options: [{}] } } }) && !TO.isOpen({ type: 'quick_quote', quickQuote: {} }) && !TO.isOpen(null) && TO.normalize({ options: [{}, {}, {}] }).options.length === 2);
  }

  // ── No price until someone picks ─────────────────────────────────────────
  {
    const est = record();
    ok('it is open, and it has no total and no lines', TO.isOpen(est) && est.lineItems.length === 0 && ['grandTotal', 'amount', 'subtotal'].every((k) => est[k] === null) && est.quickQuote.baseTotalCents === null && est.quickQuote.lines.length === 0, est);
    ok('the estimate readers find no price: not either one, not both added', CER.estimateValue(est) === 0 && CER.buildDocLineItems(est).every((l) => !(Number(l.total) > 0)));
    ok('it is not hidden from the list as a test entry', CER.isJunkEstimate(Object.assign({ id: 'q1' }, est)) === false);
    const snap = SP.signRequestSnapshot('L1', Object.assign({}, LEAD, { primaryEstimateId: 'q1' }), est, 'q1', 1);
    ok('a contract finds no price to lock on it', snap.snapshot == null && snap.reason === 'no_total', snap);
    ok('the CRM can say both prices', TO.priceWords(TO.read(est)) === '$9,000 or $1,200', TO.priceWords(TO.read(est)));
    let said = '';
    try { PDF.lines && PDF.draw({ internal: { pageSize: { getWidth: () => 216 } } }, est, { lead: LEAD, quickQuote: QQ }); } catch (e) { said = e.message; }
    ok('the one-total PDF button says to open the quote', /two options/.test(said), said);
    const patch = TO.updatePatch(TO.toEstimateRecord(model()));
    ok('saving it over a one-price quote clears the price, the lines and the card link', patch.grandTotal === null && patch.lineItems.length === 0 && patch['quickQuote.paymentLink'] === null && patch['quickQuote.lines'].length === 0 && !('status' in patch), patch);
  }

  // ── The paper and the email ──────────────────────────────────────────────
  {
    const m = model(), html = words(TO.renderHtml(m)), mail = TO.buildEmail(m), all = html + mail.text;
    ok('both names, both prices and what each includes are on the paper', ['Full roof replacement', '$9,000.00', 'Clean up the yard', 'Roof repair', '$1,200.00', 'Replace the damaged shingles', 'Joe recommends', 'Valid through: January 29, 2027'].every((s) => html.includes(s)), html);
    ok('each option has the house payment terms for its own price', html.includes('50% deposit ($4,500.00) to schedule the work.') && html.includes('Payment in full ($1,200.00) is due at completion.'), html);
    const bare = TO.renderHtml(Object.assign({}, m, { options: m.options.map((o, i) => Object.assign({}, o, i ? {} : { terms: '' })) }));
    ok('an option whose terms are held back has no empty Payment terms heading', bare.split('Payment terms').length === 2 && TO.renderHtml(m).split('Payment terms').length === 3);
    ok('the prices are never added up', !/10,200/.test(all));
    ok('the paper has no place to sign or accept', !/I accept|signature\|Date|Acceptance|Customer signature/i.test(html));
    ok('the paper and the email say a pick is not signing or paying, with the contract sentence', html.includes('You aren\u2019t signing or paying anything yet.') && mail.text.includes('It isn\u2019t a signature or a payment.') && html.includes(TO.FINAL_CONTRACT) && mail.text.includes(TO.FINAL_CONTRACT), mail.text);
    ok('the contract sentence is the one every quote prints', QQ.renderHtml(QQ.buildModel({ lines: [{ text: 'x', price: '1' }], lead: LEAD })).includes(TO.FINAL_CONTRACT));
    ok('no warranty years, license, claim or inspection words of our own', QQ.scanForbidden(TO.customerText(m) + TO.mailWords(mail.text, m)).length === 0, QQ.scanForbidden(TO.customerText(m) + TO.mailWords(mail.text, m)));
    ok('the email signs off Joe Deal, No Big Deal Home Solutions, with no "Owner" and no LLC', /\n\nJoe Deal\nNo Big Deal Home Solutions\n[^\n]*$/.test(mail.text) && !/Owner/.test(mail.text), mail.text);
    ok('the paper keeps the LLC name', html.includes('No Big Deal Solutions LLC') && !/Home Solutions/.test(html));
    ok('the wording check lets that name through as the sign-off line only', QQ.scanForbidden(TO.mailWords('Hi from No Big Deal Home Solutions\n' + mail.text, m)).length === 1);
    const url = 'https://example.com/pick?x=1';
    ok('the link goes above the closing line, once, and still goes in when that line was edited out', TO.withLink(mail.text, url).indexOf(url) < TO.withLink(mail.text, url).indexOf('Reply to this email') && TO.withLink(TO.withLink(mail.text, url), url).split(url).length === 2 && TO.withLink('Hi Pat', url).endsWith(url));
    const nasty = TO.renderHtml(model({ two: { options: [{ name: '<img src=x onerror=alert(1)>', price: '5', items: '<script>x</script>' }, TWO.options[1]] } }));
    ok('typed text is never markup', !/<img src=x|<script>x/.test(nasty));
    const co = TO.buildModel(input({ company: { name: 'Other Roofer', phone: '555' }, who: TO.whoFor(OTHER, { name: 'Other Roofer' }), brand: QQ.brandFor(OTHER, null), depositConfig: { CASH_DEPOSIT_PCT: 0 }, cardFee: false }));
    const theirs = words(TO.renderHtml(co)) + TO.buildEmail(co).text;
    ok('another company\'s quote is its own: its name, its deposit rule, no Joe and no NBD', theirs.includes('Other Roofer recommends') && !/Joe|No Big Deal|NBD|50%|card processing/.test(theirs), theirs);
    ok('a different price, note, list or last day is a different version', new Set([m, model({ intro: 'Hi' }), model({ validThrough: '2027-01-30' }), model({ two: { options: [Object.assign({}, TWO.options[0], { price: '9001' }), TWO.options[1]], recommended: 'a' } }), model({ two: { options: [Object.assign({}, TWO.options[0], { items: 'x' }), TWO.options[1]], recommended: 'a' } })].map(TO.version)).size === 5 && TO.version(m) === TO.version(model()));
  }

  // ── The picked one ───────────────────────────────────────────────────────
  {
    const p = TO.pickedRecord(record(), 'b', { lead: LEAD, company: QQ.companyFor(NBD) }, { atMs: 1, by: 'customer' });
    const r = p.record;
    ok('a pick makes it an ordinary quote at that option\'s whole price', r.grandTotal === 1200 && r.amount === 1200 && r.quickQuote.baseTotalCents === 120000 && r.lineItems.length === 1 && r.lineItems[0].total === 1200 && TO.isPicked(r) && !TO.isOpen(r), r);
    ok('what is included is on the line a contract reads', r.lineItems[0].description === 'Roof repair: Replace the damaged shingles', r.lineItems[0].description);
    ok('it keeps both options and says which was picked', r.quickQuote.twoOptions.options.length === 2 && r.quickQuote.twoOptions.picked.name === 'Roof repair' && r.quickQuote.twoOptions.picked.cents === 120000);
    const full = TO.pickedRecord(record(), 'a', { lead: LEAD }, {}).record;
    ok('the total is the full price, not the deposit', full.grandTotal === 9000 && full.quickQuote.depositCents === 450000);
    ok('there is no third option', TO.pickedRecord(record(), 'c', { lead: LEAD }) === null);
  }

  // ── Insurance ────────────────────────────────────────────────────────────
  {
    const ins = (l) => TO.insuranceJob(Object.assign({}, LEAD, l), Law);
    ok('a cash job is fine', ins({}) === false && ins({ jobType: '' }) === false);
    ok('an insurance type, insurance funding, a claim number or a carrier is not', ins({ jobType: 'insurance' }) && ins({ fundingType: 'insurance_plus_upgrade' }) && ins({ claimNumber: 'C-1' }) && ins({ insCarrier: 'Some Carrier' }));
    ok('not being able to check counts as insurance', TO.insuranceJob(LEAD, null) === true && TO.insuranceJob(LEAD, Law, null) === true);
    ok('a cash customer with an insurance job is an insurance customer', TO.insuranceJob(LEAD, Law, [{ id: 'j', title: 'Roof', jobType: 'insurance' }]) === true && TO.insuranceJob(LEAD, Law, [{ id: 'j', title: 'Gutters', jobType: 'cash' }]) === false);
  }

  // ── The server ───────────────────────────────────────────────────────────
  {
    const d = world(), pv = await d.act({ action: 'preview' });
    ok('preview: both options, the PDF with both, no card link choices', pv.ok && pv.twoOptions.options.length === 2 && d.pdf.includes('Roof repair') && d.pdf.includes('Full roof replacement') && pv.linkChoices.length === 0 && pv.totals === undefined, pv);
    ok('no card link can be made', await code(d.act({ action: 'link', choice: 'base' })) === 'not_picked' && !d.wrote);
    ok('switch off: refused', await code(world({ on: false }).act({ action: 'preview' })) === 'two_options_off');
    const down = world({ flagsDown: true });
    ok('switch unreadable: refused, not guessed', await code(down.act({ action: 'preview' })) !== '' && !down.pdf);
    ok('insurance job: refused, whatever the browser said', await code(world({ lead: { claimNumber: 'C-1' } }).act({ action: 'preview' })) === 'insurance_job');
    ok('…also when it is on one of their jobs', await code(world({ jobs: [{ title: 'Roof', jobType: 'insurance' }] }).act({ action: 'preview' })) === 'insurance_job');
    ok('…and when their jobs cannot be read', await code(world({ jobs: null }).act({ action: 'preview' })) === 'jobs_unread');
    const half = record(); half.quickQuote.twoOptions.options[1].cents = 0;
    ok('a price of zero written straight to the record: refused', await code(world({ est: { quickQuote: half.quickQuote } }).act({ action: 'preview' })) === 'two_options_incomplete');
    const said = record(); said.quickQuote.twoOptions.options[0].items = ['Free inspection'];
    ok('words we don\u2019t use: refused', await code(world({ est: { quickQuote: said.quickQuote } }).act({ action: 'preview' })) === 'wording');
    ok('nothing was sent by any of this', d.sent.length === 0);
  }
  t.done();
})();

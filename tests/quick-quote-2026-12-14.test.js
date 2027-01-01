/**
 * tests/quick-quote-2026-12-14.test.js — Quick Quote (J-021).
 *
 * The NBD-9417 live test (Dec 14) needed a flat-price quote built and sent in
 * about a minute. This pins the shared logic (docs/pro/js/quick-quote-logic.js,
 * mirrored byte-for-byte in functions/) and the server endpoint
 * (functions/quick-quote.js) with fakes: math, terms, Kentucky handling, the
 * card fee, the wording check, the PDF text, test-mode-only links, the From
 * address and the recipient binding.
 *
 * Zero deps. Run: node tests/quick-quote-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const server = require(path.join(ROOT, 'functions/quick-quote.js'));

console.log('QUICK QUOTE — shared logic');

ok('docs and functions copies are byte-identical',
  fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'), 'utf8') ===
  fs.readFileSync(path.join(ROOT, 'functions/quick-quote-logic.js'), 'utf8'));

ok('money parses to cents', QQ.parseMoneyToCents('$1,250.50') === 125050 && QQ.parseMoneyToCents('85') === 8500);
ok('bad money is null', QQ.parseMoneyToCents('abc') === null && QQ.parseMoneyToCents('-5') === null);

// The NBD-9417 shape: 3 flat lines + 1 option.
const lines = [{ text: 'Remove and replace damaged roof decking', price: '650' },
  { text: 'Install new underlayment and shingles over the repair', price: '480.00' },
  { text: 'Seal and flash the wall joint', price: '$220' }];
const options = [{ text: 'Add a gutter guard on the garage run', price: '175' }];

let t = QQ.computeTotals({ lines, options });
ok('base total is the lines only', t.baseTotalCents === 135000, t.baseTotalCents);
ok('option is not in the base total', t.optionTotalCents === 17500 && t.totalWithOptionCents === 152500, t);
ok('no tax by default', t.baseTaxCents === 0 && t.taxPct === 0);
t = QQ.computeTotals({ lines, options, taxOn: true, taxPct: '6' });
ok('tax only when turned on', t.baseTaxCents === 8100 && t.baseTotalCents === 143100, t);
ok('tax rate without the toggle is ignored', QQ.computeTotals({ lines, taxPct: '6' }).baseTaxCents === 0);
ok('blank rows are dropped', QQ.normalizeLines([{ text: '', price: '' }, { text: 'A', price: '1' }]).length === 1);
ok('a line with no price is reported', QQ.validate({ lines: [{ text: 'Gutter', price: '' }] }).some((e) => /needs a price/.test(e)));
ok('an empty quote is reported', QQ.validate({ lines: [] }).some((e) => /at least one line/.test(e)));

// Terms
let terms = QQ.defaultTerms({ totalCents: 135000 });
ok('under $2,000: due at completion', terms.kind === 'completion' && /due at completion/.test(terms.text), terms);
terms = QQ.defaultTerms({ totalCents: 200000 });
ok('exactly $2,000: still due at completion', terms.kind === 'completion');
terms = QQ.defaultTerms({ totalCents: 500000, hasOption: true });
ok('over $2,000: 50% deposit to schedule', terms.kind === 'deposit50' && terms.depositCents === 250000 && /50% deposit \(\$2,500\.00\) to schedule/.test(terms.text), terms);
terms = QQ.defaultTerms({ totalCents: 900000, kyInsurance: true });
ok('KY insurance: nothing due at signing', terms.kind === 'ky' && terms.depositCents === 0 && /Nothing is due at signing/.test(terms.text) && /cancellation period/.test(terms.text));

// Card fee
ok('3% card fee to the cent', QQ.cardFeeCents(135000) === 4050);
ok('no card fee on a KY insurance job', QQ.cardFeeCents(135000, true) === 0);
const big = QQ.computeTotals({ lines: [{ text: 'Roof section', price: '3000' }], options });
const dep = QQ.paymentLinkPlan(big, QQ.defaultTerms({ totalCents: big.baseTotalCents }), 'deposit', false);
ok('deposit link: half plus 3%', dep.ok && dep.amountCents === 150000 && dep.feeCents === 4500 && dep.totalCents === 154500, dep);
ok('no deposit link under $2,000', QQ.paymentLinkPlan(QQ.computeTotals({ lines }), QQ.defaultTerms({ totalCents: 135000 }), 'deposit').ok === false);
ok('with-option link uses the total with option', QQ.paymentLinkPlan(big, {}, 'withOption', false).amountCents === 317500);

// Wording
const banned = ['Licensed & Insured', 'lifetime shingles', '10-year warranty', 'NBD Pledge', 'free inspection', 'insurance', 'claim', 'adjuster',
  'storm damage', 'color matching', 'd/b/a', '$85 per hour', 'O&P', 'overhead', 'Yelp', 'No Big Deal Home Solutions', 'our cost'];
banned.forEach((w) => ok('flags "' + w + '"', QQ.scanForbidden('We do ' + w + ' here').length > 0));
ok('allows "GAF Certified" and "shingles"', QQ.scanForbidden('GAF Certified crew, new shingles, flashing').length === 0);
ok('inspection suggests Roof Check', QQ.scanForbidden('inspection')[0].hint === 'Roof Check');

// Joe 2026-12-29: no fee on debit cards, 3% on credit cards (before that: every card, 2026-12-14).
{
  const lm = QQ.buildModel({ lines: [{ text: 'Repair', price: '500' }], lead: { firstName: 'Test', email: 'qq-test@example.com', customerId: 'NBD-TEST' } });
  const withLink = QQ.buildEmail(lm, { url: 'https://nobigdealwithjoedeal.com/pay/quote/q1/x', amountCents: 50000, feeCents: 1500 });
  const noLink = QQ.buildEmail(lm, null);
  ok('email with a card link: no fee on debit, 3% on credit, and the no-fee ways', withLink.text.indexOf('Debit cards have no card fee. You can also pay by check or bank transfer (ACH) with no fee. A credit card adds a 3% card processing fee of $15.00.') !== -1, withLink.text);
  ok('the note printed on the quote says credit cards only', lm.cardFeeNote === 'Credit card payments include a 3% card processing fee. Debit cards, check, cash or Zelle carry no fee.', lm.cardFeeNote);
  ok('email without a card link has no debit note', noLink.text.indexOf(QQ.DEBIT_NOTE) === -1);
  ok('debit note passes the wording check', QQ.scanForbidden(QQ.DEBIT_NOTE).length === 0);
}

// Model, PDF, email
const lead = { firstName: 'Test', lastName: 'Customer', address: '1 Test St, Test, OH', email: 'qq-test@example.com', phone: '(000) 000-0000', customerId: 'NBD-TEST' };
const model = QQ.buildModel({ lines, options, lead, quoteDate: '2026-12-14', validThrough: '2027-01-13', intro: 'Thanks for having us out.', number: 'NBD-TEST-Q261214' });
ok('customer is filled from the record', model.customer.name === 'Test Customer' && model.customer.crmId === 'NBD-TEST' && model.customer.email === 'qq-test@example.com');
ok('company is No Big Deal Solutions LLC', model.company.name === 'No Big Deal Solutions LLC' && model.company.email === 'info@nobigdealwithjoedeal.com');
ok('the default quote passes its own wording check', QQ.scanForbidden(QQ.customerText(model)).length === 0, QQ.scanForbidden(QQ.customerText(model)));
const html = QQ.renderHtml(model);
['No Big Deal Solutions LLC', 'info@nobigdealwithjoedeal.com', '(859) 420-7382', 'nobigdealwithjoedeal.com', 'by Jonathan Deal, Managing Member, No Big Deal Solutions LLC',
  'Customer signature', 'Total with option', '$1,350.00', '$1,525.00', 'NBD-TEST'].forEach((s) => ok('PDF shows ' + s, html.indexOf(s) !== -1));
ok('PDF has two acceptance checkboxes', (html.match(/class="box"/g) || []).length >= 2);
ok('PDF has no tax line when tax is off', !/Sales tax/.test(html));
ok('PDF has no overhead or profit line', !/overhead|O&amp;P|O&P/i.test(html));
const evil = QQ.renderHtml(QQ.buildModel({ lines: [{ text: '<img src=x onerror=alert(1)>', price: '1' }], lead }));
ok('PDF escapes typed text', evil.indexOf('<img src=x') === -1);
const ky = QQ.buildModel({ lines: [{ text: 'Roof section', price: '3000' }], lead, kyInsurance: true, termsText: '50% due now' });
ok('KY job keeps the KY terms whatever was typed', /Nothing is due at signing/.test(ky.terms.text) && ky.cardFeeNote === '');
const finalContract = 'Work will begin only after the homeowner and the contractor sign the final contract.';
ok('the final contract sentence sits under the acceptance box, before the signatures', html.split(finalContract).length === 2
  && html.indexOf('I accept the work above') < html.indexOf(finalContract) && html.indexOf(finalContract) < html.indexOf('Customer signature'));
ok('no payment link for a Kentucky insurance quote, whatever amount is picked', ['deposit', 'base', 'withOption'].every((c) => QQ.paymentLinkPlan(big, QQ.defaultTerms({ totalCents: big.baseTotalCents }), c, true).reason === 'KY_INSURANCE'));
const mail = QQ.buildEmail(model, { url: 'https://nobigdealwithjoedeal.com/pay/quote/q1/abc', amountCents: 135000, feeCents: 4050 });
ok('email names the attachment, totals and link', /attached/.test(mail.text) && /\$1,350\.00/.test(mail.text) && /\/pay\/quote\/q1\/abc/.test(mail.text) && /3% card processing fee/.test(mail.text));
ok('email passes the wording check', QQ.scanForbidden(mail.subject + '\n' + mail.text).length === 0);
const rec = QQ.toEstimateRecord(model, { photoIds: ['p1'], photoCaptions: ['Before'] });
ok('record is a quick_quote with the base total', rec.type === 'quick_quote' && rec.grandTotal === 1350 && rec.status === 'Draft' && rec.quickQuote.totalWithOptionCents === 152500);
ok('record never carries signedPrice or a userId', !('signedPrice' in rec) && !('userId' in rec));
const back = QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), { lead }));
ok('record round-trips to the same totals', back.totals.baseTotalCents === 135000 && back.totals.optionTotalCents === 17500);

// Customer page wiring
const ui = fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote.js'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'docs/pro/customer.html'), 'utf8');
ok('the screen never writes innerHTML', !/\.innerHTML\s*=|insertAdjacentHTML/.test(ui));
ok('the PDF preview frame is sandboxed', /setAttribute\('sandbox', ''\)/.test(ui));
const head = page.slice(page.indexOf('<div class="panel-head-actions est-head-actions"'), page.indexOf('<div id="estimateList">'));
ok('Estimates header has the Quick Quote button first', head.indexOf('<button class="btn btn-orange ui-btn-sm" data-action="openQuickQuote"') !== -1
  && head.indexOf('data-action="openQuickQuote"') < head.indexOf('data-action="_openInDashboardEstimate"'));
ok('on phones Quick Quote is the full-width first button', /\[data-action="openQuickQuote"\] \{ grid-column:1 \/ -1; order:-1; \}/.test(page));
ok('customer page does not boot-load the screen (the bootstrap fetches it on first open)', !/quick-quote[^"]*\.js/.test(page.replace(/<!--[\s\S]*?-->/g, '')));
ok('one filled orange button in the estimates header', (head.match(/btn btn-orange/g) || []).length === 1);
ok('the send screen shows From before Send', ui.indexOf("'From'") !== -1 && ui.indexOf("'From'") < ui.indexOf("'Send to '"));

// ── server ────────────────────────────────────────────────────────────────
console.log('QUICK QUOTE — server endpoint (fakes)');

const NBD = QQ.NBD_OWNER_UID;
function fakeDeps(opts) {
  opts = opts || {};
  const docs = {
    'estimates/q1': Object.assign({ userId: 'u1', companyId: NBD, leadId: 'L1' }, QQ.toEstimateRecord(model)),
    'leads/L1': Object.assign({ userId: 'u1', companyId: NBD }, lead, opts.lead || {}),
  };
  const writes = [], sent = [], expired = [];
  const db = {
    collection: (p) => ({ get: async () => { if (opts.jobs === null) throw new Error('unavailable'); return { docs: /\/jobs$/.test(p) ? (opts.jobs || []).map((j, i) => ({ id: j.id || 'j' + i, data: () => j })) : [] }; } }),
    doc(p) {
      return {
        get: async () => ({ exists: !!docs[p], data: () => docs[p] }),
        set: async (v) => { writes.push({ p, v }); docs[p] = Object.assign({}, docs[p], v, { quickQuote: Object.assign({}, (docs[p] || {}).quickQuote, v.quickQuote) }); },
      };
    },
  };
  return {
    docs, writes, sent, expired,
    db, bucket: null, env: opts.env || {}, logger: { info() {}, warn() {}, error() {} },
    now: () => 1765700000000, serverTimestamp: () => 'TS',
    SendGuard: { callerCanAccessLead: (d, l) => l.companyId === d.companyId, leadIsDoNotContact: (l) => l.doNotContact === true, plainTextToHtml: (s) => '<p>' + s + '</p>' },
    MessagingControls: { guardEmail: async (_db, msg) => ({ send: true, msg }), REFUSAL: {} },
    KyLaw: require('../functions/ky-insurance-law'),
    isValidEmail: (e) => /@/.test(e),
    isPlatformTenant: () => opts.platform !== false,
    stripeKey: () => (opts.key === undefined ? 'sk_' + 'test_abc' : opts.key),
    stripe: () => ({ checkout: { sessions: { expire: async (id) => { expired.push(id); return {}; } } } }),
    resend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: 'em_1' } }; } } }),
    resendRejected: () => false, resendErrorMessage: () => '',
    rateLimit: async () => {},
    tenantSender: async () => null,
    // A plain Uint8Array, as puppeteer's page.pdf() answers. A Buffer here hid
    // that the emailed PDF would not open (2026-12-26).
    renderPdf: async () => new Uint8Array(Buffer.from('%PDF-1.4 fake')),
    logEmail: async () => {},
  };
}
const caller = { uid: 'u1', companyId: NBD, role: 'company_admin', email_verified: true };
// true only when the call throws with exactly this code (a returned code string
// was truthy, so a wrong error or no error at all used to pass).
async function expectErr(p, code) { try { await p; return false; } catch (e) { if (e.code !== code) console.log('    got code', e.code, 'wanted', code); return e.code === code; } }

(async () => {
  let deps = fakeDeps();
  const pv = await server.handle(deps, caller, { action: 'preview', quoteId: 'q1' });
  ok('preview shows the From address for NBD', pv.from === 'Joe Deal <jd@nobigdealwithjoedeal.com>' && pv.replyTo === 'info@nobigdealwithjoedeal.com', pv.from);
  ok('preview shows To from the customer record', pv.to === 'qq-test@example.com');
  ok('preview offers no deposit link under $2,000', !pv.linkChoices.some((c) => c.choice === 'deposit') && pv.linkChoices.some((c) => c.choice === 'withOption'));
  ok('preview: a test key may make links', pv.linkMode.allowed === true && pv.linkMode.livemode === false);

  ok('a live key makes no link', await expectErr(server.handle(fakeDeps({ key: 'sk_' + 'live_abc' }), caller, { action: 'link', quoteId: 'q1', choice: 'base' }), 'live_links_off'));
  ok('no key makes no link', (await server.handle(fakeDeps({ key: '' }), caller, { action: 'preview', quoteId: 'q1' })).linkMode.allowed === false);
  ok('another tenant gets no link', await expectErr(server.handle(fakeDeps({ platform: false }), caller, { action: 'link', quoteId: 'q1', choice: 'base' }), 'platform_only'));

  deps = fakeDeps();
  const lk = await server.handle(deps, caller, { action: 'link', quoteId: 'q1', choice: 'base' });
  const first = lk.paymentLink;
  ok('test link: our own pay page, the base price, and the credit card fee beside it', first.amountCents === 135000 && first.feeCents === 4050 && first.totalCents === 139050
    && first.livemode === false && first.url === 'https://nobigdealwithjoedeal.com/pay/quote/q1/' + first.token && /^[a-f0-9]{32}$/.test(first.token), first);
  deps.docs['estimates/q1'].quickQuote.paymentLink.session = { id: 'cs_old', card: 'credit' };
  const second = (await server.handle(deps, caller, { action: 'link', quoteId: 'q1', choice: 'base' })).paymentLink;
  ok('a new link has a new address and closes the old link\'s open Stripe page', second.token !== first.token && second.id !== first.id && second.session === null && deps.expired.join() === 'cs_old');

  const sd = await server.handle(deps, caller, { action: 'send', quoteId: 'q1', from: pv.from, to: pv.to, includeLink: true });
  const m = deps.sent[0];
  ok('send goes from jd@ to the record email with the PDF', sd.ok && m.from === pv.from && m.to === 'qq-test@example.com' && m.attachments.length === 1 && /\.pdf$/.test(m.attachments[0].filename), m && { from: m.from, to: m.to });
  const attached = Buffer.from(m.attachments[0].content, 'base64').toString('latin1');
  ok('the attached file decodes to the PDF itself', attached === '%PDF-1.4 fake', attached.slice(0, 20));
  ok('send carries the card link', m.text.indexOf(second.url) !== -1);
  ok('send marks the quote Sent', deps.writes.some((w) => w.v.status === 'Sent' && w.v.quickQuote.sentFrom === pv.from));

  ok('a changed recipient is refused', await expectErr(server.handle(fakeDeps(), caller, { action: 'send', quoteId: 'q1', to: 'someone-else@example.com' }), 'recipient_changed'));
  ok('a changed From is refused', await expectErr(server.handle(fakeDeps(), caller, { action: 'send', quoteId: 'q1', from: 'other@example.com' }), 'sender_changed'));
  ok('do-not-contact is refused', await expectErr(server.handle(fakeDeps({ lead: { doNotContact: true } }), caller, { action: 'send', quoteId: 'q1' }), 'do_not_contact'));
  ok('a viewer cannot send', await expectErr(server.handle(fakeDeps(), Object.assign({}, caller, { role: 'viewer' }), { action: 'send', quoteId: 'q1' }), 'role'));
  ok('a viewer cannot preview (it stores a PDF)', await expectErr(server.handle(fakeDeps(), Object.assign({}, caller, { role: 'viewer' }), { action: 'preview', quoteId: 'q1' }), 'role'));
  ok('a viewer cannot make a card link', await expectErr(server.handle(fakeDeps(), Object.assign({}, caller, { role: 'viewer' }), { action: 'link', quoteId: 'q1', choice: 'base' }), 'role'));
  ok('another company cannot open the quote', await expectErr(server.handle(fakeDeps(), { uid: 'u9', companyId: 'c9', role: 'company_admin', email_verified: true }, { action: 'preview', quoteId: 'q1' }), 'forbidden'));
  ok('banned words in the message stop the send', await expectErr(server.handle(fakeDeps(), caller, { action: 'send', quoteId: 'q1', message: 'Your insurance claim is covered.' }), 'wording'));

  // A link saved for older numbers is not sent.
  deps = fakeDeps();
  deps.docs['estimates/q1'].quickQuote.paymentLink = { url: 'https://buy.stripe.com/test_old', choice: 'base', amountCents: 99900, feeCents: 2997 };
  ok('a stale link is refused on send', await expectErr(server.handle(deps, caller, { action: 'send', quoteId: 'q1', includeLink: true }), 'link_stale'));
  ok('a stale link is flagged on preview', (await server.handle(deps, caller, { action: 'preview', quoteId: 'q1' })).linkStale === true);
  const T = 'a'.repeat(32), fits = (o) => server.linkMatches(Object.assign({ v: 2, token: T, url: 'https://nobigdealwithjoedeal.com/pay/quote/q1/' + T, choice: 'base', amountCents: 135000, feeCents: 4050 }, o), model, false);
  ok('a link on our pay page fits; another site or an old Stripe link (fee on debit too) never does', fits() === true && fits({ url: 'https://evil.example/pay/quote/q1/' + T }) === false
    && fits({ url: 'https://buy.stripe.com/test_1' }) === false && fits({ v: undefined }) === false);

  // Kentucky insurance is read from the lead on the server.
  deps = fakeDeps({ lead: { state: 'KY', claimNumber: 'X1' } });
  const kyp = await server.handle(deps, caller, { action: 'preview', quoteId: 'q1' });
  ok('KY lead: KY terms and no card fee', kyp.kyInsurance === true && /Nothing is due at signing/.test(kyp.terms.text) && kyp.linkChoices.length === 0);
  deps.docs['estimates/q1'].quickQuote.paymentLink = { url: 'https://buy.stripe.com/test_ky', choice: 'base', amountCents: 135000, feeCents: 0, totalCents: 135000 };
  const kyOld = await server.handle(deps, caller, { action: 'preview', quoteId: 'q1' });
  ok('KY lead: a link saved before this fix stays out of the email', kyOld.paymentLink === null && !/test_ky/.test(kyOld.text));
  ok('KY lead: that link is refused on send', await expectErr(server.handle(deps, caller, { action: 'send', quoteId: 'q1', includeLink: true }), 'link_stale'));
  ok('KY lead: no new link is made', await expectErr(server.handle(deps, caller, { action: 'link', quoteId: 'q1', choice: 'base' }), 'bad_choice'));

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/quick-quote-insurance-terms-2026-12-30.test.js — J-135, from Lincoln's note on #3919.
 *
 * Quick Quote decided "insurance" from the customer's own record, and only for
 * Kentucky. A customer marked cash with an insurance JOB got the cash deposit
 * terms, and so did every Ohio insurance customer. Now the customer's open jobs
 * are read too, and an insurance job prints the agreement's schedule (or, in
 * Kentucky, nothing due at signing), whatever was typed, on every paper.
 *
 * Every name, address and price here is made up. Zero deps.
 * Run: node tests/quick-quote-insurance-terms-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const t = K.suite('Quick Quote never prints cash deposit terms on an insurance job');
const ok = t.ok;

const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const LAW = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const JOBS = require(path.join(ROOT, 'functions/jobs-logic.js'));
const STORE = require(path.join(ROOT, 'docs/pro/js/jobs-store.js'));
const server = require(path.join(ROOT, 'functions/quick-quote.js'));

const OH = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', email: 'pat@example.com', jobType: 'cash' };
const KY = Object.assign({}, OH, { address: '100 Example Street, Florence, KY 41042' });
const INS = { id: 'j2', title: 'Roof', jobType: 'insurance', stage: 'new' };
const kind = (lead, jobs) => QQ.customerKind(lead, jobs, LAW, JOBS.isOpen);
const model = (lead, jobs, price, over) => { const k = kind(lead, jobs); return QQ.buildModel(Object.assign({ lines: [{ text: 'New roof', price }], lead, kyInsurance: k.ky, insurance: k.insurance }, over)); };
const CASH = /deposit|to schedule the work|at completion/i;

t.section('What counts as an insurance job');
{
  ok('a cash customer with no jobs is not', kind(OH, []).insurance === false && kind(OH, [{ id: 'a', title: 'Gutters', jobType: 'cash' }]).insurance === false);
  ok('a cash customer with an insurance job is', kind(OH, [INS]).insurance === true && kind(OH, [INS]).job === 'Roof');
  [['funding', { fundingType: 'insurance_claim' }], ['a carrier', { insCarrier: 'Sample Mutual' }], ['a claim number', { claimNumber: 'X-1' }], ['a claim status', { claimStatus: 'Filed' }],
    ['an insurance stage', { stage: 'claim_filed' }], ['its title', { title: 'Insurance claim, roof' }]].forEach(([what, f]) =>
    ok('…by ' + what, kind(OH, [Object.assign({ id: 'j9', title: 'Job' }, f)]).insurance === true));
  ok('a job that is lost, or closed and paid in full, is over', !kind(OH, [Object.assign({}, INS, { stageRole: 'lost' })]).insurance
    && !kind(OH, [Object.assign({}, INS, { stage: 'closed', paidInFull: true })]).insurance);
  ok('…closed but not paid is not over', kind(OH, [Object.assign({}, INS, { stage: 'closed' })]).insurance === true);
  ok('a deleted job does not count', !kind(OH, [Object.assign({}, INS, { deleted: true })]).insurance);
  ok('the card\'s own job is judged by the customer\'s record, the newer of the two', !kind(Object.assign({ activeJobId: 'j2' }, OH), [INS]).insurance);
  ok('Kentucky by the customer\'s address or by the insurance job\'s own', kind(KY, [INS]).ky && kind(OH, [Object.assign({ property: { address: '5 Sample Ave, Covington, KY 41011' } }, INS)]).ky && !kind(OH, [INS]).ky);
  ok('no state on the record: treated as Kentucky', kind({ jobType: 'cash', address: '100 Example Street' }, [INS]).ky);
  ok('jobs or the law file that could not be read are never "cash"', kind(OH, null).unread === true && QQ.customerKind(OH, [], null).unread === true);
  ok('the browser and the server agree on when a job is over', [INS, { stage: 'closed', paidInFull: true }, { stageRole: 'lost' }, { stage: 'closed' }].every((j) => JOBS.isOpen(j) === STORE.isOpen(j)));
}

t.section('The words');
{
  const oh = model(OH, [INS], '9000');
  ok('Ohio: the agreement\'s schedule, with this quote\'s amounts', oh.terms.text === '50% of the contract price ($4,500.00) is due before work begins. The balance ($4,500.00) is due when the work is complete.', oh.terms.text);
  ok('…the first payment is $4,500.00, and nothing says deposit', oh.terms.depositCents === 450000 && !CASH.test(oh.terms.text));
  ok('…and the customer\'s paper passes the wording check', QQ.scanForbidden(QQ.customerText(oh)).length === 0, QQ.scanForbidden(QQ.customerText(oh)));
  const small = model(OH, [INS], '2000');
  ok('$2,000 or less: all of it when the work is complete', small.terms.text === 'Payment in full ($2,000.00) is due when the work is complete.' && small.terms.depositCents === 0, small.terms.text);
  const big = model(OH, [INS], '30000');
  ok('Ohio over $25,000: 10% before work begins, then delivery, then the balance', big.terms.text === '10% of the contract price ($3,000.00) is due before work begins. $12,000.00 is due when your materials are delivered or work begins. The balance ($15,000.00) is due when the work is complete.', big.terms.text);
  const opt = model(OH, [INS], '9000', { options: [{ text: 'Gutters', price: '1000' }] });
  ok('an option names its share without "deposit"', /If you add the option, the payment before work begins is 50% of the new total\.$/.test(opt.terms.text), opt.terms.text);
  const ky = model(KY, [INS], '9000');
  ok('Kentucky: nothing at signing, no card fee line', /^Nothing is due at signing/.test(ky.terms.text) && ky.terms.depositCents === 0 && ky.cardFeeNote === '' && ky.kyInsurance === true);
  [OH, KY].forEach((l) => ok('typed cash terms do not replace them (' + l.address.slice(-8, -6) + ')', !CASH.test(model(l, [INS], '9000', { termsText: '50% deposit to schedule the work.' }).terms.text.replace(/due at completion/, ''))));
  const cash = model(OH, [], '9000');
  ok('control: a cash job reads as it did', cash.terms.text === '50% deposit ($4,500.00) to schedule the work. The balance ($4,500.00) is due at completion.' && cash.terms.kind === 'deposit50');
  ok('control: terms typed on a cash job still print', model(OH, [], '9000', { termsText: 'Half when the gutters arrive.' }).terms.text === 'Half when the gutters arrive.');
  const other = QQ.buildModel({ lines: [{ text: 'New roof', price: '9000' }], lead: OH, insurance: true, depositConfig: { CASH_DEPOSIT_PCT: 30 }, cardFee: false });
  ok('another company: nothing due, its contract decides', other.terms.text === 'Nothing is due with this quote. Payment follows the schedule in your contract.' && other.terms.depositCents === 0, other.terms.text);
}

t.section('Saved, and read back');
{
  const rec = QQ.toEstimateRecord(model(OH, [INS], '9000'));
  ok('the record says it is insurance, and reads back the same', rec.quickQuote.insurance === true && rec.quickQuote.termsKind === 'schedule' && QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), { lead: OH })).terms.text === rec.quickQuote.termsText);
  const was = QQ.toEstimateRecord(model(OH, [], '9000'));
  ok('a quote saved as cash changes its terms once the job is insurance', !CASH.test(QQ.buildModel(Object.assign(QQ.inputFromRecord(was), { lead: OH, insurance: true })).terms.text));
  ok('…and goes back to the cash terms if the job turns out not to be', /50% deposit/.test(QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), { lead: OH, insurance: false })).terms.text));
  ok('the card link\'s label does not say deposit', QQ.paymentLinkPlan(model(OH, [INS], '9000').totals, { kind: 'schedule', depositCents: 450000 }, 'deposit', false).label === 'Payment due before work begins');
}

function deps(lead, jobs) {
  const NBD = QQ.NBD_OWNER_UID, quote = Object.assign({ userId: 'u1', companyId: NBD, leadId: 'L1' }, QQ.toEstimateRecord(model(OH, [], '9000')));
  const docs = { 'estimates/q1': quote, 'leads/L1': Object.assign({ companyId: NBD }, lead) }, sent = [], html = [];
  return { sent, html, bucket: null, env: {}, now: () => 1765700000000, serverTimestamp: () => 'TS', logger: { info() {}, warn() {}, error() {} },
    db: { doc: (p) => ({ get: async () => ({ exists: !!docs[p], data: () => docs[p] }), set: async () => {} }),
      collection: (p) => ({ get: async () => { if (!jobs) throw new Error('unavailable'); return { docs: p === 'leads/L1/jobs' ? jobs.map((j) => ({ id: j.id, data: () => j })) : [] }; } }) },
    SendGuard: { callerCanAccessLead: () => true, leadIsDoNotContact: () => false }, MessagingControls: { guardEmail: async (_d, msg) => ({ send: true, msg }), REFUSAL: {} },
    KyLaw: LAW, isValidEmail: () => true, isPlatformTenant: () => true, stripeKey: () => 'sk_' + 'test_abc', stripe: () => ({}),
    resend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: 'e1' } }; } } }), resendRejected: () => false, resendErrorMessage: () => '',
    rateLimit: async () => {}, tenantSender: async () => null, renderPdf: async (h) => { html.push(h); return new Uint8Array(Buffer.from('%PDF')); }, logEmail: async () => {} };
}
const caller = { uid: 'u1', companyId: QQ.NBD_OWNER_UID, role: 'company_admin', email_verified: true };

(async () => {
  t.section('The emailed PDF and the email');
  {
    const d = deps(OH, [INS]), r = await server.handle(d, caller, { action: 'preview', quoteId: 'q1' });
    ok('a quote saved as cash, on a customer with an insurance job, goes out on the schedule', /50% of the contract price/.test(d.html[0]) && !CASH.test(r.terms.text) && !CASH.test(r.text), r.text);
    const kd = deps(KY, [INS]), k = await server.handle(kd, caller, { action: 'preview', quoteId: 'q1' });
    ok('…in Kentucky with nothing due and no card link', k.kyInsurance === true && /Nothing is due at signing/.test(kd.html[0]) && k.linkChoices.length === 0);
    const c = await server.handle(deps(OH, []), caller, { action: 'preview', quoteId: 'q1' });
    ok('control: a cash customer\'s quote is unchanged', /50% deposit \(\$4,500\.00\) to schedule the work/.test(c.terms.text));
    const x = deps(OH, null); let code = '';
    try { await server.handle(x, caller, { action: 'send', quoteId: 'q1' }); } catch (e) { code = e.code; }
    ok('jobs that cannot be read stop the send', code === 'jobs_unread' && x.sent.length === 0, code);
  }

  t.section('The PDF button');
  {
    const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
    const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js')), rows = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
    const est = Object.assign({ id: 'q1' }, QQ.toEstimateRecord(model(OH, [], '9000')));
    const print = (jobs) => { const said = [], pdf = new jsPDF('p', 'mm', 'letter'), w = pdf.text; pdf.text = function (s) { said.push([].concat(s).join(' ')); return w.apply(pdf, arguments); };
      PDF.draw(pdf, est, { lead: OH, brand: { legalName: 'No Big Deal Home Solutions' }, rows, quickQuote: QQ, jurisdiction: LAW, jobsStore: STORE, jobs }); return said.join(' ').replace(/\s+/g, ' '); };
    ok('an insurance job prints the schedule', /50% of the contract price \(\$4,500\.00\) is due before work begins/.test(print([INS])) && !/50% deposit/.test(print([INS])));
    let said = ''; try { print(null); } catch (e) { said = e.message; }
    ok('jobs that could not be read: no PDF', /could not be checked for insurance/.test(said), said);
  }

  t.section('Reading the jobs in the browser');
  {
    const w = (docs, fromCache) => ({ db: {}, collection: (_d, ...p) => p.join('/'), getDocs: async (p) => { if (!docs) throw new Error('offline'); return { metadata: { fromCache }, forEach: (f) => (p === 'leads/L1/jobs' ? docs : []).forEach((j) => f({ id: j.id, data: () => j })) }; } });
    ok('the customer\'s own jobs', (await QQ.readJobs(w([INS], false), 'L1'))[0].id === 'j2' && (await QQ.readJobs(w([], false), 'L1')).length === 0);
    ok('a failed read, or an empty answer from the phone\'s own copy, is "not read"', (await QQ.readJobs(w(null), 'L1')) === null && (await QQ.readJobs(w([], true), 'L1')) === null && (await QQ.readJobs({}, 'L1')) === null);
    ok('…a filled one from the phone\'s copy is used', (await QQ.readJobs(w([INS], true), 'L1')).length === 1);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });

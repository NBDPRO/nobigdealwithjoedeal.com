/**
 * tests/two-option-pick-2026-12-30.test.js: the customer picks one of two options (J-135 Part B).
 *
 * Joe 2026-12-30: "Build it". Behind quickQuoteTwoOptions, off. This holds:
 *   A. one pick, one write: the quote's price, the job value and the quote the contract reads change together;
 *   B. no contract before the pick, and the picked price right after it;
 *   C. who may pick, when, and that a second tap changes nothing;
 *   D. the customer's page and project page show both prices and never one of them as the total;
 *   E. the email carries the customer's own link, and only when the page would work;
 *   F. the page itself: it asks first, says this isn't signing or paying, and is safe to tap twice.
 *
 * Real handlers over tests/lib/doc-link-world.js, the real page script over a few fake elements.
 * Made-up names and prices, no network. Run: node tests/two-option-pick-2026-12-30.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), Module = require('module');
const H = require('./lib/doc-link-world');
const { W, fnPath, mkReq, mkRes, flush, Timestamp, pushStub, ROOT } = H;
const t = require('./lib/src-kit').suite('Two-option quotes: the pick (J-135 Part B, off)');
const ok = (name, cond, detail) => t.ok(name, cond, detail === undefined || cond ? undefined : JSON.stringify(detail));

const worldLoad = Module._load;
const EXTRA = { './photo-reencode': { reencodePhoto: async (b) => b }, './job-spine': { spineAfterDealAccept: async () => ({}), recordJobEvent: async () => ({}) } };
Module._load = function (request) { return Object.prototype.hasOwnProperty.call(EXTRA, request) ? EXTRA[request] : worldLoad.apply(this, arguments); };
pushStub.isNotificationEnabled = async () => true;

const TO = require(fnPath('two-option-logic.js')), QQ = require(fnPath('quick-quote-logic.js')), SP = require(fnPath('signed-price.js'));
const Pick = require(fnPath('two-option-pick.js')), Gate = require(fnPath('two-option-gate.js')), Quote = require(fnPath('quick-quote.js'));
const Next = require(fnPath('estimate-next-step.js')), PORTAL = require(fnPath('portal.js'));

const DAY = 86400000, NBD = QQ.NBD_OWNER_UID, TOK = 'PORTALTOKEN00000000AB';
const at = (ms) => Timestamp.fromMillis(Date.now() + ms), day = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const LEAD = { userId: NBD, companyId: NBD, firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', email: 'pat@example.com', jobType: 'cash', jobValue: 500 };
const TWO = { options: [{ name: 'Full roof replacement', price: '9000', items: 'Take off the old shingles\nNew underlayment' }, { name: 'Roof repair', price: '1200', items: 'Replace the damaged shingles' }], recommended: 'a' };
const quote = (over) => JSON.parse(JSON.stringify(Object.assign({ userId: NBD, companyId: NBD, leadId: 'L1', status: 'Sent', sentAt: 1, sharedWithHomeowner: true },
  TO.toEstimateRecord(TO.buildModel(Object.assign({ two: TWO, lead: LEAD, who: 'Joe', number: 'Q-1', quoteDate: day(0), validThrough: day(30), company: QQ.companyFor(NBD) }, over))))));
function world(patch) {
  const docs = {
    'leads/L1': LEAD, 'estimates/q1': quote(), ['feature_flags/' + NBD]: { quickQuoteTwoOptions: true }, ['users/' + NBD]: { companyId: NBD },
    ['portal_tokens/' + TOK]: { leadId: 'L1', ownerUid: NBD, companyId: NBD, expiresAt: at(30 * DAY), uses: 1, maxUses: 100 },
  };
  Object.keys(patch || {}).forEach((k) => { if (patch[k] === null) delete docs[k]; else docs[k] = Object.assign({}, docs[k], patch[k]); });
  H.resetWorld(docs);
}
const post = async (fn, body) => { const res = mkRes(); await PORTAL[fn](mkReq({ method: 'POST', body }), res); await flush(); return { status: res.statusCode, body: res.body || {} }; };
const view = async () => (await post('getEstimateForView', { token: TOK, estimateId: 'q1' })).body.estimate || {};
const pick = async (optionId, over) => post('sendPortalMessage', Object.assign({ kind: 'pick_option', token: TOK, estimateId: 'q1', optionId, version: ((await view()).twoOptions || {}).version || 'x' }, over));
const E = () => W.docs['estimates/q1'], L = () => W.docs['leads/L1'];
// Opening the page writes its own "viewed" rows and push; only the pick's are counted here.
const rows = (p) => Object.keys(W.docs).filter((k) => k.startsWith(p)).map((k) => W.docs[k]).filter((d) => d.type === 'quote_option_picked');
const pushes = () => W.pushes.filter((p) => /pick/i.test(p.title + p.body));
const unpicked = () => TO.isOpen(E()) && E().grandTotal === null && L().jobValue === 500 && !L().primaryEstimateId && rows('leads/L1/activity/').length === 0 && rows('notifications/').length === 0;
const staff = (optionId, cents) => Pick.staffPick(H.DB, { estimateId: 'q1', leadId: 'L1', optionId, cents, uid: NBD, profile: null, nowMs: Date.now() });
const codeOf = async (p) => { try { await p; return ''; } catch (e) { return (e.answer && e.answer.body.code) || e.code || e.message; } };

(async () => {
  // ── A. one pick, one write ───────────────────────────────────────────────
  {
    world();
    const real = H.DB.runTransaction, commits = [];
    H.DB.runTransaction = async (fn) => real(async (tx) => { const w = []; commits.push(w); return fn(Object.assign({}, tx, { update: (r, v) => { w.push(r.path); return tx.update(r, v); }, set: (r, v, o) => { w.push(r.path); return tx.set(r, v, o); } })); });
    const r = await pick('b');
    H.DB.runTransaction = real;
    ok('the pick is accepted and says what was picked', r.status === 200 && r.body.ok && r.body.picked.name === 'Roof repair' && r.body.picked.cents === 120000, r);
    ok('the quote is that one price, whole', E().grandTotal === 1200 && E().amount === 1200 && E().quickQuote.baseTotalCents === 120000 && E().lineItems.length === 1 && TO.isPicked(E()), E());
    ok('the job value is that price, and it is the quote a contract reads', L().jobValue === 1200 && L().primaryEstimateId === 'q1');
    ok('quote, job value and timeline are one write, so there is no moment with a pick and no price', commits.some((w) => w.includes('estimates/q1') && w.includes('leads/L1') && w.some((p) => /activity\/pick-/.test(p))), commits);
    const act = rows('leads/L1/activity/')[0] || {}, bell = rows('notifications/')[0] || {};
    ok('the timeline says who, what, the price, and that it is not signed', /Customer picked Roof repair/.test(act.label) && /\$1,200\.00\. Picked, not signed\./.test(act.message) && /\$500\.00 . \$1,200\.00/.test(act.message) && /Full roof replacement/.test(act.notPicked), act);
    ok('the bell and the phone hear about it once', rows('notifications/').length === 1 && /Not signed yet/.test(bell.message) && pushes().length === 1, [bell, W.pushes]);
    ok('it is not signed, accepted or paid', !E().signatureStatus && !E().signedAt && !E().quickQuote.paid && !/signed|accepted|won/i.test(String(E().status)) && L().stage === undefined, E());
    const again = await pick('b', { version: 'x' });
    ok('a second tap says the same and writes nothing more', again.status === 200 && again.body.repeat === true && rows('leads/L1/activity/').length === 1 && pushes().length === 1, again);
    const other = await pick('a', { version: 'x' });
    ok('picking the other one afterwards is refused, and nothing moves', other.status === 409 && other.body.code === 'already_picked' && E().grandTotal === 1200 && L().jobValue === 1200, other);
  }

  // ── B. the contract ──────────────────────────────────────────────────────
  {
    world();
    const snap = () => SP.signRequestSnapshot('L1', L(), E(), 'q1', Date.now()).snapshot;
    ok('before the pick a contract finds no price and is refused', snap() == null && await Gate.contractRefusal(H.DB, { leadId: 'L1', quote: E() }) === TO.NOT_PICKED);
    ok('…also when the job has no main quote yet, or a priceless one', await Gate.contractRefusal(H.DB, { leadId: 'L1', quote: null }) === TO.NOT_PICKED && await Gate.contractRefusal(H.DB, { leadId: 'L1', quote: { grandTotal: 0 } }) === TO.NOT_PICKED);
    ok('a contract for a different, priced quote still goes', await Gate.contractRefusal(H.DB, { leadId: 'L1', quote: { grandTotal: 800, lineItems: [] } }) === '');
    await pick('a');
    const s = snap();
    ok('right after the pick the contract locks the picked price, not the deposit and not both', s && (s.totalCents === 900000 || s.total === 9000) && await Gate.contractRefusal(H.DB, { leadId: 'L1', quote: E() }) === '', s);
    H.DB.collection = ((c) => (n) => (n === 'estimates' && W.down ? { where: () => ({ limit: () => ({ get: async () => { throw new Error('down'); } }) }) } : c(n)))(H.DB.collection);
    W.down = true;
    ok('not being able to look is an error, never a yes', await codeOf(Gate.contractRefusal(H.DB, { leadId: 'L1', quote: null })) === 'down');
    W.down = false;
    const pickedAt = E().quickQuote.twoOptions.picked.atMs;
    ok('a contract made before the pick is refused, one made after is not, and other quotes are never asked', Gate.olderThanPick(E(), pickedAt - 1) && !Gate.olderThanPick(E(), pickedAt + 1) && !Gate.olderThanPick({ grandTotal: 5 }, 1) && /olderThanPick\(quote, /.test(fs.readFileSync(fnPath('remote-signing.js'), 'utf8')));
    world({ 'leads/L1': { docOverrides: { contract: { totalPrice: 9999, lineItems: [{}], startDate: 'Monday' } } } });
    await pick('b');
    ok('the next contract form does not bring back an earlier price, and keeps what else was typed', !('totalPrice' in L().docOverrides.contract) && !('lineItems' in L().docOverrides.contract) && L().docOverrides.contract.startDate === 'Monday', L().docOverrides);
    ok('a paper that does not say when it was made counts as older than the pick', [undefined, null, 0, 'x'].every((v) => Gate.olderThanPick(E(), v)) && !Gate.olderThanPick(E(), at(DAY)) && !Gate.olderThanPick(E(), new Date(Date.now() + DAY)) && !Gate.olderThanPick(quote(), null));
    ['remote-signing.js', 'esign-envelope.js', 'deal-acceptance.js'].forEach((f) => ok(f + ' asks before it sends', /two-option-gate/.test(fs.readFileSync(fnPath(f), 'utf8'))));
  }

  // ── B2. signed on the phone, in person ───────────────────────────────────
  {
    const { handleInPersonSignature } = require(fnPath('in-person-signing-logic.js'));
    const sign = async (doc) => {
      W.docs['leads/L1/documents/d1'] = Object.assign({ type: 'contract', status: 'signed', signedAt: at(0), createdAt: at(DAY), signers: [], signedSigners: [{ role: 'homeowner' }] }, doc);
      const moved = [];
      let why = '';
      try { await handleInPersonSignature(H.DB, { uid: NBD, token: { companyId: NBD } }, { leadId: 'L1', docId: 'd1' }, { recordJobEvent: async (_d, e) => { moved.push(e.event); return { moved: true }; } }); } catch (e) { why = e.message; }
      return { moved: moved.length, why, mark: (W.docs['leads/L1/documents/d1'].evidenceRefused || { reasons: [{}] }).reasons[0].code };
    };
    world();
    const before = await sign({});
    ok('a contract signed in person before the pick does not count as signed, and the row says why', before.moved === 0 && before.why === TO.NOT_PICKED && before.mark === 'twoOptions', before);
    world(); await pick('b');
    const after = await sign({}), old = await sign({ createdAt: at(-DAY) }), undated = await sign({ createdAt: null });
    ok('one made after the pick counts', after.moved === 1 && after.why === '' && !after.mark, after);
    ok('one made before it, or with no date, does not', old.moved === 0 && old.why === Gate.OLD_PAPER && undated.moved === 0 && undated.why === Gate.OLD_PAPER, [old, undated]);
    W.docs['leads/L1'] = Object.assign({}, L(), { primaryEstimateId: '' });
    ok('…also when the picked quote is not the main one', (await sign({ createdAt: at(-DAY) })).why === Gate.OLD_PAPER && (await sign({})).moved === 1);
    world({ 'estimates/q1': null, 'estimates/plain': { userId: NBD, companyId: NBD, leadId: 'L1', grandTotal: 800 }, 'leads/L1': { primaryEstimateId: 'plain' } });
    ok('an ordinary one-price job is signed as it always was', (await sign({ createdAt: null })).moved === 1);
  }

  // ── C. who, when ─────────────────────────────────────────────────────────
  const no = async (name, patch, code, over) => { world(patch); const r = await pick('a', over); ok(name, r.status >= 400 && r.body.code === code && unpicked(), [r, code]); };
  await no('an older page is refused, and told to look again', null, 'changed', { version: 'aaa.bbb.1' });
  await no('switch off: refused', { ['feature_flags/' + NBD]: { quickQuoteTwoOptions: false } }, 'off');
  await no('an insurance job is refused', { 'leads/L1': { claimNumber: 'C-1' } }, 'insurance_job');
  await no('past the last day: refused', { 'estimates/q1': quote({ validThrough: day(-3) }) }, 'expired_quote');
  await no('a finished, locked job: refused', { 'leads/L1': { jobLock: { at: 1 } } }, 'job_locked');
  {
    const bad = async (name, patch, over) => { world(patch); const r = await pick('a', over); ok(name, r.status >= 400 && unpicked(), r); };
    await bad('a made-up option', null, { optionId: 'c' });
    await bad('a preview link', { ['portal_tokens/' + TOK]: { purpose: 'preview' } });
    await bad('a link that has ended', { ['portal_tokens/' + TOK]: { expiresAt: at(-DAY) } });
    await bad('a link for a different customer', { ['portal_tokens/' + TOK]: { leadId: 'L2' }, 'leads/L2': LEAD });
    await bad('a quote the customer was never sent', { 'estimates/q1': { sharedWithHomeowner: false, sentAt: null, status: 'Draft' } });
    await bad('a quote taken back from the customer', { 'estimates/q1': { customerHidden: true } });
    world({ 'estimates/q1': { quickQuote: Object.assign(quote().quickQuote, { paid: { cents: 1 } }) } });
    ok('a quote with a payment on it', (await pick('a')).body.code === 'paid' && unpicked());
    world({ 'estimates/q1': { signatureStatus: 'sent' } });
    ok('a quote out to be signed', (await pick('a')).body.code === 'out_for_signature' && unpicked());
    world({ 'leads/L1/jobs/j1': { title: 'Roof', jobType: 'insurance' } });
    ok('an insurance job on the customer, though their card says cash', (await view()).twoOptions.why === 'call' && (await pick('a')).body.code === 'insurance_job' && unpicked());
    world({ 'invoices/i1': { leadId: 'L1', estimateId: 'q1', status: 'sent' } });
    ok('a quote already billed', (await pick('a')).body.code === 'invoiced' && unpicked());
    world({ 'invoices/i1': { leadId: 'L1', estimateId: 'q1', status: 'void' }, 'invoices/i2': { leadId: 'L1', estimateId: 'other', status: 'sent' } });
    ok('…but a voided bill, or one for other work, stops nothing', (await pick('a')).status === 200);
    world({ 'leads/L1': { primaryEstimateId: 'q1' }, 'doc_sign_tokens/S1': { leadId: 'L1', ownerUid: NBD, docId: 'd1', docType: 'contract', status: 'pending', expiresAt: at(DAY) } });
    ok('a contract link that went out with no price on it still counts as out', (await pick('a')).body.code === 'out_for_signature', Object.keys(W.docs));
  }
  {
    world({ 'leads/L1': { jobValue: 7000, primaryEstimateId: 'old' }, 'estimates/old': { userId: NBD, companyId: NBD, leadId: 'L1', grandTotal: 7000, signatureStatus: 'signed', signedAt: at(-DAY) } });
    await pick('b');
    ok('a job already running on signed work keeps its job value and says so', E().grandTotal === 1200 && L().jobValue === 7000 && L().primaryEstimateId === 'old' && /left at \$7,000\.00, because other work on this job is signed/.test((rows('leads/L1/activity/')[0] || {}).message) && /make it the main quote/.test((rows('notifications/')[0] || {}).message), rows('leads/L1/activity/'));
  }
  {
    world();
    ok('a phone pick needs the price that was on the button', await codeOf(staff('b', 119900)) === 'changed' && unpicked());
    await staff('b', 120000);
    ok('a phone pick sets the same price and job value, says who recorded it, and does not ring anyone', E().grandTotal === 1200 && L().jobValue === 1200 && E().quickQuote.twoOptions.picked.by === 'staff' && rows('notifications/').length === 0 && pushes().length === 0);
    await staff('a', 900000);
    ok('before signing you can switch it, and the price and job value follow', E().grandTotal === 9000 && L().jobValue === 9000 && E().lineItems.length === 1 && E().quickQuote.twoOptions.options.length === 2, E());
    W.docs['estimates/q1'] = Object.assign({}, E(), { signatureStatus: 'signed', signedAt: at(0) });
    ok('after signing you cannot', await codeOf(staff('b', 120000)) === 'signed' && E().grandTotal === 9000);
  }

  // ── D. what the customer reads ───────────────────────────────────────────
  {
    world();
    const e = await view(), two = e.twoOptions || {};
    ok('the quote page gets both options and no total', two.open === true && two.why === '' && two.options.length === 2 && two.options[0].cents === 900000 && two.options[1].cents === 120000 && !e.grandTotal && !e.total && !(e.lines || []).length, e);
    ok('…with the words that a pick is not signing or paying, and the contract sentence', /aren\u2019t signing or paying/.test(two.pickMeans) && two.contractLine === TO.FINAL_CONTRACT);
    ok('…and nothing from inside the company', !/userId|companyId|recommended":"|uid/i.test(JSON.stringify(two).replace(/"recommended":(true|false)/g, '')), two);
    const home = await post('getHomeownerPortalView', { token: TOK });
    const he = (home.body.estimate || (home.body.view || {}).estimate) || {};
    ok('the project page shows both prices, not one as the total', he.priceText === '$9,000 or $1,200' && !he.grandTotal, [home.status, he]);
    ok('the next step says to pick, then that nothing is signed', /pick/i.test(Next.nextStep({ est: E(), nowMs: Date.now() }).text) && /isn.t signing or paying/.test(Next.nextStep({ est: E(), nowMs: Date.now() }).text));
    await pick('b');
    const after = await view();
    ok('after the pick the page is the picked quote', after.twoOptions.open === false && after.twoOptions.picked.cents === 120000 && Number(after.grandTotal) === 1200, after);
    ok('…and says nothing is signed yet', /Nothing is signed yet/.test(Next.nextStep({ est: E(), nowMs: Date.now() }).text), Next.nextStep({ est: E(), nowMs: Date.now() }));
    for (const st of ['sent', 'signed']) {
      W.docs['estimates/q1'] = Object.assign({}, E(), { signatureStatus: st }, st === 'signed' ? { signedAt: at(0) } : {});
      const s = await view();
      ok('contract ' + st + ': the "you haven\'t signed" box is gone and the next step speaks', !s.twoOptions && s.nextStep && s.nextStep.kind !== 'picked', [s.twoOptions, s.nextStep]);
    }
    world({ 'estimates/q1': JSON.parse(JSON.stringify(Object.assign(quote(), TO.pickedRecord(quote(), 'b', { lead: LEAD }, { atMs: 1 }).record))) });
    W.docs['estimates/q1'].grandTotal = W.docs['estimates/q1'].amount = 1300; W.docs['estimates/q1'].quickQuote.baseTotalCents = 130000;
    ok('a price you changed after the pick is the one they read', (await view()).twoOptions.picked.cents === 130000);
    world({ ['portal_tokens/' + TOK]: { purpose: 'preview' }, 'estimates/q1': JSON.parse(JSON.stringify(Object.assign(quote(), TO.pickedRecord(quote(), 'b', { lead: LEAD }, { atMs: 1 }).record))) });
    ok('your preview of a picked quote shows the picked box too', (await view()).twoOptions && (await view()).twoOptions.open === false, (await view()).nextStep);
    world({ ['feature_flags/' + NBD]: { quickQuoteTwoOptions: false } });
    ok('switch off: the options show with "call us", nothing to tap', (await view()).twoOptions.why === 'off');
    world({ 'estimates/q1': quote({ validThrough: day(-3) }) });
    ok('past the last day: the same', (await view()).twoOptions.why === 'expired');
  }

  // ── E. the email ─────────────────────────────────────────────────────────
  {
    const send = async (o) => {
      o = o || {};
      world(o.patch);
      const sent = [], asked = [];
      const deps = {
        env: {}, now: () => Date.now(), MessagingControls: { guardEmail: async (_d, msg) => ({ send: true, msg }), REFUSAL: {} }, resendRejected: () => false, logger: { info() {}, warn() {}, error() {} }, bucket: null, db: H.DB, KyLaw: require(fnPath('ky-insurance-law.js')),
        isPlatformTenant: () => true, SendGuard: { callerCanAccessLead: () => true, leadIsDoNotContact: () => false }, stripeKey: () => '', isValidEmail: () => true,
        rateLimit: async () => {}, serverTimestamp: () => at(0), renderPdf: async () => new Uint8Array(4), logEmail: async () => {}, tenantSender: async () => ({ from: 'Test <a@example.com>', replyTo: null }),
        customerPage: async (q) => { asked.push(q); return o.noPage ? null : 'https://example.com/page?token=T&estimateId=q1'; },
        resend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: 'em' } }; } } }),
      };
      const code = await codeOf(Quote.handle(deps, { uid: NBD, companyId: NBD, role: 'admin', email_verified: true }, { quoteId: 'q1', action: 'send', to: LEAD.email }));
      return { code, sent, asked };
    };
    const patch = { 'estimates/q1': { sharedWithHomeowner: false, status: 'Draft', sentAt: null } };
    const r = await send({ patch });
    ok('it goes out with both prices, the customer\'s own link and the PDF', r.code === '' && r.sent.length === 1 && ['$9,000.00', '$1,200.00', 'https://example.com/page?token=T&estimateId=q1', 'It isn\u2019t a signature or a payment'].every((s) => r.sent[0].text.includes(s)) && r.sent[0].attachments.length === 1, r);
    ok('…the link is good to the last day of the quote, and the page opens', r.asked[0] && r.asked[0].validThrough === day(30) && E().sharedWithHomeowner === true && E().status === 'Sent');
    ok('…and it signs off Joe Deal, No Big Deal Home Solutions', /\nJoe Deal\nNo Big Deal Home Solutions\n/.test(r.sent[0].text) && !/Owner/.test(r.sent[0].text), r.sent[0].text);
    const none = await send({ patch, noPage: true });
    ok('no link, no email', none.code === 'no_page' && none.sent.length === 0 && E().status === 'Draft', none);
    const off = await send({ patch: Object.assign({ ['feature_flags/' + NBD]: { quickQuoteTwoOptions: false } }, patch) });
    ok('switch off: not sent', off.code === 'two_options_off' && off.sent.length === 0);
    const theirs = await send({ patch: Object.assign({ 'leads/L1': { userId: 'crew1' } }, patch) });
    ok('off for the person who owns the customer: not sent, since their page could not take a pick', theirs.code === 'two_options_off' && theirs.sent.length === 0, theirs.code);
    const old = await send({ patch: { 'estimates/q1': Object.assign(quote({ validThrough: day(-3) }), { status: 'Draft' }) } });
    ok('past the last day: not sent', old.code === 'two_options_expired' && old.sent.length === 0, old.code);
  }

  // ── F. the page ──────────────────────────────────────────────────────────
  {
    world();
    const two = (await view()).twoOptions;
    const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/two-option-page.js'), 'utf8');
    const page = (over, answers) => {
      const el = (tag) => ({ tag, attrs: {}, on: {}, kids: [], _t: '', disabled: false, className: '',
        get textContent() { return this._t + this.kids.map((k) => k.textContent).join(' '); }, set textContent(v) { this._t = String(v); this.kids = []; },
        setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; }, appendChild(k) { this.kids.push(k); return k; }, focus() {}, scrollIntoView() {} });
      const sent = [], c = { document: { createElement: el, createTextNode: (x) => ({ textContent: x, kids: [] }) }, setTimeout: () => 0, clearTimeout() {},
        fetch: async (u, o) => { sent.push(JSON.parse(o.body)); const a = (answers || []).shift(); if (!a) throw new TypeError('Failed to fetch'); return { ok: a[0] < 400, status: a[0], json: async () => a[1] }; } };
      c.window = c;
      vm.runInNewContext(src, c);
      const box = el('div'); let reloads = 0;
      c.NBDTwoOptionPage.mount({ box, two: Object.assign({}, two, over), phone: '(555) 555-0100', url: '/x', token: TOK, estimateId: 'q1', viewer: { viewerId: 'v' }, reload: () => { reloads++; } });
      const all = (n, out) => { out.push(n); (n.kids || []).forEach((k) => all(k, out)); return out; };
      const find = (x) => all(box, []).filter((n) => n.tag === 'button' && n._t === x);
      return { box, sent, find, text: () => box.textContent, tap: async (x, i) => { const b = find(x)[i || 0]; b.on.click(); await flush(); return b; }, get reloads() { return reloads; } };
    };
    let p = page();
    ok('both options show with name, price, what is included and terms, and no added-up total', ['Full roof replacement', '$9,000', 'New underlayment', 'Roof repair', '$1,200', 'Joe recommends'].every((s) => p.text().includes(s)) && !/10,200/.test(p.text()) && p.find('Pick this one').length === 2, p.text());
    await p.tap('Pick this one', 1);
    ok('the first tap sends nothing: it asks, and says it isn\'t signing or paying', p.sent.length === 0 && /Is this the one you want\? This tells Joe your choice\. You aren\u2019t signing or paying anything yet\./.test(p.text()) && p.text().includes(TO.FINAL_CONTRACT), p.text());
    await p.tap('Go back');
    ok('"Go back" goes back', p.find('Yes, this is my pick').length === 0 && p.find('Pick this one').length === 2);
    p = page(null, [null, [200, { ok: true, picked: { name: 'Roof repair', cents: 120000, items: ['Replace the damaged shingles'] } }]]);
    await p.tap('Pick this one', 1); await p.tap('Yes, this is my pick');
    ok('no answer: it says it can\'t tell, and can be tapped again', /couldn\u2019t tell if that went through/.test(p.text()) && p.find('Yes, this is my pick').length === 1, p.text());
    await p.tap('Yes, this is my pick');
    ok('then it says what was picked, what happens next, and that nothing is signed or paid', p.sent.length === 2 && p.sent[1].optionId === 'b' && p.sent[1].version === two.version && /You picked Roof repair/.test(p.text()) && /What happens next/.test(p.text()) && /haven\u2019t signed or paid anything/.test(p.text()) && p.find('Pick this one').length === 0, p.text());
    p = page(null, [[409, { code: 'changed', error: 'This quote changed since you opened it. Here is the current one.' }]]);
    await p.tap('Pick this one'); await p.tap('Yes, this is my pick'); await p.tap('Show the current quote');
    ok('a changed quote is said, with a button to see the current one', p.reloads === 1);
    p = page({ preview: true }); await p.tap('Pick this one'); await p.tap('Yes, this is my pick');
    ok('your own preview saves nothing', p.sent.length === 0 && /preview, so nothing was saved/.test(p.text()));
    for (const why of ['off', 'call', 'expired']) { p = page({ why }); ok('"' + why + '": both options, a number to call, nothing to tap', p.find('Pick this one').length === 0 && /Roof repair/.test(p.text()) && /call Joe at/.test(p.text())); }
    ok('another company\'s page has no Joe on it', !/Joe/.test(page({ who: 'Other Roofer', recommendLabel: 'Other Roofer recommends', pickMeans: TO.pickMeans('Other Roofer') }).text()));
    const html = fs.readFileSync(path.join(ROOT, 'docs/pro/estimate-view.html'), 'utf8');
    ok('the page loads it before the script that uses it', html.indexOf('js/two-option-page.js') > 0 && html.indexOf('js/two-option-page.js') < html.indexOf('js/estimate-view.js'));
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });

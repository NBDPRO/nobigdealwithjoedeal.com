/**
 * tests/pay-photos-2026-12-31.test.js
 *
 * A note and several photos on any payment, money in or out (docs/pro/js/pay-photos.js), and "Payments on this job" on
 * the customer page (docs/pro/js/job-payments.js), flag jobCrewPay. The rules first, then the supplier form driven like a
 * person in a small stand-in for the page. Made-up names and amounts. Zero deps.
 * Run: node tests/pay-photos-2026-12-31.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const P = require(path.join(JS, 'pay-photos.js')), J = require(path.join(JS, 'job-payments.js')), PP = require(path.join(JS, 'proof-photos.js'));
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' : ' + JSON.stringify(detail) : '')); }
}
const file = (n) => ({ path: 'payment-proofs/u1/i1/' + n + '_x.jpg', name: n + '.jpg' }), who = { uid: 'u1', now: 1000 };

console.log('A. a homeowner’s payment');
const pays = [{ amount: 500, method: 'check', note: 'Deposit' }, { amount: 20, method: 'stripe' }, { amount: 5, method: 'cash', proofStoragePath: 'payment-proofs/u1/i1/a_x.jpg', proofName: 'a.jpg', proofPaths: ['payment-proofs/u1/i1/b_x.jpg'] }];
let r = P.paymentsWith(pays, 0, { note: 'Deposit', files: [file('1'), file('2')] }, who).payments;
ok('the first photo is the proof, the rest follow it', r[0].proofStoragePath === file('1').path && r[0].proofName === '1.jpg' && r[0].proofPaths.join() === file('2').path && r[0].amount === 500);
ok('the same note is not a change', r[0].note === 'Deposit' && !r[0].noteLog);
ok('the other payments and the list you passed in are left alone', r[1] === pays[1] && r[2] === pays[2] && !pays[0].proofStoragePath);
r = P.paymentsWith(pays, 0, { note: '  Half down  ', files: [] }, who).payments[0];
ok('a new note keeps the old one', r.note === 'Half down' && r.noteLog.length === 1 && r.noteLog[0].was === 'Deposit' && r.noteLog[0].by === 'u1' && !('proofPaths' in r));
r = P.paymentsWith(pays, 0, { note: '', files: [] }, who).payments[0];
ok('a note taken off is gone, and kept', !('note' in r) && r.noteLog[0].was === 'Deposit');
r = P.paymentsWith(pays, 2, { note: '', files: [file('3')] }, who).payments[2];
ok('a photo added from a screen with an older note leaves the newer note alone', P.paymentsWith(pays, 0, { files: [file('1')] }, who).payments[0].note === 'Deposit' && !('note' in P.costPatch({ category: 'materials', note: 'Newer' }, { files: [file('1')] }, who).patch));
ok('one more photo joins the ones that are there', P.photosOf(r).length === 3 && r.proofStoragePath === pays[2].proofStoragePath && r.proofName === 'a.jpg');
ok('six is the most', !!P.paymentsWith(pays, 2, { note: '', files: [1, 2, 3, 4, 5].map((n) => file('f' + n)) }, who).error && !P.paymentsWith(pays, 2, { note: '', files: [1, 2, 3, 4].map((n) => file('f' + n)) }, who).error);
ok('an online card payment and one that is gone are refused', !!P.paymentsWith(pays, 1, { note: 'x', files: [] }, who).error && !!P.paymentsWith(pays, 9, { note: 'x', files: [] }, who).error);

console.log('B. a cost');
const cost = (o) => Object.assign({ category: 'materials', costType: 'direct', supplier: 'Sample Supply', amountCents: 10000, taxCents: 650, date: '2026-12-10', note: '' }, o);
let c = P.costPatch(cost(), { note: 'Shingles', files: [file('1'), file('2')] }, who).patch;
ok('a supplier’s first photo is the receipt', c.receiptStoragePath === file('1').path && c.proofPaths.join() === file('2').path && c.note === 'Shingles' && c.editLog.length === 2);
c = P.costPatch(cost({ category: 'subcontractor', note: 'Old', proofPaths: ['receipts/u1/sub-proofs/a.jpg'] }), { note: 'New', files: [file('1')] }, who).patch;
ok('a sub’s photos stay in their own list, and the old note is in the history', !('receiptStoragePath' in c) && c.proofPaths.length === 2 && c.editLog.some((x) => /Note was: Old/.test(x.note)));
ok('nothing changed: nothing to save', P.costPatch(cost({ note: 'Same' }), { note: 'Same', files: [] }, who).patch === null);
ok('six is the most here too', !!P.costPatch(cost({ receiptStoragePath: 'receipts/u1/r.jpg' }), { note: '', files: [1, 2, 3, 4, 5, 6].map((n) => file(n)) }, who).error);
ok('receipts are shown, the inbox’s too; job photos and links are not', (() => { const w = { document: { addEventListener() {} } }; w.window = w; vm.createContext(w); vm.runInContext(fs.readFileSync(path.join(JS, 'proof-photos.js'), 'utf8'), w); const t = w.NBDProofPhotos.thumbsHtml; return !!t(['receipts/u1/1_r.pdf']) && !!t(['receipts/u1/inbox/2_r.jpg']) && !t(['photos/u1/a.jpg', 'receipts/u1/../x.jpg', 'https://x.test/receipts/u1/a.jpg']); })());
ok('a receipt can be shown, but is still no place to put a proof', !PP.pathOk('receipts/u1/1_r.pdf') && P.photosOf(cost({ receiptStoragePath: 'receipts/u1/1_r.pdf' })).length === 1);

console.log('C. the payments on this job');
const rowsOf = (inv) => inv.payments.map((p, i) => ({ index: i, amount: p.amount, atMs: p.at, methodLabel: p.method, note: p.note || '', reference: '', isStripe: p.method === 'stripe', reversed: !!p.rev, keyRecordedAtMs: 7 }));
const invs = [{ id: 'i1', jobId: 'j1', status: 'sent', payments: [{ amount: 500, at: 1, method: 'Check', note: '<img src=x>' }, { amount: 9, at: 3, method: 'Cash', rev: true }] }, { id: 'i2', jobId: 'j2', status: 'paid', payments: [{ amount: 70, at: 2, method: 'Cash' }] }, { id: 'i3', jobId: 'j1', status: 'void', payments: [{ amount: 11, at: 2, method: 'Cash' }] }, { id: 'i4', status: 'paid', payments: [{ amount: 40.1, at: 2, method: 'stripe' }] }];
const ins = J.moneyIn(invs, 'j1', ['j1', 'j2'], rowsOf);
ok('this job’s only, newest first; no void invoice; one with no job is their first job’s', ins.map((x) => x.invoiceId).join() === 'i1,i4,i1', ins);
const costs = J.costsOf([cost({ id: 'a' }), cost({ id: 'b', category: 'subcontractor' }), cost({ id: 'c', deleted: true }), cost({ id: 'd', estimated: true }), cost({ id: 'e', costType: 'overhead' }), cost({ id: 'f', entryType: 'credit', amountCents: 2000, taxCents: 0, userId: 'u2', supplier: '<b>x' })]);
ok('crew pay, guesses, overhead and deleted rows are left out', costs.map((x) => x.id).join() === 'a,f');
const html = J.cardHtml({ state: 'ready', ins: ins, costs: costs.map((x) => Object.assign({ userId: 'u1' }, x)), uid: 'u1', busy: false });
ok('totals: a reversed payment doesn’t count, a return comes off, tax is in', /Homeowner paid you<\/b><b>\$540\.10/.test(html) && /suppliers and others<\/b><b>\$86\.50/.test(html), html);
ok('no button on an online card payment or on a teammate’s cost', (html.match(/data-jp="in-more"/g) || []).length === 1 && (html.match(/data-jp="out-more"/g) || []).length === 1);
ok('names and notes are escaped, no inline handler or style', !/<img src=x>|<b>x|style=|\son\w+=/i.test(html));

const odd = J.moneyIn([{ id: 'a', status: 'paid', payments: [{ amount: 5000, at: 5, method: 'stripe' }], refunds: [{ amount: 1000, at: '2026-12-01' }, { amount: 7, at: '2026-12-01', status: 'failed' }] }, { id: 'b', status: 'paid', total: 800, paidAt: '2026-11-01' }, { id: 'c', status: 'sent', total: 300, balanceDue: 300 }], null, [], rowsOf);
ok('money sent back comes off, and a paid invoice with no list of payments still counts', odd.reduce((n, x) => n + x.amount, 0) === 4800 && odd.length === 3, odd);
ok('with another of their jobs on the page there is no button that would record on the wrong one', !/data-jp="in"/.test(J.cardHtml({ state: 'ready', ins: [], costs: [], uid: 'u1', current: false })) && /current job/.test(J.cardHtml({ state: 'ready', ins: [], costs: [], uid: 'u1', current: false })));

console.log('D. a supplier payment');
const f = { who: 'Sample Supply', amount: '106.50', date: '2026-12-11', kind: 'materials', how: 'check', card: '', checkNo: '#118', note: 'Shingles' }, o = { leadId: 'b', jobId: 'j1', today: '2026-12-31', paths: ['receipts/u1/sub-proofs/1.jpg', 'receipts/u1/sub-proofs/2.jpg'] };
const got = J.costFields(f, o).fields;
ok('the row', got.amountCents === 10650 && got.checkNumber === '118' && got.paidFrom === 'check' && got.paymentMethod === 'check' && got.costType === 'direct' && got.jobId === 'j1' && got.receiptStoragePath === o.paths[0] && got.proofPaths.length === 1);
ok('paid by card: which card is asked, then kept', /Which card/.test(J.costFields(Object.assign({}, f, { how: 'card' }), o).error) && J.costFields(Object.assign({}, f, { how: 'card', card: 'personal_card' }), o).fields.paidFrom === 'personal_card');
[['who', ' '], ['amount', '0'], ['amount', '-5'], ['amount', 'abc'], ['how', ''], ['date', '2027-01-01'], ['date', '']].forEach(([k, v]) => ok('refused: ' + k + ' "' + v + '"', !!J.costFields(Object.assign({}, f, { [k]: v }), o).error));
const old = [cost({ leadId: 'z' })];
ok('the same total for the same name within five days, tax apart or not', !!J.alreadyThere(old, f, 10650, 'b') && !J.alreadyThere(old, Object.assign({}, f, { date: '2026-12-20' }), 10650, 'b') && !J.alreadyThere(old, f, 10000, 'b'));
ok('another name on another customer is not it; on this one it may be', !J.alreadyThere([cost({ leadId: 'z', supplier: 'Dump Yard' })], f, 10650, 'b') && !!J.alreadyThere([cost({ leadId: 'b', supplier: 'Dump Yard' })], f, 10650, 'b'));

/** The form on a page: a button counts only when it is on the screen and enabled. */
function page(st) {
  let go = null;
  const byId = {}, on = {}, store = st.store || {}, log = { added: [], toasts: [], sent: 0, reloads: 0 };
  const el = () => { const e = { id: '', className: '', innerHTML: '', hidden: false, scrollTop: 0, classList: { add() {}, remove() {} }, focus() {}, contains: () => false, replaceWith() {}, querySelector: () => null, querySelectorAll: () => [], remove() { delete byId[e.id]; }, appendChild(x) { byId[x.id] = x; }, insertBefore(x) { byId[x.id] = x; } }; return e; };
  const after = el(); after.parentNode = el(); byId.jpTray = el();
  const w = {
    console: { log() {}, warn() {} }, setTimeout, clearTimeout, Promise, Date, Math, JSON, Object, Array, String, Number, RegExp, Error, parseInt, parseFloat, isNaN, isFinite, navigator: { onLine: st.offline ? false : true }, db: 'db',
    document: { body: el(), activeElement: null, getElementById: (id) => byId[id] || null, createElement: el, querySelector: () => null, addEventListener: (t, fn) => { (on[t] = on[t] || []).push(fn); } },
    showToast: (m) => log.toasts.push(m), nbdConfirm: async () => true, CustomEvent: function () {}, dispatchEvent() {}, addEventListener() {},
    collection: (d, n) => n, query: (n) => n, where: () => null, orderBy: () => null, serverTimestamp: () => 'NOW', addDoc: async (n, d) => { if (st.saveFails) throw new Error('x'); log.added.push(d); },
  };
  w.window = w; vm.createContext(w);
  ['sub-payments-logic.js', 'job-crew-pay-logic.js', 'pay-photos.js', 'job-payments.js'].forEach((n) => vm.runInContext(fs.readFileSync(path.join(JS, n), 'utf8'), w, { filename: n }));
  Object.assign(w.NBDPayPhotos, { tray: () => ({ files: () => st.files || [] }), send: async (l) => { log.sent++; if (st.hold) await new Promise((x) => { go = x; }); if (st.photoFails) throw new Error('x'); return l.map((x, i) => ({ path: 'receipts/u1/sub-proofs/' + i + '.jpg' })); } });
  const html2 = () => (byId.jobPayments && !byId.jobPayments.hidden ? byId.jobPayments.innerHTML : '') + (byId.jpOverlay ? byId.jpOverlay.innerHTML : '');
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((x) => setImmediate(x)); };
  const attrs = (tag) => { const a = {}; tag.replace(/([\w-]+)="([^"]*)"/g, (m, k, v) => { a[k] = v; }); return a; };
  const tap = async (want) => {
    const tag = (html2().match(/<button[^>]*>/g) || []).find((b) => Object.keys(want).every((k) => attrs(b)[k] === want[k]));
    if (!tag || / disabled/.test(tag)) throw new Error('can’t tap ' + JSON.stringify(want));
    const a = attrs(tag), t = { getAttribute: (k) => (k in a ? a[k] : null), closest: () => t }; on.click.forEach((fn) => fn({ target: t })); await settle();
  };
  const type = (k, v) => on.input.forEach((fn) => fn({ target: { value: v, getAttribute: (x) => (x === 'data-jp-in' ? k : null) } }));
  const ctx = (x) => Object.assign({ after, quiet: false, leadId: 'b', jobId: 'j1', jobs: ['j1'], rows: [], uid: 'u1', companyId: '', today: '2026-12-31', mine: () => null, reload: () => { log.reloads++; }, fresh: async (n) => { if (st.weak && n === 'expenses') throw new Error('x'); return store[n] || []; } }, x);
  return { w, log, go: () => go(), tap, type, text: () => html2().replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), html: html2, settle, show: async (x) => { w.NBDJobPayments.render(ctx(x)); await settle(); } };
}
const fill = async (p) => { await p.tap({ 'data-jp': 'out' }); p.type('who', 'Sample Supply'); p.type('amount', '106.50'); await p.tap({ 'data-v': 'cash' }); };

(async () => {
  console.log('E. on the page');
  let p = page({}); await p.show({ quiet: true });
  ok('a lead that isn’t work yet, with nothing paid: nothing', p.html() === '');
  await p.show();
  ok('both sides, each with its own button', /Homeowner paid you/.test(p.text()) && /Payment from the homeowner/.test(p.text()) && /Payment to a supplier/.test(p.text()));
  await p.tap({ 'data-jp': 'out' }); await p.tap({ 'data-jp': 'save' });
  ok('an empty form saves nothing and says what is missing', /Who did you pay\?/.test(p.text()) && !p.log.added.length);
  p = page({ files: [{ name: 'a' }, { name: 'b' }] }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  ok('saved once, with both photos, on this job, and the panel reads again', p.log.added.length === 1 && p.log.added[0].receiptStoragePath && p.log.added[0].proofPaths.length === 1 && p.log.added[0].companyId === 'u1' && p.log.added[0].userId === 'u1' && p.log.reloads === 1 && !/Payment to a supplier Close/.test(p.text()), p.log);
  p = page({ store: { expenses: [cost({ date: '2026-12-30', leadId: 'z' })] } }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  ok('one that may be there already is asked about first', /may already have this one/.test(p.text()) && !p.log.added.length);
  await p.tap({ 'data-jp': 'dup-new' });
  ok('"another one": added', p.log.added.length === 1);
  p = page({ files: [{ name: 'a' }], hold: true }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  p.type('amount', '1065.0'); await p.show({ jobId: 'j2', jobs: ['j1', 'j2'] }); p.go(); await p.settle();
  ok('typing or changing jobs while it saves changes nothing: the amount and job from when Save was tapped', p.log.added.length === 1 && p.log.added[0].amountCents === 10650 && p.log.added[0].jobId === 'j1' && !/wasn’t saved/.test(p.log.toasts.join()), p.log);
  p = page({}); await p.show(); await fill(p); p.w.NBDJobPayments.hide();
  ok('the panel failing to read again leaves an open form alone', /Paid to/.test(p.text()));
  p = page({ files: [{ name: 'a' }], photoFails: true }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  ok('a photo that won’t upload: nothing saved, and it says so', !p.log.added.length && /didn’t upload/.test(p.text()));
  p = page({ files: [{ name: 'a' }], saveFails: true }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' }); await p.tap({ 'data-jp': 'save' });
  ok('a failed save tried again doesn’t upload the photo twice', p.log.sent === 1 && /Nothing was added/.test(p.text()));
  p = page({ weak: true }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  ok('can’t check for a repeat: nothing is added', !p.log.added.length && /didn’t save/.test(p.text()));
  p = page({ offline: true }); await p.show(); await fill(p); await p.tap({ 'data-jp': 'save' });
  ok('no signal: nothing is added', !p.log.added.length && /no signal/.test(p.text()));
  p = page({}); await p.show(); await fill(p); await p.show({ jobId: 'j2', jobs: ['j1', 'j2'] });
  ok('another of their jobs comes up: the open form goes away', !/Paid to/.test(p.text()) && /moved to another job/.test(p.log.toasts.join()));

  console.log('F. switched off, and where the photos go');
  const src = (n) => fs.readFileSync(path.join(JS, n), 'utf8');
  const IP = src('invoice-pipeline.js');
  ok('the payment forms load it only behind the switch', (IP.match(/_payMore\(/g) || []).length === (IP.match(/if \(_payMoreOn\(\)\) (?:return )?_payMore\(/g) || []).length && /enabled\('jobCrewPay'\)/.test(IP));
  ok('no permanent link is ever made here, and nothing reads a picture', !/getDownloadURL|claudeProxy|extractReceipt|httpsCallable/.test(src('pay-photos.js') + src('job-payments.js')));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

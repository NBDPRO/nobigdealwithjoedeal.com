/**
 * tests/template-sweep-invoices-2026-12-22.test.js — invoices, receipts and
 * the money messages around them (template sweep, 2026-12-22). Everything here
 * RUNS the shipped code and reads what it prints or sends.
 *
 *  1. one "due now" figure: the browser's rule and the pay link's
 *     (functions/invoice-charge.js) agree on every kind of invoice
 *  2. Ohio job over $25,000: email, text and reminder ask for what is due now;
 *     nothing at all goes out while the next payment is held
 *  3. invoice email: button color without CSS variables, no database id,
 *     the company's own name, nothing to pay when nothing is due
 *  4. Print Invoice opens the paper alone, VOID when void
 *  5. NBD-500 PDF: Due Now is what the button charges
 *  6. NBD-510 receipt: deposit-only, final bill, overpaid, no payments list
 *  7. "What closes this week" texts name the rep and THEIR company
 *  8. a stranger's words in a name field are never mailed
 *  9. signing emails: the contractor's name and Reply-To
 *
 * Needs functions/ deps (handlebars), like deposit-rule.test.js. No network.
 * Run: node tests/template-sweep-invoices-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
// Loads code to run and templates to render; no check below looks at a file's text.
function fileOf(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
const FN = path.join(ROOT, 'functions');
const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1'; // the platform tenant's key, as every functions/ file has it

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700) : '')); }
}
async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { ok(title + ' ran', false, (e && e.stack) || String(e)); }
}
const strip = (h) => String(h).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

// ── the browser, faked just enough to load the real files ────────────────
const NBD_BRAND = { displayName: 'No Big Deal', legalName: 'No Big Deal Home Solutions', contact: { phone: '(555) 010-0001', email: 'docs@nbd.example', zellePhone: '(555) 010-0009', zelleEmail: 'zelle@nbd.example' } };
const OAKS_BRAND = { displayName: 'Oaks Roofing', legalName: 'Oaks Roofing LLC', contact: { phone: '(555) 010-0100', email: 'office@oaks.example' } };
const TENANTS = {
  nbd: { platform: true, brand: NBD_BRAND, user: { uid: OWNER, displayName: 'Joe Deal' } },
  oaks: { platform: false, brand: OAKS_BRAND, user: { uid: 'oaks1', displayName: 'Pat Oaks' } },
  // never set a name: company-profile.js hands back NBD's merged defaults
  blank: { platform: false, brand: NBD_BRAND, user: { uid: 'blank1', displayName: 'Sam Lee' } },
};
function browser(ten, docs) {
  const T = TENANTS[ten];
  const out = { emails: [], texts: [], writes: [], opened: [], toasts: [], printed: 0, clicks: [] };
  const data = docs || {};
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {}, setAttribute() {}, appendChild() {}, remove() {}, querySelectorAll: () => [], querySelector: () => null, innerHTML: '' });
  const nodes = {};
  const win = {
    console: { log() {}, warn() {}, error() {} },
    document: {
      createElement: el, head: el(), body: el(), documentElement: el(),
      getElementById: (id) => nodes[id] || null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: (type, fn) => { if (type === 'click') out.clicks.push(fn); },
    },
    addEventListener() {}, setTimeout, clearTimeout, localStorage: { getItem: () => null },
    _db: {}, db: {}, _user: T.user, _userClaims: { companyId: T.user.uid, role: 'company_admin' }, _leads: [],
    _brand: () => T.brand, _isNbdPlatformTenant: () => T.platform,
    doc: (d, c, id) => ({ c, id }), collection: () => ({}),
    getDoc: async (r) => ({ exists: () => !!(data[r.c] && data[r.c][r.id]), data: () => data[r.c][r.id] }),
    updateDoc: async (r, p) => { out.writes.push(p); Object.assign(data[r.c][r.id], p); },
    showToast: (m) => out.toasts.push(String(m)),
    print: () => { out.printed++; },
    NBDDocViewer: { open: (o) => out.opened.push(o) },
    NBDComms: { sendEmail: async (m) => { out.emails.push(m); return { success: true }; }, sendSMS: async (m) => { out.texts.push(m); return { success: true }; } },
    // The server re-mints the link for what is due now; which amount is its own test (stripe.js).
    fetch: async () => ({ ok: true, json: async () => ({ url: 'https://pay.example/new', paymentLinkId: 'plink_1' }) }),
    Date, JSON, Math, Promise, Object, Array, String, Number, Error, Intl, Set, Map, WeakMap, isNaN, parseFloat, parseInt, encodeURIComponent, RegExp,
  };
  win.window = win; win.nodes = nodes; win.out = out;
  const ctx = vm.createContext(win);
  win.load = (f) => { vm.runInContext(fileOf('docs/pro/js/' + f), ctx, { filename: f }); return win; };
  return win;
}
const PIPE = ['customer-estimate-rows.js', 'deposit-rule.js', 'ky-insurance-law.js', 'invoice-pipeline.js'];
const pipeline = (ten, docs) => { const w = browser(ten, docs); PIPE.forEach((f) => w.load(f)); return w; };

// ── made-up invoices ─────────────────────────────────────────────────────
const DAY = 86400000;
const base = (o) => Object.assign({
  leadId: 'L1', status: 'sent', customerName: 'Margaret Testworth', customerEmail: 'margaret@example.test', customerPhone: '5550100142',
  items: [{ description: 'Roof replacement', quantity: 1, unitPrice: 10000, total: 10000 }], subtotal: 10000, tax: 0, total: 10000,
  balanceDue: 10000, amountPaid: 0, payments: [], terms: 'Net 7.', createdAt: new Date('2026-12-01T15:00:00Z'), dueDate: new Date('2026-12-10T15:00:00Z'),
}, o || {});
// $32,000 Ohio job: 10% at signing (paid), $12,800 on delivery, the rest on completion.
const ohio = (o) => base(Object.assign({
  items: [{ description: 'Roof replacement', quantity: 1, unitPrice: 32000, total: 32000 }], subtotal: 32000, total: 32000,
  depositAmount: 3200, depositPaid: true, amountPaid: 3200, balanceDue: 28800, status: 'partial', ohioHold: true, milestoneAmount: 12800, milestoneReleased: false,
  payments: [{ amount: 3200, at: new Date('2026-12-02T15:00:00Z'), method: 'zelle' }], stripePaymentLink: 'https://pay.example/old',
}, o || {}));
const lead = { id: 'L1', firstName: 'Margaret', lastName: 'Testworth', address: '1420 Sample Ridge Rd, Cincinnati, OH 45230', jobType: 'cash' };
const docsFor = (inv) => ({ invoices: { Xk29dLm4PqR7sT: inv }, leads: { L1: lead } });
const ID = 'Xk29dLm4PqR7sT';

// functions/ files that need a project: loaded with the npm side stubbed.
function withStubs(stubs, fn) {
  const orig = Module._load;
  Module._load = function (req) { return Object.prototype.hasOwnProperty.call(stubs, req) ? stubs[req] : orig.apply(this, arguments); };
  try { return fn(); } finally { Module._load = orig; }
}
const FieldValue = { serverTimestamp: () => 'now', delete: () => null, increment: () => 1 };
const quiet = { info() {}, warn() {}, error() {} };

(async () => {
  await section('1. one due-now figure', () => {
    const IC = require(path.join(FN, 'invoice-charge.js'));
    const w = pipeline('nbd');
    const cases = {
      plain: base(), deposit: base({ depositAmount: 5000 }), depPart: base({ depositAmount: 5000, amountPaid: 1000, balanceDue: 9000 }),
      depPaid: base({ depositAmount: 5000, depositPaid: true, amountPaid: 5000, balanceDue: 5000 }), ohioHeld: ohio(), ohioReleased: ohio({ milestoneReleased: true }),
      ohioLast: ohio({ milestoneReleased: true, amountPaid: 16000, balanceDue: 16000 }), awaiting: base({ awaitingCarrierNumbers: true }), paid: base({ status: 'paid', amountPaid: 10000, balanceDue: 0 }),
    };
    const want = { plain: 1000000, deposit: 500000, depPart: 400000, depPaid: 500000, ohioHeld: 0, ohioReleased: 1280000, ohioLast: 1600000, awaiting: 0, paid: 0 };
    for (const k of Object.keys(cases)) {
      const server = IC.chargeDueNow(cases[k]), client = w.InvoicePipeline.dueNowOf(cases[k]);
      ok(k + ': the link charges $' + (want[k] / 100) + ' and the message asks for the same',
        server.chargeCents === want[k] && client.chargeCents === want[k] && client.kind === server.kind, { server, client });
    }
  });

  await section('2. Ohio schedule: held, then released', async () => {
    for (const how of ['email', 'sms', 'portal']) {
      const w = pipeline('nbd', docsFor(ohio()));
      let err = null;
      try { await w.InvoicePipeline.sendInvoice(ID, how); } catch (e) { err = e; }
      ok('held: Send by ' + how + ' is refused, says why, sends nothing, leaves the invoice alone',
        !!err && /nothing is due until you release the next payment \(\$12,800\.00\)/.test(err.message) && !w.out.emails.length && !w.out.texts.length && !w.out.writes.length, { err: err && err.message, w: w.out.writes });
    }
    let w = pipeline('nbd', docsFor(ohio()));
    w.nodes.host = { innerHTML: '' };
    await w.InvoicePipeline.renderInvoiceDetail('host', ID);
    ok('held: the detail view offers no Send and no pay link to copy, only the release',
      !/data-ip-action="sendInvoice"|copyStripeLink/.test(w.nodes.host.innerHTML) && /data-ip-action="releaseMilestone"/.test(w.nodes.host.innerHTML), strip(w.nodes.host.innerHTML).slice(-400));
    ok('held: no link and no Zelle for the homeowner', await w.InvoicePipeline.homeownerPayUrl(ohio()) === '');
    const heldHtml = strip(w.InvoicePipeline.buildInvoiceHtml(ohio(), { payUrl: 'https://pay.example/x', zelle: '(555) 010-0009' }));
    ok('held: the paper says $0.00 is due now and offers no way to pay', /Due now: \$0\.00/.test(heldHtml) && !/Pay Online|Zelle/.test(heldHtml) && !/Due now: \$28,800/.test(heldHtml), heldHtml);

    w = pipeline('nbd', docsFor(ohio({ milestoneReleased: true })));
    await w.InvoicePipeline.sendInvoice(ID, 'email');
    const m = w.out.emails[0] || {};
    ok('released: the email asks for $12,800.00, not the $28,800.00 balance', /Due now: \$12,800\.00/.test(strip(m.html)) && !/Due now: \$28,800/.test(strip(m.html)), strip(m.html));
    w = pipeline('nbd', docsFor(base({ status: 'partial', amountPaid: 4000, balanceDue: 6000, stripePaymentLink: 'https://pay.example/old' })));
    await w.InvoicePipeline.sendInvoice(ID, 'sms');
    ok('an ordinary balance still reads "remaining balance of $6,000.00"', /has a remaining balance of \$6,000\.00\./.test((w.out.texts[0] || {}).message || ''), (w.out.texts[0] || {}).message);

    const R = require(path.join(ROOT, 'docs/pro/js/invoice-reminder.js'));
    const K = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
    const opts = { company: 'No Big Deal', now: new Date('2026-12-22T15:00:00Z'), holdFn: (l, i, n) => K.payLinkHold(l, i, n) };
    const num = { nbdInvoiceNumber: 'NBD-T-1' };
    const held = R.buildReminder(ohio(num), lead, opts);
    ok('reminder: refused while held, and never asks for the balance', held.allowed === false && held.notDueYet === true && !/28,800/.test(held.text), held);
    const rel = R.buildReminder(ohio(Object.assign({ milestoneReleased: true }, num)), lead, opts);
    ok('reminder: after release asks for $12,800.00, with no due date from before the release', rel.allowed && /invoice NBD-T-1 for \$12,800\.00 is still open\./.test(rel.text), rel.text);
    ok('reminder: a link minted for the spent deposit is not offered for it', !/pay\.example/.test(rel.text), rel.text);
    const dep = R.buildReminder(base(Object.assign({ depositAmount: 5000, stripePaymentLink: 'https://pay.example/dep', stripeChargeCents: 500000, stripeChargeKind: 'deposit', stripeChargePaidCents: 0 }, num)), lead, opts);
    ok('reminder: only the deposit is due → asks for the deposit, with its link', /invoice NBD-T-1 for \$5,000\.00 was due Dec 10\./.test(dep.text) && /pay\.example\/dep/.test(dep.text) && !/10,000/.test(dep.text), dep.text);
  });

  // ── the server's PDFs, through the real templates ──
  const Handlebars = require(path.join(FN, 'node_modules/handlebars'));
  const hb = Handlebars.create();
  hb.registerHelper('money', (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 }));
  ['coverPage', 'affiliateRow'].forEach((p) => hb.registerPartial(p, '<h1>{{{tagline}}}</h1>'));
  const pdf = (kind, payload) => strip(hb.compile(fileOf('functions/print/templates/' + kind + '.hbs'))(Object.assign({ company: {} }, payload)));
  const P = require(path.join(FN, 'money-paper-logic.js'));
  const NOW = Date.parse('2026-12-22T18:00:00Z');
  const hosted = { stripeInvoiceId: 'in_1', stripeHostedUrl: 'https://pay.example/h' };

  await section('5. the NBD-500 invoice', () => {
    const plain = pdf('invoice', P.invoicePayload(base(hosted), lead, 'NBD-X', NOW, null));
    ok('no deposit: Balance Due $10,000.00, as before', /Balance Due \$10,000\.00 Due December 10, 2026/.test(plain) && !/Due Now/.test(plain), plain);
    const dep = pdf('invoice', P.invoicePayload(base(Object.assign({ depositAmount: 5000 }, hosted)), lead, 'NBD-X', NOW, null));
    ok('Ohio, held: no pay link on the paper', P.invoicePayload(ohio(hosted), lead, 'NBD-X', NOW, null).payUrl === null);
    ok('Ohio, released, and an ordinary deposit: the link is back', P.invoicePayload(ohio(Object.assign({ milestoneReleased: true }, hosted)), lead, 'NBD-X', NOW, null).payUrl === hosted.stripeHostedUrl
      && P.invoicePayload(base(Object.assign({ depositAmount: 5000 }, hosted)), lead, 'NBD-X', NOW, null).payUrl === hosted.stripeHostedUrl);
  });

  await section('6. the NBD-510 receipt', async () => {
    const pay = (amount, method) => ({ amount, method: method || 'check', at: new Date('2026-12-20T17:00:00Z') });
    const table = (t) => t.slice(t.indexOf('Project Balance'));
    // through money-paper.js, the way the trigger files it
    const docs = {
      'leads/L1': Object.assign({ userId: OWNER, companyId: OWNER, jobValue: 10000 }, lead),
      'invoices/D1': base({ userId: OWNER, companyId: OWNER, kind: 'deposit', items: [{ description: 'Deposit — roof replacement', quantity: 1, unitPrice: 5000, total: 5000 }], subtotal: 5000, total: 5000, status: 'paid', amountPaid: 5000, balanceDue: 0, payments: [pay(5000)] }),
    };
    const ref = (p) => ({ id: p.split('/').pop(), get: async () => ({ exists: !!docs[p], id: p.split('/').pop(), data: () => docs[p] }), set: async (d) => { docs[p] = Object.assign(docs[p] || {}, d); },
      update: async (d) => { for (const k of Object.keys(d)) { const ks = k.split('.'); let o = docs[p]; while (ks.length > 1) { const x = ks.shift(); o = o[x] = o[x] || {}; } o[ks[0]] = d[k]; } }, collection: (c) => col(p + '/' + c) });
    const col = (c) => ({ doc: (id) => ref(c + '/' + id), where: () => ({ get: async () => ({ docs: [] }), limit: () => ({ get: async () => ({ docs: [] }) }) }) });
    const db = { collection: col, doc: ref, runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, d) => { r.set(d); }, update: (r, d) => { r.update(d); } }) };
    const MP = withStubs({
      'firebase-functions/v2/firestore': { onDocumentWritten: (o, fn) => fn }, 'firebase-functions/params': { defineSecret: () => ({ value: () => '' }) },
      'firebase-functions/v2': { logger: quiet }, 'firebase-admin/firestore': { getFirestore: () => db, FieldValue }, 'firebase-admin/storage': { getStorage: () => null },
    }, () => require(path.join(FN, 'money-paper.js')));
    let filed = null;
    await MP._internal.fileOne({ db, bucket: { file: () => ({ save: async () => {} }) }, render: async (k, p) => { filed = p; return Buffer.from('x'); }, now: () => NOW,
      loadLeadInvoices: async () => [Object.assign({ id: 'D1' }, docs['invoices/D1'])] }, ref('invoices/D1'), 'D1', 'receipt');
    const dep = pdf('receipt', filed || {});
    ok('a deposit-only invoice paid: "Payment received.", never "Paid in full." or a contract total',
      /Payment received\./.test(dep) && !/Paid ?in full|Contract total/i.test(dep) && /\$5,000\.00/.test(dep) && !/Project Balance/.test(dep), dep);

    const credit = { description: 'Less deposit paid (invoice abcdef123456)', quantity: 1, unitPrice: -5000, total: -5000, credit: true };
    const fin = pdf('receipt', P.receiptPayload(base({ items: base().items.concat(credit), total: 5000, status: 'paid', amountPaid: 5000, balanceDue: 0, payments: [pay(5000)] }), lead, 'NBD-X', NOW, null, { settles: true }));
    ok('the final bill: the whole contract, the deposit credited, then this payment',
      table(fin).startsWith('Project Balance Contract total $10,000.00 Less deposit paid −$5,000.00 This payment −$5,000.00 Balance remaining $0.00') && /Paid in full\./.test(fin), table(fin));
    const none = pdf('receipt', P.receiptPayload(base({ status: 'paid', amountPaid: 10000, balanceDue: 0, payments: undefined, paidAt: new Date('2026-12-20T17:00:00Z') }), lead, 'NBD-X', NOW, null));
    ok('no payments list: the amount paid prints, not $0', /Amount Received \$10,000\.00/.test(none) && /This payment −\$10,000\.00/.test(none), none);
    const two = pdf('receipt', P.receiptPayload(base({ status: 'paid', amountPaid: 10000, balanceDue: 0, payments: [pay(5000), pay(5000, 'zelle')] }), lead, 'NBD-X', NOW, null));
    ok('an ordinary receipt is unchanged', table(two).startsWith('Project Balance Contract total $10,000.00 Prior payments received −$5,000.00 This payment −$5,000.00 Balance remaining $0.00'), table(two));
  });


  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) console.log('FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(failed ? 1 : 0); // a loaded functions/ module keeps a timer open
})();

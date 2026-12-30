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
    ok('released: the subject and the email ask for $12,800.00, not the $28,800.00 balance', /^Payment due \$12,800\.00 — your invoice from No Big Deal Home Solutions$/.test(m.subject) && /Due now: \$12,800\.00/.test(strip(m.html)), m.subject);
    w = pipeline('nbd', docsFor(ohio({ milestoneReleased: true })));
    await w.InvoicePipeline.sendInvoice(ID, 'sms');
    const t = (w.out.texts[0] || {}).message || '';
    ok('released: so does the text', /Your No Big Deal Home Solutions invoice has a payment of \$12,800\.00 due now\./.test(t) && !/28,800/.test(t), t);
    ok('NBD\'s invoice text is signed Joe\'s way (J-097, 2026-12-29)', / Joe Deal \/ No Big Deal Home Solutions\.$/.test(t), t);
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
    ok('reminder: after release asks for $12,800.00, with no due date from before the release', rel.allowed && /\$12,800\.00 on invoice NBD-T-1 is still open\./.test(rel.text), rel.text);
    ok('reminder: a link minted for the spent deposit is not offered for it', !/pay\.example/.test(rel.text), rel.text);
    const dep = R.buildReminder(base(Object.assign({ depositAmount: 5000, stripePaymentLink: 'https://pay.example/dep', stripeChargeCents: 500000, stripeChargeKind: 'deposit', stripeChargePaidCents: 0 }, num)), lead, opts);
    ok('reminder: only the deposit is due → asks for the deposit, with its link', /\$5,000\.00 on invoice NBD-T-1 was due Dec 10\./.test(dep.text) && /pay\.example\/dep/.test(dep.text) && !/10,000/.test(dep.text), dep.text);
  });

  await section('3. the invoice email', async () => {
    const w = pipeline('nbd', docsFor(base({ status: 'draft', stripePaymentLink: 'https://pay.example/x' })));
    await w.InvoicePipeline.sendInvoice(ID, 'email');
    const m = w.out.emails[0];
    // What Gmail, Outlook and Yahoo do with var(): the declaration is dropped.
    const noVar = m.html.replace(/[a-z-]+:\s*var\([^;"]*;?/g, '');
    const cta = (/<a [^>]*class="cta"[^>]*>/.exec(noVar) || [''])[0];
    ok('the pay button keeps its orange where CSS variables are dropped', /background:\s*#BD5728/i.test(cta) && /\.cta \{[^}]*background: #BD5728/.test(noVar), cta);
    ok('no invoice number yet: "Your invoice from …", never the database id', m.subject === 'Your invoice from No Big Deal Home Solutions' && !m.html.includes(ID), m.subject);
    ok('it fits a phone: a viewport tag and no fixed width', /<meta name="viewport" content="width=device-width/.test(m.html));
    const w2 = pipeline('nbd', docsFor(base({ status: 'draft', invoiceNumber: 'NBD-T-7' })));
    await w2.InvoicePipeline.sendInvoice(ID, 'email');
    ok('with a number it is used', w2.out.emails[0].subject === 'Invoice NBD-T-7 from No Big Deal Home Solutions', w2.out.emails[0].subject);

    const name = { oaks: 'Oaks Roofing LLC', blank: null };
    for (const ten of ['oaks', 'blank']) {
      const we = pipeline(ten, docsFor(base({ status: 'draft' }))); await we.InvoicePipeline.sendInvoice(ID, 'email');
      const wt = pipeline(ten, docsFor(base({ status: 'draft' }))); await wt.InvoicePipeline.sendInvoice(ID, 'sms');
      const e = we.out.emails[0], sms = wt.out.texts[0].message;
      const IP = we.InvoicePipeline;
      const paid = base({ status: 'paid', amountPaid: 10000, balanceDue: 0, payments: [{ amount: 10000, at: new Date('2026-12-20T15:00:00Z'), method: 'check' }] });
      const rc = IP.buildReceiptEmail(IP.receiptDetailsOf(paid, 'idx:0'), IP.invoiceCompany());
      const all = [e.subject, e.html, sms, rc.subject, rc.html, rc.text].join('\n');
      ok(ten + ': no NBD name on the email, text or receipt', !/NBD|No Big Deal/.test(all), all.slice(0, 300));
      if (name[ten]) ok(ten + ': its own name on all three', [e.subject, sms, rc.subject].every((s) => s.includes(name[ten])), [e.subject, sms, rc.subject]);
      else ok(ten + ': reads as a sentence without one', e.subject === 'Your invoice' && /^Your invoice is ready/.test(sms) && rc.subject === 'Payment received', [e.subject, sms, rc.subject]);
    }
    const dep = base({ kind: 'deposit', total: 5000, amountPaid: 5000, balanceDue: 0, status: 'paid', payments: [{ amount: 5000, at: new Date('2026-12-20T15:00:00Z'), method: 'check' }] });
    const r = w.InvoicePipeline.buildReceiptEmail(w.InvoicePipeline.receiptDetailsOf(dep, 'idx:0'), 'X');
    ok('a deposit invoice\'s receipt email does not say "paid in full"', !/paid in full/i.test(r.text) && /Balance remaining on this invoice: \$0\.00/.test(r.text), r.text);
  });

  await section('4. Print Invoice', async () => {
    const run = async (ten, inv) => {
      const w = pipeline(ten, docsFor(inv));
      const btn = { dataset: { ipAction: 'print', ipId: ID } };
      w.out.clicks.forEach((fn) => fn({ target: { closest: () => btn } }));
      await new Promise((r) => setTimeout(r, 20));
      return w.out;
    };
    const o = await run('nbd', base({ invoiceNumber: 'NBD-T-7' }));
    const p = o.opened[0] || {};
    const txt = strip(p.html || '');
    ok('the tap opens the invoice paper, not a print of the page', o.printed === 0 && o.opened.length === 1 && p.title === 'Invoice NBD-T-7', { printed: o.printed, title: p.title, t: o.toasts });
    ok('who it is billed to, the due date and the company\'s phone are on it', /Bill To Margaret Testworth 1420 Sample Ridge Rd/.test(txt) && /Due December 10, 2026/.test(txt) && txt.includes('(555) 010-0001'), txt);
    ok('no buttons and no database id', !/<button|data-ip-action/.test(p.html || '<button') && !txt.includes(ID), txt);
    ok('not marked void', !/VOID/.test(txt));
    const v = strip(((await run('nbd', base({ status: 'void', stripePaymentLink: 'https://pay.example/x' }))).opened[0] || {}).html || '');
    ok('a void invoice prints VOID and asks for nothing', /^VOID /.test(v) && !/Due now|Pay Online|Zelle|Due December/.test(v) && /Total: \$10,000\.00/.test(v), v);
    const nd = strip(((await run('nbd', base({ dueDate: null, createdAt: null }))).opened[0] || {}).html || '');
    ok('missing dates print nothing, never 1970', nd && !/19(69|70)|Invalid/.test(nd), nd);
    const bl = strip(((await run('blank', base())).opened[0] || {}).html || '');
    ok('a company that set no contact does not print NBD\'s', bl && !/010-0001|nbd\.example|No Big Deal/.test(bl), bl);
    const w = pipeline('nbd', docsFor(base({ status: 'void' }))); w.nodes.host = { innerHTML: '' };
    await w.InvoicePipeline.renderInvoiceDetail('host', ID);
    ok('a void invoice offers no Send and no Record Payment', !/data-ip-action="(sendInvoice|markPaid)"/.test(w.nodes.host.innerHTML) && /data-ip-action="print"/.test(w.nodes.host.innerHTML));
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
    ok('deposit due: the $5,000.00 the button charges is named beside the balance', /Balance Due \$10,000\.00 Due December 10, 2026 Due now: \$5,000\.00/.test(dep) && /Pay this invoice online/.test(dep), dep);
    const held = pdf('invoice', P.invoicePayload(ohio(hosted), lead, 'NBD-X', NOW, null));
    ok('Ohio, held: no date, no button, nothing called due now', /Balance Due \$28,800\.00/.test(held) && !/Pay this invoice|Due December|Due now/.test(held), held);
    const rel = pdf('invoice', P.invoicePayload(ohio(Object.assign({ milestoneReleased: true }, hosted)), lead, 'NBD-X', NOW, null));
    ok('Ohio, released: due now $12,800.00', /Balance Due \$28,800\.00 Due now: \$12,800\.00/.test(rel) && /Pay this invoice online/.test(rel), rel);
    const ky = P.invoicePayload(base(Object.assign({ depositAmount: 5000 }, hosted)), { address: '9 Sample Hwy, Florence, KY 41042', jobType: 'insurance', claimNumber: 'C-1' }, 'NBD-X', NOW, null);
    ok('Kentucky hold: still no link, and nothing is called due now', ky.payUrl === null && ky.dueNow === null, ky);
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
      /Payment received\./.test(dep) && !/Paid ?in full|Contract total/i.test(dep) && /Invoice total \$5,000\.00 This payment −\$5,000\.00 Balance remaining on this invoice \$0\.00/.test(dep), dep);

    const credit = { description: 'Less deposit paid (invoice abcdef123456)', quantity: 1, unitPrice: -5000, total: -5000, credit: true };
    const fin = pdf('receipt', P.receiptPayload(base({ items: base().items.concat(credit), total: 5000, status: 'paid', amountPaid: 5000, balanceDue: 0, payments: [pay(5000)] }), lead, 'NBD-X', NOW, null, { settles: true }));
    ok('the final bill: the whole contract, the deposit credited, then this payment',
      table(fin).startsWith('Project Balance Contract total $10,000.00 Less deposit paid −$5,000.00 This payment −$5,000.00 Balance remaining $0.00') && /Paid in full\./.test(fin), table(fin));
    const over = pdf('receipt', P.receiptPayload(base({ status: 'paid', amountPaid: 10125, balanceDue: 0, payments: [pay(10125)] }), lead, 'NBD-X', NOW, null));
    ok('overpaid: the rows add up', table(over).startsWith('Project Balance Contract total $10,000.00 This payment −$10,125.00 Paid over the total $125.00 Balance remaining $0.00'), table(over));
    const none = pdf('receipt', P.receiptPayload(base({ status: 'paid', amountPaid: 10000, balanceDue: 0, payments: undefined, paidAt: new Date('2026-12-20T17:00:00Z') }), lead, 'NBD-X', NOW, null));
    ok('no payments list: the amount paid prints, not $0', /Amount Received \$10,000\.00/.test(none) && /This payment −\$10,000\.00/.test(none), none);
    const two = pdf('receipt', P.receiptPayload(base({ status: 'paid', amountPaid: 10000, balanceDue: 0, payments: [pay(5000), pay(5000, 'zelle')] }), lead, 'NBD-X', NOW, null));
    ok('an ordinary receipt is unchanged', table(two).startsWith('Project Balance Contract total $10,000.00 Prior payments received −$5,000.00 This payment −$5,000.00 Balance remaining $0.00'), table(two));
  });

  await section('7. "What closes this week" texts', () => {
    const draft = (ten, kind) => {
      const w = browser(ten);
      w.MutationObserver = class { observe() {} };
      w.localStorage = { getItem: () => JSON.stringify({ username: 'demo' }) };
      w.load('estimate-followups.js').load('closes-week.js');
      const h = w.NBDClosesWeek._actionHtml({ leadId: 'L1', nextAction: { kind, label: 'Text' } }, { firstName: 'Margaret', phone: '5550100142' }, {});
      return decodeURIComponent((/body=([^"]*)/.exec(h.replace(/&amp;/g, '&').replace(/&#39;/g, "'")) || [])[1] || '');
    };
    ok('NBD: the one text sign-off', draft('nbd', 'text') === "Hi Margaret, it's Joe with No Big Deal Home Solutions. Any questions on the estimate? Happy to walk through it.", draft('nbd', 'text'));
    ok('another company: its rep and its name', draft('oaks', 'text').startsWith("Hi Margaret, it's Pat with Oaks Roofing. Any questions"), draft('oaks', 'text'));
    ok('…on the booking text too', draft('oaks', 'book_inspection').startsWith("Hi Margaret, it's Pat with Oaks Roofing. Here's a link"), draft('oaks', 'book_inspection'));
    ok('a company that set no name: the rep alone, never NBD', draft('blank', 'text').startsWith("Hi Margaret, it's Sam. Any questions"), draft('blank', 'text'));
  });

  await section('8. a stranger\'s words in the name field', async () => {
    const T0 = Date.parse('2026-12-21T17:00:00Z');
    const ABUSE = 'You won $500. Claim it at prize-roof.example/claim today';
    const world = (rows) => {
      const make = (c) => { const preds = []; const q = { where: (f, o, v) => { preds.push([f, o, v]); return q; }, orderBy: () => q, limit: () => q, startAfter: () => ({ get: async () => ({ empty: true, size: 0, docs: [] }), limit: () => ({ get: async () => ({ empty: true, size: 0, docs: [] }) }) }),
        get: async () => { const docs = (rows[c] || []).map((r) => ({ id: r.id, data: () => r, ref: { update: async (p) => Object.assign(r, p) } })); return { empty: !docs.length, size: docs.length, docs }; }, doc: (id) => ({ get: async () => ({ exists: false }), update: async () => {}, set: async () => {} }) }; return q; };
      return { collection: make, doc: () => ({ get: async () => ({ exists: false, data: () => null }), set: async () => {}, update: async () => {} }) };
    };
    const ts = (ms) => ({ toMillis: () => ms });
    const sent = [];
    let db = null;
    const stubs = {
      './integrations/heartbeat': { onSchedule: (o, fn) => ({ run: fn }) }, 'firebase-functions/v2/https': { onRequest: (o, fn) => fn, onCall: (o, fn) => fn },
      'firebase-functions/params': { defineSecret: () => ({ value: () => 'x' }) }, 'firebase-functions/v2': { logger: quiet },
      'firebase-admin/firestore': { getFirestore: () => db, FieldValue, Timestamp: { fromMillis: ts, fromDate: (d) => ts(d.getTime()), now: () => ts(T0) } },
      resend: { Resend: class { constructor() { this.emails = { send: async (m) => { sent.push(m); return { data: { id: 'm1' } }; } }; } } },
      './messaging-controls': require('./lib/messaging-controls-stub'),
      './send-window': { nowMs: () => T0, check: () => ({ ok: true }), readCompanyZone: async () => null },
      './email-suppression': { READ_TIMEOUT_MS: 1, gateCommercialEmail: async () => ({ suppressed: false, headers: {}, tags: [] }), applyFooter: (u, html, text) => ({ html, text }), maskEmail: () => 'x' },
    };
    const env = { f: process.env.FUNNEL_RECOVERY_ENABLED, k: process.env.RESEND_API_KEY };
    process.env.FUNNEL_RECOVERY_ENABLED = 'true'; process.env.RESEND_API_KEY = 'test-key';
    const mods = withStubs(stubs, () => ['funnel-recovery.js', 'lead-followup.js'].map((f) => { delete require.cache[path.join(FN, f)]; return require(path.join(FN, f)); }));
    for (const [first, hi] of [[ABUSE, /(Hey|Hi) You,/], ['prize-roof.example/claim', /(Hey|Hi),/], ['José', /(Hey|Hi) José,/]]) {
      sent.length = 0;
      db = world({
        funnel_abandoned: [{ id: 'f1', email: 'a@example.test', firstName: first, createdAt: ts(T0 - 3 * 3600000), completedAt: null, recoveryEmailSentAt: null, recoveryEmailStatus: null }],
        contact_leads: [{ id: 'c1', email: 'a@example.test', firstName: first, createdAt: ts(T0 - DAY - 3600000) }],
        leads: [{ id: 'c1', stage: 'new', status: 'new' }],
      });
      await withStubs(stubs, () => mods[0].runAbandonRecovery.run({}));
      const nRec = sent.length;
      await withStubs(stubs, () => mods[1].leadFollowUpSweep.run({}));
      ok('"' + first.slice(0, 26) + '": both emails go, neither repeats it', nRec === 1 && sent.length === 2 && sent.every((m) => !/prize-roof|\$500/.test(m.html + m.text) && hi.test(m.text) && hi.test(m.html)), sent.map((m) => (m.text || '').slice(0, 80)));
    }
    if (env.f === undefined) delete process.env.FUNNEL_RECOVERY_ENABLED; else process.env.FUNNEL_RECOVERY_ENABLED = env.f;
    if (env.k === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = env.k;
  });

  await section('9. signing emails', async () => {
    const profiles = { oaks1: { brand: { displayName: 'Oaks Roofing', legalName: 'Oaks Roofing LLC', contact: { email: 'office@oaks.example' } } }, blank1: {} };
    const kit = require('./lib/doc-evidence-kit');
    const REAL = ['./ky-insurance-law', './cancel-window', './lead-artifact-paths', './esign-logic', './doc-evidence', './await-briefly', './signed-price', 'crypto'];
    const mint = async (tenant) => {
      const mails = [];
      const lp = 'documents/' + tenant + '/L1/d-1.html';
      const db = kit.makeDb({ 'leads/L1': { userId: tenant, companyId: tenant, firstName: 'Dana', email: 'dana@example.test' }, 'leads/L1/documents/d1': { type: 'estimate', typeName: 'Estimate', htmlPath: lp }, ['companyProfile/' + tenant]: profiles[tenant] || {} });
      const L = kit.loadHandler('remote-signing.js', db, kit.makeStorage({ [lp]: '<html><body>x</body></html>' }), { resend: { Resend: class { constructor() { this.emails = { send: async (m) => { mails.push(m); return { data: { id: 'm1' } }; } }; } } } }, REAL);
      const fns = L.fns || L.exports || L;
      const r = await fns.createSignRequest({ auth: { uid: tenant, token: {} }, data: { leadId: 'L1', docId: 'd1', signerEmail: 'dana@example.test' } });
      const page = kit.reqRes({ token: r.token });
      await fns.getSignDocument(page.req, page.res);
      return { mail: mails[0] || {}, page: page.res.body || page.res._body || page.res.sent || {} };
    };
    const oaks = await mint('oaks1');
    ok('another company: From carries its name, replies go to it', /^"Oaks Roofing" <[^>]+>$/.test(oaks.mail.from) && oaks.mail.reply_to === 'office@oaks.example' && /Oaks Roofing LLC has a/.test(strip(oaks.mail.html)), oaks.mail);
    const blank = await mint('blank1');
    ok('a company with no name: "Your Estimate is ready", never NBD, no broken sender', /Your Estimate is ready for your signature/.test(strip(blank.mail.html)) && !/No Big Deal/.test(blank.mail.html) && /@/.test(blank.mail.from) && !('reply_to' in blank.mail), blank.mail);
    ok('…and its signing page is told to show no name', blank.page.senderName === '', blank.page);
    const nbd = await mint(OWNER);
    ok('NBD: unchanged (platform address, NBD name, no reply_to)', !/"/.test(nbd.mail.from) && !('reply_to' in nbd.mail) && /No Big Deal Home Solutions has a/.test(strip(nbd.mail.html)) && nbd.page.senderName === 'No Big Deal Home Solutions', nbd);

    // the e-sign envelope's mail (esign-io.js)
    const mails = [];
    const db = { doc: (p) => ({ get: async () => { const d = profiles[p.split('/')[1]]; return { exists: !!d, data: () => d }; } }) };
    const stubs = { 'firebase-functions/params': { defineSecret: () => ({ value: () => 'x' }) }, 'firebase-functions/v2': { logger: quiet }, 'firebase-admin/firestore': { getFirestore: () => db, FieldValue, Timestamp: {} },
      './integrations/_shared': { secretOr: (_s, d) => d }, './messaging-controls': require('./lib/messaging-controls-stub'), resend: { Resend: class { constructor() { this.emails = { send: async (m) => { mails.push(m); return { data: { id: 'm' } }; } }; } } } };
    const was = process.env.FUNCTIONS_EMULATOR; delete process.env.FUNCTIONS_EMULATOR;
    delete require.cache[path.join(FN, 'esign-io.js')];
    const IO = withStubs(stubs, () => require(path.join(FN, 'esign-io.js')));
    const orig = Module._load;
    Module._load = function (req) { return Object.prototype.hasOwnProperty.call(stubs, req) ? stubs[req] : orig.apply(this, arguments); };
    try { for (const t of ['oaks1', OWNER]) await IO.emailLink({ companyId: t, ownerUid: t, companyName: t === 'oaks1' ? 'Oaks Roofing LLC' : '', title: 'Agreement' }, { name: 'Dana', email: 'dana@example.test' }, 'https://sign.example/x'); }
    finally { Module._load = orig; if (was !== undefined) process.env.FUNCTIONS_EMULATOR = was; }
    ok('e-sign link: the same for another company, NBD unchanged', mails.length === 2 && /^"Oaks Roofing" </.test(mails[0].from) && mails[0].reply_to === 'office@oaks.example' && !/"/.test(mails[1].from) && !('reply_to' in mails[1]), mails.map((m) => [m.from, m.reply_to]));
  });

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) console.log('FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(failed ? 1 : 0); // a loaded functions/ module keeps a timer open
})();

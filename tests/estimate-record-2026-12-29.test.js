/**
 * estimate-record-2026-12-29.test.js: a signed estimate is locked, a signed
 * change order lands on the job, "What was approved" equals what is billed, and
 * estimates keep a change log (flag estimateRecord, OFF; ADD-01).
 *
 * All made-up numbers. Run: node tests/estimate-record-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, got) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got).slice(0, 900))); }
}
const CER = require('../docs/pro/js/customer-estimate-rows.js');
const P = require('../docs/pro/js/change-order-paper.js');
const R = require('../docs/pro/js/estimate-record-logic.js');
const L = require('../docs/pro/js/catchup-logic.js');
const D = require('../functions/deposit-draft-logic.js');
const CO = require('../functions/change-order-signed.js');

const NOW = Date.parse('2026-11-20T15:00:00Z'), SIGNED = Date.parse('2026-10-02T15:00:00Z'), LATER = Date.parse('2026-10-20T15:00:00Z');
const FIELDS = { grandTotal: 10000, prices: { better: 10000 }, priceMode: 'per-sq', selectedTier: 'better' };
const est = (o) => Object.assign({ id: 'E1', leadId: 'L1', userId: 'u1', companyId: 'u1', owner: 'Pat Sample', taxRate: 0, mode: 'cash', createdAt: '2026-10-01T14:00:00.000Z', jobId: 'j1',
  signedPrice: { at: SIGNED, totalCents: 1000000, from: 'sign_request', source: 'contract_signed', sourceId: 'doc_c1', fields: FIELDS } }, FIELDS, o || {});
const vent = (o) => Object.assign({ label: 'Two extra vents', cents: 25000, at: LATER, signed: true, signedAt: LATER }, o || {});
const lead = (cos, o) => Object.assign({ id: 'L1', userId: 'u1', companyId: 'u1', firstName: 'Pat', lastName: 'Sample', address: '1 Sample St, Milford, OH 45150', jobType: 'cash',
  stage: 'install_complete', primaryEstimateId: 'E1', activeJobId: 'j1', originalJobValue: 10000, jobValue: 10250, changeOrders: cos }, o || {});
const ONE = [{ id: 'j1' }];
const box = (k, t) => '<div data-co-figure="' + k + '" style="x">' + t + '</div>';
const page = (o, c, n, text) => '<h1>Change Order</h1><div class="section-title">What Is Changing</div>\n <p style="x">' + (text || 'Two extra vents &amp; a boot') + '</p>' + box('original', o) + box('change', c) + box('new', n);
const PAGE = page('$10,000.00', '+$250.00', '$10,250.00');
const quiet = { info() {}, warn() {}, error() {} };

(async () => {
  console.log('\n1. What the signed page says');
  const f = P.figuresOf(PAGE);
  ok('the three figures in whole cents, and its own words', f.cents === 25000 && f.origCents === 1000000 && f.newCents === 1025000 && f.label === 'Two extra vents & a boot', f);
  ok('a credit', P.figuresOf(page('$10,000.00', '-$300.00', '$9,700.00')).cents === -30000);
  ok('figures that do not add up, a missing or repeated one, or no change: no amount', [page('$10,000.00', '+$250.00', '$10,300.00'), PAGE.replace('data-co-figure="new"', ''), PAGE + box('new', '$1.00'), page('$10,000.00', '+$0.00', '$10,000.00'), ''].every((h) => P.figuresOf(h) === null));
  const real = await savedRow('change_order', { changesDescription: 'Two extra vents', originalTotal: '10000', changeAmount: '250' }, true);
  ok('the real Change Order paper, as saved on the customer, carries its amount', real && real.changeOrder && real.changeOrder.cents === 25000 && real.changeOrder.newCents === 1025000 && real.changeOrder.label === 'Two extra vents', real && real.changeOrder);
  ok('…with the flag off the saved paper is what it was', !('changeOrder' in await savedRow('change_order', { changesDescription: 'Two extra vents', originalTotal: '10000', changeAmount: '250' }, false)));
  ok('browser and server run the same file', read('docs/pro/js/change-order-paper.js') === read('functions/change-order-paper.js'));

  console.log('\n2. Putting it on the job');
  const paper = Object.assign({ docId: 'c9', atMs: LATER }, f), file = (l, o) => P.fileSigned(l, paper, o);
  let r = file({ jobValue: 10000 });
  ok('a new approved line, and the price goes up by it', r.action === 'added' && r.patch.jobValue === 10250 && r.patch.originalJobValue === 10000 && r.patch.changeOrders[0].signed === true && r.patch.changeOrders[0].how === 'signature' && r.patch.changeOrders[0].docId === 'c9', r);
  ok('…the same as typing it on Catch up', (() => { const t = L.addChangeOrder({ jobValue: 10000 }, f.label, '250', LATER, true, 'signature').patch, a = r.patch; return t.jobValue === a.jobValue && t.originalJobValue === a.originalJobValue && t.changeOrders[0].cents === a.changeOrders[0].cents && t.changeOrders[0].how === 'signature'; })());
  ok('sent twice: the second does nothing', file(Object.assign({ jobValue: 10000 }, r.patch)).reason === 'already');
  const typed = L.addChangeOrder({ jobValue: 10000 }, 'Vents', '250', LATER).patch;
  r = file(typed);
  ok('already typed and waiting: that line is marked, no price moves', r.action === 'marked' && Object.keys(r.patch).join() === 'changeOrders' && r.patch.changeOrders.length === 1 && r.patch.changeOrders[0].signed === true, r);
  const done = { jobValue: 10250, originalJobValue: 10000, changeOrders: [vent()] };
  ok('already approved by hand for that amount: a person says whether it is the same one', file(done).reason === 'same' && file(done, { pick: 'same' }).patch.changeOrders.length === 1 && file(done, { pick: 'add' }).patch.jobValue === 10500);
  ok('the price was raised by hand first: added without raising it again', file({ jobValue: 10250 }).patch.jobValue === 10250 && file({ jobValue: 10250 }).patch.originalJobValue === 10000);
  ok('a price that fits neither, blank, or in words: left for a person', file({ jobValue: 12000 }).reason === 'moved' && file({}).reason === 'noprice' && file({ jobValue: 'about 10k' }).reason === 'price');
  ok('two waiting lines of that amount: left for a person', file({ jobValue: 10500, changeOrders: [vent({ signed: false }), vent({ signed: false, at: LATER + 1 })] }).reason === 'several');

  console.log('\n3. The server files it when the customer signs');
  const db = (l) => { const store = new Map([['leads/L1', l]]); const ref = (p) => ({ path: p, get: async () => ({ exists: store.has(p), data: () => store.get(p) }), set: async (d) => { store.set(p, d); } });
    return { store, doc: ref, runTransaction: (fn) => fn({ get: (x) => x.get(), update: (x, d) => store.set(x.path, Object.assign({}, store.get(x.path), d)) }) }; };
  const deps = (on) => ({ logger: quiet, flagForUid: async (d, uid, o) => on && uid === 'u1' && o.flag === 'estimateRecord' });
  const args = { leadId: 'L1', docId: 'c9', html: PAGE, atMs: LATER };
  let d1 = db({ userId: 'u1', jobValue: 10000 });
  let out = await CO.fileSignedChangeOrder(d1, args, deps(true));
  ok('flag on: on the job, approved', out.action === 'added' && d1.store.get('leads/L1').jobValue === 10250 && /is on the job/.test(CO.bellText(out)), out);
  d1 = db({ userId: 'u1', jobValue: 10000 });
  out = await CO.fileSignedChangeOrder(d1, args, deps(false));
  ok('flag off: nothing is written and the bell reads as before', out.reason === 'off' && !d1.store.get('leads/L1').changeOrders && CO.bellText(out) === '');
  out = await CO.fileSignedChangeOrder(db({ userId: 'u1', jobValue: 12000 }), args, deps(true));
  ok('unclear: nothing is written and the rep is told', out.reason === 'moved' && /not on the job yet/.test(CO.bellText(out)));
  out = await CO.fileSignedChangeOrder({ doc: () => { throw new Error('down'); } }, args, deps(true));
  ok('a database error never reaches the signer', out.action === 'none' && out.reason === 'error');
  d1 = db({ userId: 'u1' });
  await CO.logEstimateSigned(d1, { leadId: 'L1', lead: { userId: 'u1', companyId: 'u1' }, estimateId: 'E1', signedPrice: { at: SIGNED, totalCents: 1000000 } }, deps(true));
  const sl = d1.store.get('leads/L1/activity/est-signed-E1-' + SIGNED);
  ok('the log gets one signed line per lock', sl && sl.event === 'signed' && sl.newCents === 1000000 && sl.type === 'estimate_change');
  const rs = read('functions/remote-signing.js');
  ok('called only once nobody still has to sign', /info\.docType === 'change_order' && !docPatch\.companySignOpen/.test(rs) && /meta\.type === 'change_order'\) await require\('\.\/change-order-signed'\)/.test(rs));

  console.log('\n4. The lock');
  let k = R.lockOf(est(), lead());
  ok('who and when', k && k.totalCents === 1000000 && /^Signed by Pat Sample on Oct 2, 2026\.$/.test(R.lockText(k)), k && R.lockText(k));
  ok('not signed: not locked', R.lockOf(est({ signedPrice: undefined }), lead()) === null && R.lockOf(null) === null);
  ok('e-sign status alone locks', !!R.lockOf(est({ signedPrice: undefined, signatureStatus: 'signed', signedAt: SIGNED })));
  const filed = { contractFiledAt: '2026-10-05T14:00:00Z' };
  ok('the contract ticked as signed locks the estimate the job runs on, not one made later', /^Marked signed for Pat/.test(R.lockText(R.lockOf(est({ signedPrice: undefined }), lead(null, filed)))) && R.lockOf(est({ signedPrice: undefined, createdAt: '2026-10-09T14:00:00Z' }), lead(null, filed)) === null && R.lockOf(est({ id: 'E2', signedPrice: undefined }), lead(null, filed)) === null);

  const B = screen({ 'estimates/E1': est({ id: undefined, addOnRow: { on: true } }), 'estimates/E3': est({ id: undefined, signedPrice: undefined }), 'leads/L1': lead([]) });
  const ER = B.w.NBDEstimateRecord;
  const refused = await ER.beforeSave('E1').then(() => null, (e) => e);
  ok('saving over a signed one is refused, whatever changed (the online add-on trap)', refused && refused.locked === true && /is signed/.test(refused.message));
  ok('an unsigned one saves, from a fresh read', (await ER.beforeSave('E3')).id === 'E3');
  B.w.getDoc = async () => { throw new Error('offline'); };
  const off = await ER.beforeSave('E3').then(() => null, (e) => e);
  ok('it cannot be checked: nothing is saved, and it says so', off && off.locked === true && /nothing was saved/.test(off.message));

  console.log('\n5. The change log');
  const rows = (list) => ({ rows: list.map((x) => ({ code: x[0], desc: x[0] + ' line', qty: x[1], rate: 10, cost: 4, margin: 6, total: x[1] * 10 })) });
  const v1 = Object.assign({ grandTotal: 1000 }, rows([['A', 10], ['B', 5], ['C', 1]])), v2 = Object.assign({ grandTotal: 1200, cogs: 400, marginPct: 30 }, rows([['A', 12], ['B', 5], ['D', 2]]));
  const c = R.changeOf({ id: 'E1', prev: v1, next: v2 });
  ok('old and new total, lines added, removed and re-counted', c.event === 'changed' && c.oldCents === 100000 && c.newCents === 120000 && c.added === 1 && c.addedNames[0] === 'D line' && c.removedNames[0] === 'C line' && c.changedNames[0] === 'A line', c);
  ok('no cost or margin in it', !/cost|cogs|margin|400|"4"/i.test(JSON.stringify(c)), c);
  ok('a save that changed nothing writes nothing', R.changeOf({ id: 'E1', prev: v1, next: v1 }) === null);
  ok('created and copied', R.changeOf({ id: 'E1', prev: null, next: v1 }).event === 'created' && R.changeOf({ id: 'E2', prev: null, next: v1, fromId: 'E1' }).event === 'copied');
  const many = R.changeOf({ id: 'E1', prev: v1, next: Object.assign({ grandTotal: 1 }, rows(Array.from({ length: 200 }, (_, i) => ['X' + i + 'y'.repeat(300), 1]))) });
  ok('size is capped', many.added === 200 && many.addedNames.length === 5 && JSON.stringify(many).length < 1200);
  const rules = read('firestore.rules'), at = rules.indexOf('function estimateChangeOk()'), rule = rules.slice(at, rules.indexOf('match /activity/{activityId}', at));
  const allowed = new Set(rule.slice(rule.indexOf('hasOnly(['), rule.indexOf('])')).split("'").filter((x, i) => i % 2));
  const S = screen({ 'leads/L1': lead([]) });
  await S.w.NBDEstimateRecord.afterSave({ id: 'E1', prev: Object.assign({ leadId: 'L1' }, v1), next: v2 });
  ok('the browser writes only keys the rule allows, with the server’s clock', S.added.length === 1 && Object.keys(S.added[0]).every((x) => allowed.has(x)) && S.added[0].source === 'rep' && S.added[0].userId === 'u1' && S.added[0].companyId === 'u1', S.added);
  ok('the rule names no cost or margin key', allowed.size === 18 && ![...allowed].some((x) => /cost|margin|cogs|profit/i.test(x)), [...allowed]);
  ok('…keeps the company, takes the server’s clock, and leaves the "signed" line to the server', /d\.get\('companyId', null\) == get\([\s\S]*/.test(rule) && /'copied', 'changed', 'sent'\]\s+&& d\.createdAt == request\.time/.test(rule));
  const hist = [c, many].map((x) => R.changeText(x)).join(' ');
  ok('in plain words', /^\$1,000\.00 to \$1,200\.00\. 1 line added \(D line\)\. 1 line removed \(C line\)\. 1 line new quantity \(A line\)/.test(hist), hist.slice(0, 200));

  console.log('\n6. What was approved = what is billed');
  const seed = (cos, inv) => Object.assign({ 'estimates/E1': est({ id: undefined }), 'leads/L1': lead(cos), 'leads/L1/jobs/j1': { title: 'Roof' },
    'supplements/S1': { parentEstimateId: 'E1', leadId: 'L1', userId: 'u1', companyId: 'u1', status: 'approved', supplementTotal: 800, version: 1, approvedBy: 'u1', approvedAt: { _ts: NOW }, approvalEvidence: { note: 'Letter on file' } } }, inv || {});
  const IP = require('../docs/pro/js/invoice-pipeline.js');
  const sheetFor = async (s) => { global.window = screen(s).w; const ctx = await IP.recordPaymentContext('L1'); return { ctx, sheet: R.approvedSheet(ctx, IP, ctx.totalsOpts) }; };
  const cos = [vent({ how: 'email' }), vent({ label: 'Skylight', cents: 40000, signed: false }), vent({ label: 'Less one vent', cents: -5000 })];
  const x = await sheetFor(seed(cos));
  ok('estimate, two approved change orders, one supplement, running total', x.sheet.rows.map((y) => y.kind).join() === 'estimate,change,change,supplement' && x.sheet.rows.map((y) => y.runningCents).join() === '1000000,1025000,1020000,1100000' && x.sheet.totalCents === 1100000, x.sheet);
  ok('each with its date and how', x.sheet.rows.every((y) => y.atMs > 0 && y.how) && x.sheet.rows[1].how === 'By email' && x.sheet.rows[2].how === 'Marked by hand', x.sheet.rows);
  ok('one that is not approved is listed apart, not counted', x.sheet.waiting.length === 1 && x.sheet.waiting[0].cents === 40000 && x.sheet.waiting[0].why === 'Not approved yet', x.sheet.waiting);
  ok('the invoice code asks for the same total', x.ctx.target.totalCents === x.sheet.totalCents, x.ctx.target);
  const noSup = Object.assign(seed(cos)); delete noSup['supplements/S1'];
  const y = await sheetFor(noSup), fin = D.decideFinalDraft({ leadId: 'L1', lead: lead(cos), est: Object.assign({}, est(), FIELDS), estimateId: 'E1', nowMs: NOW, invoices: [], jobs: ONE });
  ok('…and so does the server’s final draft', Math.round(fin.invoice.total * 100) === y.sheet.totalCents && y.sheet.totalCents === 1020000, [fin.invoice && fin.invoice.total, y.sheet.totalCents]);
  const moved = await sheetFor(Object.assign(noSup, { 'estimates/E1': est({ id: undefined, grandTotal: 13000, prices: { better: 13000 } }) }));
  ok('an estimate changed after signing still shows the signed price', moved.sheet.rows[0].cents === 1000000, moved.sheet.rows[0]);
  ok('nothing signed: no sheet', R.approvedSheet({ lead: lead([]), estimate: est({ signedPrice: undefined }), invoices: [], supplements: [], jobs: ONE }, IP, {}).rows.length === 0);

  console.log('\n7. Change orders on no invoice');
  const open = (o) => R.openChangeOrders(Object.assign({ lead: lead([vent()]), est: est(), invoices: [], jobs: ONE, papers: [] }, o || {}));
  ok('job done, approved, not billed: listed', open().length === 1 && open()[0].kind === 'bill' && open()[0].cents === 25000, open());
  ok('job under way with only a deposit bill: not yet', open({ lead: lead([vent()], { stage: 'install_in_progress' }), invoices: [{ id: 'd', status: 'paid', total: 5000, autoDraft: { kind: 'deposit_on_sign' } }] }).length === 0);
  const item = { description: 'Change order: Two extra vents', total: 250, changeOrder: true }, bill = (o) => Object.assign({ id: 'F', leadId: 'L1', status: 'sent', total: 10250, items: [item], createdAt: '2026-11-01T14:00:00Z' }, o || {});
  ok('a final bill without it: listed; with it: not', open({ lead: lead([vent()], { stage: 'install_in_progress' }), invoices: [bill({ items: [], total: 10000 })] }).length === 1 && open({ invoices: [bill()] }).length === 0);
  ok('that bill was voided: listed again', open({ invoices: [bill({ status: 'void' })] }).length === 1);
  const sp = (o) => Object.assign({ id: 'c9', type: 'change_order', status: 'signed', signedAt: '2026-10-20T15:00:00Z', changeOrder: f }, o || {});
  ok('a signed paper that is not on the job: listed', open({ lead: lead([]), papers: [sp()] })[0].kind === 'paper');
  ok('…its line is on the job: not twice', open({ lead: lead([vent({ docId: 'c9' })]), papers: [sp()], invoices: [bill()] }).length === 0);
  ok('…an approved line has that amount: asked, not guessed', open({ papers: [sp()], invoices: [bill()] })[0].kind === 'same');
  ok('the company’s own signature is still open: said so', open({ lead: lead([]), papers: [sp({ companySignOpen: true })] })[0].kind === 'sign');
  ok('a draft or sent paper is not listed', open({ lead: lead([]), papers: [sp({ status: 'sent' }), sp({ status: 'draft' })] }).length === 0);
  const T = screen({ 'leads/L1': lead([], { jobValue: 10000 }), 'leads/L1/documents/c9': sp({ id: undefined }) });
  const st = await T.w.NBDEstimateRecord.settle('L1', 'c9', 'add');
  ok('"Add it to the job" writes one approved line and the price', st.patch && T.store.get('leads/L1').jobValue === 10250 && T.store.get('leads/L1').changeOrders.length === 1, st);
  T.store.set('leads/L1/documents/c9', sp({ status: 'sent' }));
  ok('…never from a paper that is not signed', !(await T.w.NBDEstimateRecord.settle('L1', 'c9', 'add')).patch);

  console.log('\n8. Off by default');
  ok('with it off, marking a change order writes what it always wrote', !('how' in L.markChangeOrderSigned({ changeOrders: typed.changeOrders }, 0, String(LATER), '25000', NOW, undefined).patch.changeOrders[0]));
  ok('with the flag off the module does not start, even if its file is fetched', !screen({ off: true }).w.NBDEstimateRecord);
  const as = screen({}, ['approved-sheet.js']).w;
  const may = (c, uid) => { as._userClaims = c; as._user = uid === undefined ? { uid: 'u1' } : null; return as.NBDApprovedSheet.mayRead(); };
  ok('the approved sheet is for the owner and admins', may({}) && may({ role: 'admin', companyId: 'z' }) && may({ role: 'company_admin', companyId: 'z' }) && !may({ role: 'sales_rep', companyId: 'z' }) && !may({ role: 'viewer', companyId: 'u1' }) && !may({ companyId: 'z' }) && !may({}, null));
  const html = as.NBDApprovedSheet.sheetHtml(R.approvedSheet({ lead: lead([vent({ label: '<b>x</b>' })]), estimate: est(), invoices: [], supplements: [], jobs: ONE }, IP, {}));
  ok('names are escaped', html.includes('&lt;b&gt;') && !html.includes('<b>x'));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

// ── the real document generator: the row it saves on the customer ──
async function savedRow(type, data, on) {
  let row = null;
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const win = { _brand: () => ({ legalName: 'X Co', colors: {}, contact: {} }), _companyProfileLoaded: true, NBDFlags: { enabled: () => false }, NBDDocViewer: { open() {} }, showToast() {},
    db: {}, _user: { uid: 'u1' }, collection: (...a) => a, addDoc: async (c, d) => { if (c.indexOf('documents') !== -1) row = d; return { id: 'd1' }; } };
  win.window = win;
  if (on) win.NBDChangeOrderPaper = P;
  require('./lib/src-kit').loadInVm(['ky-insurance-law.js', 'doc-send-checks.js', 'estimate-config.js', 'deposit-rule.js', 'document-generator.js', 'document-generator-templates.js'].map((f) => 'docs/pro/js/' + f),
    { window: win, showToast() {}, document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el() },
      console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl, TextEncoder });
  await win.NBDDocGen.generate(type, Object.assign({ leadId: 'L1', homeownerName: 'Pat Sample', address: '1 Sample St, Milford, OH 45150', signers: [] }, data));
  await new Promise((r) => setTimeout(r, 20));
  return row;
}

// ── a browser with a fake database ──
function clone(d) { return d === undefined ? undefined : JSON.parse(JSON.stringify(d)); }
const dated = (d) => JSON.parse(JSON.stringify(d), (k, v) => (v && v._ts ? { toMillis: () => v._ts } : v));   // { _ts } reads back as a Firestore Timestamp
function screen(seed, extra) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)])), added = [];
  const docs = (q) => { const out = []; for (const [k, v] of store) { if (k.startsWith(q.col + '/') && k.split('/').length === q.col.split('/').length + 1 && q.ws.every((w) => v[w.f] === w.v)) out.push({ id: k.split('/').pop(), data: () => dated(v) }); } return out; };
  const w = {
    NBDFlags: { enabled: (n) => n === 'estimateRecord' && !(seed || {}).off }, db: {}, _db: {}, doc: (db, ...p) => ({ path: p.join('/') }), collection: (db, ...p) => ({ col: p.join('/'), ws: [] }), where: (f, op, v) => ({ f, v }), query: (c, ...ws) => ({ col: c.col, ws }),
    getDoc: async (x) => ({ exists: () => store.has(x.path), data: () => clone(store.get(x.path)) }),
    getDocs: async (q) => { const d = docs(q); return { docs: d, empty: !d.length, size: d.length, forEach: (f) => d.forEach(f) }; },
    updateDoc: async (x, p) => { store.set(x.path, Object.assign({}, store.get(x.path), clone(p))); },
    addDoc: async (c, d) => { added.push(clone(d)); return { id: 'new' }; }, serverTimestamp: () => 'T',
    NBDJurisdiction: require('../docs/pro/js/ky-insurance-law.js'), NBDDepositRule: require('../docs/pro/js/deposit-rule.js'), NBDCustomerEstimateRows: require('../docs/pro/js/customer-estimate-rows.js'),
    _auth: { currentUser: { uid: 'u1', getIdToken: async () => 't' } }, _user: { uid: 'u1', email: 'rep@example.com' }, _userClaims: {}, _leads: seed['leads/L1'] ? [clone(seed['leads/L1'])] : [], _estimates: [], showToast() {}, addEventListener() {},
  };
  const ctx = vm.createContext({ window: w, console: { warn() {}, log() {} }, document: { getElementById: () => null }, setTimeout, Date, JSON });
  ['change-order-paper.js', 'estimate-record-logic.js', 'estimate-record.js'].concat(extra || []).forEach((n) => vm.runInContext(read('docs/pro/js/' + n), ctx));
  return { w, store, added };
}

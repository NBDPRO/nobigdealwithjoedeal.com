/**
 * tests/portal-customer-view-2026-12-22.test.js
 *
 * What the customer sees in the homeowner portal (portal sweep, 2026-12-22).
 * Drives the REAL handlers in functions/portal.js over a fake Firestore +
 * Storage, and the REAL client code (docs/pro/js/portal.js string builders,
 * docs/pro/js/customer-documents.js) in a vm. Made-up data, no network.
 *
 *   1. Documents: the rep shares one, and only a kind meant for a customer
 *   2. The crew company on the Today card
 *   3. Refunds come off what the customer has paid
 *   4. Every unpaid invoice is shown
 *   5. Photos a teammate took
 *   6. The newest item is never the one dropped
 *   7. A customer in Trash, and an archived estimate
 *   8. The rep the page names
 *   9. The rep's preview link looks and does not act
 *   10. Who may answer the customer's message
 *   11. A second open estimate beside the signed one
 *
 * Harness from tests/portal-after-signing-2026-10-07.test.js.
 * Run: node tests/portal-customer-view-2026-12-22.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const Module = require('module');
const { Writable, PassThrough } = require('stream');

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));
async function flush(n) { for (let i = 0; i < (n || 20); i++) await tick(); }

// ── World + fake Firestore (where ==, orderBy and limit honoured; an unordered
//    read comes back in document-id order, as Firestore's does) ─────────────
let W = null;
function resetWorld(docs) { W = { docs: Object.assign({}, docs || {}), objects: {}, pushes: [], signed: [], spine: [], seq: 0, now: Date.now() }; }
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const Timestamp = {
  fromMillis: (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000), _ts: true }),
  fromDate: (d) => Timestamp.fromMillis(d.getTime()),
  now: () => Timestamp.fromMillis(Date.now()),
};
const FieldValue = {
  serverTimestamp: () => Timestamp.fromMillis(W.now),
  increment: (n) => ({ __inc: n }),
  arrayUnion: (...a) => ({ __union: a }),
  delete: () => ({ __del: true }),
};
function applyPatch(prev, v) {
  const out = Object.assign({}, prev || {});
  Object.keys(v).forEach((k) => {
    const x = v[k];
    if (x && typeof x === 'object' && '__inc' in x) out[k] = (Number(out[k]) || 0) + x.__inc;
    else if (x && typeof x === 'object' && x.__del) delete out[k];
    else out[k] = x;
  });
  return out;
}
function makeDb() {
  function snap(p) {
    const d = W.docs[p];
    return { exists: d != null, id: p.split('/').pop(), ref: docRef(p), data: () => (d == null ? undefined : Object.assign({}, d)) };
  }
  function docRef(p) {
    return {
      id: p.split('/').pop(), path: p,
      get: async () => snap(p),
      set: async (v, o) => { W.docs[p] = (o && o.merge) ? applyPatch(W.docs[p], v) : applyPatch({}, v); },
      create: async (v) => { if (W.docs[p]) { const e = new Error('already exists'); e.code = 6; throw e; } W.docs[p] = applyPatch({}, v); },
      update: async (v) => {
        if (W.docs[p] == null) { const e = new Error('NOT_FOUND: ' + p); e.code = 5; throw e; }
        W.docs[p] = applyPatch(W.docs[p], v);
      },
      delete: async () => { delete W.docs[p]; },
      collection: (n) => coll(p + '/' + n),
    };
  }
  function query(name, filters, order, cap) {
    const q = {
      where: (f, op, v) => query(name, filters.concat([[f, op, v]]), order, cap),
      orderBy: (f, dir) => query(name, filters, [f, dir], cap),
      limit: (n) => query(name, filters, order, n), select: () => q,
      get: async () => {
        const docs = Object.keys(W.docs)
          .filter((k) => k.startsWith(name + '/') && k.slice(name.length + 1).indexOf('/') === -1)
          .filter((k) => filters.every(([f, op, v]) => op !== '==' || (W.docs[k] || {})[f] === v))
          .sort().map(snap);
        if (order) {
          const ms = (d) => { const v = d.data()[order[0]]; return v && v.toMillis ? v.toMillis() : Number(v) || 0; };
          docs.sort((a, b) => (order[1] === 'desc' ? ms(b) - ms(a) : ms(a) - ms(b)));
        }
        if (cap) docs.length = Math.min(docs.length, cap);
        return { empty: !docs.length, size: docs.length, docs, forEach: (cb) => docs.forEach(cb) };
      },
    };
    return q;
  }
  function coll(name) {
    return Object.assign(query(name, []), {
      id: name.split('/').pop(), path: name,
      doc: (id) => docRef(name + '/' + (id || ('auto' + (++W.seq)))),
      add: async (v) => { const id = 'auto' + (++W.seq); W.docs[name + '/' + id] = applyPatch({}, v); return docRef(name + '/' + id); },
    });
  }
  return {
    doc: docRef, collection: coll,
    batch: () => {
      const ops = [];
      const b = {
        set: (r, v, o) => { ops.push(() => r.set(v, o)); return b; },
        update: (r, v) => { ops.push(() => r.update(v)); return b; },
        delete: (r) => { ops.push(() => r.delete()); return b; },
        commit: async () => { for (const op of ops) await op(); },
      };
      return b;
    },
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: (r) => r.get(),
        set: (r, v, o) => { writes.push(() => r.set(v, o)); return tx; },
        create: (r, v) => { writes.push(() => r.create(v)); return tx; },
        update: (r, v) => { writes.push(() => r.update(v)); return tx; },
        delete: (r) => { writes.push(() => r.delete()); return tx; },
      };
      const out = await fn(tx);
      for (const w of writes) await w();
      return out;
    },
  };
}
const DB = makeDb();

const bucket = {
  name: 'demo-bucket',
  file: (p) => ({
    name: p,
    getMetadata: async () => { const o = W.objects[p]; if (!o) { const e = new Error('No such object'); e.code = 404; throw e; } return [Object.assign({ size: String(o.body.length) }, o.meta)]; },
    download: async () => { const o = W.objects[p]; if (!o) { const e = new Error('No such object'); e.code = 404; throw e; } return [Buffer.from(o.body)]; },
    createReadStream: () => { const s = new PassThrough(); const o = W.objects[p]; setImmediate(() => s.end(Buffer.from(o ? o.body : ''))); return s; },
    getSignedUrl: async (o) => { W.signed.push({ path: p, expires: o && o.expires }); return ['https://storage.example.invalid/' + p]; },
    save: async (body, o) => { W.objects[p] = { body, meta: o || {} }; },
  }),
};

const logger = { info() {}, warn() {}, error() {}, debug() {}, log() {} };
const httpsStub = {
  onCall: (o, h) => (typeof o === 'function' ? o : h),
  onRequest: (o, h) => (typeof o === 'function' ? o : h),
  HttpsError,
};
const secret = (n) => ({ name: n, value: () => '' });
const vendorSpy = (name) => new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : vendorSpy(name + '.' + String(k))),
  apply: () => { throw new Error('vendor ' + name + ' must not be called'); },
  construct: () => vendorSpy(name),
});
const PKG_STUBS = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': { defineSecret: secret, defineString: secret, defineInt: (n) => ({ name: n, value: () => 0 }), defineBoolean: (n) => ({ name: n, value: () => false }) },
  'firebase-functions/v2/firestore': { onDocumentCreated: () => ({}), onDocumentWritten: () => ({}), onDocumentUpdated: () => ({}), onDocumentDeleted: () => ({}) },
  'firebase-functions/v2/scheduler': { onSchedule: () => ({}) },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp, FieldPath: { documentId: () => '__name__' } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  'firebase-admin/auth': { getAuth: () => ({}) },
  'firebase-admin/messaging': { getMessaging: () => vendorSpy('messaging') },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  'firebase-admin': { initializeApp: () => ({}), apps: [{}], firestore: Object.assign(() => DB, { FieldValue, Timestamp }) },
  stripe: vendorSpy('stripe'), twilio: vendorSpy('twilio'), resend: { Resend: vendorSpy('resend') },
};
const limiter = {
  enforceRateLimit: async () => ({ count: 1 }),
  httpRateLimit: async () => true,
  clientIp: () => '203.0.113.9', hashKey: (k) => String(k), provider: 'firestore', _upstashConfigured: false,
};
const pushStub = { sendCustomNotification: async (uid, title, body, data) => { W.pushes.push({ uid, title, body, data }); return { sent: 1 }; } };
let SPINE_ON = true;
const spineStub = {
  recordJobEvent: async (db, args) => { W.spine.push(args); return { moved: true, from: 'inspected', to: 'estimate_sent_cash', markerId: 'm' }; },
};
// The accept path's job-spine hand-off (a no-op here: the stage move is
// tested elsewhere). Set before deal-acceptance.js destructures it.
spineStub.spineAfterDealAccept = async () => ({ moved: false });
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: Object.assign({ rateLimitIpKey: (ip) => ip }, limiter),
  [fnPath('push-functions.js')]: pushStub,
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request === './job-spine' && parent && parent.filename && parent.filename.startsWith(FUNCTIONS)) {
    if (SPINE_ON) return spineStub;
    const e = new Error("Cannot find module './job-spine'"); e.code = 'MODULE_NOT_FOUND'; throw e;
  }
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* real load reports it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  return realLoad.apply(this, arguments);
};
global.fetch = async () => { throw new Error('no network in this suite'); };

const PORTAL = require(fnPath('portal.js'));
function mkRes() {
  const r = { statusCode: 200, headers: {}, body: undefined };
  r.set = (k, v) => { r.headers[k] = v; return r; };
  r.setHeader = r.set;
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = r.json;
  r.end = () => r;
  return r;
}
const mkReq = (body) => ({ method: 'POST', body, path: '/', headers: {}, ip: '203.0.113.9', get: () => undefined });
async function post(name, body) { const r = mkRes(); await PORTAL[name](mkReq(body), r); await flush(); return r; }

const DAY = 86400000;
const ago = (d) => Timestamp.fromMillis(Date.now() - d * DAY);
const TOK = 'PORTALTOKEN1234567890AB';
const OWNER = 'uOwner', REP = 'uRep', CO = 'coA';
const LEAD = 'leads/lead-1';
// A two-person company: the owner, and the rep whose customer this is.
function world(extra, leadOver, tokOver) {
  resetWorld(Object.assign({
    [LEAD]: Object.assign({ userId: REP, companyId: CO, firstName: 'Sam', lastName: 'Sample', address: '1 Test St, Cincinnati, OH 45202', stage: 'contract_signed' }, leadOver || {}),
    ['portal_tokens/' + TOK]: Object.assign({ leadId: 'lead-1', ownerUid: REP, companyId: CO, expiresAt: Timestamp.fromMillis(Date.now() + 30 * DAY), uses: 0, maxUses: 100 }, tokOver || {}),
    ['companies/' + CO]: { ownerId: OWNER },
    ['users/' + OWNER]: { displayName: 'Olive Owner', companyId: CO, phone: '5555550100' },
    ['users/' + REP]: { displayName: 'Riley Rep', companyId: CO, phone: '5555550101' },
  }, extra || {}));
}
const view = async () => (await post('getHomeownerPortalView', { token: TOK })).body;

(async () => {
  console.log('\n1. Documents: the rep shares one, and only a kind meant for a customer');
  {
    const P = require(fnPath('portal-doc-policy.js'));
    const docs = LEAD + '/documents/';
    const html = (type, over) => Object.assign({ type, typeName: type, filename: type + '.pdf', htmlPath: 'documents/' + REP + '/lead-1/' + type + '.html', createdAt: ago(3) }, over || {});
    const pdf = (id, over) => Object.assign({ type: 'application/pdf', typeName: 'Invoice', name: 'Invoice ' + id, source: 'nbd_invoice', pdfPath: 'documents/' + REP + '/lead-1/' + id + '.pdf', uploadedAt: ago(2) }, over || {});
    const share = { sharedWithHomeowner: true };
    world({
      [docs + 'contract']: html('contract', Object.assign({ typeName: 'Contract name', filename: 'Sam-2026-12-22.pdf' }, share)),
      [docs + 'warranty']: html('warranty_certificate', share),
      [docs + 'unshared']: html('proposal'),
      [docs + 'flagged']: html('proposal', { generated: true }),
      [docs + 'lien']: html('lien_waiver', share),
      [docs + 'carrier']: html('supplement_request', share),
      [docs + 'carrier2']: html('inspection_report', Object.assign({ templateId: 'supplement' }, share)),
      [docs + 'costs']: html('cost_sheet', share),
      [docs + 'untyped']: { htmlPath: 'documents/' + REP + '/lead-1/x.html', sharedWithHomeowner: true, createdAt: ago(1) },
      [docs + 'binned']: html('contract', { sharedWithHomeowner: true, deleted: true }),
      [docs + 'inv1']: pdf('inv1', share),
      [docs + 'inv2']: pdf('inv2'),
      [docs + 'other']: pdf('other', Object.assign({ source: 'something_else' }, share)),
      [docs + 'stray']: pdf('stray', Object.assign({ pdfPath: 'documents/' + REP + '/lead-2/secret.pdf' }, share)),
      [docs + 'stray2']: pdf('stray2', Object.assign({ pdfPath: 'documents/uStranger/lead-1/secret.pdf' }, share)),
      [docs + 'upload']: { name: 'Photo ID.pdf', type: 'application/pdf', url: 'https://files.example.invalid/a', source: 'dnd_upload', uploadedAt: ago(1), sharedWithHomeowner: true },
      [docs + 'upload2']: { name: 'Notes.pdf', type: 'application/pdf', url: 'https://files.example.invalid/b', source: 'dnd_upload', uploadedAt: ago(1) },
    });
    W.objects['documents/' + REP + '/lead-1/contract.html'] = { body: '<p>contract</p>' };
    const v = await view();
    const ids = v.documents.map((d) => d.id).sort();
    ok('the shared contract, warranty, invoice PDF and upload are listed; nothing else is', ids.join() === 'contract,inv1,upload,warranty', ids.join());
    const by = (id) => v.documents.find((d) => d.id === id) || {};
    ok('a generated document is listed by what it is, an upload by its file name', by('contract').name === 'Contract name' && by('upload').name === 'Photo ID.pdf', JSON.stringify(v.documents.map((d) => d.name)));
    ok('a shared generated document opens in the viewer', by('contract').viaHtml === true && by('contract').url === null);
    // J-127 item 5: the page's own address, checked on every load (portal-files.test covers the load).
    ok('a shared filed PDF opens at the page\'s own address, and no Storage link is made for it', by('inv1').url === '/portal-file/' + TOK + '/doc/inv1'
      && W.signed.length === 0, JSON.stringify([by('inv1').url, W.signed]));
    const open1 = await post('getPortalDocumentHtml', { token: TOK, docId: 'contract' });
    ok('…and its content is returned', open1.statusCode === 200 && open1.body.html === '<p>contract</p>', JSON.stringify(open1.body));
    for (const id of ['unshared', 'flagged', 'lien', 'carrier', 'carrier2', 'costs', 'untyped', 'binned']) {
      const r = await post('getPortalDocumentHtml', { token: TOK, docId: id });
      ok('opening "' + id + '" directly is refused', r.statusCode === 403 && !r.body.html, r.statusCode + '');
    }

    // The CRM's Share control: the same rule, and the real button markup + toggle.
    const CD = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-documents.js'), 'utf8');
    const els = {}; const clicks = []; const writes = [];
    const el = (id) => (els[id] = els[id] || { id, innerHTML: '', textContent: '', style: {} });
    const win = {
      document: { getElementById: el, addEventListener: (t, f) => { if (t === 'click') clicks.push(f); }, querySelectorAll: () => [], querySelector: () => null },
      console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, db: {}, _customerId: 'lead-1',
      collection: (...a) => ({ path: a.slice(1).join('/') }), doc: (...a) => ({ path: a.slice(1).join('/') }),
      query: (c) => c, where: () => null, getDocs: async (c) => DB.collection(c.path).get(),
      updateDoc: async (r, p) => { writes.push([r.path, p]); await DB.doc(r.path).update(p); }, addEventListener() {},
    };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(CD, win);
    delete W.docs[docs + 'costs'];   // not a real type
    await win.NBDCustomerDocs.load('lead-1');
    if (win.NBDCustomerDocs.render) win.NBDCustomerDocs.render();
    const btns = () => [...el('docList').innerHTML.matchAll(/data-doc-homeowner-share="([^"]+)"/g)].map((m) => m[1]).sort();
    ok('the Share button is on every document a customer may be given, and on no other', btns().join() === 'contract,flagged,inv1,inv2,stray,stray2,unshared,upload,upload2,warranty', btns().join());
    const press = async (id) => {
      const b = { getAttribute: () => id, disabled: false };
      const e = { target: { closest: (s) => (s === '[data-doc-homeowner-share]' ? b : null) }, preventDefault() {} };
      clicks.forEach((f) => f(e)); await flush(60);
    };
    await press('unshared');
    ok('pressing Share on a generated document shares it', writes.length === 1 && writes[0][0] === LEAD + '/documents/unshared' && writes[0][1].sharedWithHomeowner === true, JSON.stringify(writes));
    ok('…and it is then in the portal', (await view()).documents.some((d) => d.id === 'unshared'));
    await press('unshared');
    ok('…pressing again takes it back out', !(await view()).documents.some((d) => d.id === 'unshared'));

    // Both sides agree on every document type the CRM knows.
    const forms = require(path.join(ROOT, 'docs/pro/js/form-numbers.js')).list().map((f) => f.type).concat(['inspection_report', 'estimate', 'insurance', 'warranty', 'custom_template']);   // the last one: Template Builder pages
    ok('no made-up type on the server list', P.SHAREABLE_DOC_TYPES.every((t) => forms.includes(t)), P.SHAREABLE_DOC_TYPES.filter((t) => !forms.includes(t)).join());
    world(Object.assign({}, ...forms.map((t) => ({ [docs + t]: html(t) }))));
    await win.NBDCustomerDocs.load('lead-1');
    if (win.NBDCustomerDocs.render) win.NBDCustomerDocs.render();
    const differ = forms.filter((t) => btns().includes(t) !== P.isShareableKind({ type: t, htmlPath: 'x' }));
    ok('the CRM offers Share on exactly the types the server allows', differ.length === 0, differ.join());
  }

  console.log('\n2. The crew company on the Today card');
  {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    const crew = async (sub, leadOver) => {
      world({ ['companies/' + CO + '/subs/s1']: sub, 'companies/coB/subs/s1': { name: 'Other Company Roofing' } }, Object.assign({ stage: 'crew_scheduled', scheduledDate: today, subId: 's1' }, leadOver || {}));
      return (await view()).today;
    };
    ok('the sub on the job is named', (await crew({ name: 'Ridge Line Roofing', phone: '5555550199' })).crew === 'Ridge Line Roofing');
    ok('…without their phone', !JSON.stringify(await crew({ name: 'Ridge Line Roofing', phone: '5555550199' })).includes('5555550199'));
    const t = await crew({ name: 'Pat Person' });
    ok('a sub entered under a person\'s name is not shown', t && t.crew === null, JSON.stringify(t));
  }

  console.log('\n3. Refunds come off what the customer has paid');
  // An invoice for this job.
  const inv = (over) => Object.assign({ leadId: 'lead-1', companyId: CO, createdBy: REP, status: 'sent', total: 1000, amountPaid: 0, balanceDue: 1000, createdAt: ago(5) }, over || {});
  const PJS = fs.readFileSync(path.join(ROOT, 'docs/pro/js/portal.js'), 'utf8').replace(/\r\n/g, '\n');
  const lift = (names, globals) => {
    const parts = [/const esc = \(s\) => [\s\S]*?\);\n/, /const safeUrl = \(u\) => \{[\s\S]*?\n  \};/]
      .concat(names.map((n) => new RegExp('\\n  function ' + n + '\\([\\s\\S]*?\\n  \\}\\n'))).map((re) => { const m = re.exec(PJS); if (!m) throw new Error('not found: ' + re); return m[0]; });
    const sb = Object.assign({}, globals || {}); vm.createContext(sb);
    vm.runInContext(parts.join('\n') + '\nthis.fns = {' + names.join(',') + '};', sb);
    return sb.fns;
  };
  const text = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  {
    const pay = { amount: 1000, method: 'check', at: ago(4) };
    // The refund kept the balance closed (the owner's own Stripe ledger).
    world({ 'invoices/i1': inv({ status: 'paid', amountPaid: 1000, balanceDue: 0, payments: [pay], refundedTotal: 250,
      refunds: [{ amount: 250, stripeRef: 're_secret', status: 'succeeded', kind: 'refund', at: ago(1) }, { amount: 99, status: 'failed', at: ago(1) }] }) });
    let v = await view();
    ok('paid $1,000, refunded $250: $750 paid', v.paid.totalPaidCents === 75000, JSON.stringify(v.paid));
    ok('the refund is its own row; a refund that failed is not', v.paid.payments.length === 2 && v.paid.payments[1].refund === true && v.paid.payments[1].amountCents === 25000);
    ok('no processor id leaves the server', !JSON.stringify(v).includes('re_secret'));
    const card = text(lift(['paymentsCardHtml', 'paidSoFarCents', 'fmtCents', '_milestoneDateLabel']).paymentsCardHtml(v.paid));
    ok('the card reads $750.00 paid with −$250.00 · Refund', /\$750\.00 paid/.test(card) && /−\$250\.00 .*Refund/.test(card), card);
    // The refund went back into what is owed (a company on its own Stripe account).
    world({ 'invoices/i1': inv({ status: 'partial', amountPaid: 600, balanceDue: 400, payments: [pay], refundedTotal: 400, refundReopenedTotal: 400,
      refunds: [{ amount: 400, status: 'succeeded', kind: 'refund', reopens: true, at: ago(1) }] }) });
    v = await view();
    ok('a reopened refund: $600 paid, $400 due', v.paid.totalPaidCents === 60000 && v.balance.amountCents === 40000, JSON.stringify([v.paid.totalPaidCents, v.balance]));
  }

  console.log('\n4. Every unpaid invoice is shown');
  // The page's own card markup for a view: the invoice section of renderView, run as is.
  const balanceCards = (v) => {
    const a = PJS.indexOf('    // One pass per unpaid invoice'), b = PJS.indexOf('    // ── Payments (audit M3');
    const fns = lift(['balancePayActionHtml', 'fmtCents']);
    const sb = Object.assign({ view: v, parts: [], esc: (s) => String(s == null ? '' : s) }, fns); vm.createContext(sb);
    vm.runInContext(PJS.slice(a, b), sb);
    return sb.parts.map(text);
  };
  {
    const link = (cents, u) => ({ stripePaymentLink: 'https://buy.example.invalid/' + u, stripeChargeCents: cents, stripeChargeKind: 'balance', stripeChargePaidCents: 0 });
    world({
      'invoices/a1': inv(Object.assign({ invoiceNumber: 'T-1', total: 700, balanceDue: 700, createdAt: ago(9) }, link(70000, 'one'))),
      'invoices/a2': inv({ invoiceNumber: 'T-2', total: 300, balanceDue: 300, createdAt: ago(2) }),
      'invoices/a3': inv({ invoiceNumber: 'T-3', status: 'paid', amountPaid: 50, balanceDue: 0, total: 50, createdAt: ago(1) }),
      'invoices/a4': inv({ invoiceNumber: 'T-4', status: 'draft', createdAt: ago(1) }),
      'invoices/a5': inv({ invoiceNumber: 'T-5', companyId: 'coB', createdAt: ago(1) }),
    }, { stage: 'final_payment' });
    const v = await view();
    ok('both unpaid invoices are sent, newest first; paid, draft and another company\'s are not',
      [v.balance].concat(v.otherBalances).map((b) => b.invoiceNumber + ':' + b.amountCents).join() === 'T-2:30000,T-1:70000', JSON.stringify([v.balance, v.otherBalances]));
    const cards = balanceCards(v);
    ok('the page shows a card for each, the older one with its own Pay button', cards.length === 2 && /\$300\.00.*T-2/.test(cards[0]) && /\$700\.00.*T-1.*Pay/.test(cards[1]), cards.join(' | '));
    world({ 'invoices/a1': inv({ invoiceNumber: 'T-1', createdAt: ago(9) }), 'invoices/a2': inv({ invoiceNumber: 'T-2', awaitingCarrierNumbers: true, createdAt: ago(2) }) });
    const w = await view();
    ok('"Nothing is due yet" is never said beside an invoice that is due', w.balance.invoiceNumber === 'T-1' && w.otherBalances.length === 0 && balanceCards(w).length === 1, JSON.stringify([w.balance, w.otherBalances]));
    world({ 'invoices/a1': inv({ invoiceNumber: 'T-1' }) });
    const one = await view();
    ok('one invoice: one card, as before', one.balance.amountCents === 100000 && one.otherBalances.length === 0 && balanceCards(one).length === 1);
    world();
    ok('no invoice: none', balanceCards(await view()).length === 0);
  }

  console.log('\n5. Photos a teammate took');
  const photo = (over) => Object.assign({ leadId: 'lead-1', userId: REP, companyId: CO, sharedWithHomeowner: true, url: 'https://files.example.invalid/p', phase: 'After', notes: 'internal words', createdAt: ago(3) }, over || {});
  {
    world({
      'photos/mine': photo(),
      'photos/mate': photo({ userId: OWNER, createdAt: ago(1) }),
      'photos/mateOld': photo({ userId: OWNER, companyId: undefined, createdAt: ago(5) }),
      'photos/private': photo({ userId: OWNER, sharedWithHomeowner: false }),
      'photos/stranger': photo({ userId: 'uStranger', companyId: 'coB' }),
      'photos/stranger2': photo({ userId: 'uStranger', companyId: undefined }),
      'photos/theirs': photo({ userId: OWNER, source: 'homeowner', path: 'homeowner-uploads/' + OWNER + '/lead-1/1.jpg', url: 'https://files.example.invalid/dead', createdAt: ago(20) }),
      'photos/planted': photo({ source: 'homeowner', path: 'homeowner-uploads/uStranger/lead-1/1.jpg', createdAt: ago(21) }),
      'users/uStranger': { companyId: 'coB' },
    });
    const v = await view();
    ok('every teammate\'s shared photo shows, newest first; private and other companies\' do not', v.photos.map((p) => p.id).join() === 'mate,mine,mateOld,theirs,planted', v.photos.map((p) => p.id).join());
    ok('no note leaves with it', !JSON.stringify(v.photos).includes('internal words'));
    const url = (id) => v.photos.find((p) => p.id === id).url;
    ok('the customer\'s own upload keeps working after the lead changed hands', url('theirs') === '/portal-file/' + TOK + '/photo/theirs/f', url('theirs'));
    // The planted one gets an address that answers "not found" (portal-files.test), never a link to the object it names.
    ok('nothing outside that folder is signed, and no stored link leaves', !W.signed.some((s) => /uStranger/.test(s.path))
      && !/https?:\/\//.test(JSON.stringify(v.photos)), JSON.stringify([W.signed, v.photos.map((p) => p.url)]));
  }

  console.log('\n6. The newest item is never the one dropped');
  {
    // 60 of each, the newest with the last document id (an unordered read returns id order).
    const many = {};
    const id = (n) => String(n).padStart(3, '0');
    for (let n = 0; n < 60; n++) {
      const at = ago(100 - n);
      many['photos/p' + id(n)] = photo({ createdAt: at });
      many['estimates/e' + id(n)] = { leadId: 'lead-1', userId: REP, companyId: CO, sharedWithHomeowner: true, grandTotal: 1000 + n, createdAt: at };
      many['invoices/i' + id(n)] = n === 59 ? inv({ invoiceNumber: 'T-59', createdAt: at }) : inv({ status: 'paid', amountPaid: 1000, balanceDue: 0, createdAt: at });
      many['esign_envelopes/v' + id(n)] = { leadId: 'lead-1', ownerUid: REP, companyId: CO, status: 'completed', title: 'Doc ' + n, signedPath: 'esign/' + n + '.pdf', signedAt: at };
    }
    world(many, { stage: 'estimate_sent_cash' });
    const v = await view();
    ok('photos: the newest 50', v.photos.length === 50 && v.photos[0].id === 'p059' && !v.photos.some((p) => p.id === 'p009'), v.photos.length + ' ' + v.photos[0].id);
    ok('estimate: the newest shared one', v.estimate.id === 'e059', v.estimate && v.estimate.id);
    ok('invoice: the unpaid one is found', v.balance && v.balance.invoiceNumber === 'T-59');
    ok('signed paperwork: the newest 20', v.documents.length === 20 && v.documents[0].name === 'Doc 59', v.documents.length + '');
  }

  console.log('\n7. A customer in Trash, and an archived estimate');
  const est = (over) => Object.assign({ leadId: 'lead-1', userId: REP, companyId: CO, sharedWithHomeowner: true, grandTotal: 9000, rows: [{ desc: 'Roof', qty: '1', retailTotal: 9000, total: 9000 }], createdAt: ago(6) }, over || {});
  {
    const calls = {
      getHomeownerPortalView: {}, getPortalDocumentHtml: { docId: 'contract' }, getEstimateForView: { estimateId: 'e1' }, getPortalMessages: {},
      requestCallback: { slot: 'today' }, reportWarrantyClaim: { issueDescription: 'A leak' }, submitCustomerRating: { stars: 5 }, sendPortalMessage: { text: 'Hello' },
    };
    const seed = { 'estimates/e1': est(), [LEAD + '/documents/contract']: { type: 'contract', htmlPath: 'documents/' + REP + '/lead-1/c.html', sharedWithHomeowner: true } };
    for (const name of Object.keys(calls)) {
      world(seed, { deleted: true });
      const before = Object.keys(W.docs).length;
      const r = await post(name, Object.assign({ token: TOK }, calls[name]));
      ok(name + ': the link is closed and nothing is written', r.statusCode === 404 && r.body.code === 'project_missing' && Object.keys(W.docs).length === before, r.statusCode + ' ' + JSON.stringify(r.body));
    }
    world(seed, { deleted: false });
    ok('restored from Trash: the same link works again', (await post('getHomeownerPortalView', { token: TOK })).statusCode === 200);
    world({ 'estimates/e1': est({ deleted: true }), 'estimates/e0': est({ grandTotal: 5000, createdAt: ago(9) }) });
    ok('an archived estimate is off the page', (await view()).estimate.id === 'e0');
    ok('…and its own page is closed', (await post('getEstimateForView', { token: TOK, estimateId: 'e1' })).statusCode === 404);
    const SSR = require(fnPath('share-ssr.js'));
    const page = async () => {
      const r = mkRes(); r.type = () => r;
      const req = mkReq({}); req.method = 'GET'; req.path = '/share/' + TOK; req.url = req.path; req.originalUrl = req.path; req.params = {}; req.query = { token: TOK };
      await SSR[Object.keys(SSR).find((k) => typeof SSR[k] === 'function' && /share/i.test(k))](req, r); return r;
    };
    world({});
    const live = await page();
    world({}, { deleted: true });
    const gone = await page();
    ok('the link-preview card is closed too', /Sam|Riley/.test(live.body) && !/Sam|Riley/.test(gone.body) && gone.statusCode === 404, live.statusCode + ' ' + gone.statusCode);
  }

  console.log('\n8. The rep the page names');
  {
    const member = (over) => ({ ['companies/' + CO + '/members/riley@example.invalid']: Object.assign({ uid: REP, status: 'active', active: true }, over || {}) });
    world(member());
    let v = await view();
    ok('an active rep is named', v.rep.displayName === 'Riley Rep' && v.rep.phone === '5555550101');
    world(Object.assign({}, member({ status: 'deactivated', active: false }), { ['users/' + REP]: { displayName: 'Riley Rep', phone: '5555550101', calcomUsername: 'riley' } }), { repName: 'Riley Rep' });
    v = await view();
    ok('a deactivated rep is replaced by the company owner, everywhere on the page', v.rep.displayName === 'Olive Owner' && v.rep.phone === '5555550100' && v.bookingUrl === null && !/Riley|riley|5555550101/.test(JSON.stringify(v)), JSON.stringify(v.rep));
    world({}, { userId: OWNER, repName: 'Riley Rep' });
    v = await view();
    ok('a customer moved to somebody else: the link names the new rep', v.rep.displayName === 'Olive Owner' && !/Riley/.test(JSON.stringify(v)), JSON.stringify(v.rep));
    world(Object.assign({}, member({ status: 'deactivated' }), { ['companies/' + CO]: {} }), { repName: 'Riley Rep' });
    v = await view();
    ok('nobody to name: the neutral wording, no phone', v.rep.displayName === 'Your Rep' && v.rep.phone === null);
    world({ ['users/' + REP]: {} }, { repName: 'Riley R.' });
    ok('the name saved on the customer still stands in for the same rep', (await view()).rep.displayName === 'Riley R.');
  }

  console.log('\n9. The rep\'s preview link looks and does not act');
  {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const paid = { 'invoices/i1': inv({ status: 'paid', amountPaid: 1000, balanceDue: 0, payments: [{ amount: 1000, method: 'check', at: ago(1) }] }) };
    const acts = {
      sendPortalMessage: { text: 'Hello' }, requestCallback: { slot: 'today' }, reportWarrantyClaim: { issueDescription: 'A leak' },
      submitCustomerRating: { stars: 5 }, uploadHomeownerPhoto: { dataUrl: png },
    };
    for (const name of Object.keys(acts)) {
      const go = async (tokOver) => {
        world(paid, { stage: 'closed' }, tokOver);
        const before = Object.keys(W.docs).length;
        const r = await post(name, Object.assign({ token: TOK }, acts[name]));
        return { r, wrote: Object.keys(W.docs).length - before, lead: W.docs[LEAD] };
      };
      const p = await go({ purpose: 'preview' });
      ok(name + ' from a preview is refused and writes nothing', p.r.statusCode === 403 && p.r.body.code === 'preview_only' && p.wrote === 0 && !p.lead.customerRating, p.r.statusCode + ' ' + JSON.stringify(p.r.body) + ' ' + p.wrote);
      const c = await go();
      ok('…the customer\'s own link still works', c.r.statusCode === 200 && c.wrote > 0, c.r.statusCode + ' ' + JSON.stringify(c.r.body));
    }
    world({}, {}, { purpose: 'preview' });
    ok('the preview still opens the page', (await post('getHomeownerPortalView', { token: TOK })).statusCode === 200);
  }

  console.log('\n10. Who may answer the customer\'s message');
  {
    const reply = async (token, leadOver) => {
      world({}, leadOver);
      try { await PORTAL.replyToPortalMessage({ auth: { uid: token.uid, token }, data: { leadId: 'lead-1', text: 'On our way' }, rawRequest: { ip: '203.0.113.9', headers: {} } }); } catch (e) { return e.code || String(e); }
      const m = Object.keys(W.docs).filter((k) => k.startsWith(LEAD + '/portal_messages/')).map((k) => W.docs[k]);
      return m.length === 1 && m[0].source === 'rep' && m[0].companyId === CO && m[0].ownerUid === REP ? 'sent' : 'bad ' + JSON.stringify(m);
    };
    ok('the customer\'s own rep', await reply({ uid: REP, role: 'sales_rep', companyId: CO }) === 'sent');
    ok('the company admin', await reply({ uid: OWNER, role: 'company_admin', companyId: CO }) === 'sent');
    ok('a manager of the company', await reply({ uid: 'uMgr', role: 'manager', companyId: CO }) === 'sent');
    ok('not another rep of the company', await reply({ uid: 'uRep2', role: 'sales_rep', companyId: CO }) === 'permission-denied');
    ok('not an admin of another company', await reply({ uid: 'uX', role: 'company_admin', companyId: 'coB' }) === 'permission-denied');
    ok('not an admin when the customer carries no company', await reply({ uid: OWNER, role: 'company_admin', companyId: CO }, { companyId: undefined }) === 'permission-denied');
    ok('not a viewer', await reply({ uid: REP, role: 'viewer', companyId: CO }) === 'permission-denied');
  }

  console.log('\n11. A second open estimate beside the signed one');
  {
    const signed = est({ signatureStatus: 'signed', signedAt: ago(5), createdAt: ago(8), signedPrice: { fields: { grandTotal: 9000 }, totalCents: 900000, at: Date.now() - 5 * DAY } });
    const env = { leadId: 'lead-1', ownerUid: REP, companyId: CO, status: 'sent', signers: [{ id: 'signer' }] };
    const seed = {
      'estimates/roof': signed,
      'estimates/gutters': est({ grandTotal: 2300, createdAt: ago(2), sharedAt: ago(2), internalNotes: 'secret words', rows: [{ desc: 'Gutters', qty: '1', cost: 777, retailTotal: 2300, total: 2300 }] }),
      'estimates/siding': est({ grandTotal: 4000, rows: [{ desc: 'Vinyl siding', qty: '1', retailTotal: 4000, total: 4000 }], createdAt: ago(1), signatureStatus: 'sent', signatureProvider: 'nbd-esign', signatureEnvelopeId: 'env-siding' }),
      'esign_envelopes/env-siding': env,
      'esign_tokens/SIGNTOKEN12345': { envelopeId: 'env-siding', status: 'pending', signerId: 'signer', expiresAt: Timestamp.fromMillis(Date.now() + DAY) },
      'estimates/optionB': est({ grandTotal: 11000, createdAt: ago(7), sharedAt: ago(7) }),
      'estimates/draft': est({ grandTotal: 1, createdAt: ago(1), sharedWithHomeowner: false }),
      'estimates/binned': est({ createdAt: ago(1), deleted: true }),
      'estimates/no': est({ createdAt: ago(1), signatureStatus: 'declined' }),
      'estimates/elsewhere': est({ createdAt: ago(1), companyId: 'coB', userId: 'uX' }),
    };
    const sent = { 'estimates/siding': seed['estimates/siding'] };
    delete seed['estimates/siding'];
    world(seed);
    let v = await view();
    ok('the signed estimate keeps the card and the add-on shows beside it; an unchosen option, a draft, an archived, a declined and another company\'s do not',
      v.estimate.id === 'roof' && v.otherEstimates.map((o) => o.id + ':' + o.grandTotal).join() === 'gutters:2300', JSON.stringify(v.otherEstimates));
    const gutters = v.otherEstimates[0];
    ok('no note or cost leaves with it', !/secret words|[:,\[]"?777\b/.test(JSON.stringify(v)));
    world(Object.assign({}, seed, sent));
    v = await view();
    ok('with a second one out for signature, that is the card and the signed one stays in view', v.estimate.id === 'siding' && /t=SIGNTOKEN12345$/.test(v.estimate.signUrl || '')
      && v.otherEstimates.map((o) => o.id + ':' + o.signatureStatus + ':' + o.grandTotal).join() === 'gutters:none:2300,roof:signed:9000', JSON.stringify(v.otherEstimates));
    // Two out for signature: the older one is beside, with its own link.
    world(Object.assign({}, seed, { 'estimates/siding': Object.assign({}, sent['estimates/siding'], { createdAt: ago(4) }), 'estimates/late': est({ createdAt: ago(1), signatureStatus: 'sent', separateWork: true }) }));
    v = await view();
    const siding = v.otherEstimates.find((o) => o.id === 'siding');
    ok('a second one out for signature carries its own signing link', v.estimate.id === 'late' && /t=SIGNTOKEN12345$/.test((siding || {}).signUrl || ''), JSON.stringify(v.otherEstimates));
    const PJSsign = /const signLink = \(u\) => \{[\s\S]*?\n  \};/.exec(PJS)[0];
    const sb = { getToken: () => TOK, encodeURIComponent, URL, location: { origin: 'https://nobigdealwithjoedeal.com' } }; vm.createContext(sb);
    vm.runInContext([/const esc = \(s\) => [\s\S]*?\);\n/, /const safeUrl = \(u\) => \{[\s\S]*?\n  \};/].map((re) => re.exec(PJS)[0]).join('\n') + PJSsign
      + ['fmtMoney', 'signaturePill', '_estimateScopeHref', 'nextStepHtml', 'otherEstimateCardHtml'].map((n) => new RegExp('\\n  function ' + n + '\\([\\s\\S]*?\\n  \\}\\n').exec(PJS)[0]).join('\n')
      + '\nthis.card = otherEstimateCardHtml;', sb);
    const c = [siding, gutters].map((o) => sb.card(o));
    ok('the cards: total, status, scope link, and Sign only where it waits on them', /4,000/.test(c[0]) && /Awaiting signature/.test(text(c[0])) && /t=SIGNTOKEN12345/.test(c[0])
      && /2,300/.test(c[1]) && /Sent to you/.test(text(c[1])) && !/sign →/.test(text(c[1])) && /estimateId=gutters/.test(c[1]), c.map(text).join(' | '));
    ok('that scope page opens', (await post('getEstimateForView', { token: TOK, estimateId: 'gutters' })).statusCode === 200);
    world(Object.assign({}, seed, { 'estimates/siding': Object.assign({}, sent['estimates/siding'], { createdAt: ago(4) }), 'estimates/late': est({ createdAt: ago(1), signatureStatus: 'sent', separateWork: true }) }), {}, { purpose: 'preview' });
    ok('a preview carries no signing link', (v = await view()).otherEstimates.length === 3 && v.otherEstimates.every((o) => o.signUrl === null));
    world({ 'estimates/a': est({ createdAt: ago(3) }), 'estimates/b': est({ createdAt: ago(1) }) });
    v = await view();
    ok('nothing signed yet: one card, the newest, as before', v.estimate.id === 'b' && v.otherEstimates.length === 0);
  }

  console.log('\n12. A Quick Quote on the customer page states the payment terms its PDF prints (J-075)');
  {
    const QQ = require(fnPath('quick-quote-logic.js'));
    const NBD = QQ.NBD_OWNER_UID;
    const page = async (dollars, lead, company, profile, typed, job) => {
      const rec = QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'New roof', price: String(dollars) }], lead, termsText: typed }), {});
      world(Object.assign({ 'estimates/q': Object.assign(rec, { userId: REP, companyId: company, leadId: 'lead-1', sharedWithHomeowner: true, createdAt: ago(1) }) },
        profile ? { ['companyProfile/' + company]: profile } : {}, job ? { 'leads/lead-1/jobs/j2': job } : {}), Object.assign({ companyId: company, stage: 'new' }, lead), { companyId: company });
      return ((await post('getEstimateForView', { token: TOK, estimateId: 'q' })).body.estimate || {}).quote || {};
    };
    {
      // One quote number everywhere (J-135 A11): on the page before signing and after it.
      const rec = Object.assign(QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'Gutters', price: '1350' }], number: 'NBD-0000-Q261230-X7K2' }), {}), { userId: REP, companyId: NBD, leadId: 'lead-1', sharedWithHomeowner: true, createdAt: ago(1) });
      const numberOn = async (over) => { world({ 'estimates/q': Object.assign({}, rec, over) }, { companyId: NBD, stage: 'new' }, { companyId: NBD }); return ((await post('getEstimateForView', { token: TOK, estimateId: 'q' })).body.estimate || {}).number; };
      const signed = { signedAt: ago(1), signedPrice: { at: ago(1), grandTotal: 1350, lineItems: rec.lineItems } };
      ok('the page says the quote number, unsigned and signed', (await numberOn({})) === 'NBD-0000-Q261230-X7K2' && (await numberOn(signed)) === 'NBD-0000-Q261230-X7K2', [await numberOn({}), await numberOn(signed)]);
    }
    const OH = { address: '1 Test St, Cincinnati, OH 45202', state: 'OH' };
    let q = await page(30000, OH, NBD);
    ok('NBD, Ohio, over $25,000: the 10% deposit, not half', /10% deposit \(\$3,000\.00\)/.test(q.terms) && !/50%/.test(q.terms), q.terms);
    q = await page(10000, OH, NBD);
    ok('NBD, Ohio, $10,000: half, with the card fee line', /50% deposit \(\$5,000\.00\)/.test(q.terms) && /3% card processing fee/.test(q.cardFeeNote), JSON.stringify(q));
    q = await page(10000, OH, CO);
    ok('another company with no deposit rule: no deposit and no NBD card fee', /in full/.test(q.terms) && !/deposit/i.test(q.terms) && !q.cardFeeNote, JSON.stringify(q));
    q = await page(10000, OH, CO, { businessRules: { deposit: { depositPct: 25 } } });
    ok('another company\'s own deposit rule', /25% deposit \(\$2,500\.00\)/.test(q.terms) && !q.cardFeeNote, JSON.stringify(q));
    q = await page(10000, { address: '1 Test St, Covington, KY 41011', state: 'KY', claimNumber: 'X1', jobType: 'insurance' }, NBD);
    ok('Kentucky insurance: nothing due at signing, no card fee', /Nothing is due at signing/.test(q.terms) && !q.cardFeeNote, JSON.stringify(q));
    const TYPED = 'Half to order the shingles, the rest the day we finish.';
    q = await page(25000, OH, NBD, null, TYPED);
    ok('terms typed on the quote show as typed', q.terms === TYPED, q.terms);
    // Was shown as typed until 2026-12-30: half, on a job where Ohio allows 10%.
    q = await page(30000, OH, NBD, null, TYPED);
    ok('…except in Ohio over $25,000, where the 10% terms stay', /^10% deposit \(\$3,000\.00\)/.test(q.terms) && !/shingles/.test(q.terms), q.terms);
    q = await page(10000, { address: '1 Test St, Covington, KY 41011', state: 'KY', claimNumber: 'X1', jobType: 'insurance' }, NBD, null, TYPED);
    ok('…except on a Kentucky insurance job, which keeps the required wording', /Nothing is due at signing/.test(q.terms) && !/shingles/.test(q.terms), q.terms);
    q = await page(10000, OH, NBD, null, TYPED, { title: 'Roof', jobType: 'insurance', stage: 'new' });
    ok('a cash customer with an insurance job: the agreement\'s schedule, not the cash deposit', /^50% of the contract price \(\$5,000\.00\) is due before work begins/.test(q.terms) && !/deposit/i.test(q.terms), q.terms);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log(fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

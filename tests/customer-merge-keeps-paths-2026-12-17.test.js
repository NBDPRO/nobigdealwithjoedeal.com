/**
 * customer-merge-keeps-paths-2026-12-17.test.js
 *
 * Joe (2026-12-16): when duplicate customers are merged, the generated
 * documents, outstanding review links, signing links and in-flight e-sign
 * envelopes of the duplicate must KEEP WORKING on the kept customer.
 *
 * The bug (sweep finding 13): the merge copies a documents row or re-points a
 * report_share_tokens / doc_sign_tokens / esign_envelopes row to the kept
 * customer, but the Storage path inside it still names the duplicate
 * (documents/<uid>/<dupId>/..., esign/<uid>/<dupId>/...), and every path check
 * compared that path to the row's NEW lead id. So View said "Document path is
 * not readable", Send for review failed, a homeowner's review link and signing
 * link went dead, and a signer's e-sign envelope would not load.
 *
 * The fix: the merge stamps the ORIGINAL path owner (pathLeadId) on those rows
 * (an earlier stamp is never overwritten, so A -> B -> C keeps pointing at A),
 * and the path checks accept the lead's own id OR that owner. A row in a
 * client-writable collection (a documents row) is believed only when the
 * merge trail the server wrote (customer_merges) agrees.
 *
 * This suite runs the REAL handlers (handleMergeCustomers, getDocumentHtml,
 * getDocumentPdfUrl, getEsignEnvelope, getEsignEnvelopeForOwner, getSignDocument,
 * createSignRequest, createEstimateReviewLink, getSharedReport, serveSecureDoc,
 * getPortalDocumentHtml, handleInPersonSignature, attestWetSigned, and for the
 * two repairs after review: docLinkPing and the Secure Document Link's viewer
 * page for a duplicate and a kept customer owned by DIFFERENT reps of one
 * company, and onLeadDeleted for a duplicate removed from Trash) against an
 * in-memory Firestore and Storage, with invented data only.
 *
 * It also pins the merge's own back-link, which this fix leaves alone and the repeat-request alias follow
 * (PR #3508) reads: the keeper's mergedLeadIds lists the duplicate, the duplicate's mergedInto names the
 * keeper, and customer_merges holds one row per merge (companyId, keepId, dupId), for a single merge and
 * for a chain A -> B -> C (each keeper lists its own direct duplicate).
 *
 * Repair round 3b (2026-12-17): 13 removes BOTH ends of a merge from Trash in either order and through chains (the files go
 * once no customer holds them, never before, never another company's, never a customer that still exists); 14 a four-customer
 * chain; 15 the e-sign signer and the homeowner signing a merged item; 16 a ".." inside a file name versus as a segment; 17 the
 * orphan sweep script's classifier on fakes.
 *
 * Review round 5 (2026-12-17): 22 the kept customer's id created again by another company (and a trail that loops) does not hold the
 * duplicate's files; 23 a moved review or secure link is judged on its path as well as its folder, and a stamp that is not a lead id
 * names nobody; 24 the sweep script lists merged-away folders that no customer holds any more (a report line, never a deletion).
 *
 * Joe (2026-12-20, "fix all three"): 26 the three cross-rep leftovers. The duplicate was rep B's and the kept customer is the owner's: Send for review on a PDF rep B
 * uploaded (docs/<repB>/<dup>_*.pdf), certifying a paper copy rep B uploaded, and the "viewed" alert of a review, signing or portal link the merge moved now work, only
 * while the folder's uid / the link's company is somebody in the kept customer's company, and fail closed for everything else (both delete orders, a two-hop chain).
 *
 * Joe (2026-12-20, real signing links): 27 the rows are minted by the real code (createSignRequest, createEstimateReviewLink, createEsignEnvelope / saveEsignFields /
 * sendEsignEnvelope, writePortalToken), so a signing link carries only ownerUid + mintedBy and a legacy portal link or envelope carries companyId null. The merge moves
 * a row that names no company and no user only when its leadId is the duplicate AND its ownerUid is proven in the duplicate's company (the lead's owner, the company id,
 * or a users record of that company); another company's rows, a ghost owner, a self-claimed stamp and a freed-and-recreated lead id stay put; an unreadable users
 * record stops the merge before any write. (seedLead and 15b now write the signing link the way the real mint does; they used to stamp a companyId and hid this.)
 *
 * Review of that fix (2026-12-20): 28 the homeowner SIGNS a moved real signing link (real createSignRequest, real submitSignature, a contract with a Notice of Right to Cancel).
 * The "Document signed" bell, the unsaved-signature and unstamped-record timeline rows and the cancel-by stamp go to the KEPT customer's owner and lead, not to the rep whose
 * uid the link carries; the kept customer's own contract link is retired; both directions, a chain, the duplicate removed from Trash first; and the cases that keep the old
 * behaviour (no trail row, another company's trail row, an unreadable trail, an unreadable lead, the kept id now another company's).
 *
 * Third review (2026-12-20): 29 a moved REAL e-sign envelope (createEsignEnvelope / saveEsignFields / sendEsignEnvelope): the signer completes it, declines it or lets its link expire, and the
 * bell and the cancel-by stamp go to the KEPT customer's owner (esign-io.js notifyRep, path-owner.js keptCustomerOwner), both directions, a chain, an envelope with no company, and the fail-closed cases;
 * 30 a moved portal link's gallery also shows the kept customer's own shared photos (getHomeownerPortalView), and only on a stamp the company or the merge trail vouches for.
 *
 * Joe (2026-12-20, round 7b: "Move everything that rep created, same owner proof"): 32 the rows the OTHER rep made under his own uid with no company stamp (photos from the
 * dashboard quick upload, communications call and note rows, top-level timeline notes, retired top-level tasks, older estimates, sms_log / email_log rows whose sender field is `uid`) move with the merge when
 * their creator is somebody in the KEPT customer's company; another company's user, a ghost uid, a user who left, a row with no creator, a row naming another company, a stamp written
 * in the row, a job_events marker (no owner at all) and another customer's rows stay, byte for byte, and are counted. Only leadId / mergedFromLeadId / jobId are written (no companyId
 * or userId, no Storage object); a failure moving them never fails the merge and the repair (functions/customer-merge-leftovers.js repairCompany, scripts/repair-merge-leftovers.js)
 * finishes it from the customer_merges trail, never from a lead's own mergedInto; paging, batches of 400 and the 50-uid / 2,000-row caps.
 *
 * Run: node tests/customer-merge-keeps-paths-2026-12-17.test.js
 */
'use strict';

const path = require('path');
const http = require('http');
const Module = require('module');
const { Readable } = require('stream');

const FN = path.join(__dirname, '..', 'functions');
// createSignRequest reads these two settings when it mails a link; there is no mailbox here.
process.env.RESEND_API_KEY = 'test-only';
process.env.EMAIL_FROM = 'noreply@example.test';

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

// ── in-memory Firestore + Storage ───────────────────────────────────────────
const store = new Map();
const objects = new Map(); // Storage: path -> { body, type }
const put = (p, d) => store.set(p, JSON.parse(JSON.stringify(d)));
const putFile = (p, body, type) => objects.set(p, { body: Buffer.from(body), type: type || 'text/html' });

// Every doc is "created and last written" a second after the epoch: long before any delete event, as the
// lead-delete sweep needs (it keeps rows newer than the delete).
const OLD = { seconds: 1, nanoseconds: 0 };
class Snap {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this._d = data; this.createTime = OLD; this.updateTime = OLD; }
  data() { return this._d === undefined ? undefined : JSON.parse(JSON.stringify(this._d)); }
}
// The names directly under a path, for listCollections() / listDocuments().
const childNames = (prefix) => { const out = new Set(); for (const p of store.keys()) if (p.startsWith(prefix + '/')) out.add(p.slice(prefix.length + 1).split('/')[0]); return [...out]; };
// FieldValue.arrayUnion(x) is a marker the write resolves against the stored array: add x unless it is already there.
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const resolveFields = (cur, d) => {
  const out = {};
  Object.keys(d).forEach((k) => {
    const v = d[k];
    if (v && Array.isArray(v.__arrayUnion)) {
      const have = Array.isArray(cur[k]) ? cur[k] : [];
      out[k] = have.concat(v.__arrayUnion.filter((x) => !have.some((y) => sameValue(x, y))));
    } else out[k] = v;
  });
  return out;
};
class Ref {
  constructor(p) { this.path = p; this.id = p.split('/').pop(); }
  collection(n) { return new Col(this.path + '/' + n); }
  async get() { if (this.path.startsWith('users/')) userReads++; if (failReadPaths.has(this.path)) throw new Error('unreadable'); if (failUserRead && this.path.startsWith('users/')) throw new Error('users unreadable'); if (failLeadReadWhenBurned && this.path === 'leads/keepL' && (store.get('doc_sign_tokens/' + failLeadReadWhenBurned) || {}).status === 'signed') throw new Error('lead unreadable'); if (failLeadReadWhenCompleted && this.path === 'leads/keepL' && (store.get('esign_envelopes/' + failLeadReadWhenCompleted) || {}).status === 'completed') throw new Error('lead unreadable'); return new Snap(this, store.get(this.path)); }
  set(d, o) { if (failSetPath && this.path === failSetPath) return Promise.reject(new Error('write unavailable')); const cur = store.get(this.path) || {}; store.set(this.path, o && (o.merge || o.mergeFields) ? Object.assign(cur, resolveFields(cur, d)) : resolveFields({}, d)); return Promise.resolve(); }
  update(d) { if (failUpdatePaths.has(this.path)) return Promise.reject(new Error('write unavailable')); const cur = store.get(this.path); if (!cur) return Promise.reject(new Error('nodoc ' + this.path)); Object.assign(cur, resolveFields(cur, d)); return Promise.resolve(); }
  delete() { store.delete(this.path); return Promise.resolve(); }
  create(d) { if (store.has(this.path)) { const e = new Error('6 ALREADY_EXISTS'); e.code = 6; return Promise.reject(e); } store.set(this.path, resolveFields({}, d)); return Promise.resolve(); }   // section 33: the Agent inbox row is written once
  async listCollections() { return childNames(this.path).map((n) => new Col(this.path + '/' + n)); }
}
let failTrailRead = false; // the merge trail cannot be read (one case below)
let trailReadCount = 0;    // how many merge-trail queries ran (31 pins that an ordinary link costs none)
const authClaims = {};     // uid -> custom claims, what firebase-admin/auth getUser answers (the homeowner photo's tenant key reads one)
let failUserRead = false;  // users/{uid} cannot be read (one case below)
let failScanOf = null;      // a collection whose leftover scan (a 400-row page: customer-merge-leftovers.js PAGE) cannot be read (section 32)
const failUpdatePaths = new Set(); // a direct update() of exactly one of these paths fails, and so does a batch that holds it (section 32)
const failReadPaths = new Set();   // a get() of exactly one of these paths fails (section 33: one rep's users record, one lead)
let userReads = 0;         // how many users/{uid} documents were read (section 32 pins that a merge looks at a bounded number)
const batchSizes = [];     // the number of writes in each batch that committed (section 32 pins Firestore's 500 cap)
let failSetPath = null;    // a direct set() on exactly this path fails (the signed-document stamp, one case below)
let failBatch = false;     // every batch commit fails (the flag-and-bell write, one case below)
let failStoragePath = null; // a Storage save of exactly this object fails (the signed copy, one case below)
let failLeadReadWhenBurned = null; // a signing-link id: once that link reads signed, leads/keepL cannot be read (one case below)
let failLeadReadWhenCompleted = null; // an e-sign envelope id: once it reads completed, leads/keepL cannot be read (one case below)
let trailReadsLeft = null; // a number: that many merge-trail reads work, the next ones fail (one case below)
class Q {
  constructor(col, filters, lim, after) { this.col = col; this.filters = filters; this.lim = lim; this.after = after || null; }
  where(f, op, v) { return new Q(this.col, this.filters.concat([[f, v, op]]), this.lim, this.after); }
  limit(n) { return new Q(this.col, this.filters, n, this.after); }
  startAfter(snap) { return new Q(this.col, this.filters, this.lim, snap && snap.ref ? snap.ref.path : null); }   // the page after this doc, in the order the query lists (section 32)
  select() { return this; }
  async get() {
    if (failScanOf && this.col.path === failScanOf && this.lim === 400) throw new Error('query unavailable');
    if (this.col.path === 'customer_merges') {
      trailReadCount++;
      if (failTrailRead || trailReadsLeft === 0) throw new Error('trail unreadable');
      if (trailReadsLeft !== null) trailReadsLeft--;
    }
    const prefix = this.col.path + '/'; const docs = []; let past = !this.after;
    for (const [p, d] of store) {
      if (!p.startsWith(prefix) || p.slice(prefix.length).includes('/')) continue;
      if (!past) { if (p === this.after) past = true; continue; }
      if (this.filters.every(([f, v, op]) => (op === '<=' ? typeof d[f] === 'number' && d[f] <= v : d[f] === v))) docs.push(new Snap(new Ref(p), d));   // '<=' is the follow-up sweep's due-time range (section 33)
    }
    const out = docs.slice(0, this.lim || 1e9);
    return { docs: out, size: out.length, empty: !out.length, forEach: (fn) => out.forEach(fn) };   // forEach: the fresh-link mint walks the old tokens of a deal (section 33)
  }
}
class Col extends Q {
  constructor(p) { super({ path: p }, [], 0); this.path = p; this.col = this; this.id = p.split('/').pop(); }
  doc(id) { return new Ref(this.path + '/' + (id || ('auto' + Math.random().toString(36).slice(2, 8)))); }
  async add(d) { const r = this.doc(); await r.set(d); return r; }
  async listDocuments() { return childNames(this.path).map((n) => new Ref(this.path + '/' + n)); }
}
// collectionGroup(name): every doc whose parent collection is `name`, with the == and < filters the retention cron uses.
class GroupQ {
  constructor(name, filters) { this.name = name; this.filters = filters; }
  where(f, op, v) { return new GroupQ(this.name, this.filters.concat([[f, op, v]])); }
  orderBy() { return this; }
  limit() { return this; }
  startAfter() { return this; }
  async get() {
    const docs = [];
    for (const [p, d] of store) {
      const segs = p.split('/');
      if (segs.length < 2 || segs[segs.length - 2] !== this.name) continue;
      const hit = this.filters.every(([f, op, v]) => (op === '==' ? d[f] === v : Number(d[f]) < (v && v.toMillis ? v.toMillis() : v)));
      if (hit) docs.push(new Snap(new Ref(p), d));
    }
    return { docs, size: docs.length, empty: !docs.length };
  }
}
const db = {
  collection: (n) => new Col(n), doc: (p) => new Ref(p), collectionGroup: (n) => new GroupQ(n, []),
  batch() { const ops = []; const paths = []; return { set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => { paths.push(r.path); ops.push(() => r.update(d)); }, delete: (r) => ops.push(() => r.delete()), commit: async () => { if (failBatch || paths.some((p) => failUpdatePaths.has(p))) throw new Error('batch unavailable'); batchSizes.push(ops.length); ops.forEach((f) => f()); } }; },
  async runTransaction(fn) { return fn({ get: (r) => r.get(), update: (r, d) => r.update(d), set: (r, d, o) => r.set(d, o) }); },
};
const FV = {
  serverTimestamp: () => 'TS', arrayUnion: (...xs) => ({ __arrayUnion: xs }), increment: (n) => n, delete: () => null,
};
const missing = () => { const e = new Error('No such object'); e.code = 404; return e; };
const storage = {
  bucket: () => ({
    // The lead-delete sweep lists a folder, then deletes each object.
    getFiles: async (o) => [[...objects.keys()].filter((p) => p.startsWith((o && o.prefix) || '')).map((p) => ({
      name: p, metadata: {}, delete: async () => { objects.delete(p); },
    }))],
    file: (p) => ({
      delete: async () => { objects.delete(p); },
      exists: async () => [objects.has(p)],
      getMetadata: async () => { if (!objects.has(p)) throw missing(); const o = objects.get(p); return [{ size: String(o.body.length), contentType: o.type, generation: 1, metadata: { renderedBy: 'ownerUid1' } }]; },
      download: async (opts) => { if (!objects.has(p)) throw missing(); const b = objects.get(p).body; return [opts && opts.end != null ? b.subarray(opts.start || 0, opts.end) : b]; },
      save: async (buf, o) => { if (failStoragePath === p) throw new Error('storage unavailable'); objects.set(p, { body: Buffer.from(buf), type: (o && o.contentType) || 'application/octet-stream' }); },
      getSignedUrl: async () => ['https://storage.example.test/signed/' + encodeURIComponent(p)],
      createReadStream: () => Readable.from([objects.get(p).body]),
    }),
  }),
};
const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV, Timestamp: { now: () => ({ toMillis: () => Date.now() }), fromMillis: (m) => ({ toMillis: () => m }), fromDate: (d) => ({ toMillis: () => d.getTime() }) } };
  if (req === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => { if (!authClaims[uid]) throw new Error('no such user'); return { customClaims: authClaims[uid] }; } }) };
  if (req === 'firebase-admin/storage') return { getStorage: () => storage };
  if (req === 'firebase-admin/app') return { initializeApp: () => ({}), getApps: () => [{}] };
  if (req === 'resend') return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'm1' } }) }; } } };
  return origLoad.apply(this, arguments);
};
// The handlers log every refusal; this suite checks the answers, not the log.
const { logger } = require(require.resolve('firebase-functions/v2', { paths: [FN] }));
['debug', 'log', 'info', 'warn', 'error', 'write'].forEach((k) => { logger[k] = () => {}; });
// Rate limits are not under test.
const shared = require(path.join(FN, 'shared.js'));
shared.callableRateLimit = async () => {};
const rl = require(path.join(FN, 'integrations/upstash-ratelimit.js'));
rl.httpRateLimit = async () => true;

const MG = require(path.join(FN, 'customer-merge.js'));
const DV = require(path.join(FN, 'document-view.js'));
const ES = require(path.join(FN, 'esign-envelope.js'));
const RS = require(path.join(FN, 'remote-signing.js'));
const ESEND = require(path.join(FN, 'estimate-send.js'));
const SR = require(path.join(FN, 'report-sharing.js'));
const DLS = require(path.join(FN, 'doc-link-serve.js'));
const PORTAL = require(path.join(FN, 'portal.js'));
const CA = require(path.join(FN, 'customer-audit.js'));
const IPS = require(path.join(FN, 'in-person-signing-logic.js'));
const PAPER = require(path.join(FN, 'paper-cert-logic.js'));
const PING = require(path.join(FN, 'doc-link-ping.js'));
const DLL = require(path.join(FN, 'doc-link-logic.js'));
const LAC = require(path.join(FN, 'lead-artifact-cleanup.js'));
const VIM = require(path.join(FN, 'integrations/voice-intelligence.js'));
const DEAL = require(path.join(FN, 'deal-acceptance.js'));
const SSR = require(path.join(FN, 'share-ssr.js'));
const FUP = require(path.join(FN, 'doc-link-followup.js'));
const express = require(path.join(FN, 'node_modules', 'express'));

// ── the world ───────────────────────────────────────────────────────────────
const OWNER = 'ownerUid1';      // the company owner (and the writer of every file here)
const OTHER = 'otherUid9';      // another company
const auth = { uid: OWNER, token: {} };

function reset() {
  store.clear(); objects.clear();
  put('companies/' + OWNER, { ownerId: OWNER });
  put('companies/' + OTHER, { ownerId: OTHER });
  ['keepL', 'dupL', 'thirdL', 'aL', 'bL', 'cL', 'dL'].forEach((id) => put('leads/' + id, { userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' }));
  put('leads/otherL', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });
}

const HTML = (leadId, docId) => `<html><body>contract ${leadId}/${docId}<div data-nbd-sig="homeowner">x</div></body></html>`;
const PDF = '%PDF-1.4 invented bytes';
const htmlPathFor = (uid, lead, doc) => `documents/${uid}/${lead}/${doc}.html`;

/**
 * A lead's own generated document (HTML contract) + filed PDF, a review link, a signing link and an e-sign envelope.
 * `uid` is the rep whose uid the files and links were made under (the company owner unless a test says otherwise).
 */
function seedLead(leadId, tag, repUid) {
  const t = tag || leadId;
  const U = repUid || OWNER;
  const hp = htmlPathFor(U, leadId, 'doc-' + t);
  const pp = `documents/${U}/${leadId}/inv-${t}.pdf`;
  const sp = `esign/${U}/${leadId}/ENV${t}0001/source.pdf`;
  putFile(hp, HTML(leadId, 'doc-' + t)); putFile(pp, PDF, 'application/pdf'); putFile(sp, PDF, 'application/pdf');
  put(`leads/${leadId}/documents/doc-${t}`, { typeName: 'Contract', type: 'estimate', htmlPath: hp });
  put(`leads/${leadId}/documents/inv-${t}`, { name: 'Invoice.pdf', filename: 'Invoice.pdf', type: 'application/pdf', pdfPath: pp });
  put(`report_share_tokens/REVIEW${t}TOKEN1`, { kind: 'lead_document', purpose: 'estimate_review', leadId, ownerUid: U, companyId: OWNER, documentId: 'inv-' + t, storagePath: pp, filename: 'Invoice.pdf', status: 'active' });
  // As the real mint writes it (remote-signing.js createSignRequest): an owner and the minter, NO companyId or userId (a companyId here hid the merge's gap, see 27).
  put(`doc_sign_tokens/SIGN${t}TOKEN12345`, { leadId, ownerUid: U, mintedBy: U, docId: 'doc-' + t, htmlPath: hp, status: 'pending', docType: 'estimate', consentAsked: false });
  put(`esign_envelopes/ENV${t}0001`, { leadId, ownerUid: U, companyId: OWNER, status: 'sent', sourcePath: sp, title: 'Agreement',
    signers: [{ id: 's1', name: 'Pat Doe', email: 'pat@example.test', status: 'pending', order: 1 }], fields: [], audit: [] });
  put(`esign_tokens/ESIGN${t}TOKEN1234`, { envelopeId: `ENV${t}0001`, signerId: 's1', status: 'pending', ownerUid: U });
  return { hp, pp, sp, t };
}

// ── drivers: the real handlers ───────────────────────────────────────────────
const callable = async (fn, request) => { try { return { v: await fn.run(request) }; } catch (e) { return { e }; } };
const viewHtml = (leadId, docId, a) => callable(DV.getDocumentHtml, { auth: a || auth, data: { leadId, docId }, rawRequest: {} });
const viewPdf = (leadId, docId, a) => callable(DV.getDocumentPdfUrl, { auth: a || auth, data: { leadId, docId }, rawRequest: {} });
const ownerEnvelope = (envelopeId) => callable(ES.getEsignEnvelopeForOwner, { auth, data: { envelopeId }, rawRequest: {} });
const sendForReview = (leadId, documentId, a) => callable(ESEND.createEstimateReviewLink, { auth: a || auth, data: { leadId, documentId }, rawRequest: {} });
const mintSign = (leadId, docId) => callable(RS.createSignRequest, { auth, data: { leadId, docId, signerEmail: 'pat@example.test' }, rawRequest: {} });

const app = express(); app.use(express.json());
app.post('/esign', (req, res) => ES.getEsignEnvelope(req, res));
app.post('/sign', (req, res) => RS.getSignDocument(req, res));
app.get('/report/:t', (req, res) => SR.getSharedReport(req, res));
app.get('/report/:t/file', (req, res) => SR.getSharedReport(req, res));
app.post('/report/:t/unlock', (req, res) => SR.getSharedReport(req, res));
app.get('/deal/:t', (req, res) => DEAL.getDealRoom(req, res));
app.get('/share/:t', (req, res) => SSR.shareSSR(req, res));
// What the portal opens (2026-12-22): a shared document of a kind a homeowner may see.
const SHARED = { type: 'contract', sharedWithHomeowner: true };
app.post('/portaldoc', (req, res) => PORTAL.getPortalDocumentHtml(req, res));
app.post('/portalview', (req, res) => PORTAL.getHomeownerPortalView(req, res));
app.post('/portalupload', (req, res) => PORTAL.uploadHomeownerPhoto(req, res));
app.post('/portalcallback', (req, res) => PORTAL.requestCallback(req, res));
app.post('/portalwarranty', (req, res) => PORTAL.reportWarrantyClaim(req, res));
app.post('/portalrating', (req, res) => PORTAL.submitCustomerRating(req, res));
app.post('/portalmessage', (req, res) => PORTAL.sendPortalMessage(req, res));
app.post('/estimateview', (req, res) => PORTAL.getEstimateForView(req, res));
app.post('/customerevent', (req, res) => CA.recordCustomerEvent(req, res));
app.post('/esignsubmit', (req, res) => ES.submitEsignEnvelope(req, res));
app.post('/esigndecline', (req, res) => ES.declineEsignEnvelope(req, res));
app.post('/signsubmit', (req, res) => RS.submitSignature(req, res));
let srv, port;
async function hit(method, url, body) {
  const r = await fetch('http://127.0.0.1:' + port + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) { /* not json */ }
  return { code: r.status, json, text: buf.toString('latin1') };
}
const signerOpens = async (tok) => { const r = await hit('POST', '/esign', { token: tok }); return { code: r.code, hasPdf: !!(r.json && r.json.pdf), err: r.json && r.json.error }; };
const homeownerSigns = async (tok) => { const r = await hit('POST', '/sign', { token: tok }); return { code: r.code, hasHtml: !!(r.json && r.json.html), err: r.json && r.json.error }; };
const reviewLink = async (tok) => { const r = await hit('GET', '/report/' + tok); return { code: r.code, isPdf: r.text.startsWith('%PDF'), text: r.text.slice(0, 120) }; };
/** The secure-link serve path: its first line is the path guard; "file" is what a homeowner's viewer then asks for. */
async function secureLink(tok) {
  let out = null;
  await DLS.serveSecureDoc({
    req: { get: () => '', method: 'GET' }, res: {}, db, token: 'X', tok, sub: 'file',
    errPage: (c, m) => { out = { code: c, msg: m }; }, streamLeadPdf: async () => { out = { code: 200, msg: 'streams the PDF' }; return null; }, awaitBriefly: async () => {},
  });
  return out;
}
/** A homeowner opening a Secure Document Link: the viewer page, or (sub 'file') its PDF. */
const secureGet = async (tok, sub) => { const r = await hit('GET', '/report/' + tok + (sub ? '/' + sub : '')); return { code: r.code, isPdf: r.text.startsWith('%PDF'), text: r.text.slice(0, 160) }; };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
/** The viewer page's own "I was opened" beacon (docLinkPing). */
async function beacon(token, viewId, kind, seconds) {
  const res = { code: 0, status(c) { this.code = c; return this; }, end() {} };
  await PING.handle({ method: 'POST', body: { t: token, v: viewId, k: kind, s: seconds }, get: (h) => (String(h).toLowerCase() === 'user-agent' ? IPHONE : '') }, res, {
    db, now: () => Date.now(), httpRateLimit: async () => true, enforceRateLimit: async () => {},
    push: { sendCustomNotification: async () => {} }, evaDeps: { push: { sendCustomNotification: async () => {} } },
  });
  return res.code;
}
const portalDoc = async (token, docId) => { const r = await hit('POST', '/portaldoc', { token, docId }); return { code: r.code, hasHtml: !!(r.json && r.json.html), err: r.json && r.json.error }; };
const merge = (keepId, dupId, dryRun) => MG.handleMergeCustomers({ auth, data: { keepId, dupId, dryRun: dryRun === true } }, { db, FieldValue: FV });

(async () => {
  srv = http.createServer(app); await new Promise((r) => srv.listen(0, r)); port = srv.address().port;

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n1. before the merge: the duplicate\'s own items work (baseline)');
  reset();
  const d = seedLead('dupL', 'D');
  let r = await viewHtml('dupL', 'doc-D');
  ok('the duplicate\'s document opens for the duplicate', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await signerOpens('ESIGNDTOKEN1234');
  ok('its e-sign envelope loads for the signer', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('its signing link loads for the homeowner', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWDTOKEN1');
  ok('its review link serves the PDF', r.code === 200 && r.isPdf, JSON.stringify(r));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n2. the merge stamps the original path owner');
  const keepOwn = seedLead('keepL', 'K'); // the kept customer\'s OWN files, for the "behaves as before" checks
  const dry = await merge('keepL', 'dupL', true);
  ok('the dry-run preview still reports counts and writes nothing', dry.dryRun === true && !store.has('leads/keepL/documents/doc-D'), JSON.stringify(dry));
  const done = await merge('keepL', 'dupL');
  ok('the merge completes', done.ok === true && done.dryRun === false, JSON.stringify(done));
  // The merge's own back-link, which the repeat-request alias follow (PR #3508) reads to believe a mergedInto pointer:
  // the keeper lists the duplicate in mergedLeadIds, the duplicate points at the keeper, and the trail names both.
  ok('the keeper lists the duplicate in mergedLeadIds (the back-link a mergedInto pointer is believed by)', Array.isArray(store.get('leads/keepL').mergedLeadIds) && store.get('leads/keepL').mergedLeadIds.length === 1 && store.get('leads/keepL').mergedLeadIds[0] === 'dupL', JSON.stringify(store.get('leads/keepL').mergedLeadIds));
  ok('the duplicate is trashed and points at the keeper (mergedInto)', store.get('leads/dupL').deleted === true && store.get('leads/dupL').mergedInto === 'keepL');
  const trailRows = [...store.keys()].filter((k) => k.startsWith('customer_merges/')).map((k) => store.get(k));
  ok('one customer_merges row records the company, the keeper and the duplicate', trailRows.length === 1 && trailRows[0].dupId === 'dupL' && trailRows[0].keepId === 'keepL' && trailRows[0].companyId === OWNER, JSON.stringify(trailRows));
  ok('a copied documents row carries pathLeadId = the duplicate', (store.get('leads/keepL/documents/doc-D') || {}).pathLeadId === 'dupL');
  ok('the copied PDF row carries it too', (store.get('leads/keepL/documents/inv-D') || {}).pathLeadId === 'dupL');
  ok('the review link token is re-pointed and stamped', store.get('report_share_tokens/REVIEWDTOKEN1').leadId === 'keepL' && store.get('report_share_tokens/REVIEWDTOKEN1').pathLeadId === 'dupL');
  ok('the signing link token is re-pointed and stamped', store.get('doc_sign_tokens/SIGNDTOKEN12345').leadId === 'keepL' && store.get('doc_sign_tokens/SIGNDTOKEN12345').pathLeadId === 'dupL');
  ok('the e-sign envelope is re-pointed and stamped', store.get('esign_envelopes/ENVD0001').leadId === 'keepL' && store.get('esign_envelopes/ENVD0001').pathLeadId === 'dupL');
  ok('the kept customer\'s own rows are not stamped', !('pathLeadId' in store.get('leads/keepL/documents/doc-K')) && !('pathLeadId' in store.get('esign_envelopes/ENVK0001')) && !('pathLeadId' in store.get('doc_sign_tokens/SIGNKTOKEN12345')));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n3. after the merge: the duplicate\'s items keep working on the kept customer');
  r = await viewHtml('keepL', 'doc-D');
  ok('View: the merged document opens on the kept customer', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('keepL', 'inv-D');
  ok('View: the merged filed PDF opens on the kept customer', !r.e && /signed/.test(r.v.url), r.e && r.e.message);
  r = await ownerEnvelope('ENVD0001');
  ok('the rep can open the merged e-sign envelope', !r.e && !!r.v.pdf, r.e && r.e.message);
  r = await signerOpens('ESIGNDTOKEN1234');
  ok('the signer\'s in-flight envelope still loads', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('the outstanding signing link still loads', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWDTOKEN1');
  ok('the outstanding review link still serves the PDF', r.code === 200 && r.isPdf, JSON.stringify(r));
  r = await secureLink(store.get('report_share_tokens/REVIEWDTOKEN1'));
  ok('a secure document link still passes its path guard', r && r.code === 200, JSON.stringify(r));
  r = await sendForReview('keepL', 'inv-D');
  ok('Send for review works for the merged PDF', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  if (r.v && r.v.token) {
    const minted = store.get('report_share_tokens/' + r.v.token);
    ok('the new review link is stamped with the original path owner', minted && minted.leadId === 'keepL' && minted.pathLeadId === 'dupL');
    const served = await reviewLink(r.v.token);
    ok('and the homeowner can open it', served.code === 200 && served.isPdf, JSON.stringify(served));
  }
  r = await mintSign('keepL', 'doc-D');
  ok('a new signing link can be minted for the merged document', !r.e, r.e && (r.e.code + ' ' + r.e.message));
  const newSign = [...store.keys()].filter((k) => k.startsWith('doc_sign_tokens/') && store.get(k).docId === 'doc-D' && store.get(k).status === 'pending' && k !== 'doc_sign_tokens/SIGNDTOKEN12345');
  if (newSign.length) {
    const t2 = store.get(newSign[0]);
    ok('the new signing link is stamped with the original path owner', t2.leadId === 'keepL' && t2.pathLeadId === 'dupL');
    const opened = await homeownerSigns(newSign[0].split('/')[1]);
    ok('and the homeowner can open it', opened.code === 200 && opened.hasHtml, JSON.stringify(opened));
  } else {
    ok('the new signing link is stamped with the original path owner', false, 'no new pending token');
  }

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n4. the kept customer\'s own files behave exactly as before');
  r = await viewHtml('keepL', 'doc-K');
  ok('its own document opens', !r.e && /contract keepL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('keepL', 'inv-K');
  ok('its own PDF opens', !r.e, r.e && r.e.message);
  r = await signerOpens('ESIGNKTOKEN1234');
  ok('its own envelope loads for the signer', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNKTOKEN12345');
  ok('its own signing link loads', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWKTOKEN1');
  ok('its own review link serves the PDF', r.code === 200 && r.isPdf, JSON.stringify(r));
  r = await sendForReview('keepL', 'inv-K');
  ok('Send for review on its own PDF works and stamps nothing', !r.e && !('pathLeadId' in store.get('report_share_tokens/' + r.v.token)), r.e && r.e.message);

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n5. a path that belongs to a THIRD lead or ANOTHER tenant is still refused');
  const third = seedLead('thirdL', 'T');
  const otherPath = htmlPathFor(OTHER, 'otherL', 'secret');
  putFile(otherPath, '<html>another company\'s contract</html>');
  const otherPdf = `documents/${OTHER}/otherL/secret.pdf`;
  putFile(otherPdf, PDF, 'application/pdf');
  // A rep can write a documents row on their own lead (Firestore rules do not stop extra fields). None of these may widen access.
  put('leads/keepL/documents/forge1', { typeName: 'x', htmlPath: third.hp });
  r = await viewHtml('keepL', 'forge1');
  ok('a row pointing at a third lead\'s file is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge2', { typeName: 'x', htmlPath: third.hp, pathLeadId: 'thirdL' });
  r = await viewHtml('keepL', 'forge2');
  ok('...even when the row itself claims pathLeadId = that lead (never merged into this one)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge3', { typeName: 'x', htmlPath: third.hp, mergedFromLeadId: 'thirdL' });
  r = await viewHtml('keepL', 'forge3');
  ok('...or mergedFromLeadId = that lead', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge4', { typeName: 'x', htmlPath: otherPath, pathLeadId: 'otherL' });
  r = await viewHtml('keepL', 'forge4');
  ok('another company\'s lead folder is refused, claim or not', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge5', { name: 'x.pdf', pdfPath: otherPdf, pathLeadId: 'otherL' });
  r = await viewPdf('keepL', 'forge5');
  ok('a PDF in another company\'s folder gets no signed link', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : JSON.stringify(r.v));
  put('leads/keepL/documents/forge6', { name: 'x.pdf', pdfPath: third.pp, pathLeadId: 'thirdL', mergedFromLeadId: 'thirdL' });
  r = await viewPdf('keepL', 'forge6');
  ok('a third lead\'s PDF gets no signed link', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : JSON.stringify(r.v));
  // A forged claim that a REAL merge trail contradicts: dupL was merged into keepL, not into thirdL.
  put('leads/thirdL/documents/forge7', { typeName: 'x', htmlPath: d.hp, pathLeadId: 'dupL' });
  r = await viewHtml('thirdL', 'forge7');
  ok('a lead that dupL was NOT merged into cannot open dupL\'s file by claiming it', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge8', { name: 'x.pdf', pdfPath: third.pp });
  r = await sendForReview('keepL', 'forge8');
  ok('Send for review refuses a third lead\'s PDF', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'sent');
  put('leads/keepL/documents/forge9', { name: 'x.pdf', pdfPath: third.pp, pathLeadId: 'thirdL' });
  r = await sendForReview('keepL', 'forge9');
  ok('...and does not believe a forged claim either', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'sent');
  put('leads/keepL/documents/forge10', { typeName: 'x', htmlPath: `documents/${OWNER}/dupL/../thirdL/doc-T.html`, pathLeadId: 'dupL' });
  r = await viewHtml('keepL', 'forge10');
  ok('a ".." path is refused even for a real merged owner', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('leads/keepL/documents/forge11', { typeName: 'x', htmlPath: `photos/${OWNER}/dupL/p.html`, pathLeadId: 'dupL' });
  r = await viewHtml('keepL', 'forge11');
  ok('a different folder prefix is refused for a real merged owner', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');

  // Server-written rows (tokens, envelopes) are never client-writable, but a wrong stamp must not open anything either.
  put('esign_envelopes/ENVBAD0001', { leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, status: 'sent', sourcePath: third.sp, title: 'x', signers: [{ id: 's1', name: 'P', email: 'p@example.test', status: 'pending', order: 1 }], fields: [], audit: [] });
  put('esign_tokens/ESIGNBADTOKEN123', { envelopeId: 'ENVBAD0001', signerId: 's1', status: 'pending', ownerUid: OWNER });
  r = await signerOpens('ESIGNBADTOKEN123');
  ok('an envelope whose file is a third lead\'s is refused (stamp names a different lead)', r.code === 500, JSON.stringify(r));
  put('esign_envelopes/ENVBAD0002', { leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, status: 'sent', sourcePath: `esign/${OTHER}/dupL/ENVBAD0002/source.pdf`, title: 'x', signers: [{ id: 's1', name: 'P', email: 'p@example.test', status: 'pending', order: 1 }], fields: [], audit: [] });
  put('esign_tokens/ESIGNBAD2TOKEN12', { envelopeId: 'ENVBAD0002', signerId: 's1', status: 'pending', ownerUid: OWNER });
  putFile(`esign/${OTHER}/dupL/ENVBAD0002/source.pdf`, PDF, 'application/pdf');
  r = await signerOpens('ESIGNBAD2TOKEN12');
  ok('an envelope under another uid\'s folder is refused even with a matching stamp', r.code === 500, JSON.stringify(r));
  put('esign_envelopes/ENVBAD0003', { leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, status: 'sent', sourcePath: `esign/${OWNER}/dupL/../thirdL/ENVBAD0003/source.pdf`, title: 'x', signers: [{ id: 's1', name: 'P', email: 'p@example.test', status: 'pending', order: 1 }], fields: [], audit: [] });
  put('esign_tokens/ESIGNBAD3TOKEN12', { envelopeId: 'ENVBAD0003', signerId: 's1', status: 'pending', ownerUid: OWNER });
  r = await signerOpens('ESIGNBAD3TOKEN12');
  ok('an envelope path with ".." is refused', r.code === 500, JSON.stringify(r));
  put('doc_sign_tokens/SIGNBADTOKEN1234', { leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, docId: 'doc-D', htmlPath: third.hp, status: 'pending' });
  r = await homeownerSigns('SIGNBADTOKEN1234');
  ok('a signing link whose file is a third lead\'s is refused', r.code === 410, JSON.stringify(r));
  put('doc_sign_tokens/SIGNBAD2TOKEN123', { leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, docId: 'doc-D', htmlPath: otherPath.replace('otherL', 'dupL'), status: 'pending' });
  putFile(otherPath.replace('otherL', 'dupL'), '<html>x</html>');
  r = await homeownerSigns('SIGNBAD2TOKEN123');
  ok('a signing link in another company\'s uid folder is refused even with a matching stamp (tenant check unchanged)', r.code === 410, JSON.stringify(r));
  put('report_share_tokens/REVIEWBADTOKEN', { kind: 'lead_document', leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, storagePath: third.pp, status: 'active', filename: 'x.pdf' });
  r = await reviewLink('REVIEWBADTOKEN');
  ok('a review link to a third lead\'s PDF is refused', r.code === 404, JSON.stringify(r));
  r = await secureLink(store.get('report_share_tokens/REVIEWBADTOKEN'));
  ok('a secure link to a third lead\'s PDF is refused', r && r.code === 404, JSON.stringify(r));
  put('report_share_tokens/REVIEWBAD2TOKE', { kind: 'lead_document', leadId: 'keepL', pathLeadId: 'dupL', ownerUid: OWNER, companyId: OWNER, storagePath: `photos/${OWNER}/dupL/x.pdf`, status: 'active', filename: 'x.pdf' });
  r = await reviewLink('REVIEWBAD2TOKE');
  ok('a review link into a different folder prefix is refused', r.code === 404, JSON.stringify(r));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n6. a chain merge A -> B -> C keeps everything working');
  reset();
  seedLead('aL', 'A');
  seedLead('bL', 'B');
  await merge('bL', 'aL');
  ok('after A -> B the stamp is A', store.get('leads/bL/documents/doc-A').pathLeadId === 'aL' && store.get('esign_envelopes/ENVA0001').pathLeadId === 'aL');
  ok('after A -> B, B lists A as merged and A points at B', JSON.stringify(store.get('leads/bL').mergedLeadIds) === '["aL"]' && store.get('leads/aL').mergedInto === 'bL');
  await merge('cL', 'bL');
  // Each hop is recorded where its keeper is: C lists B (its direct duplicate), B still lists A, and the mergedInto pointers chain A -> B -> C.
  ok('after B -> C, C lists B, B still lists A, and the pointers chain A -> B -> C', JSON.stringify(store.get('leads/cL').mergedLeadIds) === '["bL"]' && JSON.stringify(store.get('leads/bL').mergedLeadIds) === '["aL"]' && store.get('leads/aL').mergedInto === 'bL' && store.get('leads/bL').mergedInto === 'cL');
  ok('the trail holds both merges, one row per hop', [...store.keys()].filter((k) => k.startsWith('customer_merges/')).map((k) => store.get(k).dupId + '>' + store.get(k).keepId + '@' + store.get(k).companyId).sort().join() === `aL>bL@${OWNER},bL>cL@${OWNER}`);
  ok('after B -> C the earliest stamp is kept (A), never overwritten by B', store.get('leads/cL/documents/doc-A').pathLeadId === 'aL' && store.get('esign_envelopes/ENVA0001').pathLeadId === 'aL' && store.get('doc_sign_tokens/SIGNATOKEN12345').pathLeadId === 'aL' && store.get('report_share_tokens/REVIEWATOKEN1').pathLeadId === 'aL');
  ok('B\'s own items are stamped B', store.get('leads/cL/documents/doc-B').pathLeadId === 'bL' && store.get('esign_envelopes/ENVB0001').pathLeadId === 'bL');
  ok('everything now belongs to C', store.get('esign_envelopes/ENVA0001').leadId === 'cL' && store.get('doc_sign_tokens/SIGNATOKEN12345').leadId === 'cL');
  r = await viewHtml('cL', 'doc-A');
  ok('A\'s document opens on C', !r.e && /contract aL/.test(r.v.html), r.e && r.e.message);
  r = await viewHtml('cL', 'doc-B');
  ok('B\'s document opens on C', !r.e && /contract bL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('cL', 'inv-A');
  ok('A\'s PDF opens on C', !r.e, r.e && r.e.message);
  r = await signerOpens('ESIGNATOKEN1234');
  ok('A\'s envelope loads for the signer on C', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await signerOpens('ESIGNBTOKEN1234');
  ok('B\'s envelope loads for the signer on C', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNATOKEN12345');
  ok('A\'s signing link loads on C', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWATOKEN1');
  ok('A\'s review link serves on C', r.code === 200 && r.isPdf, JSON.stringify(r));
  r = await sendForReview('cL', 'inv-A');
  ok('Send for review works for A\'s PDF on C', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  // A is not B's or C's to claim from another direction: a lead that was never in the chain still cannot.
  seedLead('thirdL', 'T');
  put('leads/thirdL/documents/forgeA', { typeName: 'x', htmlPath: htmlPathFor(OWNER, 'aL', 'doc-A'), pathLeadId: 'aL' });
  r = await viewHtml('thirdL', 'forgeA');
  ok('a lead outside the chain cannot open A\'s file', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');


  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n7. rows merged BEFORE the stamp existed (only mergedFromLeadId) work too, and a foreign trail does not');
  reset();
  const pre = seedLead('dupL', 'D');
  await merge('keepL', 'dupL');
  // Put the rows back the way the 2026-12-15 merge left them: no pathLeadId.
  ['report_share_tokens/REVIEWDTOKEN1', 'doc_sign_tokens/SIGNDTOKEN12345', 'esign_envelopes/ENVD0001', 'leads/keepL/documents/doc-D', 'leads/keepL/documents/inv-D'].forEach((k) => { delete store.get(k).pathLeadId; });
  r = await viewHtml('keepL', 'doc-D');
  ok('a copied document (no stamp, mergedFromLeadId only) opens once the merge trail agrees', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await signerOpens('ESIGNDTOKEN1234');
  ok('an envelope re-pointed before the stamp existed loads', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('a signing link re-pointed before the stamp existed loads', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWDTOKEN1');
  ok('a review link re-pointed before the stamp existed serves', r.code === 200 && r.isPdf, JSON.stringify(r));
  // The merge trail is what a documents row's claim rests on: take it away, or make it another company's, and the claim is worth nothing.
  const trailKey = [...store.keys()].find((k) => k.startsWith('customer_merges/') && store.get(k).dupId === 'dupL');
  const trail = store.get(trailKey);
  store.delete(trailKey);
  r = await viewHtml('keepL', 'doc-D');
  ok('with no merge trail on record the same row is refused (the claim alone is not believed)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  store.set(trailKey, Object.assign({}, trail, { companyId: OTHER }));
  r = await viewHtml('keepL', 'doc-D');
  ok('a trail written for another company is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  store.set(trailKey, Object.assign({}, trail, { keepId: 'thirdL' }));
  r = await viewHtml('keepL', 'doc-D');
  ok('a trail that merged the lead into a different customer is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  store.set(trailKey, trail);
  r = await viewHtml('keepL', 'doc-D');
  ok('and the real trail restores it', !r.e, r.e && r.e.message);

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n8. the homeowner portal opens a merged document');
  reset();
  seedLead('dupL', 'D');
  put('leads/dupL/documents/doc-D', Object.assign({}, store.get('leads/dupL/documents/doc-D'), SHARED));
  put('portal_tokens/PORTALTOKEN1234', { leadId: 'dupL', ownerUid: OWNER, companyId: OWNER });
  r = await portalDoc('PORTALTOKEN1234', 'doc-D');
  ok('before the merge the portal opens the duplicate\'s document', r.code === 200 && r.hasHtml, JSON.stringify(r));
  await merge('keepL', 'dupL');
  r = await portalDoc('PORTALTOKEN1234', 'doc-D');
  ok('after the merge the same portal link still opens it', r.code === 200 && r.hasHtml, JSON.stringify(r));
  seedLead('thirdL', 'T');
  put('leads/keepL/documents/forgeP', { ...SHARED, htmlPath: htmlPathFor(OWNER, 'thirdL', 'doc-T'), pathLeadId: 'thirdL' });
  r = await portalDoc('PORTALTOKEN1234', 'forgeP');
  ok('a row claiming a third lead\'s file gets nothing from the portal', r.code === 500, JSON.stringify(r));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n9. signing in person and certifying a paper copy on a merged document');
  reset();
  seedLead('dupL', 'D');
  const signedRow = { type: 'contract', typeName: 'Contract', status: 'signed', signedAt: 1760000000000, signedSigners: [{ role: 'homeowner' }], htmlPath: htmlPathFor(OWNER, 'dupL', 'doc-D') };
  put('leads/dupL/documents/doc-D', signedRow);
  const upPath = `docs/${OWNER}/dupL/scan.pdf`;
  putFile(upPath, PDF, 'application/pdf');
  put('leads/dupL/documents/scan1', { source: 'signed_upload', status: 'wet_signed_uploaded', wetSignedDocType: 'contract', wetSignedOn: '2026-12-01', name: 'scan.pdf', storagePath: upPath });
  await merge('keepL', 'dupL');
  const reads = [];
  const evidence = { enabled: true, readBytes: async (p) => { reads.push(p); return Buffer.from(HTML('dupL', 'doc-D')); } };
  let ipErr = null;
  try { await IPS.handleInPersonSignature(db, auth, { leadId: 'keepL', docId: 'doc-D' }, { evidence }); } catch (e) { ipErr = e; }
  ok('in-person signing reads the merged document\'s stored copy', reads.indexOf(htmlPathFor(OWNER, 'dupL', 'doc-D')) !== -1 && !(ipErr && ipErr.code === 'unavailable'), ipErr ? ipErr.code + ' ' + ipErr.message : 'no error');
  seedLead('thirdL', 'T');
  put('leads/keepL/documents/forgeI', Object.assign({}, signedRow, { htmlPath: htmlPathFor(OWNER, 'thirdL', 'doc-T'), pathLeadId: 'thirdL' }));
  reads.length = 0; ipErr = null;
  try { await IPS.handleInPersonSignature(db, auth, { leadId: 'keepL', docId: 'forgeI' }, { evidence }); } catch (e) { ipErr = e; }
  ok('in-person signing never reads a third lead\'s file for a forged claim', reads.length === 0 && ipErr && ipErr.code === 'unavailable', JSON.stringify({ reads, code: ipErr && ipErr.code }));
  const paperDeps = { flagOn: async () => true, statFile: async () => ({ size: 10, contentType: 'application/pdf' }), readBytes: async () => Buffer.from(PDF), now: () => 1796000000000, facts: {} };
  let paper = null; let paperErr = null;
  try { paper = await PAPER.attestWetSigned(db, auth, { leadId: 'keepL', docId: 'scan1' }, paperDeps); } catch (e) { paperErr = e; }
  ok('a merged paper copy can still be certified', paper && paper.ok === true && !paper.already && store.get('leads/keepL/documents/scan1').status === 'signed', paperErr ? paperErr.code + ' ' + paperErr.message : JSON.stringify(paper));
  put('leads/keepL/documents/forgeS', { source: 'signed_upload', status: 'wet_signed_uploaded', wetSignedDocType: 'contract', wetSignedOn: '2026-12-01', storagePath: `docs/${OWNER}/thirdL/scan.pdf`, pathLeadId: 'thirdL' });
  paperErr = null;
  try { await PAPER.attestWetSigned(db, auth, { leadId: 'keepL', docId: 'forgeS' }, paperDeps); } catch (e) { paperErr = e; }
  ok('a paper copy claiming a third lead\'s file is refused', paperErr && paperErr.code === 'failed-precondition', paperErr ? paperErr.message : 'certified');

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n10. a merge that moves no path-bearing rows stamps nothing');
  reset();
  put('leads/dupL/notes/n1', { text: 'synthetic' });
  put('invoices/i1', { leadId: 'dupL', companyId: OWNER });
  await merge('keepL', 'dupL');
  ok('notes and invoices are copied / re-pointed exactly as before (no pathLeadId noise)', !('pathLeadId' in store.get('leads/keepL/notes/n1')) && !('pathLeadId' in store.get('invoices/i1')) && store.get('invoices/i1').leadId === 'keepL');

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n11. the duplicate and the kept customer belong to DIFFERENT reps of one company');
  // The files, links and envelope were made under rep B's uid; the customer kept is the owner's. The merge
  // leaves the token's ownerUid (the uid segment of its files) alone, so the token and the lead disagree
  // about who the owner is. The tenant is the same, and that is what the secure link's owner check has to settle.
  const REPB = 'repBUid3';
  process.env.SECURE_DOC_LINK_ENABLED = 'true';
  reset();
  put('users/' + REPB, { companyId: OWNER }); // a rep of the owner's company (users/{uid}.companyId is server-written)
  put('leads/dupL', { userId: REPB, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
  const x = seedLead('dupL', 'D', REPB);
  const secureTok = { kind: 'lead_document', purpose: 'secure_doc', leadId: 'dupL', ownerUid: REPB, companyId: OWNER, documentId: 'inv-D', storagePath: x.pp, filename: 'Invoice.pdf', docLabel: 'Invoice', status: 'active', passwordRequired: false, expiresAt: 4102444800000 };
  put('report_share_tokens/SECUREDTOKEN1X', secureTok);
  r = await secureGet('SECUREDTOKEN1X');
  ok('baseline: before the merge the secure link shows its viewer page', r.code === 200 && !r.isPdf, JSON.stringify(r));
  await merge('keepL', 'dupL');
  ok('the merge left the token on the old rep\'s uid and moved it to the kept customer', store.get('report_share_tokens/SECUREDTOKEN1X').ownerUid === REPB && store.get('report_share_tokens/SECUREDTOKEN1X').leadId === 'keepL' && store.get('leads/keepL').userId === OWNER);
  r = await secureGet('SECUREDTOKEN1X');
  ok('after the merge the secure link still shows its viewer page (not "no longer available")', r.code === 200 && !r.isPdf, JSON.stringify(r));
  r = await secureGet('SECUREDTOKEN1X', 'file');
  ok('and its PDF still streams', r.code === 200 && r.isPdf, JSON.stringify(r));
  const viewKey = [...store.keys()].find((k) => k.startsWith('leads/keepL/docViews/'));
  ok('the view is recorded on the kept customer', !!viewKey);
  if (viewKey) {
    const code = await beacon('SECUREDTOKEN1X', viewKey.split('/').pop(), 'open', 5);
    ok('the page\'s "opened" beacon is accepted and promotes the view to an open', code === 204 && store.get(viewKey).openedAt === 'TS', JSON.stringify({ code, openedAt: store.get(viewKey).openedAt }));
    ok('the kept customer is stamped viewed, and the alert goes to the kept customer\'s owner', store.get('leads/keepL').lastViewedAt === 'TS'
      && [...store.entries()].some(([k, v]) => k.startsWith('notifications/') && v.type === 'estimate_viewed' && v.userId === OWNER && v.leadId === 'keepL'));
  }
  const dueTok = { followUpDueAtMs: 1000, purpose: 'secure_doc', status: 'active', ownerUid: REPB, companyId: OWNER, firstOpenedAt: 500 };
  const keepNow = { userId: OWNER, companyId: OWNER, stage: 'new' };
  ok('the 24-hour reminder still files for a link the merge moved', DLL.followUpDecision(Object.assign({ mergedFromLeadId: 'dupL' }, dueTok), keepNow, 2000).action === 'file', JSON.stringify(DLL.followUpDecision(Object.assign({ mergedFromLeadId: 'dupL' }, dueTok), keepNow, 2000)));
  // The rest of the merged items, with the files under rep B's uid and the owner at the controls.
  r = await viewHtml('keepL', 'doc-D');
  ok('View: the document made under rep B opens for the owner on the kept customer', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  // The envelope's owner view is its sender, or a company admin / manager of its company (esign team access).
  r = await callable(ES.getEsignEnvelopeForOwner, { auth: { uid: OWNER, token: { role: 'company_admin', companyId: OWNER } }, data: { envelopeId: 'ENVD0001' }, rawRequest: {} });
  ok('the company admin can open the merged e-sign envelope', !r.e && !!r.v.pdf, r.e && r.e.message);
  r = await signerOpens('ESIGNDTOKEN1234');
  ok('the signer\'s envelope loads', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('the signing link loads', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWDTOKEN1');
  ok('the review link serves the PDF', r.code === 200 && r.isPdf, JSON.stringify(r));
  // What the owner check must still refuse.
  const plain = Object.assign({}, secureTok, { leadId: 'keepL', storagePath: `documents/${REPB}/keepL/x.pdf` });
  put('report_share_tokens/SECUREPLAIN001', plain);
  r = await secureGet('SECUREPLAIN001');
  ok('a link on the kept customer that no merge moved, with another uid as owner, is still refused', r.code === 404, JSON.stringify(r));
  put('report_share_tokens/SECUREOTHER001', Object.assign({}, plain, { leadId: 'otherL', mergedFromLeadId: 'dupL', storagePath: `documents/${REPB}/otherL/x.pdf` }));
  r = await secureGet('SECUREOTHER001');
  ok('a moved link pointing at another company\'s lead is still refused', r.code === 404, JSON.stringify(r));
  put('report_share_tokens/SECURETENANT01', Object.assign({}, plain, { mergedFromLeadId: 'dupL', companyId: OTHER }));
  r = await secureGet('SECURETENANT01');
  ok('a moved link whose company is not the lead\'s company is still refused', r.code === 404, JSON.stringify(r));
  ok('the reminder is still dropped for an unmoved link whose owner differs, and for another company\'s lead', DLL.followUpDecision(dueTok, keepNow, 2000).reason === 'owner_mismatch'
    && DLL.followUpDecision(Object.assign({ mergedFromLeadId: 'dupL' }, dueTok), { userId: OTHER, companyId: OTHER }, 2000).reason === 'owner_mismatch');
  delete process.env.SECURE_DOC_LINK_ENABLED;

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n12. hard-deleting the trashed duplicate does not reap the kept customer\'s files');
  // The merge only trashes the duplicate. Removing it from Trash fires onLeadDeleted, which reaps every folder
  // keyed by the duplicate's id: the very folders the kept customer's merged documents, links and envelopes name.
  const removeFromTrash = async (leadId) => {
    const data = store.get('leads/' + leadId); store.delete('leads/' + leadId);
    await LAC.onLeadDeleted.run({ params: { leadId }, data: { data: () => data } });
  };
  reset();
  const dd = seedLead('dupL', 'D');
  put('leads/dupL/notes/n1', { text: 'synthetic' });
  put('portal_tokens/PORTALTOKEN1234', { leadId: 'dupL', ownerUid: OWNER, companyId: OWNER });
  await merge('keepL', 'dupL');
  ok('the merge trashed the duplicate and marked where it went', store.get('leads/dupL').deleted === true && store.get('leads/dupL').mergedInto === 'keepL');
  await removeFromTrash('dupL');
  ok('the duplicate\'s generated document is still in Storage', objects.has(dd.hp));
  ok('so is its filed PDF and its e-sign source file', objects.has(dd.pp) && objects.has(dd.sp));
  r = await viewHtml('keepL', 'doc-D');
  ok('View still opens the merged document on the kept customer', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await signerOpens('ESIGNDTOKEN1234');
  ok('the signer\'s envelope still loads', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('the signing link still loads', r.code === 200 && r.hasHtml, JSON.stringify(r));
  r = await reviewLink('REVIEWDTOKEN1');
  ok('the review link still serves the PDF', r.code === 200 && r.isPdf, JSON.stringify(r));
  ok('the duplicate\'s Firestore rows are still swept (its notes and its own copy of the documents rows)', !store.has('leads/dupL/notes/n1') && !store.has('leads/dupL/documents/doc-D'));
  ok('the kept customer\'s own copies of those rows stay', store.has('leads/keepL/notes/n1') && store.has('leads/keepL/documents/doc-D'));
  ok('the links the merge moved stay (they now belong to the kept customer)', store.has('doc_sign_tokens/SIGNDTOKEN12345') && store.has('report_share_tokens/REVIEWDTOKEN1') && store.has('esign_envelopes/ENVD0001'));
  // The guard is for a lead the merge trail vouches for. Every other hard delete reaps exactly as before.
  const tp = seedLead('thirdL', 'T');
  put('leads/thirdL/notes/n1', { text: 'synthetic' });
  await removeFromTrash('thirdL');
  ok('a lead that was never merged is reaped as before (its folder is gone)', !objects.has(tp.hp) && !objects.has(tp.pp) && !store.has('leads/thirdL/notes/n1'));
  // A trashed lead: its lead doc says it went into `keepL`; whether the server's merge trail agrees varies.
  const trashed = (id, tag, mergedInto) => {
    put('leads/' + id, { userId: OWNER, companyId: OWNER, deleted: true, mergedInto, firstName: 'Pat', lastName: 'Doe' });
    return seedLead(id, tag);
  };
  const fp = trashed('forgedL', 'F', 'keepL');
  await removeFromTrash('forgedL');
  ok('a lead that only SAYS it was merged (no merge trail) is reaped as before', !objects.has(fp.hp) && !objects.has(fp.pp));
  const wp = trashed('wrongL', 'W', 'thirdL');
  put('customer_merges/trailX', { companyId: OWNER, keepId: 'keepL', dupId: 'wrongL' });
  await removeFromTrash('wrongL');
  ok('a trail that merged it into a different customer than it names does not protect it', !objects.has(wp.hp));
  const op = trashed('alienL', 'A', 'keepL');
  put('customer_merges/trailY', { companyId: OTHER, keepId: 'keepL', dupId: 'alienL' });
  await removeFromTrash('alienL');
  ok('a trail written for another company does not protect it', !objects.has(op.hp));
  const up = trashed('unreadL', 'U', 'keepL');
  put('customer_merges/trailZ', { companyId: OWNER, keepId: 'keepL', dupId: 'unreadL' });
  failTrailRead = true;
  await removeFromTrash('unreadL');
  failTrailRead = false;
  ok('when the merge trail cannot be read the files are kept, never guessed away', objects.has(up.hp) && objects.has(up.pp));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n13. removing BOTH ends of a merge from Trash: the files go once nothing needs them (either order)');
  // Section 12 keeps the duplicate's files while the kept customer needs them. The other half of the promise (erase on
  // delete): when the kept customer is gone too, or goes later, the duplicate's folders are reaped like any plain delete.
  const audioOf = (lead) => `audio/${OWNER}/${lead}/R1.webm`;
  const seedAudio = (lead) => { putFile(audioOf(lead), 'invented audio bytes', 'audio/webm'); put(`leads/${lead}/recordings/R1`, { status: 'ready', audioPath: audioOf(lead) }); };
  // What a lead delete reaps for a lead (esign/ is never reaped by it, merged or not: that is as it was on main).
  const reapable = (lead) => [...objects.keys()].filter((k) => !k.startsWith('esign/') && k.split('/')[2] === lead);
  const mergedPair = async () => {
    reset();
    const dupFiles = seedLead('dupL', 'D'); seedAudio('dupL');
    const keepFiles = seedLead('keepL', 'K');
    await merge('keepL', 'dupL');
    return { dupFiles, keepFiles };
  };

  // 13a. the kept customer is removed first, the duplicate (still in Trash) afterwards
  await mergedPair();
  ok('baseline: the duplicate has a document, a filed PDF and call audio', reapable('dupL').length === 3, JSON.stringify(reapable('dupL')));
  await removeFromTrash('keepL');
  ok('kept customer removed first: the duplicate is still a (trashed) customer, so its files wait for its own removal', reapable('dupL').length === 3, JSON.stringify(reapable('dupL')));
  ok('...and the kept customer\'s own files are reaped as ever', reapable('keepL').length === 0, JSON.stringify(reapable('keepL')));
  await removeFromTrash('dupL');
  ok('then the duplicate is removed: its document, filed PDF and call audio are reaped like a plain delete', reapable('dupL').length === 0, JSON.stringify(reapable('dupL')));

  // 13b. the duplicate is removed first, the kept customer afterwards
  const pair = await mergedPair();
  await removeFromTrash('dupL');
  ok('duplicate removed first while the kept customer lives: every file stays', reapable('dupL').length === 3, JSON.stringify(reapable('dupL')));
  r = await viewHtml('keepL', 'doc-D');
  ok('...and the kept customer still opens the merged document', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  ok('...and nothing of the kept customer was touched', reapable('keepL').length === 2, JSON.stringify(reapable('keepL')));
  await removeFromTrash('keepL');
  ok('then the kept customer is removed: the duplicate\'s document, filed PDF and call audio are reaped with it', !objects.has(pair.dupFiles.hp) && !objects.has(pair.dupFiles.pp) && !objects.has(audioOf('dupL')), JSON.stringify(reapable('dupL')));
  ok('...and the kept customer\'s own files too', reapable('keepL').length === 0, JSON.stringify(reapable('keepL')));

  // 13c. a chain A -> B -> C: the files go only when the LAST customer holding them is gone
  reset();
  seedLead('aL', 'A'); seedAudio('aL'); seedLead('bL', 'B'); seedAudio('bL'); seedLead('cL', 'C');
  await merge('bL', 'aL'); await merge('cL', 'bL');
  await removeFromTrash('bL');
  ok('the middle customer removed while the last still holds its files: its folders and A\'s stay', reapable('bL').length === 3 && reapable('aL').length === 3, JSON.stringify({ b: reapable('bL'), a: reapable('aL') }));
  await removeFromTrash('aL');
  ok('A removed after its keeper B is gone, but B went on into the live C: A\'s files stay', reapable('aL').length === 3, JSON.stringify(reapable('aL')));
  r = await viewHtml('cL', 'doc-A');
  ok('...and C still opens A\'s document', !r.e && /contract aL/.test(r.v.html), r.e && r.e.message);
  await removeFromTrash('cL');
  ok('the last customer removed: A\'s, B\'s and C\'s folders are all reaped', reapable('aL').length === 0 && reapable('bL').length === 0 && reapable('cL').length === 0, JSON.stringify([...objects.keys()].filter((k) => !k.startsWith('esign/'))));
  // ...and the other way round: the last customer first, then each earlier one as it is removed
  reset();
  seedLead('aL', 'A'); seedAudio('aL'); seedLead('bL', 'B'); seedAudio('bL'); seedLead('cL', 'C');
  await merge('bL', 'aL'); await merge('cL', 'bL');
  await removeFromTrash('cL');
  ok('last customer removed first: B and A are still customers (trashed), so their files stay', reapable('aL').length === 3 && reapable('bL').length === 3 && reapable('cL').length === 0, JSON.stringify({ a: reapable('aL'), b: reapable('bL'), c: reapable('cL') }));
  await removeFromTrash('bL');
  ok('then B: its folder goes, A is still a trashed customer so A\'s stays', reapable('bL').length === 0 && reapable('aL').length === 3, JSON.stringify({ a: reapable('aL'), b: reapable('bL') }));
  await removeFromTrash('aL');
  ok('then A: its folder goes', reapable('aL').length === 0, JSON.stringify(reapable('aL')));

  // ...and the earliest first, then the middle, while the last still holds everything
  reset();
  seedLead('aL', 'A'); seedAudio('aL'); seedLead('bL', 'B'); seedAudio('bL'); seedLead('cL', 'C');
  await merge('bL', 'aL'); await merge('cL', 'bL');
  await removeFromTrash('aL');
  await removeFromTrash('bL');
  ok('A then B removed while C lives: nothing of A\'s or B\'s is reaped (B went into a customer that still exists)', reapable('aL').length === 3 && reapable('bL').length === 3, JSON.stringify({ a: reapable('aL'), b: reapable('bL') }));
  r = await viewHtml('cL', 'doc-A');
  ok('...and C still opens A\'s document', !r.e && /contract aL/.test(r.v.html), r.e && r.e.message);
  await removeFromTrash('cL');
  ok('C removed last: A\'s, B\'s and C\'s folders are all reaped', reapable('aL').length === 0 && reapable('bL').length === 0 && reapable('cL').length === 0, JSON.stringify([...objects.keys()].filter((k) => !k.startsWith('esign/'))));

  // 13d. what a kept customer's removal must never reap
  const g = await mergedPair();
  const third13 = seedLead('thirdL', 'T');                       // a live customer of the same company
  putFile(`documents/${OWNER}/ghostL/x.pdf`, PDF, 'application/pdf');
  put('customer_merges/trailG', { companyId: OTHER, keepId: 'keepL', dupId: 'ghostL' });   // another company's trail row
  put('customer_merges/trailT', { companyId: OWNER, keepId: 'keepL', dupId: 'thirdL' });   // names a customer that still exists
  putFile(`audio/${OWNER}/d2d/memo.webm`, 'invented', 'audio/webm');
  put('customer_merges/trailR', { companyId: OWNER, keepId: 'keepL', dupId: 'd2d' });      // a reserved folder name
  putFile(`documents/${OTHER}/dupL/x.pdf`, PDF, 'application/pdf');                        // the duplicate's id under ANOTHER company's uid
  await removeFromTrash('dupL');
  await removeFromTrash('keepL');
  ok('the real duplicate\'s folders are reaped (the same removal that the guards below must not widen)', !objects.has(g.dupFiles.hp) && !objects.has(g.dupFiles.pp) && !objects.has(audioOf('dupL')));
  ok('another company\'s trail row reaps nothing', objects.has(`documents/${OWNER}/ghostL/x.pdf`));
  ok('a trail row naming a customer that still exists reaps nothing of theirs', objects.has(third13.hp) && objects.has(third13.pp));
  ok('a reserved folder name reaps nothing', objects.has(`audio/${OWNER}/d2d/memo.webm`));
  ok('a folder under another company\'s uid is never reaped, even for the duplicate\'s id', objects.has(`documents/${OTHER}/dupL/x.pdf`));

  // 13e. an id that was re-created after the duplicate was removed is a live customer's: its folder is left alone
  await mergedPair();
  await removeFromTrash('dupL');
  put('leads/dupL', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });
  await removeFromTrash('keepL');
  ok('a duplicate id that someone re-created is left alone when the kept customer is removed', reapable('dupL').length === 3, JSON.stringify(reapable('dupL')));

  // 13f. a merge trail that cannot be read is never guessed at
  await mergedPair();
  await removeFromTrash('dupL');
  failTrailRead = true;
  await removeFromTrash('keepL');
  failTrailRead = false;
  ok('kept customer removed while the merge trail is unreadable: the duplicate\'s files are kept, the kept customer\'s own still go', reapable('dupL').length === 3 && reapable('keepL').length === 0, JSON.stringify({ d: reapable('dupL'), k: reapable('keepL') }));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n14. a four-customer chain A -> B -> C -> D: the first owner\'s stamp survives every later merge');
  reset();
  seedLead('aL', 'A'); seedLead('bL', 'B'); seedLead('cL', 'C');
  await merge('bL', 'aL'); await merge('cL', 'bL'); await merge('dL', 'cL');
  const stampOf = (k) => (store.get(k) || {}).pathLeadId;
  ok('A\'s documents rows still say A after three merges', stampOf('leads/dL/documents/doc-A') === 'aL' && stampOf('leads/dL/documents/inv-A') === 'aL', JSON.stringify([stampOf('leads/dL/documents/doc-A'), stampOf('leads/dL/documents/inv-A')]));
  ok('A\'s review link, signing link and envelope still say A', stampOf('report_share_tokens/REVIEWATOKEN1') === 'aL' && stampOf('doc_sign_tokens/SIGNATOKEN12345') === 'aL' && stampOf('esign_envelopes/ENVA0001') === 'aL', JSON.stringify([stampOf('report_share_tokens/REVIEWATOKEN1'), stampOf('doc_sign_tokens/SIGNATOKEN12345'), stampOf('esign_envelopes/ENVA0001')]));
  ok('B\'s rows say B and C\'s rows say C (each is the first owner of its own)', stampOf('leads/dL/documents/doc-B') === 'bL' && stampOf('esign_envelopes/ENVB0001') === 'bL' && stampOf('leads/dL/documents/doc-C') === 'cL' && stampOf('esign_envelopes/ENVC0001') === 'cL');
  r = await viewHtml('dL', 'doc-A');
  ok('A\'s document opens on D', !r.e && /contract aL/.test(r.v.html), r.e && r.e.message);
  r = await viewHtml('dL', 'doc-C');
  ok('C\'s document opens on D', !r.e && /contract cL/.test(r.v.html), r.e && r.e.message);
  r = await signerOpens('ESIGNATOKEN1234');
  ok('A\'s envelope loads for the signer on D', r.code === 200 && r.hasPdf, JSON.stringify(r));
  r = await reviewLink('REVIEWATOKEN1');
  ok('A\'s review link serves on D', r.code === 200 && r.isPdf, JSON.stringify(r));
  r = await homeownerSigns('SIGNATOKEN12345');
  ok('A\'s signing link loads on D', r.code === 200 && r.hasHtml, JSON.stringify(r));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n15. signing a merged item: the e-sign signer completes it, the homeowner submits the signing link');
  // 15a. an envelope in flight when the merge happens, on a real PDF with one signature field
  const { PDFDocument } = require(path.join(FN, 'node_modules', 'pdf-lib'));
  const blankPdf = await PDFDocument.create(); blankPdf.addPage([612, 792]);
  const realPdf = Buffer.from(await blankPdf.save());
  const digest = (b) => require('crypto').createHash('sha256').update(b).digest('hex');
  const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  reset();
  const envSrc = `esign/${OWNER}/dupL/ENVSIGN001/source.pdf`;
  putFile(envSrc, realPdf, 'application/pdf');
  put('esign_envelopes/ENVSIGN001', { leadId: 'dupL', ownerUid: OWNER, companyId: OWNER, status: 'sent', title: 'Change order', sourcePath: envSrc, sourceSha256: digest(realPdf),
    pages: [{ w: 612, h: 792, rotation: 0 }], pageCount: 1,
    signers: [{ id: 's1', name: 'Pat Doe', email: 'pat@example.test', status: 'pending', order: 1 }],
    fields: [{ id: 'sig', type: 'signature', page: 0, x: 72, y: 100, w: 200, h: 50, required: true, label: '', role: 'signer' }], audit: [] });
  put('esign_tokens/ESIGNSIGNTOKEN12', { envelopeId: 'ENVSIGN001', signerId: 's1', status: 'pending', ownerUid: OWNER });
  await merge('keepL', 'dupL');
  ok('the in-flight envelope was re-pointed to the kept customer and stamped', store.get('esign_envelopes/ENVSIGN001').leadId === 'keepL' && store.get('esign_envelopes/ENVSIGN001').pathLeadId === 'dupL');
  const signed = await hit('POST', '/esignsubmit', { token: 'ESIGNSIGNTOKEN12', consent: true, signerName: 'Pat Doe', values: { sig: { png: PNG1 } } });
  ok('the signer submits the merged envelope and it completes', signed.code === 200 && signed.json && signed.json.complete === true, JSON.stringify([signed.code, signed.json]));
  const envDone = store.get('esign_envelopes/ENVSIGN001');
  ok('the envelope reads completed', envDone.status === 'completed', envDone.status);
  ok('the signed copy is written beside the source, in the duplicate\'s own folder', envDone.signedPath === `esign/${OWNER}/dupL/ENVSIGN001/signed.pdf` && objects.has(`esign/${OWNER}/dupL/ENVSIGN001/signed.pdf`), String(envDone.signedPath));
  ok('and not in a folder the source is not in', !objects.has(`esign/${OWNER}/keepL/ENVSIGN001/signed.pdf`));

  // 15b. a signing link the merge moved: the homeowner submits it
  const SIGN_ORIGINAL = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Roofing Agreement</title></head>
<body>
  <h1>Roofing Agreement</h1>
  <p>Prepared for the homeowner.</p>
  <div class="nbd-sig-block" data-nbd-sig="homeowner" data-label="Homeowner" data-required="true">
    <div class="nbd-sig-label">Homeowner</div>
    <canvas class="nbd-sig-canvas"></canvas>
    <div class="nbd-sig-controls">
      <button type="button" data-nbd-sig-action="clear">Clear</button>
      <span class="nbd-sig-state"></span>
    </div>
    <div class="nbd-sig-print-name">Print Name &amp; Date</div>
  </div>
</body></html>`;
  // What the signature widget does to the served page when the homeowner signs.
  const widgetSigned = SIGN_ORIGINAL
    .replace('<canvas class="nbd-sig-canvas"></canvas>', `<img src="${PNG1}" alt="Homeowner" class="nbd-sig-img">`)
    .replace(/<div class="nbd-sig-controls">[\s\S]*?<\/span>\s*<\/div>/, '<div class="nbd-sig-date">Signed December 17, 2026</div>')
    .replace('data-nbd-sig="homeowner"', 'data-nbd-sig="homeowner" data-nbd-sig-finalized="1" data-nbd-sig-signed-at="2026-12-17T15:00:00.000Z"');
  reset();
  const signHp = htmlPathFor(OWNER, 'dupL', 'doc-S');
  putFile(signHp, SIGN_ORIGINAL);
  put('leads/dupL/documents/doc-S', { typeName: 'Contract', type: 'estimate', status: 'sent', htmlPath: signHp });
  put('doc_sign_tokens/SIGNSUBTOKEN1234', { leadId: 'dupL', ownerUid: OWNER, mintedBy: OWNER, docId: 'doc-S', htmlPath: signHp, status: 'pending', docType: 'estimate', consentAsked: false, signerName: 'Pat Doe' });
  seedLead('thirdL', 'T');
  put('doc_sign_tokens/SIGNSUBBADTOKEN1', { leadId: 'dupL', ownerUid: OWNER, mintedBy: OWNER, docId: 'doc-S', htmlPath: htmlPathFor(OWNER, 'thirdL', 'doc-T'), status: 'pending', docType: 'estimate', consentAsked: false });
  await merge('keepL', 'dupL');
  ok('the signing link was re-pointed to the kept customer and stamped', store.get('doc_sign_tokens/SIGNSUBTOKEN1234').leadId === 'keepL' && store.get('doc_sign_tokens/SIGNSUBTOKEN1234').pathLeadId === 'dupL');
  // The same link, but aimed at a third customer's file: the stamp names dupL and the file is not dupL's.
  put('doc_sign_tokens/SIGNSUBBADTOKEN1', Object.assign({}, store.get('doc_sign_tokens/SIGNSUBBADTOKEN1'), { leadId: 'keepL', pathLeadId: 'dupL' }));
  const refused = await hit('POST', '/signsubmit', { token: 'SIGNSUBBADTOKEN1', signedHtml: widgetSigned });
  ok('a signing link aimed at a third customer\'s file is refused on submit and its link is not used up', refused.code === 410 && store.get('doc_sign_tokens/SIGNSUBBADTOKEN1').status === 'pending', JSON.stringify([refused.code, store.get('doc_sign_tokens/SIGNSUBBADTOKEN1').status]));
  const sent = await hit('POST', '/signsubmit', { token: 'SIGNSUBTOKEN1234', signedHtml: widgetSigned });
  ok('the homeowner submits the merged signing link and it is recorded', sent.code === 200 && sent.json && sent.json.ok === true, JSON.stringify([sent.code, sent.json]));
  ok('the link is used up', store.get('doc_sign_tokens/SIGNSUBTOKEN1234').status === 'signed');
  ok('the signed copy is stored at the document\'s own file, in the duplicate\'s folder', objects.get(signHp).body.toString('utf8').indexOf(PNG1) !== -1);
  const keptRow = store.get('leads/keepL/documents/doc-S') || {};
  ok('the kept customer\'s document row reads signed and still points at that file', keptRow.status === 'signed' && keptRow.htmlPath === signHp && keptRow.pathLeadId === 'dupL', JSON.stringify([keptRow.status, keptRow.htmlPath, keptRow.pathLeadId]));
  ok('nothing was written into a folder of the kept customer', [...objects.keys()].every((k) => k.indexOf('/keepL/') === -1));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n16. a ".." inside a file NAME is not traversal; a ".." SEGMENT, an encoded separator or a backslash still is');
  const PLAIN = require(path.join(FN, 'path-owner.js')).plainPath;
  const names = ['documents/u1/L1/doc.html', 'documents/u1/L1/Roof..v2.pdf', 'docs/u1/L1_Smith..pdf', 'documents/u1/L1/..hidden.pdf', 'documents/u1/L1/a...b.pdf'];
  ok('plain paths pass, with double dots inside a name included', names.every((p) => PLAIN(p) === true), JSON.stringify(names.filter((p) => PLAIN(p) !== true)));
  const bad = ['documents/u1/L1/../L2/x.pdf', '../x.pdf', 'documents/u1/..', 'documents/u1/./L1/x.pdf', 'documents/u1/L1/x.pdf/..',
    'documents/u1/L1/%2e%2e/x.pdf', 'documents/u1/L1/..%2fL2%2fx.pdf', 'documents/u1/L1/%2E%2E%5Cx.pdf', 'documents\\u1\\L1\\x.pdf', 'documents//u1/L1/x.pdf', '/documents/u1/L1/x.pdf', 'documents/u1/L1/', 'documents/u1/L1/x\0.pdf', '', null, 42];
  ok('traversal segments, encoded separators, backslashes, empty segments, NULs and non-strings are refused', bad.every((p) => PLAIN(p) === false), JSON.stringify(bad.filter((p) => PLAIN(p) !== false)));
  reset();
  const dots = seedLead('dupL', 'D');
  const dotsHtml = htmlPathFor(OWNER, 'dupL', 'Roof..v2'); const dotsPdf = `documents/${OWNER}/dupL/Roof..v2.pdf`;
  putFile(dotsHtml, HTML('dupL', 'Roof..v2')); putFile(dotsPdf, PDF, 'application/pdf');
  put('leads/dupL/documents/doc-R', { typeName: 'Contract', type: 'estimate', htmlPath: dotsHtml });
  put('leads/dupL/documents/inv-R', { name: 'Roof.pdf', filename: 'Roof.pdf', type: 'application/pdf', pdfPath: dotsPdf });
  put('report_share_tokens/REVIEWDOTSTOKEN', { kind: 'lead_document', purpose: 'estimate_review', leadId: 'dupL', ownerUid: OWNER, companyId: OWNER, documentId: 'inv-R', storagePath: dotsPdf, filename: 'Roof.pdf', status: 'active' });
  await merge('keepL', 'dupL');
  r = await viewHtml('keepL', 'doc-R');
  ok('after the merge a document named Roof..v2 opens on the kept customer', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('keepL', 'inv-R');
  ok('...and so does its filed PDF', !r.e && /signed/.test(r.v.url), r.e && r.e.message);
  r = await reviewLink('REVIEWDOTSTOKEN');
  ok('...and a review link to that PDF serves it', r.code === 200 && r.isPdf, JSON.stringify(r));
  put('leads/keepL/documents/forgeDots', { typeName: 'x', htmlPath: `documents/${OWNER}/dupL/..%2fthirdL%2fdoc-T.html`, pathLeadId: 'dupL' });
  r = await viewHtml('keepL', 'forgeDots');
  ok('an encoded-separator path is still refused for a real merged owner', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n17. the orphan sweep script leaves a removed merged duplicate\'s folders alone (admin script, run here on fakes)');
  const SW = require(path.join(__dirname, '..', 'scripts', 'sweep-orphan-lead-artifacts.js'));
  reset();
  const MERGED = 'mergedDup00000000001', GONE = 'goneLead000000000002', LIVE = 'liveLead000000000003';
  put('leads/' + LIVE, { userId: OWNER, companyId: OWNER });
  put('customer_merges/sweepM1', { companyId: OWNER, keepId: LIVE, dupId: MERGED });
  const file = (n) => ({ name: n, metadata: {} });
  const sweepFiles = [file(`documents/${OWNER}/${MERGED}/doc.html`), file(`audio/${OWNER}/${MERGED}/R1.webm`), file(`documents/${OWNER}/${GONE}/doc.html`), file(`documents/${OWNER}/${LIVE}/doc.html`)];
  const sorted = await SW.classifyObjects(sweepFiles, SW.makeLeadChecker(db));
  const names17 = (list) => list.map((o) => o.file.name).sort();
  ok('a lead with no row and no merge trail is an orphan, as before', JSON.stringify(names17(sorted.orphans)) === JSON.stringify([`documents/${OWNER}/${GONE}/doc.html`]), JSON.stringify(names17(sorted.orphans)));
  ok('a removed merged duplicate\'s files are listed as merged away, never as orphans', JSON.stringify(names17(sorted.mergedAway)) === JSON.stringify([`audio/${OWNER}/${MERGED}/R1.webm`, `documents/${OWNER}/${MERGED}/doc.html`]), JSON.stringify(names17(sorted.mergedAway)));
  ok('a live lead\'s files are neither', sorted.orphans.concat(sorted.mergedAway).every((o) => o.leadId !== LIVE));
  failTrailRead = true;
  let swept = null; let sweepErr = null;
  try { swept = await SW.classifyObjects([file(`documents/${OWNER}/${GONE}/doc.html`)], SW.makeLeadChecker(db)); } catch (e) { sweepErr = e; }
  failTrailRead = false;
  ok('an unreadable merge trail aborts the run, never reads as "no trail" and never makes an orphan', !!sweepErr && !swept, sweepErr ? sweepErr.message : JSON.stringify(swept && swept.orphans.length));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n18. a removed duplicate\'s kept files cannot be read through its id once ANOTHER company re-creates it');
  // Round 4 (2026-12-17). The readers check the lead-id segment of documents/<uid>/<lead>/..., and a lead's id is its
  // creator's choice: once the duplicate is removed from Trash its id is free for anyone to create again. Before the
  // merge decision its files were reaped with it. Now they stay for the kept customer, so the uid segment has to say whose
  // they are: somebody in the reading lead's own tenant (the owner, the company id, a users/{uid}.companyId member).
  const OTHERAUTH = { uid: OTHER, token: {} };
  const keptGhost = async () => {
    reset();
    const gf = seedLead('dupL', 'D');
    seedLead('keepL', 'K');
    await merge('keepL', 'dupL');
    await removeFromTrash('dupL');
    // Another company re-creates the freed id as its own lead and plants rows that name the kept files.
    put('leads/dupL', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });
    put('leads/dupL/documents/plantH', { typeName: 'Contract', ...SHARED, htmlPath: gf.hp });
    put('leads/dupL/documents/plantP', { name: 'x.pdf', filename: 'x.pdf', type: 'application/pdf', pdfPath: gf.pp });
    put('portal_tokens/PORTALPLANT0001', { leadId: 'dupL', ownerUid: OTHER, companyId: OTHER });
    return gf;
  };
  const ghost = await keptGhost();
  ok('baseline: the removed duplicate\'s files are still in Storage for the kept customer', objects.has(ghost.hp) && objects.has(ghost.pp));
  r = await viewHtml('keepL', 'doc-D');
  ok('...and the kept customer still opens the merged document', !r.e && /contract dupL/.test(r.v.html), r.e && r.e.message);
  r = await viewHtml('dupL', 'plantH', OTHERAUTH);
  ok('View refuses the other company\'s lead that names the kept document', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened another company\'s contract');
  r = await viewPdf('dupL', 'plantP', OTHERAUTH);
  ok('the filed-PDF link is refused for the other company too', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : JSON.stringify(r.v));
  r = await sendForReview('dupL', 'plantP', OTHERAUTH);
  ok('Send for review will not mint a link to the other company\'s PDF', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted ' + JSON.stringify(r.v));
  ok('...and no review link was written', ![...store.keys()].some((k) => k.startsWith('report_share_tokens/') && store.get(k).leadId === 'dupL' && store.get(k).ownerUid === OTHER));
  r = await portalDoc('PORTALPLANT0001', 'plantH');
  ok('the homeowner portal of that lead gets nothing of it', r.code === 500 && !r.hasHtml, JSON.stringify(r));

  // The same four readers, for the people who really are in the lead's tenant.
  const SOLO = 'soloUid77', ADMINU = 'platformAdm5', STRAY = 'strayUid42';
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/repL', { userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
  const rf = seedLead('repL', 'R', REPB);
  put('leads/repL/documents/doc-R', { typeName: 'Contract', ...SHARED, htmlPath: rf.hp });
  put('portal_tokens/PORTALREPTOKEN1', { leadId: 'repL', ownerUid: OWNER, companyId: OWNER });
  r = await viewHtml('repL', 'doc-R');
  ok('a document a rep of the lead\'s company made opens for the owner', !r.e && /contract repL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('repL', 'inv-R');
  ok('...and so does that rep\'s filed PDF', !r.e && /signed/.test(r.v.url), r.e && r.e.message);
  r = await sendForReview('repL', 'inv-R');
  ok('...Send for review works on it', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  r = await portalDoc('PORTALREPTOKEN1', 'doc-R');
  ok('...and the homeowner portal opens it', r.code === 200 && r.hasHtml, JSON.stringify(r));
  put('leads/soloL', { userId: SOLO, companyId: SOLO, firstName: 'Pat', lastName: 'Doe' });
  seedLead('soloL', 'S', SOLO);
  r = await viewHtml('soloL', 'doc-S', { uid: SOLO, token: {} });
  ok('a solo owner\'s own document opens (the uid is the lead\'s owner and its company id)', !r.e && /contract soloL/.test(r.v.html), r.e && r.e.message);
  put('leads/oldL', { userId: OWNER, firstName: 'Pat', lastName: 'Doe' }); // a lead written before companyId was stamped on leads
  seedLead('oldL', 'G');
  r = await viewHtml('oldL', 'doc-G');
  ok('a lead with no companyId still opens its owner\'s own document (no users read needed)', !r.e && /contract oldL/.test(r.v.html), r.e && r.e.message);
  put('leads/oldL/documents/doc-G', Object.assign({}, store.get('leads/oldL/documents/doc-G'), SHARED));
  put('portal_tokens/PORTALOLDTOKEN01', { leadId: 'oldL', ownerUid: OWNER, companyId: OWNER });
  r = await portalDoc('PORTALOLDTOKEN01', 'doc-G');
  ok('...and so does that lead\'s homeowner portal (no caller there: the lead\'s own owner uid passes on its own)', r.code === 200 && r.hasHtml, JSON.stringify(r));
  put('leads/repL/documents/stray', { typeName: 'Contract', ...SHARED, htmlPath: `documents/${STRAY}/repL/doc-X.html` });
  put('leads/repL/documents/strayP', { name: 'x.pdf', type: 'application/pdf', pdfPath: `documents/${STRAY}/repL/inv-X.pdf` });
  putFile(`documents/${STRAY}/repL/doc-X.html`, '<html>stray</html>'); putFile(`documents/${STRAY}/repL/inv-X.pdf`, PDF, 'application/pdf');
  r = await viewHtml('repL', 'stray');
  ok('a uid that is nobody in the lead\'s company is refused on the lead\'s own id', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  // A uid that IS a user of ANOTHER company is not in the tenant either, the same uid is once its users document says
  // it is (so the refusals are the check, not the fixture), and a users document that cannot be read fails closed.
  put('users/' + STRAY, { companyId: OTHER });
  r = await viewHtml('repL', 'stray');
  ok('...also when that uid is a user of ANOTHER company', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  put('users/' + STRAY, { companyId: OWNER });
  r = await viewHtml('repL', 'stray');
  ok('...and the same uid opens once its users document says it belongs to the lead\'s company', !r.e, r.e && r.e.message);
  failUserRead = true;
  r = await viewHtml('repL', 'stray');
  failUserRead = false;
  ok('a users document that cannot be read counts as "not in the tenant" (fails closed)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  store.delete('users/' + STRAY);
  r = await viewPdf('repL', 'strayP');
  ok('...for the PDF link as well', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');
  r = await sendForReview('repL', 'strayP');
  ok('...and Send for review', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  put('leads/repL/documents/strayQ', { typeName: 'Contract', ...SHARED, htmlPath: `documents/${STRAY}/repL/doc-X.html` });
  r = await portalDoc('PORTALREPTOKEN1', 'strayQ');
  ok('...and the portal', r.code === 500, JSON.stringify(r));
  const adminHp = htmlPathFor(ADMINU, 'repL', 'doc-A'); const adminPdf = `documents/${ADMINU}/repL/inv-A.pdf`;
  putFile(adminHp, HTML('repL', 'doc-A')); putFile(adminPdf, PDF, 'application/pdf');
  put('leads/repL/documents/doc-A', { typeName: 'Contract', type: 'estimate', htmlPath: adminHp });
  put('leads/repL/documents/inv-A', { name: 'a.pdf', type: 'application/pdf', pdfPath: adminPdf });
  r = await viewHtml('repL', 'doc-A', { uid: ADMINU, token: { role: 'admin' } });
  ok('a platform admin still opens a document made under their own uid (their own folder is theirs to read)', !r.e && /contract repL/.test(r.v.html), r.e && r.e.message);
  r = await viewPdf('repL', 'inv-A', { uid: ADMINU, token: { role: 'admin' } });
  ok('...and the filed PDF', !r.e, r.e && r.e.message);
  r = await sendForReview('repL', 'inv-A', { uid: ADMINU, token: { role: 'admin' } });
  ok('...and Send for review', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  r = await viewHtml('repL', 'doc-A');
  ok('...but the same file is not opened for somebody else on that lead', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'opened');

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n19. the recordings retention cron still expires a merged duplicate\'s call audio');
  // A merge copies the duplicate's recordings rows onto the kept customer; the audio stays under audio/<uid>/<dup>/. The
  // cron deletes an audio object only when the row sits at the lead whose folder holds it, which the copy does not. So once
  // the duplicate was removed from Trash (its own row gone) nothing expired that audio while the kept customer lived.
  const audioAt = (uid, lead, rec) => `audio/${uid}/${lead}/${rec}.webm`;
  const seedRec = (lead, id, extra, uid) => {
    const ap = audioAt(uid || OWNER, lead, id);
    putFile(ap, 'invented audio bytes', 'audio/webm');
    put(`leads/${lead}/recordings/${id}`, Object.assign({ status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: ap }, extra || {}));
    return ap;
  };
  const runRetention = () => VIM.recordingRetentionCron.run({});
  const trailOf = (dup) => [...store.keys()].find((k) => k.startsWith('customer_merges/') && store.get(k).dupId === dup);

  // 19a. one merge: the copy expires the audio the duplicate's removal left behind
  reset();
  const recA = seedRec('dupL', 'R1');
  await merge('keepL', 'dupL');
  ok('the copied recordings row is stamped with the folder its audio is in', (store.get('leads/keepL/recordings/R1') || {}).pathLeadId === 'dupL', JSON.stringify(store.get('leads/keepL/recordings/R1')));
  await removeFromTrash('dupL');
  ok('baseline: the duplicate is removed, its audio is kept for the kept customer, the kept customer\'s copy of the row is there', objects.has(recA) && store.has('leads/keepL/recordings/R1'));
  await runRetention();
  ok('the cron deletes the audio through the kept customer\'s copy when its time is up', !objects.has(recA), objects.has(recA) ? 'audio still in Storage' : '');
  ok('...and then the row', !store.has('leads/keepL/recordings/R1'));

  // 19b. rows copied before the stamp existed carry only mergedFromLeadId
  reset();
  const recB = seedRec('dupL', 'R1');
  await merge('keepL', 'dupL');
  delete store.get('leads/keepL/recordings/R1').pathLeadId;
  delete store.get('leads/keepL/recordings/R1').companyId;   // and a row older still has no companyId: the lead's company decides
  await removeFromTrash('dupL');
  await runRetention();
  ok('a copy made before the stamp existed (mergedFromLeadId only, no companyId) expires its audio too', !objects.has(recB));

  // 19c. what must never be deleted
  reset();
  const recThird = seedRec('thirdL', 'R7', { status: 'complete', hardDeleteAt: null });   // not due: only a forged row would reach it
  const recOwn = seedRec('keepL', 'R9');
  put('leads/keepL/recordings/forgeR', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recThird, pathLeadId: 'thirdL', mergedFromLeadId: 'thirdL' });
  put('leads/keepL/recordings/R7', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recThird, pathLeadId: 'thirdL' });
  await runRetention();
  ok('a row that claims a lead which was never merged into this one deletes none of that lead\'s audio', objects.has(recThird), 'a third lead\'s audio was deleted');
  ok('...and the row itself still goes, as every expired row does', !store.has('leads/keepL/recordings/forgeR') && !store.has('leads/keepL/recordings/R7'));
  ok('a recording at the lead it names expires as before', !objects.has(recOwn) && !store.has('leads/keepL/recordings/R9'));

  reset();
  const recC = seedRec('dupL', 'R1');
  await merge('keepL', 'dupL');
  await removeFromTrash('dupL');
  const tk = trailOf('dupL'); const tv = store.get(tk);
  store.delete(tk);
  await runRetention();
  ok('with no merge trail on record the claim is not believed: the audio is kept', objects.has(recC));
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  store.set(tk, Object.assign({}, tv, { companyId: OTHER }));
  await runRetention();
  ok('a trail written for another company is not believed either', objects.has(recC));
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  store.set(tk, Object.assign({}, tv, { keepId: 'thirdL' }));
  await runRetention();
  ok('a trail that merged the lead into a different customer is not believed', objects.has(recC));
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  store.set(tk, tv);
  failTrailRead = true;
  await runRetention();
  failTrailRead = false;
  ok('a trail that cannot be read keeps the audio', objects.has(recC));
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  put('leads/keepL/recordings/zzz', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  store.delete('leads/keepL/recordings/R1');
  await runRetention();
  ok('a row whose id is neither the recording\'s nor its merge-renamed copy does not delete that audio', objects.has(recC));
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recC, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  await runRetention();
  ok('...and the real copy, with the real trail, deletes it (the refusals above are the checks, not the fixture)', !objects.has(recC));

  // ...and a row on the kept customer that names the duplicate's audio but was never copied by the merge (no stamp at all) is not one
  reset();
  const recLoose = seedRec('dupL', 'R1');
  await merge('keepL', 'dupL');
  await removeFromTrash('dupL');
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recLoose });
  await runRetention();
  ok('a row that names the duplicate\'s audio with no merge stamp on it deletes nothing of it (the trail alone is not enough)', objects.has(recLoose));

  // 19d. the audio's uid segment must be somebody in the kept customer's tenant
  reset();
  const recAlien = seedRec('dupL', 'R1', null, OTHER);      // audio/<another company's uid>/dupL/R1.webm
  store.delete('leads/dupL/recordings/R1');                 // not through the duplicate's own row: only the claim below reaches it
  put('leads/keepL/recordings/R1', { status: 'soft_deleted', hardDeleteAt: 1000, companyId: OWNER, userId: OWNER, audioPath: recAlien, pathLeadId: 'dupL', mergedFromLeadId: 'dupL' });
  put('customer_merges/trailAlien', { companyId: OWNER, keepId: 'keepL', dupId: 'dupL' });
  await runRetention();
  ok('audio under another company\'s uid is never deleted through a merged row', objects.has(recAlien));

  // 19e. the copy of a recording the kept customer already had an id for is renamed; its audio still expires
  reset();
  const recDupE = seedRec('dupL', 'R1');
  const recKeepE = seedRec('keepL', 'R1', { status: 'complete', hardDeleteAt: null });
  await merge('keepL', 'dupL');
  ok('the copy took the merge\'s renamed id', store.has('leads/keepL/recordings/m_dupL_R1'), JSON.stringify([...store.keys()].filter((k) => k.indexOf('/recordings/') !== -1)));
  await removeFromTrash('dupL');
  await runRetention();
  ok('the renamed copy expires the duplicate\'s audio', !objects.has(recDupE));
  ok('...and not the kept customer\'s own recording of the same id', objects.has(recKeepE) && store.has('leads/keepL/recordings/R1'));

  // 19f. a chain A -> B -> C: the audio is in A's folder, the copy on C
  reset();
  const recChainA = seedRec('aL', 'R1'); const recChainB = seedRec('bL', 'R2');
  await merge('bL', 'aL'); await merge('cL', 'bL');
  ok('after two merges C\'s copy of A\'s recording still says A', (store.get('leads/cL/recordings/R1') || {}).pathLeadId === 'aL' && (store.get('leads/cL/recordings/R2') || {}).pathLeadId === 'bL', JSON.stringify([store.get('leads/cL/recordings/R1'), store.get('leads/cL/recordings/R2')]));
  await removeFromTrash('aL'); await removeFromTrash('bL');
  await runRetention();
  ok('the audio of both earlier customers expires through the last one', !objects.has(recChainA) && !objects.has(recChainB), JSON.stringify([objects.has(recChainA), objects.has(recChainB)]));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n20. removing the kept customer after its duplicate: a folder under a rep only the duplicate knew is reaped too');
  // The kept customer's removal looks for a removed duplicate's folders under the uids its own data names. A rep of the
  // company whose uid only the DUPLICATE's lead document carried (no copied row names it) was never looked in. The merge
  // now writes the duplicate's owner uid on its customer_merges row (the trail only the server writes).
  const repLeft = async () => {
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('leads/dupL', { userId: REPB, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
    const left = { audio: `audio/${REPB}/dupL/memo1.webm`, photo: `photos/${REPB}/dupL/p1.jpg`, other: `audio/${OWNER}/dupL/memo2.webm`, keeper: `audio/${OWNER}/keepL/memo3.webm` };
    putFile(left.audio, 'invented audio', 'audio/webm'); putFile(left.photo, 'invented photo', 'image/jpeg'); putFile(left.other, 'invented audio', 'audio/webm');
    putFile(left.keeper, 'invented audio', 'audio/webm');   // the kept customer's own, named by no row: only the folder sweep finds it
    put('photos/p1', { leadId: 'dupL', userId: REPB, companyId: OWNER, storagePath: left.photo });
    put('leads/dupL/notes/n1', { text: 'synthetic' });
    await merge('keepL', 'dupL');
    return left;
  };
  let left = await repLeft();
  const trail20 = store.get(trailOf('dupL'));
  ok('the merge records the duplicate\'s owner uid on its trail row, next to the ids it always had', trail20.dupUserId === REPB && trail20.keepId === 'keepL' && trail20.dupId === 'dupL' && trail20.companyId === OWNER, JSON.stringify(trail20));
  ok('...and the back-links are written as before', store.get('leads/dupL').mergedInto === 'keepL' && JSON.stringify(store.get('leads/keepL').mergedLeadIds) === '["dupL"]');
  await removeFromTrash('dupL');
  ok('baseline: the duplicate removed first, every file stays for the kept customer', objects.has(left.audio) && objects.has(left.photo) && objects.has(left.other));
  await removeFromTrash('keepL');
  ok('then the kept customer is removed: the rep\'s audio and photo folders of the duplicate are reaped', !objects.has(left.audio) && !objects.has(left.photo), JSON.stringify([objects.has(left.audio), objects.has(left.photo)]));
  ok('...and the owner\'s folder of the duplicate, as before', !objects.has(left.other));
  ok('...and the kept customer\'s own folder (an object no row names)', !objects.has(left.keeper));

  // A trail row written before the merge recorded the uid has none: it behaves as it did, and does not fail.
  left = await repLeft();
  delete store.get(trailOf('dupL')).dupUserId;
  await removeFromTrash('dupL');
  await removeFromTrash('keepL');
  ok('a trail row with no dupUserId reaps what it always did (the owner\'s folder) and keeps the rest for a hand look', !objects.has(left.other) && objects.has(left.audio) && objects.has(left.photo), JSON.stringify([objects.has(left.other), objects.has(left.audio), objects.has(left.photo)]));

  // The uid on the row is a candidate, checked against the kept customer's company like every other uid.
  const alienAudio = `audio/${OTHER}/dupL/memo9.webm`; const strayAudio = `audio/strayUid42/dupL/memo8.webm`; const noneAudio = `audio/noUserUid77/dupL/memo7.webm`;
  for (const [what, uid] of [['another company\'s uid', OTHER], ['a user of another company', 'strayUid42'], ['a uid with no users document', 'noUserUid77'], ['a number', 42], ['a path', OWNER + '/../' + OTHER]]) {
    left = await repLeft();
    putFile(alienAudio, 'invented audio', 'audio/webm'); putFile(strayAudio, 'invented audio', 'audio/webm'); putFile(noneAudio, 'invented audio', 'audio/webm');
    put('users/strayUid42', { companyId: OTHER });
    store.get(trailOf('dupL')).dupUserId = uid;
    await removeFromTrash('dupL');
    await removeFromTrash('keepL');
    ok('a recorded uid that is ' + what + ' is never listed', objects.has(alienAudio) && objects.has(strayAudio) && objects.has(noneAudio), JSON.stringify([objects.has(alienAudio), objects.has(strayAudio), objects.has(noneAudio)]));
    ok('...and the rep\'s own folders are then only found the way they were before (kept for a hand look)', objects.has(left.audio) && objects.has(left.photo) && !objects.has(left.other));
  }

  // A duplicate that has no owner on record writes no empty field.
  reset();
  put('leads/dupL', { companyId: OWNER, firstName: 'Pat', lastName: 'Doe' });
  await merge('keepL', 'dupL');
  ok('a duplicate with no userId leaves the field off the trail row', !('dupUserId' in store.get(trailOf('dupL'))), JSON.stringify(store.get(trailOf('dupL'))));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n21. a merge trail that fails PART-WAY reaps only the duplicates it had already verified');
  // A -> B -> C, A and B removed from Trash while C lives (their files stay), then C removed. The first trail read finds B,
  // the second (what went into B) fails: B's folders are reaped, A's are kept, and the log line says what was left.
  reset();
  seedLead('aL', 'A'); seedAudio('aL'); seedLead('bL', 'B'); seedAudio('bL'); seedLead('cL', 'C');
  await merge('bL', 'aL'); await merge('cL', 'bL');
  await removeFromTrash('aL'); await removeFromTrash('bL');
  trailReadsLeft = 1;
  await removeFromTrash('cL');
  trailReadsLeft = null;
  ok('the duplicate verified before the failure is reaped, the one behind it is kept, the removed customer\'s own goes', reapable('bL').length === 0 && reapable('aL').length === 3 && reapable('cL').length === 0, JSON.stringify({ a: reapable('aL'), b: reapable('bL'), c: reapable('cL') }));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n22. a kept customer\'s id created again by ANOTHER company does not hold the duplicate\'s files for ever');
  // The trail says dupL went into keepL, in company OWNER. When keepL is removed from Trash its id is free, and anybody can
  // create it again. A lead that exists is the keeper only when it is in the trail row's own company: otherwise another
  // company's customer would pin this company's files for as long as it lives.
  const PO = require(path.join(FN, 'path-owner.js'));
  const stateOfDup = async () => PO.mergedAwayState(db, 'dupL', store.get('leads/dupL'));
  await mergedPair();
  ok('baseline: the kept customer is alive in the same company, so the duplicate\'s files are held', (await stateOfDup()) === 'merged');
  await removeFromTrash('keepL');
  ok('the kept customer is removed from Trash: nobody holds the files any more', (await stateOfDup()) === 'not-merged', await stateOfDup());
  put('leads/keepL', { userId: OTHER, companyId: OTHER, firstName: 'Sam', lastName: 'Roe' });   // the id, created again by another company
  ok('another company\'s customer with the keeper\'s id is not the keeper the trail named', (await stateOfDup()) === 'not-merged', await stateOfDup());
  await removeFromTrash('dupL');
  ok('so removing the duplicate reaps its document, filed PDF and call audio', reapable('dupL').length === 0, JSON.stringify(reapable('dupL')));
  ok('...and the other company\'s customer is untouched', store.has('leads/keepL') && store.get('leads/keepL').companyId === OTHER);
  // The same id created again inside the SAME company is the keeper the trail named: the files stay.
  await mergedPair();
  await removeFromTrash('keepL');
  put('leads/keepL', { userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Doe' });
  ok('control: the id created again in the same company holds the files', (await stateOfDup()) === 'merged', await stateOfDup());
  await removeFromTrash('dupL');
  ok('...so removing the duplicate leaves its files', reapable('dupL').length === 3, JSON.stringify(reapable('dupL')));
  // Two customers merged into each other (one restored from Trash and merged the other way): the trail has a cycle. The walk ends
  // at the first customer it has already seen, so the answer is "nobody holds the files", not "unknown" after the hop cap.
  reset();
  store.delete('leads/dupL'); store.delete('leads/keepL');    // both removed from Trash
  put('customer_merges/cycA', { companyId: OWNER, keepId: 'keepL', dupId: 'dupL' });
  put('customer_merges/cycB', { companyId: OWNER, keepId: 'dupL', dupId: 'keepL' });
  const cycState = await PO.mergedAwayState(db, 'dupL', { userId: OWNER, companyId: OWNER, deleted: true, mergedInto: 'keepL' });
  ok('a trail that loops back on itself ends the walk: not held, not "unknown"', cycState === 'not-merged', cycState);

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n23. a link only the server writes is judged on its PATH too once a stamp is involved');
  // Review and secure links (report_share_tokens): the stamped owner must pass the reader's own folder test AND the path must be a
  // plain object name. The reader's test lets an encoded dot or separator in a file name through; the stamp does not.
  reset();
  seedLead('dupL', 'D');
  const encoded = [`documents/${OWNER}/dupL/Roof%2e%2ev2.pdf`, `documents/${OWNER}/dupL/a%2Fb.pdf`, `documents/${OWNER}/dupL/a%5cb.pdf`];
  const plainOk = `documents/${OWNER}/dupL/Roof.v2.pdf`;
  encoded.concat([plainOk]).forEach((p2) => putFile(p2, PDF, 'application/pdf'));
  const stampedReview = (id, p2, stamp) => put('report_share_tokens/' + id, Object.assign({ kind: 'lead_document', leadId: 'keepL', ownerUid: OWNER, companyId: OWNER, storagePath: p2, status: 'active', filename: 'x.pdf' }, stamp));
  stampedReview('REVIEWPLAINTOKE', plainOk, { pathLeadId: 'dupL' });
  r = await reviewLink('REVIEWPLAINTOKE');
  ok('control: a stamped review link to a plain file name serves it', r.code === 200 && r.isPdf, JSON.stringify(r));
  r = await secureLink(store.get('report_share_tokens/REVIEWPLAINTOKE'));
  ok('...and so does the secure-link guard', r && r.code === 200, JSON.stringify(r));
  for (let i = 0; i < encoded.length; i++) {
    stampedReview('REVIEWENCODED' + i + 'TK', encoded[i], { pathLeadId: 'dupL' });
    r = await reviewLink('REVIEWENCODED' + i + 'TK');
    ok('a stamped review link to ' + encoded[i].split('/').pop() + ' is refused (an encoded dot or separator in the name)', r.code === 404, JSON.stringify(r));
    r = await secureLink(store.get('report_share_tokens/REVIEWENCODED' + i + 'TK'));
    ok('...and the secure-link guard refuses it', r && r.code === 404, JSON.stringify(r));
    stampedReview('REVIEWOLDSTAMP' + i + 'K', encoded[i], { mergedFromLeadId: 'dupL' });
    r = await reviewLink('REVIEWOLDSTAMP' + i + 'K');
    ok('...also when only the older mergedFromLeadId names the owner', r.code === 404, JSON.stringify(r));
  }
  // A stamp that is not a lead id at all names nobody: the signing link and the review link are refused.
  const weird = ['../thirdL', '%2e%2e', 'dupL/../thirdL', '..'];
  for (let i = 0; i < weird.length; i++) {
    const wp2 = `documents/${OWNER}/${weird[i]}/doc-D.html`;
    putFile(wp2, '<html>x</html>');
    put('doc_sign_tokens/SIGNWEIRDSTAMP' + i + 'X', { leadId: 'keepL', pathLeadId: weird[i], ownerUid: OWNER, companyId: OWNER, docId: 'doc-D', htmlPath: wp2, status: 'pending' });
    r = await homeownerSigns('SIGNWEIRDSTAMP' + i + 'X');
    ok('a signing link stamped ' + JSON.stringify(weird[i]) + ' is refused', r.code === 410, JSON.stringify(r));
    stampedReview('REVIEWWEIRDSTAMP' + i, `documents/${OWNER}/${weird[i]}/x.pdf`, { pathLeadId: weird[i] });
    r = await reviewLink('REVIEWWEIRDSTAMP' + i);
    ok('...and so is a review link stamped ' + JSON.stringify(weird[i]), r.code === 404, JSON.stringify(r));
  }

  // An envelope's path is an exact string, so a stamp that is not a lead id (it holds a "/") could name a folder nested under the
  // duplicate's own and still match. The stamp has to be a single lead id.
  const envOf = (id, stamp, sp2) => {
    putFile(sp2, PDF, 'application/pdf');
    put('esign_envelopes/' + id, { leadId: 'keepL', pathLeadId: stamp, ownerUid: OWNER, companyId: OWNER, status: 'sent', sourcePath: sp2, title: 'x', signers: [{ id: 's1', name: 'P', email: 'p@example.test', status: 'pending', order: 1 }], fields: [], audit: [] });
    put('esign_tokens/TOK' + id, { envelopeId: id, signerId: 's1', status: 'pending', ownerUid: OWNER });
  };
  envOf('ENVSTAMPOK01', 'dupL', `esign/${OWNER}/dupL/ENVSTAMPOK01/source.pdf`);
  r = await signerOpens('TOKENVSTAMPOK01');
  ok('control: an envelope stamped with the duplicate\'s lead id loads for the signer', r.code === 200 && r.hasPdf, JSON.stringify(r));
  envOf('ENVSTAMPSUB1', 'dupL/sub', `esign/${OWNER}/dupL/sub/ENVSTAMPSUB1/source.pdf`);
  r = await signerOpens('TOKENVSTAMPSUB1');
  ok('an envelope stamped "dupL/sub" (a nested folder, not a lead id) is refused', r.code === 500, JSON.stringify(r));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n24. the orphan sweep script says which merged-away folders have no keeper left (a report line; it still deletes nothing)');
  // A lead id that is a dupId in customer_merges is never offered as an orphan. When the customer that held its files is gone too
  // and nothing was merged on from it, nothing names those folders any more: the dry-run lists them for a hand look.
  reset();
  const LIVE24 = 'liveKeeper000000000001', GONE24 = 'goneKeeper000000000002', MID24 = 'midKeeper00000000000003', ALIEN24 = 'alienKeeper00000000004';
  put('leads/' + LIVE24, { userId: OWNER, companyId: OWNER });
  put('leads/' + ALIEN24, { userId: OTHER, companyId: OTHER });
  const trail24 = (id, row) => put('customer_merges/' + id, row);
  const dup = (n) => 'removedDup' + n + '0000000000000';
  trail24('t1', { companyId: OWNER, keepId: LIVE24, dupId: dup(1) });                    // keeper alive
  trail24('t2', { companyId: OWNER, keepId: GONE24, dupId: dup(2) });                    // keeper gone, nothing after it
  trail24('t3', { companyId: OWNER, keepId: MID24, dupId: dup(3) });                     // keeper gone, but it went on into a live customer
  trail24('t3b', { companyId: OWNER, keepId: LIVE24, dupId: MID24 });
  trail24('t4', { companyId: OWNER, keepId: ALIEN24, dupId: dup(4) });                   // the keeper's id now belongs to another company
  trail24('t5', { keepId: GONE24, dupId: dup(5) });                                      // a row with no company: cannot be judged
  trail24('t7a', { companyId: OWNER, keepId: GONE24, dupId: dup(7) });                   // two trail rows: one keeper gone, one alive
  trail24('t7b', { companyId: OWNER, keepId: LIVE24, dupId: dup(7) });
  trail24('t8a', { companyId: OWNER, keepId: GONE24, dupId: dup(8) });                   // two trail rows, both keepers gone
  trail24('t8b', { companyId: OWNER, keepId: MID24 + 'x', dupId: dup(8) });
  trail24('t9a', { companyId: OWNER, keepId: 'cycleKeeper00000000001', dupId: dup(9) });  // a trail that loops: dup9 -> cycleKeeper -> dup9
  trail24('t9b', { companyId: OWNER, keepId: dup(9), dupId: 'cycleKeeper00000000001' });
  for (let i = 0; i < 10; i++) trail24('deep' + i, { companyId: OWNER, keepId: 'deepKeeper' + (i + 1) + '000000000000', dupId: i === 0 ? dup(6) : 'deepKeeper' + i + '000000000000' });   // a chain longer than the walk
  const f24 = (n) => file(`documents/${OWNER}/${dup(n)}/doc.html`);
  const sorted24 = await SW.classifyObjects([1, 2, 3, 4, 5, 6, 7, 8, 9].map(f24), SW.makeLeadChecker(db));
  const gone24 = sorted24.mergedAway.filter((o) => o.keeperGone).map((o) => o.leadId).sort();
  ok('every one of them is listed as merged away and none is an orphan', sorted24.mergedAway.length === 9 && sorted24.orphans.length === 0, JSON.stringify({ m: sorted24.mergedAway.length, o: sorted24.orphans.length }));
  ok('the duplicate whose keeper is gone with nothing after it is flagged', gone24.indexOf(dup(2)) !== -1, JSON.stringify(gone24));
  ok('so is the one whose keeper\'s id now belongs to another company', gone24.indexOf(dup(4)) !== -1, JSON.stringify(gone24));
  ok('a live keeper is not flagged', gone24.indexOf(dup(1)) === -1);
  ok('a gone keeper that went on into a live customer is not flagged', gone24.indexOf(dup(3)) === -1);
  ok('a trail row with no company is not flagged (it cannot be judged)', gone24.indexOf(dup(5)) === -1);
  ok('a chain longer than the walk is not flagged (unknown is kept quiet)', gone24.indexOf(dup(6)) === -1);
  ok('a duplicate with two trail rows is flagged only when every one of them has lost its keeper', gone24.indexOf(dup(7)) === -1 && gone24.indexOf(dup(8)) !== -1, JSON.stringify(gone24));
  ok('a trail that loops back on itself is flagged, not left "unknown"', gone24.indexOf(dup(9)) !== -1, JSON.stringify(gone24));
  ok('exactly those four are flagged', gone24.length === 4, JSON.stringify(gone24));
  trailReadsLeft = 1;   // the lead's own trail read works, the walk to its keeper fails
  let swept24 = null; let sweepErr24 = null;
  try { swept24 = await SW.classifyObjects([f24(2)], SW.makeLeadChecker(db)); } catch (e) { sweepErr24 = e; }
  trailReadsLeft = null;
  ok('a walk that cannot read the trail aborts the run, it is never read as "no keeper"', !!sweepErr24 && !swept24, sweepErr24 ? sweepErr24.message : JSON.stringify(swept24 && swept24.mergedAway.length));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n25. two small guards the review found unpinned: a foreign company\'s trail row, and a merged-in link from another rep');
  // (a) The walk from a removed customer to the one it went on into counts only trail rows of its OWN company.
  reset();
  put('leads/liveL', { userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Doe' });
  const goneLead = { userId: OWNER, companyId: OWNER, deleted: true, mergedInto: 'midGoneL' };
  put('customer_merges/own1', { companyId: OWNER, keepId: 'midGoneL', dupId: 'dupL' });          // dupL went into midGoneL (since removed)
  put('customer_merges/foreign1', { companyId: OTHER, keepId: 'liveL', dupId: 'midGoneL' });      // ANOTHER company's row says midGoneL went into liveL
  const stateForeign = await PO.mergedAwayState(db, 'dupL', goneLead);
  ok('another company\'s trail row does not carry the walk on to a live customer', stateForeign === 'not-merged', stateForeign);
  put('customer_merges/foreign1', { companyId: OWNER, keepId: 'liveL', dupId: 'midGoneL' });      // the same row, in this company
  const stateOwn = await PO.mergedAwayState(db, 'dupL', goneLead);
  ok('control: the same row in the duplicate\'s own company does', stateOwn === 'merged', stateOwn);

  // (b) A new contract link retires the customer's other pending links, including one a merge moved over from ANOTHER rep's duplicate.
  await mergedPair();
  const REP2 = 'repUid2';
  put('leads/keepL/documents/doc-D', Object.assign({}, store.get('leads/keepL/documents/doc-D'), { type: 'contract' }));   // only a contract's new link retires the older ones
  const packetHtml = '<html><body>contract<!--nbd-cancel-packet:start--><div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF November 17, 2026</p></div><div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF November 17, 2026</p></div><!--nbd-cancel-packet:end--><div data-nbd-sig="homeowner">x</div></body></html>';
  putFile(htmlPathFor(OWNER, 'dupL', 'doc-D'), packetHtml);   // a contract file that carries the cancellation forms, still under the duplicate's folder
  put('doc_sign_tokens/SIGNREP2MOVED123', { leadId: 'keepL', mergedFromLeadId: 'dupL', pathLeadId: 'dupL', ownerUid: REP2, companyId: OWNER, docId: 'doc-D', docType: 'contract', htmlPath: htmlPathFor(OWNER, 'dupL', 'doc-D'), status: 'pending' });
  put('doc_sign_tokens/SIGNREP2PLAIN123', { leadId: 'keepL', ownerUid: REP2, companyId: OWNER, docId: 'doc-D', docType: 'contract', htmlPath: htmlPathFor(OWNER, 'keepL', 'doc-K'), status: 'pending' });
  r = await mintSign('keepL', 'doc-D');
  ok('a new signing link is minted for the kept customer', !r.e, r.e && (r.e.code + ' ' + r.e.message));
  ok('the pending link the merge moved over from another rep is retired', store.get('doc_sign_tokens/SIGNREP2MOVED123').status === 'superseded', store.get('doc_sign_tokens/SIGNREP2MOVED123').status);
  ok('a link of another rep that no merge moved is left alone, as before', store.get('doc_sign_tokens/SIGNREP2PLAIN123').status === 'pending', store.get('doc_sign_tokens/SIGNREP2PLAIN123').status);

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n26. Joe (2026-12-20, "fix all three"): the cross-rep leftovers now work, and only inside the company');
  // The duplicate belonged to rep B and the customer kept belongs to the owner. The links and documents already worked;
  // three flows still failed closed: (a) Send for review on a PDF rep B uploaded (docs/<repB>/<dup>_*.pdf), (b) the owner
  // certifying a paper copy rep B uploaded (docs/<repB>/<dup>/*), (c) the "viewed" alert of a review, signing or portal link
  // the merge moved. (a) and (b) need the folder's uid to be somebody in the kept customer's company; (c) needs the link to
  // carry the merge's stamp AND the company of the lead it now sits on. Everything else stays refused.
  const MGR = { uid: 'mgrUid5', token: { role: 'manager', companyId: OWNER } };
  const REPAUTH = { uid: 'salesUid6', token: { role: 'sales_rep', companyId: OWNER } };
  const FOREIGN_MGR = { uid: 'mgrOther8', token: { role: 'manager', companyId: OTHER } };
  const upFor = (uid, lead) => `docs/${uid}/${lead}_estimate.pdf`;     // an upload dropped on the customer page
  const paperFor = (uid, lead) => `docs/${uid}/${lead}/scan.pdf`;      // a paper copy uploaded to be certified
  const paperRow = (storagePath, extra) => Object.assign({ source: 'signed_upload', status: 'wet_signed_uploaded', wetSignedDocType: 'contract', wetSignedOn: '2026-12-01', name: 'scan.pdf', storagePath }, extra || {});
  const certify = async (leadId, docId, a) => { try { return { v: await PAPER.attestWetSigned(db, a || auth, { leadId, docId }, paperDeps) }; } catch (e) { return { e }; } };
  const upRow = (storagePath, extra) => Object.assign({ name: 'estimate.pdf', filename: 'estimate.pdf', type: 'application/pdf', storagePath }, extra || {});
  const notes = (leadId) => [...store.entries()].filter(([k, v]) => k.startsWith('notifications/') && v.type === 'estimate_viewed' && v.leadId === leadId).map(([, v]) => v);
  const portalView = async (token) => { const res = await hit('POST', '/portalview', { token }); return { code: res.code, ok: res.code === 200, err: res.json && res.json.error }; };
  // rep B's customer (`dupL`) with an upload, a paper copy, links and an envelope, all under rep B's uid, merged into the owner's `keepL`
  async function crossRepPair(keepOverride) {
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('leads/dupL', { userId: REPB, companyId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
    if (keepOverride) put('leads/keepL', keepOverride);
    const f = seedLead('dupL', 'D', REPB);
    putFile(upFor(REPB, 'dupL'), PDF, 'application/pdf');
    putFile(paperFor(REPB, 'dupL'), PDF, 'application/pdf');
    put('leads/dupL/documents/up-D', upRow(upFor(REPB, 'dupL')));
    put('leads/dupL/documents/scan-D', paperRow(paperFor(REPB, 'dupL')));
    put('portal_tokens/PORTALDTOKEN12', { leadId: 'dupL', ownerUid: REPB, companyId: OWNER });
    await merge('keepL', 'dupL');
    return f;
  }

  // 26a. Send for review on a PDF rep B uploaded
  // Control first: one rep (the owner) on both sides, as before.
  reset();
  put('leads/dupL/documents/up-D', upRow(upFor(OWNER, 'dupL')));
  putFile(upFor(OWNER, 'dupL'), PDF, 'application/pdf');
  await merge('keepL', 'dupL');
  r = await sendForReview('keepL', 'up-D');
  ok('same rep on both sides: Send for review works on the merged upload, as before', !r.e && !!r.v.token && store.get('report_share_tokens/' + r.v.token).pathLeadId === 'dupL', r.e && (r.e.code + ' ' + r.e.message));
  // The owner of the kept customer; the upload sits in rep B's folder.
  const f26 = await crossRepPair();
  r = await sendForReview('keepL', 'up-D');
  ok('rep B\'s upload: Send for review now works for the owner of the kept customer', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  const rt = r.v && r.v.token ? store.get('report_share_tokens/' + r.v.token) : null;
  ok('...the link is on the kept customer, owned by the kept customer\'s owner, and remembers whose folder the file is in', !!rt && rt.leadId === 'keepL' && rt.ownerUid === OWNER && rt.pathLeadId === 'dupL' && rt.storagePath === upFor(REPB, 'dupL'), JSON.stringify(rt));
  r = r.v ? await reviewLink(r.v.token) : { code: 0 };
  ok('...and the homeowner\'s link serves that PDF', r.code === 200 && r.isPdf, JSON.stringify(r));
  process.env.SECURE_DOC_LINK_ENABLED = 'true';
  const secure = await callable(ESEND.createEstimateReviewLink, { auth, data: { leadId: 'keepL', documentId: 'up-D', secure: true }, rawRequest: {} });
  delete process.env.SECURE_DOC_LINK_ENABLED;
  ok('...the Secure Document Link takes the same PDF', !secure.e && secure.v.secure === true && !!secure.v.token, secure.e && (secure.e.code + ' ' + secure.e.message));
  r = await sendForReview('keepL', 'inv-D');
  ok('control: a generated documents/ PDF made under rep B was never a problem, and still is not', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  // What must stay refused.
  const planted = async (id, storagePath, extra) => { put('leads/keepL/documents/' + id, upRow(storagePath, extra)); putFile(storagePath, PDF, 'application/pdf'); return sendForReview('keepL', id); };
  put('users/' + STRAY, { companyId: OWNER });
  r = await planted('strayOk', upFor(STRAY, 'dupL'), { pathLeadId: 'dupL' });
  ok('control: a folder of a user of the same company opens (so the refusals below are the check, not the fixture)', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  store.delete('users/' + STRAY);
  r = await planted('strayNone', upFor(STRAY, 'dupL'), { pathLeadId: 'dupL' });
  ok('a folder under a uid that is nobody in the company is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  put('users/' + STRAY, { companyId: OTHER });
  r = await sendForReview('keepL', 'strayNone');
  ok('...also when that uid is a user of ANOTHER company', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  r = await planted('foreignUid', upFor(OTHER, 'dupL'), { pathLeadId: 'dupL' });
  ok('another company\'s own uid is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  put('users/rep.dotted', { companyId: OWNER });
  r = await planted('dottedUid', upFor('rep.dotted', 'dupL'), { pathLeadId: 'dupL' });
  ok('a folder uid outside the id alphabet is refused even when that user is in the company (a real uid never has one)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  store.delete('users/rep.dotted');
  failUserRead = true;
  r = await sendForReview('keepL', 'up-D');
  failUserRead = false;
  ok('a users document that cannot be read fails closed', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  r = await planted('forgedThird', upFor(REPB, 'thirdL'), { pathLeadId: 'thirdL' });
  ok('a claim about a third customer that was never merged here is refused', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  put('customer_merges/foreignTrail1', { companyId: OTHER, keepId: 'keepL', dupId: 'thirdL' });
  r = await sendForReview('keepL', 'forgedThird');
  ok('...even with a merge-trail row of ANOTHER company that says so', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  r = await planted('ownIdOtherUid', upFor(REPB, 'keepL'));
  ok('the kept customer\'s own id in another rep\'s folder, no merge behind it, is refused exactly as before', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  r = await planted('ownIdClaim', upFor(REPB, 'keepL'), { pathLeadId: 'keepL' });
  ok('...and a claim that names the customer itself changes nothing', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  r = await sendForReview('keepL', 'up-D', REPAUTH);
  ok('a rep who may not see the kept customer still cannot send its file', r.e && r.e.code === 'permission-denied', r.e ? r.e.message : 'minted');
  r = await sendForReview('keepL', 'up-D', OTHERAUTH);
  ok('nor can a user of another company', r.e && r.e.code === 'permission-denied', r.e ? r.e.message : 'minted');
  r = await sendForReview('keepL', 'up-D', MGR);
  ok('a manager of the company can, as for any of its customers', !r.e && !!r.v.token, r.e && (r.e.code + ' ' + r.e.message));
  put('leads/keepL/documents/adminOwn', upRow(upFor(ADMINU, 'dupL'), { pathLeadId: 'dupL' })); putFile(upFor(ADMINU, 'dupL'), PDF, 'application/pdf');
  r = await sendForReview('keepL', 'adminOwn', { uid: ADMINU, token: { role: 'admin' } });
  ok('a platform admin\'s own folder is not "somebody in the company": a merged-in upload there stays refused (no caller exemption)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  await crossRepPair({ userId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
  r = await sendForReview('keepL', 'up-D');
  ok('a kept customer with no companyId admits only its own owner\'s folder: rep B\'s upload stays refused (fails closed)', r.e && r.e.code === 'failed-precondition', r.e ? r.e.message : 'minted');
  // Delete orders.
  await crossRepPair();
  await removeFromTrash('dupL');
  r = await sendForReview('keepL', 'up-D');
  ok('duplicate removed from Trash first: the kept customer still sends rep B\'s upload', !r.e && !!r.v.token && objects.has(upFor(REPB, 'dupL')), r.e && (r.e.code + ' ' + r.e.message));
  await crossRepPair();
  await removeFromTrash('keepL');
  r = await sendForReview('keepL', 'up-D');
  ok('kept customer removed first: nothing can be sent for it any more', r.e && r.e.code === 'not-found', r.e ? r.e.message : 'minted');
  // Chain A (rep B) -> B -> C (owner): the first owner's stamp survives, the trail walk follows it.
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', { userId: REPB, companyId: OWNER, firstName: 'Pat', lastName: 'Doe' });
  putFile(upFor(REPB, 'aL'), PDF, 'application/pdf'); putFile(paperFor(REPB, 'aL'), PDF, 'application/pdf');
  put('leads/aL/documents/up-A', upRow(upFor(REPB, 'aL')));
  put('leads/aL/documents/scan-A', paperRow(paperFor(REPB, 'aL')));
  await merge('bL', 'aL'); await merge('cL', 'bL');
  r = await sendForReview('cL', 'up-A');
  ok('two hops (rep B\'s customer -> B -> C): C sends rep B\'s upload', !r.e && !!r.v.token && store.get('report_share_tokens/' + r.v.token).pathLeadId === 'aL', r.e && (r.e.code + ' ' + r.e.message));
  r = await certify('cL', 'scan-A');
  ok('...and certifies rep B\'s paper copy', !r.e && r.v.ok === true && store.get('leads/cL/documents/scan-A').status === 'signed', r.e && (r.e.code + ' ' + r.e.message));

  // 26b. Certifying a paper copy rep B uploaded
  await crossRepPair();
  r = await certify('keepL', 'scan-D');
  ok('rep B\'s paper copy: the owner of the kept customer can now certify it', !r.e && r.v.ok === true && store.get('leads/keepL/documents/scan-D').status === 'signed', r.e && (r.e.code + ' ' + r.e.message));
  ok('...and the certification names the file that was certified', (store.get('leads/keepL/documents/scan-D').wetSignedEvidence || {}).uploadPath === paperFor(REPB, 'dupL'));
  const refusal = (x) => x.e && x.e.code === 'failed-precondition';
  put('leads/keepL/documents/scan-ok', paperRow(paperFor(STRAY, 'dupL'), { pathLeadId: 'dupL' }));
  put('users/' + STRAY, { companyId: OWNER });
  r = await certify('keepL', 'scan-ok');
  ok('control: a folder of a user of the same company certifies (so the refusals below are the check, not the fixture)', !r.e && r.v.ok === true, r.e && (r.e.code + ' ' + r.e.message));
  put('leads/keepL/documents/scan-none', paperRow(paperFor(STRAY, 'dupL'), { pathLeadId: 'dupL' }));
  store.delete('users/' + STRAY);
  r = await certify('keepL', 'scan-none');
  ok('a folder under a uid that is nobody in the company is refused', refusal(r), r.e ? r.e.message : 'certified');
  put('users/' + STRAY, { companyId: OTHER });
  r = await certify('keepL', 'scan-none');
  ok('...also when that uid is a user of ANOTHER company', refusal(r), r.e ? r.e.message : 'certified');
  put('leads/keepL/documents/scan-foreign', paperRow(paperFor(OTHER, 'dupL'), { pathLeadId: 'dupL' }));
  r = await certify('keepL', 'scan-foreign');
  ok('another company\'s own uid is refused', refusal(r), r.e ? r.e.message : 'certified');
  await crossRepPair();
  failUserRead = true;
  r = await certify('keepL', 'scan-D');
  failUserRead = false;
  ok('a users document that cannot be read fails closed', refusal(r), r.e ? r.e.message : 'certified');
  put('leads/keepL/documents/scan-third', paperRow(paperFor(REPB, 'thirdL'), { pathLeadId: 'thirdL' }));
  r = await certify('keepL', 'scan-third');
  ok('a claim about a third customer that was never merged here is refused', refusal(r), r.e ? r.e.message : 'certified');
  put('customer_merges/foreignTrail2', { companyId: OTHER, keepId: 'keepL', dupId: 'thirdL' });
  r = await certify('keepL', 'scan-third');
  ok('...even with a merge-trail row of ANOTHER company that says so', refusal(r), r.e ? r.e.message : 'certified');
  put('leads/keepL/documents/scan-own', paperRow(paperFor(REPB, 'keepL')));
  r = await certify('keepL', 'scan-own');
  ok('the kept customer\'s own id in another rep\'s folder, no merge behind it, is refused exactly as before', refusal(r), r.e ? r.e.message : 'certified');
  // A valid claim (pathLeadId dupL, merged into keepL, rep B is in the company) licenses ONE file shape only: docs/<uid>/<dupL>/<file>.
  // Each path below has a real object behind it, so the refusal is the path check and not a missing file.
  const shaped = (id, storagePath) => { putFile(storagePath, PDF, 'application/pdf'); put('leads/keepL/documents/' + id, paperRow(storagePath, { pathLeadId: 'dupL' })); return certify('keepL', id); };
  r = await shaped('scan-shape-ok', `docs/${REPB}/dupL/second.pdf`);
  ok('control: the same claim on a second file of the duplicate\'s own folder certifies (so the three refusals below are the path check, not the fixture)', !r.e && r.v.ok === true, r.e && (r.e.code + ' ' + r.e.message));
  r = await shaped('scan-shape-lead', `docs/${REPB}/thirdL/scan.pdf`);
  ok('a claim on dupL does not certify a file under ANOTHER customer\'s folder of the same rep', refusal(r), r.e ? r.e.message : 'certified');
  r = await shaped('scan-shape-prefix', `documents/${REPB}/dupL/scan.pdf`);
  ok('...nor a documents/ path (only the docs/ upload shape is a paper copy)', refusal(r), r.e ? r.e.message : 'certified');
  r = await shaped('scan-shape-deep', `docs/${REPB}/dupL/sub/scan.pdf`);
  ok('...nor a file one folder deeper (exactly docs/<uid>/<customer>/<file>)', refusal(r), r.e ? r.e.message : 'certified');
  r = await certify('keepL', 'scan-D', REPAUTH);
  ok('a rep who is not the owner and not a manager still cannot certify', r.e && r.e.code === 'permission-denied', r.e ? r.e.message : 'certified');
  r = await certify('keepL', 'scan-D', FOREIGN_MGR);
  ok('a manager of another company cannot certify', r.e && r.e.code === 'permission-denied', r.e ? r.e.message : 'certified');
  put('leads/keepL/documents/scan-mgr', paperRow(paperFor(REPB, 'dupL'), { pathLeadId: 'dupL' }));
  r = await certify('keepL', 'scan-mgr', MGR);
  ok('a manager of the company can certify rep B\'s copy, as for any of its customers', !r.e && r.v.ok === true, r.e && (r.e.code + ' ' + r.e.message));
  await crossRepPair({ userId: OWNER, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' });
  r = await certify('keepL', 'scan-D');
  ok('a kept customer with no companyId admits only its own owner\'s folder: rep B\'s paper copy stays refused (fails closed)', refusal(r), r.e ? r.e.message : 'certified');
  await crossRepPair();
  await removeFromTrash('dupL');
  r = await certify('keepL', 'scan-D');
  ok('duplicate removed from Trash first: the paper copy is still there and the owner certifies it', !r.e && r.v.ok === true && objects.has(paperFor(REPB, 'dupL')), r.e && (r.e.code + ' ' + r.e.message));
  await crossRepPair();
  await removeFromTrash('keepL');
  r = await certify('keepL', 'scan-D');
  ok('kept customer removed first: nothing can be certified for it any more', r.e && r.e.code === 'not-found', r.e ? r.e.message : 'certified');
  await removeFromTrash('dupL');
  ok('...and once the duplicate goes too, rep B\'s paper copy is reaped like a plain delete', !objects.has(paperFor(REPB, 'dupL')));

  // 26c. "Viewed" alerts for a link the merge moved to a customer another rep owns
  // The alert module on its own first: what it believes.
  const EVA = require(path.join(FN, 'estimate-view-alert.js'));
  const evaDeps = { FieldValue: FV, push: { sendCustomNotification: async () => {} }, logger: { warn() {}, info() {} } };
  const evaCase = async (args) => {
    reset();
    const res = await EVA.recordEstimateView(db, Object.assign({ leadId: 'keepL', source: 'review_link' }, args), evaDeps);
    const target = store.get('leads/' + (args.leadId || 'keepL'));
    return { res, stamped: target.lastViewedAt === 'TS', notes: [...store.values()].filter((v) => v.type === 'estimate_viewed') };
  };
  let e = await evaCase({ ownerUid: OWNER });
  ok('same uid: stamped and alerted to the lead\'s owner, as before', e.res.alerted === true && e.stamped && e.notes.length === 1 && e.notes[0].userId === OWNER, JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB });
  ok('another rep\'s uid and no merge stamp: dropped, as before', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB, mergedFromLeadId: 'dupL', companyId: OWNER });
  ok('a link the merge moved, in the lead\'s own company: stamped and alerted to the kept customer\'s owner', e.res.alerted === true && e.stamped && e.notes.length === 1 && e.notes[0].userId === OWNER && e.notes[0].leadId === 'keepL', JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB, mergedFromLeadId: 'dupL', companyId: OTHER });
  ok('a moved link whose company is not the lead\'s company: dropped', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB, mergedFromLeadId: 'dupL' });
  ok('a moved link with no company on it: dropped (fails closed)', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB, companyId: OWNER });
  ok('the company alone, with no merge stamp, moves nothing', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaCase({ ownerUid: REPB, mergedFromLeadId: 'dup/L', companyId: OWNER });
  ok('a stamp that is not a lead id counts as no stamp', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaCase({ leadId: 'otherL', ownerUid: REPB, mergedFromLeadId: 'dupL', companyId: OWNER });
  ok('a link of one company pointing at another company\'s lead: dropped, and nobody in that company is alerted', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));

  // A signing link carries no companyId (doc_sign_tokens never did), so the merge trail has to vouch for it instead.
  const trailRow = (id, dupId, keepId, companyId) => put('customer_merges/' + id, { companyId, keepId, dupId });
  const evaTrail = async (args, rows, mid) => { reset(); rows.forEach((rw, i) => trailRow('t' + i, rw[0], rw[1], rw[2])); if (mid) mid(); const res = await EVA.recordEstimateView(db, Object.assign({ leadId: 'keepL', source: 'remote_sign' }, args), evaDeps); return { res, stamped: store.get('leads/' + (args.leadId || 'keepL')).lastViewedAt === 'TS', notes: [...store.values()].filter((v) => v.type === 'estimate_viewed') }; };
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL' }, [['dupL', 'keepL', OWNER]]);
  ok('no company on the link, the merge trail says that customer went into this one: alerted to the kept customer\'s owner', e.res.alerted === true && e.stamped && e.notes.length === 1 && e.notes[0].userId === OWNER, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'aL' }, [['aL', 'bL', OWNER], ['bL', 'keepL', OWNER]]);
  ok('...through a chain of merges too (the stamp can be an earlier customer)', e.res.alerted === true && e.notes.length === 1 && e.notes[0].userId === OWNER, JSON.stringify(e.res));
  e = await evaTrail({ leadId: 'cL', ownerUid: REPB, mergedFromLeadId: 'bL' }, [['bL', 'cL', OWNER]]);
  ok('...and it is the customer the link now sits on that the trail is asked about (any customer of the company, not one fixed id)', e.res.alerted === true && e.notes.length === 1 && e.notes[0].leadId === 'cL' && e.notes[0].userId === OWNER, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL' }, []);
  ok('no company and no merge trail behind the stamp: dropped (a stamp alone is not believed here)', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL' }, [['dupL', 'keepL', OTHER]]);
  ok('...a trail row of ANOTHER company does not count', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL' }, [['thirdL', 'keepL', OWNER]]);
  ok('...nor a trail row for some other customer than the one the stamp names', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL' }, [['dupL', 'keepL', OWNER]], () => { failTrailRead = true; });
  failTrailRead = false;
  ok('...an unreadable trail is a no (fails closed)', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB, mergedFromLeadId: 'dupL', companyId: OTHER }, [['dupL', 'keepL', OWNER]]);
  ok('a link that names ANOTHER company is not rescued by a trail row of this one', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ leadId: 'otherL', ownerUid: REPB, mergedFromLeadId: 'dupL' }, [['dupL', 'otherL', OWNER]]);
  ok('a customer id another company created again is not the one the trail was written for: dropped, nobody there is told', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));
  e = await evaTrail({ ownerUid: REPB }, [['dupL', 'keepL', OWNER]]);
  ok('a trail row with no stamp on the link moves nothing', e.res.reason === 'owner_mismatch' && !e.stamped && !e.notes.length, JSON.stringify(e.res));

  // Then each caller, over the real handlers: the link the duplicate left, opened by the homeowner.
  await crossRepPair();
  const before = notes('keepL').length;
  r = await reviewLink('REVIEWDTOKEN1');
  ok('review link (moved from rep B to the owner\'s customer): still serves', r.code === 200 && r.isPdf, JSON.stringify(r));
  const afterReview = notes('keepL');
  ok('...and the owner of the kept customer is told it was opened', afterReview.length === before + 1 && afterReview[afterReview.length - 1].userId === OWNER && afterReview[afterReview.length - 1].source === 'review_link' && store.get('leads/keepL').lastViewedAt === 'TS', JSON.stringify(afterReview.map((n) => [n.source, n.userId])));
  r = await homeownerSigns('SIGNDTOKEN12345');
  const afterSign = notes('keepL');
  ok('signing link: still loads, and the owner of the kept customer is told', r.code === 200 && r.hasHtml && afterSign.length === afterReview.length + 1 && afterSign[afterSign.length - 1].source === 'remote_sign' && afterSign[afterSign.length - 1].userId === OWNER, JSON.stringify({ r, notes: afterSign.map((n) => [n.source, n.userId]) }));
  Object.assign(store.get('leads/keepL'), { lastSharedAt: 'x' });   // the portal alerts only once the rep has sent the homeowner something
  r = await portalView('PORTALDTOKEN12');
  const afterPortal = notes('keepL');
  ok('portal link: the page still loads, and the owner of the kept customer is told', r.ok && afterPortal.length === afterSign.length + 1 && afterPortal[afterPortal.length - 1].source === 'portal' && afterPortal[afterPortal.length - 1].userId === OWNER, JSON.stringify({ r, notes: afterPortal.map((n) => [n.source, n.userId]) }));
  ok('no alert went to rep B (the old owner)', ![...store.values()].some((v) => v.type === 'estimate_viewed' && v.userId === REPB));
  // A signing link as the real mint writes it: no companyId. (Today the merge itself skips such a row, see the vault note; this is the
  // state it would be in once moved, with the stamp the merge writes.)
  const bareSign = (extra) => Object.assign({ leadId: 'keepL', docId: 'doc-D', ownerUid: REPB, mintedBy: REPB, htmlPath: f26.hp, docTypeName: 'Contract', status: 'pending', docType: 'estimate', consentAsked: false, mergedFromLeadId: 'dupL', pathLeadId: 'dupL' }, extra || {});
  const nBare = notes('keepL').length;
  put('doc_sign_tokens/SIGNBARE0000001', bareSign());
  r = await homeownerSigns('SIGNBARE0000001');
  ok('signing link with no companyId, moved by a merge the trail knows: loads, and the owner of the kept customer is told', r.code === 200 && r.hasHtml && notes('keepL').length === nBare + 1 && notes('keepL')[nBare].userId === OWNER && notes('keepL')[nBare].source === 'remote_sign', JSON.stringify({ r, n: notes('keepL').length - nBare }));
  put('doc_sign_tokens/SIGNBARE0000002', bareSign({ mergedFromLeadId: 'thirdL' }));
  r = await homeownerSigns('SIGNBARE0000002');
  ok('...a stamp the trail does not back: the page may load, but no alert is raised', notes('keepL').length === nBare + 1, JSON.stringify({ r, n: notes('keepL').length - nBare }));
  put('doc_sign_tokens/SIGNBARE0000003', bareSign());
  failTrailRead = true;
  r = await homeownerSigns('SIGNBARE0000003');
  failTrailRead = false;
  ok('...and an unreadable trail raises none either', notes('keepL').length === nBare + 1, JSON.stringify({ r, n: notes('keepL').length - nBare }));
  const nSteady = notes('keepL').length;
  // A link no merge moved, with another rep as its owner, stays quiet; so does a moved link of another company.
  put('report_share_tokens/REVIEWPLAIN001', { kind: 'lead_document', purpose: 'estimate_review', leadId: 'keepL', ownerUid: REPB, companyId: OWNER, documentId: 'inv-D', storagePath: f26.pp.replace('/dupL/', '/keepL/'), filename: 'Invoice.pdf', status: 'active' });
  putFile(f26.pp.replace('/dupL/', '/keepL/'), PDF, 'application/pdf');
  r = await reviewLink('REVIEWPLAIN001');
  ok('a review link of another rep that no merge moved: serves, but raises no alert', r.code === 200 && notes('keepL').length === nSteady, JSON.stringify({ r, n: notes('keepL').length }));
  put('report_share_tokens/REVIEWALIEN001', { kind: 'lead_document', purpose: 'estimate_review', leadId: 'keepL', ownerUid: REPB, companyId: OTHER, mergedFromLeadId: 'dupL', pathLeadId: 'dupL', documentId: 'inv-D', storagePath: f26.pp, filename: 'Invoice.pdf', status: 'active' });
  r = await reviewLink('REVIEWALIEN001');
  ok('a moved review link whose company is another company: raises no alert', notes('keepL').length === nSteady, JSON.stringify({ r, n: notes('keepL').length }));
  put('report_share_tokens/REVIEWOTHERLD1', { kind: 'lead_document', purpose: 'estimate_review', leadId: 'otherL', ownerUid: REPB, companyId: OWNER, mergedFromLeadId: 'dupL', pathLeadId: 'dupL', documentId: 'inv-D', storagePath: f26.pp, filename: 'Invoice.pdf', status: 'active' });
  r = await reviewLink('REVIEWOTHERLD1');
  ok('a moved review link pointing at another company\'s lead: the other company is told nothing', notes('otherL').length === 0 && !('lastViewedAt' in store.get('leads/otherL')), JSON.stringify({ n: notes('otherL').length }));
  // Same-uid merges: nothing changes (the owner on both sides is told, as before).
  reset();
  seedLead('dupL', 'D');
  put('portal_tokens/PORTALSAMEUID01', { leadId: 'dupL', ownerUid: OWNER, companyId: OWNER });
  await merge('keepL', 'dupL');
  Object.assign(store.get('leads/keepL'), { lastSharedAt: 'x' });
  r = await reviewLink('REVIEWDTOKEN1');
  r = await portalView('PORTALSAMEUID01');
  ok('same rep on both sides: review and portal opens alert the owner as before', notes('keepL').length === 2 && notes('keepL').every((n) => n.userId === OWNER), JSON.stringify(notes('keepL').map((n) => [n.source, n.userId])));
  // Delete orders and a chain: the alert follows the link to whichever customer holds it.
  await crossRepPair();
  await removeFromTrash('dupL');
  r = await homeownerSigns('SIGNDTOKEN12345');
  ok('duplicate removed from Trash first: the moved signing link still alerts the kept customer\'s owner', r.code === 200 && notes('keepL').length === 1 && notes('keepL')[0].userId === OWNER, JSON.stringify({ r, n: notes('keepL').length }));
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', { userId: REPB, companyId: OWNER, firstName: 'Pat', lastName: 'Doe' });
  seedLead('aL', 'A', REPB);
  await merge('bL', 'aL'); await merge('cL', 'bL');
  r = await reviewLink('REVIEWATOKEN1');
  ok('two hops (rep B\'s customer -> B -> C): the review link\'s alert reaches C\'s owner', r.code === 200 && notes('cL').length === 1 && notes('cL')[0].userId === OWNER, JSON.stringify({ r, n: notes('cL').length }));
  await removeFromTrash('cL');
  r = await reviewLink('REVIEWATOKEN1');
  ok('keeper removed from Trash: no alert is raised for a customer that is gone', notes('cL').length === 1 && notes('bL').length === 0 && notes('aL').length === 0, JSON.stringify({ r, c: notes('cL').length }));

  {
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n27. rows exactly as the REAL mint code writes them (Joe, 2026-12-20): a signing link names no company and still moves with its customer');
  // seedLead above writes a companyId on every row, which hid a gap: the real signing-link mint (remote-signing.js createSignRequest)
  // writes ownerUid and mintedBy and NO companyId or userId, and the portal link and the e-sign envelope of a customer with no companyId
  // (an older solo account) write companyId: null. The merge's tenant filter skipped those rows, so the link stayed on the trashed
  // duplicate and died ("Invalid link") when the duplicate left Trash. Every row below is made by the real handler (signing link, review
  // link, e-sign envelope) or the real writer (portal link, portal-token-mint.js), not by a fixture.
  const PM = require(path.join(FN, 'portal-token-mint.js'));
  const asUser = (uid, claims) => ({ uid, token: claims || {} });
  const ADMIN = asUser(OWNER, { role: 'company_admin', companyId: OWNER });
  const LEAD_FIELDS = { firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' };
  const rowAt = (coll, id) => store.get(coll + '/' + id);
  const isMoved = (row, keepId, dupId) => !!row && row.leadId === keepId && row.mergedFromLeadId === dupId;
  const hasCompany = (row) => (typeof row.companyId === 'string' && row.companyId !== '') || (typeof row.userId === 'string' && row.userId !== '');
  /** A customer's own files and links, made by the real code as `a` (the lead's owner). → the token ids and the files. */
  async function mintReal(leadId, tag, a) {
    const U = a.uid;
    const hp = htmlPathFor(U, leadId, 'doc-' + tag);
    const pp = `documents/${U}/${leadId}/inv-${tag}.pdf`;
    const envId = 'ENV' + tag + '9001';
    const sp = `esign/${U}/${leadId}/${envId}/source.pdf`;
    putFile(hp, HTML(leadId, 'doc-' + tag)); putFile(pp, PDF, 'application/pdf'); putFile(sp, realPdf, 'application/pdf');
    put(`leads/${leadId}/documents/doc-${tag}`, { typeName: 'Contract', type: 'estimate', htmlPath: hp });
    put(`leads/${leadId}/documents/inv-${tag}`, { name: 'Invoice.pdf', filename: 'Invoice.pdf', type: 'application/pdf', pdfPath: pp });
    const sign = await callable(RS.createSignRequest, { auth: a, data: { leadId, docId: 'doc-' + tag, signerEmail: 'pat@example.test' }, rawRequest: {} });
    const review = await sendForReview(leadId, 'inv-' + tag, a);
    const portal = await PM.writePortalToken(db, leadId, store.get('leads/' + leadId), U, 30);
    delete store.get('portal_tokens/' + portal.token).expiresAt;   // the in-memory store cannot hold a Timestamp (every other field is the real writer's)
    const made = await callable(ES.createEsignEnvelope, { auth: a, data: { leadId, envelopeId: envId, sourcePath: sp, title: 'Agreement', cancelFormsIncluded: true }, rawRequest: {} });
    const laid = await callable(ES.saveEsignFields, { auth: a, data: { envelopeId: envId, signers: [{ name: 'Pat Doe', email: 'pat@example.test' }],
      fields: [{ id: 'sig', type: 'signature', page: 0, x: 72, y: 100, w: 200, h: 50, required: true, label: '', role: 'signer' }] }, rawRequest: {} });
    const sent = await callable(ES.sendEsignEnvelope, { auth: a, data: { envelopeId: envId, sendEmail: false }, rawRequest: {} });
    const errs = [['sign', sign], ['review', review], ['create', made], ['fields', laid], ['send', sent]].filter(([, x]) => x.e).map(([n, x]) => n + ': ' + x.e.message);
    return { hp, pp, sp, envId, errs, sign: sign.v && sign.v.token, review: review.v && review.v.token, portal: portal.token, esignTok: sent.v && sent.v.token };
  }
  /** What the homeowner, the signer and the rep can still do with those five things. */
  async function opens(m, ownerAuth) {
    const out = {};
    let q = await homeownerSigns(m.sign); out.signingLink = q.code === 200 && q.hasHtml;
    q = await signerOpens(m.esignTok); out.signer = q.code === 200 && q.hasPdf;
    q = await reviewLink(m.review); out.reviewLink = q.code === 200 && q.isPdf;
    q = await portalView(m.portal); out.portal = q.ok;
    q = await callable(ES.getEsignEnvelopeForOwner, { auth: ownerAuth, data: { envelopeId: m.envId }, rawRequest: {} }); out.ownerEnvelope = !q.e && !!q.v.pdf;
    return out;
  }
  const allOpen = (o) => Object.keys(o).every((k) => o[k] === true);
  const teamWorld = async () => {          // rep B's customer (a team company) goes into the owner's customer
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD_FIELDS));
    return mintReal('dupL', 'D', asUser(REPB));
  };
  const soloWorld = async () => {          // an older solo account: neither customer has a companyId
    reset();
    put('leads/dupL', Object.assign({ userId: OWNER }, LEAD_FIELDS));
    put('leads/keepL', Object.assign({ userId: OWNER }, LEAD_FIELDS));
    return mintReal('dupL', 'D', asUser(OWNER));
  };

  // 27a. the pure rule: which rows need an owner proof at all
  const ML = require(path.join(FN, 'customer-merge-logic.js'));
  ok('a row naming neither a company nor a user is judged by its owner', ML.ownerOnlyUid({ ownerUid: 'u1' }) === 'u1' && ML.ownerOnlyUid({ ownerUid: 'u1', companyId: null }) === 'u1' && ML.ownerOnlyUid({ ownerUid: 'u1', companyId: '', userId: '' }) === 'u1');
  ok('a row that names a company or a user is judged by that, never by its owner', ML.ownerOnlyUid({ ownerUid: 'u1', companyId: 'co' }) === '' && ML.ownerOnlyUid({ ownerUid: 'u1', userId: 'u2' }) === '');
  ok('no owner, a non-string owner or no row: no proof to make', ML.ownerOnlyUid({}) === '' && ML.ownerOnlyUid({ ownerUid: 7 }) === '' && ML.ownerOnlyUid({ ownerUid: '' }) === '' && ML.ownerOnlyUid(null) === '');

  // 27b. a team company: rep B's customer is merged into the owner's. The real signing link names no company.
  let m = await teamWorld();
  ok('every real mint worked (signing link, review link, portal link, e-sign envelope)', !m.errs.length && !!m.sign && !!m.review && !!m.portal && !!m.esignTok, JSON.stringify(m.errs));
  ok('premise: the real signing-link mint writes an owner and NO company or user', rowAt('doc_sign_tokens', m.sign).ownerUid === REPB && !hasCompany(rowAt('doc_sign_tokens', m.sign)), JSON.stringify(rowAt('doc_sign_tokens', m.sign)));
  ok('premise: the review link, portal link and envelope of a customer with a company carry that company', rowAt('report_share_tokens', m.review).companyId === OWNER && rowAt('portal_tokens', m.portal).companyId === OWNER && rowAt('esign_envelopes', m.envId).companyId === OWNER);
  r = await opens(m, ADMIN);
  ok('baseline: before the merge all five open', allOpen(r), JSON.stringify(r));
  const dryReal = await merge('keepL', 'dupL', true);
  ok('the preview counts the signing link (and the other three) and writes nothing', dryReal.repointed.doc_sign_tokens === 1 && dryReal.repointed.report_share_tokens === 1 && dryReal.repointed.portal_tokens === 1 && dryReal.repointed.esign_envelopes === 1 && rowAt('doc_sign_tokens', m.sign).leadId === 'dupL' && !store.get('leads/dupL').deleted, JSON.stringify(dryReal.repointed));
  await merge('keepL', 'dupL');
  const sg = rowAt('doc_sign_tokens', m.sign);
  ok('the merge moved the signing link to the kept customer and stamped it', isMoved(sg, 'keepL', 'dupL') && sg.pathLeadId === 'dupL', JSON.stringify(sg));
  ok('...and left its owner (rep B, whose uid the files sit under) alone', sg.ownerUid === REPB && sg.mintedBy === REPB && sg.htmlPath === m.hp);
  ok('the review link, portal link and envelope moved too', isMoved(rowAt('report_share_tokens', m.review), 'keepL', 'dupL') && isMoved(rowAt('portal_tokens', m.portal), 'keepL', 'dupL') && isMoved(rowAt('esign_envelopes', m.envId), 'keepL', 'dupL'));
  let n0 = notes('keepL').length;
  const toRepB = () => [...store.values()].filter((v) => v.type === 'estimate_viewed' && v.userId === REPB).length;
  const repBBefore = toRepB();   // the opens before the merge were rightly his: the customer was his then
  r = await homeownerSigns(m.sign);
  ok('the homeowner opens the signing link on the kept customer, and the kept customer\'s owner is told', r.code === 200 && r.hasHtml && notes('keepL').length === n0 + 1 && notes('keepL')[n0].userId === OWNER && notes('keepL')[n0].source === 'remote_sign', JSON.stringify({ r, n: notes('keepL').length - n0 }));
  ok('...and rep B is not told (the customer is no longer his)', toRepB() === repBBefore, String(toRepB() - repBBefore));
  r = await opens(m, ADMIN);
  ok('after the merge all five still open on the kept customer', allOpen(r), JSON.stringify(r));
  await removeFromTrash('dupL');
  ok('the duplicate leaves Trash: the signing link is NOT swept with it', !!rowAt('doc_sign_tokens', m.sign) && rowAt('doc_sign_tokens', m.sign).leadId === 'keepL');
  r = await opens(m, ADMIN);
  ok('...and all five still open (the link that used to answer "Invalid link")', allOpen(r), JSON.stringify(r));
  // the same two sides of a delete, the other way round: the kept customer leaves Trash first
  m = await teamWorld();
  await merge('keepL', 'dupL');
  await removeFromTrash('keepL');
  r = await homeownerSigns(m.sign);
  ok('kept customer removed first: the signing link goes with its customer (nothing outlives it), not left on the trashed duplicate', r.code === 404 && !rowAt('doc_sign_tokens', m.sign), JSON.stringify(r));
  await removeFromTrash('dupL');
  ok('...then the duplicate: its files are reaped like a plain delete', !objects.has(m.hp) && !objects.has(m.pp) && !store.has('doc_sign_tokens/' + m.sign));

  // 27c. a solo account with no companyId: the portal link and the envelope carry companyId null
  m = await soloWorld();
  ok('every real mint worked for a customer with no companyId', !m.errs.length && !!m.sign && !!m.portal && !!m.esignTok, JSON.stringify(m.errs));
  ok('premise: the portal link and the envelope of such a customer carry companyId null', rowAt('portal_tokens', m.portal).companyId === null && rowAt('esign_envelopes', m.envId).companyId === null && !hasCompany(rowAt('doc_sign_tokens', m.sign)));
  put('customerAuditEvents/AUDIT00000001', { leadId: 'dupL', ownerUid: OWNER, tokenId: m.portal, type: 'portal_open', resourceId: null, resourceVerified: false, ip: '203.0.113.9', userAgent: 'test-agent', createdAt: 'TS' });
  r = await opens(m, auth);
  ok('baseline: all five open', allOpen(r), JSON.stringify(r));
  await merge('keepL', 'dupL');
  ok('the signing link, portal link and envelope all moved', isMoved(rowAt('doc_sign_tokens', m.sign), 'keepL', 'dupL') && isMoved(rowAt('portal_tokens', m.portal), 'keepL', 'dupL') && isMoved(rowAt('esign_envelopes', m.envId), 'keepL', 'dupL')
    && rowAt('doc_sign_tokens', m.sign).pathLeadId === 'dupL' && rowAt('esign_envelopes', m.envId).pathLeadId === 'dupL');
  ok('the portal visit log row (it carries only an owner, like the signing link) moved too', isMoved(rowAt('customerAuditEvents', 'AUDIT00000001'), 'keepL', 'dupL'));
  ok('no company was written onto a row that had none (a portal link\'s tenant is read from the lead)', rowAt('portal_tokens', m.portal).companyId === null && !hasCompany(rowAt('doc_sign_tokens', m.sign)));
  r = await opens(m, auth);
  ok('all five open on the kept customer', allOpen(r), JSON.stringify(r));
  await removeFromTrash('dupL');
  r = await opens(m, auth);
  ok('the duplicate leaves Trash: all five still open', allOpen(r) && !!rowAt('doc_sign_tokens', m.sign) && !!rowAt('portal_tokens', m.portal), JSON.stringify(r));
  m = await soloWorld();
  await merge('keepL', 'dupL');
  await removeFromTrash('keepL');
  await removeFromTrash('dupL');
  ok('both removed (kept customer first): the links went with their customer and the duplicate\'s files are reaped', !store.has('doc_sign_tokens/' + m.sign) && !store.has('portal_tokens/' + m.portal) && !objects.has(m.hp) && !objects.has(m.pp));

  // 27d. a chain: rep B's customer into the owner's, that one into a third. The proof is made at each hop.
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD_FIELDS));
  m = await mintReal('aL', 'A', asUser(REPB));
  await merge('bL', 'aL'); await merge('cL', 'bL');
  ok('A -> B -> C: the signing link ends on C with the first customer\'s stamp', isMoved(rowAt('doc_sign_tokens', m.sign), 'cL', 'bL') && rowAt('doc_sign_tokens', m.sign).pathLeadId === 'aL', JSON.stringify(rowAt('doc_sign_tokens', m.sign)));
  ok('...and so do the portal link and the envelope', rowAt('portal_tokens', m.portal).leadId === 'cL' && rowAt('esign_envelopes', m.envId).leadId === 'cL' && rowAt('esign_envelopes', m.envId).pathLeadId === 'aL');
  r = await opens(m, ADMIN);
  ok('all five open on C', allOpen(r), JSON.stringify(r));
  n0 = notes('cL').length;
  await homeownerSigns(m.sign);
  ok('...and C\'s owner is told when the signing link is opened', notes('cL').length === n0 + 1 && notes('cL')[n0].userId === OWNER, JSON.stringify(notes('cL').map((x) => [x.source, x.userId])));
  await removeFromTrash('aL'); await removeFromTrash('bL');
  r = await opens(m, ADMIN);
  ok('A and B removed from Trash while C lives: all five still open', allOpen(r), JSON.stringify(r));

  // 27e. what must NOT move: a row of another company, a claim nothing backs, a lead id freed and created again
  m = await teamWorld();
  const realSign = rowAt('doc_sign_tokens', m.sign), realPortal = rowAt('portal_tokens', m.portal), realEnv = rowAt('esign_envelopes', m.envId);
  put('users/outsiderUid4', { companyId: OTHER });
  put('users/soloUid6', {});
  const clone = (coll, id, base, patch) => put(coll + '/' + id, Object.assign({}, base, patch));
  const rowsThatStay = [
    ['doc_sign_tokens', 'ALIENOWNER000001', realSign, { ownerUid: OTHER }],                                  // another company's owner, no users record
    ['doc_sign_tokens', 'ALIENUSERDOC0001', realSign, { ownerUid: 'outsiderUid4' }],                         // a uid whose users record says ANOTHER company
    ['doc_sign_tokens', 'GHOSTNOUSER00001', realSign, { ownerUid: 'ghostUid5' }],                            // a uid nobody knows
    ['doc_sign_tokens', 'CLAIMLESSUSER001', realSign, { ownerUid: 'soloUid6' }],                             // a users record with no company
    ['doc_sign_tokens', 'NAMESOTHERCO0001', realSign, { ownerUid: REPB, companyId: OTHER }],                 // a company stamp decides, whoever the owner is
    ['doc_sign_tokens', 'NAMESOTHERUSER01', realSign, { ownerUid: REPB, userId: OTHER }],                    // so does a user stamp
    ['doc_sign_tokens', 'SELFCLAIMED00001', realSign, { ownerUid: 'ghostUid5', mergedFromLeadId: 'dupL', pathLeadId: 'dupL' }], // a stamp in the row is not a proof
    ['doc_sign_tokens', 'NOOWNER000000001', realSign, { ownerUid: '' }],
    ['portal_tokens', 'ALIENPORTAL00001', realPortal, { ownerUid: OTHER, companyId: null }],
    ['portal_tokens', 'GHOSTPORTAL00001', realPortal, { ownerUid: 'ghostUid5', companyId: null }],
    ['esign_envelopes', 'ALIENENV00000001', realEnv, { ownerUid: OTHER, companyId: null }],
    ['esign_envelopes', 'GHOSTENV00000001', realEnv, { ownerUid: 'ghostUid5', companyId: null }],
  ];
  rowsThatStay.forEach(([coll, id, base, patch]) => clone(coll, id, base, patch));
  put('customerAuditEvents/AUDITALIEN001', { leadId: 'dupL', ownerUid: OTHER, type: 'portal_open', createdAt: 'TS' });
  const snapshots = {};
  rowsThatStay.forEach(([coll, id]) => { snapshots[coll + '/' + id] = JSON.stringify(rowAt(coll, id)); });
  snapshots['customerAuditEvents/AUDITALIEN001'] = JSON.stringify(rowAt('customerAuditEvents', 'AUDITALIEN001'));
  await merge('keepL', 'dupL');
  ok('control: the real rows of the same customer moved in that same merge', isMoved(rowAt('doc_sign_tokens', m.sign), 'keepL', 'dupL') && isMoved(rowAt('portal_tokens', m.portal), 'keepL', 'dupL') && isMoved(rowAt('esign_envelopes', m.envId), 'keepL', 'dupL'));
  rowsThatStay.forEach(([coll, id]) => ok('stays put, untouched: ' + coll + '/' + id + ' (' + JSON.stringify(rowAt(coll, id) && { ownerUid: rowAt(coll, id).ownerUid, companyId: rowAt(coll, id).companyId, userId: rowAt(coll, id).userId }) + ')', JSON.stringify(rowAt(coll, id)) === snapshots[coll + '/' + id] && rowAt(coll, id).leadId === 'dupL'));
  ok('stays put, untouched: another company\'s portal visit log row', JSON.stringify(rowAt('customerAuditEvents', 'AUDITALIEN001')) === snapshots['customerAuditEvents/AUDITALIEN001']);

  // a lead id another company used before: its rows (an envelope always outlives its lead) name the id this company now holds
  reset();
  put('leads/dupL', Object.assign({ userId: OTHER }, LEAD_FIELDS));   // another company's solo customer
  const old = await mintReal('dupL', 'X', asUser(OTHER));
  ok('premise: the other company\'s links were made by the real code', !old.errs.length, JSON.stringify(old.errs));
  store.delete('leads/dupL');
  [...store.keys()].filter((k) => k.startsWith('leads/dupL/')).forEach((k) => store.delete(k));   // a lead delete sweeps its subcollections; its envelopes and any link the clean-up missed stay
  put('leads/dupL', Object.assign({ userId: OWNER, companyId: OWNER }, LEAD_FIELDS));              // this company creates the id again
  const fresh = await mintReal('dupL', 'N', asUser(OWNER));
  ok('premise: this company\'s own links on the re-created id were made by the real code', !fresh.errs.length, JSON.stringify(fresh.errs));
  const oldRows = [['doc_sign_tokens', old.sign], ['portal_tokens', old.portal], ['esign_envelopes', old.envId], ['report_share_tokens', old.review]];
  const oldBefore = oldRows.map(([c, id]) => JSON.stringify(rowAt(c, id)));
  await merge('keepL', 'dupL');
  ok('this company\'s own links on the re-created id moved', isMoved(rowAt('doc_sign_tokens', fresh.sign), 'keepL', 'dupL') && isMoved(rowAt('portal_tokens', fresh.portal), 'keepL', 'dupL') && isMoved(rowAt('esign_envelopes', fresh.envId), 'keepL', 'dupL'));
  ok('the OTHER company\'s signing link, portal link, envelope and review link still name the old id, untouched (a bare lead id match would have moved three of them)', oldRows.every(([c, id], i) => JSON.stringify(rowAt(c, id)) === oldBefore[i] && rowAt(c, id).leadId === 'dupL'), JSON.stringify(oldRows.map(([c, id]) => rowAt(c, id).leadId)));

  // 27f. who proves a row: the lead's owner, the company id itself, or a user whose own record is in the company
  m = await teamWorld();
  put('users/mgrUid5', { companyId: OWNER });
  clone('doc_sign_tokens', 'COMPANYOWNER0001', rowAt('doc_sign_tokens', m.sign), { ownerUid: OWNER });
  clone('doc_sign_tokens', 'MANAGERLINK00001', rowAt('doc_sign_tokens', m.sign), { ownerUid: 'mgrUid5' });
  await merge('keepL', 'dupL');
  ok('a link made under the company owner\'s own uid moves (the uid IS the company id)', isMoved(rowAt('doc_sign_tokens', 'COMPANYOWNER0001'), 'keepL', 'dupL') && rowAt('doc_sign_tokens', 'COMPANYOWNER0001').pathLeadId === 'dupL');
  ok('a link made by a user whose own record is in the company moves', isMoved(rowAt('doc_sign_tokens', 'MANAGERLINK00001'), 'keepL', 'dupL'));
  // the customer was reassigned to the owner after rep B made the link: rep B is no longer the lead's userId
  m = await teamWorld();
  store.get('leads/dupL').userId = OWNER;
  await merge('keepL', 'dupL');
  ok('a link of a rep still in the company moves even when the customer has been reassigned since', isMoved(rowAt('doc_sign_tokens', m.sign), 'keepL', 'dupL'));
  m = await teamWorld();
  store.get('leads/dupL').userId = OWNER;
  store.delete('users/' + REPB);                                       // rep B has left the company
  const sumLeft = await merge('keepL', 'dupL');
  ok('a link of a rep who has LEFT the company, on a customer reassigned since, cannot be proven: it stays (fails closed)', rowAt('doc_sign_tokens', m.sign).leadId === 'dupL' && !('pathLeadId' in rowAt('doc_sign_tokens', m.sign)) && !sumLeft.repointed.doc_sign_tokens, JSON.stringify(sumLeft.repointed));
  ok('...while the rows that DO carry the company moved in that same merge', rowAt('portal_tokens', m.portal).leadId === 'keepL' && rowAt('esign_envelopes', m.envId).leadId === 'keepL' && rowAt('report_share_tokens', m.review).leadId === 'keepL');

  // 27g. an unreadable users record stops the merge before anything is written: the row is never skipped silently
  m = await teamWorld();
  store.get('leads/dupL').userId = OWNER;                              // proving rep B's link takes a users read
  const before27 = JSON.stringify([...store.entries()].filter(([k]) => !k.startsWith('users/')));
  failUserRead = true;
  let refusedRead = null;
  try { await merge('keepL', 'dupL'); } catch (e) { refusedRead = e; }
  let refusedDry = null;
  try { await merge('keepL', 'dupL', true); } catch (e) { refusedDry = e; }
  failUserRead = false;
  ok('a users record that cannot be read stops the merge with a retryable error, and the preview too', !!refusedRead && refusedRead.code === 'unavailable' && !!refusedDry && refusedDry.code === 'unavailable', JSON.stringify([refusedRead && refusedRead.code, refusedDry && refusedDry.code]));
  ok('...nothing was written: no trail row, the duplicate is still live, no row moved', JSON.stringify([...store.entries()].filter(([k]) => !k.startsWith('users/'))) === before27 && ![...store.keys()].some((k) => k.startsWith('customer_merges/')));
  await merge('keepL', 'dupL');
  ok('...and once it can be read again, the same merge moves the link', isMoved(rowAt('doc_sign_tokens', m.sign), 'keepL', 'dupL'));
  // a stamped row never needs the users read, so a failing read does not stop a merge with no unstamped rows
  m = await teamWorld();
  failUserRead = true;
  let okAnyway = null;
  try { await merge('keepL', 'dupL'); okAnyway = true; } catch (e) { okAnyway = e.message; }
  failUserRead = false;
  ok('rep B\'s own link needs no users read (its owner IS the customer\'s owner): the merge goes through', okAnyway === true && isMoved(rowAt('doc_sign_tokens', m.sign), 'keepL', 'dupL'), String(okAnyway));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n28. the homeowner SIGNS a moved real signing link (review of the fix, Joe 2026-12-20): the kept customer\'s owner is told, and the kept lead gets the cancel-by date');
  // The link carries only rep B's uid (the files sit under it). Signing it used to tell rep B about a customer he no longer owns, leave the
  // kept customer's owner out, and stamp lead.cancelBy on nobody (the stamp's guard wants the lead's userId or a companyId, and a signing link
  // has neither); on a Kentucky insurance job the pay link reads that date as the only record of the signing.
  const KY = require(path.join(FN, 'ky-insurance-law.js'));
  const PACKET = KY.cancelPacketHtml({ transactionDate: '2026-01-05', timeZone: 'America/New_York', sellerName: 'Test Roofing Co', sellerAddress: '12 Test Lane, Cincinnati, OH 45202',
    email: 'info@example.test', homeownerName: 'Pat Doe', propertyAddress: '34 Sample Rd, Cincinnati, OH 45230', state: 'OH', kyInsurance: false });
  const CONTRACT_HTML = SIGN_ORIGINAL.replace('</body>', PACKET + '\n</body>');
  const widgetSign = (html) => html.replace('<canvas class="nbd-sig-canvas"></canvas>', `<img src="${PNG1}" alt="Homeowner" class="nbd-sig-img">`)
    .replace(/<div class="nbd-sig-controls">[\s\S]*?<\/span>\s*<\/div>/, '<div class="nbd-sig-date">Signed December 17, 2026</div>')
    .replace('data-nbd-sig="homeowner"', 'data-nbd-sig="homeowner" data-nbd-sig-finalized="1" data-nbd-sig-signed-at="2026-12-17T15:00:00.000Z"');
  const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const signedBells = (leadId) => [...store.values()].filter((v) => v.type === 'remote_signature' && v.leadId === leadId);
  const signSubmit = (tok) => hit('POST', '/signsubmit', { token: tok, signedHtml: widgetSign(CONTRACT_HTML) });
  const activityOf = (leadId, type) => [...store.entries()].filter(([k, v]) => k.startsWith('leads/' + leadId + '/activity/') && v.type === type).map(([, v]) => v);
  /** A contract with a Notice of Right to Cancel on `dupOwner`'s customer, its real signing link, and (on the kept customer) a contract link of its own, both minted by the real code. */
  async function signingWorld(dupOwner, keepOwner) {
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('leads/dupL', Object.assign({ userId: dupOwner, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
    put('leads/keepL', Object.assign({ userId: keepOwner, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
    const hp = htmlPathFor(dupOwner, 'dupL', 'doc-S');
    const kp = htmlPathFor(keepOwner, 'keepL', 'doc-K');
    putFile(hp, CONTRACT_HTML); putFile(kp, CONTRACT_HTML);
    put('leads/dupL/documents/doc-S', { typeName: 'Contract', type: 'contract', status: 'sent', htmlPath: hp });
    put('leads/keepL/documents/doc-K', { typeName: 'Contract', type: 'contract', status: 'sent', htmlPath: kp });
    const dupSign = await callable(RS.createSignRequest, { auth: asUser(dupOwner), data: { leadId: 'dupL', docId: 'doc-S', signerEmail: 'pat@example.test' }, rawRequest: {} });
    const keepSign = await callable(RS.createSignRequest, { auth: asUser(keepOwner), data: { leadId: 'keepL', docId: 'doc-K', signerEmail: 'pat@example.test' }, rawRequest: {} });
    return { hp, kp, sign: dupSign.v && dupSign.v.token, own: keepSign.v && keepSign.v.token, errs: [dupSign, keepSign].filter((x) => x.e).map((x) => x.e.message) };
  }
  const afterMerge = async (w) => { await merge('keepL', 'dupL'); return w; };

  // 28a. control: nothing merged, rep B signs his own customer's link: he is told, the lead is stamped
  let w = await signingWorld(REPB, OWNER);
  ok('premise: both contract links were made by the real mint (the signing link names an owner and no company)', !w.errs.length && !!w.sign && !!w.own && !hasCompany(rowAt('doc_sign_tokens', w.sign)), JSON.stringify(w.errs));
  r = await signSubmit(w.sign);
  ok('control (no merge): the homeowner signs rep B\'s own customer\'s link', r.code === 200 && r.json && r.json.ok === true, JSON.stringify([r.code, r.json]));
  ok('control: rep B is told, and the lead carries the cancel-by date the document row carries', signedBells('dupL').length === 1 && signedBells('dupL')[0].userId === REPB && signedBells('dupL')[0].title === 'Document signed'
    && isoDate(store.get('leads/dupL').cancelBy) && store.get('leads/dupL').cancelBy === store.get('leads/dupL/documents/doc-S').cancelBy, JSON.stringify([signedBells('dupL'), store.get('leads/dupL').cancelBy]));

  // 28b. rep B's customer merged into the owner's: sign the moved link
  w = await afterMerge(await signingWorld(REPB, OWNER));
  ok('premise: the merge moved the real signing link and left its owner (rep B, whose uid the files sit under)', isMoved(rowAt('doc_sign_tokens', w.sign), 'keepL', 'dupL') && rowAt('doc_sign_tokens', w.sign).ownerUid === REPB);
  r = await signSubmit(w.sign);
  ok('the homeowner signs the moved link and it is recorded', r.code === 200 && r.json && r.json.ok === true && store.get('leads/keepL/documents/doc-S').status === 'signed', JSON.stringify([r.code, r.json]));
  ok('the "Document signed" bell goes to the kept customer\'s owner', signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === OWNER && signedBells('keepL')[0].title === 'Document signed', JSON.stringify(signedBells('keepL').map((x) => [x.userId, x.title])));
  ok('...and nobody is told about it under rep B (the customer is no longer his)', [...store.values()].filter((v) => v.userId === REPB && (v.type === 'remote_signature' || v.type === 'estimate_viewed')).length === 0);
  const keptAfter = store.get('leads/keepL');
  ok('the KEPT lead gets the cancel-by date, the same one the document row carries', isoDate(keptAfter.cancelBy) && keptAfter.cancelBy === store.get('leads/keepL/documents/doc-S').cancelBy, JSON.stringify([keptAfter.cancelBy, store.get('leads/keepL/documents/doc-S').cancelBy]));
  ok('...which is what a Kentucky insurance job\'s pay link reads as the only record of the signing (payLinkHold)', KY.payLinkHold(keptAfter, { kyInsuranceHold: true }, new Date()).cancelBy === keptAfter.cancelBy, JSON.stringify(KY.payLinkHold(keptAfter, { kyInsuranceHold: true }, new Date())));
  ok('the trashed duplicate is not stamped', !('cancelBy' in store.get('leads/dupL')));
  ok('signing the contract retires the kept customer\'s own pending contract link (it is made under the kept customer\'s owner, not rep B)', rowAt('doc_sign_tokens', w.own).status === 'superseded', rowAt('doc_sign_tokens', w.own).status);

  // 28b2. the duplicate leaves Trash first (the very thing that used to kill this link): the moved link still signs, and the alert and the stamp still go to the kept customer
  w = await afterMerge(await signingWorld(REPB, OWNER));
  await removeFromTrash('dupL');
  r = await signSubmit(w.sign);
  ok('after the duplicate was removed from Trash the moved link still signs, the signed copy is kept, the owner of the kept customer is told and the kept lead is stamped', r.code === 200 && r.json && r.json.ok === true && objects.get(w.hp).body.toString('utf8').indexOf(PNG1) !== -1
    && signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === OWNER && isoDate(store.get('leads/keepL').cancelBy), JSON.stringify([r.code, r.json, signedBells('keepL').map((x) => x.userId), store.get('leads/keepL').cancelBy]));

  // 28c. the other direction: the duplicate was the owner's, the kept customer is rep B's
  w = await afterMerge(await signingWorld(OWNER, REPB));
  r = await signSubmit(w.sign);
  ok('the duplicate was the owner\'s and the kept customer is rep B\'s: rep B is told and his lead is stamped, not the owner', r.code === 200 && signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === REPB && isoDate(store.get('leads/keepL').cancelBy), JSON.stringify([r.code, signedBells('keepL').map((x) => x.userId), store.get('leads/keepL').cancelBy]));

  // 28d. a chain: rep B's customer into the owner's, that one into a third rep's. The link ends on the last customer.
  reset();
  put('users/' + REPB, { companyId: OWNER }); put('users/repCUid8', { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
  put('leads/cL', Object.assign({ userId: 'repCUid8', companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
  const chainHp = htmlPathFor(REPB, 'aL', 'doc-S');
  putFile(chainHp, CONTRACT_HTML);
  put('leads/aL/documents/doc-S', { typeName: 'Contract', type: 'contract', status: 'sent', htmlPath: chainHp });
  const chainSign = await callable(RS.createSignRequest, { auth: asUser(REPB), data: { leadId: 'aL', docId: 'doc-S', signerEmail: 'pat@example.test' }, rawRequest: {} });
  await merge('bL', 'aL'); await merge('cL', 'bL');
  r = await signSubmit(chainSign.v.token);
  ok('A (rep B) -> B (owner) -> C (a third rep): the signed bell goes to C\'s owner and C is stamped', r.code === 200 && signedBells('cL').length === 1 && signedBells('cL')[0].userId === 'repCUid8' && isoDate(store.get('leads/cL').cancelBy), JSON.stringify([r.code, signedBells('cL').map((x) => x.userId), store.get('leads/cL').cancelBy]));

  // 28e. the save and the stamp can fail: every alert and activity row still goes to the kept customer's owner
  w = await afterMerge(await signingWorld(REPB, OWNER));
  failStoragePath = w.hp; failBatch = true;
  r = await signSubmit(w.sign);
  failStoragePath = null; failBatch = false;
  ok('the signed copy could not be saved: the homeowner is told so (saved:false)', r.code === 200 && r.json && r.json.saved === false, JSON.stringify([r.code, r.json]));
  ok('...the bell says so and goes to the kept customer\'s owner', signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === OWNER && /NOT saved/.test(signedBells('keepL')[0].title), JSON.stringify(signedBells('keepL').map((x) => [x.userId, x.title])));
  ok('...and so does the row on the kept customer\'s timeline (the second channel)', activityOf('keepL', 'remote_signature_unsaved').length === 1 && activityOf('keepL', 'remote_signature_unsaved')[0].userId === OWNER, JSON.stringify(activityOf('keepL', 'remote_signature_unsaved')));
  ok('...and an unsaved signing stamps no cancel-by date, as before', !('cancelBy' in store.get('leads/keepL')));
  w = await afterMerge(await signingWorld(REPB, OWNER));
  failSetPath = 'leads/keepL/documents/doc-S'; failBatch = true;
  r = await signSubmit(w.sign);
  failSetPath = null; failBatch = false;
  ok('the signed copy is stored but the document row could not be stamped: the bell and the timeline row go to the kept customer\'s owner', r.code === 200 && signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === OWNER && /incomplete/.test(signedBells('keepL')[0].title)
    && activityOf('keepL', 'remote_signature_unstamped').length === 1 && activityOf('keepL', 'remote_signature_unstamped')[0].userId === OWNER, JSON.stringify([signedBells('keepL').map((x) => [x.userId, x.title]), activityOf('keepL', 'remote_signature_unstamped')]));

  // 28f. fail closed: a link whose merge the server's trail cannot vouch for keeps its old behaviour (the token's own owner is told, no lead is stamped)
  const staysOldWay = async (what, breakTrail) => {
    const x = await afterMerge(await signingWorld(REPB, OWNER));
    const restore = breakTrail();
    const q = await signSubmit(x.sign);
    if (restore) restore();
    ok('fail closed, ' + what + ': the signing itself still works', q.code === 200 && q.json && q.json.ok === true, JSON.stringify([q.code, q.json]));
    ok('...the bell stays with the token\'s own owner and the kept lead is not stamped', signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === REPB && !('cancelBy' in store.get('leads/keepL')), JSON.stringify([signedBells('keepL').map((y) => y.userId), store.get('leads/keepL').cancelBy]));
  };
  await staysOldWay('no merge trail row for it (a stamp alone is no proof)', () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k)); });
  await staysOldWay('a trail row of ANOTHER company', () => { [...store.entries()].filter(([k]) => k.startsWith('customer_merges/')).forEach(([k, v]) => { v.companyId = OTHER; }); });
  await staysOldWay('a merge trail that cannot be read', () => { failTrailRead = true; return () => { failTrailRead = false; }; });
  // the kept lead cannot be read once the link is burned: the signing is already recorded and still answers 200, and the alert follows the link's own owner (as it always did)
  w = await afterMerge(await signingWorld(REPB, OWNER));
  failLeadReadWhenBurned = w.sign;
  r = await signSubmit(w.sign);
  failLeadReadWhenBurned = null;
  ok('fail closed, the kept lead cannot be read after the link is burned: still answers 200 and the document reads signed, the bell stays with the link\'s own owner', r.code === 200 && r.json && r.json.ok === true && store.get('leads/keepL/documents/doc-S').status === 'signed'
    && signedBells('keepL').length === 1 && signedBells('keepL')[0].userId === REPB, JSON.stringify([r.code, r.json, signedBells('keepL').map((x) => x.userId)]));
  // the kept customer's id freed and created again by ANOTHER company: the link is refused on its path (rep B's folder is not that company's) before anything is alerted or stamped
  w = await afterMerge(await signingWorld(REPB, OWNER));
  put('leads/keepL', Object.assign({ userId: OTHER, companyId: OTHER, state: 'OH' }, LEAD_FIELDS));
  r = await signSubmit(w.sign);
  ok('fail closed, the kept lead id now belongs to ANOTHER company: the signing is refused, nothing is alerted or stamped, and the link is not used up', r.code === 410 && signedBells('keepL').length === 0 && !('cancelBy' in store.get('leads/keepL')) && rowAt('doc_sign_tokens', w.sign).status === 'pending', JSON.stringify([r.code, signedBells('keepL').length, rowAt('doc_sign_tokens', w.sign).status]));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n29. a moved real e-sign envelope (third review, Joe 2026-12-20): the signer completes, declines or lets it expire, and the KEPT customer\'s owner is told');
  // The envelope keeps rep B's uid as ownerUid (its files sit under it) and notifyRep (esign-io.js) addressed every bell to it: "Document signed",
  // "Signature declined", "Signing link expired" went to a rep who no longer owns the customer, and the kept customer's owner heard nothing.
  // Same class as the signing link of 28; every envelope here is made by the real handlers (createEsignEnvelope, saveEsignFields, sendEsignEnvelope).
  const ER = require(path.join(FN, 'esign-reminders.js'));
  const bellsOf = (type, leadId) => [...store.entries()].filter(([k, v]) => k.startsWith('notifications/') && v.type === type && (!leadId || v.leadId === leadId)).map(([, v]) => v);
  const esignBellsTo = (uid) => [...store.entries()].filter(([k, v]) => k.startsWith('notifications/') && /^esign_/.test(v.type) && v.userId === uid).map(([, v]) => v.type);
  const signEnvelope = (tok) => hit('POST', '/esignsubmit', { token: tok, consent: true, signerName: 'Pat Doe', values: { sig: { png: PNG1 } } });
  const declineEnvelope = (tok) => hit('POST', '/esigndecline', { token: tok, reason: 'not now' });
  /** rep B's customer with a real envelope sent, merged into the owner's (or not). `legacy`: an envelope made before its lead carried a companyId. */
  async function envelopeWorld(opts) {
    const o = opts || {};
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('leads/dupL', Object.assign({ userId: o.dupOwner || REPB, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
    put('leads/keepL', Object.assign({ userId: o.keepOwner || OWNER, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
    const mm = await mintReal('dupL', 'D', asUser(o.dupOwner || REPB));
    if (o.legacy) store.get('esign_envelopes/' + mm.envId).companyId = null;
    if (!o.noMerge) await merge('keepL', 'dupL');
    return mm;
  }

  // 29a. control: nothing merged, rep B's own customer: rep B is told
  let ew = await envelopeWorld({ noMerge: true });
  ok('premise: the real mints worked and the envelope names rep B as owner and the company', !ew.errs.length && !!ew.esignTok && rowAt('esign_envelopes', ew.envId).ownerUid === REPB && rowAt('esign_envelopes', ew.envId).companyId === OWNER, JSON.stringify(ew.errs));
  r = await signEnvelope(ew.esignTok);
  ok('control (no merge): the signer completes rep B\'s own envelope and rep B gets "Document signed" on his customer', r.code === 200 && r.json && r.json.complete === true && bellsOf('esign_completed', 'dupL').length === 1 && bellsOf('esign_completed', 'dupL')[0].userId === REPB, JSON.stringify([r.code, r.json, bellsOf('esign_completed').map((x) => [x.userId, x.leadId])]));
  const ctlCancelBy = store.get('leads/dupL').cancelBy;

  // 29b. rep B's customer merged into the owner's: the signer completes the moved envelope
  ew = await envelopeWorld();
  ok('premise: the merge moved the real envelope and left its owner (rep B, whose uid the files sit under)', isMoved(rowAt('esign_envelopes', ew.envId), 'keepL', 'dupL') && rowAt('esign_envelopes', ew.envId).ownerUid === REPB);
  r = await signEnvelope(ew.esignTok);
  ok('the signer completes the moved envelope', r.code === 200 && r.json && r.json.complete === true && rowAt('esign_envelopes', ew.envId).status === 'completed', JSON.stringify([r.code, r.json]));
  ok('"Document signed" goes to the kept customer\'s owner, on the kept customer', bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === OWNER && bellsOf('esign_completed')[0].leadId === 'keepL', JSON.stringify(bellsOf('esign_completed').map((x) => [x.userId, x.leadId])));
  ok('...and nobody is told about it under rep B (the customer is no longer his)', esignBellsTo(REPB).length === 0, JSON.stringify(esignBellsTo(REPB)));
  ok('the kept lead carries the cancel-by date the control got, and the trashed duplicate none', isoDate(ctlCancelBy) && store.get('leads/keepL').cancelBy === ctlCancelBy && !('cancelBy' in store.get('leads/dupL')), JSON.stringify([ctlCancelBy, store.get('leads/keepL').cancelBy]));

  // 29b2. the other bells of the same envelope: declined, and the link expiring
  ew = await envelopeWorld();
  r = await declineEnvelope(ew.esignTok);
  ok('the signer declines the moved envelope: "Signature declined" goes to the kept customer\'s owner', r.code === 200 && bellsOf('esign_declined').length === 1 && bellsOf('esign_declined')[0].userId === OWNER && bellsOf('esign_declined')[0].leadId === 'keepL' && esignBellsTo(REPB).length === 0, JSON.stringify([r.code, bellsOf('esign_declined').map((x) => [x.userId, x.leadId]), esignBellsTo(REPB)]));
  ew = await envelopeWorld();
  const dueAt = rowAt('esign_envelopes', ew.envId).linkExpiresAt;
  const swept = await ER._runSweep(db, dueAt);   // the in-memory store compares a filter by equality, so "now" is the envelope's own expiry
  ok('the moved envelope\'s link expires: "Signing link expired" goes to the kept customer\'s owner', swept.expired === 1 && bellsOf('esign_expired').length === 1 && bellsOf('esign_expired')[0].userId === OWNER && esignBellsTo(REPB).length === 0, JSON.stringify([swept, bellsOf('esign_expired').map((x) => [x.userId, x.leadId])]));

  // 29c. an envelope made before its lead carried a company (companyId null): the stamp and the bell rest on the merge trail
  ew = await envelopeWorld({ legacy: true });
  ok('premise: the legacy envelope names no company and the merge still moved it', rowAt('esign_envelopes', ew.envId).companyId === null && isMoved(rowAt('esign_envelopes', ew.envId), 'keepL', 'dupL'));
  r = await signEnvelope(ew.esignTok);
  ok('legacy envelope: "Document signed" goes to the kept customer\'s owner', r.code === 200 && bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === OWNER && esignBellsTo(REPB).length === 0, JSON.stringify([r.code, bellsOf('esign_completed').map((x) => x.userId)]));
  ok('...and the KEPT lead gets the cancel-by date (the stamp followed the envelope\'s old owner and found no lead of his)', isoDate(store.get('leads/keepL').cancelBy) && store.get('leads/keepL').cancelBy === ctlCancelBy, String(store.get('leads/keepL').cancelBy));

  // 29d. the other direction, and a chain
  ew = await envelopeWorld({ dupOwner: OWNER, keepOwner: REPB });
  r = await signEnvelope(ew.esignTok);
  ok('the duplicate was the owner\'s and the kept customer is rep B\'s: rep B is told, not the owner', r.code === 200 && bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === REPB && esignBellsTo(OWNER).length === 0, JSON.stringify([r.code, bellsOf('esign_completed').map((x) => x.userId)]));
  reset();
  put('users/' + REPB, { companyId: OWNER }); put('users/repCUid8', { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
  put('leads/cL', Object.assign({ userId: 'repCUid8', companyId: OWNER, state: 'OH' }, LEAD_FIELDS));
  ew = await mintReal('aL', 'A', asUser(REPB));
  await merge('bL', 'aL'); await merge('cL', 'bL');
  r = await signEnvelope(ew.esignTok);
  ok('A (rep B) -> B (owner) -> C (a third rep): "Document signed" goes to C\'s owner and C is stamped', r.code === 200 && bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === 'repCUid8' && bellsOf('esign_completed')[0].leadId === 'cL' && isoDate(store.get('leads/cL').cancelBy), JSON.stringify([r.code, bellsOf('esign_completed').map((x) => [x.userId, x.leadId]), store.get('leads/cL').cancelBy]));

  // 29e. fail closed: what the server cannot vouch for keeps the old behaviour (the envelope's own owner is told, no lead is stamped)
  const staysWithOwner = async (what, opts, breakIt) => {
    const x = await envelopeWorld(opts);
    const restore = breakIt(x);
    const q = await signEnvelope(x.esignTok);
    if (restore) restore();
    ok('fail closed, ' + what + ': the signing itself still works', q.code === 200 && q.json && q.json.complete === true, JSON.stringify([q.code, q.json]));
    ok('...the bell stays with the envelope\'s own owner and the kept lead is not stamped', bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === REPB && !('cancelBy' in store.get('leads/keepL')), JSON.stringify([bellsOf('esign_completed').map((y) => y.userId), store.get('leads/keepL').cancelBy]));
  };
  await staysWithOwner('a legacy envelope with no merge trail row (a stamp alone is no proof)', { legacy: true }, () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k)); });
  await staysWithOwner('a legacy envelope and a trail row of ANOTHER company', { legacy: true }, () => { [...store.entries()].filter(([k]) => k.startsWith('customer_merges/')).forEach(([k, v]) => { v.companyId = OTHER; }); });
  await staysWithOwner('a legacy envelope and a merge trail that cannot be read', { legacy: true }, () => { failTrailRead = true; return () => { failTrailRead = false; }; });
  // an envelope that names its company is judged on that company alone: the stamp says nothing once the lead is another company's
  ew = await envelopeWorld();
  put('leads/keepL', Object.assign({ userId: OTHER, companyId: OTHER, state: 'OH' }, LEAD_FIELDS));
  r = await signEnvelope(ew.esignTok);
  ok('fail closed, the kept lead id now belongs to ANOTHER company: its owner is never addressed, nobody of the old company is told about it on that lead and nothing is stamped', !esignBellsTo(OTHER).length && !esignBellsTo(OWNER).length && !('cancelBy' in store.get('leads/keepL')), JSON.stringify([r.code, bellsOf('esign_completed').map((x) => [x.userId, x.leadId]), store.get('leads/keepL').cancelBy]));
  // a lead that cannot be read once the envelope is completed: the signing is recorded and still answers 200, the bell follows the envelope's own owner
  ew = await envelopeWorld();
  failLeadReadWhenCompleted = ew.envId;
  r = await signEnvelope(ew.esignTok);
  failLeadReadWhenCompleted = null;
  ok('fail closed, the kept lead cannot be read when the bell is written: the signing still answers 200 and the bell follows the envelope\'s own owner', r.code === 200 && r.json && r.json.complete === true && bellsOf('esign_completed').length === 1 && bellsOf('esign_completed')[0].userId === REPB, JSON.stringify([r.code, r.json, bellsOf('esign_completed').map((x) => x.userId)]));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n30. a moved portal link shows the kept customer\'s own shared photos too (third review, Joe 2026-12-20)');
  // getHomeownerPortalView read only the photos whose userId is the LINK's owner (rep B). After a cross-rep merge both reps' photos sit on the kept
  // customer, and the page built from rep B's link showed rep B's and dropped the owner's own: an incomplete gallery on a link that "keeps working".
  // The page now shows the whole company's shared photos (portal.js _companyPhotos, 2026-12-22), whoever took them, so a moved link needs no proof of its own here.
  // The rep card and every homeowner action (callback, message, upload, rating) went to the link's owner then, on purpose: they were one rep. Round 7b moved the actions to the
  // kept customer's owner (31) and round 7c the card (33), so the card below is the kept rep's.
  const galleryOf = async (token) => { const res = await hit('POST', '/portalview', { token }); return { code: res.code, urls: ((res.json && res.json.photos) || []).map((x) => x.url).sort(), rep: res.json && res.json.rep && res.json.rep.displayName }; };
  // Each photo is an address of ours that carries the link that was opened (portal-files.js, 2026-12-30).
  const at30 = (token, ...ids) => ids.map((id) => '/portal-file/' + token + '/photo/' + id + '/f').join();
  const photoRow = (leadId, uid, name, extra) => Object.assign({ leadId, userId: uid, companyId: uid === OTHER ? OTHER : OWNER, sharedWithHomeowner: true, url: 'https://example.test/' + name + '.jpg', phase: 'During' }, extra || {});
  async function photoWorld(opts) {
    const o = opts || {};
    reset();
    put('users/' + REPB, { companyId: OWNER, displayName: 'Rep Bee' }); put('users/' + OWNER, { companyId: OWNER, displayName: 'Owner Oh' }); put('users/repCUid8', { companyId: OWNER });
    put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD_FIELDS));
    put('leads/keepL', Object.assign({ userId: OWNER, companyId: OWNER }, LEAD_FIELDS));
    put('portal_tokens/PORTALDUPTOKEN1', { leadId: 'dupL', ownerUid: REPB, companyId: o.legacy ? null : OWNER, maxUses: 100, uses: 0 });
    put('photos/pDup', photoRow('dupL', REPB, 'dup'));
    put('photos/pKeep', photoRow('keepL', OWNER, 'keep'));
    put('photos/pHidden', photoRow('keepL', OWNER, 'hidden', { sharedWithHomeowner: false }));
    put('photos/pRepC', photoRow('keepL', 'repCUid8', 'repc'));
    put('photos/pForeign', photoRow('keepL', OTHER, 'foreign'));
    if (!o.noMerge) await merge('keepL', 'dupL');
    return 'PORTALDUPTOKEN1';
  }
  let pw = await photoWorld({ noMerge: true });
  let g = await galleryOf(pw);
  ok('control (no merge): rep B\'s link shows the photos shared on rep B\'s own customer', g.code === 200 && g.urls.join() === at30(pw, 'pDup'), JSON.stringify(g));
  pw = await photoWorld();
  ok('premise: the merge moved rep B\'s portal link and every photo onto the kept customer', isMoved(rowAt('portal_tokens', pw), 'keepL', 'dupL') && ['pDup', 'pKeep'].every((id) => rowAt('photos', id).leadId === 'keepL'));
  g = await galleryOf(pw);
  ok('the moved link opens', g.code === 200, JSON.stringify(g));
  ok('...and its gallery has rep B\'s photo AND the kept customer\'s own shared photo', g.urls.includes(at30(pw, 'pDup')) && g.urls.includes(at30(pw, 'pKeep')), JSON.stringify(g.urls));
  const TEAM30 = at30(pw, 'pDup', 'pKeep', 'pRepC');
  ok('...with a third teammate\'s, and nothing else: not a photo that is not shared, not another company\'s', g.urls.join() === TEAM30, JSON.stringify(g.urls));
  ok('the rep card is the kept customer\'s rep (round 7c, Joe 2026-12-25: the one who now receives a callback or a message from this page)', g.rep === 'Owner Oh', String(g.rep));
  // the homeowner's own upload through the KEPT customer's own link is one of the kept customer's shared photos: it shows too
  pw = await photoWorld();
  put('photos/pUp', photoRow('keepL', OWNER, 'up', { source: 'homeowner', path: 'homeowner-uploads/' + OWNER + '/keepL/1.jpg', url: 'https://example.test/up.jpg', urlExpiresAt: Date.now() + 10 * 86400000 }));
  g = await galleryOf(pw);
  ok('a homeowner upload of the kept customer\'s own shows in the gallery', g.urls.includes(at30(pw, 'pUp')), JSON.stringify(g.urls));
  // a legacy link (no company on it): the merge trail is the proof
  pw = await photoWorld({ legacy: true });
  ok('premise: the legacy link names no company and the merge still moved it', rowAt('portal_tokens', pw).companyId === null && isMoved(rowAt('portal_tokens', pw), 'keepL', 'dupL'), JSON.stringify(rowAt('portal_tokens', pw)));
  g = await galleryOf(pw);
  ok('legacy link: the company\'s shared photos, nothing else', g.code === 200 && g.urls.join() === TEAM30, JSON.stringify(g));
  // the merge's proof plays no part in the gallery: the same photos, and never another company's
  const galleryStaysNarrow = async (what, breakIt) => {
    const t = await photoWorld({ legacy: true });
    const restore = breakIt();
    const q = await galleryOf(t);
    if (restore) restore();
    ok(what + ': the link opens with the company\'s shared photos, never another company\'s', q.code === 200 && q.urls.join() === TEAM30, JSON.stringify(q));
  };
  await galleryStaysNarrow('a legacy link with no merge trail row (a stamp alone is no proof)', () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k)); });
  await galleryStaysNarrow('a legacy link and a trail row of ANOTHER company', () => { [...store.entries()].filter(([k]) => k.startsWith('customer_merges/')).forEach(([k, v]) => { v.companyId = OTHER; }); });
  await galleryStaysNarrow('a legacy link and a merge trail that cannot be read', () => { failTrailRead = true; return () => { failTrailRead = false; }; });
  // a link with no merge stamp shows the same company photos
  pw = await photoWorld({ noMerge: true });
  put('portal_tokens/PORTALPLAINTOKEN', { leadId: 'keepL', ownerUid: REPB, companyId: OWNER, maxUses: 100, uses: 0 });
  g = await galleryOf('PORTALPLAINTOKEN');
  ok('a link carrying no merge stamp, on another rep\'s customer: the company\'s shared photos of that customer', g.code === 200 && g.urls.join() === at30('PORTALPLAINTOKEN', 'pKeep', 'pRepC'), JSON.stringify(g));

  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n31. what the homeowner does on a moved portal link is told to the KEPT customer\'s owner (Joe, round 7b)');
  // Every homeowner action on a portal link (callback, message, photo, rating, warranty claim, estimate view, the visit log) was addressed to the
  // link's ownerUid, the rep the link was made under. A merge leaves that uid where it is (the files sit under it) and stamps mergedFromLeadId, so after
  // rep B's customer is merged into the owner's, the bell, the activity row and the row a rep reads by uid went to rep B and the customer's own owner
  // heard nothing. They now follow path-owner.js keptCustomerOwner (the link's company, or the server's merge trail), and fall back to the link's own
  // owner on any doubt. Tenant keys and storage paths are NOT re-pointed (the rep card is, since round 7c: 33). Every link below is written by the real portal-token writer and
  // every merge is the real handler.
  const REPC = 'repCUid8';
  const OTHER_REP = 'otherRepUid5';
  const EST31 = 'EST31';
  const sharp31 = require(path.join(FN, 'node_modules', 'sharp'));
  const PHOTO31 = 'data:image/png;base64,' + (await sharp31({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer()).toString('base64');
  const rowsAt = (prefix) => [...store.entries()].filter(([k]) => k.startsWith(prefix + '/') && !k.slice(prefix.length + 1).includes('/')).map(([, v]) => v);
  const notifTo = (type) => rowsAt('notifications').filter((v) => v.type === type).map((v) => v.userId);
  const homeownerPhotos = () => rowsAt('photos').filter((p) => p.source === 'homeowner');
  /** The homeowner's seven actions: the bell, the activity row and the row a rep reads by uid each one writes (`fields` of them). */
  const ACTIONS31 = [
    { name: 'photo upload', url: '/portalupload', ok: 200, body: (t) => ({ token: t, dataUrl: PHOTO31, caption: 'ridge' }), notif: 'homeowner_upload', rowOwners: () => homeownerPhotos().map((p) => p.userId) },
    { name: 'callback request', url: '/portalcallback', ok: 200, body: (t) => ({ token: t, slot: 'today', note: 'after 5' }), notif: 'homeowner_callback', act: 'callback_request' },
    { name: 'warranty claim', url: '/portalwarranty', ok: 200, body: (t) => ({ token: t, issueDescription: 'Drip by the chimney' }), notif: 'homeowner_warranty_claim', act: 'warranty_claim_reported' },
    { name: 'rating', url: '/portalrating', ok: 200, body: (t) => ({ token: t, stars: 5, comment: 'Great crew' }), notif: 'customer_rating', act: 'customer_rating' },
    { name: 'message', url: '/portalmessage', ok: 200, body: (t) => ({ token: t, text: 'Is Thursday still on?' }), notif: 'portal_message', act: 'portal_message_in',
      rowOwners: (w) => rowsAt('leads/' + w.leadId + '/portal_messages').map((m) => m.ownerUid) },
    { name: 'estimate view', url: '/estimateview', ok: 200, body: (t) => ({ token: t, estimateId: EST31 }), act: 'estimate_viewed' },
    { name: 'portal visit log', url: '/customerevent', ok: 204, body: (t) => ({ token: t, type: 'portal_open' }), rowOwners: () => rowsAt('customerAuditEvents').map((e) => e.ownerUid) },
  ];
  const fieldsOf = (a) => (a.notif ? 1 : 0) + (a.act ? 1 : 0) + (a.rowOwners ? 1 : 0);
  /**
   * kind 'own'     rep B's own customer, nothing merged
   *      'team'    rep B's customer merged into the owner's; the link names the company (it was minted for a customer that had one)
   *      'chain'   A (rep B) -> B (the owner) -> C (a third rep); the link is on A
   *      'keeper'  the KEPT customer's own link (the owner's), after the merge
   *      'plain'   a link of rep B's on the owner's customer that no merge moved (no stamp)
   * opt.legacy: the link was minted before the customer had a companyId, so it names none and the merge trail is the only proof.
   */
  async function actionWorld(kind, opt) {
    const o = opt || {};
    reset();
    [REPB, REPC, OWNER].forEach((u) => { put('users/' + u, { companyId: OWNER, displayName: u === REPB ? 'Rep Bee' : 'Someone' }); authClaims[u] = { companyId: OWNER }; });
    if (o.claims) Object.assign(authClaims, o.claims);
    const lead = (uid) => Object.assign({ userId: uid, companyId: OWNER }, plainLead31());
    const chain = kind === 'chain';
    put('leads/' + (chain ? 'aL' : 'dupL'), lead(REPB));
    put('leads/' + (chain ? 'bL' : 'keepL'), lead(OWNER));
    if (chain) put('leads/cL', lead(REPC));
    const first = chain ? 'aL' : (kind === 'keeper' || kind === 'plain') ? 'keepL' : 'dupL';
    const maker = kind === 'keeper' ? OWNER : REPB;
    const mintLead = Object.assign({}, store.get('leads/' + first), { userId: maker });
    if (o.legacy) delete mintLead.companyId;
    const minted = await PM.writePortalToken(db, first, mintLead, maker, 30);
    delete store.get('portal_tokens/' + minted.token).expiresAt;   // the in-memory store cannot hold a Timestamp
    put('estimates/' + EST31, { leadId: first, userId: maker, companyId: OWNER, sharedWithHomeowner: true, total: 12000, grandTotal: 12000 });
    if (kind === 'team' || kind === 'keeper') await merge('keepL', 'dupL');
    if (chain) { await merge('bL', 'aL'); await merge('cL', 'bL'); }
    if (o.after) o.after();
    return { token: minted.token, leadId: store.get('portal_tokens/' + minted.token).leadId, made: store.get('portal_tokens/' + minted.token) };
  }
  const plainLead31 = () => Object.assign({ stage: 'final_payment' }, LEAD_FIELDS);
  /** One action in a fresh world: who every rep-addressed field names, how many such fields were written, and what the endpoint answered. */
  async function runAction(a, kind, opt, during) {
    const w = await actionWorld(kind, opt);
    trailReadCount = 0;
    const restore = during ? during() : null;
    const res = await hit('POST', a.url, a.body(w.token));
    if (restore) restore();
    const uids = [].concat(a.notif ? notifTo(a.notif) : [], a.act ? activityOf(w.leadId, a.act).map((x) => x.userId) : [], a.rowOwners ? a.rowOwners(w) : []);
    return { w, code: res.code, uids, trailReads: trailReadCount, json: res.json };
  }
  const named = (r, a, uid) => r.code === a.ok && r.uids.length === fieldsOf(a) && r.uids.every((u) => u === uid);
  const show = (r) => JSON.stringify({ code: r.code, uids: r.uids, err: r.json && r.json.error });

  // 31a. premise: the link the real writer makes carries the rep's uid and the company, nothing about a merge
  let a31 = await actionWorld('team');
  ok('premise: the real writer\'s link names rep B as owner and minter and the company, and the merge moved it and stamped it', a31.made.ownerUid === REPB && a31.made.mintedBy === REPB && a31.made.companyId === OWNER && a31.made.leadId === 'keepL' && a31.made.mergedFromLeadId === 'dupL', JSON.stringify(a31.made));
  ok('premise: the kept customer is the owner\'s and the trail row exists', store.get('leads/keepL').userId === OWNER && rowsAt('customer_merges').some((m) => m.dupId === 'dupL' && m.keepId === 'keepL' && m.companyId === OWNER));

  // 31b. controls: a link nobody merged. Same answer as always, and not one merge-trail query.
  for (const a of ACTIONS31) {
    let r = await runAction(a, 'own');
    ok('control, ' + a.name + ' on rep B\'s own customer: everything goes to rep B, no trail read', named(r, a, REPB) && r.trailReads === 0, show(r) + ' trailReads=' + r.trailReads);
    r = await runAction(a, 'keeper');
    ok('control, ' + a.name + ' on the KEPT customer\'s own link: everything goes to the owner, no trail read', named(r, a, OWNER) && r.trailReads === 0, show(r) + ' trailReads=' + r.trailReads);
    r = await runAction(a, 'plain');
    ok('control, ' + a.name + ' on a link with no merge stamp: the link\'s owner stays the one told (never widened), no trail read', named(r, a, REPB) && r.trailReads === 0, show(r) + ' trailReads=' + r.trailReads);
  }

  // 31c. a moved link the company vouches for, and one only the merge trail vouches for
  for (const a of ACTIONS31) {
    let r = await runAction(a, 'team');
    ok('moved link, ' + a.name + ': the kept customer\'s owner is told, rep B is not', named(r, a, OWNER), show(r));
    r = await runAction(a, 'team', { legacy: true });
    ok('moved link with no company on it (the trail is the proof), ' + a.name + ': the kept customer\'s owner is told', named(r, a, OWNER), show(r));
    r = await runAction(a, 'chain');
    ok('chain A (rep B) -> B (owner) -> C (a third rep), ' + a.name + ': C\'s owner is told', named(r, a, REPC), show(r));
    r = await runAction(a, 'chain', { legacy: true });
    ok('chain, link with no company, ' + a.name + ': C\'s owner is told (the trail walks both hops)', named(r, a, REPC), show(r));
  }

  // 31d. unproven: the link was moved (it carries the stamp) but nothing the server wrote vouches for it -> alerts stay with the link's own owner, exactly as today
  const trailRows = () => [...store.keys()].filter((k) => k.startsWith('customer_merges/'));
  const unproven = [
    ['a stamp with no merge trail row, and a client-written mergedInto / mergedLeadIds on the leads (forgeable fields)', () => { trailRows().forEach((k) => store.delete(k)); store.get('leads/dupL').mergedInto = 'keepL'; store.get('leads/keepL').mergedLeadIds = ['dupL']; }],
    ['a trail row of ANOTHER company', () => { trailRows().forEach((k) => { store.get(k).companyId = OTHER; }); }],
    ['the kept lead id now created again by ANOTHER company (its owner is a stranger)', () => { put('leads/keepL', { userId: OTHER_REP, companyId: OTHER, stage: 'final_payment', firstName: 'Sam', lastName: 'Roe' }); }],
  ];
  for (const [what, breakIt] of unproven) {
    for (const a of ACTIONS31) {
      const r = await runAction(a, 'team', { legacy: true, after: breakIt });
      const strangers = r.uids.some((u) => u === OTHER_REP || u === OTHER);
      ok('unproven (' + what.slice(0, 48) + '...), ' + a.name + ': the link\'s own owner, never the lead\'s owner and never a stranger', !strangers && r.uids.every((u) => u === REPB) && (r.code >= 400 || named(r, a, REPB)), show(r));
    }
  }
  for (const a of ACTIONS31) {
    const r = await runAction(a, 'team', { legacy: true }, () => { failTrailRead = true; return () => { failTrailRead = false; }; });
    ok('unproven (the merge trail cannot be read), ' + a.name + ': the answer is the link\'s own owner, and the homeowner is still served', named(r, a, REPB), show(r));
  }

  // 31e. what must NOT move: the tenant keys and the storage path (the rep card moved in round 7c: 33)
  const up = await runAction(ACTIONS31[0], 'team');
  const ph = homeownerPhotos()[0] || {};
  ok('the uploaded photo\'s storage path stays under the link\'s own uid and the kept lead', typeof ph.path === 'string' && ph.path.indexOf('homeowner-uploads/' + REPB + '/keepL/') === 0, ph.path);
  ok('...its company key is still the owner\'s company claim, and the photo is the kept owner\'s to read by userId', ph.companyId === OWNER && ph.userId === OWNER && ph.leadId === 'keepL', JSON.stringify(ph));
  const msg = await runAction(ACTIONS31.find((x) => x.name === 'message'), 'team');
  ok('the message thread keeps the lead\'s company as its tenant key (the owner field alone moved)', rowsAt('leads/keepL/portal_messages').every((m) => m.companyId === OWNER && m.ownerUid === OWNER), JSON.stringify(rowsAt('leads/keepL/portal_messages')));
  const pageReq = await hit('POST', '/portalview', { token: msg.w.token });
  ok('the rep card on the page is the kept customer\'s rep, as in 30 (round 7c)', pageReq.code === 200 && pageReq.json && pageReq.json.rep && pageReq.json.rep.displayName === 'Someone', JSON.stringify(pageReq.json && pageReq.json.rep));

  // 31f. the real-time "strike" push of an estimate_view audit event follows the row's owner
  const strikeW = await actionWorld('team');
  const evRes = await hit('POST', '/customerevent', { token: strikeW.token, type: 'estimate_view', resourceId: EST31 });
  const evRow = rowsAt('customerAuditEvents').find((e) => e.type === 'estimate_view');
  ok('the estimate_view audit row is the kept owner\'s', evRes.code === 204 && !!evRow && evRow.ownerUid === OWNER && evRow.leadId === 'keepL', JSON.stringify([evRes.code, evRow]));
  await CA.onEstimateViewedStrike.run({ data: { data: () => evRow } });
  const strikes = rowsAt('notifications');
  ok('...so the real-time strike lands on the kept owner and nobody else', strikes.length === 1 && strikes[0].userId === OWNER && strikes[0].leadId === 'keepL', JSON.stringify(strikes.map((n) => [n.type, n.userId, n.leadId])));

  // 31g. the tenant key of a homeowner photo is still read from the LINK owner's claims (what it always was); only the row owner moved
  await runAction(ACTIONS31[0], 'team', { claims: { [REPB]: { companyId: 'repBClaim' } } });
  ok('a moved link\'s photo: userId is the kept owner\'s, companyId is still the claim of the uid the link was made under', homeownerPhotos().length === 1 && homeownerPhotos()[0].userId === OWNER && homeownerPhotos()[0].companyId === 'repBClaim', JSON.stringify(homeownerPhotos()));

  // 31h. the helper on its own: one answer per request, no read for a link nobody merged, and never an error
  const PO31 = require(path.join(FN, 'path-owner.js'));
  let leadReads = 0; let leadBoom = false;
  const spyDb = { collection: (n) => db.collection(n), doc: (pth) => { const r = db.doc(pth); if (!pth.startsWith('leads/')) return r; return { get: async () => { leadReads++; if (leadBoom) throw new Error('lead unreadable'); return r.get(); } }; } };
  const moved = (await actionWorld('team', { legacy: true })).made;
  let q = await PO31.keptOwnerForRequest(spyDb, {}, { ownerUid: REPB }, 'keepL');
  ok('a link with no merge stamp: its own owner, with no read at all', q === REPB && leadReads === 0);
  const reqA = {};
  trailReadCount = 0;
  q = await PO31.keptOwnerForRequest(spyDb, reqA, moved, 'keepL');
  const first = q;
  q = await PO31.keptOwnerForRequest(spyDb, reqA, moved, 'keepL');
  ok('a moved link: the kept owner, asked twice in one request but read once (the lead once, the trail once)', first === OWNER && q === OWNER && leadReads === 1 && trailReadCount === 1, JSON.stringify([first, q, leadReads, trailReadCount]));
  q = await PO31.keptOwnerForRequest(spyDb, {}, moved, 'keepL');
  ok('...and a different request asks again', q === OWNER && leadReads === 2);
  q = await PO31.keptOwnerForRequest(spyDb, undefined, moved, 'keepL');
  ok('...a caller with no request object still gets the answer', q === OWNER);
  leadReads = 0;
  q = await PO31.keptOwnerForRequest(spyDb, {}, moved, 'keepL', store.get('leads/keepL'));
  ok('the lead the caller already holds is not read again', q === OWNER && leadReads === 0);
  leadBoom = true;
  q = await PO31.keptOwnerForRequest(spyDb, {}, moved, 'keepL');
  leadBoom = false;
  ok('a lead that cannot be read: the link\'s own owner, no error', q === REPB);
  store.get('leads/keepL').userId = '';
  q = await PO31.keptOwnerForRequest(spyDb, {}, moved, 'keepL');
  ok('a kept lead with no owner: the link\'s own owner', q === REPB);
  q = await PO31.keptOwnerForRequest(spyDb, {}, Object.assign({}, moved, { mergedFromLeadId: 'a/b' }), 'keepL');
  ok('a stamp that is not a lead id: the link\'s own owner, nothing read for it', q === REPB);
  }


  // ══════════════════════════════════════════════════════════════════════════
  {
  console.log('\n32. the rows the OTHER rep created move with the customer (Joe, round 7b: "Move everything that rep created, same owner proof")');
  // The merge moved a top-level row only when it named this company (companyId, or a userId that IS the company id) or was an
  // owner-only link. A row rep B wrote under his OWN uid with no company stamp (a dashboard quick-upload photo made before photos were
  // stamped, a call or text tap in `communications`, an older estimate, a retired top-level task, an sms_log / email_log row, whose sender
  // field is `uid`) was skipped, stayed on the trashed duplicate, and went with it when the duplicate left Trash (photos: row and object).
  // Now such a row moves when it names the duplicate AND its creator uid is somebody in the KEPT customer's company (the proof the file
  // paths use: path-owner.js uidProvenInTenant); any other row stays, untouched, and is counted. Only leadId / mergedFromLeadId / jobId
  // are written, exactly as every other moved row: no companyId or userId is stamped, so who can read a row does not change.
  const OUTSIDER = 'outsiderUid4', GHOST = 'ghostUid5', LEFTREP = 'leftUid7', REPC32 = 'repCUid8';
  const LEFTOVERS = require(path.join(FN, 'customer-merge-leftovers.js'));
  const LEAD32 = { firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' };
  const rowsOf32 = (coll) => [...store.entries()].filter(([k]) => k.startsWith(coll + '/') && !k.slice(coll.length + 1).includes('/')).map(([k, v]) => [k.slice(coll.length + 1), v]);
  const snap32 = (keys) => keys.map((k) => JSON.stringify(store.get(k)));
  const PHOTO = (o) => Object.assign({ leadId: 'dupL', url: 'https://storage.example.test/photo.jpg', name: 'IMG_0001.jpg', createdAt: 'TS', uploadedAt: 'TS' }, o);
  const COMM = (o) => Object.assign({ leadId: 'dupL', type: 'call', direction: 'outbound', content: 'Tapped call link', timestamp: 'TS', source: 'crm_link_click' }, o);
  const SMS = (o) => Object.assign({ to: '+15135550101', body: 'On my way', leadId: 'dupL', date: 'TS', sentAt: 'TS', status: 'sent', twilioSid: null, toDigits: '5135550101' }, o);
  const MAIL = (o) => Object.assign({ to: 'pat@example.test', subject: 'Your estimate', leadId: 'dupL', date: 'TS', sentAt: 'TS', status: 'sent' }, o);
  // a top-level timeline note as the real writers shape it (stage-write.js, payment-timeline.js, job-spine.js, dashboard-actions.js): the author's uid in userId, no companyId
  const NOTE = (o) => Object.assign({ leadId: 'dupL', text: 'Moved to Estimate sent', type: 'stage_change', createdAt: 'TS', createdBy: 'Rep B' }, o);
  const QUICK_PATH = 'photos/' + REPB + '/dupL/1700000000000_IMG_0001.jpg';
  /** Rep B's customer (a team company) and everything rep B left on it, as the real writers shaped it. */
  function world32() {
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('users/' + REPC32, { companyId: OWNER });
    put('users/' + OUTSIDER, { companyId: OTHER });
    put('users/' + LEFTREP, {});                                    // a user with no company (left it)
    put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
    put('leads/dupL/jobs/jobA', { name: 'Roof', stage: 'lead' });
    putFile(QUICK_PATH, 'invented jpeg bytes', 'image/jpeg');
    const rows = {
      // photos: dashboard quick upload before companyId was stamped = userId only, no companyId
      'photos/qPhoto1': PHOTO({ userId: REPB, storagePath: QUICK_PATH }),
      'photos/qPhoto2': PHOTO({ userId: REPB, jobId: 'jobA' }),
      'photos/repCPhoto': PHOTO({ userId: REPC32 }),
      'communications/call1': COMM({ userId: REPB }),
      'communications/note1': COMM({ userId: REPB, type: 'note', title: 'Job value updated', content: 'Primary estimate set', source: 'primary_switch' }),
      'notes/stageNote1': NOTE({ userId: REPB }),
      'notes/spineNote1': NOTE({ userId: REPB, text: 'Contract signed', type: 'job_spine', createdBy: 'Job spine' }),
      'tasks/oldTask1': { leadId: 'dupL', userId: REPB, title: 'Call back', done: false, createdAt: 'TS' },
      'estimates/legacyEst1': { leadId: 'dupL', userId: REPB, jobId: 'jobA', name: 'Roof replacement', status: 'draft', createdAt: 'TS' },
      'sms_log/sms1': SMS({ uid: REPB }),
      'email_log/mail1': MAIL({ uid: REPB }),
    };
    const stays = {
      'photos/outsiderPhoto': PHOTO({ userId: OUTSIDER }),                        // another company's user
      'photos/ghostPhoto': PHOTO({ userId: GHOST }),                              // a uid nobody knows
      'photos/leftPhoto': PHOTO({ userId: LEFTREP }),                             // a user with no company
      'photos/noOwnerPhoto': PHOTO({}),                                           // nobody to prove
      'photos/otherCoPhoto': PHOTO({ userId: REPB, companyId: OTHER }),           // names ANOTHER company: the stamp decides, whoever made it
      'photos/forgedPhoto': PHOTO({ userId: GHOST, mergedFromLeadId: 'dupL', pathLeadId: 'dupL' }), // a stamp written in the row is not a proof
      'photos/elsewhere': PHOTO({ userId: REPB, leadId: 'thirdL' }),              // rep B's, but another customer's
      'photos/otherTenantLead': PHOTO({ userId: OUTSIDER, leadId: 'otherL' }),   // another company's customer
      'communications/ghostComm': COMM({ userId: GHOST }),
      'notes/ghostNote': NOTE({ userId: GHOST }),                                  // an author nobody knows
      'notes/elsewhereNote': NOTE({ userId: REPB, leadId: 'thirdL' }),             // rep B's, but another customer's
      'tasks/outsiderTask': { leadId: 'dupL', userId: OUTSIDER, title: 'x', done: false, createdAt: 'TS' },
      'estimates/ghostEst': { leadId: 'dupL', userId: GHOST, name: 'x', status: 'draft', createdAt: 'TS' },
      'sms_log/smsGhost': SMS({ uid: GHOST }),
      'sms_log/smsNoSender': SMS({}),
      'email_log/mailOutsider': MAIL({ uid: OUTSIDER }),
      // an idempotency marker: leadId, event, sourceId, companyId null for a customer with no company. No owner field, so nothing to prove.
      // a marker that somehow carries a user: markers have no owner field, so even then there is nothing to prove
      'job_events/dupL__estimate_sent__E2': { leadId: 'dupL', companyId: null, userId: REPB, event: 'estimate_sent', sourceId: 'E2', actor: 'system', at: '2026-12-01T00:00:00.000Z', meta: {}, result: {}, createdAt: 'TS' },
      'job_events/dupL__contract_signed__ENV1': { leadId: 'dupL', companyId: null, event: 'contract_signed', sourceId: 'ENV1', actor: 'system', at: '2026-12-01T00:00:00.000Z', meta: {}, result: { action: 'move', reason: null, from: 'estimate_sent', to: 'contract_signed' }, createdAt: 'TS' },
    };
    const control = {                                                              // rows that name the company: the merge always moved these
      'photos/stampedPhoto': PHOTO({ userId: REPB, companyId: OWNER }),
      'sms_log/smsStamped': SMS({ uid: REPB, companyId: OWNER }),
      'notes/ownerNote': NOTE({ userId: OWNER }),                                  // the company id itself: the merge always moved it
      'job_events/dupL__lead_created__once': { leadId: 'dupL', companyId: OWNER, event: 'lead_created', sourceId: null, actor: 'system', at: '2026-12-01T00:00:00.000Z', meta: {}, result: {}, createdAt: 'TS' },
    };
    [rows, stays, control].forEach((g) => Object.keys(g).forEach((k) => put(k, g[k])));
    return { rows, stays, control };
  }
  const MOVED_FIELDS = ['leadId', 'mergedFromLeadId', 'jobId'];
  const strip = (row) => { const o = JSON.parse(JSON.stringify(row)); MOVED_FIELDS.forEach((f) => delete o[f]); return o; };
  const movedOnly = (before, keys) => keys.every((k) => { const a = store.get(k); return a && a.leadId === 'keepL' && a.mergedFromLeadId === 'dupL' && JSON.stringify(strip(a)) === JSON.stringify(strip(before[k])); });

  // 32a. the preview counts them and writes nothing; the merge moves exactly the proven ones
  let w = world32();
  const allKeys = Object.keys(Object.assign({}, w.rows, w.stays, w.control));
  const beforeAll = snap32(allKeys);
  const dry32 = await merge('keepL', 'dupL', true);
  ok('the preview lists what would move: rep B\'s and the third rep\'s rows in the seven collections', JSON.stringify(dry32.leftovers && dry32.leftovers.repointed) === JSON.stringify({ photos: 3, communications: 2, notes: 2, tasks: 1, estimates: 1, sms_log: 1, email_log: 1 }), JSON.stringify(dry32.leftovers));
  ok('...and what it would leave, by collection (the marker has no owner at all)', JSON.stringify(dry32.leftovers && dry32.leftovers.left) === JSON.stringify({ photos: 6, communications: 1, notes: 1, tasks: 1, estimates: 1, sms_log: 2, email_log: 1, job_events: 2 }), JSON.stringify(dry32.leftovers));
  ok('the preview wrote nothing and the duplicate is still live', JSON.stringify(snap32(allKeys)) === JSON.stringify(beforeAll) && !store.get('leads/dupL').deleted);
  const before32 = {}; allKeys.forEach((k) => { before32[k] = JSON.parse(JSON.stringify(store.get(k))); });
  const res32 = await merge('keepL', 'dupL');
  ok('the merge completed: the duplicate is in Trash marked mergedInto, one trail row', res32.ok === true && store.get('leads/dupL').mergedInto === 'keepL' && [...store.keys()].filter((k) => k.startsWith('customer_merges/')).length === 1);
  ok('the rows rep B and the third rep made moved to the kept customer, stamped with where they came from', movedOnly(before32, Object.keys(w.rows)), JSON.stringify(Object.keys(w.rows).filter((k) => !movedOnly(before32, [k]))));
  ok('...and the result says so, per collection', JSON.stringify(res32.leftovers && res32.leftovers.repointed) === JSON.stringify({ photos: 3, communications: 2, notes: 2, tasks: 1, estimates: 1, sms_log: 1, email_log: 1 }), JSON.stringify(res32.leftovers));
  ok('a job id on a moved row follows the job the merge copied (jobA became m_dupL_jobA)', store.get('photos/qPhoto2').jobId === 'm_dupL_jobA' && store.get('estimates/legacyEst1').jobId === 'm_dupL_jobA' && !('jobId' in store.get('photos/qPhoto1')));
  ok('no company or user was written onto a moved row, and its owner is still rep B (readers see what they saw)', Object.keys(w.rows).every((k) => { const a = store.get(k), b = before32[k]; return a.userId === b.userId && a.uid === b.uid && ('companyId' in a) === ('companyId' in b); }));
  ok('every row nothing proves stays exactly as it was, on the trashed duplicate or on the other customer', Object.keys(w.stays).every((k) => JSON.stringify(store.get(k)) === JSON.stringify(before32[k])), JSON.stringify(Object.keys(w.stays).filter((k) => JSON.stringify(store.get(k)) !== JSON.stringify(before32[k]))));
  ok('the rows that name the company moved as before (control)', movedOnly(before32, Object.keys(w.control)), JSON.stringify(Object.keys(w.control).filter((k) => !movedOnly(before32, [k]))));
  ok('no Storage object was touched: the quick-upload photo\'s file is still there', objects.has(QUICK_PATH) && store.get('photos/qPhoto1').storagePath === QUICK_PATH);
  const trail32 = [...store.entries()].find(([k]) => k.startsWith('customer_merges/'))[1];
  ok('the trail row records the counts only (no row ids, no names)', !!trail32.leftovers && trail32.leftovers.repointed.photos === 3 && !JSON.stringify(trail32.leftovers).includes('qPhoto'), JSON.stringify(trail32.leftovers));

  await removeFromTrash('dupL');
  ok('the duplicate leaves Trash: rep B\'s quick-upload photos are still the kept customer\'s, and the file is still in Storage', !!store.get('photos/qPhoto1') && store.get('photos/qPhoto1').leadId === 'keepL' && !!store.get('photos/qPhoto2') && objects.has(QUICK_PATH));
  ok('...and the ones nothing proves went with the duplicate, as any unclaimed row does (they were never the company\'s)', !store.has('photos/outsiderPhoto') && !store.has('photos/ghostPhoto') && !!store.get('photos/elsewhere') && !!store.get('photos/otherTenantLead'));
  ok('...rep B\'s timeline notes (stage change, job spine) are still on the kept customer: removing the duplicate from Trash sweeps notes by leadId', store.get('notes/stageNote1') && store.get('notes/stageNote1').leadId === 'keepL' && !!store.get('notes/spineNote1') && !store.has('notes/ghostNote') && !!store.get('notes/elsewhereNote'));

  // 32b. a failure moving the rows never fails or undoes the merge: the rows stay, are counted, and the rest move
  w = world32();
  failUpdatePaths.add('photos/qPhoto1');
  const res32b = await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  ok('one row that cannot be written: the merge still completes (duplicate trashed, trail row written, answer ok)', res32b.ok === true && store.get('leads/dupL').mergedInto === 'keepL' && [...store.keys()].filter((k) => k.startsWith('customer_merges/')).length === 1);
  ok('...that row stays on the duplicate exactly as it was and is counted as failed', store.get('photos/qPhoto1').leadId === 'dupL' && !('mergedFromLeadId' in store.get('photos/qPhoto1')) && res32b.leftovers.failed && res32b.leftovers.failed.photos === 1, JSON.stringify(res32b.leftovers));
  ok('...the other rows of the same batch moved (one bad row does not hold back the rest)', res32b.leftovers.repointed.photos === 2 && store.get('photos/qPhoto2').leadId === 'keepL' && store.get('communications/call1').leadId === 'keepL' && store.get('email_log/mail1').leadId === 'keepL', JSON.stringify(res32b.leftovers));
  ok('...and the trail row says the repair script has something to do', [...store.entries()].find(([k]) => k.startsWith('customer_merges/'))[1].leftovers.failed.photos === 1);

  // 32c. a users record (or a collection) that cannot be read STOPS the merge before any write (review of round 7b: the rows would stay on the
  //      duplicate, and removing it from Trash deletes them: row and Storage object). Same rule as an owner-only link (27g): nothing is guessed.
  w = world32();
  const before32c = JSON.stringify([...store.entries()].filter(([k]) => !k.startsWith('users/')));
  failUserRead = true;
  let refused32c = null, refusedDry32c = null;
  try { await merge('keepL', 'dupL'); } catch (e) { refused32c = e; }
  try { await merge('keepL', 'dupL', true); } catch (e) { refusedDry32c = e; }
  failUserRead = false;
  ok('users unreadable: the merge is refused with a retryable error, and the preview too', !!refused32c && refused32c.code === 'unavailable' && !!refusedDry32c && refusedDry32c.code === 'unavailable', JSON.stringify([refused32c && refused32c.code, refusedDry32c && refusedDry32c.code]));
  ok('...nothing was written: no trail row, the duplicate is still live, no row moved', JSON.stringify([...store.entries()].filter(([k]) => !k.startsWith('users/'))) === before32c && ![...store.keys()].some((k) => k.startsWith('customer_merges/')) && !store.get('leads/dupL').deleted);
  const res32c = await merge('keepL', 'dupL');
  ok('...and once it can be read again, the same merge moves rep B\'s rows', res32c.ok === true && Object.keys(w.rows).every((k) => store.get(k).leadId === 'keepL') && !res32c.leftovers.unreadable, JSON.stringify(res32c.leftovers));
  // a collection whose rows cannot be read at all (its query fails): the same refusal, never a merge that leaves its rows behind
  w = world32();
  const before32c2 = JSON.stringify([...store.entries()]);
  failScanOf = 'photos';
  let refused32c2 = null;
  try { await merge('keepL', 'dupL'); } catch (e) { refused32c2 = e; }
  failScanOf = null;
  ok('a collection that cannot be read: refused as unavailable, nothing written', !!refused32c2 && refused32c2.code === 'unavailable' && JSON.stringify([...store.entries()]) === before32c2, refused32c2 && refused32c2.code);

  // 32d. bounded: a thousand photos are read in pages and written in batches under Firestore's cap; past the cap the rest are counted
  const manyPhotos = (n) => { for (let i = 0; i < n; i++) put('photos/bulk' + String(i).padStart(5, '0'), PHOTO({ userId: REPB })); };
  w = world32();
  manyPhotos(1000);
  batchSizes.length = 0; userReads = 0;
  const res32d = await merge('keepL', 'dupL');
  ok('1,000 more photos of rep B: all moved (read in pages, not one 500-row read)', res32d.ok === true && res32d.leftovers.repointed.photos === 1003 && rowsOf32('photos').filter(([, v]) => v.leadId === 'dupL' && v.userId === REPB && !v.companyId).length === 0, JSON.stringify(res32d.leftovers));
  ok('...in batches of 400 at most (Firestore allows 500)', batchSizes.length > 2 && Math.max.apply(null, batchSizes) <= 400, JSON.stringify(batchSizes));
  ok('...with one users read per distinct uid, not per row', userReads <= 6, String(userReads));
  w = world32();
  manyPhotos(2100);
  const res32e = await merge('keepL', 'dupL');
  const stuck32 = rowsOf32('photos').filter(([, v]) => v.leadId === 'dupL' && v.userId === REPB && !v.companyId).length;
  ok('2,100 more: at most 2,000 rows are read and the rest are counted as capped, never an unbounded scan', res32e.ok === true && res32e.leftovers.repointed.photos > 1900 && res32e.leftovers.repointed.photos <= 2000 && res32e.leftovers.capped && res32e.leftovers.capped[0] === 'photos' && stuck32 >= 100, JSON.stringify(res32e.leftovers) + ' ' + stuck32);
  w = world32();
  for (let i = 0; i < 80; i++) put('photos/stranger' + i, PHOTO({ userId: 'stranger' + i }));
  userReads = 0;
  const res32f = await merge('keepL', 'dupL');
  ok('eighty different uids that nothing knows: at most 50 users records are read, the rest are counted as left', res32f.ok === true && userReads <= 56 && res32f.leftovers.left.photos >= 80, userReads + ' ' + JSON.stringify(res32f.leftovers));

  // 32e. a chain A -> B -> C: rep B's photo moves to B, and when B is merged into C it moves on (the merge sees it as a leftover again)
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  put('photos/chain1', PHOTO({ leadId: 'aL', userId: REPB }));
  await merge('bL', 'aL');
  ok('A into B: the photo is B\'s', store.get('photos/chain1').leadId === 'bL' && store.get('photos/chain1').mergedFromLeadId === 'aL');
  await merge('cL', 'bL');
  ok('B into C: the photo ends on C, stamped with the last hop', store.get('photos/chain1').leadId === 'cL' && store.get('photos/chain1').mergedFromLeadId === 'bL');

  // 32f. an older solo account (no companyId on either customer): the owner's own texts and emails move, a stranger's stay
  reset();
  put('leads/dupL', Object.assign({ userId: OWNER }, LEAD32));
  put('leads/keepL', Object.assign({ userId: OWNER }, LEAD32));
  put('sms_log/soloSms', SMS({ uid: OWNER }));
  put('email_log/soloMail', MAIL({ uid: OWNER }));
  put('email_log/strangerMail', MAIL({ uid: GHOST }));
  put('photos/soloPhoto', PHOTO({ userId: OWNER }));
  userReads = 0;
  const res32g = await merge('keepL', 'dupL');
  ok('solo account: the owner\'s own sms_log and email_log rows (uid only) moved, and only the stranger\'s uid needed a users read', store.get('sms_log/soloSms').leadId === 'keepL' && store.get('email_log/soloMail').leadId === 'keepL' && res32g.leftovers.repointed.sms_log === 1 && userReads === 1, JSON.stringify(res32g.leftovers) + ' ' + userReads);
  ok('...a uid that is not the owner and has no users record of this company stays', store.get('email_log/strangerMail').leadId === 'dupL' && res32g.leftovers.left.email_log === 1);
  ok('...and the owner\'s photo moved as it always did', store.get('photos/soloPhoto').leadId === 'keepL');

  // 32g. the kept customer carries no companyId (the older card of a solo or founding owner, whose uid IS the company id) while rep B's duplicate does
  //      (review of round 7b: this is the MAIN cross-rep case, and the proof used to need a companyId on the kept lead, so every other rep's row stayed).
  //      The company is the one the caller owns and both customers were checked against, so a users record of that company proves the creator.
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('users/' + OUTSIDER, { companyId: OTHER });
  put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  put('leads/keepL', Object.assign({ userId: OWNER }, LEAD32));
  put('photos/limitB', PHOTO({ userId: REPB }));
  put('communications/limitCall', COMM({ userId: REPB }));
  put('notes/limitNote', NOTE({ userId: REPB }));
  put('photos/limitOutsider', PHOTO({ userId: OUTSIDER }));
  put('photos/limitGhost', PHOTO({ userId: GHOST }));
  put('photos/limitOtherCo', PHOTO({ userId: REPB, companyId: OTHER }));
  const res32h = await merge('keepL', 'dupL');
  ok('a kept customer with no companyId: rep B\'s legacy photo, call tap and note move (his users record carries the company)', res32h.ok === true && ['photos/limitB', 'communications/limitCall', 'notes/limitNote'].every((k) => store.get(k).leadId === 'keepL' && store.get(k).mergedFromLeadId === 'dupL'), JSON.stringify(res32h.leftovers));
  ok('...another company\'s user, a uid nobody knows and a row naming another company still stay, counted', ['photos/limitOutsider', 'photos/limitGhost', 'photos/limitOtherCo'].every((k) => store.get(k).leadId === 'dupL') && res32h.leftovers.left.photos === 3, JSON.stringify(res32h.leftovers));
  ok('...nothing was written onto a moved row but where it came from (no company, no user)', !('companyId' in store.get('photos/limitB')) && store.get('photos/limitB').userId === REPB);
  // the same through the repair: a merge a failure left half done
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  put('leads/keepL', Object.assign({ userId: OWNER }, LEAD32));
  put('photos/limitB2', PHOTO({ userId: REPB }));
  failUpdatePaths.add('photos/limitB2'); await merge('keepL', 'dupL'); failUpdatePaths.clear();
  ok('premise: the write failed and the row stayed on the duplicate', store.get('photos/limitB2').leadId === 'dupL');
  await LEFTOVERS.repairCompany(db, { companyId: OWNER, apply: true });
  ok('the repair proves it the same way for a kept customer with no companyId', store.get('photos/limitB2').leadId === 'keepL');

  // 32h. the other direction: the owner's customer goes into rep B's. The company id itself and the third rep are proven for rep B's customer too.
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('users/' + REPC32, { companyId: OWNER });
  put('leads/keepL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  put('leads/dupL', Object.assign({ userId: OWNER, companyId: OWNER }, LEAD32));
  put('sms_log/byOwner', SMS({ uid: OWNER }));
  put('email_log/byThird', MAIL({ uid: REPC32 }));
  put('communications/byKeptOwner', COMM({ userId: REPB }));
  const res32i = await merge('keepL', 'dupL');
  ok('owner\'s customer into rep B\'s: the owner\'s text, the third rep\'s email and rep B\'s own tap all move', ['sms_log/byOwner', 'email_log/byThird', 'communications/byKeptOwner'].every((k) => store.get(k).leadId === 'keepL') && res32i.leftovers.repointed.sms_log === 1, JSON.stringify(res32i.leftovers));


  // 32i. the retry: merges already made (and any a failure left half done) are finished from the merge trail, never from a claim on a lead
  const ROOT32 = path.join(__dirname, '..');
  let RML = null;
  try { RML = require(path.join(ROOT32, 'scripts', 'repair-merge-leftovers.js')); } catch (_) { RML = null; }
  const repair = (apply, companyId) => LEFTOVERS.repairCompany(db, { companyId: companyId || OWNER, apply });
  w = world32();
  failUpdatePaths.add('photos/qPhoto1');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  const beforeRepair = JSON.stringify([...store.entries()]);
  let rr = await repair(false);
  ok('the repair\'s dry run finds the one row the failure left, names the pair by ids, and writes nothing', rr.pairs.length === 1 && rr.pairs[0].keepId === 'keepL' && rr.pairs[0].dupId === 'dupL' && rr.pairs[0].leftovers.repointed.photos === 1 && JSON.stringify([...store.entries()]) === beforeRepair, JSON.stringify(rr));
  rr = await repair(true);
  ok('applied: the row moves, stamped like any other, with the copied job id where it had a job', store.get('photos/qPhoto1').leadId === 'keepL' && store.get('photos/qPhoto1').mergedFromLeadId === 'dupL' && rr.pairs[0].leftovers.repointed.photos === 1, JSON.stringify(rr));
  const afterRepair = JSON.stringify([...store.entries()]);
  rr = await repair(true);
  ok('a second run moves nothing and changes nothing (idempotent)', JSON.stringify(rr.pairs[0].leftovers.repointed) === '{}' && JSON.stringify([...store.entries()]) === afterRepair, JSON.stringify(rr));
  ok('the rows nothing proves are still where they were after both runs', Object.keys(w.stays).filter((k) => store.get(k).leadId === 'dupL').length === Object.keys(w.stays).filter((k) => w.stays[k].leadId === 'dupL').length);
  // the jobs the merge copied are found again from the kept customer's own jobs
  w = world32();
  failUpdatePaths.add('photos/qPhoto2'); failUpdatePaths.add('estimates/legacyEst1');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  ok('premise: the rows that could not be written at merge time stayed on the duplicate', store.get('photos/qPhoto2').leadId === 'dupL' && store.get('estimates/legacyEst1').leadId === 'dupL');
  failUserRead = true;
  rr = await repair(true);
  failUserRead = false;
  ok('a repair that cannot read a users record moves nothing on a guess and counts them as unreadable', store.get('photos/qPhoto2').leadId === 'dupL' && JSON.stringify(rr.pairs[0].leftovers.repointed) === '{}' && rr.pairs[0].leftovers.unreadable.photos >= 1, JSON.stringify(rr.pairs[0].leftovers));
  rr = await repair(true);
  ok('the repair moves them once the record can be read, and the job id follows the copied job', store.get('photos/qPhoto2').leadId === 'keepL' && store.get('photos/qPhoto2').jobId === 'm_dupL_jobA' && store.get('estimates/legacyEst1').jobId === 'm_dupL_jobA', JSON.stringify(rr));
  // a chain whose first hop failed: the rows settle on the last customer in one run (oldest merge first)
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  put('photos/chain2', PHOTO({ leadId: 'aL', userId: REPB }));
  failUpdatePaths.add('photos/chain2'); await merge('bL', 'aL'); failUpdatePaths.clear();
  await merge('cL', 'bL');
  ok('premise: the photo was left on A', store.get('photos/chain2').leadId === 'aL');
  await repair(true);
  ok('A -> B -> C: one run moves it to B and on to C', store.get('photos/chain2').leadId === 'cL' && store.get('photos/chain2').mergedFromLeadId === 'bL', JSON.stringify(store.get('photos/chain2')));
  // the order of the trail is the order of the merges, not the order the rows happen to be read in
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/aL', Object.assign({ userId: REPB, companyId: OWNER, deleted: true, mergedInto: 'bL' }, LEAD32));      // trashed, as a merge leaves a duplicate
  put('leads/bL', Object.assign({ userId: OWNER, companyId: OWNER, deleted: true, mergedInto: 'cL' }, LEAD32));
  put('leads/cL', Object.assign({ userId: OWNER, companyId: OWNER }, LEAD32));
  put('customer_merges/laterFirst', { companyId: OWNER, keepId: 'cL', dupId: 'bL', by: OWNER, at: { seconds: 2000 } });
  put('customer_merges/earlierSecond', { companyId: OWNER, keepId: 'bL', dupId: 'aL', by: OWNER, at: { seconds: 1000 } });
  put('photos/chain3', PHOTO({ leadId: 'aL', userId: REPB }));
  await repair(true);
  ok('trail rows read in the wrong order are still settled oldest merge first (A -> B, then B -> C)', store.get('photos/chain3').leadId === 'cL' && store.get('photos/chain3').mergedFromLeadId === 'bL', JSON.stringify(store.get('photos/chain3')));
  // what the repair must NOT believe: a lead that only CLAIMS it was merged, a trail row of another company, a keeper in another company, an unreadable trail
  w = world32();
  put('leads/claimedDup', { userId: REPB, companyId: OWNER, deleted: true, mergedInto: 'keepL', mergedBy: OWNER });   // client-writable fields, no trail row
  store.get('leads/keepL').mergedLeadIds = ['claimedDup'];
  put('photos/claimedPhoto', PHOTO({ leadId: 'claimedDup', userId: REPB }));
  put('customer_merges/otherCompanyRow', { companyId: OTHER, keepId: 'keepL', dupId: 'dupL', by: OTHER });   // another company's row naming OUR customers
  put('customer_merges/foreignKeeperRow', { companyId: OWNER, keepId: 'otherL', dupId: 'dupL', by: OWNER });   // our company, but the keeper is another company's lead
  const before32i = JSON.stringify([...store.entries()]);
  rr = await repair(true);
  ok('a lead that only says it was merged (mergedInto, mergedLeadIds, no trail row) is not repaired', store.get('photos/claimedPhoto').leadId === 'claimedDup' && !rr.pairs.some((p) => p.dupId === 'claimedDup'), JSON.stringify(rr.pairs));
  ok('a trail row of another company is not ours to act on, and a keeper in another company is refused', rr.pairs.length === 1 && rr.pairs[0].keepId === 'otherL' && rr.pairs[0].status === 'kept customer is in another company' && JSON.stringify([...store.entries()]) === before32i, JSON.stringify(rr.pairs));
  rr = await repair(true, OTHER);
  ok('the other company\'s own run sees its row, finds our keeper is not its own, and moves nothing', rr.pairs.length === 1 && rr.pairs[0].status === 'kept customer is in another company' && JSON.stringify([...store.entries()]) === before32i, JSON.stringify(rr.pairs));
  failTrailRead = true;
  let trailBoom = null;
  try { await repair(true); } catch (e) { trailBoom = e; }
  failTrailRead = false;
  ok('a trail that cannot be read stops the run before anything is written (never read as "no merges")', !!trailBoom && JSON.stringify([...store.entries()]) === before32i);

  // 32k. the repair believes the trail for "this merge happened", not for "the duplicate is still merged away" (review of round 7b): the Trash drawer's restore
  //      only clears deleted / deletedAt, so a duplicate rep B restored and keeps working has new rows that are HIS, and nothing may move them
  w = world32();
  failUpdatePaths.add('photos/qPhoto1');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  store.get('leads/dupL').deleted = false; delete store.get('leads/dupL').deletedAt;          // restored from Trash: mergedInto stays
  put('photos/afterRestore', PHOTO({ userId: REPB }));
  put('communications/afterRestoreCall', COMM({ userId: REPB }));
  const beforeRestored = JSON.stringify([...store.entries()]);
  rr = await repair(false);
  ok('a restored duplicate: the dry run says so and offers nothing to move', rr.pairs.length === 1 && /restored/.test(rr.pairs[0].status) && rr.pairs[0].leftovers === null, JSON.stringify(rr.pairs));
  rr = await repair(true);
  ok('...applied: nothing is written (the restored card keeps its new photos and call taps, and the row the failure left)', JSON.stringify([...store.entries()]) === beforeRestored && /not touched/.test(rr.pairs[0].status), JSON.stringify(rr.pairs));
  store.get('leads/dupL').deleted = true; store.get('leads/dupL').mergedInto = 'thirdL';        // restored, then merged into ANOTHER customer: that is its story now
  const beforeElsewhere = JSON.stringify([...store.entries()]);
  rr = await repair(true);
  ok('a duplicate whose own mergedInto names another customer is not moved onto this keeper either', JSON.stringify([...store.entries()]) === beforeElsewhere && /not touched/.test(rr.pairs[0].status), JSON.stringify(rr.pairs));
  store.get('leads/dupL').mergedInto = 'keepL';                                                  // trashed again, as the merge left it
  rr = await repair(true);
  ok('control: the same pair with the duplicate in Trash again is repaired as before', store.get('photos/qPhoto1').leadId === 'keepL' && rr.pairs[0].leftovers.repointed.photos >= 1, JSON.stringify(rr.pairs));
  w = world32();
  failUpdatePaths.add('photos/qPhoto1');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  store.delete('leads/dupL');                                                                   // hard-deleted: nothing to protect, the trail still proves the merge
  rr = await repair(true);
  ok('control: a duplicate that no longer exists at all is still repaired from the trail', store.get('photos/qPhoto1').leadId === 'keepL', JSON.stringify(rr.pairs));

  // 32l. a window full of rows that can never move does not hide the ones that can (review of round 7b: communications and tasks rows take any leadId and a
  //      client-chosen id, so 2,000 rows an outsider wrote can fill the first 2,000 ids, and every run saw the same 2,000)
  const crowd32 = () => {
    reset();
    put('users/' + REPB, { companyId: OWNER });
    put('users/' + OUTSIDER, { companyId: OTHER });
    put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
    for (let i = 0; i < 2100; i++) put('communications/aaa' + String(i).padStart(5, '0'), COMM({ userId: OUTSIDER }));
    put('communications/zzzReal', COMM({ userId: REPB }));
  };
  crowd32();
  const res32l = await merge('keepL', 'dupL');
  ok('2,100 rows an outsider wrote ahead of rep B\'s one: rep B\'s still moves (rows by the kept owner, the company and the duplicate\'s owner are asked for by name)', res32l.ok === true && store.get('communications/zzzReal').leadId === 'keepL' && store.get('communications/zzzReal').mergedFromLeadId === 'dupL', JSON.stringify(res32l.leftovers));
  ok('...the outsider\'s rows all stay, and the answer still says the collection was too big to read whole', rowsOf32('communications').filter(([, v]) => v.leadId === 'dupL').length === 2100 && JSON.stringify(res32l.leftovers.capped) === '["communications"]', JSON.stringify(res32l.leftovers));
  crowd32();
  failUpdatePaths.add('communications/zzzReal');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  ok('premise: the write of that one row failed after the merge', store.get('communications/zzzReal').leadId === 'dupL');
  rr = await repair(true);
  ok('the repair finds it the same way, and does not need to be run twice', store.get('communications/zzzReal').leadId === 'keepL' && rr.pairs[0].leftovers.repointed.communications === 1, JSON.stringify(rr.pairs));
  if (RML) {
    crowd32(); put('communications/zzzReal2', COMM({ userId: GHOST }));
    failUpdatePaths.add('communications/zzzReal'); await merge('keepL', 'dupL'); failUpdatePaths.clear();
    const cappedText = await RML.run(['--company', OWNER], { db });
    ok('the script does not tell the operator to run again over a window of rows that stay: it says a manual look is needed', /manual look/.test(cappedText) && !/communications \(run again\)/.test(cappedText) && /communications 1/.test(cappedText), cappedText);
  }

  // 32m. a company with more than 1,000 merges: the repair reads the whole trail, not the same first 1,000 ids every time
  reset();
  put('users/' + REPB, { companyId: OWNER });
  put('leads/dupL', Object.assign({ userId: REPB, companyId: OWNER }, LEAD32));
  for (let i = 0; i < 1205; i++) put('customer_merges/junk' + String(i).padStart(5, '0'), { companyId: OWNER, keepId: 'goneK' + i, dupId: 'goneD' + i, by: OWNER, at: { seconds: 1 + i } });
  put('photos/lateB', PHOTO({ userId: REPB }));
  failUpdatePaths.add('photos/lateB');
  await merge('keepL', 'dupL');
  failUpdatePaths.clear();
  rr = await repair(true);
  ok('1,205 older merges ahead of it: the real pair (the 1,206th by id) is still reached and its row moves', rr.pairs.length === 1206 && store.get('photos/lateB').leadId === 'keepL', rr.pairs.length + ' ' + JSON.stringify(rr.notes));

  // 32j. the script: dry run unless told, --apply needs --yes and a company, output is ids and counts
  ok('the script exists and exports run()', !!RML && typeof RML.run === 'function');
  if (RML) {
    w = world32();
    failUpdatePaths.add('photos/qPhoto1');
    await merge('keepL', 'dupL');
    failUpdatePaths.clear();
    let err = null;
    try { await RML.run([], { db }); } catch (e) { err = e; }
    ok('no --company: refused (it never defaults to a company)', !!err && /company/i.test(err.message));
    err = null;
    try { await RML.run(['--company', OWNER, '--apply'], { db }); } catch (e) { err = e; }
    ok('--apply without --yes: refused, nothing written', !!err && /--yes/.test(err.message) && store.get('photos/qPhoto1').leadId === 'dupL');
    const dryText = await RML.run(['--company', OWNER], { db });
    ok('the default is a dry run: it reports the row and moves nothing', /dry run/i.test(dryText) && /keepL/.test(dryText) && /dupL/.test(dryText) && /photos/.test(dryText) && store.get('photos/qPhoto1').leadId === 'dupL', dryText);
    ok('the report holds ids and counts only (no name, email or phone)', !/pat@example|Pat|Doe|5135550101/.test(dryText), dryText);
    const appliedText = await RML.run(['--company', OWNER, '--apply', '--yes'], { db });
    ok('--apply --yes moves it', store.get('photos/qPhoto1').leadId === 'keepL' && /moved/i.test(appliedText), appliedText);
    const againText = await RML.run(['--company', OWNER, '--apply', '--yes'], { db });
    ok('...and a second run has nothing to move', /nothing to move/i.test(againText), againText);
  }
  }

  // ══════════════════════════════════════════════════════════════════════════
  {
  console.log('\n33. Joe (2026-12-25, round 7c, "all recommended"): a MOVED link shows the KEPT customer\'s rep, and the Secure Document Link and deal-room alerts go to that rep');
  // Round 7b told the kept customer's owner what a homeowner DOES on a moved portal link. What the page SHOWS (the "your rep" card, the booking link, the Google
  // review link) and four alerts still named the uid the link was made under (rep B, the one whose customer was the duplicate): the Secure Document Link's
  // password-lock bell, its 24-hour reminder's bell, its "viewing right now" bell, and the deal room's view alert. Joe decided all of them follow the kept customer's rep.
  // The proof is the one round 7b used (path-owner.js keptCustomerOwner: the link's company, or the server's customer_merges trail) PLUS one thing a displayed identity
  // needs: that rep has to be somebody in the kept customer's own company. Anything unproven, unreadable or outside the company stays with the link's own uid, exactly as before.
  // Every link below is written by the real code (the portal-token writer, createEstimateReviewLink { secure }, the fresh-deal-link mint) and every merge is the real handler.
  const REPC33 = 'repCUid8', STRANGER33 = 'strangerUid6';
  const NBD_UID33 = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
  const PMT33 = require(path.join(FN, 'portal-token-mint.js'));
  const PO33 = require(path.join(FN, 'path-owner.js'));
  const NBD_REVIEW33 = require(path.join(FN, 'review-ask-auto-logic.js')).NBD_REVIEW_URL;
  const LEAD33 = { firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '5135550101' };
  const REVIEW_B = 'https://g.page/r/BeeBeeBee1/review', REVIEW_O = 'https://g.page/r/OwnrOwnr1/review', REVIEW_C = 'https://g.page/r/CeeCeeCee1/review';
  const BEE = ['Rep Bee', 'repbee', '5135550102', 'bee-visit', 'bee-estimate', 'BeeBeeBee1'];
  const OWN = ['Owner Oh', 'ownerhq', '5135550100', 'owner-visit', 'owner-estimate', 'OwnrOwnr1'];
  const CEE = ['Rep Cee', 'repcee', '5135550103', 'cee-visit', 'cee-estimate', 'CeeCeeCee1'];
  const SAM = ['Stranger Sam', 'strangersam', '5135550199', 'sam-visit', 'StrngrSam1'];
  const cards33 = (tenant) => ({
    [REPB]: { companyId: tenant, displayName: 'Rep Bee', phone: '5135550102', calcomUsername: 'repbee', calcomEventSlug: 'bee-visit', calcomEventSlugs: { estimate: 'bee-estimate' }, googleReviewUrl: REVIEW_B },
    [OWNER]: { companyId: tenant, displayName: 'Owner Oh', phone: '5135550100', calcomUsername: 'ownerhq', calcomEventSlug: 'owner-visit', calcomEventSlugs: { estimate: 'owner-estimate' }, googleReviewUrl: REVIEW_O },
    [REPC33]: { companyId: tenant, displayName: 'Rep Cee', phone: '5135550103', calcomUsername: 'repcee', calcomEventSlug: 'cee-visit', calcomEventSlugs: { estimate: 'cee-estimate' }, googleReviewUrl: REVIEW_C },
    [STRANGER33]: { companyId: OTHER, displayName: 'Stranger Sam', phone: '5135550199', calcomUsername: 'strangersam', calcomEventSlug: 'sam-visit', googleReviewUrl: 'https://g.page/r/StrngrSam1/review' },
  });
  const docsAt33 = (prefix) => [...store.entries()].filter(([k]) => k.startsWith(prefix + '/') && !k.slice(prefix.length + 1).includes('/')).map(([k, v]) => [k.slice(prefix.length + 1), v]);
  const mergeIn33 = (tenant, keepId, dupId) => MG.handleMergeCustomers({ auth: { uid: OWNER, token: { companyId: tenant } }, data: { keepId, dupId, dryRun: false } }, { db, FieldValue: FV });
  /** Both reps and the customers' company, written the way users/{uid} is (companyId server-written). `o.users` overrides a record (null = no record). */
  function people33(o) {
    const t = (o && o.tenant) || OWNER;
    reset();
    put('companies/' + t, { ownerId: OWNER });
    const c = cards33(t);
    Object.keys(c).forEach((u) => put('users/' + u, c[u]));
    const over = (o && o.users) || {};
    Object.keys(over).forEach((u) => { if (over[u] === null) store.delete('users/' + u); else put('users/' + u, over[u]); });
    return t;
  }
  /** Unreadable records are switched on AFTER the merge (the merge itself refuses to run on a guess) and off again by the caller. */
  const breakReads33 = (o) => { ((o && o.unreadable) || []).forEach((p) => failReadPaths.add(p)); };
  const leakOf33 = (text, words) => words.filter((w) => text.indexOf(w) !== -1);

  /**
   * kind 'own'     rep B's own customer, nothing merged
   *      'team'    rep B's customer merged into the kept customer (`o.keeper` owns it, the owner by default)
   *      'chain'   A (rep B) -> B (the owner) -> C (rep C, or `o.keeper`)
   *      'long'    `o.hops` merges in a row: c0 (rep B) -> c1 -> ... -> c<hops> (`o.keeper`, the owner by default)
   *      'keeper'  the kept customer's own link, after the merge
   *      'plain'   rep B's link on the kept customer that no merge moved (no stamp)
   * o.legacy: the link was minted before the customer had a companyId, so the trail is the only proof.
   * o.stage: the customers' stage ('final_payment' lets the rating card show; a stage a 24-hour reminder still files for is 'estimate_sent').
   * `mint` writes the link the way production does: ({ first, maker, mintLead, t, opt }) -> an object that is spread into the answer.
   */
  async function world33(kind, o, mint) {
    const opt = o || {};
    const t = people33(opt);
    const keeper = opt.keeper || OWNER;
    const lead = (uid) => Object.assign({ userId: uid, companyId: t, stage: opt.stage || 'final_payment' }, LEAD33);
    let first = 'dupL', last = 'keepL'; let steps = [['keepL', 'dupL']];
    if (kind === 'chain') {
      put('leads/aL', lead(REPB)); put('leads/bL', lead(OWNER)); put('leads/cL', lead(opt.keeper || REPC33));
      first = 'aL'; last = 'cL'; steps = [['bL', 'aL'], ['cL', 'bL']];
    } else if (kind === 'long') {
      const n = opt.hops; steps = [];
      for (let i = 0; i <= n; i++) put('leads/c' + i, lead(i === 0 ? REPB : (i === n ? keeper : OWNER)));
      for (let i = 0; i < n; i++) steps.push(['c' + (i + 1), 'c' + i]);
      first = 'c0'; last = 'c' + n;
    } else {
      put('leads/dupL', lead(REPB)); put('leads/keepL', lead(keeper));
      if (kind === 'keeper' || kind === 'plain') first = 'keepL';
      if (kind === 'own') last = 'dupL';
    }
    const maker = kind === 'keeper' ? keeper : REPB;
    const mintLead = Object.assign({}, store.get('leads/' + first), { userId: maker });
    if (opt.legacy) delete mintLead.companyId;
    const made = await mint({ first, maker, mintLead, t, opt });
    if (kind !== 'own' && kind !== 'plain') for (const [k, d] of steps) await mergeIn33(t, k, d);
    if (opt.after) opt.after();
    breakReads33(opt);
    return Object.assign({ tenant: t, first, last }, made);
  }
  const portalMint33 = async ({ first, mintLead, maker }) => {
    const minted = await PMT33.writePortalToken(db, first, mintLead, maker, 30);
    delete store.get('portal_tokens/' + minted.token).expiresAt;   // the in-memory store cannot hold a Timestamp (every other field is the real writer's)
    return { token: minted.token };
  };
  // A new customer: since 2026-12-30 the page offers a time only while there is one to book (portal-booking.js bookingOffer).
  const portalWorld33 = async (kind, o) => { const w = await world33(kind, Object.assign({ stage: 'new' }, o), portalMint33); w.row = store.get('portal_tokens/' + w.token); return w; };
  /** The same on a finished job, the only kind a homeowner may rate. */
  const ratedWorld33 = (kind, o) => portalWorld33(kind, Object.assign({ stage: 'final_payment' }, o));
  /** One open of the portal page: the answer, the whole body as text, and what the request read. */
  async function view33(token) {
    userReads = 0; trailReadCount = 0;
    const res = await hit('POST', '/portalview', { token });
    const out = { code: res.code, json: res.json, text: JSON.stringify(res.json || {}), userReads, trailReads: trailReadCount };
    failReadPaths.clear();
    return out;
  }
  const cardIs33 = (v, w, who) => v.code === 200 && v.json.rep.displayName === who.name && v.json.rep.calcomUsername === who.cal && v.json.rep.calcomEventSlug === who.slug && v.json.rep.phone === who.phone
    && v.json.bookingUrl === 'https://cal.com/' + who.cal + '/' + who.slug && v.json.rating.googleReviewUrl === who.review;
  const BEE_CARD = { name: 'Rep Bee', cal: 'repbee', slug: 'bee-visit', phone: '5135550102', review: REVIEW_B };
  const OWN_CARD = { name: 'Owner Oh', cal: 'ownerhq', slug: 'owner-visit', phone: '5135550100', review: REVIEW_O };
  const CEE_CARD = { name: 'Rep Cee', cal: 'repcee', slug: 'cee-visit', phone: '5135550103', review: REVIEW_C };
  const show33 = (v) => JSON.stringify({ code: v.code, name: v.json && v.json.rep && v.json.rep.displayName, booking: v.json && v.json.bookingUrl, review: v.json && v.json.rating && v.json.rating.googleReviewUrl, err: v.json && v.json.error });

  // 33a. controls: nothing moved, so the page is what it always was (rep B's card), at the same reads
  let w33 = await portalWorld33('own');
  let v33 = await view33(w33.token);
  ok('33a control, rep B\'s own customer: his card, booking link and review link', cardIs33(v33, w33, BEE_CARD), show33(v33));
  ok('...read as before: one users record, no merge-trail query', v33.userReads === 1 && v33.trailReads === 0, v33.userReads + ' users reads, ' + v33.trailReads + ' trail reads');
  const ownKeys33 = { top: Object.keys(v33.json).sort().join(), rep: Object.keys(v33.json.rep).sort().join(), rating: Object.keys(v33.json.rating).sort().join(), company: Object.keys(v33.json.company).sort().join() };
  w33 = await portalWorld33('keeper');
  v33 = await view33(w33.token);
  ok('33a control, the KEPT customer\'s own link after the merge: the owner\'s card, no trail query', cardIs33(v33, w33, OWN_CARD) && v33.trailReads === 0 && v33.userReads === 1, show33(v33) + ' trail=' + v33.trailReads + ' users=' + v33.userReads);
  w33 = await portalWorld33('plain');
  v33 = await view33(w33.token);
  ok('33a control, rep B\'s link on the owner\'s customer that no merge moved (no stamp): the customer\'s rep today (portal-rep.js), no trail query', cardIs33(v33, w33, OWN_CARD) && v33.trailReads === 0 && v33.userReads === 2, show33(v33) + ' trail=' + v33.trailReads + ' users=' + v33.userReads);

  // 33b. a moved link: the kept customer's rep, with the company's proof and with the trail's proof
  for (const [what, kind, opt, who, others] of [
    ['company on the link', 'team', {}, OWN_CARD, [BEE, CEE]],
    ['no company on the link (the trail is the proof)', 'team', { legacy: true }, OWN_CARD, [BEE, CEE]],
    ['chain A (rep B) -> B (owner) -> C (rep C)', 'chain', {}, CEE_CARD, [BEE, OWN]],
    ['chain, link with no company (the trail walks both hops)', 'chain', { legacy: true }, CEE_CARD, [BEE, OWN]],
  ]) {
    w33 = await portalWorld33(kind, opt);
    v33 = await view33(w33.token);
    ok('33b moved link, ' + what + ': ' + who.name + '\'s card, booking link and review link', cardIs33(v33, w33, who), show33(v33));
    ok('...and nothing of the old rep is anywhere in the page (name, phone, booking slug, review link)', others.every((words) => leakOf33(v33.text, words).length === 0), JSON.stringify(others.map((x) => leakOf33(v33.text, x))));
    ok('...the same fields as an unmoved link, no more (top level, rep, rating, company)', Object.keys(v33.json).sort().join() === ownKeys33.top && Object.keys(v33.json.rep).sort().join() === ownKeys33.rep && Object.keys(v33.json.rating).sort().join() === ownKeys33.rating && Object.keys(v33.json.company).sort().join() === ownKeys33.company);
    ok('...the link itself is untouched (still rep B\'s uid, still no new field)', w33.row.ownerUid === REPB && w33.row.mintedBy === REPB && store.get('portal_tokens/' + w33.token).ownerUid === REPB);
  }
  // The {rep} first name the progress copy and the Today card print ("Olive has looked at your roof") is the card's rep too, never a mix of two names on one page.
  const firstNames33 = { [REPB]: Object.assign({}, cards33(OWNER)[REPB], { displayName: 'Beatrice Bee' }), [OWNER]: Object.assign({}, cards33(OWNER)[OWNER], { displayName: 'Olive Owner' }) };
  // (a customer still waiting for the inspection: the step copy there is "{rep} will come out and look at your roof.")
  w33 = await portalWorld33('own', { stage: 'new', users: firstNames33 });
  v33 = await view33(w33.token);
  ok('33b control: an unmoved link prints its own rep\'s first name in the copy (the premise: the sentence is on the page)', /Beatrice will come out and look at your roof/.test(v33.text) && v33.text.indexOf('Olive') === -1, String(v33.text.length));
  w33 = await portalWorld33('team', { stage: 'new', users: firstNames33 });
  v33 = await view33(w33.token);
  ok('33b moved link: the {rep} first name in the copy is the kept rep\'s, and the old rep\'s first name is nowhere on the page', /Olive will come out and look at your roof/.test(v33.text) && v33.text.indexOf('Beatrice') === -1, v33.json.rep.displayName);
  // ...and the "Today" card on a day the crew is working names the same rep (a first name only)
  w33 = await portalWorld33('own', { stage: 'install_in_progress', users: firstNames33 });
  const todayOwn33 = (await view33(w33.token)).json.today;
  w33 = await portalWorld33('team', { stage: 'install_in_progress', users: firstNames33 });
  const todayMoved33 = (await view33(w33.token)).json.today;
  ok('33b the Today card names the rep the card names: Beatrice on an unmoved link, Olive on a moved one', !!todayOwn33 && !!todayMoved33 && todayOwn33.rep === 'Beatrice' && todayMoved33.rep === 'Olive', JSON.stringify([todayOwn33 && todayOwn33.rep, todayMoved33 && todayMoved33.rep]));
  w33 = await portalWorld33('team', { legacy: true });
  v33 = await view33(w33.token);
  ok('33b a moved link with no company asks the merge trail once for the whole page, for the "portal opened" alert (estimate-view-alert.js, as in 7b): the card and the gallery need no trail', v33.trailReads === 1 && cardIs33(v33, w33, OWN_CARD), v33.trailReads + ' trail reads');

  // The company block: its name falls back to the record of the rep the page shows when the company has no profile name (portal-rep.js), so card and company always agree.
  const named33 = { [REPB]: Object.assign({}, cards33(OWNER)[REPB], { companyName: 'Bee Roofing Co' }), [OWNER]: Object.assign({}, cards33(OWNER)[OWNER], { companyName: 'Owner Roofing LLC' }) };
  w33 = await portalWorld33('team', { users: named33 });
  v33 = await view33(w33.token);
  ok('33b with no company profile name, the company block and the card come from the same rep\'s record', v33.json.company.name === 'Owner Roofing LLC' && v33.json.rep.displayName === 'Owner Oh', JSON.stringify([v33.json.company.name, v33.json.rep.displayName]));

  // 33c. the card needs no merge proof: it is the customer's rep today. A rep with no record is nobody by name (never the old rep); a record that cannot be read keeps the link's own rep.
  const NOBODY33 = { name: 'Your Rep', nobody: true };
  const STAYS33 = [
    ['a stamp with no trail row, the leads\' own mergedInto / mergedLeadIds forged (client-writable)', 'team', OWN_CARD, { legacy: true, after: () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k)); store.get('leads/dupL').mergedInto = 'keepL'; store.get('leads/keepL').mergedLeadIds = ['dupL']; } }],
    ['a trail row of ANOTHER company (no company on the link)', 'team', OWN_CARD, { legacy: true, after: () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => { store.get(k).companyId = OTHER; }); } }],
    ['the merge trail cannot be read (no company on the link)', 'team', OWN_CARD, { legacy: true, after: () => { failTrailRead = true; } }],
    ['the kept customer\'s rep has no company on his record', 'team', CEE_CARD, { keeper: REPC33, users: { [REPC33]: { displayName: 'Rep Cee', phone: '5135550103', calcomUsername: 'repcee', calcomEventSlug: 'cee-visit', googleReviewUrl: REVIEW_C } } }],
    ['the kept customer\'s rep has no users record', 'team', NOBODY33, { keeper: REPC33, users: { [REPC33]: null } }],
    ['the kept customer\'s rep record cannot be read', 'team', BEE_CARD, { keeper: REPC33, unreadable: ['users/' + REPC33] }],
    ['the kept rep is the company owner and has no users record', 'team', NOBODY33, { users: { [OWNER]: null } }],
    ['the kept rep is the company owner and his users record cannot be read', 'team', BEE_CARD, { unreadable: ['users/' + OWNER] }],
  ];
  for (const [what, kind, who, opt] of STAYS33) {
    w33 = await portalWorld33(kind, opt);
    v33 = await view33(w33.token);
    failTrailRead = false;
    ok('33c ' + what + ': ' + who.name + ', the page still opens', who.nobody
      ? v33.code === 200 && v33.json.rep.displayName === 'Your Rep' && !v33.json.bookingUrl && !v33.json.rating.googleReviewUrl && leakOf33(v33.text, BEE).length === 0
      : cardIs33(v33, w33, who) && (who === CEE_CARD || leakOf33(v33.text, CEE).length === 0), show33(v33));
  }
  // the kept lead's id created again by ANOTHER company: the link is refused as it always was, and nothing of that company's rep reaches the page
  w33 = await portalWorld33('team', { after: () => { put('leads/keepL', Object.assign({ userId: STRANGER33, companyId: OTHER, stage: 'final_payment' }, LEAD33)); } });
  v33 = await view33(w33.token);
  ok('33c the kept lead id created again by another company: the link is refused as it always was, and nothing of that company\'s rep (name, phone, booking, review link) reaches the page', v33.code === 404 && leakOf33(v33.text, SAM).length === 0, show33(v33));
  // a link that names ANOTHER company than the lead is not rescued by the trail
  w33 = await portalWorld33('team', { after: () => { store.get('portal_tokens/' + [...store.keys()].find((k) => k.startsWith('portal_tokens/')).split('/')[1]).companyId = OTHER; } });
  v33 = await view33(w33.token);
  ok('33c a link whose company is not the lead\'s company: refused as it always was, never shows the kept rep', v33.code === 404 && leakOf33(v33.text, OWN).length === 0, show33(v33));

  // 33d. the public review link keeps its rule, judged on the rep actually shown, in the link's own company
  const rate33 = async (token) => { const res = await hit('POST', '/portalrating', { token, stars: 5, comment: 'Great crew' }); return { code: res.code, url: res.json && res.json.googleReviewUrl, err: res.json && res.json.error }; };
  w33 = await ratedWorld33('own');
  let q33 = await rate33(w33.token);
  ok('33d control: rep B\'s own customer rated: rep B\'s review link', q33.code === 200 && q33.url === REVIEW_B, JSON.stringify(q33));
  w33 = await ratedWorld33('team');
  v33 = await view33(w33.token);
  q33 = await rate33(w33.token);
  ok('33d moved link: the page and the rating answer give the SAME link, the kept rep\'s', v33.json.rating.googleReviewUrl === REVIEW_O && q33.code === 200 && q33.url === REVIEW_O, JSON.stringify([v33.json.rating.googleReviewUrl, q33]));
  w33 = await ratedWorld33('team', { legacy: true });
  q33 = await rate33(w33.token);
  ok('33d moved link with no company on it: the rating answer is the kept rep\'s link', q33.code === 200 && q33.url === REVIEW_O, JSON.stringify(q33));
  w33 = await ratedWorld33('chain');
  q33 = await rate33(w33.token);
  ok('33d chain: the last customer\'s rep\'s link', q33.code === 200 && q33.url === REVIEW_C, JSON.stringify(q33));
  for (const [what, url, opt] of [
    ['kept rep with no users record', null, { keeper: REPC33, users: { [REPC33]: null } }],
    ['kept rep record unreadable', REVIEW_B, { keeper: REPC33, unreadable: ['users/' + REPC33] }],
    ['kept rep is the company owner with no users record', null, { users: { [OWNER]: null } }],
    ['kept rep is the company owner and his record cannot be read', REVIEW_B, { unreadable: ['users/' + OWNER] }],
    ['no trail row for a link with no company', REVIEW_O, { legacy: true, after: () => { [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k)); } }],
  ]) {
    w33 = await ratedWorld33('team', opt);
    q33 = await rate33(w33.token);
    failReadPaths.clear();
    ok('33d ' + what + ': the rating answer is the review link the page offers', q33.code === 200 && q33.url === url, JSON.stringify(q33));
  }
  // the rule is judged on the rep actually shown: a kept rep whose saved link is not a Google review page gets NO link (rep B's good one is never used for him)
  w33 = await ratedWorld33('team', { users: { [OWNER]: Object.assign({}, cards33(OWNER)[OWNER], { googleReviewUrl: 'https://example.test/not-a-google-page' }) } });
  v33 = await view33(w33.token);
  q33 = await rate33(w33.token);
  ok('33d the kept rep\'s own saved link is the one judged: not a Google page = no link, on the page and in the rating answer', v33.json.rating.googleReviewUrl === null && q33.url === null, JSON.stringify([v33.json.rating.googleReviewUrl, q33.url]));
  // NBD's own job: always NBD's link, whichever rep, moved or not
  w33 = await ratedWorld33('team', { tenant: NBD_UID33 });
  v33 = await view33(w33.token);
  q33 = await rate33(w33.token);
  ok('33d an NBD job on a moved link: NBD\'s own review link on the page and in the rating answer (never either rep\'s), the kept rep\'s card', v33.json.rating.googleReviewUrl === NBD_REVIEW33 && q33.url === NBD_REVIEW33 && v33.json.rep.displayName === 'Owner Oh', JSON.stringify([v33.json.rating.googleReviewUrl, q33.url, v33.json.rep.displayName]));
  // another company with the platform-approved link on: that approved link, never a team member's
  process.env.REVIEW_LINK_APPROVED_ENABLED = 'true';
  w33 = await ratedWorld33('team', { after: () => { put('review_ask_tenants/' + OWNER, { approved: { reviewUrl: 'https://g.page/r/ApprvdPlace1/review' } }); } });
  v33 = await view33(w33.token);
  q33 = await rate33(w33.token);
  delete process.env.REVIEW_LINK_APPROVED_ENABLED;
  ok('33d another company with approved links on and a moved link: the approved link on the page and in the rating answer, the kept rep\'s card', v33.json.rating.googleReviewUrl === 'https://g.page/r/ApprvdPlace1/review' && q33.url === 'https://g.page/r/ApprvdPlace1/review' && v33.json.rep.displayName === 'Owner Oh', JSON.stringify([v33.json.rating.googleReviewUrl, q33.url, v33.json.rep.displayName]));

  // 33e. the share preview (/share/<token>, what iMessage shows) names the same rep as the page behind it
  const share33 = async (token) => (await hit('GET', '/share/' + token)).text;
  w33 = await portalWorld33('own');
  ok('33e control: the preview of rep B\'s own link names rep B', /Rep Bee/.test(await share33(w33.token)));
  w33 = await portalWorld33('team');
  let sh33 = await share33(w33.token);
  ok('33e moved link: the preview names the kept customer\'s rep, not rep B', /Owner Oh/.test(sh33) && !/Rep Bee/.test(sh33), sh33.slice(0, 80));
  w33 = await portalWorld33('team', { users: { [REPB]: Object.assign({}, cards33(OWNER)[REPB], { companyName: 'Bee Roofing Co' }), [OWNER]: Object.assign({}, cards33(OWNER)[OWNER], { companyName: 'Owner Roofing LLC' }) } });
  sh33 = await share33(w33.token);
  ok('33e moved link: with no company profile name, the preview\'s company name is the shown rep\'s, as on the page', /Owner Oh/.test(sh33) && /Owner Roofing LLC/.test(sh33) && !/Bee Roofing Co/.test(sh33), sh33.length + '');
  w33 = await portalWorld33('plain');
  sh33 = await share33(w33.token);
  ok('33e a link no merge moved, on another rep\'s customer: the customer\'s rep today', /Owner Oh/.test(sh33) && !/Rep Bee/.test(sh33));

  // 33f-33i. the alerts. The same ten situations go through the four alert paths: the lock bell, the 24-hour reminder and its bell, the "viewing right now" bell and push, and
  // the deal room's view alert. The Secure Document Link is minted by the real createEstimateReviewLink { secure } and the deal link by the real createDealAcceptToken, both
  // as rep B, so every field is what production writes. `''` means nobody is told (the alert is refused or dropped, exactly as it is today).
  process.env.SECURE_DOC_LINK_ENABLED = 'true';
  const H33 = 3600000;
  const asUser33 = (uid, claims) => ({ uid, token: claims || {} });
  const notes33 = (pred) => [...store.entries()].filter(([k, v]) => k.startsWith('notifications/') && pred(k.slice('notifications/'.length), v)).map(([k, v]) => Object.assign({ _id: k.slice('notifications/'.length) }, v));
  const whom33 = (list) => list.map((n) => n.userId).sort().join();
  const secureMint33 = (withPassword, claimsOf) => async ({ first, maker, t }) => {
    const pp = 'documents/' + maker + '/' + first + '/inv-S.pdf';
    putFile(pp, PDF, 'application/pdf');
    put('leads/' + first + '/documents/inv-S', { name: 'Invoice.pdf', filename: 'Invoice.pdf', type: 'application/pdf', pdfPath: pp });
    const m = await callable(ESEND.createEstimateReviewLink, { auth: asUser33(maker, Object.assign({ companyId: t }, claimsOf ? claimsOf(maker) : {})), data: Object.assign({ leadId: first, documentId: 'inv-S', secure: true }, withPassword ? { password: 'generate' } : {}), rawRequest: {} });
    if (m.e) throw new Error('secure link mint: ' + m.e.message);
    return { token: m.v.token, password: m.v.password };
  };
  const DEAL_ID33 = 'DEAL33ROOM1';
  const dealMint33 = async ({ first, maker, t }) => {
    // deal_rooms is client-written (close-board.js): the rep's uid and the company claim. The page itself is uploaded to Storage by the client.
    put('deal_rooms/' + DEAL_ID33, { userId: maker, companyId: t, leadId: first, customerName: 'Pat Doe', status: 'sent', tiers: { good: { price: 9000 }, better: { price: 11000 }, best: { price: 13000 } }, createdAt: 'TS' });
    putFile('deal_rooms/' + maker + '/' + DEAL_ID33 + '.html', '<!doctype html><html><head><title>Proposal</title></head><body>Your proposal</body></html>');
    const m = await callable(DEAL.createDealAcceptToken, { auth: asUser33(maker, { companyId: t }), data: { dealId: DEAL_ID33 }, rawRequest: {} });
    if (m.e) throw new Error('deal link mint: ' + m.e.message);
    return { token: m.v.token };
  };
  const secureWorld33 = (kind, o) => world33(kind, Object.assign({ stage: 'estimate_sent' }, o), secureMint33(!!(o && o.password)));
  const dealWorld33 = (kind, o) => world33(kind, Object.assign({ stage: 'estimate_sent' }, o), dealMint33);
  /** The deal link as a merge made before 2026-12-25 left it: still naming the first customer, no stamp (since then the merge moves it). */
  const leftDeal33 = (w) => { const t = store.get('deal_accept_tokens/' + w.token); t.leadId = w.first; delete t.mergedFromLeadId; delete t.pathLeadId; return w; };
  const clearBreaks33 = () => { failReadPaths.clear(); failTrailRead = false; };
  const viewKeyOf33 = () => [...store.keys()].find((k) => /^leads\/[^/]+\/docViews\/[^/]+$/.test(k));
  /** The viewer page's beacons, with the clock and the push the test controls. */
  async function beacon33(token, viewId, kind, seconds, pushes) {
    const res = { code: 0, status(c) { this.code = c; return this; }, end() {} };
    const push = { sendCustomNotification: async (uid, title, body, data) => { pushes.push({ uid, type: data && data.type, leadId: data && data.leadId }); } };
    await PING.handle({ method: 'POST', body: { t: token, v: viewId, k: kind, s: seconds }, get: (h) => (String(h).toLowerCase() === 'user-agent' ? IPHONE : '') }, res, {
      db, now: () => Date.now(), httpRateLimit: async () => true, enforceRateLimit: async () => {}, push, evaDeps: { push },
    });
    return res.code;
  }

  // The four ways a Secure Document Link tells a rep something, and the deal room's view alert: each returns who was told.
  const FIRE33 = {
    lock: async (w) => {
      for (let i = 0; i < 5; i++) await hit('POST', '/report/' + w.token + '/unlock', { code: 'wrong-guess-' + i });
      return whom33(notes33((id, v) => v.type === 'doc_link_lock'));
    },
    followUp: async (w) => {
      const tk = store.get('report_share_tokens/' + w.token);
      Object.assign(tk, { openCount: 1, firstOpenedAt: Date.now() - 25 * H33, followUpDueAtMs: Date.now() - H33 });   // what the "opened" beacon leaves on the link a day earlier
      const r = await FUP.runSweep({ db, nowMs: Date.now(), live: true });
      const bells = notes33((id) => id.startsWith('doclink_fu_'));
      const inbox = [...store.entries()].filter(([k]) => k.startsWith('agent_inbox/'));
      FIRE33._last = { r, inbox };
      return whom33(bells);
    },
    reading: async (w) => {
      const g = await secureGet(w.token);
      const vk = viewKeyOf33();
      const openPush = [], pingPush = [];
      FIRE33._open = openPush;
      if (g.code !== 200 || !vk) return '|';
      const vid = vk.split('/').pop();
      await beacon33(w.token, vid, 'open', 5, openPush);
      await beacon33(w.token, vid, 'ping', 12, pingPush);
      const fresh = notes33((id) => id.startsWith('fv_'));
      return whom33(fresh) + '|' + pingPush.map((p) => p.uid).sort().join();
    },
    deal: async (w) => {
      const g = await hit('GET', '/deal/' + w.token);
      FIRE33._deal = g.code;
      return whom33(notes33((id, v) => v.type === 'estimate_viewed'));
    },
  };
  const recreate33 = () => put('leads/keepL', Object.assign({ userId: STRANGER33, companyId: OTHER, stage: 'estimate_sent' }, LEAD33));
  const noTrail33 = () => [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => store.delete(k));
  const otherTrail33 = () => [...store.keys()].filter((k) => k.startsWith('customer_merges/')).forEach((k) => { store.get(k).companyId = OTHER; });
  const linkOtherCompany33 = (coll) => () => [...store.keys()].filter((k) => k.startsWith(coll + '/')).forEach((k) => { store.get(k).companyId = OTHER; });
  const otherRep33 = { keeper: REPC33, users: { [REPC33]: { companyId: OTHER, displayName: 'Rep Cee' } } };
  const noCompanyRep33 = { keeper: REPC33, users: { [REPC33]: { displayName: 'Rep Cee' } } };
  const noRecordRep33 = { keeper: REPC33, users: { [REPC33]: null } };
  const unreadableRep33 = { keeper: REPC33, unreadable: ['users/' + REPC33] };
  // [what, kind, options for the secure link worlds (a hook may differ per collection), lock, follow-up, reading-now bell|push, deal room]
  const CASES33 = [
    ['control: rep B\'s own customer, nothing merged', 'own', {}, REPB, REPB, REPB + '|' + REPB, REPB],
    ['control: the kept customer\'s own link after the merge', 'keeper', {}, OWNER, OWNER, OWNER + '|' + OWNER, OWNER],
    ['a link moved to the owner\'s customer', 'team', {}, OWNER, OWNER, OWNER + '|' + OWNER, OWNER],
    ['a link moved through a chain (rep C keeps the last customer)', 'chain', {}, REPC33, REPC33, REPC33 + '|' + REPC33, REPC33],
    ['the kept customer\'s rep belongs to ANOTHER company', 'team', otherRep33, REPB, REPB, REPB + '|' + REPB, ''],
    ['the kept customer\'s rep has no company on his record', 'team', noCompanyRep33, REPB, REPB, REPB + '|' + REPB, ''],
    ['the kept customer\'s rep has no users record', 'team', noRecordRep33, REPB, REPB, REPB + '|' + REPB, ''],
    ['the kept customer\'s rep record cannot be read', 'team', unreadableRep33, REPB, REPB, REPB + '|' + REPB, ''],
    ['the kept lead id was created again by ANOTHER company', 'team', { after: recreate33 }, REPB, '', '|', ''],
    ['the link names ANOTHER company than the lead', 'team', { afterSecure: linkOtherCompany33('report_share_tokens'), afterDeal: linkOtherCompany33('deal_accept_tokens') }, REPB, '', '|', ''],
    ['the merge trail row is gone (a link with a company stamp is proven by the stamp; a deal link an older merge left behind by the trail only)', 'team', { after: noTrail33 }, OWNER, OWNER, OWNER + '|' + OWNER, '', OWNER],
    ['the merge trail row is another company\'s (same)', 'team', { after: otherTrail33 }, OWNER, OWNER, OWNER + '|' + OWNER, '', OWNER],
    ['the merge trail cannot be read (same)', 'team', { after: () => { failTrailRead = true; } }, OWNER, OWNER, OWNER + '|' + OWNER, '', OWNER],
  ];
  for (const [what, kind, opt0, lockWho, followWho, readWho, dealWho, movedWho] of CASES33) {
    const pick = (hook) => Object.assign({}, opt0, hook && opt0[hook] ? { after: opt0[hook] } : {});
    let w = await secureWorld33(kind, Object.assign({}, pick('afterSecure'), { password: true }));
    let who = await FIRE33.lock(w); clearBreaks33();
    ok('33f lock bell, ' + what + ': ' + (lockWho === REPB && kind !== 'own' ? 'the link\'s own rep' : lockWho), who === lockWho, 'told: ' + who);
    w = await secureWorld33(kind, pick('afterSecure'));
    who = await FIRE33.followUp(w); clearBreaks33();
    ok('33g 24-hour reminder bell, ' + what + ': ' + (followWho || 'nobody (no reminder filed, as today)'), who === followWho, 'told: ' + who + ' ' + JSON.stringify(FIRE33._last && FIRE33._last.r));
    if (followWho) ok('...and the Agent inbox row still names only the company (nothing else about the rep)', FIRE33._last.inbox.length === 1 && FIRE33._last.inbox[0][1].companyId === w.tenant && !('userId' in FIRE33._last.inbox[0][1]) && !('ownerUid' in FIRE33._last.inbox[0][1]), JSON.stringify(FIRE33._last.inbox));
    w = await secureWorld33(kind, pick('afterSecure'));
    who = await FIRE33.reading(w); clearBreaks33();
    ok('33h "viewing right now" bell and push, ' + what + ': ' + (readWho === '|' ? 'nobody' : readWho), who === readWho, 'told: ' + who);
    w = leftDeal33(await dealWorld33(kind, pick('afterDeal')));
    who = await FIRE33.deal(w); clearBreaks33();
    ok('33i deal-room view alert, a link an older merge left, ' + what + ': ' + (dealWho || 'nobody (as today)'), who === dealWho, 'told: ' + who + ' page ' + FIRE33._deal);
    // the merge moves the link too since 2026-12-25 (Joe): the company it names vouches for the stamp, like the other links
    const moved = movedWho === undefined ? dealWho : movedWho;
    w = await dealWorld33(kind, pick('afterDeal'));
    who = await FIRE33.deal(w); clearBreaks33();
    ok('33i deal-room view alert, a link the merge moved, ' + what + ': ' + (moved || 'nobody (as today)'), who === moved, 'told: ' + who + ' page ' + FIRE33._deal);
  }

  // 33j. what each alert says and where it is filed: the kept customer, never the trashed duplicate
  let who;
  let w34 = await dealWorld33('team');
  await FIRE33.deal(w34);
  const dealNote = notes33((id, v) => v.type === 'estimate_viewed')[0];
  ok('33j deal-room alert on a moved deal: filed on the kept customer, from the deal room, and the kept customer is stamped viewed', !!dealNote && dealNote.leadId === 'keepL' && dealNote.source === 'deal_room' && store.get('leads/keepL').lastViewedAt === 'TS' && !store.get('leads/dupL').lastViewedAt, JSON.stringify(dealNote));
  ok('...the page itself opened as it did before (200), the deal link and the deal row keep their owner field (rep B) and the link was moved to the kept customer', FIRE33._deal === 200 && store.get('deal_accept_tokens/' + w34.token).ownerUid === REPB && store.get('deal_accept_tokens/' + w34.token).leadId === 'keepL' && store.get('deal_rooms/' + DEAL_ID33).userId === REPB && store.get('deal_rooms/' + DEAL_ID33).leadId === 'keepL');
  // the three reads of a deal that nobody merged are what they were: one lead, no trail
  w34 = await dealWorld33('own');
  trailReadCount = 0; userReads = 0;
  await FIRE33.deal(w34);
  ok('33j control: an unmerged deal costs no merge-trail query and no users read', trailReadCount === 0 && userReads === 0, trailReadCount + ' trail reads, ' + userReads + ' users reads');
  // a deal row whose lead was changed by the client, with no merge behind it, moves nothing
  w34 = await dealWorld33('own', { after: () => { store.get('deal_rooms/' + DEAL_ID33).leadId = 'thirdL'; store.get('leads/dupL').mergedInto = 'thirdL'; } });
  who = await FIRE33.deal(w34);
  ok('33j a deal row re-pointed by the client with no merge trail behind it: the alert is the link\'s own, on the link\'s own customer, and nobody at the other customer is told', who === REPB && notes33((id, v) => v.type === 'estimate_viewed')[0].leadId === 'dupL' && !store.get('leads/thirdL').lastViewedAt, who);

  // ...and when the customer the row names cannot even be read, the question is never fatal: the link's own alert still goes out
  w34 = await dealWorld33('own', { unreadable: ['leads/thirdL'], after: () => { store.get('deal_rooms/' + DEAL_ID33).leadId = 'thirdL'; } });
  who = await FIRE33.deal(w34); clearBreaks33();
  ok('33j a deal row naming a customer that cannot be read: the link\'s own alert is still sent (the redirect never makes an alert fail)', who === REPB && notes33((id, v) => v.type === 'estimate_viewed')[0].leadId === 'dupL', who);

  // ...and a kept customer that is in Trash itself (soft-deleted by EITHER marker every other site reads) is no target. The alert path refuses a deleted lead on its own
  // (estimate-view-alert.js), so the page is no witness for keptDealTarget's own check; the helper is asked directly as well (review of 2026-12-25: with the `isDeleted` half gone
  // every other check here stayed green).
  for (const marker of ['isDeleted', 'deleted']) {
    w34 = await dealWorld33('team', { after: () => { store.get('leads/keepL')[marker] = true; } });
    who = await FIRE33.deal(w34);
    ok('33j the kept customer is soft-deleted (' + marker + '): nobody is told and nobody is stamped viewed, as when the duplicate alone is in Trash', who === '' && !store.get('leads/keepL').lastViewedAt && !store.get('leads/dupL').lastViewedAt, who);
    const tk34 = store.get('deal_accept_tokens/' + w34.token); const room34 = store.get('deal_rooms/' + DEAL_ID33);
    ok('33j ...and the redirect itself answers null for it (' + marker + ')', (await PO33.keptDealTarget(db, tk34, room34)) === null);
    delete store.get('leads/keepL')[marker];
    ok('33j ...the same link and room once that customer is live again (' + marker + '): the kept customer and its owner', JSON.stringify(await PO33.keptDealTarget(db, tk34, room34)) === JSON.stringify({ leadId: 'keepL', ownerUid: OWNER, companyId: w34.tenant }));
  }

  // 33k. a long chain. A portal or review link moves with every merge (its leadId and its stamp are re-pointed each time), so its proof is always one
  // hop and the card follows however long the chain is. So does a deal link since 2026-12-25. One that older merges left behind walks the trail from the first
  // customer, 8 hops (path-owner.js MAX_HOPS) and no further, and a longer chain is dropped as it was before.
  for (const [hops, shown] of [[8, true], [9, false]]) {
    w33 = await portalWorld33('long', { legacy: true, hops });
    v33 = await view33(w33.token);
    ok('33k ' + hops + ' merges in a row, a link with no company on it: the card is the last customer\'s rep (the link moved with each merge, one hop of proof)', cardIs33(v33, w33, OWN_CARD), show33(v33));
    w34 = await dealWorld33('long', { hops });
    who = await FIRE33.deal(w34);
    ok('33k ' + hops + ' merges in a row, a deal link that moved with each: the alert goes to the last customer\'s rep', who === OWNER, who);
    w34 = leftDeal33(await dealWorld33('long', { hops }));
    who = await FIRE33.deal(w34);
    ok('33k ' + hops + ' merges in a row, a deal link they left behind: the alert ' + (shown ? 'goes to the last customer\'s rep' : 'is dropped, as it is today'), who === (shown ? OWNER : ''), who);
  }

  // 33l. the two helpers on their own: a link nobody merged costs nothing, one answer per request, never an error
  let reads33 = 0; let boom33 = false;
  const spy33 = { collection: (n) => db.collection(n), doc: (pth) => { const r = db.doc(pth); return { get: async () => { reads33++; if (boom33) throw new Error('unreadable'); return r.get(); } }; } };
  w33 = await portalWorld33('team', { keeper: REPC33 });
  const moved33 = Object.assign({}, store.get('portal_tokens/' + w33.token));
  q33 = await PO33.keptRepForRequest(spy33, {}, { ownerUid: REPB }, 'keepL');
  ok('33l a link with no merge stamp: its own owner, with no read at all', q33 === REPB && reads33 === 0, q33 + ' ' + reads33);
  const reqA33 = {}; reads33 = 0;
  q33 = await PO33.keptRepForRequest(spy33, reqA33, moved33, 'keepL');
  const reads1 = reads33;
  const q2 = await PO33.keptRepForRequest(spy33, reqA33, moved33, 'keepL');
  ok('33l a moved link: the kept rep, asked twice in one request but read once (the lead, the kept rep\'s record, nothing again)', q33 === REPC33 && q2 === REPC33 && reads33 === reads1 && reads1 === 2, JSON.stringify([q33, q2, reads1, reads33]));
  reads33 = 0;
  q33 = await PO33.keptRepForRequest(spy33, {}, moved33, 'keepL', store.get('leads/keepL'));
  ok('33l ...the lead the caller already holds is not read again', q33 === REPC33 && reads33 === 1, q33 + ' ' + reads33);
  q33 = await PO33.keptRepForRequest(spy33, null, moved33, 'keepL');
  ok('33l ...a caller with no request object still gets the answer', q33 === REPC33);
  boom33 = true;
  q33 = await PO33.keptRepForRequest(spy33, {}, moved33, 'keepL');
  boom33 = false;
  ok('33l a lead (or the rep\'s record) that cannot be read: the link\'s own owner, never an error', q33 === REPB);
  store.get('leads/keepL').userId = REPB;
  q33 = await PO33.keptRepForRequest(spy33, {}, moved33, 'keepL');
  ok('33l the kept lead owned by the very rep the link names: that rep, and no users read for it', q33 === REPB);
  store.get('leads/keepL').userId = '';
  q33 = await PO33.keptRepForRequest(spy33, {}, moved33, 'keepL');
  ok('33l a kept lead with no owner: the link\'s own owner', q33 === REPB);
  q33 = await PO33.keptRepForRequest(spy33, {}, Object.assign({}, moved33, { mergedFromLeadId: 'a/b' }), 'keepL');
  ok('33l a stamp that is not a lead id: the link\'s own owner', q33 === REPB);
  store.get('leads/keepL').userId = REPC33;
  delete store.get('leads/keepL').companyId;
  q33 = await PO33.keptRepForRequest(spy33, {}, moved33, 'keepL');
  ok('33l a kept lead with no company of its own: nobody can be proven in a company, so the link\'s own owner', q33 === REPB);
  ok('33l the in-company proof: a rep of the company yes; another company, no record, a lead with no company: no', await PO33.repInCompany(db, REPC33, { companyId: OWNER }) === true
    && await PO33.repInCompany(db, STRANGER33, { companyId: OWNER }) === false && await PO33.repInCompany(db, 'nobodyUid1', { companyId: OWNER }) === false && await PO33.repInCompany(db, REPC33, {}) === false);
  failReadPaths.add('users/' + REPC33);
  let threw33 = false; try { await PO33.repInCompany(db, REPC33, { companyId: OWNER }); } catch (_) { threw33 = true; }
  failReadPaths.clear();
  ok('33l ...an unreadable record is an error to the one that asks (the helpers above turn it into "the link\'s own owner")', threw33);

  // 33m. what the homeowner READS on the Secure Document Link's viewer page. Another company's page names a rep ("Beatrice can see when it's opened, how many times and for
  // how long"): the first name of whoever minted the link, frozen onto the token at mint (estimate-send.js noticeRep; NBD's links carry none and say Joe). After a merge the
  // three alerts above go to the kept customer's rep, so the sentence names that rep, or it would tell the homeowner one rep is watching while another is told (review of
  // 2026-12-25). The same ten situations: the sentence names exactly the rep the 24-hour reminder goes to, and a link that is refused still has no sentence.
  const REP_NAMES33 = { [REPB]: 'Beatrice Bee', [OWNER]: 'Olive Oh', [REPC33]: 'Cora Cee' };
  const FIRST33 = { [REPB]: 'Beatrice', [OWNER]: 'Olive', [REPC33]: 'Cora' };
  const nameReps33 = () => Object.keys(REP_NAMES33).forEach((u) => { if (store.get('users/' + u)) store.get('users/' + u).displayName = REP_NAMES33[u]; });
  /** `brand`: the company's legal name (another tenant: the mint stamps the rep's first name); none: NBD's own wording. */
  const noticeWorld33 = (kind, o, brand) => {
    const opt = Object.assign({ stage: 'estimate_sent' }, o); const prior = opt.after;
    opt.after = () => { nameReps33(); if (prior) prior(); };
    const mint = secureMint33(false, (uid) => ({ name: REP_NAMES33[uid] }));
    return world33(kind, opt, async (a) => { if (brand) put('companyProfile/' + a.t, { brand: { legalName: brand } }); return mint(a); });
  };
  const noticeOf33 = (text) => { const m = /<p class="dl-notice">([\s\S]*?)<\/p>/.exec(text); return m ? m[1] : ''; };
  const sentenceNames33 = (line, first) => line.indexOf('tracked: ' + first + ' can see when it&#039;s opened') !== -1;
  for (const [what, kind, opt0, , followWho] of CASES33) {
    const w = await noticeWorld33(kind, Object.assign({}, opt0, opt0.afterSecure ? { after: opt0.afterSecure } : {}), 'Acme Roofing LLC');
    const g = await hit('GET', '/report/' + w.token); clearBreaks33();
    const line = noticeOf33(g.text);
    if (!followWho) ok('33m viewer page, ' + what + ': refused as it always was, and no sentence', g.code === 404 && line === '', g.code + ' ' + line);
    else ok('33m viewer page, ' + what + ': the sentence names ' + FIRST33[followWho], g.code === 200 && sentenceNames33(line, FIRST33[followWho]), g.code + ' ' + line);
  }
  let nw33 = await noticeWorld33('team', {}, 'Acme Roofing LLC');
  ok('33m premise: the real mint froze the minting rep\'s first name and the company\'s name on the link, and the link still names that rep as its owner after the merge', store.get('report_share_tokens/' + nw33.token).noticeRep === 'Beatrice' && store.get('report_share_tokens/' + nw33.token).noticeBrand === 'Acme Roofing LLC' && store.get('report_share_tokens/' + nw33.token).ownerUid === REPB && store.get('report_share_tokens/' + nw33.token).mergedFromLeadId === 'dupL', JSON.stringify([store.get('report_share_tokens/' + nw33.token).noticeRep, store.get('report_share_tokens/' + nw33.token).ownerUid]));
  let gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link: the company\'s name stays the link\'s own and the old rep\'s first name is nowhere on the page, and the link itself is not rewritten', /from Acme Roofing LLC\. It&#039;s tracked/.test(noticeOf33(gp33.text)) && gp33.text.indexOf('Beatrice') === -1 && store.get('report_share_tokens/' + nw33.token).noticeRep === 'Beatrice', noticeOf33(gp33.text));
  nw33 = await noticeWorld33('own', {}, 'Acme Roofing LLC');
  userReads = 0; trailReadCount = 0;
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m control: a link nobody merged says what it always said and costs no users read and no merge-trail query', sentenceNames33(noticeOf33(gp33.text), 'Beatrice') && userReads === 0 && trailReadCount === 0, userReads + ' users reads, ' + trailReadCount + ' trail reads');
  nw33 = await noticeWorld33('team', { after: () => { delete store.get('users/' + OWNER).displayName; } }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link, the kept rep\'s record has no name: the neutral "your contractor" the mint itself uses, never the old rep\'s name', sentenceNames33(noticeOf33(gp33.text), 'your contractor') && gp33.text.indexOf('Beatrice') === -1, noticeOf33(gp33.text));
  nw33 = await noticeWorld33('team', { after: () => { store.get('users/' + OWNER).displayName = '  '; } }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link, the kept rep\'s name is blank: the same neutral wording', sentenceNames33(noticeOf33(gp33.text), 'your contractor'), noticeOf33(gp33.text));
  // the kept rep is the company's own owner (proven by being the company id, so no users read vouches for him) and his record is missing or cannot be read: the stored name stays, as the portal card falls back to the link owner's record
  nw33 = await noticeWorld33('team', { users: { [OWNER]: null } }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link, the kept rep (the company\'s owner) has no users record: the stored name, the page still opens', gp33.code === 200 && sentenceNames33(noticeOf33(gp33.text), 'Beatrice'), gp33.code + ' ' + noticeOf33(gp33.text));
  nw33 = await noticeWorld33('team', { unreadable: ['users/' + OWNER] }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token); clearBreaks33();
  ok('33m moved link, the kept rep\'s record cannot be read: the stored name, the page still opens (never an error)', gp33.code === 200 && sentenceNames33(noticeOf33(gp33.text), 'Beatrice'), gp33.code + ' ' + noticeOf33(gp33.text));
  nw33 = await noticeWorld33('team', { after: () => { store.get('users/' + OWNER).displayName = '  Olive Oh'; } }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link, a name with leading blanks: still the first word', sentenceNames33(noticeOf33(gp33.text), 'Olive'), noticeOf33(gp33.text));
  nw33 = await noticeWorld33('team', { after: () => { store.get('users/' + OWNER).displayName = 'Bartholomew'.repeat(5) + ' Oh'; } }, 'Acme Roofing LLC');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m moved link, a first name longer than the mint allows (40): cut at 40, as the mint cuts it', sentenceNames33(noticeOf33(gp33.text), 'Bartholomew'.repeat(5).slice(0, 40)) && noticeOf33(gp33.text).indexOf('Bartholomew'.repeat(5)) === -1, noticeOf33(gp33.text));
  nw33 = await noticeWorld33('team', {}, '');
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m a company with no name of its own: the neutral wording, naming the kept rep', /private link to your estimate\. It&#039;s tracked: Olive can see/.test(noticeOf33(gp33.text)), noticeOf33(gp33.text));
  // NBD's own links freeze no name
  ['noticeRep', 'noticeNeutral', 'noticeBrand'].forEach((k) => delete store.get('report_share_tokens/' + nw33.token)[k]);
  const nbdWas33 = process.env.NBD_OWNER_UID; process.env.NBD_OWNER_UID = OWNER;
  userReads = 0; trailReadCount = 0;
  gp33 = await hit('GET', '/report/' + nw33.token);
  ok('33m NBD\'s own wording (a link with no frozen name) is untouched by a merge: still "Joe", and the page asks nobody who the kept rep is', store.get('report_share_tokens/' + nw33.token).noticeRep === undefined && /tracked: Joe can see when it&#039;s opened/.test(noticeOf33(gp33.text)) && userReads === 0 && trailReadCount === 0, noticeOf33(gp33.text) + ' ' + userReads + '/' + trailReadCount);
  if (nbdWas33 === undefined) delete process.env.NBD_OWNER_UID; else process.env.NBD_OWNER_UID = nbdWas33;
  delete process.env.SECURE_DOC_LINK_ENABLED;
  }

  srv.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); try { srv.close(); } catch (_) { /* closed */ } process.exit(1); });

/**
 * functions/job-paper-pdf.js: two more PDFs from one job (ADD-50, 2026-12-29).
 *
 *   crewSheet    the crew's build sheet from the signed estimate (crew-sheet-pdf.js)
 *   supplement   a saved insurance supplement as one packet: letter, lines, numbered photos and their log, the storm
 *                record saved on the job (supplement-packet.js, supplement-evidence.js)
 *
 * renderPdf calls prepare() for these two templates, prints the payload it returns, and calls file() to keep the PDF on
 * the job. The caller names a customer and, if it wants, an estimate or a supplement. Every word on the paper is read
 * here from the saved records: a payload the caller sends is thrown away.
 *
 * WHO: the customer's own rep, a manager or admin of the customer's company, its owner. Never a viewer, never another
 * company (the same check as the paid-job packet). Switched off: flag crewSupplementPdfs, per login, checked here too.
 *
 * Filed the way invoices and receipts are (money-paper.js): the PDF under documents/{owner}/{customer}/, a row in the
 * customer's Documents that opens it with a 10-minute link. Nobody is sent anything, and a homeowner can never be shown
 * either one (portal-doc-policy.js shares only filed invoices and receipts).
 */
'use strict';

const Crew = require('./crew-sheet-pdf');
const Supp = require('./supplement-packet');
const Ev = require('./supplement-evidence');
const { photoAllowed } = require('./estimate-pages');
const { strippedUrl } = require('./customer-photo-url');
const LAP = require('./lead-artifact-paths');
const { fmtDate } = require('./money-paper-logic');

const FLAG = 'crewSupplementPdfs';
const KINDS = {
  crewSheet: { source: 'crew_sheet_pdf', typeName: 'Crew sheet', idPrefix: 'crew-sheet-' },
  supplement: { source: 'supplement_packet_pdf', typeName: 'Supplement packet', idPrefix: 'supplement-' },
};
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;
const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();

/** Does this record belong to the customer's company? A record with no company is its writer's: the customer's own rep. */
function sameTenant(rec, lead, companyId) {
  if (!rec) return false;
  if (rec.companyId) return rec.companyId === (lead.companyId || companyId) || rec.companyId === lead.userId;
  return !!rec.userId && rec.userId === lead.userId;
}

/** A photo saved on this customer, by this company, or null. */
async function photoOf(id, db, lead, leadId, companyId) {
  if (!ID.test(String(id || ''))) return null;
  const s = await db.doc('photos/' + id).get(), p = s.exists ? (s.data() || {}) : null;
  return !p || p.deleted === true || p.deletedAt || p.leadId !== leadId || !sameTenant(p, lead, companyId) ? null : p;
}

/** What the photo log says about each one that printed: Map id → { place, taken, by, kept, marked }. */
async function photoFacts(found, ctx, lead, leadId) {
  const { db, bucket } = ctx, memo = new Map(), names = new Map(), out = new Map();
  const nameOf = async (uid) => {
    if (!ID.test(str(uid))) return '';
    if (!names.has(uid)) {
      const s = await db.doc('users/' + uid).get(), u = s.exists ? (s.data() || {}) : {};
      names.set(uid, str(u.displayName || u.name || [u.firstName, u.lastName].filter(Boolean).join(' ')));
    }
    return names.get(uid);
  };
  // Kept: the record holds the first file's fingerprint (photo-original.js) and a file of that same size is there now.
  const kept = async (p) => {
    const first = p.originalPhotoId ? await photoOf(p.originalPhotoId, db, lead, leadId, ctx.companyId) : p;
    if (!first || !/^[0-9a-f]{64}$/.test(str(first.originalSha256)) || !(first.originalBytes > 0)) return false;
    const path = first.originalStoragePath || (first.isAnnotated === true ? '' : first.storagePath);
    if (!path || !(await LAP.photoObjectAllowed(db, path, first, memo))) return false;
    const [meta] = await bucket.file(path).getMetadata();
    return Number(meta.size) === first.originalBytes;
  };
  await Promise.all([...found].map(async ([id, p]) => {
    const by = await nameOf(p.userId).catch(() => ''), has = await kept(p).catch(() => false);
    out.set(id, { place: Ev.placeOf(p), taken: Ev.takenText(p, ctx.nowMs), by: Ev.addedBy(p, by), kept: has, marked: p.isAnnotated === true || !!p.originalPhotoId });
  }));
  return out;
}

/**
 * The supplement's photos as pictures safe to print: Map id → src. Only photos saved on this customer, by this company.
 * The copy with its location taken out is used when there is one; otherwise the picture is made again here without it.
 * The address of the file as the phone wrote it is never returned. found (a Map) gets each printed photo's record.
 */
async function photoSources(ids, ctx, lead, leadId, found, max) {
  const { db, bucket } = ctx, ok = photoAllowed(bucket.name), out = new Map(), memo = new Map();
  for (const id of ids.slice(0, max || Supp.MAX_PHOTOS)) {
    try {
      const p = await photoOf(id, db, lead, leadId, ctx.companyId);
      if (!p) continue;
      const copy = strippedUrl(p);
      if (copy && ok(copy) && /(%2F|\/)_variants(%2F|\/)/i.test(copy)) { out.set(id, copy); if (found) found.set(id, p); continue; }
      const path = p.storagePath || p.path;
      if (!path || !(await LAP.photoObjectAllowed(db, path, p, memo))) continue;
      const file = bucket.file(path), [meta] = await file.getMetadata();
      if (Number(meta.size) > MAX_ORIGINAL_BYTES) continue;
      const jpeg = await ctx.reencode((await file.download())[0], 'jpeg', { maxEdge: 1600 });
      out.set(id, 'data:image/jpeg;base64,' + jpeg.toString('base64'));
      if (found) found.set(id, p);
    } catch (_) { /* a photo that can't be read is left out, and the rep is told how many */ }
  }
  return out;
}

/** The customer, when this person may open it for their own company. ctx: { db, uid, token, companyId, mayOpen, HttpsError } */
async function openCustomer(id, ctx) {
  const { db, uid, token, companyId, HttpsError } = ctx, leadId = String(id || '');
  const no = (code, message) => { throw new HttpsError(code, message); };
  if (!ID.test(leadId)) no('invalid-argument', 'leadId required');
  const read = async (path) => { const s = await db.doc(path).get(); return s.exists ? Object.assign({}, s.data(), { id: s.id }) : null; };
  const lead = await read('leads/' + leadId);
  // The same answer for a customer that isn't there and one that isn't theirs.
  // A platform admin opens any customer elsewhere; this paper carries the caller's own company, so not here.
  const mine = !!lead && (await ctx.mayOpen(db, token || {}, uid, lead)) && (lead.companyId ? lead.companyId === companyId : lead.userId === uid || (token || {}).role !== 'admin');
  if (!mine) no('permission-denied', 'You can’t open this customer.');
  if (lead.deleted === true) no('not-found', 'Customer not found');
  return { lead, leadId, read };
}

/**
 * ctx: { db, bucket, uid, token, companyId, company, mayOpen, flagOn, reencode, HttpsError, nowMs }.
 * ask: { leadId, estimateId?, supplementId? }.
 * → { payload, notes: [what the rep should know], row, leadId, ownerUid }
 */
async function prepare(kind, ask, ctx) {
  const { db, uid, token, companyId, company, HttpsError } = ctx, nowMs = ctx.nowMs || Date.now(), a = ask && typeof ask === 'object' ? ask : {};
  const no = (code, message) => { throw new HttpsError(code, message); };
  if (!KINDS[kind]) no('invalid-argument', 'Unknown paper');
  if (String((token || {}).role || '').toLowerCase() === 'viewer') no('permission-denied', 'View-only access can’t make this PDF.');
  if (!(await ctx.flagOn(FLAG))) no('failed-precondition', 'This PDF is switched off.');
  const { lead, leadId, read } = await openCustomer(a.leadId, ctx);
  if (!company.footerName) no('failed-precondition', 'Add your company name in Settings first. It prints on every page.');
  const rows = (s) => s.docs.map((x) => Object.assign({}, x.data(), { id: x.id }));
  const K = KINDS[kind], notes = [], more = (n, one, many) => (n === 1 ? one : n + ' ' + many);
  let payload, about, photoSet = null;

  if (kind === 'crewSheet') {
    const estimates = rows(await db.collection('estimates').where('leadId', '==', leadId).get()).filter((e) => sameTenant(e, lead, companyId));
    const est = Crew.pickEstimate(estimates, lead, a.estimateId ? String(a.estimateId) : '');
    if (!est) no('failed-precondition', 'There’s no signed estimate on this customer yet. The crew sheet is made from the signed one.');
    const jobId = ID.test(String(lead.activeJobId || '')) ? String(lead.activeJobId) : 'j1';
    const [orders, sub, profile] = await Promise.all([
      db.collection('leads').doc(leadId).collection('jobs').doc(jobId).collection('orders').get().then(rows),
      ID.test(String(lead.subId || '')) ? read('companies/' + companyId + '/subs/' + lead.subId) : null,
      read('companyProfile/' + companyId),
    ]);
    let out;
    try { out = Crew.build({ est, lead, orders, sub, profile: profile || {}, isPlatform: company.isNbd === true, fmtDate, nowMs }); }
    catch (e) { no('failed-precondition', (e && e.message) || 'The crew sheet couldn’t be made from this estimate.'); }
    payload = out.payload;
    if (out.taken) notes.push(more(out.taken, 'One typed line or sentence', 'typed lines or sentences') + ' had a price, a contact or claim wording, so that part was left off.');
    about = { name: 'Crew sheet', estimateId: est.id, jobId };
  } else {
    const supId = String(a.supplementId || '');
    if (!ID.test(supId)) no('invalid-argument', 'supplementId required');
    const sup = await read('supplements/' + supId);
    if (!sup || sup.deleted === true || sup.leadId !== leadId || !sameTenant(sup, lead, companyId)) no('not-found', 'That supplement isn’t on this customer.');
    if (!Array.isArray(sup.addedItems) && !Array.isArray(sup.modifiedItems)) no('failed-precondition', 'That supplement has no lines yet.');
    const est = ID.test(String(sup.parentEstimateId || '')) ? await read('estimates/' + sup.parentEstimateId) : null;
    const own = est && est.leadId === leadId && sameTenant(est, lead, companyId) ? est : null;
    // With photo numbers on (photo-set.js), only the job's shared photos go to the insurer, under their shared numbers.
    const named = Supp.photoOrder(sup), shelf = ctx.shelf ? await ctx.shelf(leadId, lead, own && ID.test(String(own.jobId || '')) ? String(own.jobId) : named.map((id) => ({ id }))) : null;
    const ids = shelf ? named.filter((id) => shelf.find({ id })) : named, held = named.length - ids.length;
    if (held) notes.push(more(held, 'One photo', 'photos') + ' on the supplement ' + (held === 1 ? 'isn’t' : 'aren’t') + ' in this job’s shared photos, so ' + (held === 1 ? 'it was' : 'they were') + ' left out. Share ' + (held === 1 ? 'it' : 'them') + ' in the Photos tab, then make the packet again.');
    const found = new Map(), photos = await photoSources(ids, ctx, lead, leadId, found, shelf ? Supp.MAX_SHARED : 0);
    const [facts, storms] = await Promise.all([photoFacts(found, ctx, lead, leadId), db.collection('leads').doc(leadId).collection('storm_proofs').get().then(rows)]);
    const out = Supp.build({ sup, est: own, shelf, lead, photos, photoFacts: facts, storms: storms.filter((r) => sameTenant(r, lead, companyId)), fmtQty: Crew.fmtQty, fmtDate, nowMs, company: company.footerName,
      preparedBy: (own && own.preparedBy) || (company.isNbd ? 'Joe Deal' : company.footerName) });
    if (!out.payload.added.length && !out.payload.adjusted.length) no('failed-precondition', 'That supplement has no lines yet.');
    payload = out.payload;
    if (out.removed.length) notes.push('Claim-wording rules took text out of: ' + out.removed.join('; ') + '.');
    if (out.stormSay) notes.push(out.stormSay);
    const missing = ids.length - out.payload.photos.length;
    if (missing) notes.push(more(missing, 'One photo', 'photos') + ' couldn’t be read, so ' + (missing === 1 ? 'it isn’t' : 'they aren’t') + ' in the packet.');
    if (shelf && out.payload.photos.length) photoSet = { leadId, shelf, nums: out.payload.photos.map((p) => p.n) };
    about = { name: 'Supplement #' + (Math.round(Number(sup.version)) || 1) + ' packet', supplementId: supId, estimateId: own ? own.id : null, jobId: null };
  }
  return { kind, payload, notes, leadId, ...(photoSet ? { photoSet } : {}), ownerUid: String(lead.userId || uid),
    row: Object.assign({ typeName: K.typeName, type: 'application/pdf', source: K.source }, about, { name: about.name + ', ' + fmtDate(nowMs) }) };
}

/** Keep the finished PDF on the job. → the row's id. Each one made is kept: a filed paper is never written over. */
async function file(prepared, pdf, ctx) {
  const { db, bucket, uid, FieldValue } = ctx, id = KINDS[prepared.kind].idPrefix + (ctx.nowMs || Date.now()).toString(36);
  const pdfPath = 'documents/' + prepared.ownerUid + '/' + prepared.leadId + '/' + id + '.pdf';
  // signed: 'true' is the storage.rules lock on a filed record: no browser writes over it (money-paper-logic.js).
  await bucket.file(pdfPath).save(pdf, { resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, max-age=31536000', metadata: { instanceId: id, kind: prepared.kind, signed: 'true' } } });
  await db.collection('leads').doc(prepared.leadId).collection('documents').doc(id)
    .set(Object.assign({}, prepared.row, { pdfPath, size: pdf.length, uploadedAt: FieldValue.serverTimestamp(), uploadedBy: uid }));
  return id;
}

module.exports = { FLAG, KINDS, prepare, file, openCustomer, photoOf, photoSources, sameTenant };

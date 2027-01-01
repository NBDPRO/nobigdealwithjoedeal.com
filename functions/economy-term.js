/**
 * functions/economy-term.js: the labor years a homeowner's own paper gives an
 * Economy roof (J-101, Joe 2026-12-29). NBD's Economy workmanship warranty went
 * from 1 year to 2, so a certificate or warranty email must say what THIS roof's
 * signed contract says, not what today's table says.
 *
 *   yearsIn(html)         1 or 2 from the contract or deal page the homeowner
 *                         signed; 0 when it can't be told.
 *   readSignedYears(...)  finds that page for a signature and reads it.
 *   applyTermChange(...)  a change order that gives 2 years in place of 1, once
 *                         EVERY box on it is signed, moves the signed term to 2.
 *
 * The answer lives on estimates/{id}.signedPrice.economyLaborYears (server-only,
 * firestore.rules), outside `fields`, so it is no part of the price's version.
 * customer-estimate-rows.js economyLaborYears() reads it. 0 is "ask the rep":
 * the email leaves its blank and the certificate asks. Nothing here sends.
 */
'use strict';

const CER = require('./customer-estimate-rows');
const PO = require('./path-owner');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const READ_CAP_BYTES = 16 * 1024 * 1024;

// Economy's own sentence (estimate-config.js TIER_WARRANTY_TEXT.economy and its
// copies). A deal page prints every package's sentence; only Economy's reads so.
const TERM_RE = /\b(\d{1,2})-year written workmanship \(labor\) warranty; does not transfer on sale of property; the shingle manufacturer's standard limited warranty applies/gi;
// The change order's sentence (doc-preflight.js ECONOMY_TERM_CHANGE), pinned by test.
const CHANGE_RE = /For an Economy full roof replacement signed on or after December 29, 2026, the contractor's written workmanship warranty is 2 years from the installation date\./i;

/** A stored page's words: no scripts, no tags, one kind of apostrophe and space. */
function textOf(html) {
  return String(html == null ? '' : html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#0?39|#x27|apos|rsquo|#8217);/gi, "'").replace(/\u2019/g, "'")
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/\s+/g, ' ');
}

function yearsIn(html) {
  const found = new Set();
  for (const m of textOf(html).matchAll(TERM_RE)) found.add(Number(m[1]));
  const only = found.size === 1 ? [...found][0] : 0;
  return only === 1 || only === 2 ? only : 0;
}

async function _readFile(path) {
  const f = require('firebase-admin/storage').getStorage().bucket().file(path);
  const [md] = await f.getMetadata();
  if (Number(md && md.size) > READ_CAP_BYTES) throw new Error('over the read cap');
  const [buf] = await f.download();
  return buf;
}

/** A documents row is client-written: its page must sit in this lead's folder, under somebody in this lead's company. */
async function _rowPage(db, leadId, lead, row, read) {
  const p = typeof row.htmlPath === 'string' ? row.htmlPath : '';
  const parts = p.split('/');
  const shape = (id) => parts.length === 4 && parts[0] === 'documents' && parts[2] === id && /^[A-Za-z0-9._-]+\.html$/.test(parts[3]);
  if (!(await PO.ownerForClientRow(db, row, leadId, lead, p, shape))) return null;
  if (!(await PO.pathUidInTenant(db, parts[1], lead))) return null;
  return String(await read(p));
}

/**
 * The years on the page a signature signed. a = { leadId, lead, event, sourceId,
 * htmlPath } (htmlPath: the deal page, from the server-only token). Never throws.
 */
async function readSignedYears(db, a, deps) {
  const read = (deps && deps.readFile) || _readFile;
  try {
    if (a.event === 'deal_accepted') {
      return /^deal_rooms\/[^/]+\/[A-Za-z0-9._-]+\.html$/.test(a.htmlPath || '') ? yearsIn(await read(a.htmlPath)) : 0;
    }
    const docId = String(a.sourceId || '').startsWith('doc_') ? a.sourceId.slice(4) : '';
    if (!ID_RE.test(docId)) return 0;
    const s = await db.doc('leads/' + a.leadId + '/documents/' + docId).get();
    return s.exists ? yearsIn(await _rowPage(db, a.leadId, a.lead, s.data() || {}, read)) : 0;
  } catch (e) {
    const log = deps && deps.logger;
    if (log) log.warn('[economyTerm] signed page unreadable', { leadId: a.leadId, sourceId: a.sourceId, err: e && e.message });
    return 0;
  }
}

/**
 * Called after any signature on a document. Only a change_order carrying the
 * sentence above, with every signature box on it signed (it "takes effect only
 * when both have signed"), changes anything. Best-effort: never throws.
 * → { applied: true, estimateId } | { applied: false, reason }
 */
async function applyTermChange(db, info, deps) {
  const read = (deps && deps.readFile) || _readFile;
  const no = (reason) => ({ applied: false, reason });
  try {
    const { leadId, docId } = info || {};
    if (!ID_RE.test(String(leadId || '')) || !ID_RE.test(String(docId || ''))) return no('bad_id');
    const [ls, ds] = [await db.doc('leads/' + leadId).get(), await db.doc('leads/' + leadId + '/documents/' + docId).get()];
    const lead = ls.exists ? (ls.data() || {}) : null;
    const row = ds.exists ? (ds.data() || {}) : null;
    if (!lead || !row || row.deleted === true) return no('no_document');
    if (row.type !== 'change_order') return no('not_a_change_order');
    const html = await _rowPage(db, leadId, lead, row, read);
    if (!html || !CHANGE_RE.test(textOf(html))) return no('not_this_change');
    const DE = require('./doc-evidence');
    const boxes = DE.sigBlockRoles(html), signed = DE.signedRoles(html).map((r) => r.role);
    const has = (list, owner) => list.some((r) => /owner/i.test(r) === owner);
    if (signed.length !== boxes.length || !has(signed, true) || !has(signed, false)) return no('not_signed_by_both');
    const estimateId = ID_RE.test(String(row.estimateId || '')) ? row.estimateId : lead.primaryEstimateId;
    if (!ID_RE.test(String(estimateId || ''))) return no('no_estimate');
    const ref = db.doc('estimates/' + estimateId);
    return await db.runTransaction(async (tx) => {
      const es = await tx.get(ref);
      const est = es.exists ? (es.data() || {}) : null;
      if (!est || est.deleted === true || est.leadId !== leadId) return no('no_estimate');
      const who = (o) => [o.userId, o.companyId].filter(Boolean).map(String);
      if (!who(est).some((id) => who(lead).indexOf(id) !== -1)) return no('estimate_other_tenant');
      if (!CER.hasSignedPrice(est)) return no('no_signed_price');
      if (!CER.signedAsEconomy(est)) return no('not_economy');
      if (CER.economyLaborYears(est) === 2) return no('already_2');
      // The amendment is for roofs signed from Dec 29, 2026 on; it says so itself.
      if (!(Number(est.signedPrice.at) >= CER.ECONOMY_TWO_YEARS_SINCE)) return no('signed_before');
      tx.update(ref, { 'signedPrice.economyLaborYears': 2, 'signedPrice.economyTermDocId': docId });
      return { applied: true, estimateId };
    });
  } catch (e) {
    const log = deps && deps.logger;
    if (log) log.warn('[economyTerm] change order not applied', { leadId: info && info.leadId, docId: info && info.docId, err: e && e.message });
    return no('error');
  }
}

module.exports = { yearsIn, readSignedYears, applyTermChange, CHANGE_RE };

/**
 * functions/path-owner.js — whose Storage folder a merged row's files live in.
 *
 * WHY THIS EXISTS (Joe, 2026-12-16)
 * ─────────────────────────────────
 * A generated document, a review link, a signing link and an e-sign envelope
 * name their file by a path that embeds the LEAD's id
 * (documents/<uid>/<leadId>/…, esign/<uid>/<leadId>/<env>/source.pdf,
 * docs/<uid>/<leadId>_…). Every reader checks that segment against the row's
 * leadId, so the file cannot be aimed at another customer's folder.
 *
 * Merging two customers (customer-merge.js) copies a duplicate's documents
 * onto the kept customer and re-points its tokens and envelopes at it, but the
 * files stay where they are, under the duplicate's id. The checks then said
 * "not this lead" and the documents, links and envelopes went dead.
 *
 * The merge now stamps `pathLeadId` — the lead whose folder the file is in —
 * on every row it moves that carries such a path (stampFor). The path checks
 * accept the row's own lead id OR that owner, and nothing else.
 *
 * WHO CAN WRITE THE STAMP
 * ───────────────────────
 *   - report_share_tokens, doc_sign_tokens, esign_envelopes: `allow write:
 *     if false` in firestore.rules. Only the admin SDK writes them, so the
 *     stamp is the server's own word (ownerForServerRow). Rows merged before
 *     the stamp existed carry `mergedFromLeadId` (only the merge writes it on
 *     these three collections), which counts as a one-hop stamp.
 *   - leads/{id}/documents rows: a CLIENT can write any field that is not
 *     denied (the owner and company staff), so `pathLeadId` / `mergedFromLeadId`
 *     on such a row is a CLAIM. ownerForClientRow believes a claim only when
 *     the merge trail the server wrote agrees (customer_merges: no client
 *     rule, written inside the merge transaction): the claimed lead was merged,
 *     directly or through a chain, into this lead, in this lead's company.
 *     A claim about any other lead, or another company's lead, is ignored
 *     and the row is judged by its own lead id, exactly as before.
 *
 * What does NOT change: the uid segment of every path is checked exactly as
 * each reader checked it before, and a claimed owner never relaxes the shape
 * (no "..", no other folder prefix, same file extension rules): the reader's own
 * check just runs a second time with the owner's id in place of the lead's.
 */
'use strict';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_HOPS = 8;

const validId = (v) => typeof v === 'string' && ID_RE.test(v);

function tenantOf(lead) {
  return lead ? String(lead.companyId || lead.userId || '') : '';
}

/**
 * The pathLeadId a merge writes on a row it moves off `dupId`. An earlier stamp
 * is never overwritten, so a chain A -> B -> C keeps pointing at A. A row moved
 * by a merge made before the stamp existed has `mergedFromLeadId` = the lead it
 * came from, which is its best-known path owner.
 */
function stampFor(row, dupId) {
  const r = row || {};
  if (validId(r.pathLeadId)) return r.pathLeadId;
  if (validId(r.mergedFromLeadId)) return r.mergedFromLeadId;
  return dupId;
}

/** A path a claimed owner may be tried against: a plain object name, no traversal. */
function plainPath(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 600
    && p.indexOf('..') === -1 && p.indexOf('\\') === -1 && p.indexOf('\0') === -1
    && p.indexOf('//') === -1 && p.charAt(0) !== '/';
}

/** The other lead ids a row names as its path owner, own id first dropped. */
function claimsOf(row, leadId) {
  const r = row || {};
  const out = [];
  [r.pathLeadId, r.mergedFromLeadId].forEach((c) => {
    if (validId(c) && c !== leadId && out.indexOf(c) === -1) out.push(c);
  });
  return out;
}

/**
 * Rows only the server can write (tokens, envelopes). Returns the lead id for
 * which `check(id)` is true — the row's own, else a stamped owner — or null.
 * `check` is the reader's existing path test, run with that id.
 */
function ownerForServerRow(row, leadId, path, check) {
  if (check(leadId)) return leadId;
  if (!plainPath(path)) return null;
  const claims = claimsOf(row, leadId);
  for (let i = 0; i < claims.length; i++) if (check(claims[i])) return claims[i];
  return null;
}

/**
 * Has `fromId` been merged into `toId` (directly or through a chain) in this
 * company? Reads the server-written merge trail; fails closed on any error.
 */
async function mergedInto(db, fromId, toId, tenant) {
  if (!validId(fromId) || !validId(toId) || !tenant) return false;
  try {
    let cur = fromId;
    const seen = [cur];
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const snap = await db.collection('customer_merges').where('dupId', '==', cur).limit(5).get();
      let next = null;
      for (let i = 0; i < snap.docs.length; i++) {
        const m = snap.docs[i].data() || {};
        if (String(m.companyId || '') !== tenant) continue;
        if (m.keepId === toId) return true;
        if (!next && validId(m.keepId) && seen.indexOf(m.keepId) === -1) next = m.keepId;
      }
      if (!next) return false;
      seen.push(next);
      cur = next;
    }
  } catch (_) { return false; }
  return false;
}

/**
 * A row a client can write (a documents row). The row's own lead id passes
 * first, with no read. A claimed owner passes only when `check` accepts the
 * path for it AND the merge trail says it was merged into this lead.
 * `lead` is this lead's document (its company is the trail's company); null
 * loads it.
 */
async function ownerForClientRow(db, row, leadId, lead, path, check) {
  if (check(leadId)) return leadId;
  if (!plainPath(path)) return null;
  const claims = claimsOf(row, leadId).filter((c) => check(c));
  if (!claims.length) return null;
  let l = lead;
  if (!l) {
    try { const s = await db.doc('leads/' + leadId).get(); l = s.exists ? (s.data() || {}) : null; } catch (_) { l = null; }
  }
  const tenant = tenantOf(l);
  for (let i = 0; i < claims.length; i++) {
    if (await mergedInto(db, claims[i], leadId, tenant)) return claims[i];
  }
  return null;
}

module.exports = { ID_RE, stampFor, plainPath, claimsOf, ownerForServerRow, ownerForClientRow, mergedInto, tenantOf };

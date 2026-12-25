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
 * (no ".." segment, no other folder prefix, same file extension rules): the reader's own
 * check just runs a second time with the owner's id in place of the lead's.
 */
'use strict';

const { uidInLeadTenant } = require('./lead-artifact-paths');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_HOPS = 8;
const MAX_DUPS = 100;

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

/**
 * A path a claimed owner may be tried against: a plain object name, no traversal.
 * `..` is traversal only as a whole segment, so a file called Roof..v2.pdf is a plain name;
 * an empty or `.` segment, a backslash, a NUL and a percent-encoded dot, slash or backslash
 * (the spellings of those) are refused.
 */
function plainPath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 600) return false;
  if (p.indexOf('\\') !== -1 || p.indexOf('\0') !== -1 || /%2[ef]|%5c/i.test(p)) return false;
  return p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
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
 * `strict` (a caller that must not drop work on a failed read: the Care Plan webhook, which Stripe
 * retries) rethrows the read error instead of answering false. `strict` 'chain' (the "already signed" refusal) also throws when the
 * chain goes on past MAX_HOPS: "too long to follow" is not "not merged".
 */
async function mergedInto(db, fromId, toId, tenant, strict) {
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
  } catch (e) { if (strict) throw e; return false; }
  if (strict === 'chain') throw new Error('merge chain longer than ' + MAX_HOPS + ' hops');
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

/**
 * Is the uid segment of a lead's stored file path somebody in the lead's own tenant?
 *
 * Every reader of a client-written documents row checks the LEAD-ID segment of
 * documents/<uid>/<lead>/..., and that is not enough on its own: a lead's id is its creator's
 * choice, and once a lead is removed its id is free for anyone to create again. A removed
 * lead's files used to go with it, so a re-created id found nothing. A merged duplicate's files
 * now stay for the customer it went into (this file's whole point), so the uid segment has to
 * say whose they are: the lead's owner, its company id (a solo tenant's own uid), or a user
 * whose server-only users/{uid}.companyId is the lead's (uidInLeadTenant, the test
 * remote-signing.js signableHtmlPathOk already runs on a signing path). Fails closed.
 *
 * `callerUid`, when the reader has one, also passes its own folder: storage.rules lets a
 * signed-in user read documents/<their uid>/ already, so naming it reveals nothing new
 * (a platform admin's document on another company's customer).
 */
async function pathUidInTenant(db, uid, lead, callerUid) {
  if (typeof uid !== 'string' || !uid || uid.indexOf('/') !== -1 || !lead) return false;
  if (typeof callerUid === 'string' && callerUid === uid) return true;
  try { return await uidProvenInTenant(db, uid, lead); } catch (_) { return false; }
}

/**
 * The test pathUidInTenant runs (the lead's owner, its company id, or a users/{uid} whose own
 * companyId is the lead's), without the caller exemption and without turning a failed
 * users/{uid} read into a "no": that read's error is thrown. For a caller that must tell
 * "provably not this company's" from "could not check" (the customer merge, which refuses to
 * run on a guess either way).
 */
async function uidProvenInTenant(db, uid, lead) {
  if (typeof uid !== 'string' || !uid || uid.indexOf('/') !== -1 || !lead) return false;
  if (uidInLeadTenant(uid, lead, null)) return true;
  if (typeof lead.companyId !== 'string' || !lead.companyId) return false;
  const u = await db.doc('users/' + uid).get();
  return uidInLeadTenant(uid, lead, u.exists ? (u.data() || {}) : null);
}

/**
 * Does a link token agree with the lead it points at about who owns it?
 *
 * A token's ownerUid is the uid its files sit under (documents/<uid>/..., docs/<uid>/...)
 * and the rep the alerts are for. The lead's userId is the rep who owns the customer. They
 * are the same uid until a merge moves a duplicate's link onto a customer another rep of the
 * company owns: the merge leaves ownerUid where it is (the files still sit under it) and
 * stamps mergedFromLeadId. So a token the merge moved is believed on the company instead:
 * the lead must be in the token's own company. report_share_tokens is `allow write: if
 * false` in firestore.rules, so only the merge writes mergedFromLeadId on one. Any other
 * token keeps the owner-equals-owner rule it always had, and a lead id re-created under
 * another company still never matches.
 */
function tokenOwnerMatchesLead(tok, lead) {
  const t = tok || {};
  const l = lead || {};
  if (typeof t.ownerUid !== 'string' || !t.ownerUid) return false;
  if (l.userId === t.ownerUid) return true;
  return validId(t.mergedFromLeadId) && typeof t.companyId === 'string' && t.companyId !== ''
    && tenantOf(l) === t.companyId;
}

/**
 * tokenOwnerMatchesLead, for a link that may carry no company at all, with the merge trail as the second proof.
 *
 * A signing link (doc_sign_tokens, remote-signing.js createSignRequest) has never carried a companyId, so for a
 * link a merge moved there is no company on the token to compare. It carries the merge's stamp
 * (mergedFromLeadId, written only by the server) and the answer then rests on customer_merges: that lead was
 * merged into this one, in this lead's own company (mergedInto, up to MAX_HOPS; a trail that cannot be read is a no).
 * A token that names a company is judged on that company alone: a different one is never rescued by the trail.
 * `tok` is { ownerUid, mergedFromLeadId, companyId }; `lead` is the document of `leadId`. Used by the viewed alert
 * (estimate-view-alert.js) and by a signature coming in on a moved link (remote-signing.js submitSignature).
 */
async function tokenAgreesWithLead(db, tok, leadId, lead) {
  const t = tok || {};
  if (tokenOwnerMatchesLead(t, lead)) return true;
  if (t.companyId || !validId(t.mergedFromLeadId)) return false;
  return mergedInto(db, t.mergedFromLeadId, leadId, tenantOf(lead));
}

/**
 * Who owns, today, the customer a row the merge moved now sits on: the uid an alert about that row must go to.
 *
 * A moved row (a signing link, an e-sign envelope, a review or portal link) keeps its first owner's uid as ownerUid (the files
 * sit under it) and carries the merge's stamp (mergedFromLeadId, written only by the server). When the customer it sits on is
 * owned by another rep, the alert and the cancel-by stamp belong to THAT rep, not to the uid the row carries. `row` is
 * { ownerUid, mergedFromLeadId, companyId }; `leadId` is the customer it names now.
 *
 * Returns row.ownerUid, with no read, for a row that carries no stamp. For a stamped row it reads the lead and returns the lead's
 * userId only when tokenAgreesWithLead believes the stamp (the row's own company, or the merge trail inside the lead's company);
 * every other answer, including a lead with no owner or the same one, is row.ownerUid. Throws only when the lead cannot be
 * read: the caller keeps the row's own owner then (an alert for a signature already recorded must never fail it). A caller that
 * has the lead's document already passes it as `knownLead`: then nothing is read here and this never throws.
 */
async function keptCustomerOwner(db, row, leadId, knownLead) {
  const own = row && row.ownerUid;
  if (!row || !validId(row.mergedFromLeadId) || !validId(leadId)) return own;
  let lead = knownLead || null;
  if (!lead) { const snap = await db.doc('leads/' + leadId).get(); lead = snap.exists ? (snap.data() || {}) : null; }
  if (!lead || typeof lead.userId !== 'string' || lead.userId === '' || lead.userId === own) return own;
  const agrees = await tokenAgreesWithLead(db, { ownerUid: own, mergedFromLeadId: row.mergedFromLeadId, companyId: row.companyId }, leadId, lead);
  return agrees ? lead.userId : own;
}

/**
 * keptCustomerOwner for a handler that answers ONE homeowner request: whose uid the bell, the activity row and the owner field of
 * a row a rep reads by uid should carry. The uid of a portal link that a merge moved to another rep's customer is the old rep's
 * (the link's files and uploads sit under it), so what the homeowner does on that link is told to the kept customer's owner.
 *
 * Asked once per request (`req` keys the answer, so a second site in the same handler costs nothing), costs NO read for a link
 * that carries no merge stamp (the ordinary case: the answer is the link's own ownerUid, unchanged), and never rejects: a lead or
 * trail that cannot be read, a stamp nothing the server wrote vouches for, or a lead with no owner all answer the link's own
 * ownerUid, exactly as before this existed. A homeowner's action must never fail because a rep's alert could not be addressed.
 * `row` is { ownerUid, mergedFromLeadId, companyId } (the portal_tokens document, or those three fields of it); `knownLead`, when
 * the caller already has the lead's document, spares the one lead read a moved link costs.
 *
 * Only for an ALERT or for the owner field of a row. Never a tenant key or a storage path: those keep the link's own uid on
 * purpose (documentation/audit/MERGE-KEEPS-DOCUMENT-PATHS-2026-12-17.md, Round 7b). A rep whose NAME, phone or review link a
 * homeowner is shown, or whom a Secure Document Link alert is for, also has to be somebody in the company: keptRepForRequest.
 */
const keptOwnerAsked = new WeakMap();
function keptOwnerForRequest(db, req, row, leadId, knownLead) {
  const own = row && row.ownerUid;
  if (!row || !validId(row.mergedFromLeadId)) return Promise.resolve(own);
  const key = req !== null && typeof req === 'object' ? req : null;
  if (key && keptOwnerAsked.has(key)) return keptOwnerAsked.get(key);
  const asked = keptCustomerOwner(db, row, leadId, knownLead).then((uid) => (typeof uid === 'string' && uid ? uid : own), () => own);
  if (key) keptOwnerAsked.set(key, asked);
  return asked;
}

/**
 * Is `uid` somebody in the company of `lead` (its companyId): the company's own id (a solo owner's uid), or a user whose server-written
 * users/{uid}.companyId is that company? Asked WITHOUT the lead's own userId on purpose: uidProvenInTenant believes the lead's owner on
 * the lead's word alone, and that is exactly the word a merge's stamp must not be taken on when the answer is shown to a homeowner.
 * A lead with no companyId answers false. A users record that cannot be read is an error to the caller (keptRepForRequest and
 * keptDealTarget turn it into "the link's own rep").
 */
async function repInCompany(db, uid, lead) {
  const cid = lead && typeof lead.companyId === 'string' ? lead.companyId : '';
  if (!cid) return false;
  return uidProvenInTenant(db, uid, { companyId: cid });
}

/**
 * keptOwnerForRequest for what a homeowner is SHOWN or what a rep is told about a document link: the "your rep" card, the booking link,
 * the Google review link on a moved portal link, and the bell of a Secure Document Link (password lock, 24-hour reminder, "viewing right
 * now"). Joe, 2026-12-25: they follow the kept customer's rep. The kept owner of keptOwnerForRequest (the link's company, or the server's
 * merge trail) is believed here only when that rep is also somebody in the kept customer's company (repInCompany); the link's own
 * ownerUid is the answer for anything else: no stamp, an unproven stamp, a lead that cannot be read, a rep with no record, a record in
 * another company, a record that cannot be read. Never rejects, costs no read for a link with no merge stamp, and is asked once per request
 * (`req` keys the answer; a caller with no request passes null and is not memoized). `knownLead` spares the one lead read.
 * Only for display and alerts: a tenant key, a storage path and a row's owner field never come from here.
 */
const keptRepAsked = new WeakMap();
function keptRepForRequest(db, req, row, leadId, knownLead) {
  const own = row && row.ownerUid;
  if (!row || !validId(row.mergedFromLeadId) || !validId(leadId)) return Promise.resolve(own);
  const key = req !== null && typeof req === 'object' ? req : null;
  if (key && keptRepAsked.has(key)) return keptRepAsked.get(key);
  const asked = (async () => {
    let lead = knownLead || null;
    if (!lead) { const snap = await db.doc('leads/' + leadId).get(); lead = snap.exists ? (snap.data() || {}) : null; }
    if (!lead) return own;
    const kept = await keptOwnerForRequest(db, key, row, leadId, lead);
    if (typeof kept !== 'string' || !kept || kept === own) return own;
    return (await repInCompany(db, kept, lead)) ? kept : own;
  })().catch(() => own);
  if (key) keptRepAsked.set(key, asked);
  return asked;
}

/**
 * The user record of the rep a homeowner page SHOWS (keptRepForRequest names who): the kept rep's own record, else, when that record
 * does not exist or cannot be read, the link owner's (`ownDoc` when the caller already holds it, else it is read). The portal page's
 * card and the rating answer's review link, and the share preview's rep name, all come through here so they never disagree.
 */
async function shownRepDoc(db, shownUid, ownUid, ownDoc) {
  if (shownUid && shownUid !== ownUid) {
    try {
      const s = await db.doc('users/' + shownUid).get();
      if (s.exists) return s.data() || {};
    } catch (_) { /* the link owner's card still renders */ }
  }
  if (ownDoc) return ownDoc;
  const o = await db.doc('users/' + ownUid).get();
  return o.exists ? (o.data() || {}) : {};
}

/**
 * Is a deal link (deal_accept_tokens, server-written) a link of company `cid`? By the company it names. A link that names no company, or
 * names its own rep's uid (close-board.js saves a deal that way when the rep's claims had not loaded, and the link copies it), is judged on
 * that rep: he has to be somebody in the company (repInCompany; a users record that cannot be read is an error to the caller).
 */
async function dealLinkInCompany(db, tok, cid) {
  const t = tok || {};
  if (typeof cid !== 'string' || !cid) return false;
  const own = typeof t.companyId === 'string' ? t.companyId : '';
  if (own === cid) return true;
  if (own && own !== t.ownerUid) return false;
  return repInCompany(db, t.ownerUid, { companyId: cid });
}

/**
 * Whose a deal link is after a merge: { leadId, ownerUid, companyId } of the KEPT customer, or null (the caller then uses the link's own
 * leadId and ownerUid, as it always did). The one answer for everything a homeowner does on a Close Board link: the bells, the install
 * and cancel-by dates, the accepted package, the stage, the "Check my rate" tap (Joe, 2026-12-25).
 *
 * Two shapes. A merge moves the link's row since 2026-12-25: `leadId` is the kept customer and `mergedFromLeadId` is the server's word for
 * it (the collection is `allow write: if false`). A link an EARLIER merge left behind still names the duplicate, while its deal room was
 * moved: `room.leadId` is client-written, so that customer is believed only when the server's merge trail says the link's customer went
 * into it (mergedInto, directly or through a chain, up to MAX_HOPS). In both the kept customer has to be live and in the link's company
 * (dealLinkInCompany) and its owner somebody in that company (repInCompany, asked of the company the link has just matched: an owner's
 * older card names no company and is in it by his uid, which IS the company id). Any other answer, or an error, is null.
 *
 * `estLeadId` (acceptance only) is the customer the deal's own estimate names, when that document was read anyway: an earlier merge could leave
 * the deal room behind and move the estimate, and the room then says nothing. It is believed on the same trail as room.leadId, after it.
 *
 * No read at all for a link with no stamp whose room names the same customer. It never answers for the estimate or the packet photos:
 * those stay the link's own rep's (tok.ownerUid), which the merge does not change.
 */
async function keptDealTarget(db, tok, room, estLeadId) {
  const t = tok || {};
  const r = room || {};
  if (!validId(t.leadId)) return null;
  const at = async (leadId, needTrail) => {
    const snap = await db.doc('leads/' + leadId).get();
    const lead = snap.exists ? (snap.data() || {}) : null;
    if (!lead || lead.deleted === true || lead.isDeleted === true) return null;
    if (typeof lead.userId !== 'string' || !lead.userId) return null;
    const cid = tenantOf(lead);
    if (!(await dealLinkInCompany(db, t, cid))) return null;
    if (needTrail && !(await mergedInto(db, t.leadId, leadId, cid))) return null;
    if (!(await repInCompany(db, lead.userId, { companyId: cid }))) return null;
    return { leadId, ownerUid: lead.userId, companyId: cid };
  };
  try {
    const left = validId(r.leadId) && r.leadId !== t.leadId ? await at(r.leadId, true) : null;
    const stamped = left || (validId(t.mergedFromLeadId) ? await at(t.leadId, false) : null);
    return stamped || (validId(estLeadId) && estLeadId !== t.leadId && estLeadId !== r.leadId ? await at(estLeadId, true) : null);
  } catch (_) { return null; }
}

/**
 * The customer a deal link was made for: its own, or for a link a merge moved the first one it named (pathLeadId, server-written).
 * null when the link was made after a chain of merges nobody can trace back (dealLinkStamp originUnproven).
 */
function dealLinkFirstLead(tok) {
  const t = tok || {};
  if (t.originUnproven === true) return null;
  return validId(t.mergedFromLeadId) ? stampFor(t, t.mergedFromLeadId) : t.leadId;
}

/**
 * The primary estimate a merged duplicate had, as the merge noted it on the trail (customer_merges dupPrimaryEstimateId): the duplicate's
 * own document is gone once it leaves Trash. null when there is none, when the merge is older than the note, or when it cannot be read.
 */
async function mergedPrimaryEstimate(db, dupId, companyId) {
  if (!validId(dupId) || !companyId) return null;
  try {
    const snap = await db.collection('customer_merges').where('dupId', '==', dupId).limit(5).get();
    for (let i = 0; i < snap.docs.length; i++) {
      const m = snap.docs[i].data() || {};
      if (String(m.companyId || '') === companyId && validId(m.dupPrimaryEstimateId)) return m.dupPrimaryEstimateId;
    }
  } catch (_) { /* nobody can say: null */ }
  return null;
}

/**
 * Are the customer a deal link names and the customer its estimate names one customer, by a merge? For the "already signed" refusal
 * (deal-acceptance.js alreadySignedRefusal): a merge that moved one and not the other must not open the way to a second signature. The
 * link's own server stamps answer first, else the merge trail, either way round, in the link's company (and in the estimate's, when
 * dealLinkInCompany says the link is that company's), then in the company of either customer: a link can name only its rep's own uid and
 * an older estimate names no company at all, and a rep who left has no record to vouch for either. The trail row for this exact pair is
 * the server's own and the only thing it can cause here is a refusal, so no proof about the rep is asked for that last step. Throws when
 * a record cannot be read or the chain is too long to follow: the caller must not sign on a guess.
 */
async function dealLinkSameCustomer(db, tok, otherLeadId, otherCompanyId) {
  const t = tok || {};
  if (!validId(t.leadId) || !validId(otherLeadId)) return false;
  if (t.leadId === otherLeadId || claimsOf(t, t.leadId).indexOf(otherLeadId) !== -1) return true;
  const companies = typeof t.companyId === 'string' && t.companyId ? [t.companyId] : [];
  if (otherCompanyId && companies.indexOf(otherCompanyId) === -1 && await dealLinkInCompany(db, t, otherCompanyId)) companies.push(otherCompanyId);
  const joined = async (cid) => (await mergedInto(db, t.leadId, otherLeadId, cid, 'chain')) || mergedInto(db, otherLeadId, t.leadId, cid, 'chain');
  for (let i = 0; i < companies.length; i++) if (await joined(companies[i])) return true;
  for (const id of [otherLeadId, t.leadId]) {
    const s = await db.doc('leads/' + id).get();
    const cid = s.exists ? tenantOf(s.data() || {}) : '';
    if (!cid || companies.indexOf(cid) !== -1) continue;
    companies.push(cid);
    if (await joined(cid)) return true;
  }
  return false;
}

/**
 * The merge stamp for a deal link made AFTER a merge, on a deal the merge moved (it still belongs to the first rep, so without the stamp
 * the new link would send everything to him again): { mergedFromLeadId, pathLeadId }, or {} with no read for a deal with no stamp. The
 * deal's own stamps are client-writable, so the merge trail has to say them. A trail that cannot be read is {}: a link is never refused
 * for this. `pathLeadId` is the customer the deal was MADE for, whose estimate it is (dealLinkFirstLead). A deal moved before the merge
 * wrote it there names only the last step: right for one merge, but when that customer had himself been merged into, the deal can be
 * either's. Then, or when the trail does not agree with what the deal says, { originUnproven: true }: no estimate is guessed.
 */
async function dealLinkStamp(db, room, leadId, companyId) {
  const from = room && room.mergedFromLeadId;
  if (!validId(from) || !validId(leadId) || from === leadId) return {};
  if (!(await mergedInto(db, from, leadId, companyId))) return {};
  const first = room.pathLeadId;
  if (validId(first)) {
    if (first === from || (first !== leadId && await mergedInto(db, first, from, companyId))) return { mergedFromLeadId: from, pathLeadId: first };
    return { mergedFromLeadId: from, originUnproven: true };
  }
  try {
    const snap = await db.collection('customer_merges').where('keepId', '==', from).limit(MAX_DUPS + 1).get();
    if (snap.docs.length <= MAX_DUPS && !snap.docs.some((d) => String((d.data() || {}).companyId || '') === companyId)) return { mergedFromLeadId: from, pathLeadId: from };
  } catch (_) { /* cannot say */ }
  return { mergedFromLeadId: from, originUnproven: true };
}

/** The customer `fromId` was merged into, by the server's merge trail, in this company; null when none. */
async function nextKeeper(db, fromId, tenant) {
  const snap = await db.collection('customer_merges').where('dupId', '==', fromId).limit(5).get();
  for (let i = 0; i < snap.docs.length; i++) {
    const m = snap.docs[i].data() || {};
    if (String(m.companyId || '') === tenant && validId(m.keepId)) return m.keepId;
  }
  return null;
}

/**
 * Was this lead merged into another customer (customer-merge.js), so that the other
 * customer's rows still name files in its folders? Its own `mergedInto` is only a claim,
 * because a rep can write any field on a lead, so the answer rests on customer_merges, which
 * the server writes in the merge transaction and no client rule reaches: a trail from this
 * lead to the customer it names, in its company.
 *
 * The files are only worth keeping while somebody still names them. The customer it went
 * into counts while its lead document exists in this company (in Trash too: that one is
 * restorable). When that customer was removed from Trash as well, the walk goes on to the
 * customer THAT one was merged into, and so on, up to MAX_HOPS. When every customer on the
 * way is gone, nothing points at the files and the lead is judged as any other lead, so a
 * removed pair is reaped like a plain delete.
 *
 *   'merged'     the trail agrees and a customer that holds its files still exists: keep them
 *   'not-merged' no mergedInto, or no trail for it, or nobody left holds them: judge it as any other lead
 *   'unknown'    the trail could not be read (or the chain is longer than MAX_HOPS): keep its
 *                files too (a file deleted by a guess cannot be brought back; a file kept by one is only a file)
 */
async function mergedAwayState(db, leadId, lead) {
  const into = lead && lead.mergedInto;
  if (!validId(leadId) || !validId(into)) return 'not-merged';
  const tenant = tenantOf(lead);
  if (!tenant) return 'not-merged';
  try {
    const snap = await db.collection('customer_merges').where('dupId', '==', leadId).limit(5).get();
    let agreed = false;
    for (let i = 0; i < snap.docs.length; i++) {
      const m = snap.docs[i].data() || {};
      if (m.keepId === into && String(m.companyId || '') === tenant) agreed = true;
    }
    if (!agreed) return 'not-merged';
    return await keeperHeldState(db, leadId, into, tenant);
  } catch (_) { return 'unknown'; }
}

/**
 * The walk mergedAwayState ends in, on its own: starting at the customer `firstKeeper` that `leadId`
 * was merged into, does a customer in `tenant` that holds its files still exist? 'merged' when one
 * does (the first keeper, else the customer that one was merged into, and so on, up to MAX_HOPS);
 * 'not-merged' when the chain ends with every customer gone; 'unknown' when it is longer than MAX_HOPS.
 * A lead document that exists only in ANOTHER company (its id created again there) is not a keeper.
 * An unreadable lead or trail THROWS: the caller decides what an unreadable answer means (the delete
 * keeps the files, the admin sweep script aborts).
 */
async function keeperHeldState(db, leadId, firstKeeper, tenant) {
  const seen = [leadId];
  let cur = firstKeeper;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    seen.push(cur);
    const keeper = await db.doc('leads/' + cur).get();
    if (keeper.exists && tenantOf(keeper.data() || {}) === tenant) return 'merged';
    const next = await nextKeeper(db, cur, tenant);
    if (!next || seen.indexOf(next) !== -1) return 'not-merged';
    cur = next;
  }
  return 'unknown';
}

/**
 * The other end of the same promise: when a customer is removed from Trash, which merged
 * duplicates have already been removed and left their files behind for it?
 *
 * Walks customer_merges (one single-field equality query per customer, no index: keepId ==
 * this one) from `keepId` down through the duplicates merged into it and into them, up to
 * MAX_HOPS deep and MAX_DUPS in all. A trail row counts only in the removed customer's own
 * company (`lead` is its document; filtered here, not in the query). A duplicate whose lead
 * document still exists, in Trash or live, in any company (an id someone re-created too), is
 * left out and not walked past: it reaps its own folders when it is removed, and so do the
 * duplicates merged into it.
 *
 * Returns { ids, uids, notes }: the duplicates to reap, the owner uid each trail row recorded for
 * them (dupUserId, written by the merge; rows from before it have none), and what could not be
 * settled. The uids are only candidates, like every uid taken from data: the caller still
 * confines every uid to the customer's company and skips a reserved id.
 */
async function removedMergedDups(db, keepId, lead) {
  const out = { ids: [], uids: [], notes: [] };
  const tenant = tenantOf(lead);
  if (!validId(keepId) || !tenant) return out;
  const seen = [keepId];
  let level = [keepId];
  for (let hop = 0; hop < MAX_HOPS && level.length && out.ids.length < MAX_DUPS; hop++) {
    const below = [];
    for (let i = 0; i < level.length && out.ids.length < MAX_DUPS; i++) {
      let snap;
      try { snap = await db.collection('customer_merges').where('keepId', '==', level[i]).limit(MAX_DUPS + 1).get(); }
      catch (e) { out.notes.push('merge trail unreadable (' + e.message + ') — merged duplicates\' Storage objects kept'); return out; }
      if (snap.docs.length > MAX_DUPS) out.notes.push('more than ' + MAX_DUPS + ' duplicates merged into one customer — the rest kept');
      for (let j = 0; j < snap.docs.length && j < MAX_DUPS && out.ids.length < MAX_DUPS; j++) {
        const m = snap.docs[j].data() || {};
        if (String(m.companyId || '') !== tenant || !validId(m.dupId) || seen.indexOf(m.dupId) !== -1) continue;
        seen.push(m.dupId);
        let still;
        try { still = (await db.doc('leads/' + m.dupId).get()).exists; }
        catch (e) { out.notes.push('duplicate lead unreadable (' + e.message + ') — its Storage objects kept'); continue; }
        if (still) continue;
        out.ids.push(m.dupId);
        below.push(m.dupId);
        if (typeof m.dupUserId === 'string' && m.dupUserId && out.uids.indexOf(m.dupUserId) === -1) out.uids.push(m.dupUserId);
      }
    }
    level = below;
  }
  if (level.length) out.notes.push(out.ids.length >= MAX_DUPS ? 'more than ' + MAX_DUPS + ' removed duplicates — the rest kept' : 'merge chain deeper than ' + MAX_HOPS + ' hops — the rest kept');
  return out;
}

module.exports = {
  ID_RE, stampFor, plainPath, claimsOf, ownerForServerRow, ownerForClientRow, mergedInto, tenantOf,
  pathUidInTenant, uidProvenInTenant, tokenOwnerMatchesLead, tokenAgreesWithLead, keptCustomerOwner, keptOwnerForRequest, repInCompany, keptRepForRequest, shownRepDoc, keptDealTarget, dealLinkFirstLead, mergedPrimaryEstimate, dealLinkSameCustomer, dealLinkStamp, mergedAwayState, keeperHeldState, removedMergedDups,
};

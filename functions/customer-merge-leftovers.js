/**
 * functions/customer-merge-leftovers.js — the rows the OTHER rep made, moved with the customer
 * (Joe, 2026-12-20, round 7b: "Move everything that rep created (same owner proof)").
 *
 * customer-merge.js moves a top-level row that names the duplicate when it names this company
 * (customer-merge-logic.js docInTenant) or is an owner-only link (ownerOnlyUid). A row rep B wrote
 * under his OWN uid with no company stamp is neither, so it stayed on the trashed duplicate and went
 * with it when the duplicate left Trash (a photo: the row, and then its Storage object). Those rows are
 * in eight collections (customer-merge-logic.js LEFTOVER_CREATOR): photos, communications, notes, tasks,
 * estimates, deal_rooms, sms_log, email_log; job_events markers have no owner field at all and are only counted.
 *
 * THE RULE. A row moves only when (1) its leadId is the duplicate (the query), (2) it names no other
 * company (its creator's own uid there is not one: the CRM writes it when a rep's claims have not loaded, 2026-12-25), and (3) its creator uid is somebody in the KEPT customer's company: the proof the file paths
 * use for the uid in a stored path (path-owner.js uidProvenInTenant: the kept lead's owner, the company
 * id, or a users record whose server-only companyId is the kept lead's). Anything else stays, untouched,
 * and is counted: another company's user, a uid nobody knows, a user who left, a row with no creator,
 * a stamp written in the row (client-writable, never read). Only leadId, mergedFromLeadId and (when the
 * job was copied) jobId are written, like every other moved row; no companyId or userId is stamped, so
 * who can read a row does not change. Storage is never touched.
 *
 * scan() and apply() never throw. scan() runs BEFORE any write: an unreadable users record or a query that failed is counted
 * (`unreadable`, `unscanned`) and the merge then refuses with 'unavailable' (customer-merge.js), because going on would report
 * success and leave those rows on the duplicate, and removing the duplicate from Trash deletes them. apply() runs AFTER the merge
 * is written and on its trail: a write that fails is counted and logged, never fails the merge, and repairCompany() (the script
 * scripts/repair-merge-leftovers.js) finds the rows again through customer_merges (admin-SDK only) and moves them. Idempotent: a
 * moved row no longer names the duplicate, so a second run finds nothing to do.
 *
 * BOUNDED. A page of PAGE rows per query (and per batch: Firestore's cap is 500 writes), at most MAX_PAGES
 * pages per collection (counted as capped beyond that), at most UID_CHECKS users reads per scan. The first
 * PAGE * MAX_PAGES rows by id are a window rows nobody can prove may fill (communications and tasks take any leadId and
 * a client-chosen id), so a collection that overflows it is also asked, by name, for the rows of the creators the proof
 * accepts without a search: the kept customer's owner, the company id and the duplicate's owner (byNamedCreators). A row
 * by anybody else past the window is still not seen: `capped` says the collection needs a manual look.
 */
'use strict';

const { logger } = require('firebase-functions/v2');
const M = require('./customer-merge-logic');
const PO = require('./path-owner');

const PAGE = 400;
const MAX_PAGES = 5;
const UID_CHECKS = 50;
const TRAIL_PAGE = 500;       // customer_merges rows per read of one repair run
const TRAIL_MAX_PAGES = 40;   // ...so one run looks at 20,000 merges of a company at most

const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

/**
 * Is `uid` somebody in the kept customer's company? true / false / 'unreadable' (the users record could not be read) /
 * 'capped' (UID_CHECKS distinct uids already looked up). One answer per uid per scan.
 */
async function prove(db, uid, keep, cache) {
  if (cache.has(uid)) return cache.get(uid);
  let answer;
  if (cache.size >= UID_CHECKS) answer = 'capped';
  else {
    try { answer = (await PO.uidProvenInTenant(db, uid, keep)) === true; }
    catch (_) { answer = 'unreadable'; }
  }
  cache.set(uid, answer);
  return answer;
}

/**
 * A collection that overflowed the window: ask for the rows of the creators the proof accepts with no search (the kept customer's
 * owner, the company id, the duplicate's owner), one equality query each, so a window full of rows that can never move does not
 * hide the ones that can. Only rows that move are added (never counted as left: the window may or may not have counted them).
 */
async function byNamedCreators(db, plan, ctx, name, seen) {
  const field = M.LEFTOVER_CREATOR[name];
  if (!field) return;
  const named = [];
  [ctx.keep.userId, ctx.companyId, ctx.dup && ctx.dup.userId].forEach((u) => { if (typeof u === 'string' && u && named.indexOf(u) === -1) named.push(u); });
  for (const uid of named) {
    const ok = await prove(db, uid, ctx.proofLead, ctx.cache);
    if (ok === 'unreadable') { bump(plan.unreadable, name); continue; }
    if (ok !== true) continue;
    let after = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      let q = db.collection(name).where('leadId', '==', ctx.dupId).where(field, '==', uid).limit(PAGE);
      if (after) q = q.startAfter(after);
      const snap = await q.get();
      for (const d of snap.docs) {
        if (seen.has(d.ref.path)) continue;
        const row = d.data() || {};
        const v = M.leftoverVerdict(name, row, ctx.companyId);
        if (v.kind !== 'prove' || v.uid !== uid) continue;
        seen.add(d.ref.path);
        plan.items.push({ name, ref: d.ref, patch: M.repointPatch(row, ctx.keep.id, ctx.dupId, ctx.jobMap, name) });
      }
      if (snap.docs.length < PAGE) break;
      after = snap.docs[snap.docs.length - 1];
    }
  }
}

/**
 * Read-only. The rows that name `dupId` in the leftover collections, judged: which move to `keep`, which stay.
 * `keep` is the kept customer's lead ({ id, userId, companyId, ... }), `companyId` the company both leads belong to
 * (the caller has checked that), `jobMap` the jobs the merge copied (old job id -> new), `dup` (optional) the duplicate's
 * lead, whose owner is one of the creators looked up by name when a collection overflows. Never throws.
 */
async function scan(db, args) {
  const { keep, dupId, companyId } = args;
  const jobMap = args.jobMap || {};
  const plan = { items: [], left: {}, unreadable: {}, capped: [], unscanned: [] };
  const cache = new Map();
  const seen = new Set();   // paths of the rows already planned
  // The kept customer's tenant is `companyId` (both callers checked tenantOf(keep) === companyId before this): a customer with no companyId
  // of its own is the older card of an owner whose uid IS the company id, and the proof needs that company to read a rep's users record.
  const proofLead = Object.assign({}, keep, { companyId });
  for (const name of M.LEFTOVER_COLLECTIONS) {
    try {
      let after = null, full = false;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES) { plan.capped.push(name); full = true; break; }
        let q = db.collection(name).where('leadId', '==', dupId).limit(PAGE);
        if (after) q = q.startAfter(after);
        const snap = await q.get();
        for (const d of snap.docs) {
          const row = d.data() || {};
          const v = M.leftoverVerdict(name, row, companyId);
          if (v.kind === 'taken') continue;
          if (v.kind === 'prove') {
            const ok = await prove(db, v.uid, proofLead, cache);
            if (ok === true) { seen.add(d.ref.path); plan.items.push({ name, ref: d.ref, patch: M.repointPatch(row, keep.id, dupId, jobMap, name) }); continue; }
            if (ok === 'unreadable') { bump(plan.unreadable, name); continue; }
          }
          bump(plan.left, name);
        }
        if (snap.docs.length < PAGE) break;
        after = snap.docs[snap.docs.length - 1];
      }
      if (full) await byNamedCreators(db, plan, { keep, dup: args.dup, dupId, companyId, jobMap, proofLead, cache }, name, seen);
    } catch (e) {
      plan.unscanned.push(name);
      logger.warn('[customerMerge] leftover rows could not be read', { dupId, collection: name, err: String((e && e.message) || e).slice(0, 200) });
    }
  }
  return plan;
}

/** Write what scan() planned, in batches of PAGE; one row that cannot be written does not hold back its batch. Never throws. */
async function apply(db, plan) {
  const out = { repointed: {}, failed: {} };
  const items = (plan && plan.items) || [];
  for (let i = 0; i < items.length; i += PAGE) {
    const chunk = items.slice(i, i + PAGE);
    try {
      const batch = db.batch();
      chunk.forEach((it) => batch.update(it.ref, it.patch));
      await batch.commit();
      chunk.forEach((it) => bump(out.repointed, it.name));
    } catch (_) {
      for (const it of chunk) {
        try { await it.ref.update(it.patch); bump(out.repointed, it.name); }
        catch (e) { bump(out.failed, it.name); }
      }
    }
  }
  return out;
}

/** The counts the merge answers with and keeps on its trail row: collection names and numbers only. */
function summarize(plan, applied) {
  const repointed = {};
  if (applied) Object.keys(applied.repointed).forEach((k) => { repointed[k] = applied.repointed[k]; });
  else ((plan && plan.items) || []).forEach((it) => bump(repointed, it.name));
  const out = { repointed, left: Object.assign({}, plan && plan.left) };
  if (plan && Object.keys(plan.unreadable).length) out.unreadable = Object.assign({}, plan.unreadable);
  if (applied && Object.keys(applied.failed).length) out.failed = Object.assign({}, applied.failed);
  if (plan && plan.capped.length) out.capped = plan.capped.slice();
  if (plan && plan.unscanned.length) out.unscanned = plan.unscanned.slice();
  return out;
}

/** True when something is left for repairCompany to do (a failure, a cap, an unreadable record). */
function needsRepair(summary) {
  return !!(summary && (summary.unreadable || summary.failed || summary.capped || summary.unscanned));
}

/** The jobs a merge copied from `dupId` onto `keepId`: old job id -> the copied job's id (read from the kept customer's jobs). */
async function jobMapFor(db, keepId, dupId) {
  const map = {};
  const snap = await db.collection('leads').doc(keepId).collection('jobs').where('mergedFromLeadId', '==', dupId).limit(500).get();
  snap.docs.forEach((d) => { const from = (d.data() || {}).mergedFromJobId; if (typeof from === 'string' && from) map[from] = d.id; });
  return map;
}

const millis = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (v && typeof v.seconds === 'number' ? v.seconds * 1000 : 0));

/**
 * The repair for merges already made: every customer_merges row of `companyId` (written by the merge transaction, admin SDK only,
 * so it is the proof that the merge happened; `mergedInto` on a lead is only a claim) names a kept customer and a duplicate; the
 * rows still naming the duplicate are judged and moved exactly as a merge does. Oldest merge first, so a chain A -> B -> C is
 * settled in one run. `apply: false` (the default) writes nothing. Returns { pairs: [{ keepId, dupId, status, leftovers }], notes }.
 */
async function repairCompany(db, opts) {
  const companyId = opts && opts.companyId;
  const doApply = !!(opts && opts.apply === true);
  const out = { pairs: [], notes: [] };
  if (!PO.ID_RE.test(String(companyId || ''))) { out.notes.push('no usable company id'); return out; }
  // The whole trail, a page of ids at a time (an equality query lists by id and needs no index): a fixed first window of it would be the same
  // rows on every run. A page that cannot be read throws, so the run stops before it writes anything.
  const trail = [];
  let after = null, more = false;
  for (let page = 0; ; page++) {
    if (page >= TRAIL_MAX_PAGES) { more = true; break; }
    let q = db.collection('customer_merges').where('companyId', '==', companyId).limit(TRAIL_PAGE);
    if (after) q = q.startAfter(after);
    const snap = await q.get();
    snap.docs.forEach((d) => { trail.push(d.data() || {}); });
    if (snap.docs.length < TRAIL_PAGE) break;
    after = snap.docs[snap.docs.length - 1];
  }
  if (more) out.notes.push('more than ' + (TRAIL_PAGE * TRAIL_MAX_PAGES) + ' merges: the rest were not looked at');
  const rows = trail
    .filter((m) => String(m.companyId || '') === companyId && PO.ID_RE.test(String(m.keepId || '')) && PO.ID_RE.test(String(m.dupId || '')) && m.keepId !== m.dupId)
    .sort((a, b) => millis(a.at) - millis(b.at));
  for (const m of rows) {
    const pair = { keepId: m.keepId, dupId: m.dupId, status: '', leftovers: null };
    out.pairs.push(pair);
    const ks = await db.doc('leads/' + m.keepId).get();
    if (!ks.exists) { pair.status = 'kept customer is gone'; continue; }
    const keep = Object.assign({ id: m.keepId }, ks.data() || {});
    if (PO.tenantOf(keep) !== companyId) { pair.status = 'kept customer is in another company'; continue; }
    // The trail proves the merge HAPPENED, not that the duplicate is still merged away: the Trash drawer's restore clears deleted and keeps
    // mergedInto, and a restored duplicate is a live customer again whose new rows are its own. A duplicate that is gone entirely is fine.
    const ds = await db.doc('leads/' + m.dupId).get();
    const dup = ds.exists ? Object.assign({ id: m.dupId }, ds.data() || {}) : null;
    if (dup && (dup.deleted !== true || (dup.mergedInto && dup.mergedInto !== m.keepId))) { pair.status = 'duplicate was restored or merged into another customer, not touched'; continue; }
    const plan = await scan(db, { keep, dup, dupId: m.dupId, companyId, jobMap: await jobMapFor(db, m.keepId, m.dupId) });
    const applied = doApply ? await apply(db, plan) : null;
    pair.leftovers = summarize(plan, applied);
    pair.status = doApply ? 'checked and moved' : 'checked (dry run)';
  }
  return out;
}

module.exports = { PAGE, MAX_PAGES, UID_CHECKS, TRAIL_PAGE, TRAIL_MAX_PAGES, scan, apply, summarize, needsRepair, jobMapFor, repairCompany };

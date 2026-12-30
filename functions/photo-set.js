/**
 * photo-set.js: hands out photo numbers and holds every outside paper to the one shared set of its job
 * (J-128 C7, 2026-12-30). The rules of the numbers are in photo-numbers-logic.js.
 *
 *   onPhotoWritten()      a new, deleted, moved, shared or taken-back photo brings its customer's records up to date
 *                         (the trigger is photo-numbers.js).
 *   sync()                that work: one transaction on leads/{leadId}/photoSets/{jobId}, so two uploads at the same
 *                         moment can never get one number. It reads every photo on the customer and works from what is
 *                         true now, so a late, repeated or lost event does no harm.
 *   setOrder()            puts a job's shared numbers in the order somebody chose, only before anyone outside has seen them.
 *   shelf()               one job's shared photos, for a paper about to show some. Brings the records up to date first.
 *   stampReport()         a photo report's payload held to the shelf: only shared photos, their shared numbers, the
 *                         copies with no camera data, and a line saying which shared photos these are.
 *   recordPaper()         what a paper showed, in leads/{leadId}/photoPapers, so the customer page can say which papers
 *                         went out before the shared set changed. noteSent() adds who a link went to.
 *   forPortal()           the same sets for the customer's page.
 *
 * SWITCH: Firestore flag `photoNumbers` (feature_flags/_default or the company owner's own doc), OFF. Off = nothing is
 * numbered, read or refused, and every paper and page is what it was. Photos already on a customer get their numbers
 * the first time one of that customer's photos changes with the switch on, so scripts/backfill-photo-numbers.js is
 * run first, after its dry run is read.
 */
'use strict';

const { logger } = require('firebase-functions/v2');
const { FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const L = require('./photo-numbers-logic');
const { flagForUid } = require('./doc-evidence');
const { strippedUrl } = require('./customer-photo-url');
const { isStripped } = require('./photo-report-gallery');
const PO = require('./path-owner');

const FLAG = 'photoNumbers';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const TITLE = 'Selected project photos';

const setsOf = (db, leadId) => db.collection('leads').doc(leadId).collection('photoSets');
const setRef = (db, leadId, jobId) => setsOf(db, leadId).doc(jobId);
const jobsOf = (db, leadId) => db.collection('leads').doc(leadId).collection('jobs');
const byId = (snap) => Object.assign({}, ...snap.docs.map((d) => ({ [d.id]: d.data() || {} })));
/** Every job's record for one customer: { [jobId]: record }. */
const readSets = async (db, leadId) => byId(await setsOf(db, leadId).get());
const papersOf = (db, leadId) => db.collection('leads').doc(leadId).collection('photoPapers');

/** The switch, as set for everyone or for the owner of this customer's company (the same test as job-lock.js). */
async function isOn(deps, lead, strict) {
  const cid = String((lead && (lead.companyId || lead.userId)) || '');
  let owner = cid;
  if (cid && !cid.includes('/')) {
    const c = await deps.db.doc('companies/' + cid).get();
    owner = (c.exists && (c.data() || {}).ownerId) || cid;
  }
  return (deps.flag || flagForUid)(deps.db, owner, { flag: FLAG, strict: strict === true });
}

/** Photos on this customer that belong to the customer's company: the portal's own test (functions/portal.js _companyPhotos). */
function companyFilter(db, lead) {
  const team = new Map();
  return async (p) => {
    if (p.userId && p.userId === lead.userId) return true;
    if (p.companyId) return p.companyId === (lead.companyId || lead.userId);
    if (!p.userId) return false;
    if (!team.has(p.userId)) team.set(p.userId, await PO.pathUidInTenant(db, p.userId, lead));
    return team.get(p.userId);
  };
}

/**
 * Bring one customer's records up to date, one for each job that has photos.
 * opts.dry: work it out and write nothing. opts.order: { jobId, ids, by }, the first order of that job's shared numbers.
 * → { sets: { [jobId]: record }, changes: [{ jobId, ... }], photos, jobs: Map photo id → job id, why }
 */
async function sync(deps, leadId, lead, opts) {
  const { db } = deps, o = opts || {}, now = deps.now ? deps.now() : Date.now(), mine = companyFilter(db, lead), home = L.homeJob(lead);
  return db.runTransaction(async (tx) => {
    const [had, all, known] = await Promise.all([tx.get(setsOf(db, leadId)).then(byId), tx.get(db.collection('photos').where('leadId', '==', leadId)), tx.get(jobsOf(db, leadId)).then((x) => x.docs.map((d) => d.id))]);
    const photos = [], jobs = new Map(), piles = Object.assign({}, ...Object.keys(had).map((j) => ({ [j]: [] })));
    for (const d of all.docs) {
      const p = Object.assign({}, d.data(), { id: d.id });
      if (!(await mine(p))) continue;
      const j = L.jobOf(p, had, home, known);
      photos.push(p); jobs.set(p.id, j); (piles[j] = piles[j] || []).push(p);
    }
    const sets = {}, changes = [];
    let why = '';
    Object.keys(piles).forEach((jobId) => {
      const ref = setRef(db, leadId, jobId), out = L.plan(had[jobId] || null, piles[jobId], now), log = [];
      let set = out.set, changed = out.changed;
      if (out.changes.length) log.push({ v: set.v, at: now, changes: out.changes });
      if (o.order && o.order.jobId === jobId) {
        const put = L.reorder(set, o.order.ids, now);
        if (put.why) why = put.why;
        else { set = put.set; changed = true; log.push({ v: set.v, at: now, by: o.order.by || null, changes: put.changes }); }
      }
      sets[jobId] = set;
      out.changes.forEach((c) => changes.push(Object.assign({ jobId }, c)));
      if (!changed || o.dry) return;
      tx.set(ref, Object.assign({}, set, { companyId: lead.companyId || lead.userId || null, updatedAt: FieldValue.serverTimestamp() }));
      log.forEach((x) => tx.set(ref.collection('changes').doc('v' + x.v), x));
    });
    if (o.order && !piles[o.order.jobId]) why = 'changed';
    return { sets, changes, photos, jobs, why };
  });
}

/** Put one job's shared photos in the order somebody chose, 1, 2, 3. → '' when done, or 'off' | 'used' | 'changed' */
async function setOrder(deps, leadId, lead, order) {
  if (!(await isOn(deps, lead, true))) return 'off';
  return (await sync(deps, leadId, lead, { order })).why;
}

const leadOf = (p) => (p && typeof p.leadId === 'string' && ID_RE.test(p.leadId) ? p.leadId : '');
const jobOn = (p) => (p && typeof p.jobId === 'string' ? p.jobId : '');
/** The customers whose records this write could change. A caption, a phase or a new web copy changes none. */
function touched(before, after) {
  const a = leadOf(before), b = leadOf(after);
  if (a === b) return b && (L.isShared(before) !== L.isShared(after) || jobOn(before) !== jobOn(after)) ? [b] : [];
  return [a, b].filter(Boolean);
}

async function onPhotoWritten(deps, photoId, before, after) {
  const done = [];
  for (const leadId of touched(before, after)) {
    const ls = await deps.db.doc('leads/' + leadId).get(), lead = ls.exists ? (ls.data() || {}) : null;
    if (!lead || !(await isOn(deps, lead, true))) continue;     // strict: a switch that can't be read is tried again
    // A hundred photos landing together ask a hundred times, and the first few answers cover the rest.
    if (leadOf(after) === leadId) {
      const sets = await readSets(deps.db, leadId), row = ((sets[jobOn(after)] || {}).photos || {})[photoId];
      if (row && !row.gone && !!row.on === L.isShared(after)) continue;
    }
    await sync(deps, leadId, lead);
    done.push(leadId);
  }
  return done;
}

// ── what an outside paper or page may show ────────────────────────────
const signFor = (path) => getStorage().bucket().file(path).getSignedUrl({ action: 'read', expires: Date.now() + 60 * 60 * 1000 }).then((r) => r[0]);
/**
 * The address that may be printed: a copy the image pipeline made. A photo the homeowner sent has none; the portal
 * cleaned that file as it came in, and its stored link dies after a week, so it gets a fresh one. '' = nothing safe to
 * print yet. path is written by the portal alone (frozen in firestore.rules) and must still be this customer's folder.
 */
async function printUrl(deps, p, leadId) {
  if (isStripped(strippedUrl(p))) return strippedUrl(p);
  const mine = p.source === 'homeowner' && ID_RE.test(String(p.userId || '')) && new RegExp('^homeowner-uploads/' + p.userId + '/' + leadId + '/[^/\\\\]+$').test(String(p.path || '')) && !String(p.path).includes('..');
  return mine ? (deps.sign || signFor)(p.path).catch(() => '') : '';
}

/**
 * One job's shared photos. null while the switch is off.
 * pick: the job's id, or the photos a paper asks for ([{ id, url }]), and then it is the job those shared photos are on.
 * → { jobId, all: [shared numbers], total, v, orders, find({ id, url }) → { id, n, url } | null, signed, mixed }
 * signed: the printable addresses that are not a pipeline copy, which photo-report-gallery.js applyDetails would drop.
 * mixed: the photos asked for are on more than one job, so no one set covers them.
 */
async function shelf(deps, leadId, lead, pick) {
  if (!(await isOn(deps, lead))) return null;
  const { sets, photos, jobs } = await sync(deps, leadId, lead), ids = new Map(), urls = new Map(), signed = new Set();
  const on = photos.filter((p) => ((sets[jobs.get(p.id)].photos || {})[p.id] || {}).on);
  on.forEach((p) => { ids.set(p.id, p); [p.url].concat(Object.values(p.urls || {})).forEach((u) => { if (typeof u === 'string' && u) urls.set(u, p); }); });
  const known = (x) => (x && (ids.get(x.id) || urls.get(x.url))) || null;
  const asked = Array.isArray(pick) ? [...new Set(pick.map(known).filter(Boolean).map((p) => jobs.get(p.id)))] : [];
  const jobId = asked[0] || (typeof pick === 'string' && ID_RE.test(pick) ? pick : L.homeJob(lead)), set = sets[jobId] || {};
  const rows = new Map();
  for (const p of on) {
    if (jobs.get(p.id) !== jobId) continue;
    const it = { id: p.id, n: set.photos[p.id].s, url: await printUrl(deps, p, leadId), caption: L.caption(p) };
    if (it.url && !isStripped(it.url)) signed.add(it.url);
    rows.set(p.id, it);
  }
  const all = L.numbers(set);
  return { jobId, all, total: all.length, v: set.v || 0, orders: set.orders || 0, signed, mixed: asked.length > 1, find: (x) => { const p = known(x); return (p && rows.get(p.id)) || null; } };
}

const list = (v) => (Array.isArray(v) ? v : []);
/** One shared photo in place of whatever the browser sent, or null when it is not in the shared set or has no safe copy yet. */
function held(p, sh) {
  const hit = sh.find(p);
  if (!hit || !hit.url) return null;
  const out = Object.assign({}, p, { url: hit.url, n: hit.n });
  delete out.id;
  return out;
}

/**
 * A photo report's payload, held to the shared set. → { payload, nums, left: photos taken off it }.
 * nums is empty when nothing on it is shared, and the caller refuses to print.
 */
function stampReport(payload, sh) {
  let left = 0;
  const nums = [], sections = list(payload.sections).map((s) => {
    const asked = list(s && s.photos), photos = asked.map((p) => held(p, sh)).filter(Boolean).sort((a, b) => a.n - b.n);
    left += asked.length - photos.length;
    photos.forEach((p) => nums.push(p.n));
    return Object.assign({}, s, { photos });
  }).filter((s) => s.photos.length);
  const pairs = list(payload.pairs).map((p) => ({ p, before: held(p && p.before, sh), after: held(p && p.after, sh) })).filter((x) => x.before && x.after)
    .map((x) => Object.assign({}, x.p, { before: { url: x.before.url, n: x.before.n }, after: { url: x.after.url, n: x.after.n } }));
  pairs.forEach((p) => nums.push(p.before.n, p.after.n));
  const used = [...new Set(nums)].sort((a, b) => a - b), cover = payload.coverPhoto ? held({ url: payload.coverPhoto }, sh) : null;
  const count = String(sections.reduce((n, s) => n + s.photos.length, 0)), per = (id) => String((sections.find((s) => s.id === id) || { photos: [] }).photos.length);
  const recount = (rows, label) => list(rows).map((r) => (r && r.label === label ? Object.assign({}, r, { label: 'Photos here', value: count }) : r));
  const adjuster = payload.mode === 'adjuster';
  return {
    nums: used, left,
    payload: Object.assign({}, payload, {
      sections, pairs, coverPhoto: cover ? cover.url : null, coverCaption: cover ? payload.coverCaption : null,
      sharedSet: L.paperLine(used, sh.all),
      opts: Object.assign({}, payload.opts, { numbering: 'continuous', numberLabel: 'Photo' }),
      // Nothing on it may read as every photo there is.
      summary: Object.assign({}, payload.summary, { headline: TITLE }),
      coverSub: adjuster ? 'Selected photos of the property.' : payload.coverSub,
      projectMeta: recount(payload.projectMeta, 'Total Photos'), meta: recount(payload.meta, 'Photos'),
      stats: list(payload.stats).map((s) => ({ Before: 1, During: 1, After: 1, Other: 1 }[s && s.label] ? Object.assign({}, s, { value: per(s.label.toLowerCase()) }) : Object.assign({}, s, { value: count }))),
      toc: list(payload.toc).length ? sections.map((s) => ({ title: s.title, count: s.photos.length })) : [],
    }),
  };
}

const KINDS = { homeowner_report: 'Homeowner photo report', insurance_report: 'Insurance photo report', paid_packet: 'Paid-job packet', supplement_packet: 'Supplement packet' };

/**
 * Keep what a paper showed. path: the PDF's own file, which is how a link made from it later is matched. From here on
 * the job's shared numbers are fixed. → false when they were put in a new order while the paper was being made, and
 * then the paper shows numbers that mean other photos now and must not be handed over.
 */
async function recordPaper(deps, o) {
  const ref = setRef(deps.db, o.leadId, o.shelf.jobId);
  return deps.db.runTransaction(async (tx) => {
    const s = await tx.get(ref), d = (s.exists && s.data()) || {};
    if ((d.orders || 0) !== o.shelf.orders) return false;
    if (s.exists && !d.usedAt) tx.update(ref, { usedAt: FieldValue.serverTimestamp() });
    tx.set(papersOf(deps.db, o.leadId).doc(), {
      kind: o.kind, title: KINDS[o.kind] || 'Photos', jobId: o.shelf.jobId, v: o.shelf.v, set: o.shelf.all, nums: o.nums,
      path: o.path, by: o.uid, at: FieldValue.serverTimestamp(),
    });
    return true;
  });
}

/** A link to a filed paper was made, or emailed. Never in the way of the link itself. */
async function noteSent(deps, leadId, path, to) {
  try {
    const q = await papersOf(deps.db, leadId).where('path', '==', path).limit(1).get();
    if (!q.empty) await q.docs[0].ref.update({ linkMade: true, ...(to ? { emailedTo: FieldValue.arrayUnion(to) } : {}) });
  } catch (e) { logger.warn('[photoNumbers] could not note who has the paper', { leadId, err: e && e.message }); }
}

/** Was this filed photo report made with the shared numbers? One made before them can show photos that were never shared. */
async function isPaper(deps, leadId, path) {
  return !(await papersOf(deps.db, leadId).where('path', '==', path).limit(1).get()).empty;
}

/** A report link's own photo list as it may be shown now: a photo taken back since the link was made is off the page. */
async function trim(deps, leadId, gallery) {
  const sets = Object.values(await readSets(deps.db, leadId)), here = (it) => sets.some((x) => { const r = (x.photos || {})[it.id]; return r && r.on && r.s === it.n; });
  return Object.assign({}, gallery, { items: gallery.items.map((it) => (here(it) ? it : Object.assign({}, it, { off: true }))) });
}

/**
 * What a customer's page shows. null while the switch is off.
 * seen: a customer is looking, not us, and from then on the numbers on the page are fixed.
 * → { of(photoId) → { n, j } | null, jobs: [{ id, title }] }: the photos in the shared sets and nothing else, each with
 *   its number and its job's place in jobs, the current job first. If the records can't be read, the page still shows
 *   only photos in a shared set (j -1), with no numbers.
 */
async function forPortal(deps, leadId, lead, docs, opts) {
  if (!(await isOn(deps, lead).catch((e) => { logger.warn('[photoNumbers] switch not read', { leadId, err: e && e.message }); return false; }))) return null;
  const shared = docs.map((d) => ({ ...d.data(), id: d.id })).filter(L.isShared);
  try {
    let sets = await readSets(deps.db, leadId);
    const rowIn = (j, id) => { const r = (sets[j].photos || {})[id]; return r && r.on ? r : null; };
    // Shared a moment ago and not numbered yet.
    if (shared.some((p) => !Object.keys(sets).some((j) => rowIn(j, p.id)))) sets = (await sync(deps, leadId, lead)).sets;
    const shown = () => Object.keys(sets).filter((j) => L.numbers(sets[j]).length);
    const fresh = opts && opts.seen ? shown().filter((j) => !sets[j].usedAt) : [];
    if (fresh.length) {
      // Fixed first and read again after, so an order set at this same moment is either on the page or refused.
      await Promise.all(fresh.map((j) => setRef(deps.db, leadId, j).update({ usedAt: FieldValue.serverTimestamp() })));
      sets = await readSets(deps.db, leadId);
    }
    const home = L.homeJob(lead), order = shown().sort((a, b) => (b === home) - (a === home) || (a < b ? -1 : 1));
    const jobs = order.length < 2 ? order.map((id) => ({ id, title: '' })) : await Promise.all(order.map(async (id, i) => {
      const s = await jobsOf(deps.db, leadId).doc(id).get(), t = String((s.exists && (s.data() || {}).title) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      return { id, title: t || 'Project ' + (i + 1) };
    }));
    return { jobs, of: (id) => { const j = order.findIndex((x) => rowIn(x, id)); return j === -1 ? null : { n: rowIn(order[j], id).s, j }; } };
  } catch (e) {
    logger.warn('[photoNumbers] the customer page has no numbers this time', { leadId, err: e && e.message });
    const ids = new Set(shared.map((p) => p.id));
    return { jobs: [], of: (id) => (ids.has(id) ? { n: 0, j: -1 } : null) };
  }
}

module.exports = { FLAG, TITLE, caption: L.caption, isOn, sync, setOrder, touched, onPhotoWritten, shelf, stampReport, held, recordPaper, noteSent, isPaper, trim, forPortal, setRef, setsOf, readSets };

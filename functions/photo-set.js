/**
 * photo-set.js: hands out photo numbers and holds every outside paper to the one shared set
 * (J-128 C7, 2026-12-30). The rules of the numbers are in photo-numbers-logic.js.
 *
 *   onPhotoWritten()      a new, deleted, moved, shared or taken-back photo brings its customer's record up to date
 *                         (the trigger is photo-numbers.js).
 *   sync()                that work: one transaction on leads/{leadId}/photoSets/{leadId}, so two uploads at the same
 *                         moment can never get one number. It reads every photo on the customer and works from what is
 *                         true now, so a late, repeated or lost event does no harm.
 *   shelf()               the shared photos, for a paper or a page about to show some. Brings the record up to date first.
 *   stampReport()         a photo report's payload held to the shelf: only shared photos, their shared numbers, the
 *                         copies with no camera data, and a line saying which shared photos these are.
 *   recordPaper()         what a paper showed, in leads/{leadId}/photoPapers, so the customer page can say which papers
 *                         went out before the shared set changed. noteSent() adds who a link went to.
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

const setRef = (db, leadId) => db.doc(`leads/${leadId}/photoSets/${leadId}`);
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

/** Bring one customer's record up to date. dry: work it out and write nothing. → { set, changes, photos } */
async function sync(deps, leadId, lead, opts) {
  const { db } = deps, now = deps.now ? deps.now() : Date.now(), mine = companyFilter(db, lead), ref = setRef(db, leadId);
  return db.runTransaction(async (tx) => {
    const [snap, all] = await Promise.all([tx.get(ref), tx.get(db.collection('photos').where('leadId', '==', leadId))]);
    const photos = [];
    for (const d of all.docs) { const p = Object.assign({}, d.data(), { id: d.id }); if (await mine(p)) photos.push(p); }
    const out = L.plan(snap.exists ? snap.data() : null, photos, now);
    if (out.changed && !(opts && opts.dry)) {
      tx.set(ref, Object.assign({ companyId: lead.companyId || lead.userId || null, updatedAt: FieldValue.serverTimestamp() }, out.set));
      if (out.changes.length) tx.set(ref.collection('changes').doc('v' + out.set.v), { v: out.set.v, at: now, changes: out.changes });
    }
    return { set: out.set, changes: out.changes, photos };
  });
}

const leadOf = (p) => (p && typeof p.leadId === 'string' && ID_RE.test(p.leadId) ? p.leadId : '');
/** The customers whose record this write could change. A caption, a phase or a new web copy changes none. */
function touched(before, after) {
  const a = leadOf(before), b = leadOf(after);
  if (a === b) return b && L.isShared(before) !== L.isShared(after) ? [b] : [];
  return [a, b].filter(Boolean);
}

async function onPhotoWritten(deps, photoId, before, after) {
  const done = [];
  for (const leadId of touched(before, after)) {
    const ls = await deps.db.doc('leads/' + leadId).get(), lead = ls.exists ? (ls.data() || {}) : null;
    if (!lead || !(await isOn(deps, lead, true))) continue;     // strict: a switch that can't be read is tried again
    // A hundred photos landing together ask a hundred times, and the first few answers cover the rest.
    const s = await setRef(deps.db, leadId).get(), row = ((s.exists && s.data().photos) || {})[photoId];
    const here = leadOf(after) === leadId;
    if (row && here && !row.gone && !!row.on === L.isShared(after)) continue;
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
 * null while the switch is off. → { all: [shared numbers], total, v, find({ id, url }) → { id, n, url } | null, signed }
 * signed: the printable addresses that are not a pipeline copy, which photo-report-gallery.js applyDetails would drop.
 */
async function shelf(deps, leadId, lead) {
  if (!(await isOn(deps, lead))) return null;
  const { set, photos } = await sync(deps, leadId, lead), byId = new Map(), byUrl = new Map(), signed = new Set();
  for (const p of photos) {
    const row = set.photos[p.id];
    if (!row || !row.on) continue;
    const it = { id: p.id, n: row.s, url: await printUrl(deps, p, leadId) };
    if (it.url && !isStripped(it.url)) signed.add(it.url);
    byId.set(p.id, it);
    [p.url].concat(Object.values(p.urls || {})).forEach((u) => { if (typeof u === 'string' && u) byUrl.set(u, it); });
  }
  const all = L.numbers(set);
  return { all, total: all.length, v: set.v, signed, find: (x) => (x && (byId.get(x.id) || byUrl.get(x.url))) || null };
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

const KINDS = { homeowner_report: 'Homeowner photo report', insurance_report: 'Insurance photo report', paid_packet: 'Paid-job packet' };

/** Keep what a paper showed. path: the PDF's own file, which is how a link made from it later is matched. */
async function recordPaper(deps, o) {
  await papersOf(deps.db, o.leadId).add({
    kind: o.kind, title: KINDS[o.kind] || 'Photos', setOf: o.leadId, v: o.shelf.v, set: o.shelf.all, nums: o.nums,
    path: o.path, by: o.uid, at: FieldValue.serverTimestamp(),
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
  const s = await setRef(deps.db, leadId).get(), rows = (s.exists && s.data().photos) || {};
  return Object.assign({}, gallery, { items: gallery.items.map((it) => (rows[it.id] && rows[it.id].on ? it : Object.assign({}, it, { off: true }))) });
}

/** What a customer's page needs: number(photoId) → shared number or null, or null while the switch is off. */
async function forPortal(deps, leadId, lead, docs) {
  try {
    if (!(await isOn(deps, lead))) return null;
    const shared = docs.map((d) => ({ ...d.data(), id: d.id }));
    const s = await setRef(deps.db, leadId).get();
    let rows = (s.exists && s.data().photos) || {};
    // Shared a moment ago and not numbered yet.
    if (shared.some((p) => L.isShared(p) && !(rows[p.id] && rows[p.id].on))) rows = (await sync(deps, leadId, lead)).set.photos;
    return (id) => (rows[id] && rows[id].on ? rows[id].s : null);
  } catch (e) {
    logger.warn('[photoNumbers] the customer page has no numbers this time', { leadId, err: e && e.message });
    return null;
  }
}

module.exports = { FLAG, TITLE, isOn, sync, touched, onPhotoWritten, shelf, stampReport, held, recordPaper, noteSent, isPaper, trim, forPortal, setRef };

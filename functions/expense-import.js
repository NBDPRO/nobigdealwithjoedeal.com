'use strict';
/**
 * expense-import.js: expenseImport (flag bulkExpenseImport, J-085, 2026-12-27). Saves the rows the
 * owner approved in Expenses -> Import costs, all of them or none.
 *
 *   { action: 'commit', batchId, fileName, rows, confirm, take, expect: { count, netCents } }
 *   { action: 'list' }                 the company's last 20 imports
 *   { action: 'undo', batchId }        voids what that import saved
 *
 * The browser's preview is only a preview. commit runs the same rules (expense-import-logic.js) again on
 * the live ledger INSIDE the transaction that writes, so:
 *  - two people importing the same file at once, a double click or a retry after a timeout save one set;
 *  - if anything moved since the preview (a row is a duplicate now, or the count or total differs)
 *    nothing is saved and the new answers go back to the screen;
 *  - a row that still needs a job, payee or category can never be saved.
 * Saved rows are ordinary /expenses documents, the shape expenses.js createExpense writes.
 *
 * Undo VOIDS rows (deleted: true + an edit log line), the ledger's own convention for a voided cost. It
 * deletes nothing, and the same file can be imported again afterwards.
 *
 * Owner or company_admin only. expenseImports is server-only (no rule opens it to a browser).
 */
const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const Zone = require('./leaderboard-aggregate-logic');
const L = require('./expense-import-logic');

const FLAG_NAME = 'bulkExpenseImport';
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const BATCH_RE = /^[A-Za-z0-9_-]{16,64}$/;
const LEAD_FIELDS = ['name', 'firstName', 'lastName', 'address', 'customerId', 'activeJobId', 'leadCost', 'source', 'createdAt', 'deleted', 'isProspect', 'companyId', 'userId'];

const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const hash = (parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40);

// The sender's row, rebuilt field by field: nothing else it carries can reach the ledger. One character
// over a limit is kept so rowErrors() refuses the row instead of saving it cut short.
function cleanRow(x) {
  const r = x && typeof x === 'object' ? x : {};
  const out = { line: Number.isInteger(r.line) ? r.line : 0, job: s(r.job, 200), cents: r.cents, taxCents: r.taxCents == null ? 0 : r.taxCents,
    date: s(r.date, 10), category: s(r.category, 40), categoryText: s(r.categoryText, 60), costType: s(r.costType, 10), paidFrom: s(r.paidFrom, 40),
    entryType: s(r.entryType, 20), relatedRef: s(r.relatedRef, 80), flagged: s(r.flagged, 240), flipped: r.flipped === true };
  Object.keys(L.LIMIT).forEach((k) => { out[k] = s(r[k], L.LIMIT[k] + 1); });
  return out;
}

function toYmd(tz) {
  return (v) => {
    const ms = !v ? 0 : typeof v.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime()
      : typeof v.seconds === 'number' ? v.seconds * 1000 : new Date(v).getTime();
    return Number.isFinite(ms) && ms ? Zone.ymdInZone(ms, tz) : '';
  };
}

async function byOwner(db, name, companyId, fields) {
  const get = (f) => { const q = db.collection(name).where(f, '==', companyId); return (fields ? q.select(...fields) : q).get(); };
  const snaps = await Promise.all([get('companyId'), get('userId')]);
  const m = new Map();
  snaps.forEach((sn) => sn.docs.forEach((d) => m.set(d.id, d)));
  return [...m.values()];
}

async function companyZone(db, companyId) {
  const p = await db.doc('companyProfile/' + companyId).get();
  const d = (p.exists && p.data()) || {};
  return [d.timezone, d.timeZone].find((z) => typeof z === 'string' && z && Zone.validTimeZone(z)) || Zone.DEFAULT_TZ;
}

/** Every dependency is injected so the test drives it with a fake or the emulator. */
async function commit({ db, uid, companyId, creditsOn, data, stamp = () => FieldValue.serverTimestamp(), nowMs = Date.now() }) {
  const batchId = s(data.batchId, 80), expect = data.expect || {};
  if (!BATCH_RE.test(batchId)) throw new HttpsError('invalid-argument', 'This import has no id. Open the file again.');
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > L.MAX_ROWS) throw new HttpsError('invalid-argument', 'Send 1 to ' + L.MAX_ROWS + ' rows.');
  const rows = data.rows.map(cleanRow);
  if (new Set(rows.map((r) => r.line)).size !== rows.length) throw new HttpsError('invalid-argument', 'Two rows share a line number.');
  const take = new Set((Array.isArray(data.take) ? data.take : []).filter(Number.isInteger));
  if (!take.size) throw new HttpsError('invalid-argument', 'No rows were picked.');
  const confirm = {};
  Object.keys(data.confirm && typeof data.confirm === 'object' ? data.confirm : {}).forEach((k) => { if (Array.isArray(data.confirm[k])) confirm[k] = data.confirm[k].slice(0, 10).map((c) => s(c, 10)); });

  const tz = await companyZone(db, companyId), ymd = toYmd(tz);
  const leads = (await byOwner(db, 'leads', companyId, LEAD_FIELDS))
    // A lead filed under another company never matches, even one this login once owned.
    .filter((d) => { const l = d.data(); return l.companyId ? l.companyId === companyId : l.userId === companyId; })
    .map((d) => L.leadRow(d.id, d.data(), ymd));
  // The months the file touches, plus the days a bank can post late.
  const days = rows.map((r) => r.date).filter((d) => L.parseDate(d) === d).sort();
  if (!days.length) throw new HttpsError('invalid-argument', 'No row has a usable date.');
  const from = new Date(Zone.dayStartMs(days[0].slice(0, 7) + '-01', tz) - (L.NEAR_DAYS + 1) * 86400000);
  const to = new Date(Zone.dayStartMs(days[days.length - 1].slice(0, 7) + '-28', tz) + (L.NEAR_DAYS + 5) * 86400000);

  const expenses = db.collection('expenses'), batchRef = db.collection('expenseImports').doc(companyId + '_' + batchId);
  const refId = (ref) => 'imp_' + hash([companyId, 'ref', L.refKey(ref)]);
  const rowId = (r) => 'imp_' + hash([companyId, 'row', r.entryType, L.vendorKey(r.vendor), r.date, L.total(r), r.paidFrom]);

  return db.runTransaction(async (tx) => {
    const prior = await tx.get(batchRef);
    if (prior.exists) { const p = prior.data(); return { saved: true, replay: true, batchId, count: p.count, netCents: p.netCents, undone: p.status === 'undone' }; }

    const windowOf = (f) => tx.get(expenses.where(f, '==', companyId).where('date', '>=', from).where('date', '<=', to).orderBy('date', 'desc'));
    const found = new Map();
    for (const sn of [await windowOf('companyId'), await windowOf('userId')]) sn.docs.forEach((d) => { const e = d.data(); if (!e.companyId || e.companyId === companyId) found.set(d.id, e); });
    // Saved rows this file names directly: by bank reference or its own row id (whatever date an edit gave them
    // since: J-094), or by related id.
    const known = {}, named = [];
    rows.forEach((r) => { named.push(r.ref ? refId(r.ref) : rowId(r)); if (r.relatedRef) named.push(refId(r.relatedRef)); if (r.relatedExpenseId && !r.relatedExpenseId.includes('/')) named.push(r.relatedExpenseId); });
    const ids = [...new Set(named)];
    if (ids.length) (await tx.getAll(...ids.map((id) => expenses.doc(id)))).forEach((d) => { if (d.exists && d.data().companyId === companyId) { known[d.id] = d.data(); found.set(d.id, d.data()); } });

    const ledger = [...found].map(([id, e]) => L.ledgerRow(id, e, ymd));
    const results = L.classify(rows, { leads, ledger, creditsOn, confirm, relatedKnown: (id) => !!known[id] && known[id].deleted !== true });
    const t = L.totals(rows, results, (line) => take.has(line));
    if (t.ready !== take.size || t.ready !== expect.count || t.netCents !== expect.netCents) {
      return { saved: false, changed: true, count: t.ready, netCents: t.netCents, rows: results.map((o) => ({ line: o.line, status: o.status, reasons: o.reasons, notes: o.notes, final: o.final, ask: o.ask })) };
    }

    // A row's id is worked out from the row, so the same row lands on the same document. A row with a bank
    // reference uses only that. A row the owner said to import anyway gets its own id from this import.
    const picks = [];
    rows.forEach((r, i) => { if (take.has(r.line)) picks.push({ r, o: results[i], id: r.ref ? refId(r.ref)
      : results[i].confirmed ? 'imp_' + hash([companyId, 'row', r.entryType, L.vendorKey(r.vendor), r.date, L.total(r), r.paidFrom, batchId, r.line]) : rowId(r) }); });
    const had = await tx.getAll(...picks.map((p) => expenses.doc(p.id)));
    picks.forEach((p, i) => {
      const old = had[i].exists ? had[i].data() : null;
      if (old && old.deleted !== true) p.id = 'imp_' + hash([companyId, 'row', batchId, p.r.line]); // the saved one was edited since; this is another cost
      else if (old) p.log = Array.isArray(old.editLog) ? old.editLog : [];
    });
    if (new Set(picks.map((p) => p.id)).size !== picks.length) throw new HttpsError('internal', 'Two rows would be saved as one. Nothing was saved.');
    const idByRef = {};
    picks.forEach((p) => { if (p.r.ref) idByRef[L.refKey(p.r.ref)] = p.id; });

    picks.forEach(({ r, o, id, log }) => {
      const doc = {
        userId: uid, companyId, leadId: o.lead ? o.lead.id : null, jobId: o.lead ? o.lead.jobId : null,
        category: r.category, costType: o.costType, supplier: r.vendor, amountCents: r.cents, taxCents: r.taxCents, currency: 'USD',
        date: Timestamp.fromMillis(Zone.dayStartMs(r.date, tz)), note: r.note, receiptStoragePath: null, receiptDocRef: null,
        miles: null, mileageRateCents: null, marketingSource: null, source: 'import', ocrConfidence: null, needsReview: false,
        importBatchId: batchId, importLine: r.line, createdAt: stamp(), createdBy: uid, updatedAt: stamp(),
      };
      if (r.paidFrom) doc.paidFrom = r.paidFrom;
      if (r.receiptUrl) doc.receiptUrl = r.receiptUrl;
      if (r.ref) doc.externalRef = r.ref;
      if (o.forced) doc.reviewState = 'overhead'; // the receipt sorter's word for "no job, not a job cost"
      if (o.confirmed) doc.importConfirmed = true;
      if (log) doc.editLog = log.concat([{ at: nowMs, by: uid, what: 'imported-again', source: 'expense-import', note: 'Imported again after an undo' }]).slice(-25);
      if (r.entryType !== 'cost') {
        doc.entryType = r.entryType;
        const k = r.relatedRef && L.refKey(r.relatedRef);
        const target = r.relatedExpenseId || (k && (idByRef[k] || (known[refId(r.relatedRef)] && known[refId(r.relatedRef)].deleted !== true ? refId(r.relatedRef) : ''))) || '';
        if (target && target !== id) doc.relatedExpenseId = target;
        else if (r.relatedRef) doc.needsReview = true;
        if (r.creditRef) doc.creditRef = r.creditRef;
        if (r.reason) doc.reason = r.reason;
      }
      tx.set(expenses.doc(id), doc);
    });
    tx.create(batchRef, {
      companyId, userId: uid, batchId, fileName: s(data.fileName, 120), status: 'done', count: t.ready, netCents: t.netCents,
      jobCents: t.jobCents, overheadCents: t.overheadCents, creditCents: t.creditCents, fileRows: rows.length,
      confirmedLines: picks.filter((p) => p.o.confirmed).map((p) => p.r.line), expenseIds: picks.map((p) => p.id), createdAt: stamp(),
    });
    return { saved: true, batchId, count: t.ready, netCents: t.netCents };
  });
}

async function list({ db, companyId }) {
  const snap = await db.collection('expenseImports').where('companyId', '==', companyId).get();
  return { imports: snap.docs.map((d) => d.data()).map((b) => ({ batchId: b.batchId, fileName: b.fileName, status: b.status, count: b.count, netCents: b.netCents,
    atMs: b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0 })).sort((a, b) => b.atMs - a.atMs).slice(0, 20) };
}

async function undo({ db, uid, companyId, data, stamp = () => FieldValue.serverTimestamp(), nowMs = Date.now() }) {
  const batchId = s(data.batchId, 80);
  if (!BATCH_RE.test(batchId)) throw new HttpsError('invalid-argument', 'Which import?');
  const ref = db.collection('expenseImports').doc(companyId + '_' + batchId);
  return db.runTransaction(async (tx) => {
    const b = await tx.get(ref);
    if (!b.exists || b.data().companyId !== companyId) throw new HttpsError('not-found', 'That import was not found.');
    if (b.data().status === 'undone') return { undone: true, replay: true, count: b.data().voided || 0 };
    const docs = await tx.getAll(...b.data().expenseIds.map((id) => db.collection('expenses').doc(id)));
    // Only what this import saved and nobody has voided since. A row deleted by hand is simply gone.
    const mine = docs.filter((d) => d.exists && d.data().companyId === companyId && d.data().importBatchId === batchId && d.data().deleted !== true);
    mine.forEach((d) => tx.update(d.ref, { deleted: true, deletedAt: stamp(), updatedAt: stamp(),
      editLog: (Array.isArray(d.data().editLog) ? d.data().editLog : []).concat([{ at: nowMs, by: uid, what: 'void', source: 'expense-import', note: 'The import was undone' }]).slice(-25) }));
    tx.update(ref, { status: 'undone', voided: mine.length, undoneBy: uid, undoneAt: stamp() });
    return { undone: true, count: mine.length };
  });
}

exports.expenseImport = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 120, memory: '512MiB' },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'expenseImport', 30, 60_000);
    const claims = request.auth.token || {}, companyId = String(claims.companyId || uid);
    // The owner of a solo account has no role claim; on a team only the owner and a company_admin see every cost.
    if (companyId !== uid && claims.role !== 'company_admin') throw new HttpsError('permission-denied', 'Only the owner or an admin can import costs.');
    const db = getFirestore(), flag = require('./doc-evidence').flagForUid;
    if (!(await flag(db, uid, { flag: FLAG_NAME }))) throw new HttpsError('failed-precondition', 'This import is not turned on yet.');
    const data = request.data && typeof request.data === 'object' ? request.data : {};
    const args = { db, uid, companyId, data };
    let out;
    if (data.action === 'commit') out = await commit(Object.assign(args, { creditsOn: await flag(db, uid, { flag: 'costCredits' }) }));
    else if (data.action === 'undo') out = await undo(args);
    else if (data.action === 'list') out = await list(args);
    else throw new HttpsError('invalid-argument', 'Unknown action');
    // Counts only: no payee, amount or customer in a log line.
    if (data.action !== 'list') logger.info('expense_import', { action: data.action, companyId, saved: out.saved === true, changed: out.changed === true, replay: out.replay === true, count: out.count || 0 });
    return out;
  }
);
exports._test = { commit, undo, list, cleanRow, FLAG_NAME };

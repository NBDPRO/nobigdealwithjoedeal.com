'use strict';
/**
 * year-end-package.js: yearEndPackage (flag cpaYearEndPackage, J-086, 2026-12-27). One spreadsheet for the
 * company's CPA: income, costs by tax line, job profit, totals paid to each sub, Stripe fees and what is
 * still missing.
 *
 *   { year } -> { filename, base64, summary }
 *
 * It reads and builds. It writes nothing, stores no copy and sends nothing to anyone: the file goes back to
 * the owner's own browser. Figures and sheets: year-end-package-logic.js.
 *
 * THE OWNER ONLY, and only their own company. A company_admin, manager, rep, viewer or platform admin is
 * refused: this one file holds every cost, margin and payee. The owner is companies/{id}.ownerId (else the
 * login the company is keyed by), read here and never taken from the request; a read that fails refuses.
 *
 * Customers, invoices, costs, subs and suppliers must all be read or there is no file. Stripe, ad spend and
 * the import list may fail: the file then says "could not be read", never $0.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS, SUBORDINATE_ROLES, assertCallerAccountEnabled } = require('./handlers/_shared');
const { ownerUidFor } = require('./alert-recipients');
const { companySlug } = require('./tenant-ops-logic');
const { buildXlsx } = require('./xlsx-lite');
const Zone = require('./leaderboard-aggregate-logic');
const L = require('./year-end-package-logic');

const FLAG_NAME = 'cpaYearEndPackage';
const FIRST_YEAR = 2020;

// The company's rows under either owner field, de-duplicated. A row filed under ANOTHER company never
// comes in, even one this login once made there.
async function rowsOf(db, name, companyId, fields) {
  const snaps = await Promise.all(fields.map((f) => db.collection(name).where(f, '==', companyId).get()));
  const m = new Map();
  snaps.forEach((s) => s.docs.forEach((d) => { const v = d.data(); if (!v.companyId || v.companyId === companyId) m.set(d.id, Object.assign({}, v, { id: d.id })); }));
  return [...m.values()];
}

async function gather({ db, companyId, year, nowMs, warn }) {
  const soft = (what, p) => p.catch((e) => { warn('year_end_package_read_failed', { what, code: (e && e.code) || '' }); return null; });
  const profSnap = await db.doc('companyProfile/' + companyId).get();
  const prof = (profSnap.exists && profSnap.data()) || {}, brand = prof.brand || {};
  const tz = [prof.timezone, prof.timeZone].find((z) => typeof z === 'string' && z && Zone.validTimeZone(z)) || Zone.DEFAULT_TZ;
  const from = Zone.dayStartMs(year + '-01-01', tz), to = Zone.dayStartMs((year + 1) + '-01-01', tz);
  const [co, leads, invoices, expenses, subs, suppliers, stripe, spendMonths, imports] = await Promise.all([
    db.doc('companies/' + companyId).get(),
    rowsOf(db, 'leads', companyId, ['companyId', 'userId']),
    rowsOf(db, 'invoices', companyId, ['companyId', 'createdBy']),
    rowsOf(db, 'expenses', companyId, ['companyId', 'userId']),
    db.collection('companies/' + companyId + '/subs').get().then((s) => s.docs.map((d) => Object.assign({}, d.data(), { id: d.id }))),
    rowsOf(db, 'suppliers', companyId, ['companyId', 'userId']),
    soft('stripe', db.collection('stripeLedger').where('companyId', '==', companyId).where('atMs', '>=', from).where('atMs', '<', to).orderBy('atMs', 'desc').get().then((s) => s.docs.map((d) => d.data()))),
    soft('spend', db.doc('companies/' + companyId + '/owner_numbers/lead_spend').get().then((s) => (s.exists && (s.data() || {}).months) || {})),
    soft('imports', db.collection('expenseImports').where('companyId', '==', companyId).get().then((s) => s.docs.map((d) => d.data()).map((b) => ({
      fileName: b.fileName, day: L.dayOf(b.createdAt, tz), netCents: b.netCents || 0, count: b.count || 0, undone: b.status === 'undone' })).sort((a, b) => (a.day < b.day ? -1 : 1)))),
  ]);
  const c = (co.exists && co.data()) || {};
  return { company: { name: brand.displayName || prof.companyName || c.name || '', legalName: brand.legalName || '' }, year, nowMs, tz, leads, invoices, expenses, subs, suppliers, stripe, spendMonths, imports };
}

/** Every dependency is injected so the test drives it with a fake. */
async function make({ db, companyId, year, nowMs = Date.now(), warn = () => {} }) {
  const d = L.build(await gather({ db, companyId, year, nowMs, warn }));
  const file = buildXlsx(L.sheets(d), new Date(nowMs));
  const slug = companySlug(d.company.name || d.company.legalName, 'company');
  return { filename: slug + '-year-end-' + year + '-made-' + d.today + '.xlsx', base64: file.toString('base64'), summary: L.summary(d) };
}

exports.yearEndPackage = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 180, memory: '1GiB' },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'yearEndPackage', 6, 60_000);
    const claims = request.auth.token || {}, companyId = String(claims.companyId || uid);
    const refuse = () => new HttpsError('permission-denied', 'Only the company owner can make this file.');
    // An invited login with a role and no company is nobody's owner.
    if (!claims.companyId && SUBORDINATE_ROLES.has(String(claims.role || '').trim().toLowerCase())) throw refuse();
    if ((await ownerUidFor(companyId)) !== uid) throw refuse();
    await assertCallerAccountEnabled(uid);
    const db = getFirestore(), nowMs = Date.now();
    if (!(await require('./doc-evidence').flagForUid(db, uid, { flag: FLAG_NAME }))) throw new HttpsError('failed-precondition', 'The year-end package is not turned on yet.');
    const year = (request.data || {}).year;
    if (!Number.isInteger(year) || year < FIRST_YEAR || year > new Date(nowMs).getUTCFullYear()) throw new HttpsError('invalid-argument', 'Pick a year.');
    let out;
    try { out = await make({ db, companyId, year, nowMs, warn: (m, x) => logger.warn(m, x) }); } catch (e) {
      logger.error('year_end_package_failed', { companyId, code: (e && e.code) || '', err: String((e && e.message) || e).slice(0, 200) });
      throw new HttpsError('unavailable', 'Something could not be read, so no file was made. Try again in a minute.');
    }
    // Counts only: no name and no amount in a log line.
    logger.info('year_end_package', { companyId, year, costs: out.summary.costs, jobs: out.summary.jobs, subs: out.summary.subs, gaps: out.summary.gaps.length, unread: out.summary.unread.length });
    return out;
  }
);
exports._test = { make, gather, FLAG_NAME };

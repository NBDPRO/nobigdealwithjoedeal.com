'use strict';
/**
 * job-commissions.js: jobCommissions (flag jobCommissions, off; 2026-12-29). Commissions on a finished job.
 *
 *   the owner only:
 *     { action: 'people' }                                   the team, and each person's plan
 *     { action: 'plan', uid, plan | null }                   set or take off a plan (new approvals only)
 *     { action: 'job', leadId }                              the job's profit sheet, and what was approved on it
 *     { action: 'approve', leadId, people: [{ uid, shareBp }], sig }
 *     { action: 'paid', leadId, lineId, paid }               a note that it was paid. No money moves.
 *     { action: 'statement', month }                         everybody's lines for a month
 *   anybody on the team:
 *     { action: 'mine', month }                              their own lines and nothing else
 *
 * Rules: job-commissions-logic.js. The records are companies/{id}/commission_plans/{uid} and commission_jobs/{leadId}.
 * No client rule names either, so no browser can read or write one: a rep gets repLines() and only that. The owner is
 * companies/{id}.ownerId (else the login the company is keyed by), read here and never taken from the request.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS, SUBORDINATE_ROLES, assertCallerAccountEnabled } = require('./handlers/_shared');
const { wrapCallable } = require('./tenant-guard');
const { ownerUidFor } = require('./alert-recipients');
const { minimalLead } = require('./agent-mcp-logic');
const Zone = require('./leaderboard-aggregate-logic');
const L = require('./job-commissions-logic');
const { withPayOwed } = require('./crew-pay-owed');

const FLAG_NAME = 'jobCommissions';
const OWNER_ONLY = 'Only the company owner can open this.';
const MONTH = /^\d{4}-\d{2}$/;
const rows = (s) => (s.docs || []).map((d) => Object.assign({}, d.data(), { id: d.id }));

/** Everything the profit sheet reads for one customer, through get (a transaction's, or a plain read). Another company's rows never come in. */
async function gather(db, get, companyId, leadId, nowMs) {
  const leadRef = db.collection('leads').doc(leadId), ls = await get(leadRef), lead = ls.exists ? ls.data() || {} : null;
  if (!lead || lead.deleted === true || (lead.companyId || lead.userId) !== companyId) throw new HttpsError('not-found', 'That customer is not here any more.');
  const of = async (name, field, who) => rows(await get(db.collection(name).where(field, '==', leadId))).filter((r) => (r.companyId ? r.companyId === companyId : [companyId, lead.userId].includes(r[who])));
  const jobs = rows(await get(leadRef.collection('jobs')));
  const estimates = await of('estimates', 'leadId', 'userId'), invoices = await of('invoices', 'leadId', 'createdBy');
  // Pay still owed to the crew comes off the profit too (crew-pay-owed.js), so nobody is paid a share of money the crew is due.
  const costs = await withPayOwed({ db, get, companyId, leadId, expenses: (await of('expenses', 'leadId', 'userId')).filter((e) => e.deleted !== true), jobsByLead: () => ({ [leadId]: jobs }) }), supplements = await of('supplements', 'leadId', 'userId');
  const ledger = rows(await get(db.collection('stripeLedger').where('companyId', '==', companyId).where('match.leadId', '==', leadId)));
  const name = String(minimalLead(Object.assign({ id: leadId }, lead)).name || String(lead.address || '').split(',')[0] || 'Customer').replace(/\s+/g, ' ').trim().slice(0, 80);
  return { name, sheet: L.sheetOf({ leadId, lead, companyId, jobs, estimates, invoices, supplements, costs, ledger, nowMs }) };
}

/** Every dependency is passed in, so the test runs this file itself. */
async function run({ db, uid, companyId, isOwner, data, nowMs = Date.now() }) {
  const d = data || {}, action = String(d.action || ''), co = db.collection('companies').doc(companyId);
  const plansCol = co.collection('commission_plans'), jobsCol = co.collection('commission_jobs'), month = MONTH.test(String(d.month || '')) ? d.month : '';
  const plain = (r) => r.get();

  if (action === 'mine') return L.repLines(rows(await jobsCol.where('uids', 'array-contains', uid).get()), uid, month);
  if (!isOwner) throw new HttpsError('permission-denied', OWNER_ONLY);

  const team = async () => {
    const list = rows(await co.collection('members').get()).filter((m) => m.uid && m.status !== 'invited' && m.role !== 'viewer').map((m) => ({ uid: String(m.uid), name: String(m.name || m.displayName || m.email || 'Teammate').slice(0, 80) }));
    if (!list.some((m) => m.uid === uid)) list.unshift({ uid, name: 'You' });
    return list;
  };
  const leadId = String(d.leadId || '');
  if (['job', 'approve', 'paid'].includes(action) && !L.ID.test(leadId)) throw new HttpsError('invalid-argument', 'Pick a job first.');

  if (action === 'people') {
    const [people, plans, canvassers] = [await team(), rows(await plansCol.get()), rows(await db.collection('canvassers').where('companyId', '==', companyId).get())];
    // Somebody who already earns a canvasser's share of money collected would be paid twice on one job: say so.
    return { people: people.map((p) => { const x = plans.find((y) => y.id === p.uid), c = canvassers.find((y) => y.uid === p.uid && y.active !== false && Number(y.pct) > 0);
      return Object.assign(p, { plan: x ? { basis: x.basis, bp: x.bp, flatCents: x.flatCents } : null, canvasser: !!c }); }) };
  }
  if (action === 'plan') {
    const who = String(d.uid || '');
    if (!(await team()).some((m) => m.uid === who)) throw new HttpsError('failed-precondition', 'That person is not on your team.');
    if (d.plan === null) { await plansCol.doc(who).delete(); return { ok: true }; }
    await plansCol.doc(who).set(Object.assign(L.cleanPlan(d.plan), { updatedAt: new Date(nowMs), updatedBy: uid }));
    return { ok: true };
  }
  if (action === 'job') {
    const [g, rec] = [await gather(db, plain, companyId, leadId, nowMs), await jobsCol.doc(leadId).get()];
    return { leadId, name: g.name, sheet: g.sheet, approved: L.ownerJob(rec.exists ? rec.data() : null, g.sheet) };
  }
  if (action === 'approve') {
    const members = await team(), prof = await db.collection('companyProfile').doc(companyId).get(), p = (prof.exists && prof.data()) || {};
    const tz = [p.timezone, p.timeZone].find((z) => typeof z === 'string' && z && Zone.validTimeZone(z)) || Zone.DEFAULT_TZ;
    const picks = (Array.isArray(d.people) ? d.people : []).slice(0, 3).map((x) => { const m = members.find((y) => y.uid === String((x && x.uid) || '')); if (!m) throw new L.Refusal('Pick somebody on your team.'); return { uid: m.uid, name: m.name, shareBp: x.shareBp }; });
    return db.runTransaction(async (tx) => {
      const g = await gather(db, (r) => tx.get(r), companyId, leadId, nowMs), was = await tx.get(jobsCol.doc(leadId)), plans = {};
      for (const m of picks) { const s = await tx.get(plansCol.doc(m.uid)); if (s.exists) { const v = s.data(); plans[m.uid] = { basis: v.basis, bp: v.bp, flatCents: v.flatCents }; } }
      const rec = L.approve(was.exists ? was.data() : null, picks, plans, g.sheet, { sig: String(d.sig || ''), leadId, job: g.name, month: Zone.ymdInZone(nowMs, tz).slice(0, 7), nowMs, by: uid });
      tx.set(jobsCol.doc(leadId), rec);
      return { leadId, name: g.name, sheet: g.sheet, approved: L.ownerJob(rec, g.sheet) };
    });
  }
  if (action === 'paid') {
    return db.runTransaction(async (tx) => {
      const s = await tx.get(jobsCol.doc(leadId)), rec = L.markPaid(s.exists ? s.data() : null, String(d.lineId || ''), d.paid === true, { nowMs, by: uid });
      tx.set(jobsCol.doc(leadId), rec);
      return { ok: true };
    });
  }
  if (action === 'statement') {
    const recs = rows(await jobsCol.get()), months = [...new Set(recs.flatMap((r) => (r.lines || []).map((l) => l.month)))].sort().reverse(), pick = months.includes(month) ? month : months[0] || '';
    const mine = recs.filter((r) => (r.lines || []).some((l) => l.month === pick)), out = [];
    // Each job of the month is worked out again from today's records, so a cost added since shows. One that can't be read says so.
    for (let i = 0; i < mine.length; i += 10) {
      out.push(...await Promise.all(mine.slice(i, i + 10).map((r) => gather(db, plain, companyId, r.leadId, nowMs).then((g) => L.ownerJob(r, g.sheet), () => L.ownerJob(r, null)))));
    }
    return { months, month: pick, jobs: out.map((j) => Object.assign(j, { lines: j.lines.filter((l) => l.month === pick) })) };
  }
  throw new HttpsError('invalid-argument', 'Nothing to do.');
}

exports.jobCommissions = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 60, memory: '512MiB' },
  wrapCallable(async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'jobCommissions', 40, 60_000);
    const claims = request.auth.token || {}, companyId = String(claims.companyId || uid), action = String((request.data || {}).action || '');
    // An invited login with a role and no company is nobody's owner.
    const stray = !claims.companyId && SUBORDINATE_ROLES.has(String(claims.role || '').trim().toLowerCase());
    await assertCallerAccountEnabled(uid);
    const db = getFirestore();
    if (!(await require('./doc-evidence').flagForUid(db, uid, { flag: FLAG_NAME }))) throw new HttpsError('failed-precondition', 'Commissions are not turned on yet.');
    const isOwner = action !== 'mine' && !stray && (await ownerUidFor(companyId)) === uid;
    try {
      const out = await run({ db, uid, companyId, isOwner, data: request.data });
      if (action === 'approve' || action === 'paid' || action === 'plan') logger.info('job_commissions', { action, companyId });   // no name, no amount
      return out;
    } catch (e) {
      if (e instanceof L.Refusal) throw new HttpsError('failed-precondition', e.message);
      if (e instanceof HttpsError) throw e;
      logger.error('job_commissions_failed', { action, code: (e && e.code) || '', err: String((e && e.message) || e).slice(0, 200) });
      throw new HttpsError('unavailable', 'Something could not be read. Nothing was changed. Try again in a minute.');
    }
  })
);
exports._test = { run, FLAG_NAME };

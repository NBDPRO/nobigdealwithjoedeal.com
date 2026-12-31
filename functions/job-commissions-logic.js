'use strict';
/**
 * job-commissions-logic.js: commissions on a finished job (flag jobCommissions, off; 2026-12-29). Pure rules; the
 * reads and writes are job-commissions.js. The canvasser share of money collected (canvasser-logic.js) is a
 * different thing and is not touched.
 *
 * ONE set of figures: the Job Profit sheet. job-stack-logic.js and job-statement.js here are byte-identical copies of
 * the browser's, run on what the server reads itself (tests/job-commissions-2026-12-29.test.js compares the two).
 *
 * What a person earns on a job, in whole cents:
 *   contract  their percent of the money collected, up to the approved total, sales tax out
 *   profit    their percent of what is left: money collected less every cost and card fee on the sheet, sales tax out
 *   flat      their amount, once the approved total is collected in full
 * then their share when two people split the job. Nothing is ever below zero, and nothing is taken back.
 *
 * Nothing exists until the owner approves the job's sheet, and a sheet can be approved only when the job is finished
 * and no cost is missing. The figures are kept with the approval. When the job's money or costs move later the job
 * says so and the lines stay as they are. Approving it again adds what is owed on top of what was already PAID (or
 * nothing); a paid line is never changed. "Paid" is a note the owner makes: no money moves here.
 *
 * WHAT A REP SEES (repLines): their own lines with an amount on them. Never a cost, a margin, a profit, the other
 * person on the job, that a job changed, or that a job earned nothing. A percent of profit is shown with no rate and
 * no share, because either one next to the amount would give the profit away.
 */
const CER = require('./customer-estimate-rows');
const IFE = require('./invoice-from-estimate');
const SI = require('./supplement-invoice');
const Audit = require('./job-cost-audit-logic');
const AM = require('./agent-mcp-logic');
const SR = require('./stage-roles');
const Owed = require('./invoice-owed');
const JS = require('./job-statement');
const Stack = require('./job-stack-logic');
const { shadowedExternalIds } = require('./monday-money-logic');

const BASES = ['profit', 'contract', 'flat'];
const MAX_BP = 5000, MAX_FLAT_CENTS = 5000000;
const LABEL = { profit: 'Share of job profit', contract: 'Percent of the contract', flat: 'Flat amount' };
const ID = /^[A-Za-z0-9_-]{1,128}$/;

class Refusal extends Error {}
const refuse = (m) => { throw new Refusal(m); };
const cents = (v) => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : 0; };
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : new Date(v || 0).getTime() || 0);

/** A plan as the owner typed it → what is kept. Shares are hundredths of a percent, money is cents. */
function cleanPlan(p) {
  const d = p || {}, basis = String(d.basis || '');
  if (!BASES.includes(basis)) refuse('Pick how this person is paid.');
  if (basis === 'flat') {
    if (!Number.isInteger(d.flatCents) || d.flatCents <= 0 || d.flatCents > MAX_FLAT_CENTS) refuse('Type the flat amount.');
    return { basis, bp: null, flatCents: d.flatCents };
  }
  if (!Number.isInteger(d.bp) || d.bp <= 0 || d.bp > MAX_BP) refuse('Type a percent from 0.01 to ' + MAX_BP / 100 + '.');
  return { basis, bp: d.bp, flatCents: null };
}

/**
 * The job's profit sheet. d = { leadId, lead, companyId, jobs, estimates, invoices, supplements, costs, ledger, nowMs }.
 * → { ready, why, notes, collectedCents, totalCents, taxCents, spentCents, feeCents, profitCents, sig }
 */
function sheetOf(d) {
  const lead = Object.assign({}, d.lead, { id: d.leadId }), invoices = d.invoices.filter((i) => i.deleted !== true), shadowed = shadowedExternalIds(invoices);
  let collectedCents = 0;
  invoices.forEach((i) => AM.paymentsOf(i).forEach((p) => { if (ms(p.at) > 0) collectedCents += cents(p.amount); }));
  collectedCents = Math.max(0, collectedCents);
  const phase = Audit.phaseFor(SR.roleFor(lead), collectedCents), p = Audit.jobProfit({ id: d.leadId, collectedCents, phase, audit: lead.costAudit }, d.costs);
  const row = { id: d.leadId, collectedCents, spentCents: p.costCents, missing: p.missing, done: phase === 'finished', groups: [], expectedCents: null, planWhy: '', pct: null };
  const owes = (i) => Owed.owedDollarsOf(i);
  const x = { A: Audit, MF: { crewPlan: () => null }, R: CER, JS, GROUPS: [], pickEstimate: () => null,
    IP: { supplementBillableAmount: SI.supplementBillableAmount, supplementApprovalOk: (s, cid) => SI.approvalEvidenceOk(s, cid, d.nowMs), jobEarlierBills: IFE.jobEarlierBills, soleJobOf: IFE.soleJobOf },
    RV: { paymentsOf: AM.paymentsOf, owedDollarsOf: owes, collectedDollarsOf: (i) => Math.max(0, AM.paymentsOf(i).reduce((s, y) => s + (y.refund ? 0 : cents(y.amount)), 0)) / 100 } };
  const b = Stack.build({ row, lead, jobs: d.jobs, estimates: d.estimates, invoices, supplements: d.supplements, costs: d.costs, ledger: d.ledger, crewDays: [], rates: null, companyId: d.companyId, shadowed }, x);
  const fees = b.fees;   // nothing when the fee is also logged as a cost, so it never comes off twice
  const twice = invoices.some((i) => shadowed[i.id] && AM.paymentsOf(i).length);
  const total = b.money.totalCents, out = { collectedCents, totalCents: total, taxCents: b.money.taxCents, spentCents: p.costCents, feeCents: fees.takenCents, profitCents: null, notes: [], ready: false, why: '' };
  out.sig = [collectedCents, total, out.taxCents, p.costCents, fees.takenCents].join(':');
  if (phase !== 'finished') out.why = 'The job isn\'t finished yet.';
  else if (p.missing.length) out.why = 'Costs are missing (' + p.missingText + '), so the profit would read too high.';
  else if (total === null) out.why = 'There is no approved total for this job.';
  else if (twice) out.why = 'An invoice is on file twice and both copies hold a payment, so the money would count twice.';
  else if (fees.state === 'failed') out.why = 'Stripe\'s fees could not be read.';
  else if (!(collectedCents > 0)) out.why = 'No money has come in on this job.';
  else { out.ready = true; out.profitCents = collectedCents - p.costCents - fees.takenCents; }
  if (fees.state === 'unknown' || fees.state === 'partial') out.notes.push('Some card fees are not on record, so the real profit is a little lower.');
  if (p.estimated) out.notes.push('One of the costs is a guess, not a bill.');
  if (total !== null && collectedCents < total) out.notes.push('The job is not paid in full. Only the money that came in counts.');
  return out;
}

/** What one person earns on a sheet, before a split. */
function earned(plan, sheet) {
  const total = sheet.totalCents || 0, got = Math.max(0, sheet.collectedCents), tax = total > 0 ? Math.min(sheet.taxCents, Math.round(sheet.taxCents * Math.min(got, total) / total)) : 0;
  if (plan.basis === 'flat') return total > 0 && got >= total ? plan.flatCents : 0;
  const base = plan.basis === 'contract' ? Math.min(got, total) - tax : sheet.profitCents - tax;
  return Math.round(Math.max(0, base) * plan.bp / 10000);
}
/** people = [{ uid, name, plan, shareBp }], shares adding up to 100%. The second share is what the first leaves, so two people on one plan split it to the cent. */
function amounts(people, sheet) {
  return people.map((p, i) => {
    const whole = earned(p.plan, sheet);
    return people.length === 1 ? whole : i === 0 ? Math.floor(whole * p.shareBp / 10000) : whole - Math.floor(whole * people[0].shareBp / 10000);
  });
}

const paidOf = (lines, uid) => lines.filter((l) => l.uid === uid && l.paid === true).reduce((s, l) => s + l.amountCents, 0);
/**
 * Approve a sheet, or approve it again. rec = the job's record or null; picks = [{ uid, name, shareBp }]; plans = { uid: plan }.
 * A person already on the job keeps the plan it was approved with. Returns the new record. Paid lines are carried as they are.
 */
function approve(rec, picks, plans, sheet, o) {
  if (!sheet.ready) refuse('Not approved. ' + sheet.why);
  if (o.sig !== sheet.sig) refuse('The job\'s figures changed while this was open. Look at them again, then approve.');
  if (!Array.isArray(picks) || !picks.length || picks.length > 2) refuse('Pick one person, or two who split the job.');
  if (new Set(picks.map((p) => p.uid)).size !== picks.length) refuse('Pick two different people.');
  if (picks.some((p) => !Number.isInteger(p.shareBp) || p.shareBp <= 0) || picks.reduce((s, p) => s + p.shareBp, 0) !== 10000) refuse('The shares have to add up to 100%.');
  const was = (rec && rec.people) || [], old = (rec && rec.lines) || [];
  const people = picks.map((p) => {
    const kept = was.find((w) => w.uid === p.uid), plan = kept ? kept.plan : plans[p.uid];
    if (!plan) refuse(p.name + ' has no commission plan yet. Set one first.');
    return { uid: p.uid, name: p.name, plan, shareBp: p.shareBp };
  });
  const lines = old.filter((l) => l.paid === true), due = amounts(people, sheet);
  let n = Number(rec && rec.nextLine) || 1;
  people.forEach((p, i) => {
    const paid = paidOf(lines, p.uid), amount = Math.max(0, due[i] - paid);
    if (paid > 0 && !amount) return;
    lines.push({ id: 'c' + (n++), uid: p.uid, name: p.name, job: o.job, basis: p.plan.basis, bp: p.plan.bp, flatCents: p.plan.flatCents, shareBp: p.shareBp, amountCents: amount, rest: paid > 0, month: o.month, atMs: o.nowMs, paid: false, paidAtMs: null, paidBy: null });
  });
  return { v: 1, leadId: o.leadId, job: o.job, people, uids: [...new Set(lines.map((l) => l.uid))], lines, nextLine: n, sheet: Object.assign({}, sheet), approvedAtMs: o.nowMs, approvedBy: o.by, times: (Number(rec && rec.times) || 0) + 1 };
}
/** Write down that a line was paid, or that it was marked by mistake. Nothing else on it changes. */
function markPaid(rec, lineId, paid, o) {
  const l = rec && rec.lines.find((x) => x.id === lineId);
  if (!l) refuse('That line is not there any more. Reload and look again.');
  if (paid && !(l.amountCents > 0)) refuse('There is nothing to pay on that line.');
  if ((l.paid === true) === paid) return rec;
  return Object.assign({}, rec, { lines: rec.lines.map((x) => (x === l ? Object.assign({}, x, { paid, paidAtMs: paid ? o.nowMs : null, paidBy: paid ? o.by : null }) : x)) });
}

const pctText = (bp) => String(bp / 100) + '%';
/** The owner's view of a record beside today's sheet (null = it could not be worked out). */
function ownerJob(rec, now) {
  if (!rec) return null;
  const changed = !!now && now.sig !== rec.sheet.sig, due = now && now.ready ? amounts(rec.people, now) : null;
  return { leadId: rec.leadId, job: rec.job, approvedAtMs: rec.approvedAtMs, sheet: rec.sheet, changed, unread: !now,
    people: rec.people.map((p, i) => { const paid = paidOf(rec.lines, p.uid); return { uid: p.uid, name: p.name, basis: p.plan.basis, bp: p.plan.bp, flatCents: p.plan.flatCents, shareBp: p.shareBp, paidCents: paid, nowCents: due ? due[i] : null, overCents: due ? Math.max(0, paid - due[i]) : 0 }; }),
    lines: rec.lines.map((l) => Object.assign({}, l, { label: LABEL[l.basis], leadId: rec.leadId, changed })) };
}
/** One rep's own statement. Built field by field, so nothing else can come along. */
function repLines(recs, uid, month) {
  const own = [];
  recs.forEach((r) => (r.lines || []).forEach((l) => { if (l.uid === uid && l.amountCents > 0) own.push(l); }));
  const months = [...new Set(own.map((l) => l.month))].sort().reverse(), pick = months.includes(month) ? month : months[0] || '';
  const lines = own.filter((l) => l.month === pick).sort((a, b) => b.atMs - a.atMs).map((l) => ({
    job: l.job, basis: LABEL[l.basis], rate: l.basis === 'profit' ? '' : l.basis === 'flat' ? '' : pctText(l.bp), share: l.basis === 'profit' || l.shareBp === 10000 ? '' : pctText(l.shareBp),
    amountCents: l.amountCents, atMs: l.atMs, paid: l.paid === true, paidAtMs: l.paid === true ? l.paidAtMs : null }));
  return { months, month: pick, lines, totalCents: lines.reduce((s, l) => s + l.amountCents, 0), unpaidCents: lines.reduce((s, l) => s + (l.paid ? 0 : l.amountCents), 0) };
}

module.exports = { Refusal, BASES, LABEL, ID, cleanPlan, sheetOf, earned, amounts, approve, markPaid, ownerJob, repLines };

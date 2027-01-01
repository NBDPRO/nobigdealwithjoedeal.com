'use strict';
/**
 * progress-bills-logic.js: billing stages on a job (flag progressBills, off; 2026-12-29). Pure rules; the reads
 * and writes are progress-bills.js.
 *
 * The office names the stages of a job ("Materials delivered", "Dry-in", "Finished"), each with a share or an
 * amount. The LAST stage is always "the rest", so the stages add up to the contract price to the cent.
 *
 * Money rules (whole cents):
 *   - The contract price is the estimate's signed price (invoice-from-estimate.js + customer-estimate-rows.js
 *     signedView), the number every invoice is made from. If it moved since the stages were saved, nothing is
 *     billed until they are saved again.
 *   - A stage bills at most what is left: the contract price, lowered by any signed change order that takes
 *     money off, less every live invoice on the job.
 *   - The last stage nobody billed yet is not a stage invoice. It is the job's ordinary FINAL invoice
 *     (deposit-draft-logic.js decideFinalDraft): it credits every earlier bill and carries the signed change
 *     orders, so the job reconciles exactly as it does with no stages.
 *   - One invoice per stage. A second tap opens it. Voided or deleted: the stage can be billed again.
 *   - Money before work begins is the deposit rule's (deposit-rule.js): only the first stage may be due then,
 *     and never above what that rule allows (nothing at the company's threshold or less, Ohio's cap, and
 *     nothing on a Kentucky insurance job, whose bills also wait for ky-insurance-law.js payLinkHold).
 *   - The signed contract is never changed. Its schedule is read and shown, and a stage that would ask for
 *     money sooner than it says must be acknowledged before the stages are saved.
 *
 * A job with no stages never reaches this file.
 */
const IFE = require('./invoice-from-estimate');
const CER = require('./customer-estimate-rows');
const DR = require('./deposit-rule');
const KY = require('./ky-insurance-law');
const PIF = require('./paid-in-full');
const D = require('./deposit-draft-logic');

const MAX_STAGES = 12, NAME_MAX = 60;
const DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
// A stage named like money at the start has to be marked that way, so the deposit rule always sees it.
const UP_FRONT_RE = /\b(deposit|down[\s-]?pay\w*|up[\s-]?front|(at|on|upon) sign\w*|before (the )?(work|job|start)\w*|to start|retainer)\b/i;

const cents = (v) => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : 0; };
const usd = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const seg = (s) => String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);

/** A refusal whose words the person reads. */
class Refusal extends Error {}
const refuse = (m) => { throw new Refusal(m); };

const isDead = (inv) => !inv || inv.deleted === true || !!inv.deletedAt || !!DEAD[lc(inv.status)];
const numberOf = (inv) => String((inv && (inv.invoiceNumber || (inv.paper && inv.paper.invoice && inv.paper.invoice.instanceId) || inv.stripeInvoiceNumber)) || '').trim();
/** What an invoice bills of the contract itself: its total less the insurance supplements on it. */
const billedOf = (inv) => Math.max(0, cents(inv.total) - Math.max(0, cents(inv.supplementTotal)));
function cleanName(v) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX); }

/**
 * Everything the rules need about the job, worked out once. ctx = { leadId, lead, estimateId, est, jobs,
 * invoices, documents, plan, depositConfig, nowMs, tz }.
 */
function facts(ctx) {
  const lead = Object.assign({ id: ctx.leadId }, ctx.lead || {});
  if (!ctx.est || ctx.est.deleted === true) refuse('That estimate is gone. Pick the estimate this job was sold on.');
  if (D.acceptancePending(ctx.est, null)) refuse('The customer picked another package, and it is not applied to the estimate yet. Apply it on the customer page first.');
  const est = CER.signedView(ctx.est);
  const contractCents = cents(IFE.invoiceTotalsFromEstimate(est, { estimateValue: CER.estimateValue }).total);
  if (!(contractCents > 0)) refuse('This estimate has no price yet. Set a price before you add stages.');
  const jobId = D.jobIdFor(est, lead);
  const jobOpts = { soleJob: IFE.soleJobOf(ctx.jobs, jobId), since: est.createdAt, estimateId: ctx.estimateId };
  const all = (ctx.invoices || []).filter((i) => PIF.invoiceInLeadTenant(i, lead));
  const mine = IFE.jobInvoicesOf(all, jobId, jobOpts);
  const co = CER.changeOrderPlan(lead, { est, jobs: ctx.jobs, takenCents: IFE.jobEarlierBills(all, jobId, jobOpts).takenCents });

  // The deposit rule, with a deposit typed on the signed contract, the way the deposit draft reads it.
  const docs = (ctx.documents || []).filter((d) => d && d.deleted !== true && (d.type === 'contract' || d.typedDeposit) && (lc(d.status) === 'signed' || d.signedAt));
  const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : new Date(v || 0).getTime() || 0);
  const typed = docs.filter((d) => d.typedDeposit && Number.isInteger(d.typedDeposit.amountCents) && d.typedDeposit.totalCents === contractCents)
    .sort((a, b) => ms(b.createdAt) - ms(a.createdAt))[0];
  const o = { totalCents: contractCents, lead };
  if (ctx.depositConfig) o.config = ctx.depositConfig;
  if (typed) o.overrideAmount = typed.typedDeposit.amountCents / 100;
  const dep = DR.fromEstimate(est, o);
  const ky = dep.kyHold === true || KY.classifyLead(lead, est).kyInsurance === true;
  const signed = CER.hasSignedPrice(ctx.est) || !!lead.contractSignedAt || docs.length > 0;

  const billedCents = mine.reduce((s, i) => s + billedOf(i), 0);
  const final = mine.find((i) => lc(i.kind) === 'final') || null;
  const whole = mine.find((i) => billedOf(i) >= contractCents && lc(i.kind) !== 'final') || null;
  // A signed change order that takes money off lowers what the stages may bill. One that adds is billed on the final invoice.
  const capCents = Math.max(0, contractCents + Math.min(0, co.cents));
  return { lead, est, jobId, contractCents, mine, co, dep, ky, signed, billedCents, final, whole, capCents,
    maxFirstCents: ky ? 0 : Math.max(0, dep.depositCents), leftCents: final ? 0 : Math.max(0, capCents - billedCents) };
}

/** The invoice a stage points at, while it still bills. */
function invoiceFor(stage, f) { return (stage && stage.invoiceId && f.mine.find((i) => i.id === stage.invoiceId)) || null; }
/** Live bills on the job that no stage points at (a deposit made at signing, an invoice made by hand). */
function strays(stages, f) {
  const linked = new Set((stages || []).map((s) => s.invoiceId).filter(Boolean));
  return f.mine.filter((i) => lc(i.kind) !== 'final' && !linked.has(i.id) && billedOf(i) > 0);
}
const upFrontInvoice = (i) => lc(i.kind) === 'deposit' || !!(i.autoDraft && i.autoDraft.kind === D.AUTO_DRAFT_KIND);

/** The payment schedule the contract states, in its own rows, and what a set of stages does that it does not say. */
function contractSchedule(f) {
  const text = String((((f.lead.docOverrides || {}).contract) || {}).paymentSchedule || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  return { signed: f.signed, summary: f.dep.summary || '', text: text && text !== f.dep.summary ? text : '',
    rows: (f.dep.rows || []).map((r) => ({ label: r.label, due: r.due, cents: r.amountCents == null ? null : r.amountCents })) };
}
function contractWarnings(stages, f) {
  if (!f.signed || !stages.length) return [];
  const out = [], first = stages.filter((s) => s.before).reduce((a, s) => a + s.cents, 0);
  const says = (f.dep.rows || []).filter((r) => r.key === 'milestone' || r.key === 'acv' || r.key === 'deductible2').reduce((a, r) => a + (r.amountCents || 0), 0);
  const middle = stages.slice(0, -1).filter((s) => !s.before).reduce((a, s) => a + s.cents, 0);
  if (first < f.maxFirstCents) out.push('The deposit amount recorded for this signed job before work begins is ' + usd(f.maxFirstCents) + '. These stages ask for ' + usd(first) + '.');
  if (middle > says) {
    out.push(says ? 'These stages ask for ' + usd(middle) + ' while the work is going on. The signed contract asks for ' + usd(says) + '.'
      : 'These stages ask for ' + usd(middle) + ' while the work is going on. The signed contract has no payment then: the balance is due when the work is complete.');
  }
  return out;
}

/**
 * Turn what the office typed into stages. rows = [{ id?, name, kind: 'pct' | 'amt', value, before? }], value in
 * hundredths of a percent or in cents. The last row is the rest, whatever was typed on it. Throws a Refusal.
 */
function buildStages(rows, prior, f) {
  if (!Array.isArray(rows) || rows.length < 2) refuse('Add at least two stages.');
  if (rows.length > MAX_STAGES) refuse('That is more than ' + MAX_STAGES + ' stages.');
  if (f.final) refuse('The final invoice for this job is already made, so there is nothing left to split. Nothing was changed.');
  if (f.whole) {
    refuse('This job already has an invoice for the whole contract price' + (numberOf(f.whole) ? ' (' + numberOf(f.whole) + ')' : '') + '. '
      + (cents(f.whole.amountPaid) > 0 ? 'Money is recorded on it, so keep using that invoice.' : 'To bill by stage, void that invoice first.') + ' Nothing was changed.');
  }
  const priorStages = (prior && prior.stages) || [], byId = new Map(priorStages.map((s) => [s.id, s]));
  let nextId = Math.max(1, Number(prior && prior.nextId) || 1);
  // Bills made outside the stages come in first, at what they bill: the rest is split around them.
  const outside = strays(priorStages, f).map((i) => ({ id: 's' + (nextId++), name: upFrontInvoice(i) ? 'Deposit' : 'Earlier invoice', kind: 'amt', value: billedOf(i), cents: billedOf(i), before: upFrontInvoice(i), invoiceId: i.id }));
  const seen = new Set();
  const typed = rows.map((r, n) => {
    const was = r && typeof r.id === 'string' && byId.get(r.id);
    if (was && seen.has(was.id)) refuse('A stage is listed twice.');
    if (was) seen.add(was.id);
    const inv = was && invoiceFor(was, f);
    if (inv) return Object.assign({}, was, { kind: 'amt', value: billedOf(inv), cents: billedOf(inv), billed: true });
    const name = cleanName(r && r.name), last = n === rows.length - 1;
    if (!name) refuse('Name every stage.');
    const id = was ? was.id : 's' + (nextId++);
    const out = { id, name, before: !!(r && r.before === true), cents: 0, kind: 'rest', value: 0 };
    if (was && was.tries) out.tries = was.tries;
    if (last) return out;
    out.kind = r.kind === 'amt' ? 'amt' : 'pct';
    out.value = Number(r.value);
    if (!Number.isInteger(out.value) || out.value <= 0) refuse('Type a share or an amount for "' + name + '".');
    if (out.kind === 'pct' && out.value >= 10000) refuse('"' + name + '" is 100% or more of the job.');
    out.cents = out.kind === 'pct' ? Math.round(f.contractCents * out.value / 10000) : out.value;
    if (out.cents <= 0) refuse('"' + name + '" comes to nothing.');
    return out;
  });
  priorStages.forEach((s) => { if (invoiceFor(s, f) && !seen.has(s.id)) refuse('"' + s.name + '" already has an invoice, so it has to stay in the list.'); });
  const stages = outside.concat(typed), last = stages[stages.length - 1];
  if (last.billed) refuse('The last stage already has an invoice. Add a stage after it for the rest.');
  const before = stages.slice(0, -1).reduce((s, x) => s + x.cents, 0);
  last.kind = 'rest'; last.value = 0; last.cents = f.contractCents - before;
  if (!(last.cents > 0)) refuse('The stages before the last one come to ' + usd(before) + '. That leaves nothing of the ' + usd(f.contractCents) + ' contract price for "' + last.name + '".');

  const open = stages.filter((s) => !invoiceFor(s, f));
  open.forEach((s) => {
    if (s.before && s !== typed[0]) refuse('Only the first stage can be due before work begins.');
    if (!s.before && UP_FRONT_RE.test(s.name)) refuse('"' + s.name + '" reads like money before work begins. Make it the first stage and mark it that way, or rename it.');
  });
  if (last.before) refuse('The last stage is due when the job is finished, not before work begins.');
  if (open.some((s) => s.before)) {
    const up = stages.filter((s) => s.before).reduce((a, s) => a + s.cents, 0);
    if (f.ky) refuse('This is a Kentucky insurance job: nothing can be due before work begins.');
    if (up > f.maxFirstCents) {
      refuse(f.maxFirstCents > 0 ? 'The most that can be due before work begins on this job is ' + usd(f.maxFirstCents) + '. These stages ask for ' + usd(up) + '.'
        : 'Nothing is due before work begins on this job, by your company\'s deposit rule.');
    }
  }
  return { stages: stages.map((s) => { const o = { id: s.id, name: s.name, kind: s.kind, value: s.value, cents: s.cents, before: !!s.before, invoiceId: s.invoiceId || null }; if (s.tries) o.tries = s.tries; return o; }), nextId };
}

/** Save the stages. → { plan, warnings } or a Refusal. ack: the office saw the contract's schedule. */
function decideSave(ctx, rows, ack) {
  const f = facts(ctx), built = buildStages(rows, ctx.plan, f), warnings = contractWarnings(built.stages, f);
  if (warnings.length && ack !== true) {
    const e = new Refusal(warnings.join(' ') + ' The contract stays as it was signed. Check it, then confirm.');
    e.needsAck = true;
    throw e;
  }
  return { warnings, plan: { v: 1, estimateId: ctx.estimateId, contractCents: f.contractCents, stages: built.stages, nextId: built.nextId, contractAck: warnings.length ? warnings : null } };
}
/** Taking the stages off is only for stages nobody billed. */
function decideClear(ctx) {
  const f = facts(ctx);
  if (((ctx.plan && ctx.plan.stages) || []).some((s) => invoiceFor(s, f))) refuse('A stage already has an invoice, so the stages stay. You can still change the ones that are not billed.');
}

/** What the screen shows. Never throws for a job that can be read. */
function view(ctx) {
  const f = facts(ctx), plan = ctx.plan && Array.isArray(ctx.plan.stages) && ctx.plan.stages.length ? ctx.plan : null;
  const stages = ((plan && plan.stages) || []).map((s) => {
    const inv = invoiceFor(s, f);
    const st = inv ? lc(inv.status) || 'draft' : f.final ? 'on_final' : 'open';
    return { id: s.id, name: s.name, kind: s.kind, value: s.value, cents: inv ? billedOf(inv) : s.cents, before: s.before === true, status: st,
      invoiceId: inv ? inv.id : (f.final ? f.final.id : null), number: numberOf(inv || (f.final && !inv ? f.final : null)), paidCents: inv ? Math.max(0, cents(inv.amountPaid)) : 0 };
  });
  const out = strays(plan && plan.stages, f), hold = f.ky ? KY.payLinkHold(f.lead, { kyInsuranceHold: true }, new Date(ctx.nowMs || Date.now()), ctx.tz) : { held: false };
  const notes = [];
  if (plan && plan.contractCents !== f.contractCents) notes.push('The contract price changed from ' + usd(plan.contractCents) + ' to ' + usd(f.contractCents) + '. Save the stages again before you bill one.');
  if (plan && out.length && !f.final) notes.push('An invoice was made outside these stages. Open Change stages and save them again to count it.');
  if (stages.some((s) => s.status === 'draft' && s.invoiceId !== (f.final && f.final.id))) notes.push('An invoice below is still a draft. The final invoice takes it off as billed, so send it too.');
  if (f.co.cents > 0) notes.push('Signed change orders (' + usd(f.co.cents) + ') go on the last invoice.');
  if (f.co.cents < 0) notes.push('Signed change orders take ' + usd(-f.co.cents) + ' off. They come off the last invoice.');
  if (f.ky) notes.push('Kentucky insurance job: nothing can be due before work begins, and no stage can be billed until the insurer\'s decision is on file and the cancellation window has ended.');
  return { contractCents: f.contractCents, billedCents: f.billedCents, leftCents: f.leftCents, maxFirstCents: f.maxFirstCents, ky: f.ky, held: hold.held === true, releaseDate: hold.releaseDate || '',
    whole: f.whole ? { id: f.whole.id, number: numberOf(f.whole), paid: cents(f.whole.amountPaid) > 0 } : null, finalId: f.final ? f.final.id : null,
    outside: out.map((i) => ({ id: i.id, cents: billedOf(i), name: upFrontInvoice(i) ? 'Deposit' : 'Earlier invoice' })),
    contract: contractSchedule(f), warnings: contractWarnings(stages, f), notes, stages };
}

/**
 * Bill one stage. opts = { reached, uid, companyId, supplementsOnJob }.
 *  → { action: 'open', invoiceId }                     it is billed already
 *  | { action: 'create', invoiceId, doc, stageId, tries }   a stage invoice
 *  | { action: 'create_final', invoiceId, doc, stageId }    the ordinary final invoice
 *  | { action: 'use_invoice_path' }                     insurance supplements on the job: the Create Invoice path makes the final one
 */
function decideBill(ctx, stageId, opts) {
  const f = facts(ctx), o = opts || {}, plan = ctx.plan, stages = (plan && plan.stages) || [];
  const s = stages.find((x) => x.id === stageId);
  if (!s) refuse('That stage is not on this job any more. Reload and try again.');
  const have = invoiceFor(s, f);
  if (have) return { action: 'open', invoiceId: have.id };
  if (f.final) return { action: 'open', invoiceId: f.final.id, onFinal: true };
  if (plan.contractCents !== f.contractCents) refuse('Not billed: the contract price is ' + usd(f.contractCents) + ' and the stages were saved at ' + usd(plan.contractCents) + '. Save the stages again first.');
  if (strays(stages, f).length) refuse('Not billed: an invoice was made outside these stages. Save the stages again so it is counted.');
  if (f.ky) {
    if (s.before) refuse('Not billed: this is a Kentucky insurance job, and nothing can be due before work begins.');
    const h = KY.payLinkHold(f.lead, { kyInsuranceHold: true }, new Date(ctx.nowMs || Date.now()), ctx.tz);
    if (h.held) refuse('Not billed: this is a Kentucky insurance job. ' + (h.releaseDate ? 'It can be billed from ' + h.releaseDate + '.' : 'Record the insurer\'s written decision date on the customer first.'));
  }
  if (s.before) {
    const up = stages.filter((x) => x.before).reduce((a, x) => a + x.cents, 0);
    if (up > f.maxFirstCents) refuse('Not billed: the most that can be due before work begins on this job is ' + usd(f.maxFirstCents) + '. Change the stages first.');
  } else if (o.reached !== true) refuse('Not billed: confirm the job has reached "' + s.name + '".');

  const open = stages.filter((x) => !invoiceFor(x, f));
  if (open.length === 1) {
    if (o.supplementsOnJob) return { action: 'use_invoice_path' };
    const d = D.decideFinalDraft({ leadId: ctx.leadId, lead: ctx.lead, est: ctx.est, estimateId: ctx.estimateId, invoices: (ctx.invoices || []).filter((i) => PIF.invoiceInLeadTenant(i, f.lead)), jobs: ctx.jobs, nowMs: ctx.nowMs, sourceId: 'stage_' + s.id });
    if (d.action === 'use_existing' && d.invoiceId && f.mine.some((i) => i.id === d.invoiceId)) return { action: 'open', invoiceId: d.invoiceId };
    // An earlier final invoice was voided: its number is taken, so the Create Invoice path makes the new one.
    if (d.action === 'use_existing') return { action: 'use_invoice_path' };
    if (d.action !== 'create') refuse(d.reason === 'billed_in_full' ? 'Not billed: the earlier invoices already cover this job.' : 'Not billed: this job can\'t be invoiced right now (' + String(d.reason || '').replace(/_/g, ' ') + ').');
    // The whole job, once: every earlier bill plus this one is the contract price and its signed change orders.
    const sum = cents(d.invoice.total) + f.mine.reduce((a, i) => a + cents(i.total), 0);
    if (sum !== f.contractCents + f.co.cents) refuse('Not billed: the final invoice would not add up to the contract price. Nothing was made. Check the job\'s other invoices.');
    return { action: 'create_final', invoiceId: d.invoiceId, stageId: s.id, doc: Object.assign({}, d.invoice, { stageName: s.name, autoDraft: Object.assign({}, d.invoice.autoDraft, { event: 'last_stage' }) }) };
  }
  if (s.kind === 'rest') refuse('Bill the other stages first. "' + s.name + '" is the final invoice, for whatever is left.');
  if (s.cents > f.leftCents) refuse('Not billed: only ' + usd(f.leftCents) + ' of the contract is left to bill, and "' + s.name + '" is ' + usd(s.cents) + '. Change the stages first.');

  const tries = (Number(s.tries) || 0) + 1, amt = s.cents / 100, nowMs = Number(ctx.nowMs) || Date.now(), l = f.lead, e = f.est;
  return { action: 'create', stageId: s.id, tries, invoiceId: 'stage_' + seg(ctx.estimateId) + '_' + s.id + (tries > 1 ? '_' + tries : ''), doc: {
    leadId: ctx.leadId, estimateId: ctx.estimateId, customerId: e.customerId || null,
    customerName: IFE.resolveCustomerName(e, l), customerEmail: e.customerEmail || l.email || '', customerPhone: e.customerPhone || l.phone || '',
    status: 'draft', kind: s.before ? 'deposit' : 'progress', stageId: s.id, stageName: s.name,
    items: [{ description: s.before ? s.name : 'Progress payment: ' + s.name, quantity: 1, unitPrice: amt, total: amt, taxable: false }],
    subtotal: amt, tax: 0, taxRate: 0, total: amt, supplementTotal: 0,
    depositAmount: 0, depositPaid: false, amountPaid: 0, balanceDue: amt, stripeInvoiceId: null, stripePaymentLink: null,
    dueDate: new Date(DR.invoiceDueDateMs(nowMs)), sentAt: null, paidAt: null, viewedAt: null, notes: '', depositTerms: '',
    depositRepNote: contractWarnings(stages, f).join(' '), awaitingCarrierNumbers: false, ohioHold: false, milestoneAmount: 0, milestoneReleased: false,
    kyInsuranceHold: f.ky, emergencyServices: false, terms: DR.netTermsText(), createdBy: o.uid, companyId: o.companyId, jobId: f.jobId, source: 'progress_bill',
  } };
}

module.exports = { Refusal, MAX_STAGES, cleanName, facts, view, decideSave, decideClear, decideBill, contractWarnings, usd };

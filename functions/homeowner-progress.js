/**
 * functions/homeowner-progress.js — the homeowner portal's progress tracker.
 *
 * ONE owner for "where is this homeowner's job, in their words?" (2026-10-03
 * rebuild, 5 steps → 9). getHomeownerPortalView renders from it, and
 * submitCustomerRating gates on it, so the rating card a homeowner sees and
 * the gate that accepts their rating agree by construction — the 2026-09-08
 * lesson in functions/portal.js ("two gates for one invariant drift; now
 * there is one") carried forward.
 *
 * Why it was rebuilt: the old 5th step said "Complete — final walkthrough
 * done" and the rating + referral cards opened on final_photos, i.e. before
 * the homeowner had paid. The tracker now has a Final payment step, and the
 * review ask waits for paid in full.
 *
 * Pure: no Firestore, no clock. The caller hands in the lead and the
 * lead's invoices ALREADY filtered to the portal's tenant (portal-authz.js
 * recordInPortalTenant). tests/portal-progress-steps-2026-10-03.test.js
 * requires this module and runs it.
 */
'use strict';

const { roleFor } = require('./stage-roles');
const { isOwedInvoice } = require('./invoice-owed');
const JW = require('./job-words');
const SW = require('./schedule-window');

// ═══════════════════════════════════════════════════════════════════════
// ALL CUSTOMER-FACING WORDING FOR THE TRACKER. Edit here, nowhere else.
// ═══════════════════════════════════════════════════════════════════════
// Rules every line must keep (tests/portal-progress-steps-2026-10-03.test.js
// scans this object):
//   * Kentucky insurance-job law: never say we handle / negotiate / manage a
//     claim, and say nothing about deductibles.
//   * Crews are independent subcontractors: "the crew" — never "our
//     employees", "our team", "in-house".
// Placeholders, filled per homeowner:
//   {rep}   → the rep's first name ("Joe"), filled on the server.
//   {date}  → the build day, filled in the homeowner's browser so the date is
//             in THEIR timezone (the function runs in UTC).
//   {done} / {total} → step counts.
//   {look}  → what the first visit looks at ("your roof", "your gutters"),
//   {day}   → "build day" or "work day", both from the kind of work
//             (job-words.js, J-127 2026-12-30: a gutter customer was told we
//             would look at their roof).
// label     = the roofing words; job-words.js VISIT has the first step's label
//             for other work. "Roof Check", never "Roof Inspection" (J-041).
// blurb     = what the step says once the job has reached it.
// upcoming  = what it says while it is the current step but not reached yet.
// paid      = the Final payment step once the job is paid in full.
const HOMEOWNER_PROGRESS_COPY = Object.freeze({
  steps: Object.freeze([
    Object.freeze({ key: 'inspection',  label: 'Roof Check',        blurb: '{rep} has looked at {look}.', upcoming: '{rep} will come out and look at {look}.' }),
    Object.freeze({ key: 'estimate',    label: 'Estimate',          blurb: 'You have a written quote.' }),
    Object.freeze({ key: 'signed',      label: 'Signed',            blurb: 'You\'re signed. Next: getting you on the schedule.',
      // Signed, but the job's stage was never moved on, or its day has passed: say only what is certain.
      behind: 'You\'re signed. {rep} will update this page as your job moves along.' }),
    Object.freeze({ key: 'scheduled',   label: 'Build day set',     blurb: 'Your {day}: {date}.', upcoming: 'We\'ll confirm your {day} soon.', work: 'Work day set',
      passed: '{rep} will update this page as your job moves along.' }),
    Object.freeze({ key: 'build',       label: 'Build',             blurb: 'The crew is working on your home.', work: 'Work underway' }),
    Object.freeze({ key: 'walkthrough', label: 'Final walkthrough', blurb: 'Done. {rep} walks the job with you and sends your final photos.' }),
    Object.freeze({ key: 'payment',     label: 'Final payment',     blurb: 'Your final invoice is ready.', paid: 'Paid in full — thank you.',
      any: 'Payment', owed: 'Your invoice is on this page.', received: 'Your payment is in. {rep} will update this page as your job moves along.' }),
    Object.freeze({ key: 'warranty',    label: 'Warranty',          blurb: 'Your warranty paperwork is on file.' }),
    Object.freeze({ key: 'review',      label: 'Review',            blurb: 'How did we do?' }),
  ]),
  ui: Object.freeze({
    heading:      'Where we are',
    doneCount:    '{done} of {total} done',
    nextUp:       'Next up',
    showAll:      'See all {total} steps',
    payLink:      'Pay your invoice',
    warrantyLink: 'See your warranty',
    reviewLink:   'Leave a rating',
    allDone:      'All done — thank you for choosing us.',
    repFallback:  'Your rep',
    // Project home (2026-11-04, documentation/projects/CUSTOMER-PORTAL-PLAN-2026-11-04.md
    // Phase 1). A later step says what it waits on, in neutral words only —
    // never a claim, a carrier or an adjuster (KY rules above).
    stepOf:       'Step {n} of {total}',
    startsAfter:  'Starts after: {prev}',
    srDone:       'Done',
    srCurrent:    'Current step',
    srUpcoming:   'Not started yet',
    // The one big next-action button, matched to where the job is.
    signLink:     'Review and sign your estimate',
    bookLink:     'Pick your roof check time',   // roof work; portal.js sends job-words.js VISIT for other work
    estimateLink: 'See your estimate',
  }),
});

const STEP_KEYS = HOMEOWNER_PROGRESS_COPY.steps.map((s) => s.key);
const IDX = Object.fromEntries(STEP_KEYS.map((k, i) => [k, i]));

// Every stage key in docs/pro/js/crm-stages.js `S` → a step. A test fails if
// crm-stages gains a key this map does not carry.
const STAGE_TO_STEP = Object.freeze({
  // Shared lead stages. new/contacted: the inspection hasn't happened yet.
  new: 'inspection', contacted: 'inspection', qualified: 'inspection', inspected: 'inspection',
  // Insurance track — collapses to Estimate once a number is on the table,
  // exactly as before. Nothing about the claim itself reaches the homeowner.
  claim_filed: 'inspection', adjuster_meeting_scheduled: 'inspection',
  adjuster_inspection_done: 'estimate', scope_received: 'estimate',
  estimate_submitted: 'estimate', supplement_requested: 'estimate',
  supplement_approved: 'estimate',
  // Cash / finance.
  estimate_sent_cash: 'estimate', negotiating: 'estimate',
  prequal_sent: 'estimate', loan_approved: 'estimate',
  // Signed, then the job phase. A signed job with a build date on the lead
  // moves up to 'scheduled' (see resolve below) — the date is the fact.
  contract_signed: 'signed', job_created: 'signed', permit_pulled: 'signed',
  materials_ordered: 'signed', materials_delivered: 'signed',
  crew_scheduled: 'scheduled', install_in_progress: 'build',
  install_complete: 'walkthrough', final_photos: 'walkthrough',
  // Money stages. Which of these counts as PAID is decided in resolve, from
  // the invoices as well as the stage.
  deductible_collected: 'payment', invoiced: 'payment', final_payment: 'payment',
  collections: 'payment', closed: 'payment', warranty_claim: 'payment',
  // Warranty / service tracks (their own front door, not a re-roof).
  warranty_scheduled: 'scheduled', warranty_repaired: 'walkthrough',
  service_quoted: 'estimate', service_approved: 'signed',
  // Lost: unchanged from the old tracker (it showed the first step).
  lost: 'inspection',
});

// Stages that mean "the final money is in" when no invoice still owes.
// final_payment is where an online payoff auto-advances the lead
// (stage-roles.js payoffAdvanceAllowed / invoice-pipeline markPaid).
const PAID_STAGES = new Set(['final_payment', 'closed', 'warranty_claim']);
// Pre-inspection: the Inspection step reads as upcoming.
const NOT_INSPECTED = new Set(['new', 'contacted', 'qualified']);

// Legacy raw display stages (crm-stages.js LEGACY_MAP + the stage-roles.js
// won/lost ALIASes), matched case-insensitively.
const LEGACY_STAGE = Object.freeze({
  'new': 'new', 'new lead': 'new', 'contacted': 'contacted', 'inspected': 'inspected', 'roof check done': 'inspected',
  'estimate sent': 'estimate_submitted', 'negotiating': 'negotiating',
  'approved': 'contract_signed', 'in progress': 'install_in_progress',
  'sold': 'contract_signed', 'scheduled': 'crew_scheduled', 'sold/scheduled': 'crew_scheduled',
  'complete': 'closed', 'closed won': 'closed', 'closed_won': 'closed', 'closed-won': 'closed',
  'won': 'closed', 'closed': 'closed',
  'lost': 'lost', 'closed lost': 'lost',
});

/** A built-in stage key for the lead, or null for a tenant custom stage. */
function stageKeyFor(lead) {
  const raw = String((lead && (lead._stageKey || lead.stage)) || 'new').trim();
  if (STAGE_TO_STEP[raw]) return raw;
  const lower = raw.toLowerCase();
  if (LEGACY_STAGE[lower]) return LEGACY_STAGE[lower];
  const snake = lower.replace(/\s+/g, '_');
  if (STAGE_TO_STEP[snake]) return snake;
  return null;
}

/** Does this invoice still have money owed on it? (one predicate: the
 *  portal's balance card, the tracker's payment step and the paid-in-full
 *  gate all use it). Status goes through invoice-owed.js — the shared owed
 *  rule (#2112/#2131): a DRAFT was never sent, so it owes nothing (the
 *  server's draft deposit invoice must not hold back "paid in full" nor show
 *  as a balance); void / cancelled / paid / deleted owe nothing either. */
function invoiceOwes(inv) {
  return isOwedInvoice(inv) && Number(inv.balanceDue) > 0;
}

function _validYmd(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
}

function _repFirst(repName) {
  const first = String(repName || '').trim().split(/\s+/)[0] || '';
  return first && first.toLowerCase() !== 'your' ? first : HOMEOWNER_PROGRESS_COPY.ui.repFallback;
}

function _fill(text, repName, work) {
  const w = work || JW.workFor(null);
  return String(text || '').replace(/\{rep\}/g, _repFirst(repName)).replace(/\{look\}/g, w.visit.look).replace(/\{day\}/g, w.day);
}

/** With the stage behind, which earlier steps may be ticked off? */
function _proven(key, c) {
  if (key === 'signed') return !c.unsigned;
  if (c.behind === 'finished' || c.behind === 'day_passed') return true;
  // On the calendar with nothing signed: there may have been no visit or quote either.
  if (c.behind === 'scheduled') return false;
  // A quote is on the page and the stage never moved: a quote can go out before a visit, so the visit needs its own proof.
  if (c.behind === 'quoted') return key !== 'inspection' || c.visited;
  return key === 'inspection' || key === 'estimate';
}

/** The step's name for this kind of work. */
function _label(step, work) {
  if (step.key === 'inspection') return work.visit.label;
  return !work.build && step.work ? step.work : step.label;
}

const _ymd = (v) => (_validYmd(v) ? String(v) : '');
/** The last day the job is on the calendar for, or ''. */
function _lastDay(L) {
  const w = SW.normalize(L);
  return (w && w.endDate) || _ymd(L.scheduledDate);
}

/**
 * Where the job is, for the homeowner.
 *
 * @param {object} lead
 * @param {object} [opts]
 * @param {object[]} [opts.invoices]  the lead's invoices, tenant-filtered
 * @param {string}   [opts.repName]   rep display name, for {rep}
 * What the records say when the stage was not kept up (J-127 item 1, J-128
 * C1, 2026-12-30). The page follows the date, the signature and the money;
 * the CRM stage is never changed from here, and `behind` lets the CRM warn:
 * @param {boolean}  [opts.signed]    a contract, an estimate or a deal on this job is signed
 * @param {string}   [opts.today]     YYYY-MM-DD in the company's zone; without it no date counts as passed
 * @param {boolean}  [opts.quoted]    an estimate or proposal is on the customer's page (portal-booking.js quoteOnPage)
 * @param {boolean}  [opts.visited]   an at-home appointment on this job has been and gone
 * @param {object}   [opts.estimate]  the estimate on the card, for the kind of work
 * @param {object}   [opts.work]      job-words.js workFor(), when the caller has it
 * @returns {{currentKey, currentIndex, currentLabel, currentBlurb, pending,
 *            paidInFull, steps, doneCount, total, nextKey, nextLabel,
 *            paidLine, warrantyOnFile}}
 */
function resolveHomeownerProgress(lead, opts) {
  const o = opts || {};
  const invoices = Array.isArray(o.invoices) ? o.invoices : [];
  const L = lead || {};
  const key = stageKeyFor(L);
  const hasDate = _validYmd(L.scheduledDate);
  const warrantyOnFile = !!L.warranty;
  const rated = typeof L.customerRating === 'number' && L.customerRating > 0;
  const work = o.work || JW.workFor(L, o.estimate);
  const today = _ymd(o.today);
  const lastDay = _lastDay(L);
  const dayAhead = hasDate && !!today && lastDay >= today;
  const dayPassed = hasDate && !!today && lastDay < today;

  let base;
  let paidStage = false;
  let notInspected = false;
  if (key) {
    base = STAGE_TO_STEP[key];
    paidStage = PAID_STAGES.has(key);
    notInspected = NOT_INSPECTED.has(key);
  } else {
    // Tenant CUSTOM stage — fall back by its persisted semantic role. A
    // custom WON stage keeps the 2026-09-08 behaviour (rateable when nothing
    // is owed); a custom JOB stage claims only "signed", never "the crew is
    // working", since the server cannot know which job stage it is.
    const role = roleFor(L);
    if (role === 'won') { base = 'payment'; paidStage = true; }
    else if (role === 'job') base = 'signed';
    else { base = 'inspection'; notInspected = role === 'new'; }
  }

  let current = base;
  // `behind` = the records say more than the stage does. Only what they prove is
  // said: an invoice is an invoice (not a finished job, it may be the deposit),
  // and "Paid in full", which opens the rating, still takes the stage.
  let behind = null;
  const owesNow = invoices.some(invoiceOwes);
  if (key !== 'lost' && IDX[base] < IDX.walkthrough) {
    const early = IDX[base] <= IDX.estimate;
    const finished = !!(L.installCompletedAt || L.completedAt) && !dayAhead;
    // A paid invoice counts only on a signed job: a returning customer's old
    // roof, paid off years ago, says nothing about the quote they have now.
    const billed = owesNow || (o.signed === true && invoices.some((i) => i && i.deleted !== true && Number(i.amountPaid) > 0));
    if (finished) { behind = 'finished'; base = owesNow ? 'payment' : 'walkthrough'; }
    else if (early && dayAhead) { behind = o.signed === true ? 'signed' : 'scheduled'; base = 'scheduled'; }
    else if (early && billed) { behind = 'billed'; base = 'payment'; }
    else if (early && o.signed === true) { behind = 'signed'; base = 'signed'; }
    else if (base === 'inspection' && o.quoted === true) { behind = 'quoted'; base = 'estimate'; }
    else if (!early && base !== 'build' && dayPassed) behind = 'day_passed';
    current = base;
  }
  const unsigned = !!behind && o.signed !== true && IDX[base] > IDX.signed && behind !== 'day_passed';
  let pending = false;
  let paidInFull = false;
  if (base === 'inspection') pending = notInspected;
  if (base === 'signed' && hasDate && !(behind === 'signed' && dayPassed)) current = 'scheduled';
  if (base === 'build') pending = true; // in progress, not done
  if (base === 'payment' && behind === 'billed') pending = true;
  else if (base === 'payment') {
    const owes = owesNow;
    if (key === 'collections' || key === 'invoiced' || owes) {
      current = 'payment'; pending = true;
    } else if (paidStage) {
      paidInFull = true;
      current = 'review';
      pending = !rated;
    } else {
      // e.g. deductible_collected with no final invoice out yet: the money
      // step has not started, so the job is still at the walkthrough.
      current = 'walkthrough';
    }
  }

  const ci = IDX[current];
  const steps = HOMEOWNER_PROGRESS_COPY.steps.map((s, i) => {
    let state = i < ci ? 'done' : (i === ci ? 'current' : 'upcoming');
    // Warranty paperwork is not issued on every job (repairs, gutters). Once
    // the job is past it, a missing cert is skipped, not shown as done.
    // On those jobs it is not promised ahead either: it joins the list once one is on file (J-135 A6).
    if (s.key === 'warranty' && state !== 'current' && !warrantyOnFile && (state === 'done' || !work.build)) state = 'skipped';
    // The stage was not kept up: tick off only what the records show happened.
    if (behind && state === 'done' && !_proven(s.key, { behind, unsigned, visited: o.visited === true || !notInspected })) state = 'skipped';
    return { key: s.key, label: behind === 'billed' && s.key === 'payment' ? s.any : _label(s, work), state };
  });
  const total = steps.filter((s) => s.state !== 'skipped').length;
  const doneCount = steps.filter((s) => s.state === 'done').length + (pending ? 0 : 1);

  const step = HOMEOWNER_PROGRESS_COPY.steps[ci];
  let blurb = step.blurb;
  if (current === 'inspection' && pending) blurb = step.upcoming;
  if (current === 'scheduled' && !hasDate) blurb = step.upcoming;
  if (current === 'signed' && behind) blurb = step.behind;
  if (behind === 'billed') blurb = owesNow ? step.owed : step.received;
  if (behind === 'day_passed') blurb = HOMEOWNER_PROGRESS_COPY.steps[IDX.scheduled].passed;

  // Billed early: whatever comes after the money is not next, the work is.
  // And a step this job leaves out is never named as next (Lincoln, 2026-12-30).
  const next = behind === 'billed' ? null : (HOMEOWNER_PROGRESS_COPY.steps.find((s, i) => i > ci && steps[i].state !== 'skipped') || null);
  return {
    currentKey: current,
    currentIndex: ci,
    currentLabel: behind === 'billed' ? step.any : _label(step, work),
    currentBlurb: _fill(blurb, o.repName, work),
    pending,
    paidInFull,
    paidLine: paidInFull ? HOMEOWNER_PROGRESS_COPY.steps[IDX.payment].paid : null,
    warrantyOnFile,
    steps,
    doneCount,
    total,
    nextKey: next ? next.key : null,
    nextLabel: next ? _label(next, work) : null,
    work,
    behind,
    unsigned,
    // A later day is still on the calendar (not today, not past).
    laterDay: hasDate && !!today && lastDay > today,
    dayPassed,
    // The first visit is still to come, and nothing on the calendar or signed says otherwise.
    canBookVisit: current === 'inspection' && pending && o.signed !== true && !hasDate,
  };
}

/** Paid in full — the ONE gate for the rating card, the rating submit, and
 *  the refer-a-friend card. */
function paidInFullFor(lead, invoices) {
  return resolveHomeownerProgress(lead, { invoices }).paidInFull;
}

/**
 * When did each step first happen? Indexes lead.stageHistory ({from, to,
 * timestamp}, written by docs/pro/js/stage-write.js commitStageChange) by the
 * step each entry's destination stage maps to, keeping the EARLIEST
 * timestamp — a bounce-back must not overwrite the date a later step was
 * first reached. Custom-stage entries carry no role in history, so they are
 * skipped. Timestamps are ISO strings, so string comparison is chronological.
 */
function milestoneDatesFor(lead) {
  const dates = {};
  const history = Array.isArray(lead && lead.stageHistory) ? lead.stageHistory : [];
  for (const h of history) {
    if (!h || !h.to || typeof h.timestamp !== 'string') continue;
    // A job marked "already completed" after the fact: the entry's timestamp
    // is when somebody TAPPED (it doubles as the Undo token); the day the job
    // actually finished is completedOn. The homeowner sees the real day.
    const when = (h.backfill === true && typeof h.completedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.completedOn))
      ? h.completedOn + 'T12:00:00.000Z' : h.timestamp;
    const k = stageKeyFor({ stage: h.to });
    // new/contacted are BEFORE the inspection; dating it by them would show
    // the day the lead came in as the day the roof was looked at.
    const step = k && !NOT_INSPECTED.has(k) && STAGE_TO_STEP[k];
    if (!step) continue;
    if (!(step in dates) || when < dates[step]) dates[step] = when;
  }
  return dates;
}

module.exports = {
  HOMEOWNER_PROGRESS_COPY,
  STAGE_TO_STEP,
  LEGACY_STAGE,
  STEP_KEYS,
  stageKeyFor,
  invoiceOwes,
  resolveHomeownerProgress,
  paidInFullFor,
  milestoneDatesFor,
};

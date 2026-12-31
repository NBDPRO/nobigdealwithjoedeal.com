/**
 * stage-write.js — the ONE safe way to change a lead's `stage` in Firestore.
 *
 * Foundation piece for the 2026-09-15 CRM stage-progression rework. Before
 * this file existed there were two independent implementations of "write a
 * new stage to Firestore":
 *
 *   - crm-pipeline.js's moveCard() (kanban drag/drop, context menu, list
 *     view) — a Firestore transaction with race guards (STAGE_RACE_NOOP /
 *     STAGE_RACE_LOST), stageRole stamping, an activity-log note, and an
 *     EmailDrip trigger.
 *   - customer-bootstrap.module.js's progressStage() ("Move to Next Stage"
 *     on the customer detail page) — a PLAIN updateDoc with no race
 *     protection at all, duplicating (by hand) the note + drip logic above.
 *
 * A rep on the kanban and a rep/customer-page session racing on the same
 * lead could silently last-write-wins clobber each other's stage change
 * through the second path. This module is the single choke point both
 * callers now go through, so every stage change gets the same transaction
 * safety, the same bookkeeping, and — going forward — the same required-
 * field gate and stage-entry checklist hook, in exactly one place.
 *
 * Pure-ish: reads Firebase helpers off `window.*` (the convention this app
 * already uses everywhere — doc/runTransaction/updateDoc/arrayUnion/
 * serverTimestamp/addDoc/collection are all wired onto `window` by both
 * dashboard-bootstrap.module.js and customer-bootstrap.module.js), so it
 * works unmodified from either page. No DOM, no board/render assumptions —
 * callers own all UI (optimistic render, toasts, reload-vs-in-place).
 */

/**
 * Who is making this stage change — read from the signed-in Firebase user AT
 * WRITE TIME (2026-10-03).
 *
 * Every stageHistory entry before 2026-09-15 says user "unknown" (the owner
 * tenant's whole history up to then — 19 of the 24 most recent entries the
 * 2026-10-03 audit read). moveCard built the actor from
 * window._currentUser?.email, a global only vault-auth.module.js (the vault
 * pages) ever sets, so on the dashboard it was always undefined. #1573 added
 * an auth.currentUser fallback, but callers still pass that dead global as
 * actorLabel, and nothing recorded the uid — a phone/custom-token sign-in
 * with no email would still say "unknown". Now: the uid always (`by`), plus
 * email and display name when the account has them; `user` keeps its old
 * meaning (a readable label) for every existing reader.
 *
 * @param {string} [labelOverride] an explicit label from the caller
 * @returns {{uid: (string|null), email: (string|null), name: (string|null), label: string}}
 */
export function stageActor(labelOverride) {
  const u = (window.auth && window.auth.currentUser)
    || (window._auth && window._auth.currentUser)
    || window._user
    || null;
  const uid = (u && u.uid) || null;
  const email = (u && u.email) || null;
  const name = (u && u.displayName) || null;
  const override = (typeof labelOverride === 'string' && labelOverride.trim()) ? labelOverride.trim() : null;
  return { uid, email, name, label: override || email || name || uid || 'unknown' };
}

// numbers-logic.js isSale({ stage }), copied for when window.NBDNumbers is not
// there: customer.html loads the rules on demand (2026-11-08), so a stage
// change can run before they land or after their fetch failed. Legacy display
// names fold first ('Approved' → contract_signed, 'won' → closed), as its
// canonStage does; without that a legacy 'Approved' sale read as no sale and
// got a fresh closedAt. tests/lazy-customer-numbers-logic-2026-11-08.test.js
// pins these lists to numbers-logic.js and the result to isSale.
const _SALE_WON_KEYS = ['closed', 'install_complete', 'final_photos', 'final_payment', 'deductible_collected', 'invoiced', 'collections', 'warranty_claim'];
const _SALE_JOB_KEYS = ['job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled', 'install_in_progress'];
const _SALE_VALID_ROLES = ['new', 'active', 'job', 'won', 'lost'];
const _SALE_LEGACY = {
  'new': 'new', 'new lead': 'new', 'inspected': 'inspected', 'estimate sent': 'estimate_submitted',
  'approved': 'contract_signed', 'in progress': 'install_in_progress', 'complete': 'closed', 'lost': 'lost',
  'contacted': 'contacted', 'negotiating': 'negotiating', 'closed won': 'closed', 'closed lost': 'lost',
  'won': 'closed', 'closed_won': 'closed', 'closed-won': 'closed'
};
function _saleWithoutRules(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const lower = s.toLowerCase();
  const k = !s ? 'new' : (_SALE_LEGACY[lower] || lower.replace(/[\s-]+/g, '_'));
  let r = null;
  if (typeof window.stageRole === 'function') {
    try { r = window.stageRole(k); } catch (_) { r = null; }
  }
  if (_SALE_VALID_ROLES.indexOf(r) === -1) {
    r = _SALE_WON_KEYS.indexOf(k) !== -1 ? 'won' : _SALE_JOB_KEYS.indexOf(k) !== -1 ? 'job' : k === 'lost' ? 'lost' : 'active';
  }
  if (r === 'won' || r === 'job') return true;
  if (r === 'lost') return false;
  return k === 'contract_signed';
}

// Appointment stamps (2026-12-17, Reports -> Seven basics): the FIRST move onto
// a stage that only comes after the visit records appointmentHeldAt (and
// appointmentSetAt if unset), once, server time; never replaced, no backfill.
// Same list as functions/job-spine-logic.js (tests/seven-basics-2026-12-17.test.js).
const _APPT_HELD_KEYS = [
  'inspected',
  'claim_filed', 'adjuster_meeting_scheduled', 'adjuster_inspection_done', 'scope_received',
  'estimate_submitted', 'supplement_requested', 'supplement_approved',
  'estimate_sent_cash', 'negotiating', 'prequal_sent', 'loan_approved',
  'service_quoted', 'service_approved', 'contract_signed',
];
function _apptHeldStage(key, role) {
  return _APPT_HELD_KEYS.indexOf(key) !== -1 || role === 'job' || (role === 'won' && key !== 'warranty_claim');
}
function _apptStamps(newStage, role, cur, ts) {
  const out = {};
  const k = String(newStage == null ? '' : newStage).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!_apptHeldStage(k, role)) return out;
  if (!(cur && cur.appointmentHeldAt)) out.appointmentHeldAt = ts;
  if (!(cur && cur.appointmentSetAt)) out.appointmentSetAt = ts;
  return out;
}

/**
 * Commit a stage change transactionally, with the same race guards
 * moveCard() has always used.
 *
 * @param {string} id                the lead id
 * @param {string} newStage          destination stage key
 * @param {string} oldStage          the stage the caller believes the lead
 *                                    is currently on (used for the
 *                                    STAGE_RACE_LOST check and the history
 *                                    entry's `from`)
 * @param {Object} [opts]
 * @param {boolean} [opts.isLostMove]   stamp closedAt/lostReason
 * @param {string}  [opts.lostReason]
 * @param {Object}  [opts.lostFields]   { lostReasonKey, lostReason,
 *   lostReasonNote } from the required lost-reason picker
 *   (lost-reason-picker.js / numbers-logic.js lostReasonFields). A lost move
 *   with no reason and no reason already on the lead is refused with
 *   'LOST_REASON_REQUIRED' (2026-10-04: every loss carries a reason).
 * @param {boolean} [opts.isDrag]       true ONLY for genuine drag-and-drop
 *   call sites where `newStage` is a COLUMN key, not necessarily an exact
 *   stage match — enables the column-collapse NOOP guard. See moveCard's
 *   own isDrag doc-comment in crm-pipeline.js for the full rationale; this
 *   flag exists here only so callers keep that exact behavior, not to
 *   re-explain it.
 * @param {string}  [opts.actorLabel]   'user' field for the history event
 *                                       (defaults to the signed-in user's
 *                                       email)
 * @param {boolean} [opts.canWait]      the caller can show a move that is
 *   waiting: with no signal the move is kept on this phone (stage-outbox.js)
 *   and this resolves { queued: true } instead of throwing. opts.lead is the
 *   record on screen, for the checks made when it is sent.
 * @param {string}  [opts.at]           when the move was made (ISO); it names
 *   the move, so one that already landed is never written again
 * @param {Object}  [opts.late]         the waiting move being sent now
 * @returns {Promise<{historyEvent: Object, enteredWon: boolean}>} resolves once the transaction
 *   (or fallback plain write), the activity note, and the drip trigger have
 *   all been attempted. Activity-note and drip failures are swallowed
 *   (console.warn only) — matching both prior implementations, since
 *   neither should block the stage write itself from succeeding.
 * @throws {Error} with `.message` one of:
 *   - 'STAGE_RACE_NOOP'  — another tab/session already landed on this exact
 *     stage (or, for a drag move, the same visible column). Nothing to do;
 *     the caller should treat the destination as already-correct.
 *   - 'STAGE_RACE_LOST'  — another tab/session moved the lead to a
 *     DIFFERENT stage since the caller's `oldStage` snapshot. The caller
 *     must NOT re-apply its own move; refresh from Firestore instead.
 *   - anything else — a genuine write failure (offline, rules denial, …).
 */
export async function commitStageChange(id, newStage, oldStage, opts) {
  opts = opts || {};
  if (opts.canWait) return _commitOrKeep(id, newStage, oldStage, opts);
  const late = opts.late || null;
  let landedBefore = false;
  const isDrag = !!opts.isDrag;
  const isLostMove = !!opts.isLostMove;
  const lostFields = (opts.lostFields && typeof opts.lostFields === 'object' && opts.lostFields.lostReason) ? opts.lostFields : null;
  const lostReason = (lostFields && lostFields.lostReason) || opts.lostReason || null;
  // jobType (2026-09-15): threaded through from the caller's already-loaded
  // lead object so the StageChecklist hook below can pick the right
  // per-track action (STAGE_ACTIONS is jobType-scoped) without this
  // function re-fetching the lead doc just to read one field.
  const jobType = opts.jobType || null;

  // Already-completed backfill (2026-10-13, Jo: "say already completed on
  // anything that missed scheduling and it forwards it to the next stage").
  // A QUIET move onto install_complete for a job that was finished without
  // ever being scheduled in the app: it stamps the real completion date
  // (completedAt — the field winback / anniversary / social-studio /
  // agent-mcp already read), marks the lead completedBackfill (the quiet flag
  // every after-install automation checks), and fires NO customer-facing
  // side effect from here (no drip toast, no Before & After report). The
  // required-field gate lives in moveCard, not here, so this path never
  // blocks on a skipped intermediate stage — the caller records what it
  // bypassed in opts.backfill.skipped / .unchecked (history + note only).
  // opts.backfill = { date: 'YYYY-MM-DD', skipped?: string[], unchecked?: string[], today?: 'YYYY-MM-DD' }
  const backfill = (opts.backfill && typeof opts.backfill === 'object') ? opts.backfill : null;
  let backfillAt = null;
  let backfillDate = '';
  let backfillResult = null;
  let lostUndo = null;
  if (backfill) {
    if (newStage !== 'install_complete') throw new Error('BACKFILL_STAGE_INVALID');
    // The race guards and the Undo token only mean something inside a
    // transaction; without one (a page that never exposed runTransaction)
    // refuse rather than write a completion with no way back.
    if (typeof window.runTransaction !== 'function') throw new Error('BACKFILL_NEEDS_TRANSACTION');
    if (completionDateIssue(backfill.date, backfill.today)) throw new Error('BACKFILL_DATE_INVALID');
    backfillDate = String(backfill.date).trim();
    const _p = backfillDate.split('-').map(Number);
    backfillAt = new Date(_p[0], _p[1] - 1, _p[2], 12, 0, 0);   // local noon: the same calendar day in every US zone
  }
  const _names = (a) => (Array.isArray(a) ? a : []).map((x) => String(x == null ? '' : x).slice(0, 60)).filter(Boolean).slice(0, 12);

  const actor = stageActor(opts.actorLabel);
  const historyEvent = {
    from: oldStage,
    to: newStage,
    timestamp: opts.at || new Date().toISOString(),
    user: actor.label,
    by: actor.uid,
  };
  if (actor.email) historyEvent.byEmail = actor.email;
  if (actor.name) historyEvent.byName = actor.name;
  if (isLostMove && lostReason) historyEvent.lostReason = lostReason;
  if (backfill) {
    historyEvent.backfill = true;
    historyEvent.completedOn = backfillDate;
    historyEvent.reason = 'missed_scheduling';
    const _sk = _names(backfill.skipped);
    const _un = _names(backfill.unchecked);
    if (_sk.length) historyEvent.skipped = _sk;
    if (_un.length) historyEvent.unchecked = _un;
  }

  const leadRef = window.doc(window.db, 'leads', id);
  // Won-stage close stamp (2026-10-03 data audit: 10 won leads had no
  // closedAt — only a LOST move stamped it, so a deal dragged to Install
  // Complete / Final Payment / Closed carried no close date and fell out of
  // every "closed this month" read that keys on it). Entering a won stage
  // stamps closedAt unless the lead was already won with a close date (a
  // won → won step is not a second close). Set inside the transaction from
  // the server copy, so a stale local snapshot can't double-stamp.
  const _roleOf = (k) => (typeof window.stageRole === 'function' ? window.stageRole(k) : null);
  const enteringWon = _roleOf(newStage) === 'won';
  let enteredWon = false;
  // The close date is the SALE (2026-10-04, Jo 2026-09-15: a signed contract
  // IS a job): entering contract signed, a job stage or a won stage stamps
  // closedAt unless the lead was already a sale with a date. Same rule as
  // functions/stage-roles.js needsClosedAt and numbers-logic.js isSale.
  const _N = window.NBDNumbers;
  const _isSale = (k) => {
    if (_N && typeof _N.isSale === 'function') return _N.isSale({ stage: k });
    return _saleWithoutRules(k);
  };
  const enteringSale = _isSale(newStage);
  // Sold package: carry the homeowner's accepted pick onto soldTier at the
  // sale when nothing has set one yet (the spine does the same server-side).
  const _TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
  const _soldTierPatch = (cur) => {
    if (!enteringSale || !cur || _TIERS.indexOf(String(cur.soldTier || '').toLowerCase()) !== -1) return null;
    const t = String(cur.acceptedTier || '').toLowerCase();
    return _TIERS.indexOf(t) !== -1 ? { soldTier: t, soldTierSource: 'deal_room' } : null;
  };
  const _lostPayload = (cur) => {
    const reason = lostReason || (cur && cur.lostReason) || null;
    if (!reason) throw new Error('LOST_REASON_REQUIRED');
    const out = { lostReason: reason };
    if (lostFields) {
      out.lostReasonKey = lostFields.lostReasonKey || null;
      out.lostReasonNote = lostFields.lostReasonNote || null;
    }
    return out;
  };

  // Backfill: the completion fields, written in the SAME patch as the stage so
  // a half-applied backfill (stage moved, date missing) cannot exist. prev is
  // read from the server copy inside the transaction — it is what Undo puts
  // back. completedBackfill.token is this write's history timestamp: Undo
  // only fires while that token is still on the lead (nothing moved it since).
  const _backfillPatch = (payload, cur) => {
    const prev = {};
    payload.completedAt = backfillAt;
    payload.stageStartedAt = backfillAt;          // it entered Install Done on the day it finished
    payload.completedBackfill = {
      date: backfillDate, quiet: true, reason: 'missed_scheduling',
      by: actor.label, byUid: actor.uid, at: window.serverTimestamp(),
      token: historyEvent.timestamp, fromStage: (cur && cur.stage) || oldStage || null,
    };
    ['stage', 'stageRole', 'stageStartedAt', 'closedAt', 'completedAt', 'completedBackfill', 'soldTier', 'soldTierSource'].forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(payload, k)) prev[k] = (cur && cur[k] !== undefined) ? cur[k] : null;
    });
    if (!prev.stage) prev.stage = oldStage || null;
    return { prev, token: historyEvent.timestamp, date: backfillDate };
  };

  if (typeof window.runTransaction === 'function') {
    await window.runTransaction(window.db, async (tx) => {
      const snap = await tx.get(leadRef);
      if (!snap.exists()) throw new Error('Lead not found');
      const cur = snap.data() || {};
      if (late) {
        const why = waitingMoveIssue(cur, late);
        landedBefore = why === 'landed' ? (cur.stage === newStage ? 'here' : 'moved on') : false;
        if (landedBefore) return;
        if (why) throw _waitingMoveError(why, cur, late);
      } else if (opts.at && _hasEntry(cur, opts.at, newStage)) {
        throw new Error('STAGE_RACE_NOOP');   // this very move landed while its answer was lost
      }

      // Column-collapse NOOP — drag-only. See moveCard's own comment in
      // crm-pipeline.js for the full history; kept identical here so a
      // dropped-on-its-own-column card behaves the same from either page.
      const _keys = window._stageKeys;
      const _curCol = (isDrag && typeof window.resolveColumn === 'function' && Array.isArray(_keys) && _keys.length)
        ? window.resolveColumn(cur.stage, _keys) : cur.stage;
      if (cur.stage === newStage || _curCol === newStage) {
        throw new Error('STAGE_RACE_NOOP');
      }
      // Only enforce the from-stage check when the caller actually has one
      // recorded — an optimistic-inserted lead can have an undefined local
      // `oldStage` even though Firestore already settled elsewhere.
      if (oldStage && cur.stage && cur.stage !== oldStage) {
        throw new Error('STAGE_RACE_LOST');
      }

      const payload = {
        stage: newStage,
        ...(window.stageRole ? { stageRole: window.stageRole(newStage) } : {}),
        updatedAt: window.serverTimestamp(),
        stageStartedAt: window.serverTimestamp(),
        stageHistory: window.arrayUnion(historyEvent),
      };
      if (isLostMove) {
        payload.closedAt = window.serverTimestamp();
        Object.assign(payload, _lostPayload(cur));
      } else if (enteringSale && (!cur.closedAt || !_isSale(cur.stage))) {
        payload.closedAt = window.serverTimestamp();
      }
      // Install-complete date (2026-11-09): the FIRST move onto Install Done
      // records when, once. stageStartedAt was the only date and the next
      // move overwrites it. A stored date is never replaced (read from the
      // server copy here); the quiet backfill carries its own day in
      // completedAt. job-spine-logic.js movePayload does the same server-side.
      if (newStage === 'install_complete' && !backfill && !cur.installCompletedAt) {
        payload.installCompletedAt = window.serverTimestamp();
      }
      // Roof check set / held, once; not on a lost move or the quiet backfill.
      if (!isLostMove && !backfill) Object.assign(payload, _apptStamps(newStage, _roleOf(newStage), cur, window.serverTimestamp()));
      const _tier = _soldTierPatch(cur);
      if (_tier) Object.assign(payload, _tier);
      if (backfill) backfillResult = _backfillPatch(payload, cur);
      else if (cur.completedBackfill && _roleOf(newStage) !== 'won' && _roleOf(newStage) !== 'lost') {
        // A job marked "already completed" is dragged BACK to open work: the
        // completion claim (and the quiet flag with it) no longer holds, and
        // the real completion — when it comes — must not stay muted.
        payload.completedBackfill = null;
        payload.completedAt = null;
      }
      enteredWon = enteringWon && _roleOf(cur.stage) !== 'won';
      // A lost move records what it replaces, read from the server copy, so
      // undoLostMove can put the lead back exactly (2026-12-10, catch-up
      // "Not a win" Undo). keys: every field this patch sets but the
      // bookkeeping two; prev holds the old values of those that existed.
      if (isLostMove) {
        const keys = Object.keys(payload).filter((k) => k !== 'updatedAt' && k !== 'stageHistory');
        const prev = {};
        keys.forEach((k) => { if (Object.prototype.hasOwnProperty.call(cur, k)) prev[k] = cur[k]; });
        lostUndo = { keys, prev, token: historyEvent.timestamp };
      }
      if (late) _asOf(payload, late.at);
      tx.update(leadRef, payload);
    });
  } else {
    // Fallback for a page where runTransaction isn't exposed — no race
    // protection, but every other write is identical.
    const payload = {
      stage: newStage,
      ...(window.stageRole ? { stageRole: window.stageRole(newStage) } : {}),
      updatedAt: window.serverTimestamp(),
      stageStartedAt: window.serverTimestamp(),
      stageHistory: window.arrayUnion(historyEvent),
    };
    if (isLostMove) {
      payload.closedAt = window.serverTimestamp();
      Object.assign(payload, _lostPayload(null));
    } else if (enteringSale && !_isSale(oldStage)) {
      // No server read on this path: the caller's oldStage decides.
      payload.closedAt = window.serverTimestamp();
    }
    if (backfill) backfillResult = _backfillPatch(payload, null);
    enteredWon = enteringWon && _roleOf(oldStage) !== 'won';
    await window.updateDoc(leadRef, payload);
  }

  if (late) return _afterWaitingMove(id, newStage, oldStage, jobType, { historyEvent, enteredWon }, landedBefore);

  // Activity-log note. Best-effort: a note-write failure shouldn't undo a
  // successful stage change.
  try {
    const label = (typeof window.stageLabel === 'function' ? window.stageLabel(newStage) : null)
      || (window.STAGE_META && window.STAGE_META[newStage] && window.STAGE_META[newStage].label)
      || newStage;
    await window.addDoc(window.collection(window.db, 'notes'), {
      leadId: id,
      userId: window._user?.uid || window.auth?.currentUser?.uid || null,
      text: backfill
        ? ("Marked already completed on " + completionLabel(backfillDate) + " (missed scheduling)"
          + (_names(backfill.skipped).length ? " — skipped " + _names(backfill.skipped).join(", ") : "")
          + (_names(backfill.unchecked).length ? "; not checked: " + _names(backfill.unchecked).join(", ") : ""))
        : `Stage moved to "${label}"`,
      type: 'stage_change',
      createdAt: window.serverTimestamp(),
      createdBy: window._user?.email || window.auth?.currentUser?.email || 'system',
    });
  } catch (e) { console.warn('[stage-write] activity note failed:', e && e.message); }

  // Email drip automation.
  try {
    if (!backfill && window.EmailDrip && typeof window.EmailDrip.onStageChange === 'function') {
      window.EmailDrip.onStageChange(id, oldStage, newStage);
    }
  } catch (e) { console.warn('[stage-write] drip trigger failed:', e && e.message); }

  // Stage-entry auto-task (2026-09-15 driven-UX foundation) — the actual
  // "drives the work" mechanism: the lead's #1 next action for its NEW
  // stage shows up as a real task without the rep opening the board.
  // Not awaited, same as the drip above — this is a side effect of a
  // stage change that already succeeded, not a precondition for it.
  // stage-checklist.js's own top-level try/catch means this never rejects.
  try {
    if (window.StageChecklist && typeof window.StageChecklist.onStageChange === 'function') {
      window.StageChecklist.onStageChange(id, oldStage, newStage, jobType);
    }
  } catch (e) { console.warn('[stage-write] stage-checklist trigger failed:', e && e.message); }

  // Before & After report on install complete (2026-10-04). Not awaited:
  // a side effect of a stage change that already succeeded.
  // Quiet backfill: a long-finished job must not file a homeowner report.
  try { if (!backfill) autoBeforeAfterOnStage(id, oldStage, newStage); }
  catch (e) { console.warn('[stage-write] before/after trigger failed:', e && e.message); }

  // Production flow (2026-10-04, production.js): a soft warning when a job
  // reaches Final Photos with no After photos (the move has already gone
  // through — it warns, never blocks), and the "After photos + walkthrough"
  // checklist task on entering Install Done. Not awaited, best-effort.
  try {
    if (window.NBDProduction && typeof window.NBDProduction.onStageChange === 'function') {
      window.NBDProduction.onStageChange(id, oldStage, newStage);
    }
  } catch (e) { console.warn('[stage-write] production hook failed:', e && e.message); }

  // enteredWon: this move took the lead from a non-won stage onto a won one —
  // the caller's cue to offer "Create invoice" (crm-pipeline.js moveCard).
  const out = backfillResult ? { historyEvent, enteredWon, backfill: backfillResult } : { historyEvent, enteredWon };
  if (lostUndo) out.lostUndo = lostUndo;
  return out;
}

// ── Moves made with no signal (2026-12-29, stage-outbox.js) ─────────────

const _entryTime = (h) => (h && (h.timestamp || h.at)) || '';
function _hasEntry(cur, at, to) {
  return (Array.isArray(cur && cur.stageHistory) ? cur.stageHistory : []).some((h) => h && h.timestamp === at && h.to === to);
}

// The live move first; kept on this phone when there is no signal, when the
// signal goes on the way, or when no answer comes. An earlier move of the same
// customer still waiting: this one goes behind it, never past it.
async function _commitOrKeep(id, newStage, oldStage, opts) {
  const box = window.NBDStageOutbox;
  const at = new Date().toISOString();
  const live = Object.assign({}, opts, { canWait: false });
  if (!box || !box.usable()) return commitStageChange(id, newStage, oldStage, live);
  const keep = (tried) => {
    // The two checks the transaction makes from the lead itself, made from the copy on screen.
    if (newStage === oldStage || (opts.isDrag && typeof window.resolveColumn === 'function' && Array.isArray(window._stageKeys)
      && window._stageKeys.length && window.resolveColumn(oldStage, window._stageKeys) === newStage)) throw new Error('STAGE_RACE_NOOP');
    const f = opts.lostFields;
    const reason = (f && f.lostReason) || opts.lostReason || null;
    if (opts.isLostMove && !reason && !(opts.lead && opts.lead.lostReason)) throw new Error('LOST_REASON_REQUIRED');
    return box.keep({
      leadId: id, from: oldStage, to: newStage, at, isLost: !!opts.isLostMove, jobType: opts.jobType || null, drag: !!opts.isDrag,
      lost: reason ? { lostReason: reason, lostReasonKey: (f && f.lostReasonKey) || null, lostReasonNote: (f && f.lostReasonNote) || null } : null,
    }, { lead: opts.lead || null, tried });
  };
  if (box.offline() || box.waiting(id).length) return keep(false);
  live.at = at;
  const attempt = commitStageChange(id, newStage, oldStage, live);
  const SLOW = {};
  let timer;
  try {
    const r = await Promise.race([attempt, new Promise((res) => { timer = setTimeout(() => res(SLOW), box.SLOW_MS); })]);
    if (r !== SLOW) return r;
  } catch (e) {
    const lost = box.offline() || /unavailable|deadline-exceeded/.test(String((e && e.code) || '')) || /client is offline/i.test(String((e && e.message) || ''));
    if (!lost || /^STAGE_RACE_|^LOST_REASON/.test(String((e && e.message) || ''))) throw e;
    return keep(true);
  } finally { clearTimeout(timer); }
  const kept = keep(true);
  box.follow(kept.id, attempt);
  return kept;
}

/**
 * PURE. May a move that waited on a phone still be made on the record as it
 * is on the server now? '' = yes; 'landed' = it already was; else why not.
 * The later stage always wins over the one that waited.
 */
export function waitingMoveIssue(cur, m) {
  if (!cur || cur.deleted === true) return 'STAGE_LEAD_GONE';
  if (_hasEntry(cur, m.at, m.to)) return 'landed';
  // Another job became the customer's current one: this stage is not that job's.
  if (m.activeJobId && cur.activeJobId && m.activeJobId !== cur.activeJobId) return 'STAGE_RACE_LOST';
  if (cur.stage === m.to) return 'STAGE_RACE_NOOP';
  if (m.from && cur.stage && cur.stage !== m.from) return 'STAGE_RACE_LOST';
  // Moved away and back meanwhile: the same stage, but a move this person never saw.
  const unseen = (Array.isArray(cur.stageHistory) ? cur.stageHistory : []).some((h) => {
    const t = _entryTime(h);
    return typeof m.seen === 'string' && typeof t === 'string' && t > m.seen && !(h.by && h.by === m.uid && t <= m.at);
  });
  if (unseen) return 'STAGE_RACE_LOST';
  if (_emptied(cur, m).length) return 'STAGE_NEEDS_FIELDS';
  if (m.isLost && !(m.lost && m.lost.lostReason) && !cur.lostReason) return 'LOST_REASON_REQUIRED';
  return '';
}
function _emptied(cur, m) {
  return (m.need || []).filter((f) => cur[f] === undefined || cur[f] === null || cur[f] === '' || (Array.isArray(cur[f]) && !cur[f].length));
}
function _waitingMoveError(why, cur, m, who) {
  const c = cur || {}, p = who || c;
  return Object.assign(new Error(why), {
    current: { stage: c.stage || null, firstName: p.firstName, lastName: p.lastName, address: p.address, missing: why === 'STAGE_NEEDS_FIELDS' ? _emptied(c, m) : [] },
  });
}

// The dates a move stamps are the day it was made, not the minute it was sent.
function _asOf(payload, at) {
  ['stageStartedAt', 'closedAt', 'installCompletedAt', 'appointmentHeldAt', 'appointmentSetAt'].forEach((k) => {
    if (payload[k]) payload[k] = new Date(at);
  });
}

// What follows a move, for one that waited. The note is dated when the move was made and handed to Firestore's own
// queue; no "draft an email" toast hours later. A move that had landed before gets only what cannot double (tasks have
// fixed ids), and nothing when the record has moved on since.
async function _afterWaitingMove(id, newStage, oldStage, jobType, out, landedBefore) {
  if (!landedBefore) {
    try {
      const label = (typeof window.stageLabel === 'function' ? window.stageLabel(newStage) : null) || newStage;
      window.addDoc(window.collection(window.db, 'notes'), {
        leadId: id,
        userId: window._user?.uid || window.auth?.currentUser?.uid || null,
        text: `Stage moved to "${label}"`,
        type: 'stage_change',
        createdAt: new Date(out.historyEvent.timestamp),
        createdBy: window._user?.email || window.auth?.currentUser?.email || 'system',
      }).catch((e) => console.warn('[stage-write] activity note failed:', e && e.message));
    } catch (e) { console.warn('[stage-write] activity note failed:', e && e.message); }
    try { autoBeforeAfterOnStage(id, oldStage, newStage); }
    catch (e) { console.warn('[stage-write] before/after trigger failed:', e && e.message); }
  }
  if (landedBefore === 'moved on') return out;
  // Awaited, for a while: the next waiting move of this customer closes the tasks this one opens.
  const jobs = [];
  try { if (window.StageChecklist) jobs.push(window.StageChecklist.onStageChange(id, oldStage, newStage, jobType)); } catch (_) { /* best-effort */ }
  try { if (window.NBDProduction) jobs.push(window.NBDProduction.onStageChange(id, oldStage, newStage)); } catch (_) { /* best-effort */ }
  await Promise.race([Promise.allSettled(jobs), new Promise((r) => setTimeout(r, 6000))]);
  return out;
}

/** Send one waiting move (stage-outbox.js flush). Throws as commitStageChange does, with e.current on a refusal. */
export async function sendWaitingMove(m) {
  if (m.jobId) return _sendWaitingJobMove(m);
  return commitStageChange(m.leadId, m.to, m.from, {
    late: m, at: m.at, isLostMove: !!m.isLost, lostFields: m.lost || null, jobType: m.jobType || null,
  });
}

// A move of one of the customer's OTHER jobs: the patch crm-pipeline.js
// _moveJobCard writes, on leads/{id}/jobs/{jobId}, behind the same checks.
async function _sendWaitingJobMove(m) {
  const leadRef = window.doc(window.db, 'leads', m.leadId);
  const jobRef = window.doc(window.db, 'leads', m.leadId, 'jobs', m.jobId);
  const actor = stageActor();
  const historyEvent = { from: m.from, to: m.to, timestamp: m.at, at: m.at, user: actor.label, by: actor.uid, drag: !!m.drag, via: 'board' };
  if (actor.email) historyEvent.byEmail = actor.email;
  if (actor.name) historyEvent.byName = actor.name;
  const N = window.NBDNumbers;
  const isSale = (k) => (N && typeof N.isSale === 'function' ? N.isSale({ stage: k }) : _saleWithoutRules(k));
  const role = typeof window.stageRole === 'function' ? window.stageRole(m.to) : null;
  await window.runTransaction(window.db, async (tx) => {
    const ls = await tx.get(leadRef);
    const js = await tx.get(jobRef);
    const lead = ls.exists() ? (ls.data() || {}) : null;
    const cur = js.exists() ? (js.data() || {}) : null;
    let why = !lead || lead.deleted === true ? 'STAGE_LEAD_GONE' : waitingMoveIssue(cur, m);
    // It is the customer's current job now: its stage lives on the customer.
    if (!why && lead.activeJobId === m.jobId) why = 'STAGE_RACE_LOST';
    if (why === 'landed') return;
    if (why) throw _waitingMoveError(why, cur, m, lead);
    const payload = {
      stage: m.to, stageStartedAt: true, updatedAt: window.serverTimestamp(), stageHistory: window.arrayUnion(historyEvent),
      ...(role ? { stageRole: role } : {}),
    };
    if (m.isLost) Object.assign(payload, m.lost || {}, { closedAt: true });
    else if (isSale(m.to) && (!cur.closedAt || !isSale(cur.stage))) payload.closedAt = true;
    if (m.to === 'install_complete' && !cur.installCompletedAt) payload.installCompletedAt = true;
    _asOf(payload, m.at);
    tx.update(jobRef, payload);
  });
  window.NBDProduction?.jobClosed?.(m.leadId, m.to, m.jobId);
  return { historyEvent, enteredWon: false };
}

/**
 * Undo a lost move: put the lead back EXACTLY as it was before it (2026-12-10).
 * snap is commitStageChange's result.lostUndo. Every field the lost move set
 * gets its old value back, or is removed when it was not there; the lost
 * move's own stageHistory entry is taken off. Nothing else: no history entry,
 * no note, no drip, no checklist task, no production or Before & After hook —
 * a restore is not a stage move. Only while the lead is still exactly where
 * that move left it (stage lost, its history entry still the last one);
 * otherwise throws 'UNDO_STALE' and writes nothing. Transaction only.
 * @param {string} id
 * @param {{keys: string[], prev: Object, token: string}} snap
 * @returns {Promise<{stage: string, restored: Object, removed: string[]}>}
 */
export async function undoLostMove(id, snap) {
  if (!id || !snap || !snap.token || !Array.isArray(snap.keys) || !snap.prev || typeof snap.prev !== 'object' || !snap.prev.stage) {
    throw new Error('UNDO_UNAVAILABLE');
  }
  if (typeof window.runTransaction !== 'function') throw new Error('UNDO_UNAVAILABLE');
  const leadRef = window.doc(window.db, 'leads', id);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const restored = {}, removed = [];
  await window.runTransaction(window.db, async (tx) => {
    const s = await tx.get(leadRef);
    if (!s.exists()) throw new Error('Lead not found');
    const cur = s.data() || {};
    const hist = Array.isArray(cur.stageHistory) ? cur.stageHistory : [];
    const last = hist[hist.length - 1];
    if (cur.stage !== 'lost' || !last || last.timestamp !== snap.token || last.to !== 'lost') throw new Error('UNDO_STALE');
    // One set of the whole document read in this transaction: the fields the
    // lost move added are left out, every other field is written back as read.
    const next = Object.assign({}, cur);
    snap.keys.forEach((k) => {
      if (has(snap.prev, k)) { next[k] = snap.prev[k]; restored[k] = snap.prev[k]; }
      else { delete next[k]; removed.push(k); }
    });
    next.stageHistory = hist.slice(0, -1);
    next.updatedAt = window.serverTimestamp();
    tx.set(leadRef, next);
  });
  return { stage: snap.prev.stage, restored, removed };
}

/**
 * Should a one-tap stage move stop and ask first? (2026-10-08, phone audit
 * 2026-10-07 #10: every "→ Move to <next>" asked "Move customer to X?", two
 * taps for one action, while a kanban drag never asked.)
 *
 * A normal move just moves; the caller offers a few seconds of Undo instead.
 * Ask only when the move is one to think twice about:
 *   - a warning applies — the 3-day cancellation window (NBDJurisdiction
 *     workStartWarning) or any other caller-supplied warning text;
 *   - the destination is destructive: Lost, Archived, Cancelled (by key or
 *     by stage role), which close the job out.
 * Pure: no DOM, no Firestore.
 *
 * @param {string} nextStage destination stage key
 * @param {{warning?: string, role?: string}} [opts] warning text; the
 *   destination's stage role when the caller knows it (window.stageRole)
 * @returns {boolean}
 */
export function stageMoveNeedsConfirm(nextStage, opts) {
  const o = opts || {};
  if (o.warning && String(o.warning).trim()) return true;
  const role = String(o.role || '').toLowerCase();
  if (role === 'lost' || role === 'archived' || role === 'cancelled') return true;
  const key = String(nextStage || '').toLowerCase();
  return /(^|[_\s-])(lost|archived?|cancell?ed)($|[_\s-])/.test(key);
}

/**
 * When a lead moves ONTO install_complete, hand it to photo-report.js's
 * NBDAutoBeforeAfter (lazy `photos` bundle), which files the homeowner
 * Before & After report in Documents — or, with no After photo yet, waits
 * for the first one. Returns true when it fired. Never throws, never awaits.
 */
export function autoBeforeAfterOnStage(id, oldStage, newStage) {
  if (!id || newStage !== 'install_complete' || oldStage === 'install_complete') return false;
  const run = () => {
    const ba = window.NBDAutoBeforeAfter;
    if (ba && typeof ba.onInstallComplete === 'function') {
      Promise.resolve(ba.onInstallComplete(id)).catch((e) =>
        console.warn('[stage-write] before/after report failed:', e && e.message));
    }
  };
  if (window.NBDAutoBeforeAfter) { run(); return true; }
  const loader = window.ScriptLoader;
  if (loader && typeof loader.loadBundle === 'function') {
    Promise.resolve(loader.loadBundle('photos')).then(run).catch(() => {});
    return true;
  }
  return false;
}

/**
 * Why a completion date is not acceptable, or '' when it is. Pure.
 * 'malformed' (not a real YYYY-MM-DD calendar day), 'future' (after today —
 * "already completed" cannot be tomorrow), 'too-old' (before 2015).
 * @param {string} ymd
 * @param {string} [today] YYYY-MM-DD; defaults to the device's local day
 */
export function completionDateIssue(ymd, today) {
  const s = String(ymd == null ? '' : ymd).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return 'malformed';
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return 'malformed';
  let t = String(today == null ? '' : today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const n = new Date();
    t = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
  }
  if (s > t) return 'future';
  if (y < 2015) return 'too-old';
  return '';
}

/** 'YYYY-MM-DD' → 'Oct 2, 2026' (no Date/timezone involved). Pure. */
export function completionLabel(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return String(ymd || '');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return (MON[+m[2] - 1] || m[2]) + ' ' + (+m[3]) + ', ' + m[1];
}

/**
 * Undo an "already completed" backfill: put back the stage and the fields
 * that write replaced, and clear completedAt / completedBackfill — but ONLY
 * while the lead is still exactly as that write left it (stage still
 * install_complete and completedBackfill.token still the one this write
 * minted). Anything else having moved the lead since → throws 'UNDO_STALE'
 * and writes nothing. Cleared fields go back to null (the app reads null and
 * absent alike). Appends an undo event to stageHistory; never deletes one.
 * @param {string} id
 * @param {{prev: Object, token: string, date?: string}} snap commitStageChange's result.backfill
 * @returns {Promise<{stage: string}>}
 */
export async function undoBackfillCompletion(id, snap) {
  if (!id || !snap || !snap.token || !snap.prev || typeof snap.prev !== 'object' || !snap.prev.stage) {
    throw new Error('UNDO_UNAVAILABLE');
  }
  const actor = stageActor();
  const leadRef = window.doc(window.db, 'leads', id);
  const KEYS = ['stage', 'stageRole', 'stageStartedAt', 'closedAt', 'completedAt', 'completedBackfill', 'soldTier', 'soldTierSource'];
  const event = {
    from: 'install_complete', to: snap.prev.stage, timestamp: new Date().toISOString(),
    user: actor.label, by: actor.uid, backfillUndo: true, undoOf: snap.token,
  };
  if (actor.email) event.byEmail = actor.email;
  if (actor.name) event.byName = actor.name;
  const build = (cur) => {
    const bf = cur && cur.completedBackfill;
    if (!cur || cur.stage !== 'install_complete' || !bf || bf.token !== snap.token) throw new Error('UNDO_STALE');
    const patch = {};
    KEYS.forEach((k) => {
      if (Object.prototype.hasOwnProperty.call(snap.prev, k)) patch[k] = snap.prev[k] === undefined ? null : snap.prev[k];
    });
    patch.completedAt = Object.prototype.hasOwnProperty.call(snap.prev, 'completedAt') ? (snap.prev.completedAt || null) : null;
    patch.completedBackfill = null;
    patch.updatedAt = window.serverTimestamp();
    patch.stageHistory = window.arrayUnion(event);
    return patch;
  };
  // The token check is only atomic inside a transaction: no fallback write.
  if (typeof window.runTransaction !== 'function') throw new Error('UNDO_UNAVAILABLE');
  await window.runTransaction(window.db, async (tx) => {
    const s = await tx.get(leadRef);
    if (!s.exists()) throw new Error('Lead not found');
    tx.update(leadRef, build(s.data() || {}));
  });
  try {
    const label = (typeof window.stageLabel === 'function' ? window.stageLabel(snap.prev.stage) : null)
      || (window.STAGE_META && window.STAGE_META[snap.prev.stage] && window.STAGE_META[snap.prev.stage].label)
      || snap.prev.stage;
    await window.addDoc(window.collection(window.db, 'notes'), {
      leadId: id,
      userId: window._user?.uid || window.auth?.currentUser?.uid || null,
      text: 'Undid "already completed" - back to "' + label + '"',
      type: 'stage_change',
      createdAt: window.serverTimestamp(),
      createdBy: window._user?.email || window.auth?.currentUser?.email || 'system',
    });
  } catch (e) { console.warn('[stage-write] undo note failed:', e && e.message); }
  return { stage: snap.prev.stage };
}

/**
 * schedule-planner-logic.js — the pure half of the "Plan jobs" list on the
 * Schedule view (js/schedule-planner.js).
 *
 * Jo (2026-09-29), after Google Calendar went live with one event: "I haven't
 * been tracking schedule … I need to start filling it in from my memory and
 * real schedule for the next month." Opening each customer to set a date is
 * slow, so the planner lists the jobs that need one and saves a row at a time.
 *
 *   rowsFor(leads, opts) → { needs:[], scheduled:[] }
 *     needs     — open jobs with no scheduledDate. By default only the stages
 *                 where work is committed (READY); opts.all widens it to every
 *                 open lead (not lost / closed / deleted). opts.q filters by
 *                 name / address / customer id.
 *     scheduled — leads with a scheduledDate from opts.today to today+30,
 *                 soonest first, so a date can be moved in the same place.
 *     missed    — open jobs whose scheduledDate (or last project day) is
 *                 BEFORE opts.today and which never advanced (2026-10-13:
 *                 these used to vanish from the planner entirely). Same
 *                 stage filter as "needs" (READY unless opts.all), oldest
 *                 first. A needs / missed row can be marked "Already
 *                 completed" — completedOffer + completionIssue below.
 *   fieldsFor(input[, lead]) → { ok, fields } | { ok:false, error }
 *     input { date, start, days, week } → the lead's schedule fields,
 *     validated by NBDScheduleWindow.check (the same rules the firestore
 *     scheduleWindowOk and the Google sync read). lead (optional) is the
 *     job as it is now: a row has no length input, so it supplies the
 *     length the save keeps (keptLength).
 *
 * Week planning (Jo, 2026-09-29): "schedule jobs by assigning them to a week
 * and then refining… once I get it figured out closer by date I'll put a real
 * date on it." scheduledWeek holds that week's Monday while there is no day;
 * the portal says "scheduled for the week of…" and Google shows a free
 * Mon–Fri bar. Setting a day clears the week.
 *
 * window.NBDSchedulePlanner + module.exports (tests).
 */
(function (root) {
  'use strict';

  // Committed work: signed through installing, plus approved service and
  // warranty visits. A lead at "Estimate Sent" is not a job yet — opts.all.
  const READY = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered',
    'materials_delivered', 'crew_scheduled', 'install_in_progress',
    'warranty_claim', 'warranty_scheduled', 'service_approved'];
  const DONE = ['lost', 'closed', 'install_complete', 'final_photos', 'deductible_collected',
    'invoiced', 'final_payment', 'collections', 'warranty_repaired'];

  const W = () => (root && root.NBDScheduleWindow) || (typeof require === 'function' ? require('./schedule-window.js') : null);
  const str = (v) => String(v == null ? '' : v).trim();
  const nameOf = (l) => str([l.firstName, l.lastName].filter(Boolean).join(' ')) || str(l.name) || str(l.customerName) || '(no name)';

  function rowsFor(leads, opts) {
    const o = opts || {};
    const norm = typeof o.normalize === 'function' ? o.normalize : (s) => str(s).toLowerCase();
    const today = o.today;
    const horizon = W().addDays(today, 30);
    const q = str(o.q).toLowerCase();
    const needs = [], scheduled = [], missed = [];
    for (const l of leads || []) {
      if (!l || l.deleted || !l.id) continue;
      const stage = norm(l.stage || '');
      const row = { id: l.id, name: nameOf(l), address: str(l.address), customerId: str(l.customerId), stage, lead: l };
      if (q && ![row.name, row.address, row.customerId].some((s) => s.toLowerCase().includes(q))) continue;
      const date = str(l.scheduledDate);
      if (date) {
        row.sortKey = date + ' ' + str(l.scheduledStart);
        if (date >= today && date <= horizon) { scheduled.push(row); continue; }
        // In the past and never advanced: surface it, don't lose it. The
        // last day of a multi-day project is what has to be behind us.
        const last = str(l.scheduledEndDate) > date ? str(l.scheduledEndDate) : date;
        if (last < today && !DONE.includes(stage) && (o.all || READY.includes(stage))) {
          row.missedOn = last;
          row.sortKey = date + ' ' + str(l.scheduledStart);
          missed.push(row);
        }
        continue;
      }
      // Planned to a week, no day yet. Still ahead (its Sunday not passed) →
      // the upcoming list, to refine in place. A week that went by without a
      // day falls back into "needs a date", flagged.
      const week = mondayOf(l.scheduledWeek);
      if (week) {
        row.week = week;
        const sunday = W().addDays(week, 6);
        if (sunday >= today && week <= horizon) { row.sortKey = sunday + ' ~'; scheduled.push(row); continue; }
        row.weekPassed = true;
      }
      if (DONE.includes(stage)) continue;
      if (!o.all && !READY.includes(stage)) continue;
      needs.push(row);
    }
    // Needs: furthest-along first (a job with materials here beats a fresh
    // signature), then name. Scheduled: soonest first.
    const rank = (s) => { const i = READY.indexOf(s); return i < 0 ? -1 : i; };
    needs.sort((a, b) => rank(b.stage) - rank(a.stage) || a.name.localeCompare(b.name));
    // Soonest first; within a week, set days before the week-only plans.
    scheduled.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    // Missed: the most overdue first.
    missed.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.name.localeCompare(b.name));
    return { needs, scheduled, missed };
  }

  /** The Monday of the week holding ymd (YYYY-MM-DD), or null. */
  function mondayOf(ymd) {
    const p = W().parseYmd(str(ymd));
    if (!p) return null;
    const dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();   // 0 = Sunday
    return W().addDays(str(ymd), -((dow + 6) % 7));
  }

  /**
   * The length (minutes) a row save keeps (SCH-5, 2026-12-16). The row has no
   * length input, and Edit Info and the stage-gate sheet do set one, so a
   * save used to erase it: the homeowner's "2:30-4:00 pm" became "2:30 pm"
   * after a date-only or crew-only change. Kept while the start time is the
   * same and the job is one day; a cleared or new start, or a multi-day job,
   * drops it, and a stored length the shared validator refuses is dropped
   * rather than blocking the save. No lead passed → none, as before.
   */
  function keptLength(lead, date, start, days) {
    const l = lead || {};
    if (days !== 1 || !start || start !== str(l.scheduledStart)) return null;
    const w = W().check({ scheduledDate: date, scheduledStart: start, scheduledDurationMin: l.scheduledDurationMin });
    return w.ok ? w.window.durationMin : null;
  }

  /**
   * One row's inputs → lead fields. An exact date wins: days > 1 = a
   * multi-day project (end date); a start time with days 1 = an arrival time;
   * no time = all day — and any planned week is cleared. No date but a week →
   * scheduledWeek (that week's Monday) and no day. Neither → everything
   * cleared.
   */
  function fieldsFor(input, lead) {
    const i = input || {};
    const date = str(i.date);
    const empty = { scheduledDate: '', scheduledStart: null, scheduledDurationMin: null, scheduledEndDate: null };
    if (!date) {
      const week = str(i.week) ? mondayOf(i.week) : null;
      if (str(i.week) && !week) return { ok: false, error: 'bad-week', message: 'Pick the week again.' };
      return { ok: true, fields: Object.assign({}, empty, { scheduledWeek: week }) };
    }
    const max = (W().MAX_PROJECT_DAYS) || 14;
    const days = Math.max(1, Math.min(max, parseInt(i.days, 10) || 1));
    const start = str(i.start).slice(0, 5) || null;
    const fields = {
      scheduledDate: date,
      scheduledStart: start,
      scheduledDurationMin: keptLength(lead, date, start, days),
      scheduledEndDate: days > 1 ? W().addDays(date, days - 1) : null,
    };
    const c = W().check(fields);
    fields.scheduledWeek = null;   // a real day replaces the week plan
    if (!c.ok) return { ok: false, error: c.error, message: (W().ERRORS && W().ERRORS[c.error]) || 'Check the date and time.' };
    return { ok: true, fields };
  }

  /** The row's current inputs from a lead (to prefill a scheduled row). */
  function inputsOf(lead) {
    const l = lead || {};
    const date = str(l.scheduledDate);
    let days = 1;
    if (date && l.scheduledEndDate && W()) {
      const a = W().parseYmd(date), b = W().parseYmd(l.scheduledEndDate);
      if (a && b && b.day >= a.day) days = b.day - a.day + 1;
    }
    return { date, start: str(l.scheduledStart), days, week: date ? '' : (mondayOf(l.scheduledWeek) || '') };
  }

  /**
   * Should saving a build date offer "Move to Crew Scheduled?" (2026-10-03,
   * stage-flow lane)? Only when that is a FORWARD move on the lead's own
   * track: `order` is the lead's ordered stage keys for its job type (the
   * dashboard's tenant-aware stageOptionsForType), so a warranty/service lead
   * — whose track has no Crew Scheduled — or a job already at/after it, or a
   * won/lost lead, is never offered a move.
   * @param {object}   lead
   * @param {string[]} order     the lead's track, earliest first
   * @param {object}   [o]       { normalize(stage), roleOf(stage) }
   */
  function crewMoveOffer(lead, order, o) {
    const opts = o || {};
    const l = lead || {};
    const norm = typeof opts.normalize === 'function' ? opts.normalize : (s) => str(s).toLowerCase();
    const cur = norm(l._stageKey || l.stage || 'new');
    const role = typeof opts.roleOf === 'function' ? opts.roleOf(cur) : '';
    if (role === 'won' || role === 'lost' || cur === 'lost') return false;
    const list = Array.isArray(order) ? order : [];
    const to = list.indexOf('crew_scheduled');
    const from = list.indexOf(cur);
    // Committed work only: an estimate-stage lead picked via "Show all open
    // leads" gets its date saved, but jumping it to Crew Scheduled would skip
    // the sale itself.
    const signed = list.indexOf('contract_signed');
    if (signed > -1 && from < signed) return false;
    return to > -1 && from > -1 && from < to;
  }

  /**
   * Should this row offer "Already completed"? (2026-10-13, Jo: "say already
   * completed on anything that missed scheduling and it forwards it to the
   * next stage" — target Install Done.) Only a FORWARD move on the lead's own
   * track onto install_complete, on committed (signed) work — the same shape
   * as crewMoveOffer — and only where the rules would let this user write:
   *   - not deleted / not a prospect / no open warranty claim;
   *   - not lost, not already won (Install Done or later hides the button);
   *   - the lead's track contains install_complete AFTER its current stage
   *     (a warranty / service lead whose track has no Install Done never
   *     gets it) and the current stage is at or past contract_signed (an
   *     estimate-stage lead picked via "Show all open leads" skips the sale);
   *   - viewers never; a rep only on their own leads; company_admin /
   *     manager on their tenant's; platform admin anywhere (moveCard's rule).
   * @param {object}   lead
   * @param {string[]} order  the lead's track, earliest first
   * @param {object}   [o]    { normalize(stage), roleOf(stage), role, uid, companyId }
   */
  function completedOffer(lead, order, o) {
    const opts = o || {};
    const l = lead || {};
    if (!l.id || l.deleted || l.isProspect || l.openWarrantyClaimId) return false;
    const role = str(opts.role);
    if (role === 'viewer') return false;
    const staff = (role === 'company_admin' || role === 'manager') && !!opts.companyId && l.companyId === opts.companyId;
    if (l.userId && opts.uid && l.userId !== opts.uid && role !== 'admin' && !staff) return false;
    const norm = typeof opts.normalize === 'function' ? opts.normalize : (s) => str(s).toLowerCase();
    const cur = norm(l._stageKey || l.stage || 'new');
    const stageRole = typeof opts.roleOf === 'function' ? opts.roleOf(cur) : '';
    if (stageRole === 'won' || stageRole === 'lost' || cur === 'lost' || cur === 'install_complete') return false;
    const list = Array.isArray(order) ? order : [];
    const to = list.indexOf('install_complete');
    const from = list.indexOf(cur);
    if (to < 0 || from < 0 || from >= to) return false;
    const signed = list.indexOf('contract_signed');
    if (signed > -1 && from < signed) return false;
    return true;
  }

  /** The stage keys a backfill jumps over: strictly between the lead's stage and install_complete. */
  function skippedBetween(lead, order, o) {
    const opts = o || {};
    const l = lead || {};
    const norm = typeof opts.normalize === 'function' ? opts.normalize : (s) => str(s).toLowerCase();
    const cur = norm(l._stageKey || l.stage || 'new');
    const list = Array.isArray(order) ? order : [];
    const from = list.indexOf(cur), to = list.indexOf('install_complete');
    return from > -1 && to > from ? list.slice(from + 1, to) : [];
  }

  /**
   * Why an "already completed" date is refused, or '' when it is fine.
   * 'malformed' (not a real YYYY-MM-DD day), 'future' (after today), 'too-old'
   * (before 2015). docs/pro/js/stage-write.js completionDateIssue is the same
   * rule for the write itself (tests keep the two in step).
   */
  function completionIssue(ymd, today) {
    const s = str(ymd);
    const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!p) return 'malformed';
    const y = +p[1], m = +p[2], d = +p[3];
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return 'malformed';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(today))) return 'malformed';
    if (s > str(today)) return 'future';
    if (y < 2015) return 'too-old';
    return '';
  }
  const COMPLETION_MESSAGES = {
    malformed: 'Pick the day it was finished.',
    future: 'It can\u2019t have finished in the future \u2014 pick today or earlier.',
    'too-old': 'That date is too far back \u2014 check the year.',
  };

  const api = { READY, DONE, rowsFor, fieldsFor, inputsOf, nameOf, mondayOf, crewMoveOffer,
    completedOffer, skippedBetween, completionIssue, COMPLETION_MESSAGES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDSchedulePlanner = api;
})(typeof window !== 'undefined' ? window : null);

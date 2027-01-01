/**
 * today-plan.js — Jo's ONE Home: the "Today" list, pure (2026-10-03).
 *
 * The 7am audit on the installed iPhone app found two Homes (the boot view
 * and the phone "Home" tab went to different screens), six follow-up
 * surfaces counting by three different rules, calls shown five ways and a
 * task list that could be empty on a cold boot. This file is the one place
 * that decides what is on Jo's plate today. today-home.js reads the data and
 * paints it; nothing here touches the DOM, Firestore or the clock.
 *
 * The list, in order (each row one tap to act, empty sections collapse):
 *   1. appointments  today's bookings / job days / adjuster meetings, in time
 *                    order — collectTodayItems is a port of
 *                    functions/morning-brief-logic.js collectTodayItems
 *                    (tests/today-plan-2026-10-03.test.js runs both on the
 *                    same docs and requires the same rows in the same order);
 *   2. calls         calls / texts owed, one row per PERSON, by
 *                    home-attention.js callNeedsYou/groupNeeds (the Call
 *                    Center's own rule, passed in — never re-implemented);
 *   3. promised      CRM tasks due today or overdue MERGED with the calls
 *                    where Jo promised something, ONE row per lead;
 *   2b. promises     (2026-10-12) a dated promise Jo made (promise-logic.js:
 *                    Call back / Send estimate / Text by 5pm …) that is due
 *                    or overdue — its own item above the calls, never behind
 *                    a snooze or a label, with "missed N times";
 *   3b. estimates    estimates out 2 / 5 / 10+ days (estimate-followups.js
 *                    computeFollowups, #2136, passed in), one row per lead,
 *                    one-tap Follow up through the phone share sheet;
 *   4. money         invoices still owed by the shared owed rule
 *                    (collected-revenue.js isOwedInvoice, #2112), Stripe
 *                    payments with no customer, and draft deposits when
 *                    invoice-pipeline.js knows what one is (#2131);
 *   5. stalled       follow-ups past due by followUpDue (below), plus a
 *                    pointer to the "No next step" deck when that module
 *                    is loaded (#2126).
 * A person / lead appears in ONE of sections 2–5 (first wins), so "N things
 * today" counts things, not the same customer three times.
 *
 * followUpDue(lead, now) is THE follow-up rule: the KPI tile, the CRM
 * banner (and so the follow-up deck), the bell's follow-up notifications
 * and Today all call it. followUp is 'YYYY-MM-DD' typed into a date input,
 * so it is a LOCAL calendar day; due = that day is today or earlier. Not
 * due: no date, a deleted lead, won / lost / in-production (by stage role),
 * or a door-knock lead with no phone number (nobody can follow up on it
 * from the CRM — 2026-10-03 data audit).
 *
 * tasksQuery(claims, uid) is the ONE task load's shape (tasks.js runs it;
 * tests tie it to firestore.indexes.json — the emulator never enforces
 * indexes).
 *
 * Browser: window.NBDTodayPlan. Node: module.exports.
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var DEFAULT_DURATION_MS = 60 * 60 * 1000;   // calendar-feed-logic.js
  var MAX_ITEMS = 40;                         // morning-brief-logic.js
  var TERMINAL_STAGES = ['closed', 'lost', 'Complete', 'Lost', 'final_payment'];

  // ─── primitives ──────────────────────────────────────────────────

  function SWlib(deps) {
    if (deps && deps.SW) return deps.SW;
    if (root && root.NBDScheduleWindow) return root.NBDScheduleWindow;
    if (typeof require === 'function') { try { return require('./schedule-window.js'); } catch (_) { /* not in Node */ } }
    return null;
  }

  // promise-logic.js (2026-10-12): promises + waiting items are tasks with a
  // few extra fields; absent (an old cached page), they are plain tasks.
  function PLlib(deps) {
    if (deps && deps.PL === false) return null;   // tests: the page without the bundle
    if (deps && deps.PL) return deps.PL;
    if (root && root.NBDPromiseLogic) return root.NBDPromiseLogic;
    if (typeof require === 'function') { try { return require('./promise-logic.js'); } catch (_) { /* not in Node */ } }
    return null;
  }

  /** Firestore Timestamp | Date | number | ISO string → ms, or null. */
  function toMs(t) {
    if (t == null || t === '') return null;
    if (typeof t === 'number') return isFinite(t) ? t : null;
    if (t instanceof Date) return isFinite(t.getTime()) ? t.getTime() : null;
    if (typeof t.toMillis === 'function') { var v = t.toMillis(); return isFinite(v) ? v : null; }
    if (typeof t.toDate === 'function') { var d = t.toDate(); return d && isFinite(d.getTime()) ? d.getTime() : null; }
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    if (typeof t === 'string') { var p = Date.parse(t); return isFinite(p) ? p : null; }
    return null;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  /** ms → the device's local 'YYYY-MM-DD'. */
  function ymdLocal(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function startOfLocalDay(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function addDaysYmdLocal(ms, n) { var d = new Date(startOfLocalDay(ms)); d.setDate(d.getDate() + n); return ymdLocal(d.getTime()); }

  var NY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
  /** ms → the America/New_York calendar date (calendar-feed-logic.nyDateOf). */
  function nyDateOf(ms) { return NY_FMT.format(new Date(ms)); }
  var NY_HM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  /** ms → 'HH:MM' wall clock in America/New_York (morning-brief-logic.nyHm). */
  function nyHm(ms) {
    var parts = {};
    NY_HM.formatToParts(new Date(ms)).forEach(function (p) { parts[p.type] = p.value; });
    return pad2((+parts.hour) % 24) + ':' + parts.minute;
  }
  function hmToMin(hm) {
    var m = /^(\d{2}):(\d{2})$/.exec(String(hm || ''));
    return m ? (+m[1]) * 60 + (+m[2]) : 0;
  }
  function fullName(o) { return (((o && o.firstName) || '') + ' ' + ((o && o.lastName) || '')).trim(); }
  function leadName(l) {
    if (!l) return '';
    return fullName(l) || String(l.name || l.customerName || '').trim() || String(l.address || '').split(',')[0] || 'Customer';
  }
  function digits10(v) { var d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : ''; }

  // ─── the follow-up rule ──────────────────────────────────────────

  /** A follow-up date as LOCAL midnight ('YYYY-MM-DD' parsed by parts — new Date('YYYY-MM-DD') is UTC). */
  function followUpDay(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v).trim());
    var d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  /** A door-knock lead with no usable phone: not a follow-up anyone can make from the CRM. */
  function isUnreachableKnock(l) {
    if (!l) return false;
    var knock = !!l.d2dKnockId || /door|d2d|knock/i.test(String(l.source || ''));
    if (!knock) return false;
    return String(l.phone || l.phoneDigits || '').replace(/\D/g, '').length < 10;
  }
  function stageRoleOf(lead, env) {
    if (lead._stageRole) return lead._stageRole;
    var sr = (env && env.stageRole) || (root && typeof root.stageRole === 'function' ? root.stageRole : null);
    var sk = lead._stageKey || lead.stage || '';
    if (typeof sr === 'function') { try { return sr(sk) || 'active'; } catch (_) { /* fall through */ } }
    return 'active';
  }
  /**
   * THE follow-up rule. true when the lead has a follow-up date that is today
   * or earlier (local day) and someone can still act on it.
   * @param {object} lead
   * @param {number|Date} [now]  defaults to Date.now()
   * @param {object} [env]       { stageRole(fn) } — defaults to window.stageRole
   */
  function followUpDue(lead, now, env) {
    if (!lead || lead.deleted === true) return false;
    if (lead.followUp == null || String(lead.followUp).trim() === '') return false;
    if (isUnreachableKnock(lead)) return false;
    var role = stageRoleOf(lead, env);
    if (role === 'won' || role === 'lost' || role === 'job') return false;
    var sk = lead._stageKey || lead.stage || '';
    if (TERMINAL_STAGES.indexOf(sk) !== -1 || TERMINAL_STAGES.indexOf(lead.stage || '') !== -1) return false;
    var d = followUpDay(lead.followUp);
    if (isNaN(d.getTime())) return false;
    var t = now == null ? Date.now() : (now instanceof Date ? now.getTime() : now);
    return d.getTime() <= startOfLocalDay(t);
  }
  /** Days past the follow-up date (0 = due today). */
  function followUpDaysLate(lead, now) {
    var d = followUpDay(lead && lead.followUp);
    if (isNaN(d.getTime())) return 0;
    return Math.round((startOfLocalDay(now == null ? Date.now() : now) - d.getTime()) / DAY);
  }

  // ─── the one task load ───────────────────────────────────────────

  var COMPANY_READERS = ['company_admin', 'manager', 'viewer'];
  /**
   * The ONE query tasks.js runs for every task the signed-in user can see:
   * collectionGroup('tasks') scoped by the tenant (company staff) or the
   * owner (everyone else), oldest first like the old per-lead read. Each
   * shape has a COLLECTION_GROUP composite index in firestore.indexes.json
   * (tests/today-plan-2026-10-03.test.js ties them).
   */
  function tasksQuery(claims, uid) {
    var c = claims || {};
    if (COMPANY_READERS.indexOf(c.role || '') !== -1 && c.companyId) {
      return { group: 'tasks', field: 'companyId', value: String(c.companyId), orderBy: 'createdAt', dir: 'asc' };
    }
    return uid ? { group: 'tasks', field: 'userId', value: String(uid), orderBy: 'createdAt', dir: 'asc' } : null;
  }
  /**
   * The bounded task load (wave-1 daily #10, Joe 2026-11-14): every OPEN task
   * plus the ones finished in the last RECENT_DONE_DAYS, instead of every task
   * ever. Two queries on tasksQuery's scope:
   *   open   — done == false, oldest first (createdAt asc)
   *   recent — done == true AND completedAt >= since (completedAt asc)
   *   legacy — status == 'open': rows the old voicemail.js / tools.js writers
   *            made with NO done field (scripts/backfill-lead-tasks-shape.js
   *            heals them, but nothing here can prove it ran), which an
   *            equality on done would silently drop
   * Every current task writer stamps done (client and functions/*-logic.js),
   * and a Done tick stamps completedAt (tasks.js _toggleTask, promise-ui
   * setDone), so nothing open is dropped. A done task with no completedAt was
   * already invisible to the Done stats. Each shape has a COLLECTION_GROUP
   * index. Returns null when tasksQuery does.
   */
  var RECENT_DONE_DAYS = 30;
  function boundedTaskQueries(claims, uid, now) {
    var base = tasksQuery(claims, uid);
    if (!base) return null;
    var since = new Date((now == null ? Date.now() : now) - RECENT_DONE_DAYS * DAY);
    var q = function (filters, orderBy) {
      return { group: base.group, field: base.field, value: base.value, filters: filters, orderBy: orderBy, dir: 'asc' };
    };
    return [
      q([['done', '==', false]], 'createdAt'),
      q([['done', '==', true], ['completedAt', '>=', since]], 'completedAt'),
      q([['status', '==', 'open']], 'createdAt'),
    ];
  }
  /**
   * collectionGroup rows → { leadId: [task…] }. Only leads/{id}/tasks rows
   * count: the retired TOP-LEVEL /tasks store (migration 006 copied it into
   * the subcollections, same ids) also answers collectionGroup('tasks').
   * @param {Array<{id, parentPath, data}>} rows  parentPath = 'leads/{leadId}/tasks'
   */
  function groupTasksByLead(rows) {
    var out = {};
    (rows || []).forEach(function (r) {
      var m = /^leads\/([^/]+)\/tasks$/.exec(String(r && r.parentPath || ''));
      if (!m) return;
      var t = Object.assign({ id: r.id }, r.data || {});
      (out[m[1]] = out[m[1]] || []).push(t);
    });
    return out;
  }
  /** A task's due day as 'YYYY-MM-DD', or '' (dueDate is a date-input value; some writers add a time). */
  function taskDueYmd(t) {
    var m = /^(\d{4}-\d{2}-\d{2})/.exec(String((t && t.dueDate) || ''));
    return m ? m[1] : '';
  }
  /** An open to-do (not an Add-Event entry) due today or earlier. */
  function taskDue(t, now) {
    if (!t || t.done === true || t.completedAt || t.deleted === true || t.type === 'event') return false;
    var due = taskDueYmd(t);
    return !!due && due <= ymdLocal(now == null ? Date.now() : now);
  }

  // ─── 1. appointments (port of morning-brief-logic collectTodayItems) ─

  var TYPE = { INSPECTION: 'Inspection', INSTALL: 'Install', REPAIR: 'Repair', ADJUSTER: 'Adjuster meeting' };
  function typeFromText(text) {
    var t = String(text || '').toLowerCase();
    if (!t) return null;
    if (/adjust/.test(t)) return TYPE.ADJUSTER;
    if (/repair|leak|patch|warranty|fix\b/.test(t)) return TYPE.REPAIR;
    if (/inspect|estimate|assess|consult|quote|free roof/.test(t)) return TYPE.INSPECTION;
    if (/install|replace|re-?roof|tear.?off|new roof/.test(t)) return TYPE.INSTALL;
    return null;
  }
  function typeForJob(view) {
    var fromText = typeFromText([view.subType, view.jobType, view._jobTitle].filter(Boolean).join(' '));
    if (fromText && fromText !== TYPE.ADJUSTER) return fromText;
    var role = view._stageRole || view.stageRole;
    if (role === 'job') return TYPE.INSTALL;
    if (role === 'won') return TYPE.REPAIR;
    return TYPE.INSPECTION;
  }
  /** calendar-feed-logic.normalizeAppointment, the fields Today needs. */
  function normalizeAppointment(doc) {
    if (!doc || typeof doc !== 'object' || doc.status === 'cancelled') return null;
    var startMs = toMs(doc.startTime);
    if (startMs == null) return null;
    var endMs = toMs(doc.endTime);
    if (endMs == null || endMs <= startMs) endMs = startMs + DEFAULT_DURATION_MS;
    return {
      id: String(doc.bookingId || doc.id || ''), startMs: startMs, endMs: endMs,
      title: String(doc.title || doc.attendeeName || 'Appointment'), location: String(doc.location || ''),
      attendeeName: String(doc.attendeeName || ''), attendeePhone: String(doc.attendeePhone || ''),
      leadId: doc.leadId || null,
    };
  }
  /** calendar-feed-logic.normalizeAdjusterMeeting, the fields Today needs. */
  function normalizeAdjusterMeeting(doc, SW) {
    if (!doc || typeof doc !== 'object' || doc.deleted === true) return null;
    var ymd = String(doc.adjusterMeetingDate || '');
    if (!SW.parseYmd(ymd)) return null;
    var start = String(doc.adjusterMeetingStart || '');
    var startMs = start ? SW.localToUtcMs(ymd, start) : null;
    return {
      date: ymd, startMs: startMs,
      adjusterName: String(doc.adjusterName || ''), adjusterPhone: String(doc.adjusterPhone || ''),
      carrier: String(doc.insCarrier || doc.insuranceCarrier || ''), claimNumber: String(doc.claimNumber || ''),
    };
  }
  // functions/jobs-logic.js JOB_FIELDS (pinned equal by the test).
  var JOB_FIELDS = [
    'stage', 'stageRole', 'stageStartedAt', 'stageHistory', 'closedAt', 'lostReason',
    'jobType', 'subType', 'trades', 'jobValue', 'source', 'scopeOfWork', 'damageType',
    'fundingType', 'workType', 'lossCause', 'propertyClass', 'lenderKind', 'legacyJobType', 'warrantyAppliesManual',
    'primaryEstimateId', 'openWarrantyClaimId',
    'claimStatus', 'insCarrier', 'claimNumber', 'claimFiledBy', 'policyNumber', 'dateOfLoss',
    'claimSubmitted', 'claimSubmittedDate', 'supplementLog',
    'carrierDecisionAt', 'estimateAmount', 'deductibleOrOwedByHO', 'supplementStatus',
    'financeCompany', 'loanAmount', 'loanStatus', 'preQualLink',
    'scheduledDate', 'scheduledWeek', 'scheduledStart', 'scheduledEndDate', 'scheduledDurationMin',
    'adjusterMeetingDate', 'adjusterMeetingStart', 'adjusterName', 'adjusterPhone', 'crew',
    'contractFiledAt', 'permitFiledAt', 'aobFiledAt', 'warrantyCertFiledAt', 'cocFiledAt', 'warrantyApplies',
    'bookingKind', 'bookingKindStage',
    'installCompletedAt', 'warrantyReg',
    'externalInvoice',
  ];
  function jobView(lead, job) {
    var v = Object.assign({}, lead || {});
    var j = job || {};
    JOB_FIELDS.forEach(function (f) { v[f] = j[f] === undefined ? null : j[f]; });
    if (j.property && typeof j.property.address === 'string' && j.property.address) v.address = j.property.address;
    return v;
  }

  // Is this job lost? Moving a lead to Lost keeps its scheduledDate, so the job
  // is dropped here, as the morning brief does (2026-12-16). Same rule as
  // functions/stage-roles.js isLost, whose role list and aliases this mirrors,
  // with the in-memory role first the way numbers-logic.js roleOf reads it:
  // moveCard rewrites _stageRole (never the persisted stageRole) on a drag and the
  // lead book is not live. Then the persisted stageRole, then the stage name. An
  // OTHER job's view is laid over its customer's lead, so only the job's own
  // stage counts (never the customer's _stageKey or _stageRole).
  function isLostJob(view, other) {
    var r = (!other && view._stageRole) || view.stageRole;
    if (r === 'lost') return true;
    if (r === 'new' || r === 'active' || r === 'job' || r === 'won') return false;
    var s = String((!other && view._stageKey) || view.stage || '').trim();
    return s === 'Closed Lost' || s.toLowerCase() === 'lost';
  }

  /**
   * Every appointment / job day / adjuster meeting on the New York calendar
   * day of nowMs: all-day first, then by start time. Same rows, keys and
   * order as functions/morning-brief-logic.js collectTodayItems.
   * @param {object} o { appointments, leads, jobs, nowMs }
   * @param {object} [deps] { SW } — schedule-window.js (window.NBDScheduleWindow)
   */
  function collectTodayItems(o, deps) {
    var SW = SWlib(deps);
    var opts = o || {};
    var nowMs = Number(opts.nowMs);
    if (!SW || !isFinite(nowMs)) return [];
    var today = nyDateOf(nowMs);
    var leads = (Array.isArray(opts.leads) ? opts.leads : []).filter(function (l) { return l && l.id && l.deleted !== true; });
    var leadsById = new Map(leads.map(function (l) { return [String(l.id), l]; }));
    var items = [];

    var appts = [];
    (Array.isArray(opts.appointments) ? opts.appointments : []).forEach(function (raw) {
      var a = normalizeAppointment(raw);
      if (!a || nyDateOf(a.startMs) !== today) return;
      appts.push(a);
      var lead = a.leadId ? leadsById.get(String(a.leadId)) : null;
      var durMin = Math.max(0, Math.round((a.endMs - a.startMs) / 60000));
      items.push({
        key: 'appt:' + a.id, source: 'appointment',
        type: typeFromText([raw && raw.title, raw && raw.description].filter(Boolean).join(' ')) || TYPE.INSPECTION,
        leadId: lead ? String(lead.id) : (a.leadId ? String(a.leadId) : null), jobId: null,
        name: (lead && fullName(lead)) || a.attendeeName || a.title || 'Appointment',
        address: (lead && lead.address) || a.location || '',
        phone: (lead && lead.phone) || a.attendeePhone || '',
        title: a.title || '', sortMs: a.startMs, allDay: false,
        timeLabel: SW.timeLabel({ start: nyHm(a.startMs), durationMin: durMin > 0 && durMin < SW.MAX_DURATION_MIN ? durMin : null }),
      });
    });

    var views = leads.map(function (l) { return { view: l, leadId: String(l.id), jobId: l.activeJobId || null, jobTitle: null, other: false }; });
    (Array.isArray(opts.jobs) ? opts.jobs : []).forEach(function (j) {
      if (!j || !j.leadId || !j.id) return;
      var lead = leadsById.get(String(j.leadId));
      if (!lead || lead.activeJobId === j.id || j.deleted === true) return;
      var view = Object.assign(jobView(lead, j), { id: lead.id, _jobTitle: j.title || null });
      views.push({ view: view, leadId: String(lead.id), jobId: String(j.id), jobTitle: j.title || null, other: true });
    });

    var bookedToday = new Set(appts.filter(function (a) { return a.leadId; }).map(function (a) { return String(a.leadId); }));
    views.forEach(function (x) {
      var view = x.view;
      if (!isLostJob(view, x.other) && SW.coversDay(view, today) && !(bookedToday.has(x.leadId) && !x.other)) {
        var w = SW.normalize(view);
        var dayN = SW.parseYmd(today).day - SW.parseYmd(w.date).day + 1;
        var timed = w.start != null;
        var bits = [];
        if (timed) bits.push(dayN === 1 ? SW.timeLabel(w) : SW.fmtTime12(hmToMin(w.start)));
        else bits.push('All day');
        if (w.days > 1) bits.push('day ' + dayN + ' of ' + w.days);
        items.push({
          key: 'job:' + x.leadId + '/' + (x.jobId || '-'), source: 'job', type: typeForJob(view),
          leadId: x.leadId, jobId: x.jobId || null,
          name: fullName(view) || view.address || 'Scheduled job', address: view.address || '', phone: view.phone || '',
          title: x.jobTitle || '', sortMs: timed ? SW.localToUtcMs(today, w.start) : null, allDay: !timed,
          timeLabel: bits.join(' · '),
        });
      }
      // A lost job's adjuster meeting is off too (Joe, 2026-12-20), by the job's own stage.
      var adj = isLostJob(view, x.other) ? null : normalizeAdjusterMeeting(view, SW);
      if (adj && adj.date === today) {
        items.push({
          key: 'adj:' + x.leadId + '/' + (x.jobId || '-'), source: 'adjuster', type: TYPE.ADJUSTER,
          leadId: x.leadId, jobId: x.jobId || null,
          name: fullName(view) || view.address || 'Claim', address: view.address || '', phone: view.phone || '',
          title: x.jobTitle || '', sortMs: adj.startMs, allDay: adj.startMs == null,
          timeLabel: adj.startMs == null ? 'All day' : SW.fmtTime12(hmToMin(view.adjusterMeetingStart)),
          adjusterName: adj.adjusterName, adjusterPhone: adj.adjusterPhone, carrier: adj.carrier, claimNumber: adj.claimNumber,
        });
      }
    });

    var seen = new Set();
    var out = items.filter(function (it) { if (seen.has(it.key)) return false; seen.add(it.key); return true; });
    out.sort(function (a, b) {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      var as = a.sortMs == null ? 0 : a.sortMs, bs = b.sortMs == null ? 0 : b.sortMs;
      if (as !== bs) return as - bs;
      return String(a.name).localeCompare(String(b.name)) || a.key.localeCompare(b.key);
    });
    return out.slice(0, MAX_ITEMS);
  }

  // ─── 2–5. the to-do sections ─────────────────────────────────────

  /** A call / text-day id as callCenterAction wants it (home-attention prefixes texts 'text:'). */
  function actionId(c) { return String((c && c.id) || '').replace(/^text:/, ''); }
  function joPromises(c) { return ((c && c.promises) || []).filter(function (p) { return p && p.who === 'jo'; }); }
  function promiseText(p) { return String((p && (p.text || p.what || p.summary)) || '').trim(); }
  // A call summary for a Today card: whole words only, with … when cut (Joe,
  // 2026-12-20: cards cut mid-word like "insu"). The card shows two lines;
  // tapping it opens the full summary.
  function clipWords(s, n) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    var cut = t.slice(0, n + 1), sp = cut.lastIndexOf(' ');
    return (sp > n * 0.6 ? cut.slice(0, sp) : t.slice(0, n)).replace(/[\s,;:.\-]+$/, '') + '…';
  }

  /**
   * The whole Today plan.
   * @param {object} o
   *   now               ms
   *   leads             window._leads
   *   tasksByLead       { leadId: [task] }  (window._taskCache)
   *   appointments,jobs raw docs for section 1
   *   callGroups        home-attention.js groupNeeds(rows, now) output
   *   invoices          collected-revenue.js loadInvoices() rows
   *   isOwedInvoice, owedDollarsOf   the shared owed rule (window.NBDRevenue)
   *   isDepositDraft    invoice-pipeline.js (#2131) — draft deposits only when present
   *   stripeNeedsReview count of Stripe payments with no customer
   *   estimateRows      estimate-followups.js computeFollowups(...).rows (#2136)
   *   noNextStep        { count } from no-next-step.js (#2126), or null
   *   isSnoozed(lead)   LeadSnooze.isSnoozed — a snoozed lead's tasks wait
   *   handled           Set of row keys acted on this session (optimistic)
   *   env               { stageRole }
   *   SW                schedule-window (tests)
   */
  function buildTodayPlan(o) {
    o = o || {};
    var now = o.now == null ? Date.now() : o.now;
    var todayNY = nyDateOf(now);
    var leads = (o.leads || []).filter(function (l) { return l && l.id && l.deleted !== true; });
    var byId = new Map(leads.map(function (l) { return [String(l.id), l]; }));
    var handled = o.handled || new Set();
    var taken = new Set();              // leadIds / person keys already on the list
    var keep = function (k) { return !handled.has(k); };

    // 1. appointments
    var appointments = collectTodayItems({ appointments: o.appointments, leads: leads, jobs: o.jobs, nowMs: now }, { SW: o.SW });

    // Tasks due per lead (snoozed leads wait, like the bell).
    var dueTasks = {};
    Object.keys(o.tasksByLead || {}).forEach(function (leadId) {
      var lead = byId.get(String(leadId));
      if (!lead) return;
      if (typeof o.isSnoozed === 'function') { try { if (o.isSnoozed(lead)) return; } catch (_) { /* keep it */ } }
      var due = (o.tasksByLead[leadId] || []).filter(function (t) { return taskDue(t, now); });
      if (due.length) dueTasks[leadId] = due.sort(function (a, b) { return taskDueYmd(a).localeCompare(taskDueYmd(b)); });
    });
    // Promises ignore snooze (a promise is Jo's word, not a to-do that can
    // wait) and a waiting item is not owed until it ripens (below).
    var todayLocal = ymdLocal(now);
    // The phone's clock time, for a promise due by a time today (J-043).
    var nowHmLocal = (function () { var d = new Date(now); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); })();
    var PL = PLlib(o);
    if (PL) Object.keys(o.tasksByLead || {}).forEach(function (leadId) {
      var lead = byId.get(String(leadId));
      if (!lead) return;
      var mine = (o.tasksByLead[leadId] || []);
      var plain = mine.filter(function (t) { return !PL.isPromise(t); });
      var snoozed = false;
      if (typeof o.isSnoozed === 'function') { try { snoozed = !!o.isSnoozed(lead); } catch (_) { snoozed = false; } }
      var due = plain.filter(function (t) { return !snoozed && taskDue(t, now); })
        .concat(mine.filter(function (t) { return PL.isOwedNow(t, todayLocal); }));
      if (due.length) dueTasks[leadId] = due.sort(function (a, b) { return taskDueYmd(a).localeCompare(taskDueYmd(b)); });
      else delete dueTasks[leadId];
    });

    // 2 + 3. Calls owed per person; a lead's calls join its promised row
    // when Jo promised something on one, or the lead has a task due.
    var calls = [];
    var promisedByLead = new Map();
    function promisedRow(leadId) {
      if (!promisedByLead.has(leadId)) {
        var l = byId.get(leadId);
        // 'prom:' not 'lead:' (QA 2026-10-13): the Calls-owed row of the same
        // customer is keyed 'lead:<id>' (home-attention callerKey), and the
        // session's optimistic "handled" set is keyed by row key - handling the
        // call used to hide the promise row that appeared afterwards.
        promisedByLead.set(leadId, { key: 'prom:' + leadId, leadId: leadId, name: leadName(l), phone: digits10(l && (l.phone || l.phoneDigits)), tasks: [], promises: [], callIds: [] });
      }
      return promisedByLead.get(leadId);
    }
    // One PERSON = one row (2026-10-13): a call with no customer filed on it
    // (callerKey 'num:<digits>') from the number of exactly ONE live customer is
    // that customer's call. Without this, a filed customer's promise AND an
    // unfiled call from the same number were two rows in "N things today". The
    // call is never hidden: it rides inside the person's row (phoneCalls) with
    // its own Handled / Kept it button. The Home strip and Call Center keep the
    // server's callerKey rule untouched (call-watch-logic.js is the one source).
    var leadByDigits = new Map();
    leads.forEach(function (l) {
      [l.phone, l.phoneDigits].forEach(function (v) {
        var d = digits10(v);
        if (!d) return;
        if (leadByDigits.has(d) && leadByDigits.get(d) !== l) leadByDigits.set(d, null);   // two customers share it: no guess
        else if (!leadByDigits.has(d)) leadByDigits.set(d, l);
      });
    });
    var callsByLead = new Map();
    function mkCall(g, open, latest, leadId) {
      var lead = leadId ? byId.get(leadId) : null;
      return {
        key: g.key || ('call:' + actionId(latest)), leadId: leadId,
        name: (lead && leadName(lead)) || latest.contactName || latest.callerName || '',
        phone: digits10((lead && (lead.phone || lead.phoneDigits)) || latest.phoneDigits),
        callIds: open.map(actionId),
        count: open.length,
        urgent: open.some(function (c) { return c.urgent === true; }),
        missed: open.some(function (c) { return c.channel !== 'text' && c.status === 'short' && c.direction === 'inbound'; }),
        text: open.some(function (c) { return c.channel === 'text' || /^text:/.test(String(c.id || '')); }),
        // A hidden number that came back (home-attention.js resurfacedNumbers).
        resurfaced: g.resurfaced || '',
        summary: clipWords(latest.summary, 240),
        latestMs: toMs(latest.startedAtMs) || 0,
        // What Jo said he would do (the AI's note), to pre-fill the promise sheet's why.
        said: open.reduce(function (acc, c) { return acc.concat(joPromises(c).map(promiseText).filter(Boolean)); }, []).slice(0, 3),
        // A promise riding on an unfiled call (callCenterAction 'promise').
        promise: callPromise(PL, open, todayLocal, nowHmLocal),
      };
    }
    var groupList = (o.callGroups || []).map(function (g, ord) {
      var first = (g.calls || [])[0];
      var leadId = first && first.leadId && byId.has(String(first.leadId)) ? String(first.leadId) : null;
      var viaPhone = false;
      // Only a call with NO customer id on it: one filed on a deleted / unknown
      // lead keeps its own row (it is not "unfiled").
      if (!leadId && first && !first.leadId) {
        var hit = leadByDigits.get(digits10(first.phoneDigits));
        if (hit) { leadId = String(hit.id); viaPhone = true; }
      }
      return { g: g, leadId: leadId, viaPhone: viaPhone, ord: ord };
    });
    // Filed groups first, so a phone match joins a row that already exists.
    groupList.sort(function (x, y) { return (x.viaPhone ? 1 : 0) - (y.viaPhone ? 1 : 0) || x.ord - y.ord; });
    groupList.forEach(function (it) {
      var g = it.g, leadId = it.leadId;
      if (it.viaPhone && !keep(g.key)) return;   // Jo handled this unfiled call this session
      var leadTasks = leadId ? ((o.tasksByLead || {})[leadId] || []) : [];
      var open = (g.calls || []).filter(function (c) {
        // Snoozed (callCenterAction 'snooze' with no task) → not today.
        if (c.snoozeUntilYmd && c.snoozeUntilYmd > todayNY) return false;
        // The call's own follow-up task (call-center.js / text-inbox.js:
        // leads/{id}/tasks/cube-<id> | sms-<id>) decides: done = kept,
        // dated after today = later. Due today/overdue = it is on the list.
        var id = actionId(c);
        var tk = leadTasks.filter(function (t) { return t && (t.id === 'cube-' + id || t.id === 'sms-' + id); })[0];
        if (!tk) return true;
        if (tk.done === true || tk.completedAt) return false;
        var due = taskDueYmd(tk);
        return !due || due <= todayLocal;
      });
      if (!open.length) return;
      var latest = open[0];
      var promised = open.some(function (c) { return joPromises(c).length > 0; });
      if (leadId && (it.viaPhone ? (dueTasks[leadId] || promisedByLead.has(leadId)) : (promised || dueTasks[leadId]))) {
        var r = promisedRow(leadId);
        // Done / Tomorrow on the row act on the calls whose OWN promise or
        // follow-up task it is (UX walk 2026-10-13 H1). Any other open call of
        // the same customer - an urgent or missed call with no promise on it -
        // rides inside the row as its own call, flagged and with its own
        // Handled button: it is never handled or snoozed behind a task's Done.
        var strays = [];
        open.forEach(function (c) {
          var cid = actionId(c);
          var owned = joPromises(c).length > 0 || leadTasks.some(function (t) { return t && (t.id === 'cube-' + cid || t.id === 'sms-' + cid); });
          // A phone-matched call is acted on through its own rider button only: a
          // task's Done / Tomorrow must never quietly handle or snooze it.
          if (!it.viaPhone) { if (owned) r.callIds.push(cid); else strays.push(c); }
          if (it.viaPhone || owned) joPromises(c).forEach(function (p) { var s = promiseText(p); if (s) r.promises.push(s); });
        });
        if (it.viaPhone) (r.phoneCalls = r.phoneCalls || []).push(mkCall(g, open, latest, leadId));
        else if (strays.length) {
          var sc = mkCall(g, strays, strays[0], leadId);
          sc.stray = true;
          (r.phoneCalls = r.phoneCalls || []).push(sc);
        }
        return;
      }
      var row = mkCall(g, open, latest, leadId);
      var host = it.viaPhone ? callsByLead.get(leadId) : null;
      if (host) { (host.phoneCalls = host.phoneCalls || []).push(row); return; }
      row._ord = it.ord;
      if (leadId) callsByLead.set(leadId, row);
      calls.push(row);
    });
    calls.sort(function (x, y) { return x._ord - y._ord; });
    calls.forEach(function (r) { delete r._ord; });
    Object.keys(dueTasks).forEach(function (leadId) { promisedRow(leadId).tasks = dueTasks[leadId]; });
    var promisedAll = Array.from(promisedByLead.values()).map(function (r) {
      var firstDue = r.tasks.length ? taskDueYmd(r.tasks[0]) : '';
      r.dueYmd = firstDue;
      r.overdue = !!firstDue && firstDue < ymdLocal(now);
      return r;
    }).filter(function (r) {
      if (keep(r.key)) return true;
      // The row was handled this session; an unfiled call riding in it is still open:
      // it becomes a Calls-owed row of its own (never dropped with the host).
      var left = (r.phoneCalls || []).filter(function (u) { return keep(u.key); });
      if (left.length) { var head = left[0]; head.phoneCalls = left.slice(1); calls.push(head); }
      return false;
    });
    // 2b. A row with a promise task on it is a PROMISE row: its own section,
    // each promise listed with its why and its miss count.
    var promises = [];
    var promised = [];
    promisedAll.forEach(function (r) {
      var ps = PL ? r.tasks.filter(function (t) { return PL.isPromise(t); }) : [];
      if (!ps.length) { promised.push(r); return; }
      r.promiseTasks = ps.map(function (t) { return promiseInfo(PL, t, todayLocal, nowHmLocal); });
      r.tasks = r.tasks.filter(function (t) { return !PL.isPromise(t); });
      r.missTotal = r.promiseTasks.reduce(function (n, p) { return n + p.missCount; }, 0);
      r.hot = r.promiseTasks.some(function (p) { return p.hot; });
      var lead = byId.get(r.leadId);
      r.hiddenNumber = !!(typeof o.isHiddenNumber === 'function' && r.phone && safeBool(o.isHiddenNumber, r.phone));
      r.email = String((lead && lead.email) || '');
      promises.push(r);
    });
    promises.sort(function (a, b) {
      var ao = a.promiseTasks.some(function (p) { return p.overdue; }), bo = b.promiseTasks.some(function (p) { return p.overdue; });
      if (ao !== bo) return ao ? -1 : 1;
      if (a.missTotal !== b.missTotal) return b.missTotal - a.missTotal;
      return String(a.promiseTasks[0].dueYmd || '9').localeCompare(String(b.promiseTasks[0].dueYmd || '9')) || a.name.localeCompare(b.name);
    });
    promised.sort(function (a, b) {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return String(a.dueYmd || '9').localeCompare(String(b.dueYmd || '9')) || a.name.localeCompare(b.name);
    });
    promises.forEach(function (r) { taken.add('lead:' + r.leadId); });
    promised.forEach(function (r) { taken.add('lead:' + r.leadId); });
    // Handling the host's own call hides only the host: an unfiled rider that is
    // still open is promoted to be the row (never dropped with it).
    calls = calls.map(function (r) {
      var left = (r.phoneCalls || []).filter(function (u) { return keep(u.key); });
      if (keep(r.key)) { r.phoneCalls = left; return r; }
      if (!left.length) return null;
      var head = left[0];
      head.phoneCalls = left.slice(1);
      return head;
    }).filter(Boolean);
    calls.forEach(function (r) { taken.add(r.key); if (r.leadId) taken.add('lead:' + r.leadId); });

    // 3b. Estimates to follow up (#2136, estimate-followups.js
    // computeFollowups — passed in, never re-implemented): one row per lead,
    // skipped when the lead is already on Calls owed / Promised; a lead here
    // is not ALSO on Stalled for its follow-up date.
    var estimates = [];
    (o.estimateRows || []).forEach(function (r) {
      if (!r || !r.leadId) return;
      var id = String(r.leadId);
      if (!byId.has(id) || taken.has('lead:' + id) || !keep('est:' + id)) return;
      if (estimates.some(function (e) { return e.leadId === id; })) return;
      estimates.push({
        key: 'est:' + id, leadId: id, name: r.name || leadName(byId.get(id)), daysOut: r.daysOut, bucket: r.bucket,
        opened: !!r.opened, openedLabel: r.openedLabel || '', linkLive: !!r.linkLive,
      });
    });
    estimates.forEach(function (r) { taken.add('lead:' + r.leadId); });

    // 4. Money: owed invoices (the shared owed rule), Stripe to assign, draft deposits.
    var money = [];
    if (typeof o.isOwedInvoice === 'function' && typeof o.owedDollarsOf === 'function') {
      (o.invoices || []).forEach(function (inv) {
        if (!inv || !o.isOwedInvoice(inv)) return;
        var cents = Math.round(o.owedDollarsOf(inv) * 100);
        if (!(cents > 0)) return;
        var lead = inv.leadId ? byId.get(String(inv.leadId)) : null;
        // THE overdue rule (ky-insurance-law.js invoiceOverdue, injected as
        // o.invoiceOverdue): the tenant-zone day after the due date, never
        // while the Kentucky pay hold applies — the same answer as the server
        // task, the Invoices tab and Money.
        var st = typeof o.invoiceOverdue === 'function' ? o.invoiceOverdue(inv, lead, new Date(now), o.tz) : null;
        money.push({
          key: 'inv:' + inv.id, kind: 'invoice', invoiceId: inv.id, leadId: lead ? String(lead.id) : (inv.leadId || null),
          name: (lead && leadName(lead)) || String(inv.customerName || inv.billToName || '').trim() || 'Invoice',
          phone: digits10(lead && (lead.phone || lead.phoneDigits)),
          cents: cents, number: String(inv.invoiceNumber || inv.number || ''),
          overdue: st ? (st.overdue || (String(inv.status || '').toLowerCase() === 'overdue' && !st.held)) : String(inv.status || '').toLowerCase() === 'overdue',
        });
      });
    }
    if (typeof o.isDepositDraft === 'function') {
      (o.invoices || []).forEach(function (inv) {
        var draft = false;
        try { draft = !!o.isDepositDraft(inv); } catch (_) { draft = false; }
        if (!inv || inv.deleted === true || !draft) return;
        var lead = inv.leadId ? byId.get(String(inv.leadId)) : null;
        money.push({
          key: 'dep:' + inv.id, kind: 'deposit', invoiceId: inv.id, leadId: lead ? String(lead.id) : (inv.leadId || null),
          name: (lead && leadName(lead)) || String(inv.customerName || '').trim() || 'Deposit',
          cents: Math.round((parseFloat(inv.total) || 0) * 100), overdue: false,
        });
      });
    }
    money.sort(function (a, b) {
      if (a.kind !== b.kind) return a.kind === 'invoice' ? -1 : 1;
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return b.cents - a.cents;
    });
    if (o.stripeNeedsReview > 0) money.push({ key: 'stripe', kind: 'stripe', count: o.stripeNeedsReview, name: 'Stripe', cents: 0 });
    money = money.filter(function (r) { return keep(r.key); });

    // 5. Stalled: follow-ups due by THE rule, not already on the list.
    var stalled = leads.filter(function (l) {
      return followUpDue(l, now, o.env) && !taken.has('lead:' + l.id) && keep('fu:' + l.id);
    }).map(function (l) {
      return { key: 'fu:' + l.id, leadId: String(l.id), name: leadName(l), phone: digits10(l.phone || l.phoneDigits), daysLate: followUpDaysLate(l, now), followUp: l.followUp };
    }).sort(function (a, b) { return b.daysLate - a.daysLate || a.name.localeCompare(b.name); });

    // Waiting on them (2026-10-12): not owed today, so NOT in total — they
    // sit in their own group once they have been waited out (N days, default
    // 3, userSettings). A promise has no waiting clock: it is due or it is not.
    var waiting = [];
    if (PL) Object.keys(o.tasksByLead || {}).forEach(function (leadId) {
      var lead = byId.get(String(leadId));
      if (!lead) return;
      (o.tasksByLead[leadId] || []).forEach(function (t) {
        if (!PL.isRipe(t, todayLocal, o.waitingDays)) return;
        var key = 'wait:' + leadId + '/' + t.id;
        if (!keep(key)) return;
        var on = PL.isWaitingOn(t.waitingOn) ? t.waitingOn : 'customer';
        waiting.push({
          key: key, leadId: String(leadId), taskId: t.id, name: leadName(lead),
          phone: digits10(lead.phone || lead.phoneDigits), email: String(lead.email || ''),
          waitingOn: on, onLabel: PL.WAITING_ON[on],
          days: PL.waitingDays(t, todayLocal), since: String(t.waitingSince || t.madeYmd || ''),
          why: String(t.why || ''), nudgeCount: Number(t.nudgeCount) || 0, lastNudgedYmd: String(t.lastNudgedYmd || ''),
          claimNumber: String(lead.claimNumber || ''), adjusterName: String(lead.adjusterName || ''),
          adjusterPhone: digits10(lead.adjusterPhone),
          missLabel: PL.missLabel(t),
        });
      });
    });
    waiting.sort(function (a, b) { return b.days - a.days || a.name.localeCompare(b.name) || a.key.localeCompare(b.key); });
    // One row per PERSON (QA 2026-10-13: a customer waiting on both the adjuster
    // and a supplier was "2" in the header). `waiting` stays the flat item list
    // the Nudge / Still waiting / Mark dead handlers look rows up in.
    var waitingByLead = new Map();
    waiting.forEach(function (it) {
      if (!waitingByLead.has(it.leadId)) waitingByLead.set(it.leadId, { key: 'waitp:' + it.leadId, leadId: it.leadId, name: it.name, phone: it.phone, days: it.days, items: [] });
      var g = waitingByLead.get(it.leadId);
      g.items.push(it);
      if (it.days > g.days) g.days = it.days;
    });
    var waitingPeople = Array.from(waitingByLead.values()).sort(function (a, b) { return b.days - a.days || a.name.localeCompare(b.name) || a.key.localeCompare(b.key); });
    // People with an open waiting item that has not ripened yet: counted so the
    // page can say "2 customers waiting" and offer the threshold stepper even
    // when none is due.
    var pendingLeads = new Set();
    if (PL) Object.keys(o.tasksByLead || {}).forEach(function (leadId) {
      if (!byId.has(String(leadId))) return;
      (o.tasksByLead[leadId] || []).forEach(function (t) { if (PL.isWaiting(t) && PL.isOpen(t) && !PL.isRipe(t, todayLocal, o.waitingDays)) pendingLeads.add(String(leadId)); });
    });
    var waitingPending = pendingLeads.size;

    var nns = o.noNextStep && o.noNextStep.count > 0 ? { count: o.noNextStep.count } : null;
    var total = appointments.length + calls.length + promises.length + promised.length + estimates.length + money.length + stalled.length;
    return { appointments: appointments, calls: calls, promises: promises, promised: promised, waiting: waiting, waitingPeople: waitingPeople, waitingPending: waitingPending, estimates: estimates, money: money, stalled: stalled, noNextStep: nns, total: total };
  }

  function safeBool(fn, v) { try { return !!fn(v); } catch (_) { return false; } }
  /** One promise task as a Today line item (plain data; today-home escapes). */
  function promiseInfo(PL, t, todayYmd, nowHm) {
    var late = PL.daysLate(t, todayYmd);
    // Past its day, or past its time today (J-043), when the logic knows times.
    var over = typeof PL.isLate === 'function' ? PL.isLate(t, todayYmd, nowHm) : late > 0;
    return {
      id: t.id, kind: t.promiseKind, text: PL.describe(t, todayYmd, nowHm), why: String(t.why || ''),
      dueYmd: PL.dueYmdOf(t), dueBy: String(t.dueBy || ''), daysLate: late, overdue: over,
      waiting: t.promiseKind === 'waiting',
      missCount: Number(t.missCount) || 0, rescheduleCount: Number(t.rescheduleCount) || 0,
      missLabel: PL.missLabel(t), hot: PL.missIsHot(t),
    };
  }
  /** The promise a (group of) open call(s) carries on its own doc, if any. */
  function callPromise(PL, open, todayYmd, nowHm) {
    if (!PL) return null;
    for (var i = 0; i < open.length; i++) {
      var p = open[i] && open[i].promise;
      if (p && p.kind === 'promise' && PL.isKind(p.promiseKind) && p.done !== true) {
        var info = promiseInfo(PL, p, todayYmd, nowHm);
        info.callId = actionId(open[i]);
        return info;
      }
    }
    return null;
  }

  /** "N things today" — the header line. */
  // Counts-only summary the Daily Success tracker reads (tracker "Today's business" tile). Numbers only - no names, phones or ids -
  // and the same counts the Today screen shows: calls are PEOPLE, follow-ups are one row per lead, jobs are today's appointments.
  // null = publish nothing: a rule that threw is never a quiet zero.
  function summaryForTracker(plan, uid, now) {
    if (!plan || !uid || !(now > 0)) return null;
    if (plan.computeFailed && plan.computeFailed.length) return null;
    var n = function (a) { return Array.isArray(a) ? a.length : 0; };
    return { v: 1, uid: String(uid), asOf: now, calls: n(plan.calls), followUps: n(plan.promised) + n(plan.promises) + n(plan.estimates) + n(plan.stalled), jobs: n(plan.appointments) };
  }

  function headline(n) { return n === 0 ? 'Nothing due today' : n + (n === 1 ? ' thing today' : ' things today'); }

  /**
   * One line of storm status from Storm Center's own cache (nbd_storm_alerts_cache,
   * { ts, data:[{event, headline}] }, fresh for an hour) — no network. '' when none.
   */
  function stormLine(cache, now) {
    if (!cache || !Array.isArray(cache.data) || !cache.data.length) return '';
    var t = now == null ? Date.now() : now;
    if (!(typeof cache.ts === 'number' && t - cache.ts < 60 * 60 * 1000)) return '';
    var first = String((cache.data[0] && cache.data[0].event) || 'Weather alert');
    return '⛈ ' + first + (cache.data.length > 1 ? ' +' + (cache.data.length - 1) + ' more' : '');
  }

  function fmtCents(c) {
    var n = Math.round(Number(c) || 0);
    return (n < 0 ? '-$' : '$') + (Math.abs(n) / 100).toFixed(2).replace(/\.00$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  var API = {
    followUpDue: followUpDue, followUpDay: followUpDay, followUpDaysLate: followUpDaysLate, isUnreachableKnock: isUnreachableKnock,
    tasksQuery: tasksQuery, boundedTaskQueries: boundedTaskQueries, RECENT_DONE_DAYS: RECENT_DONE_DAYS, groupTasksByLead: groupTasksByLead, taskDue: taskDue, taskDueYmd: taskDueYmd,
    collectTodayItems: collectTodayItems, buildTodayPlan: buildTodayPlan, headline: headline, stormLine: stormLine,
    fmtCents: fmtCents, ymdLocal: ymdLocal, addDaysYmdLocal: addDaysYmdLocal, nyDateOf: nyDateOf, actionId: actionId,
    JOB_FIELDS: JOB_FIELDS, summaryForTracker: summaryForTracker,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root && root.document) root.NBDTodayPlan = API;
})(typeof window !== 'undefined' ? window : null);

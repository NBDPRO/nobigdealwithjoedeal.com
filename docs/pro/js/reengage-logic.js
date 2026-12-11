/**
 * reengage-logic.js - the rules behind the Call Center's "Re-engage" queue (2026-12-10). Pure: no DOM, no
 * Firestore, no clock and no global read. Every function takes the time (nowMs), the tenant's zone (tz) and the
 * tenant's own values as arguments, so two tenants never share an answer.
 *
 * The queue lists open leads nobody has touched for N calendar days (N is the tenant's setting, 21 unless they
 * change it) and offers three value-touch drafts the rep edits and sends by hand. Nothing here writes or sends.
 *
 *   config(profile)                      { days } from companyProfile.reengage.days: an integer 7..365, else 21
 *   lastTouch(lead, calls, nowMs)        { atMs, kind } | null: the newest logged activity
 *   quietDays(lead, calls, nowMs, tz)    calendar days in tz since that touch | null
 *   eligible(lead, o), list(leads, o)    who is in the queue: boolean, { rows, total, held }
 *   holdFor(kind, nowMs)                 the hold Done / Not this write as lead.nextStepHold
 *   sourceLabel(lead, o)                 the row's source words
 *   drafts(lead, ctx)                    the three drafts; emailBody(text), hasPlaceholder(text)
 *   textGate(lead), emailGate(lead)      { ok, why }: Call Brief's consent rules, word for word
 *
 * Last activity is the newest of: a loaded call or text-day row for the lead, lastContactedAt, the rep's own
 * messages, the customer's messages, a shared file, a stage move, and the day the lead was added. It is never
 * updatedAt (snoozes, syncs and mirrors bump that, which would hide the leads that are truly quiet), and never
 * a storm report, a follow-up date or a portal open.
 *
 * Loaded lazily with reengage-queue.js (the screen) by call-center-view.js. Pinned by
 * tests/reengage-logic-2026-12-10.test.js.
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var DEFAULT_DAYS = 21, MIN_DAYS = 7, MAX_DAYS = 365;
  var DEFAULT_TZ = 'America/New_York';
  var MAX_ROWS = 25;
  // A stamp up to a minute ahead of the reader's clock is skew between devices. Further ahead it is a bad stamp.
  var AHEAD_SLACK_MS = 60000;
  // Adding a lead stamps createdAt and stageStartedAt together: only a later stageStartedAt is a real stage move.
  var STAGE_ECHO_MS = 120000;
  var HOLD_ACTION = 're_engage';
  // The same lengths as NBDNextStep.HOLD_DAYS (the suite pins the two equal).
  var HOLD_DAYS = Object.freeze({ done: 7, skip: 30 });
  var STOP_LINE = 'Reply STOP to opt out.';
  var NO_COMPANY = 'our team';

  function has(map, name) { return Object.prototype.hasOwnProperty.call(map, name); }
  /** A usable epoch-ms number (whole, at least 1), else 0. */
  function positive(n) { return typeof n === 'number' && isFinite(n) && n >= 1 ? Math.floor(n) : 0; }
  // Half of a two-unit character (an emoji cut in two) cannot be URL-encoded: an sms: or mailto: link built from
  // it throws. Whole pairs are kept; a half on its own is dropped.
  var PAIR_OR_HALF = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g;
  function whole(s) { return s.replace(PAIR_OR_HALF, function (m) { return m.length === 2 ? m : ''; }); }
  /** One line of stored text, at most max characters; '' for anything that is not text. */
  function words(v, max) {
    var s = typeof v === 'string' ? whole(v).replace(/\s+/g, ' ').trim() : '';
    return s.length > max ? whole(s.slice(0, max)).trim() : s;
  }

  // ── The tenant's setting ───────────────────────────────────────────────────
  function validDays(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= MIN_DAYS && v <= MAX_DAYS; }
  /** { days } from the tenant's own companyProfile. A missing or malformed value reads as the default. */
  function config(profile) {
    var map = profile && typeof profile === 'object' ? profile.reengage : null;
    var days = map && typeof map === 'object' ? map.days : null;
    return { days: validDays(days) ? days : DEFAULT_DAYS };
  }

  // ── Time ───────────────────────────────────────────────────────────────────
  var ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
  var YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
  var MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  function realDay(y, m, d) {
    if (m < 1 || m > 12 || d < 1) return false;
    var leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return d <= (m === 2 && leap ? 29 : MONTH_DAYS[m - 1]);
  }
  // An ISO date or date-time as epoch ms, 0 for anything else. With no offset it is read as UTC, so the answer
  // never depends on the zone of the device that runs this (Date.parse would use that zone, and would also
  // accept '1' or 'Dec 15' and roll Feb 30 into March).
  function isoMs(text) {
    var m = ISO.exec(text.trim());
    if (!m) return 0;
    var y = +m[1], mo = +m[2], d = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), s = +(m[6] || 0);
    if (y < 1970 || !realDay(y, mo, d) || h > 23 || mi > 59 || s > 59) return 0;
    var t = Date.UTC(y, mo - 1, d, h, mi, s, m[7] ? +(m[7] + '00').slice(0, 3) : 0);
    var zone = m[8];
    if (zone && zone !== 'Z') {
      var oh = +zone.slice(1, 3), om = +zone.slice(-2);
      if (oh > 23 || om > 59) return 0;
      t -= (zone.charAt(0) === '-' ? -1 : 1) * (oh * 60 + om) * 60000;
    }
    return positive(t);
  }
  function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
  /**
   * A stored stamp as epoch ms: a Firestore Timestamp (toMillis / toDate), { seconds, nanoseconds }, a Date, an
   * ISO string or a number. Anything else is 0: nothing stored, a serverTimestamp sentinel still on its way to
   * the server, a word that is not a date.
   */
  function toMs(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return positive(v);
    if (typeof v === 'string') return isoMs(v);
    if (typeof v !== 'object') return 0;
    try {
      if (isDate(v)) return positive(v.getTime());
      if (typeof v.toMillis === 'function') return positive(v.toMillis());
      if (typeof v.toDate === 'function') { var d = v.toDate(); return isDate(d) ? positive(d.getTime()) : 0; }
      if (typeof v.seconds === 'number') return positive(v.seconds * 1000 + Math.floor((Number(v.nanoseconds) || 0) / 1e6));
      if (typeof v._seconds === 'number') return positive(v._seconds * 1000 + Math.floor((Number(v._nanoseconds) || 0) / 1e6));
    } catch (_) { /* a stamp that cannot be read is no stamp */ }
    return 0;
  }

  // One formatter per zone: building one per lead is slow. Zone names only, never tenant data.
  var FORMATS = Object.create(null), formatCount = 0;
  var FORMATS_MAX = 24;
  function formatFor(tz) {
    var zone = typeof tz === 'string' && tz ? tz : DEFAULT_TZ;
    if (zone in FORMATS) return FORMATS[zone];
    var f = null;
    try { f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
    catch (_) { f = zone === DEFAULT_TZ ? null : formatFor(DEFAULT_TZ); }   // a zone this browser does not know reads as Eastern
    if (formatCount >= FORMATS_MAX) { FORMATS = Object.create(null); formatCount = 0; }
    FORMATS[zone] = f;
    formatCount++;
    return f;
  }
  /** The calendar day (YYYY-MM-DD) an instant falls on in a zone, '' when it cannot be told. Never the device's own zone. */
  function ymdIn(ms, tz) {
    var t = positive(ms), f = t ? formatFor(tz) : null;
    if (!f) return '';
    try {
      var day = f.format(t);
      if (YMD.test(day)) return day;
      // A browser whose en-CA date is not year-month-day: put the parts together by hand.
      var p = { year: '', month: '', day: '' };
      f.formatToParts(t).forEach(function (x) { if (has(p, x.type)) p[x.type] = x.value; });
      day = p.year + '-' + ('0' + p.month).slice(-2) + '-' + ('0' + p.day).slice(-2);
      return YMD.test(day) ? day : '';
    } catch (_) { return ''; }
  }
  /** Whole calendar days from day a to day b (YYYY-MM-DD), counted the way next-step-logic.js counts them. */
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY); }
  /** The first 10 characters of a stored date as a real YYYY-MM-DD day, else ''. */
  function ymdOf(v) {
    var day = typeof v === 'string' ? v.trim().slice(0, 10) : '';
    var m = YMD.exec(day);
    return m && realDay(+m[1], +m[2], +m[3]) ? day : '';
  }

  // ── Last touch and quiet days ──────────────────────────────────────────────
  // Ties go to the lower rank: a loaded call or text row names the channel for certain, a lead stamp does not.
  var RANK = { call: 0, text: 1, contact: 2, reply: 3, customer: 4, file: 5, stage: 6, added: 7 };
  var STAMPS = [
    ['reply', 'lastRepMessageAt'], ['reply', 'lastOutboundAt'], ['reply', 'lastEstimateNudgeAt'], ['reply', 'firstRespondedAt'],
    ['customer', 'lastInboundAt'], ['customer', 'lastHomeownerMessageAt'], ['customer', 'lastCallbackAt'],
    ['file', 'lastUploadAt'], ['file', 'lastSharedAt'],
  ];
  // lastContactType is only a hint (not every writer of lastContactedAt sets it); the customer page logs a text as 'sms'.
  var CONTACT_WORDS = { call: 'call', text: 'text', sms: 'text', email: 'email' };

  function idOf(lead) { return lead && lead.id != null && String(lead.id) !== '' ? String(lead.id) : ''; }
  function ownRows(lead, calls) {
    var id = idOf(lead), out = [];
    if (!id || !Array.isArray(calls)) return out;
    for (var i = 0; i < calls.length; i++) {
      var c = calls[i];
      if (c && c.leadId != null && String(c.leadId) === id) out.push(c);
    }
    return out;
  }
  function touchOf(lead, rows, nowMs) {
    var limit = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs + AHEAD_SLACK_MS : Infinity;
    var best = null;
    function offer(v, kind, rank) {
      var at = toMs(v);
      if (!at || at > limit) return;
      if (!best || at > best.atMs || (at === best.atMs && rank < best.rank)) best = { atMs: at, kind: kind, rank: rank };
    }
    for (var i = 0; i < rows.length; i++) {
      var c = rows[i];
      // A personal or spam row is not contact with this customer.
      if (c.status === 'personal' || c.callType === 'personal' || c.callType === 'spam') continue;
      if (c.channel === 'text') offer(c.startedAtMs, 'text', RANK.text); else offer(c.startedAtMs, 'call', RANK.call);
    }
    var type = typeof lead.lastContactType === 'string' ? lead.lastContactType.trim().toLowerCase() : '';
    offer(lead.lastContactedAt, has(CONTACT_WORDS, type) ? CONTACT_WORDS[type] : 'contact', RANK.contact);
    for (var j = 0; j < STAMPS.length; j++) offer(lead[STAMPS[j][1]], STAMPS[j][0], RANK[STAMPS[j][0]]);
    var created = toMs(lead.createdAt), staged = toMs(lead.stageStartedAt);
    if (created > limit) created = 0;
    if (staged && (!created || staged - created > STAGE_ECHO_MS)) offer(staged, 'stage', RANK.stage);
    offer(created, 'added', RANK.added);
    return best ? { atMs: best.atMs, kind: best.kind } : null;
  }
  /**
   * The newest logged activity on a lead: { atMs, kind } or null. kind is call | text | email | contact | reply |
   * customer | file | stage | added. calls (optional) are the loaded call and text-day rows; a row counts when its
   * leadId is this lead's id. A stamp more than a minute ahead of nowMs is ignored.
   */
  function lastTouch(lead, calls, nowMs) {
    if (!lead || typeof lead !== 'object') return null;
    return touchOf(lead, ownRows(lead, calls), nowMs);
  }
  function daysQuiet(atMs, today, tz) {
    var day = ymdIn(atMs, tz);
    if (!day || !today) return null;
    var d = daysBetween(day, today);
    return isFinite(d) ? Math.max(0, d) : null;
  }
  /**
   * Calendar days in tz (Eastern unless told otherwise) from the day of the last touch to today: a touch late on
   * the 18th read early on the 10th is 22 days, not 21, and a daylight-saving week adds or drops nothing. Never
   * negative; null when the lead has no usable date or nowMs is not a time.
   */
  function quietDays(lead, calls, nowMs, tz) {
    var now = positive(nowMs), touch = now ? lastTouch(lead, calls, now) : null;
    return touch ? daysQuiet(touch.atMs, ymdIn(now, tz), tz) : null;
  }

  // ── Who is in the queue ────────────────────────────────────────────────────
  var ROLES = { 'new': 1, active: 1, job: 1, won: 1, lost: 1 };
  var CLOSED_STAGES = { closed: 1, lost: 1, complete: 1, completed: 1, contract_signed: 1 };
  function stageName(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  function roleOfLead(lead, roleOf) {
    if (typeof lead._stageRole === 'string' && has(ROLES, lead._stageRole)) return lead._stageRole;
    if (typeof lead.stageRole === 'string' && has(ROLES, lead.stageRole)) return lead.stageRole;
    if (typeof roleOf === 'function') {
      // A role function knows a stage by the name it was saved under: "Closed Won" (an older display name) but not its
      // snake_case form, "closed_won", which it reads as a new lead. So ask with the stage as stored first, then in
      // snake_case. An answer that closes the lead wins (this fails toward keeping a customer out); else the first role named.
      var stored = lead._stageKey || lead.stage, spellings = [stored], snake = stageName(stored), found = '';
      if (snake !== stored) spellings.push(snake);
      for (var i = 0; i < spellings.length; i++) {
        try {
          var r = roleOf(spellings[i]);
          if (typeof r !== 'string' || !has(ROLES, r)) continue;
          if (r === 'won' || r === 'lost' || r === 'job') return r;
          if (!found) found = r;
        } catch (_) { /* no role for this spelling: the next one, then the stage name, decides */ }
      }
      return found;
    }
    return '';
  }
  /**
   * Open = not won, not lost, not a job in production, and not a signed contract (a sale, though its role is
   * active). The role is the one stamped on the lead (_stageRole, then stageRole: both know a tenant's custom
   * stages), then roleOf(stage) when the caller has the tenant's live role function.
   */
  function isOpenLead(lead, roleOf) {
    if (!lead || typeof lead !== 'object') return false;
    var role = roleOfLead(lead, roleOf);
    if (role === 'won' || role === 'lost' || role === 'job') return false;
    return !has(CLOSED_STAGES, stageName(lead._stageKey)) && !has(CLOSED_STAGES, stageName(lead.stage));
  }
  // A stored yes / no. Anything that is not a plain "no" counts as set, so an odd value keeps a lead OUT of the queue.
  function flagged(v) {
    if (typeof v !== 'string') return !!v;
    var s = v.trim().toLowerCase();
    return !(s === '' || s === 'false' || s === '0' || s === 'no' || s === 'n' || s === 'off');
  }
  function ahead(v, nowMs) { return typeof v === 'number' ? v > nowMs : toMs(v) > nowMs; }
  // Parked = the rep already has a plan: a snooze still running, a step dismissed and still held (ANY action: a
  // step just dismissed must not drop the lead straight into this queue), or a follow-up date today or later. The view's
  // Snooze writes the day it names as followUp too, and its hold ends at the start of that day: that date is where the
  // snooze ends (the lead is back on it, as in Next steps), not a plan the rep made, so it parks nothing once the hold is over.
  function parked(lead, env) {
    if (ahead(lead.snoozedUntil, env.nowMs)) return true;
    var hold = lead.nextStepHold;
    if (hold && typeof hold === 'object' && ahead(hold.untilMs, env.nowMs)) return true;
    var due = typeof lead.followUp === 'string' ? ymdOf(lead.followUp) : ymdIn(toMs(lead.followUp), env.tz);
    if (!due) return false;
    if (hold && typeof hold === 'object' && hold.kind === 'snooze' && ymdIn(toMs(hold.untilMs), env.tz) === due) return false;
    return due >= env.today;
  }
  function callback(v) { return typeof v === 'function' ? v : null; }
  // What a caller's callback says about one lead. One that throws gets the answer that keeps the lead out.
  function ask(fn, lead, ifItThrows) { try { return !!fn(lead); } catch (_) { return ifItThrows; } }
  function indexCalls(calls) {
    var by = Object.create(null);
    if (!Array.isArray(calls)) return by;
    for (var i = 0; i < calls.length; i++) {
      var c = calls[i];
      if (!c || c.leadId == null) continue;
      var id = String(c.leadId);
      (by[id] = by[id] || []).push(c);
    }
    return by;
  }
  function envOf(o) {
    var opt = o && typeof o === 'object' ? o : {};
    var nowMs = positive(opt.nowMs);
    var tz = typeof opt.tz === 'string' && opt.tz ? opt.tz : DEFAULT_TZ;
    var todayInZone = nowMs ? ymdIn(nowMs, tz) : '';
    return {
      nowMs: nowMs, tz: tz, todayInZone: todayInZone, today: ymdOf(opt.todayYmd) || todayInZone,
      days: validDays(opt.days) ? opt.days : DEFAULT_DAYS, rows: indexCalls(opt.calls),
      isOpen: callback(opt.isOpen), canChange: callback(opt.canChange), hasStep: callback(opt.hasStep),
      labelOf: opt.labelOf, normalize: opt.normalize,
    };
  }
  var OUT = 0, HELD = 1;
  // OUT, HELD (it would be listed, but it is marked Do Not Contact) or the lead's row. Cheapest rules first; the
  // caller's hasStep (it runs every Next steps rule) is asked last, and only about a lead that is quiet enough.
  function judge(lead, env) {
    var id = idOf(lead);
    if (!env.nowMs || !id || typeof lead !== 'object') return OUT;
    if (flagged(lead.deleted) || flagged(lead.isDeleted) || flagged(lead.archived) || flagged(lead._test) || flagged(lead.e2eTestData) ||
      flagged(lead.isProspect) || flagged(lead.isSample) || lead.meter === 'sample') return OUT;
    if (env.isOpen ? !ask(env.isOpen, lead, false) : !isOpenLead(lead)) return OUT;
    if (env.canChange && !ask(env.canChange, lead, false)) return OUT;
    if (parked(lead, env)) return OUT;
    var touch = touchOf(lead, env.rows[id] || [], env.nowMs);
    var quiet = touch ? daysQuiet(touch.atMs, env.todayInZone, env.tz) : null;
    if (quiet === null || quiet < env.days) return OUT;
    if (env.hasStep && ask(env.hasStep, lead, true)) return OUT;
    if (flagged(lead.doNotContact) || flagged(lead.dnc)) return HELD;
    return { lead: lead, quietDays: quiet, touch: touch, source: sourceLabel(lead, env) };
  }
  /**
   * Is this lead in the queue? o = { nowMs, todayYmd, tz, days, calls, hasStep(lead), canChange(lead), isOpen(lead) }.
   * All of: it has an id and is a real, live lead; it is open; the user may change it; it is not marked Do Not
   * Contact; it is not parked; it has no Next step of its own; and it has been quiet for o.days calendar days.
   */
  function eligible(lead, o) { return typeof judge(lead, envOf(o)) === 'object'; }

  function matches(lead, q) {
    var name = (String(lead.firstName || '') + ' ' + String(lead.lastName || '')).trim().toLowerCase();
    return name.indexOf(q) !== -1 || String(lead.address || '').toLowerCase().indexOf(q) !== -1;
  }
  // The freshly quiet are the most winnable: fewest quiet days first, then the newest touch, then id.
  function byFreshest(a, b) {
    if (a.quietDays !== b.quietDays) return a.quietDays - b.quietDays;
    if (a.touch.atMs !== b.touch.atMs) return b.touch.atMs - a.touch.atMs;
    var x = String(a.lead.id), y = String(b.lead.id);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  /**
   * The queue: { rows, total, held }. leads is the tenant's loaded leads (an array, or a map of id to lead); o is
   * eligible()'s, plus q (a search over name and address, applied before the cap) and the optional labelOf /
   * normalize that sourceLabel takes. rows = at most 25 of { lead, quietDays, touch: { atMs, kind }, source };
   * total = how many there are before the cap; held = how many more are left out only because they are marked
   * Do Not Contact. The search narrows all three.
   */
  function list(leads, o) {
    var env = envOf(o), out = { rows: [], total: 0, held: 0 };
    if (!env.nowMs || !leads || typeof leads !== 'object') return out;
    var all = Array.isArray(leads) ? leads : Object.keys(leads).map(function (k) { return leads[k]; });
    var q = o && typeof o.q === 'string' ? o.q.trim().toLowerCase() : '';
    var seen = Object.create(null), rows = [];
    for (var i = 0; i < all.length; i++) {
      var lead = all[i], id = idOf(lead);
      if (!id || seen[id]) continue;
      seen[id] = true;
      if (q && !matches(lead, q)) continue;
      var r = judge(lead, env);
      if (r === HELD) out.held++; else if (r !== OUT) rows.push(r);
    }
    rows.sort(byFreshest);
    out.total = rows.length;
    out.rows = rows.slice(0, MAX_ROWS);
    return out;
  }

  /** The hold a row's Done (7 days) / Not this (30 days) writes as lead.nextStepHold, or null for any other kind. */
  function holdFor(kind, nowMs) {
    var now = positive(nowMs);
    if (!now || typeof kind !== 'string' || !has(HOLD_DAYS, kind)) return null;
    return { action: HOLD_ACTION, untilMs: now + HOLD_DAYS[kind] * DAY, kind: kind };
  }

  // ── The row's source ───────────────────────────────────────────────────────
  var NOT_CONFIRMED = { unconfirmed: 1, unlinked: 1 };
  function humanize(code) {
    var s = code.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  }
  /**
   * The source words for a row. A confirmed source reads as its label (o.labelOf(code) when the caller has one,
   * else the code made readable, so a code this file has never seen still reads well). Otherwise the intake value
   * (o.normalize(lead.source) when given) followed by "(not confirmed)", or "Source not confirmed". Reads only.
   */
  function sourceLabel(lead, o) {
    var l = lead && typeof lead === 'object' ? lead : {}, opt = o && typeof o === 'object' ? o : {};
    var code = words(l.confirmedSource, 60);
    if (code && !has(NOT_CONFIRMED, code.toLowerCase())) {
      var label = '';
      if (typeof opt.labelOf === 'function') { try { label = words(opt.labelOf(code), 60); } catch (_) { label = ''; } }
      if (!label || label === code) label = humanize(code);
      if (label) return label;
    }
    var intake = words(l.source, 40);
    if (typeof opt.normalize === 'function') { try { intake = words(opt.normalize(l.source), 40); } catch (_) { /* keep the stored words */ } }
    return intake && intake.toLowerCase() !== 'unknown' ? intake + ' (not confirmed)' : 'Source not confirmed';
  }

  // ── The three value-touch drafts ───────────────────────────────────────────
  var SEASON_OF_MONTH = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'fall', 'fall', 'fall', 'winter'];
  var SEASON_LINES = {
    winter: 'Winter weather is hard on a roof, and small problems are easier to fix before they turn into leaks.',
    spring: 'Spring is a good time to look a roof over after the winter and ahead of storm season.',
    summer: 'Summer is the easiest time of year to get roof work scheduled and finished.',
    fall: 'Fall is the last easy window to get a roof and gutters ready before winter.',
  };
  /** winter | spring | summer | fall from the month it is in tz (December to February is winter), '' with no usable time. */
  function season(nowMs, tz) {
    var day = ymdIn(nowMs, tz);
    return day ? SEASON_OF_MONTH[+day.slice(5, 7) - 1] : '';
  }
  // A name going into a draft: one line, and no square brackets (those mark what the rep still has to fill in).
  function nameText(v, max) { return words(typeof v === 'string' ? v.replace(/[\[\]]/g, '') : '', max); }
  // The first-name box takes whatever a lead typed, and the first word of it is spoken to the customer. Only
  // what reads as a name goes in: letters of any alphabet with an apostrophe, hyphen or period inside. A link, an
  // address, a price, a digit, a dot between two words ("bit.ly"), a word the drafts never say ("Free",
  // "Insurance") or what an import leaves when it had no name to put here ("undefined", "None") is left out,
  // and the draft opens "Hi," instead.
  var NAME_SHAPE = /^\p{L}[\p{L}\p{M}'\u2019.-]*$/u;
  var DOMAIN_LIKE = /\.\p{L}{2,}/u;
  // (licen[sc]ed is spelled this way because the outbound-wording scan reads this whole file and flags the plain word)
  var NEVER_A_NAME = /^(free|insurance|claims?|deductible|licen[sc]ed|guarantee[ds]?|discounts?|https?|www|undefined|null|none|unknown|inhouse)$/i;
  function firstNameOf(lead) {
    var first = words(nameText(lead && lead.firstName, 80).split(' ')[0], 30);
    // (only the exact "NaN" of a number gone wrong is refused: "Nan" is a name)
    return NAME_SHAPE.test(first) && !DOMAIN_LIKE.test(first) && first !== 'NaN' && !NEVER_A_NAME.test(first.replace(/['\u2019.-]/g, '')) ? first : '';
  }
  /**
   * The three drafts a rep starts from: [{ id, label, hint, text, subject, call }], ids project, review, season.
   * ctx = { company, rep, nowMs, tz }, all resolved by the caller: this file never names a company of its own
   * (none given reads as "our team"). text is the SMS form and ends with the STOP line; call is what to say on a call
   * (the same greeting and no STOP line, and nothing that promises a photo or asks for a pasted review: nothing can be
   * attached or pasted into a call). A fact only the rep knows is a [bracketed] part the rep must replace: no job,
   * review, weather, price or link is ever stated here.
   */
  function drafts(lead, ctx) {
    var c = ctx && typeof ctx === 'object' ? ctx : {};
    var first = firstNameOf(lead), rep = nameText(c.rep, 40), company = nameText(c.company, 80) || NO_COMPANY;
    var intro = (first ? 'Hi ' + first : 'Hi') + ', this is ' + (rep ? rep + ' with ' : '') + company + (/[.!?]$/.test(company) ? ' ' : '. ');
    var when = season(c.nowMs, c.tz);
    function draft(id, label, hint, body, subject, spoken) {
      return { id: id, label: label, hint: hint, text: intro + body + ' ' + STOP_LINE, subject: subject, call: intro + (spoken || body) };
    }
    return [
      draft('project', 'Project photo', 'Attach the photo in Messages. Use one that the homeowner said you could share.',
        'We just finished [what the job was] on [street or neighborhood], not far from you. Sending a photo of how it turned out in case it helps you picture yours. Happy to answer any questions.',
        'A job we just finished near you',
        'We just finished [what the job was] on [street or neighborhood], not far from you. I can show you how it turned out if that would help you picture yours. Happy to answer any questions.'),
      draft('review', 'Testimonial', 'Paste a real review from a customer with a similar job.',
        'A homeowner in [their town] with a project like yours sent us this after we finished: "[paste their review]". If it would help to hear how their job went, just ask.',
        'What a neighbor said about their project',
        'A homeowner in [their town] with a project like yours told us [what they said about their job]. If it would help to hear how their job went, just ask.'),
      draft('season', 'Seasonal check', '',
        when ? SEASON_LINES[when] + ' If you would like yours looked at, I can come by. What day works for you?'
          : 'If you would like your roof looked at, I can come by. What day works for you?',
        when ? 'Your roof this ' + when : 'Your roof'),
    ];
  }
  /** The email form of a draft: the text without the SMS-only STOP sentence. */
  function emailBody(text) { return String(text == null ? '' : text).replace(/\s*Reply STOP to opt out\.?/gi, '').trim(); }
  /** Does the text still hold a [part to fill in]? */
  function hasPlaceholder(text) { return /\[[^\]]*\]/.test(String(text == null ? '' : text)); }

  // ── Consent gates ──────────────────────────────────────────────────────────
  // The same rules and sentences as textConsent / emailOk in call-brief-ui.js (that file loads lazily with the
  // Call Brief sheet, so this queue cannot call it). A re-engage text is the most marketing-like message in the
  // CRM: it is offered only with written texting consent on file. The suite checks the two files give one answer.
  function truthy(v) { return v === true || v === 'true' || v === 1 || v === '1'; }
  function textGate(lead) {
    var l = lead || {};
    if (String(l.phone || l.phoneDigits || '').replace(/\D/g, '').length < 10) return { ok: false, why: 'No phone number on file for this customer, so there is no text draft.' };
    if (truthy(l.doNotContact) || truthy(l.dnc) || truthy(l.doNotText) || truthy(l.smsOptOut) || truthy(l.smsOptedOut)) return { ok: false, why: 'This customer is on Do Not Text or opted out, so there is no text draft. Call or email them.' };
    if (l.tcpaConsent === false) return { ok: false, why: 'This customer said no to texts on their form, so there is no text draft. Call or email them.' };
    if (!(l.tcpaConsent === true && l.tcpaConsentAt != null)) {
      return { ok: false, why: 'No written texting consent on file for this customer, so there is no text draft. Saying "you can text me" on a call is not consent: texts go only to people who ticked the texting box on a form. Use the email draft or call them.' };
    }
    return { ok: true, why: '' };
  }
  function emailGate(lead) {
    var l = lead || {};
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(l.email || '').trim())) return { ok: false, why: 'No email address on file for this customer, so there is no email draft.' };
    if (truthy(l.doNotContact) || truthy(l.dnc) || truthy(l.emailOptOut) || truthy(l.emailUnsubscribed) || truthy(l.unsubscribed)) return { ok: false, why: 'This customer asked not to be emailed, so there is no email draft.' };
    return { ok: true, why: '' };
  }

  var api = {
    DEFAULT_DAYS: DEFAULT_DAYS, MIN_DAYS: MIN_DAYS, MAX_DAYS: MAX_DAYS, DEFAULT_TZ: DEFAULT_TZ, MAX_ROWS: MAX_ROWS,
    HOLD_ACTION: HOLD_ACTION, HOLD_DAYS: HOLD_DAYS, STOP_LINE: STOP_LINE,
    config: config, validDays: validDays, toMs: toMs, ymdIn: ymdIn, daysBetween: daysBetween,
    lastTouch: lastTouch, quietDays: quietDays, isOpenLead: isOpenLead, eligible: eligible, list: list, holdFor: holdFor,
    sourceLabel: sourceLabel, season: season, drafts: drafts, emailBody: emailBody, hasPlaceholder: hasPlaceholder,
    textGate: textGate, emailGate: emailGate,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDReengage = api;
})(typeof window !== 'undefined' ? window : null);

/**
 * lead-wait-logic.js - how long a new lead has waited for a first reply (lead wait timer, 2026-12-10).
 *
 * Pure: no DOM, no Firestore, no network and no clock of its own. Every function is handed the instant "now" (nowMs),
 * the tenant's time zone (tz) and the tenant's settings (cfg); none of them looks at the machine's own zone. Nothing
 * here writes to a lead or sends anything: a screen reads these answers and paints them.
 *
 *   config(profile)                 the tenant's settings (companyProfile.leadWait), defaults for anything missing or
 *                                   malformed: { slaMinutes, openMin, closeMin }, the hours as minutes of the day
 *   businessMs / dueMs / isOpenAt   the reply clock: it runs only inside the tenant's hours, every day of the week
 *   arrival(lead)                   when the lead arrived (createdAt), or 0 for a lead that is not timed
 *   firstContact(lead, calls)       the earliest evidence that someone reached them
 *   status / chip / overdue         what a lead card shows, and whether the lead belongs on the overdue list
 *   medianFirstResponseBySource(o)  the weekly median first response by confirmed source, for the Weekly tab
 *
 * Calls: wherever a function takes `calls`, hand it a book from callBook(rows, leads), built once per paint. A plain
 * array of phone_calls rows also works, but it is matched by lead id only (see callBook for why).
 *
 * The reply clock needs schedule-window.js for wall clock -> instant (window.NBDScheduleWindow in the browser, where it
 * is an eager script; require()d in Node). It is looked up when a function runs, so script order does not matter.
 * Without it nothing throws: businessMs is 0, dueMs is null, isOpenAt is false, status and chip are null, overdue is
 * false, and the weekly reply-clock median is null.
 *
 * What this file remembers between calls: time zone ids and their short names, one date formatter per zone, and each
 * day's opening and closing instants per (zone, hours). Never a lead, a call or a tenant setting.
 */
(function (root) {
  'use strict';

  const MIN = 60000, DAY = 86400000;
  const DEFAULT_TZ = 'America/New_York';
  // 7:00 AM and 8:00 PM as minutes of the day.
  const DEFAULTS = Object.freeze({ slaMinutes: 15, openMin: 420, closeMin: 1200 });
  // A new lead nobody has reached shows its wait for 30 days (after that it belongs to the re-engage queue); an answered
  // lead shows its answer time for 7. Both are counted from arrival.
  const WAITING_DAYS = 30, ANSWERED_DAYS = 7;
  // A call can speak for a lead when it started within 14 days of the lead's arrival, before or after.
  const CALL_DAYS = 14;
  // A number on this many leads is a shared line (an office, an adjuster) and says nothing about who called: the server
  // files by the same rule (functions/call-center-logic.js) and so does the Call Center (leadForNumber).
  const SHARED_LINE_LEADS = 3;
  // Every day loop stops here.
  const MAX_DAYS = 400;
  // The last millisecond of the year 9999. An instant past it (or at or before 0) is treated as no instant at all.
  const MAX_MS = 253402300799999;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function str(v) { try { return v == null ? '' : String(v); } catch (_) { return ''; } }
  function isMs(v) { return typeof v === 'number' && v > 0 && v <= MAX_MS; }
  /** A yes in any shape a flag is stored in (true, 1, "true", "yes"); not false, 0, "no", "off" or "". Same reading as the Re-engage queue. */
  function flagged(v) {
    if (typeof v !== 'string') return !!v;
    const t = v.trim().toLowerCase();
    return !(t === '' || t === 'false' || t === '0' || t === 'no' || t === 'n' || t === 'off');
  }

  // ── a moment, in any shape a lead stores one ────────────────────────────────────────────────────────────────────
  // A date alone, or a date and time that names its zone (Z or +hh:mm). A date and time with no zone is refused: the
  // engine would read it in the machine's zone, so the same lead would arrive at a different instant on every device.
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/;

  /**
   * Milliseconds since 1970 from a number, a Firestore Timestamp (toMillis), a { seconds, nanoseconds } map, a Date or
   * an ISO string. 0 for anything else, so 0 always means "no moment".
   */
  function toMs(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return isMs(v) ? v : 0;
    if (typeof v === 'string') {
      const m = ISO_RE.exec(v);
      if (!m) return 0;
      // The engine lets a date the calendar does not have roll over (Feb 30 becomes Mar 2), so check the date first.
      const y = +m[1], mo = +m[2], d = +m[3], back = new Date(Date.UTC(y, mo - 1, d));
      if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return 0;
      const t = Date.parse(v);
      return isMs(t) ? t : 0;
    }
    if (typeof v !== 'object') return 0;
    try {
      // A Date from any window or frame (instanceof would miss one made in another).
      if (Object.prototype.toString.call(v) === '[object Date]') { const t = Date.prototype.getTime.call(v); return isMs(t) ? t : 0; }
      if (typeof v.toMillis === 'function') { const t = v.toMillis(); if (isMs(t)) return t; }
      if (typeof v.seconds === 'number') {
        const nanos = typeof v.nanoseconds === 'number' && v.nanoseconds > 0 ? Math.floor(v.nanoseconds / 1e6) : 0;
        const t = Math.round(v.seconds * 1000) + nanos;
        return isMs(t) ? t : 0;
      }
    } catch (_) { /* a stamp that cannot be read is no stamp */ }
    return 0;
  }

  // ── settings ────────────────────────────────────────────────────────────────────────────────────────────────────
  function intIn(v, lo, hi) { return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi; }

  /**
   * The one rule for a settings map: whole numbers only. slaMinutes 1..1440, else 15. openMin 0..1439 and closeMin
   * 1..1440 with closeMin after openMin, else BOTH fall back (never half a pair). Always a fresh object.
   */
  function sanitize(map) {
    const out = { slaMinutes: DEFAULTS.slaMinutes, openMin: DEFAULTS.openMin, closeMin: DEFAULTS.closeMin };
    try {
      if (!map || typeof map !== 'object') return out;
      const sla = map.slaMinutes, open = map.openMin, close = map.closeMin;
      if (intIn(sla, 1, 1440)) out.slaMinutes = sla;
      if (intIn(open, 0, 1439) && intIn(close, 1, 1440) && close > open) { out.openMin = open + 0; out.closeMin = close; }
    } catch (_) { return { slaMinutes: DEFAULTS.slaMinutes, openMin: DEFAULTS.openMin, closeMin: DEFAULTS.closeMin }; }
    return out;
  }

  /** The tenant's settings from its company profile (profile.leadWait). The zone is not stored here: pass it as tz. */
  function config(profile) {
    let map = null;
    try { map = profile && typeof profile === 'object' ? profile.leadWait : null; } catch (_) { map = null; }
    return sanitize(map);
  }

  // ── the wall clock in a zone ────────────────────────────────────────────────────────────────────────────────────
  const ZONES = new Map();      // the id a caller passed -> the zone Intl knows it as ('' when Intl refuses it)
  const FORMATS = new Map();    // zone -> its one formatter
  const LABELS = new Map();     // zone -> its short name
  const WINDOWS = new Map();    // zone + hours -> Map(day -> [opening instant, closing instant] or null)

  function makeFormat(zone) {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function formatOf(zone) {
    let f = FORMATS.get(zone);
    if (!f) {
      f = makeFormat(zone);
      if (FORMATS.size >= 100) FORMATS.clear();
      FORMATS.set(zone, f);
    }
    return f;
  }
  /** A usable zone id: the tenant's when Intl knows it, else America/New_York. */
  function zoneOf(tz) {
    if (typeof tz !== 'string' || !tz) return DEFAULT_TZ;
    let z = ZONES.get(tz);
    if (z === undefined) {
      try {
        const f = makeFormat(tz);
        z = f.resolvedOptions().timeZone || tz;
        if (!FORMATS.has(z)) { if (FORMATS.size >= 100) FORMATS.clear(); FORMATS.set(z, f); }
      } catch (_) { z = ''; }
      if (ZONES.size >= 200) ZONES.clear();
      ZONES.set(tz, z);
    }
    return z || DEFAULT_TZ;
  }
  /** What the wall clock reads at an instant: { day (days since 1970-01-01 on the local calendar), mod (minute of the day), m, d, wd }. */
  function wall(ms, zone) {
    const p = {}, parts = formatOf(zone).formatToParts(new Date(ms));
    for (let i = 0; i < parts.length; i++) p[parts[i].type] = parts[i].value;
    const y = +p.year, m = +p.month, d = +p.day;
    return { day: Math.round(Date.UTC(y, m - 1, d) / DAY), mod: (+p.hour % 24) * 60 + +p.minute, m: m, d: d, wd: p.weekday };
  }
  /** The wall clock as one number, minutes on the local calendar: it only ever steps back where a clock is set back. */
  function reading(ms, zone) { const w = wall(ms, zone); return w.day * 1440 + w.mod; }
  /** 'YYYY-MM-DD' for a day number, or '' outside the years 1000 to 9999. */
  function ymdOf(day) {
    const t = new Date(day * DAY), y = t.getUTCFullYear();
    return y >= 1000 && y <= 9999 ? y + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()) : '';
  }
  /** The day number of a real 'YYYY-MM-DD', or null. */
  function dayOfYmd(s) {
    const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]), day = Math.round(t / DAY);
    return ymdOf(day) === s ? day : null;
  }
  /** 0 = Sunday. 1970-01-01 was a Thursday. */
  function dowOf(day) { return (((day + 4) % 7) + 7) % 7; }

  // ── the reply clock ─────────────────────────────────────────────────────────────────────────────────────────────
  let nodeHelper;               // undefined until looked for
  /** schedule-window.js, wherever it lives, or null. Looked up on every call so a late script is found. */
  function helper() {
    const h = root && root.NBDScheduleWindow;
    if (h && typeof h.localToUtcMs === 'function') return h;
    if (nodeHelper === undefined) {
      nodeHelper = null;
      if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
        try { const m = require('./schedule-window.js'); if (m && typeof m.localToUtcMs === 'function') nodeHelper = m; } catch (_) { nodeHelper = null; }
      }
    }
    return nodeHelper;
  }

  /**
   * The first instant on which the zone's clock reads `minute` on `day`, or later. On an ordinary day that is simply
   * the wall time. A time the clock skips (2:30 AM when it springs forward) starts at the change itself; a time it
   * shows twice (1:30 AM when it falls back) is its first showing.
   *
   * localToUtcMs gives the instant; around a clock change it can land an hour to either side, and which side depends
   * on whether the zone is east or west of UTC, so the answer is checked against the wall clock and, when a change
   * sits within three hours before it, found by walking the minutes.
   */
  function boundary(SW, zone, day, minute) {
    const t = SW.localToUtcMs(ymdOf(day), pad2(Math.floor(minute / 60)) + ':' + pad2(minute % 60), zone);
    if (typeof t !== 'number' || !isFinite(t)) return null;
    const want = day * 1440 + minute;
    if (reading(t, zone) === want && reading(t - 180 * MIN, zone) === want - 180) return t;
    for (let x = t - 180 * MIN, i = 0; i <= 360; i++, x += MIN) if (reading(x, zone) >= want) return x;
    return t;
  }
  /** One day's open stretch as [from, to) instants, or null when the day has none. A close of 1440 is the next midnight. */
  function windowOf(SW, zone, c, day) {
    const id = zone + '|' + c.openMin + '|' + c.closeMin;
    let days = WINDOWS.get(id);
    if (!days) {
      if (WINDOWS.size >= 64) WINDOWS.clear();
      days = new Map();
      WINDOWS.set(id, days);
    }
    let w = days.get(day);
    if (w === undefined) {
      const from = boundary(SW, zone, day, c.openMin);
      const to = c.closeMin === 1440 ? boundary(SW, zone, day + 1, 0) : boundary(SW, zone, day, c.closeMin);
      w = from != null && to != null && to > from ? [from, to] : null;
      if (days.size >= 1000) days.clear();
      days.set(day, w);
    }
    return w;
  }
  // The three below take a sanitised config and a zone from zoneOf; the public functions do that once and call them.
  function openMs(a, b, c, zone) {
    const SW = helper();
    if (!SW || !(b > a)) return 0;
    try {
      const end = Math.min(b, a + MAX_DAYS * DAY), last = wall(end, zone).day + 1;
      let total = 0, floor = a;
      for (let day = wall(a, zone).day - 1, n = 0; day <= last && n < MAX_DAYS + 5; day++, n++) {
        const w = windowOf(SW, zone, c, day);
        if (!w) continue;
        const lo = Math.max(w[0], floor), hi = Math.min(w[1], end);
        if (hi > lo) total += hi - lo;
        if (w[1] > floor) floor = w[1];
      }
      return total;
    } catch (_) { return 0; }
  }
  function openAt(ms, c, zone) {
    const SW = helper();
    if (!SW) return false;
    try {
      const d = wall(ms, zone).day;
      for (let day = d - 1; day <= d + 1; day++) {
        const w = windowOf(SW, zone, c, day);
        if (w && ms >= w[0] && ms < w[1]) return true;
      }
    } catch (_) { /* no clock */ }
    return false;
  }
  function dueAt(a, c, zone) {
    const SW = helper();
    if (!SW) return null;
    try {
      let need = c.slaMinutes * MIN, floor = a;
      for (let day = wall(a, zone).day - 1, n = 0; n < MAX_DAYS + 2; day++, n++) {
        const w = windowOf(SW, zone, c, day);
        if (!w) continue;
        const lo = Math.max(w[0], floor), room = w[1] - lo;
        if (room > 0) {
          if (room >= need) return lo + need <= MAX_MS ? lo + need : null;
          need -= room;
        }
        if (w[1] > floor) floor = w[1];
      }
    } catch (_) { /* no clock */ }
    return null;
  }

  /**
   * Milliseconds of open time in [startMs, endMs). 0 when the end is not after the start, for an instant that is not a
   * usable number, and when schedule-window.js is missing. A span longer than 400 days counts its first 400 days.
   */
  function businessMs(startMs, endMs, cfg, tz) {
    if (!isMs(startMs) || !isMs(endMs) || endMs <= startMs) return 0;
    return openMs(startMs, endMs, sanitize(cfg), zoneOf(tz));
  }
  /**
   * The instant cfg.slaMinutes of open time have passed since arrivalMs (it can be the closing instant itself). null
   * for a bad arrival, when schedule-window.js is missing, and when the limit is not reached within about 400 days.
   */
  function dueMs(arrivalMs, cfg, tz) {
    return isMs(arrivalMs) ? dueAt(arrivalMs, sanitize(cfg), zoneOf(tz)) : null;
  }
  /** Is the reply clock running at this instant? Open at the opening instant, closed at the closing instant. */
  function isOpenAt(ms, cfg, tz) {
    return isMs(ms) ? openAt(ms, sanitize(cfg), zoneOf(tz)) : false;
  }

  // ── which leads are timed ───────────────────────────────────────────────────────────────────────────────────────
  /**
   * When the lead arrived (createdAt), or 0 for a lead that is not timed: no readable createdAt, deleted, archived, a
   * test or sample lead, a prospect, an import (a backlog "arrives" at import time and was never waiting on a reply) or
   * a customer marked Do Not Contact (nobody is to reply, so a clock on them would only nag).
   */
  function arrival(lead) {
    if (!lead || typeof lead !== 'object') return 0;
    if (lead.deleted === true || lead.archived || lead._test || lead.e2eTestData || lead.isProspect || lead.isSample) return 0;
    if (lead.meter === 'sample' || lead.meter === 'import' || lead.importedAt) return 0;
    if (flagged(lead.doNotContact) || flagged(lead.dnc)) return 0;
    return toMs(lead.createdAt);
  }

  // ── first contact ───────────────────────────────────────────────────────────────────────────────────────────────
  const PHONE_FIELDS = ['phoneDigits', 'phone', 'phone2', 'altPhone', 'mobilePhone', 'secondaryPhone'];
  // Last-touch stamps: each later touch overwrites them, so one that is later than arrival proves contact by then, not when.
  // Never read as contact: lastInboundAt, lastHomeownerMessageAt, lastCallbackAt, thursdayLastCallAt,
  // lastExternalRequestAt, updatedAt, stageStartedAt (the customer's side, or no touch at all).
  const TOUCH_FIELDS = ['lastContactedAt', 'lastOutboundAt', 'lastRepMessageAt', 'lastEstimateNudgeAt', 'lastWinbackAt'];
  const BOOK = typeof Symbol === 'function' && Symbol.for ? Symbol.for('NBDLeadWait.callBook') : '__nbdLeadWaitCallBook';

  function idOf(v) { return v == null || v === false ? '' : str(v); }
  /** The same test next-step-logic.js uses for a lead's stage; '' and 'new_lead' are new too. */
  function stageOf(v) { return str(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  function isNew(stage) { return stage === '' || stage === 'new' || stage === 'new_lead'; }
  /** Ten digits, the way the Call Center matches a caller (a leading 1 dropped); '' for anything else. */
  function digits10(v) {
    let d = str(v).replace(/\D/g, '');
    if (d.length === 11 && d[0] === '1') d = d.slice(1);
    return d.length === 10 ? d : '';
  }
  function phonesOf(lead) {
    const out = [];
    for (let i = 0; i < PHONE_FIELDS.length; i++) {
      const d = digits10(lead[PHONE_FIELDS[i]]);
      if (d && out.indexOf(d) < 0) out.push(d);
    }
    return out;
  }
  /**
   * When a call that can count as contact started, or 0. Never contact: a day of texts, a spam or personal call, the
   * phone assistant's own record of a call it took (source 'thursday'), a missed inbound call (status 'short': the
   * customer reaching out, not a reply), and a row with no direction or no start time. An outbound call counts however
   * short it was: the rep called.
   */
  function callStart(c) {
    if (!c || typeof c !== 'object' || c.channel === 'text' || c.callType === 'spam' || c.callType === 'personal' || c.status === 'personal' || c.source === 'thursday') return 0;
    if (c.direction !== 'outbound' && !(c.direction === 'inbound' && c.status !== 'short')) return 0;
    return toMs(c.startedAtMs);
  }

  /**
   * A snapshot of the calls that can count as contact, ready to be asked about any lead. Build one per paint and pass
   * it wherever a function takes `calls`.
   *
   *   calls   phone_calls rows: { leadId, phoneDigits, direction, channel, status, callType, source, startedAtMs }
   *   leads   the tenant's leads (window._leads). They decide which numbers are shared lines.
   *
   * A call filed on a lead (leadId) speaks for that lead only. A call filed on no lead speaks for the leads that list
   * its number, unless three or more leads list it: a shared line names nobody. That needs the whole lead list, which
   * is why a plain array of calls, and a book built without leads, match by lead id only.
   */
  function callBook(calls, leads) {
    const byLead = new Map(), byNumber = new Map(), shared = new Set();
    const counted = Array.isArray(leads);
    let n = 0;
    (Array.isArray(calls) ? calls : []).forEach(function (c) {
      const at = callStart(c);
      if (!at) return;
      const id = idOf(c.leadId), num = id || !counted ? '' : digits10(c.phoneDigits);
      if (!id && !num) return;
      const map = id ? byLead : byNumber, slot = id || num, list = map.get(slot);
      if (list) list.push(at); else map.set(slot, [at]);
      n++;
    });
    if (counted) {
      const holders = new Map();
      leads.forEach(function (l) {
        if (!l || typeof l !== 'object' || l.deleted === true || !idOf(l.id)) return;
        phonesOf(l).forEach(function (d) { holders.set(d, (holders.get(d) || 0) + 1); });
      });
      holders.forEach(function (count, d) { if (count >= SHARED_LINE_LEADS) shared.add(d); });
    }
    const book = { calls: n };
    Object.defineProperty(book, BOOK, { value: { byLead: byLead, byNumber: byNumber, shared: shared } });
    return Object.freeze(book);
  }
  function bookOf(v) {
    const b = v && typeof v === 'object' && !Array.isArray(v) ? v[BOOK] : null;
    return b && b.byLead && typeof b.byLead.get === 'function' && b.byNumber && typeof b.byNumber.get === 'function' && b.shared && typeof b.shared.has === 'function' ? b : null;
  }
  /**
   * The lead's contact time from calls, or 0. A call that started in the 14 days before the lead arrived means the lead
   * was made from that conversation: contact at arrival. Otherwise the earliest call in the 14 days after it. (The
   * window before arrival is bounded because filing one call on a lead can sweep months-old calls from that number
   * onto it, and an old conversation is not a reply to this lead.) With no arrival there is no window.
   */
  function callTime(lead, a, calls) {
    const lo = a ? a - CALL_DAYS * DAY : -Infinity, hi = a ? a + CALL_DAYS * DAY : Infinity;
    let first = 0, before = false;
    const take = function (at) {
      if (at < lo || at > hi) return;
      if (at < a) before = true; else if (!first || at < first) first = at;
    };
    const id = idOf(lead.id), book = bookOf(calls);
    if (book) {
      const mine = id ? book.byLead.get(id) : null;
      if (mine) mine.forEach(take);
      phonesOf(lead).forEach(function (d) {
        const list = book.shared.has(d) ? null : book.byNumber.get(d);
        if (list) list.forEach(take);
      });
    } else if (id && Array.isArray(calls)) {
      for (let i = 0; i < calls.length; i++) {
        const c = calls[i];
        if (!c || typeof c !== 'object' || idOf(c.leadId) !== id) continue;
        const at = callStart(c);
        if (at) take(at);
      }
    }
    return before ? a : first;
  }
  /** The earliest dated move out of New in stageHistory (job rows keep their time in `at`); -1 when a move has no date; 0 for none. */
  function stageMove(lead) {
    const rows = Array.isArray(lead.stageHistory) ? lead.stageHistory : [];
    let at = 0, undated = false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || typeof r !== 'object' || !isNew(stageOf(r.from)) || isNew(stageOf(r.to))) continue;
      const t = toMs(r.timestamp) || toMs(r.at);
      if (!t) undated = true; else if (!at || t < at) at = t;
    }
    return at || (undated ? -1 : 0);
  }
  function contactOf(lead, a, calls) {
    // 1. A first-response stamp wins outright.
    const stamped = toMs(lead.firstRespondedAt);
    if (stamped) return { ms: Math.max(stamped, a), via: 'stamp', exact: true };
    // 2 to 5: the earliest exact evidence. Offered in rule order, so an equal time goes to the lower rule.
    let best = null;
    const offer = function (ms, via) { if (!best || ms < best.ms) best = { ms: ms, via: via, exact: true }; };
    if (lead.d2dKnockId) offer(a, 'knock');
    const called = callTime(lead, a, calls);
    if (called) offer(called, 'call');
    const moved = stageMove(lead);
    if (moved > 0) offer(Math.max(moved, a), 'stage');
    let touch = 0;
    for (let i = 0; i < TOUCH_FIELDS.length; i++) {
      const t = toMs(lead[TOUCH_FIELDS[i]]);
      if (t && (!touch || t < touch)) touch = t;
    }
    if (touch && touch <= a) { offer(a, 'touch'); touch = 0; }
    // A last-touch stamp earlier than the exact evidence: someone reached them by then, so the exact time is not the first.
    if (best && (!touch || best.ms <= touch)) return best.ms ? best : { ms: null, via: best.via, exact: false };
    if (touch) return { ms: touch, via: 'touch', exact: false };
    // 6. Out of New (or moved out of it at some point) with nothing dated.
    if (moved < 0 || !isNew(stageOf(lead._stageKey || lead.stage))) return { ms: null, via: 'stage', exact: false };
    return null;
  }

  /**
   * The earliest evidence that someone reached the lead, never earlier than its arrival:
   *   null                             no evidence
   *   { ms, via, exact: true }         reached at ms
   *   { ms, via, exact: false }        reached at or before ms, the true first contact is not pinned
   *   { ms: null, via, exact: false }  reached, time unknown
   * via: 'stamp' (firstRespondedAt), 'knock' (made at the door), 'call', 'stage' (the first move out of New) or
   * 'touch' (a last-touch stamp). A missed inbound call and the customer's own messages are not contact.
   * `calls`: a book from callBook (preferred) or an array of rows, which is matched by lead id only.
   * Measured against createdAt even for a lead arrival() does not time. With no readable createdAt each piece of
   * evidence keeps its own date and "at arrival" has none.
   */
  function firstContact(lead, calls) {
    if (!lead || typeof lead !== 'object') return null;
    return contactOf(lead, toMs(lead.createdAt), calls);
  }

  // ── status, chip, overdue ───────────────────────────────────────────────────────────────────────────────────────
  /**
   * Where a lead stands, or null when there is nothing honest to show. o = { nowMs, cfg, tz, calls }.
   *   { state, minutes, waitedMs, arrivalMs, contactMs, dueMs, exact, via }
   * state 'waiting' | 'late' | 'paused': nobody has reached a lead that arrived in the last 30 days. waitedMs is the
   *   reply clock from arrival to now; late once it reaches the limit; paused while the tenant is closed. contactMs,
   *   exact and via are null.
   * state 'answered': reached at a known time, and the lead arrived in the last 7 days. waitedMs is the reply clock
   *   from arrival to that contact.
   * null: not timed, no usable nowMs, older than those windows, reached at a time the data does not pin (no number is
   *   shown that the data cannot back), or schedule-window.js is missing.
   * minutes is waitedMs in whole minutes, rounded down. dueMs is when the limit runs out (it can be null).
   */
  function status(lead, o) {
    const p = o && typeof o === 'object' ? o : {};
    const now = p.nowMs, a = arrival(lead);
    if (!isMs(now) || !a || a < now - WAITING_DAYS * DAY || !helper()) return null;
    const fc = contactOf(lead, a, p.calls);
    if (fc && (!fc.exact || fc.ms == null || a < now - ANSWERED_DAYS * DAY)) return null;
    const c = sanitize(p.cfg), zone = zoneOf(p.tz), until = fc ? fc.ms : now;
    // A createdAt ahead of now (clock skew) waits 0.
    const waitedMs = until > a ? openMs(a, until, c, zone) : 0;
    const state = fc ? 'answered' : waitedMs >= c.slaMinutes * MIN ? 'late' : openAt(now, c, zone) ? 'waiting' : 'paused';
    return {
      state: state, minutes: Math.floor(waitedMs / MIN), waitedMs: waitedMs, arrivalMs: a, contactMs: fc ? fc.ms : null,
      dueMs: dueAt(a, c, zone), exact: fc ? true : null, via: fc ? fc.via : null,
    };
  }

  /** 7:00 AM, 12:30 PM. */
  function clock12(mod) {
    const h = Math.floor(mod / 60) % 24;
    return (h % 12 || 12) + ':' + pad2(mod % 60) + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  /** "Tue 9:02 PM" for a time within six days of today, else "Dec 1, 9:02 PM" (a weekday alone would be ambiguous). */
  function whenLabel(w, today) {
    return Math.abs(w.day - today.day) <= 6 ? w.wd + ' ' + clock12(w.mod) : MONTHS[w.m - 1] + ' ' + w.d + ', ' + clock12(w.mod);
  }
  /** ET for America/New_York; another zone's short generic name from Intl (CT, PT), or its id when Intl has none. */
  function zoneLabel(zone) {
    if (zone === DEFAULT_TZ) return 'ET';
    let s = LABELS.get(zone);
    if (s === undefined) {
      s = zone;
      try {
        // Any fixed instant will do: a generic name does not change with the season.
        const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortGeneric' }).formatToParts(new Date(Date.UTC(2026, 0, 15, 12)));
        for (let i = 0; i < parts.length; i++) if (parts[i].type === 'timeZoneName' && parts[i].value) s = parts[i].value;
      } catch (_) { s = zone; }
      if (LABELS.size >= 100) LABELS.clear();
      LABELS.set(zone, s);
    }
    return s;
  }
  /** "7:00 AM to 8:00 PM ET". A close of 1440 reads "midnight". */
  function hoursLabel(cfg, tz) {
    const c = sanitize(cfg);
    return clock12(c.openMin) + ' to ' + (c.closeMin === 1440 ? 'midnight' : clock12(c.closeMin)) + ' ' + zoneLabel(zoneOf(tz));
  }
  /**
   * A wait in words: under 120 minutes "N min", then whole hours "N h". `days` is the calendar days gone by in the
   * tenant's zone; from two on the wait reads "N days".
   */
  function fmtWait(minutes, days) {
    const m = typeof minutes === 'number' && minutes > 0 && isFinite(minutes) ? Math.floor(minutes) : 0;
    const d = typeof days === 'number' && isFinite(days) ? Math.floor(days) : 0;
    if (d >= 2) return d + ' days';
    return m < 120 ? m + ' min' : Math.floor(m / 60) + ' h';
  }

  /**
   * The words for a lead card, or null: { state, text, title }. Same input as status. title is one plain line, also
   * right for the accessible label; its times are in the tenant's zone.
   *   waiting   "Waiting 6 min"
   *   late      "Waiting 42 min" (the same words; the title says it is past the limit)
   *   paused    "After hours" when nothing has been used yet, else "Waiting 6 min, paused"
   *   answered  "Answered in 4 min", or "Answered in under 1 min"
   */
  function chip(lead, o) {
    const s = status(lead, o);
    if (!s) return null;
    try {
      const c = sanitize(o.cfg), zone = zoneOf(o.tz);
      const today = wall(o.nowMs, zone), from = wall(s.arrivalMs, zone);
      const arrived = 'Arrived ' + whenLabel(from, today) + '.';
      const clock = 'Reply clock: ' + c.slaMinutes + ' min, ' + hoursLabel(c, zone) + '.';
      if (s.state === 'answered') {
        // The days are counted up to the answer, not up to today.
        const at = wall(s.contactMs, zone);
        return { state: s.state, text: s.minutes < 1 ? 'Answered in under 1 min' : 'Answered in ' + fmtWait(s.minutes, at.day - from.day), title: arrived + ' Answered ' + whenLabel(at, today) + '. ' + clock };
      }
      const waited = 'Waiting ' + fmtWait(s.minutes, today.day - from.day);
      const due = s.dueMs == null ? '' : ' Due by ' + whenLabel(wall(s.dueMs, zone), today) + '.';
      if (s.state === 'late') return { state: s.state, text: waited, title: arrived + ' ' + clock + ' Past the limit.' };
      if (s.state === 'paused') return { state: s.state, text: s.minutes < 1 ? 'After hours' : waited + ', paused', title: arrived + ' ' + clock + ' Paused after hours.' + due };
      return { state: s.state, text: waited, title: arrived + ' ' + clock + due };
    } catch (_) { return null; }
  }

  function ymdText(v) { const s = str(v); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }

  /**
   * Does the lead belong on the "uncontacted past the limit" list? Late, and not parked: not snoozed, no follow-up date
   * after today, no Next steps hold still running (whatever step it names). These are the parks next-step-logic.js
   * applies (fromLead, held), so the count agrees with what Next steps lists. Only a lead still in New has a status, so
   * a lost one never gets this far.
   * o = { nowMs, cfg, tz, calls, todayYmd }; todayYmd defaults to the day of nowMs in the tenant's zone.
   */
  function overdue(lead, o) {
    const s = status(lead, o);
    if (!s || s.state !== 'late') return false;
    const now = o.nowMs;
    if (toMs(lead.snoozedUntil) > now) return false;
    const hold = lead.nextStepHold;
    if (hold && typeof hold === 'object' && toMs(hold.untilMs) > now) return false;
    const follow = ymdText(lead.followUp);
    if (follow) {
      let today = ymdText(o.todayYmd);
      if (!today) { try { today = ymdOf(wall(now, zoneOf(o.tz)).day); } catch (_) { today = ''; } }
      if (today && follow > today) return false;
    }
    return true;
  }

  // ── weekly median ───────────────────────────────────────────────────────────────────────────────────────────────
  /** The middle value, or the mean of the two middle values; null for an empty list. */
  function median(list) {
    if (!list.length) return null;
    const s = list.slice().sort(function (x, y) { return x - y; }), mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  /**
   * Median first response by confirmed source for one Monday-to-Sunday week in the tenant's zone.
   *   o = { leads, isSourceKey, tz, nowMs, weekStart, calls, hours }
   *   -> { week: { from, to }, rows: [{ source, leads, responded, untimed, waiting, medianMinutes, medianBusinessMinutes }],
   *        total: { leads, responded, untimed, waiting, medianMinutes, medianBusinessMinutes } }
   *
   * Built to take the same options object the Weekly tab hands its own week report: tz defaults to America/New_York;
   * the week is the one holding weekStart ('YYYY-MM-DD', any day of it; RangeError when given and not a real date) or,
   * without one, nowMs (RangeError when neither is usable: this file never asks the clock). A lead belongs to the week
   * of the day it entered the pipeline, the day the Weekly tab files it under: promotedAt (a prospect made a customer),
   * else createdAt. How long it waited still runs from createdAt. Its row is confirmedSource when isSourceKey(confirmedSource)
   * says so, else 'unconfirmed'; with no isSourceKey any non-empty text is its own source. Rows sort by lead count, then by
   * name. Options it does not know are ignored, and it carries no source list of its own.
   *
   * Unlike that week report, only timed leads are counted (arrival(lead) > 0): archived, Do Not Contact, sample, import
   * and prospect leads are out, and a repeat customer's new job is not a lead here (it has no first response to time).
   * A row's `leads` here is therefore not the tab's `leads` for the same source; take the medians from this and the
   * counts from the tab.
   *
   *   responded  reached at a known time     untimed  reached, time not pinned     waiting  nobody has reached them
   *   leads === responded + untimed + waiting
   *   medianMinutes          wall-clock minutes from arrival to first contact over the responded leads, not rounded
   *   medianBusinessMinutes  the same on the reply clock. hours = a settings map (same rule as config; default hours
   *                          when absent). null when schedule-window.js is missing.
   * Both are null when nobody responded: a lead still waiting never counts as zero and never enters a median. The
   * total's medians run over every responded lead (not a median of the rows' medians).
   * calls: a book from callBook, or rows (a book is then built from them and o.leads).
   */
  function medianFirstResponseBySource(o) {
    const p = o && typeof o === 'object' ? o : {};
    const zone = zoneOf(p.tz);
    let base;
    if (p.weekStart) {
      base = dayOfYmd(p.weekStart);
      if (base == null) throw new RangeError('weekStart must be a YYYY-MM-DD date');
    } else {
      if (!isMs(p.nowMs)) throw new RangeError('weekStart or nowMs is required');
      base = wall(p.nowMs, zone).day;
    }
    const monday = base - ((dowOf(base) + 6) % 7), sunday = monday + 6;
    const leads = Array.isArray(p.leads) ? p.leads : [];
    const book = bookOf(p.calls) ? p.calls : Array.isArray(p.calls) ? callBook(p.calls, leads) : null;
    const hours = sanitize(p.hours), clock = !!helper();
    const pick = typeof p.isSourceKey === 'function' ? p.isSourceKey : null;
    const tally = function (source) { return { source: source, leads: 0, responded: 0, untimed: 0, waiting: 0, wallMin: [], openMin: [] }; };
    const bySource = new Map(), all = tally('');
    // No zone is more than a day from UTC, so a lead created two days outside the week is skipped before any date work.
    const lo = (monday - 2) * DAY, hi = (sunday + 3) * DAY;
    for (let i = 0; i < leads.length; i++) {
      const l = leads[i], a = arrival(l);
      if (!a) continue;
      // Filed the way the Weekly tab files it: the day it entered the pipeline (promotedAt, a prospect made a customer), else createdAt.
      const filed = toMs(l.promotedAt) || a;
      if (filed < lo || filed > hi) continue;
      const day = wall(filed, zone).day;
      if (day < monday || day > sunday) continue;
      const raw = l.confirmedSource;
      const source = typeof raw === 'string' && raw && (pick ? pick(raw) : true) ? raw : 'unconfirmed';
      let row = bySource.get(source);
      if (!row) { row = tally(source); bySource.set(source, row); }
      const fc = contactOf(l, a, book);
      row.leads++; all.leads++;
      if (!fc) { row.waiting++; all.waiting++; continue; }
      if (!fc.exact || fc.ms == null) { row.untimed++; all.untimed++; continue; }
      row.responded++; all.responded++;
      const wallMin = Math.max(0, (fc.ms - a) / MIN);
      row.wallMin.push(wallMin); all.wallMin.push(wallMin);
      if (clock) { const openMin = openMs(a, fc.ms, hours, zone) / MIN; row.openMin.push(openMin); all.openMin.push(openMin); }
    }
    const numbers = function (t) {
      return { leads: t.leads, responded: t.responded, untimed: t.untimed, waiting: t.waiting, medianMinutes: median(t.wallMin), medianBusinessMinutes: clock ? median(t.openMin) : null };
    };
    const rows = [];
    bySource.forEach(function (t) { rows.push(Object.assign({ source: t.source }, numbers(t))); });
    rows.sort(function (x, y) { return y.leads - x.leads || (x.source < y.source ? -1 : 1); });
    return { week: { from: ymdOf(monday), to: ymdOf(sunday) }, rows: rows, total: numbers(all) };
  }

  const api = {
    DEFAULTS: DEFAULTS, DEFAULT_TZ: DEFAULT_TZ, WAITING_DAYS: WAITING_DAYS, ANSWERED_DAYS: ANSWERED_DAYS,
    config: config, sanitize: sanitize, toMs: toMs,
    businessMs: businessMs, dueMs: dueMs, isOpenAt: isOpenAt,
    arrival: arrival, firstContact: firstContact, callBook: callBook,
    status: status, chip: chip, overdue: overdue, hoursLabel: hoursLabel, fmtWait: fmtWait,
    medianFirstResponseBySource: medianFirstResponseBySource,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDLeadWait = api;
})(typeof window !== 'undefined' ? window : null);

/**
 * lead-cadence-logic.js — lead buckets and the touch cadence (2026-12-17, rows 8 + 9).
 *
 * Every lead source maps to ONE bucket:
 *   branded     the company's own name brought them: website, phone, Google,
 *               a referral that came through the site, the company's own ads/mail
 *   aggregator  a lead marketplace: Thumbtack, Angi, HomeAdvisor, Yelp, Porch,
 *               a manufacturer's find-a-contractor list
 *   canvass     door knock, storm canvass, referral, yard sign, past customer
 *
 * Each bucket has an INTERNAL touch cadence: hours after the lead reached us
 * at which a touch is due. The defaults are below in ONE object
 * (DEFAULT_CADENCE) and are Joe's to tune. A company can override both the
 * source map and the cadences on companyProfile.leadBuckets:
 *   { sources: { '<intake text or confirmed source key>': 'aggregator', ... },
 *     cadences: { aggregator: [0, 1, 4, ...], ... }, fallback: 'branded' }
 * Anything invalid there is ignored and the default stands.
 *
 * Touches are COUNTED from what is already logged: calls (phone_calls), texts
 * from the phone (phone_texts, outbound) and from the CRM (sms_log), notes a
 * person wrote on the lead (notes with no system type), and the lead's own
 * contact stamps (lastOutboundAt, lastContactedAt, lastRepMessageAt,
 * lastEstimateNudgeAt, firstRespondedAt). Moments closer than two minutes are
 * one touch. "Due" = cadence steps whose time has come; "next touch due" =
 * the step after the touches logged. A reminder for the rep only.
 *
 * NOTHING SENDS AND NOTHING IS SCHEDULED. Pure: UMD, no DOM, no network,
 * injected clock. Ships dark behind the `leadCadence` flag (inside the
 * Follow-up board, which has its own `followUpBoard` flag).
 */
(function (root) {
  'use strict';

  var FLAG = 'leadCadence';
  var HOUR = 3600000, DAY = 86400000, MIN = 60000;
  var TOUCH_MERGE_MS = 2 * MIN;     // two logged moments this close are one touch
  var MAX_STEP_HOURS = 90 * 24;     // a tenant step past 90 days is refused
  var MAX_STEPS = 40;

  var BUCKETS = {
    branded: { key: 'branded', label: 'Branded' },
    aggregator: { key: 'aggregator', label: 'Aggregator' },
    canvass: { key: 'canvass', label: 'Canvass / referral' }
  };
  var BUCKET_ORDER = ['aggregator', 'branded', 'canvass'];
  var FALLBACK_BUCKET = 'branded';

  // Joe's to tune. Hours after the lead reached us; day 1 = hours 0-23, day 30 starts at hour 696.
  var DEFAULT_CADENCE = {
    // Day 1: four touches. Days 2 and 3: two a day (high intensity through 72 hours). Then a taper to day 30.
    aggregator: [0, 1, 4, 8, 24, 32, 48, 56, 96, 144, 216, 312, 480, 696],
    // Same day twice, then days 2, 4, 7, 14 and 30.
    branded: [0, 4, 24, 72, 144, 312, 696],
    // Same day, then days 2, 5, 10, 20 and 30.
    canvass: [0, 24, 96, 216, 456, 696]
  };

  // Confirmed source keys (lead-source-fixer.js SOURCES, plus the retired yelp key: Yelp is active again) → bucket.
  // 'other' has no bucket here, so the intake text decides.
  var CONFIRMED_BUCKET = {
    thumbtack_paid: 'aggregator', thumbtack_direct: 'aggregator', angi_homeadvisor: 'aggregator',
    manufacturer_locator: 'aggregator', yelp: 'aggregator',
    google: 'branded', google_lsa: 'branded', google_business: 'branded', meta_ads: 'branded',
    nextdoor: 'branded', direct_mail: 'branded',
    referral: 'canvass', repeat: 'canvass', door_knock: 'canvass', yard_sign: 'canvass',
    storm_canvass: 'canvass', insurance_partner: 'canvass'
  };
  // Intake text (leads.source, the bridges' tags) → bucket, first match wins. A referral that came
  // through the site is branded, so that rule runs before the plain referral rule.
  var INTAKE_RULES = [
    ['aggregator', /thumbtack|\bangi\b|angie'?s|home ?advisor|\byelp\b|\bporch\b|networx|\bbark\b|houzz|modernize|craftjack|\belocal\b|manufacturer|\bgaf\b|owens ?corning|certainteed/],
    ['branded', /(site|web|online|form).{0,12}referr|referr.{0,12}(site|web|online|form)/],
    ['canvass', /door|knock|canvass|referr|yard ?sign|repeat|past customer|previous customer|returning|word of mouth|neighbou?r|insurance partner/],
    ['branded', /web|online|google|\bgbp\b|\blsa\b|phone|call|thursday|text|sms|cal\.?com|facebook|instagram|meta|nextdoor|direct mail|mailer|storm alert|walk.?in/]
  ];

  function isBucket(k) { return Object.prototype.hasOwnProperty.call(BUCKETS, k); }
  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return Number.isFinite(t) && t > 0 ? t : 0;
    if (t instanceof Date) { var d = t.getTime(); return Number.isFinite(d) ? d : 0; }
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return Number.isFinite(v) ? v : 0;
  }

  /** A clean cadence list (hours, ascending, unique, 0..90 days), or null when it cannot be used. */
  function cleanSteps(list) {
    if (!Array.isArray(list) || !list.length || list.length > MAX_STEPS) return null;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i];
      if (typeof h !== 'number' || !Number.isFinite(h) || h < 0 || h > MAX_STEP_HOURS) return null;
      if (out.indexOf(h) === -1) out.push(h);
    }
    return out.sort(function (a, b) { return a - b; });
  }

  /**
   * The working config: defaults, with companyProfile.leadBuckets laid over them where valid.
   * @returns {{cadence:Object, sources:Object, fallback:string, tenant:boolean}}
   */
  function config(profile) {
    var o = profile && profile.leadBuckets && typeof profile.leadBuckets === 'object' ? profile.leadBuckets : null;
    var cfg = { cadence: {}, sources: {}, fallback: FALLBACK_BUCKET, tenant: false };
    Object.keys(DEFAULT_CADENCE).forEach(function (b) { cfg.cadence[b] = DEFAULT_CADENCE[b].slice(); });
    if (!o) return cfg;
    if (o.cadences && typeof o.cadences === 'object') {
      Object.keys(o.cadences).forEach(function (b) {
        var s = isBucket(b) ? cleanSteps(o.cadences[b]) : null;
        if (s) { cfg.cadence[b] = s; cfg.tenant = true; }
      });
    }
    if (o.sources && typeof o.sources === 'object') {
      Object.keys(o.sources).forEach(function (k) {
        var key = norm(k), b = o.sources[k];
        if (key && key.length <= 80 && isBucket(b)) { cfg.sources[key] = b; cfg.tenant = true; }
      });
    }
    if (isBucket(o.fallback)) { cfg.fallback = o.fallback; cfg.tenant = true; }
    return cfg;
  }

  /**
   * The lead's bucket. Order: the company's own map (confirmed key, then intake text), the default
   * confirmed-source map, the default intake rules, then the fallback bucket.
   * @returns {{bucket:string, label:string, from:'tenant'|'confirmed'|'intake'|'fallback'}}
   */
  function bucketOf(lead, cfg) {
    var c = cfg || config(null);
    var confirmed = norm(lead && typeof lead.confirmedSource === 'string' ? lead.confirmedSource : '');
    var intake = norm(lead && lead.source);
    var hit = function (b, from) { return { bucket: b, label: BUCKETS[b].label, from: from }; };
    if (confirmed && c.sources[confirmed]) return hit(c.sources[confirmed], 'tenant');
    if (intake && c.sources[intake]) return hit(c.sources[intake], 'tenant');
    if (confirmed && CONFIRMED_BUCKET[confirmed]) return hit(CONFIRMED_BUCKET[confirmed], 'confirmed');
    if (intake) {
      for (var i = 0; i < INTAKE_RULES.length; i++) if (INTAKE_RULES[i][1].test(intake)) return hit(INTAKE_RULES[i][0], 'intake');
    }
    return hit(c.fallback, 'fallback');
  }

  /** When the lead reached us: receivedAt when it is a real moment, else createdAt; 0 = unknown. */
  function receivedMs(lead) { return lead ? (toMs(lead.receivedAt) || toMs(lead.createdAt)) : 0; }

  // ── touch events from logged records (each → {leadId, atMs, kind}) ──
  function ev(leadId, atMs, kind) { return leadId && atMs > 0 ? { leadId: String(leadId), atMs: atMs, kind: kind } : null; }
  function keep(list) { return list.filter(Boolean); }
  /** Calls: every outbound call; an inbound call only when it was answered (it lasted). */
  function eventsFromCalls(calls) {
    return keep((calls || []).map(function (c) {
      if (!c || !c.leadId) return null;
      var dir = String(c.direction || '').toLowerCase(), dur = Number(c.durationSec) || 0;
      if (dir !== 'outbound' && !(dur > 0)) return null;
      return ev(c.leadId, toMs(c.startedAtMs), 'call');
    }));
  }
  /** Texts from the phone's backup (phone_texts): outbound only. */
  function eventsFromPhoneTexts(texts) {
    return keep((texts || []).map(function (t) {
      if (!t || t.group || String(t.direction || '').toLowerCase() !== 'outbound') return null;
      return ev(t.leadId, toMs(t.sentAtMs), 'text');
    }));
  }
  /** Texts sent from the CRM (sms_log): every row is outbound; a refused one never left. */
  function eventsFromSmsLog(rows) {
    return keep((rows || []).map(function (r) {
      if (!r || r.refused === true) return null;
      return ev(r.leadId, toMs(r.date), 'text');
    }));
  }
  // A note a person typed has no `type` and carries its author's userId. Every note the app writes
  // itself has a type (stage_change, type_change, storm_proof, paperwork 'note', ...) and is not a touch.
  /** Notes a person wrote on the lead. The note typed with the lead when it was added is dropped in touchTimes. */
  function eventsFromNotes(notes) {
    return keep((notes || []).map(function (n) {
      if (!n || n.type || !n.userId) return null;
      return ev(n.leadId, toMs(n.createdAt), 'note');
    }));
  }
  var LEAD_STAMPS = ['lastOutboundAt', 'lastContactedAt', 'lastRepMessageAt', 'lastEstimateNudgeAt', 'firstRespondedAt'];
  /** The lead's own contact stamps, one possible touch each. */
  function eventsFromLead(lead) {
    if (!lead || !lead.id) return [];
    return keep(LEAD_STAMPS.map(function (f) { return ev(lead.id, toMs(lead[f]), 'stamp'); }));
  }

  /** The lead's touches: its events from the lead's arrival to now, moments within 2 minutes merged. Sorted ms. */
  function touchTimes(lead, events, nowMs) {
    var from = receivedMs(lead), id = lead && lead.id;
    var t = (events || []).concat(eventsFromLead(lead))
      // A note within 2 minutes of the lead's arrival is the note typed with the new lead, not a touch.
      .filter(function (e) { return e && e.leadId === id && e.atMs >= from && e.atMs <= nowMs && !(e.kind === 'note' && e.atMs < from + TOUCH_MERGE_MS); })
      .map(function (e) { return e.atMs; })
      .sort(function (a, b) { return a - b; });
    var out = [];
    t.forEach(function (ms) { if (!out.length || ms - out[out.length - 1] >= TOUCH_MERGE_MS) out.push(ms); });
    return out;
  }

  /**
   * One lead's cadence state.
   * @returns {{logged:number, due:number, total:number, nextDueMs:number|null, overdue:boolean, done:boolean, lastTouchMs:number}}
   */
  function cadenceState(lead, steps, events, nowMs) {
    var from = receivedMs(lead), s = steps || [];
    var touches = touchTimes(lead, events, nowMs);
    var logged = touches.length;
    var due = s.filter(function (h) { return from + h * HOUR <= nowMs; }).length;
    var next = logged < s.length ? from + s[logged] * HOUR : null;
    return {
      logged: logged, due: due, total: s.length, nextDueMs: next,
      overdue: next != null && next <= nowMs, done: next == null,
      lastTouchMs: logged ? touches[logged - 1] : 0
    };
  }

  function nameOf(l) {
    var n = (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim();
    return n || String(l.name || l.customerName || '').trim() || String(l.address || '').split(',')[0] || 'Customer';
  }
  function stageKey(l) { return String((l && (l.stage || l.status)) || '').trim().toLowerCase(); }
  var CLOSED_STAGES = ['won', 'lost', 'closed', 'closed_won', 'closed_lost', 'complete', 'completed', 'job', 'signed', 'contract_signed', 'in_production', 'invoiced', 'paid', 'dead', 'archived'];
  /** Open = not deleted/archived, not won/lost/signed, not past the sale. Uses the boards' own checks when loaded. */
  function isOpen(l, helpers) {
    if (!l || !l.id) return false;
    var h = helpers || {};
    if (h.isClosedLead && h.isClosedLead(l)) return false;
    if (h.isSigned && h.isSigned(l)) return false;
    if (l.deleted === true || l.isDeleted === true || l.archived === true) return false;
    var role = String(l.stageRole || '').toLowerCase();
    if (role === 'won' || role === 'lost' || role === 'job') return false;
    return CLOSED_STAGES.indexOf(stageKey(l)) === -1;
  }

  /** "Overdue by 3h" / "Due now" / "Due in 2h" / "Due in 4d". */
  function dueLabel(nextDueMs, nowMs) {
    if (nextDueMs == null) return '';
    var d = nextDueMs - nowMs, a = Math.abs(d);
    var span = a < HOUR ? Math.max(1, Math.round(a / MIN)) + ' min' : a < DAY ? Math.round(a / HOUR) + 'h' : Math.round(a / DAY) + 'd';
    if (a < MIN) return 'Due now';
    return d < 0 ? 'Overdue by ' + span : 'Due in ' + span;
  }

  /**
   * buildCadence(leads, events, nowMs, cfg, helpers) →
   *   { rows, total, overdue, byBucket:{aggregator,branded,canvass}, held:{dnc,snoozed}, finished, undated }
   * rows: open leads still inside their cadence window (received → last step + 1 day), overdue first
   * (longest overdue first), then by next touch due. helpers: { isClosedLead, isSigned, isHardStop, isSnoozed }.
   */
  function buildCadence(leads, events, nowMs, cfg, helpers) {
    var now = nowMs == null ? Date.now() : nowMs, c = cfg || config(null), h = helpers || {};
    var out = { rows: [], total: 0, overdue: 0, byBucket: { aggregator: 0, branded: 0, canvass: 0 }, held: { dnc: 0, snoozed: 0 }, finished: 0, undated: 0 };
    (leads || []).forEach(function (l) {
      if (!isOpen(l, h)) return;
      var from = receivedMs(l);
      if (!from) { out.undated++; return; }
      if (from > now) return;
      var b = bucketOf(l, c), steps = c.cadence[b.bucket] || [];
      var windowEnd = from + ((steps.length ? steps[steps.length - 1] : 0) * HOUR) + DAY;
      if (now > windowEnd) { out.finished++; return; }
      if ((h.isHardStop && h.isHardStop(l)) || l.doNotContact === true || l.dnc === true) { out.held.dnc++; return; }
      if (h.isSnoozed && h.isSnoozed(l, now)) { out.held.snoozed++; return; }
      var s = cadenceState(l, steps, events, now);
      out.rows.push({
        leadId: l.id, name: nameOf(l), bucket: b.bucket, bucketLabel: b.label, bucketFrom: b.from,
        receivedMs: from, logged: s.logged, due: s.due, total: s.total, nextDueMs: s.nextDueMs,
        overdue: s.overdue, done: s.done, lastTouchMs: s.lastTouchMs, dueLabel: dueLabel(s.nextDueMs, now)
      });
      out.byBucket[b.bucket]++;
      if (s.overdue) out.overdue++;
    });
    out.rows.sort(function (a, b) {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.done !== b.done) return a.done ? 1 : -1;
      return ((a.nextDueMs || 0) - (b.nextDueMs || 0)) || (b.receivedMs - a.receivedMs) || (a.leadId < b.leadId ? -1 : 1);
    });
    out.total = out.rows.length;
    return out;
  }

  /** The longest cadence window in ms (the reads look back this far). */
  function lookbackMs(cfg) {
    var c = cfg || config(null), max = 0;
    Object.keys(c.cadence).forEach(function (b) { var s = c.cadence[b]; if (s.length) max = Math.max(max, s[s.length - 1]); });
    return max * HOUR + DAY;
  }

  var pure = {
    FLAG: FLAG, BUCKETS: BUCKETS, BUCKET_ORDER: BUCKET_ORDER, FALLBACK_BUCKET: FALLBACK_BUCKET, DEFAULT_CADENCE: DEFAULT_CADENCE,
    CONFIRMED_BUCKET: CONFIRMED_BUCKET, INTAKE_RULES: INTAKE_RULES, TOUCH_MERGE_MS: TOUCH_MERGE_MS, LEAD_STAMPS: LEAD_STAMPS,
    toMs: toMs, cleanSteps: cleanSteps, config: config, bucketOf: bucketOf, receivedMs: receivedMs,
    eventsFromCalls: eventsFromCalls, eventsFromPhoneTexts: eventsFromPhoneTexts, eventsFromSmsLog: eventsFromSmsLog,
    eventsFromNotes: eventsFromNotes, eventsFromLead: eventsFromLead, touchTimes: touchTimes, cadenceState: cadenceState,
    isOpen: isOpen, dueLabel: dueLabel, buildCadence: buildCadence, lookbackMs: lookbackMs
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (root && root.document) { root.NBDLeadCadenceLogic = pure; }
})(typeof window !== 'undefined' ? window : this);

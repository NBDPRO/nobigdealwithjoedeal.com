/**
 * near-jobs-logic.js — the rules behind "Near my jobs" (2026-12-17, Stronger Summit
 * row 15 / Q6, the geo-reactivation list). Pure: no DOM, no Firestore, no clock and
 * no global read; the time and the tenant's stage-role function are passed in.
 *
 * While a job is in production (a stage whose role is "job": job created through
 * installing), list who lives within 1, 2 or 3 miles of that job's address:
 *   open_lead      not sold, not lost, and quiet for 30+ days
 *   lost_lead      lost, quiet for 30+ days, and not lost as "do not contact"
 *   past_customer  a won job (not one that still owes money: Collections, Invoiced)
 * newest first (the latest real activity), then nearest. Never listed: the job itself,
 * another job in production, a signed contract, a deleted / archived / test / sample /
 * prospect lead.
 *
 * Do Not Contact, STOP and opt-out marks (doNotContact, dnc, doNotText, smsOptOut,
 * smsOptedOut, stopRequested, emailOptOut, unsubscribed, emailUnsubscribed, a DNC /
 * "do not contact" tag, a lost reason that says do not contact / STOP / opted out)
 * are left out; `excluded` counts the ones that would otherwise be listed (inside
 * the radius). A lead with no usable map location (lat / lng) is never placed or
 * guessed; `noLocation` counts the ones that would otherwise be candidates.
 *
 * Distance is the haversine the storm tools use (functions/agent-mcp-logic.js
 * haversineMi; the suite pins the two equal). Last activity is the newest of
 * createdAt, stageStartedAt, closedAt, lastContactedAt, lastOutboundAt,
 * lastRepMessageAt, installCompletedAt and completedAt, never updatedAt (syncs and
 * mirrors bump that, which would hide the leads that are truly quiet).
 *
 * Nothing here writes or sends. The screen (near-jobs.js) offers "Draft text", which
 * files ONE pending draft in the Agent inbox through the existing fileLeadTextDraft
 * callable with the fixed TEMPLATE_KEY (functions/near-job-templates.js); the owner
 * edits and sends it himself, where STOP / Do Not Text / consent are checked again.
 *
 * Loaded with near-jobs.js in the 'nearjobs' bundle (dark-features.js, flag
 * nearJobsList). Pinned by tests/near-jobs-2026-12-17.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'nearJobsList';
  var TEMPLATE_KEY = 'nj_nearby_checkin';
  var RADII = [1, 2, 3];
  var DEFAULT_MILES = 3;
  var QUIET_DAYS = 30;
  var MAX_ROWS = 100;
  var DAY = 86400000;
  // A stamp more than a day ahead of the reader's clock is a bad stamp, not activity.
  var AHEAD_SLACK_MS = DAY;

  function has(map, k) { return Object.prototype.hasOwnProperty.call(map, k); }

  // ── Distance ───────────────────────────────────────────────────────────────
  /** Miles between two points (the same formula and radius as functions/agent-mcp-logic.js haversineMi). */
  function haversineMi(la1, lo1, la2, lo2) {
    var R = 3958.8, toR = function (x) { return x * Math.PI / 180; };
    var dLa = toR(la2 - la1), dLo = toR(lo2 - lo1);
    var h = Math.pow(Math.sin(dLa / 2), 2) + Math.cos(toR(la1)) * Math.cos(toR(la2)) * Math.pow(Math.sin(dLo / 2), 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v === 'string' && v.trim() !== '') { var n = Number(v); return isFinite(n) ? n : NaN; }
    return NaN;
  }
  /** { lat, lng } when the lead has a real map point, else null (0,0 and out-of-range values are no location). */
  function locationOf(l) {
    if (!l || typeof l !== 'object') return null;
    var lat = num(l.lat), lng = num(l.lng);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    if (lat === 0 && lng === 0) return null;
    return { lat: lat, lng: lng };
  }
  /** 1, 2 or 3; anything else is the default (3). */
  function milesOf(v) {
    var m = num(v);
    return RADII.indexOf(m) !== -1 ? m : DEFAULT_MILES;
  }

  // ── Time ───────────────────────────────────────────────────────────────────
  function toMs(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) && v > 0 ? v : 0;
    if (typeof v.toMillis === 'function') { try { return v.toMillis() || 0; } catch (_) { return 0; } }
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (v instanceof Date) { var d = v.getTime(); return isFinite(d) ? d : 0; }
    if (typeof v === 'string') { var t = Date.parse(v); return isFinite(t) && t > 0 ? t : 0; }
    return 0;
  }
  var ACTIVITY = ['createdAt', 'stageStartedAt', 'closedAt', 'lastContactedAt', 'lastOutboundAt', 'lastRepMessageAt', 'installCompletedAt', 'completedAt'];
  /** The newest real activity on the lead (epoch ms), 0 when none can be read. Never updatedAt. */
  function lastActivityMs(l, nowMs) {
    var best = 0, cap = (Number(nowMs) || 0) + AHEAD_SLACK_MS;
    for (var i = 0; i < ACTIVITY.length; i++) {
      var t = toMs(l[ACTIVITY[i]]);
      if (t > best && (!nowMs || t <= cap)) best = t;
    }
    return best;
  }

  // ── Stage role ─────────────────────────────────────────────────────────────
  var ROLES = { 'new': 1, active: 1, job: 1, won: 1, lost: 1 };
  // The default stage keys (crm-stages.js) for a caller with no role function, plus the legacy names.
  var JOB_KEYS = ['job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled', 'install_in_progress', 'in_progress'];
  var WON_KEYS = ['closed', 'install_complete', 'final_photos', 'final_payment', 'deductible_collected', 'invoiced', 'collections', 'warranty_claim', 'complete', 'completed', 'closed_won'];
  var LOST_KEYS = ['lost', 'closed_lost'];
  var SOLD_KEYS = ['contract_signed', 'approved'];
  var OWES_KEYS = ['collections', 'invoiced'];
  // Installing first: the crew is there now, so "near you" is truest.
  var JOB_ORDER = ['install_in_progress', 'in_progress', 'crew_scheduled', 'materials_delivered', 'materials_ordered', 'permit_pulled', 'job_created'];

  function keyOf(v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/[\s-]+/g, '_'); }
  function stageKeyOf(l) { return keyOf(l._stageKey || l.stage); }
  function roleOf(l, fn) {
    if (typeof l._stageRole === 'string' && has(ROLES, l._stageRole)) return l._stageRole;
    if (typeof l.stageRole === 'string' && has(ROLES, l.stageRole)) return l.stageRole;
    if (typeof fn === 'function') {
      try { var r = fn(l._stageKey || l.stage); if (typeof r === 'string' && has(ROLES, r)) return r; } catch (_) { /* the built-in map decides */ }
    }
    var k = stageKeyOf(l);
    if (JOB_KEYS.indexOf(k) !== -1) return 'job';
    if (WON_KEYS.indexOf(k) !== -1) return 'won';
    if (LOST_KEYS.indexOf(k) !== -1) return 'lost';
    if (k === '' || k === 'new' || k === 'new_lead') return 'new';
    return 'active';
  }

  // ── Who is a real lead ─────────────────────────────────────────────────────
  // A stored yes / no. Anything that is not a plain "no" counts as set, so an odd value keeps a lead OUT.
  function flagged(v) {
    if (typeof v !== 'string') return !!v;
    var s = v.trim().toLowerCase();
    return !(s === '' || s === 'false' || s === '0' || s === 'no' || s === 'n' || s === 'off');
  }
  function idOf(l) { return l && typeof l === 'object' && l.id != null && String(l.id) !== '' ? String(l.id) : ''; }
  function isReal(l) {
    if (!idOf(l)) return false;
    return !(l.deleted === true || flagged(l.isDeleted) || flagged(l.archived) || flagged(l._test) || flagged(l.e2eTestData) ||
      flagged(l.isProspect) || flagged(l.isSample) || l.meter === 'sample');
  }

  // ── Do Not Contact ─────────────────────────────────────────────────────────
  var DNC_FIELDS = ['doNotContact', 'dnc', 'doNotText', 'smsOptOut', 'smsOptedOut', 'stopRequested', 'emailOptOut', 'unsubscribed', 'emailUnsubscribed'];
  var DNC_WORDS = /\bdo[\s_-]*not[\s_-]*(contact|call|text)\b|\bdnc\b|\bstop\b|\bopt(?:ed)?[\s_-]*out\b|\bunsubscrib/i;
  /** Is the lead marked Do Not Contact, STOP or opted out anywhere we can see? */
  function doNotContact(l) {
    for (var i = 0; i < DNC_FIELDS.length; i++) if (flagged(l[DNC_FIELDS[i]])) return true;
    var tags = Array.isArray(l.tags) ? l.tags : [];
    for (var j = 0; j < tags.length; j++) if (typeof tags[j] === 'string' && DNC_WORDS.test(tags[j])) return true;
    if (roleOf(l) === 'lost' || LOST_KEYS.indexOf(stageKeyOf(l)) !== -1 || l.lostReason || l.lostReasonKey) {
      if (DNC_WORDS.test(String(l.lostReasonKey || '')) || DNC_WORDS.test(String(l.lostReason || '')) || DNC_WORDS.test(String(l.lostReasonNote || ''))) return true;
    }
    return false;
  }

  // ── Active jobs ────────────────────────────────────────────────────────────
  function nameOf(l) {
    var s = (String(l.firstName || '') + ' ' + String(l.lastName || '')).replace(/\s+/g, ' ').trim() || String(l.name || '').trim();
    return (s || 'No name').slice(0, 80);
  }
  function addressOf(l) { return String(l.address || '').replace(/\s+/g, ' ').trim().slice(0, 120); }
  /** Is this lead a job in production (role "job")? o = { roleOf }. */
  function isActiveJob(l, o) { return isReal(l) && roleOf(l, o && o.roleOf) === 'job'; }
  /** The jobs to pick from: [{ id, name, address, stage, located }], installing first, then by name. */
  function activeJobs(leads, o) {
    var list = (Array.isArray(leads) ? leads : []).filter(function (l) { return isActiveJob(l, o); });
    function rank(l) { var i = JOB_ORDER.indexOf(stageKeyOf(l)); return i === -1 ? JOB_ORDER.length : i; }
    return list.sort(function (a, b) {
      return rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b)) || (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0);
    }).map(function (l) {
      return { id: idOf(l), name: nameOf(l), address: addressOf(l), stage: String(l.stage || ''), located: !!locationOf(l) };
    });
  }

  // ── Who is listed ──────────────────────────────────────────────────────────
  /** 'past_customer' | 'open_lead' | 'lost_lead' | null (not a target for this list). */
  function kindOf(l, env) {
    var role = roleOf(l, env.roleOf), k = stageKeyOf(l);
    if (role === 'job') return null;
    if (role === 'won') return OWES_KEYS.indexOf(k) !== -1 ? null : 'past_customer';
    if (SOLD_KEYS.indexOf(k) !== -1) return null;
    var last = lastActivityMs(l, env.nowMs);
    var quiet = !last || env.nowMs - last >= QUIET_DAYS * DAY;
    if (!quiet) return null;
    return role === 'lost' ? 'lost_lead' : 'open_lead';
  }

  /**
   * job: the job's lead. leads: the company's leads (window._leads). o = { nowMs, miles, roleOf }.
   * -> { jobLocated, miles, rows: [{ id, name, address, kind, miles, lastMs }], more, counts, excluded, noLocation }
   */
  function nearby(job, leads, o) {
    var opt = o && typeof o === 'object' ? o : {};
    var env = { nowMs: Number(opt.nowMs) || 0, roleOf: opt.roleOf };
    var miles = milesOf(opt.miles);
    var out = { jobLocated: false, miles: miles, rows: [], more: 0, counts: { open_lead: 0, lost_lead: 0, past_customer: 0 }, excluded: 0, noLocation: 0 };
    var here = job ? locationOf(job) : null;
    if (!here || !env.nowMs) return out;
    out.jobLocated = true;
    var jobId = idOf(job), seen = Object.create(null), rows = [];
    (Array.isArray(leads) ? leads : []).forEach(function (l) {
      if (!isReal(l)) return;
      var id = idOf(l);
      if (id === jobId || seen[id]) return;
      seen[id] = true;
      var kind = kindOf(l, env);
      if (!kind) return;
      var dnc = doNotContact(l);
      var at = locationOf(l);
      if (!at) { if (!dnc) out.noLocation++; return; }
      var d = haversineMi(here.lat, here.lng, at.lat, at.lng);
      if (!(d <= miles)) return;
      if (dnc) { out.excluded++; return; }
      out.counts[kind]++;
      rows.push({ id: id, name: nameOf(l), address: addressOf(l), kind: kind, miles: Math.round(d * 10) / 10, lastMs: lastActivityMs(l, env.nowMs), d: d });
    });
    rows.sort(function (a, b) { return b.lastMs - a.lastMs || a.d - b.d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    out.more = Math.max(0, rows.length - MAX_ROWS);
    out.rows = rows.slice(0, MAX_ROWS).map(function (r) { return { id: r.id, name: r.name, address: r.address, kind: r.kind, miles: r.miles, lastMs: r.lastMs }; });
    return out;
  }

  var KIND_LABEL = { open_lead: 'Open lead', lost_lead: 'Lost lead', past_customer: 'Past customer' };

  var api = {
    FLAG: FLAG, TEMPLATE_KEY: TEMPLATE_KEY, RADII: RADII, DEFAULT_MILES: DEFAULT_MILES, QUIET_DAYS: QUIET_DAYS, MAX_ROWS: MAX_ROWS, KIND_LABEL: KIND_LABEL,
    haversineMi: haversineMi, locationOf: locationOf, milesOf: milesOf, lastActivityMs: lastActivityMs, roleOf: roleOf,
    doNotContact: doNotContact, isActiveJob: isActiveJob, activeJobs: activeJobs, nearby: nearby,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && !root.NBDNearJobsLogic) root.NBDNearJobsLogic = api;
})(typeof window !== 'undefined' ? window : null);

/**
 * lead-source-fixer.js — "Confirmed source" (2026-10-19).
 *
 * The source stamped on a lead at intake misattributes badly (a Thumbtack lead
 * that was a referral, an Angi job tagged "Website"). Jo judges marketing by
 * collected dollars per ad dollar, so the OWNER records, customer by customer,
 * where the money really came from:
 *
 *   leads/{id}.confirmedSource      yelp | thumbtack_paid | thumbtack_direct |
 *                                   referral | repeat | door_knock | google |
 *                                   manufacturer_locator | other
 *   (2026-12-09 adds: angi_homeadvisor | meta_ads | nextdoor | google_lsa | google_business |
 *    yard_sign | storm_canvass | insurance_partner | direct_mail)
 *   (2026-12-16: yelp is a source again (Joe: Yelp is active). It was folded into
 *    Other from 2026-12-12 (#3461); a stored 'yelp' now reads as Yelp, and Yelp
 *    ad spend as Yelp's. Nothing was migrated either way.)
 *   leads/{id}.confirmedSourceNote  optional free text (<= 300 chars)
 *   leads/{id}.confirmedSourceReferrer  who referred it (door_knock / referral only, <= 100 chars)
 *   leads/{id}.confirmedSourceBy    uid of the owner who answered
 *   leads/{id}.confirmedSourceAt    server timestamp
 *
 * Written only by the owner / company_admin (firestore.rules
 * confirmedSourceWriteOk), by hand, one tap per customer. Never inferred: the
 * intake source is shown as a hint and is NEVER copied into the answer.
 *
 * Three screens in one modal (button on the CRM board toolbar):
 *   Review  one customer at a time, collected customers still missing an
 *           answer, biggest collected dollars first, nine big tap targets.
 *   Report  per confirmed source: customers paid, collected dollars, ad spend
 *           where entered, collected dollars per ad dollar.
 *   Website pages (2026-11-26) per website page: leads, inspected, sold and
 *           COLLECTED dollars, last month and the last 12 months (wpBuild,
 *           the same rules as the monthly marketing report).
 *   To confirm (2026-12-17) every lead with no confirmed source, newest
 *           first (last 90 days, or all): confirm the intake tag where it names
 *           one source, or correct it from the list, one tap per lead. Reads
 *           only the board's leads; writes one lead per tap, never in bulk.
 *
 * Money rules: "collected" = invoice payments minus refunds, dated by when the
 * payment arrived (NBDRevenue.paymentsOf, the one definition in
 * collected-revenue.js). All arithmetic is in integer cents. Ad spend is the
 * owner's monthly spend (NBDNumbersData.loadSpend, owner-only): Yelp spend
 * belongs to yelp, Thumbtack spend to thumbtack_paid, Angi / HomeAdvisor spend to angi_homeadvisor, and so
 * on (SPEND_KEY); sources with no ad spend show "—", never 0 dollars per dollar.
 *
 * Ships DARK behind the `leadSourceFixer` feature flag (feature_flags/_default).
 * Absent / false = no button, nothing renders, nothing reads, nothing writes.
 * No boot-time reads: invoices and spend load only when the modal opens.
 *
 * Pure logic is exported for tests (module.exports under Node).
 */
(function (root) {
  'use strict';

  // ── pure ─────────────────────────────────────────────────────────────
  var FLAG = 'leadSourceFixer';
  var NOTE_MAX = 300;
  var SOURCES = [
    { key: 'yelp', label: 'Yelp' },
    { key: 'thumbtack_paid', label: 'Thumbtack (paid lead)' },
    { key: 'thumbtack_direct', label: 'Thumbtack (hired me directly)' },
    { key: 'referral', label: 'Referral' },
    { key: 'repeat', label: 'Repeat customer' },
    { key: 'door_knock', label: 'Door knock' },
    { key: 'google', label: 'Google' },
    { key: 'manufacturer_locator', label: 'Manufacturer locator' },
    { key: 'angi_homeadvisor', label: 'Angi / HomeAdvisor' },
    { key: 'meta_ads', label: 'Facebook / Instagram' },
    { key: 'nextdoor', label: 'Nextdoor' },
    { key: 'google_lsa', label: 'Google Local Services' },
    { key: 'google_business', label: 'Google Business Profile' },
    { key: 'yard_sign', label: 'Yard sign / truck' },
    { key: 'storm_canvass', label: 'Storm canvassing' },
    { key: 'insurance_partner', label: 'Insurance agent / adjuster' },
    { key: 'direct_mail', label: 'Direct mail' },
    { key: 'other', label: 'Other' },
  ];
  var REFERRER_SOURCES = ['door_knock', 'referral'];
  var REFERRER_MAX = 100;
  var SOURCE_KEYS = SOURCES.map(function (s) { return s.key; });
  // confirmedSource -> the key its ad spend is entered under (numbers-logic spendKey).
  // A value may be a list (Angi and HomeAdvisor are entered as two spend lines but are one source here).
  var SPEND_KEY = { yelp: 'yelp', thumbtack_paid: 'thumbtack', angi_homeadvisor: ['angi', 'homeadvisor'],
    meta_ads: 'facebook', nextdoor: 'nextdoor', google_lsa: 'google_lsa', direct_mail: 'direct_mail' };
  // LEGACY, read-only: a retired confirmedSource key -> the source it now counts as.
  // Empty since 2026-12-16 (Yelp is a source again; 2026-12-12 to 2026-12-16 it held
  // { yelp: 'other' }). Never offered as a choice, never written.
  var LEGACY_SOURCE = {};
  // Spend entered under a retired key, read (never written) as part of a source's spend.
  // Not in SPEND_KEY, so no spend box is ever offered for it. Empty since 2026-12-16.
  var LEGACY_SPEND_KEY = {};
  var RANGES = [
    { key: 'all', label: 'All time' },
    { key: 'l12', label: 'Last 12 months' },
    { key: 'ytd', label: 'This year' },
    { key: 'l3', label: 'Last 3 months' },
  ];

  function isValidSource(v) { return typeof v === 'string' && SOURCE_KEYS.indexOf(v) >= 0; }
  /** A stored confirmedSource as it reads today: a legacy key folds into its successor. */
  function sourceOf(v) { return typeof v === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_SOURCE, v) ? LEGACY_SOURCE[v] : v; }
  /** The spend keys a source's ad spend is READ from (entered key(s), then any legacy key). */
  function spendKeysOf(k) {
    var out = [].concat(SPEND_KEY[k] || []);
    if (Object.prototype.hasOwnProperty.call(LEGACY_SPEND_KEY, k)) out = out.concat(LEGACY_SPEND_KEY[k]);
    return out.length ? out : null;
  }
  function labelOf(key) {
    for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i].key === key) return SOURCES[i].label;
    return key === 'unconfirmed' ? 'Not confirmed yet' : key === 'unlinked' ? 'Not linked to a customer' : String(key || '');
  }
  function cleanNote(n) {
    var s = String(n == null ? '' : n).replace(/\s+/g, ' ').trim();
    return s.length > NOTE_MAX ? s.slice(0, NOTE_MAX) : s;
  }

  /** Owner / company_admin / platform admin; a solo operator (no role, own uid) is the owner. Viewers and reps never. */
  function canConfirm(claims, uid) {
    var c = claims || {}, role = c.role || '';
    if (role === 'admin' || role === 'company_admin') return true;
    if (role) return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return t;
    if (t instanceof Date) return t.getTime();
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.toDate === 'function') return t.toDate().getTime();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return isFinite(v) ? v : 0;
  }
  function nameOf(lead) {
    var n = ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || String(lead.name || '').trim();
    return n || String(lead.address || '').split(',')[0] || 'Customer';
  }
  function intakeSource(lead) { var s = String(lead && lead.source == null ? '' : lead.source).trim(); return s || 'Unknown'; }
  function countsAsCustomer(lead) { return !!lead && !!lead.id && lead.deleted !== true && !lead.isProspect; }

  /** { start, end } ms for a preset (local calendar months), null bounds = open. Also the 'YYYY-MM' span for spend. */
  function rangeFor(preset, now) {
    var d = new Date(now == null ? Date.now() : now), y = d.getFullYear(), m = d.getMonth();
    var firstMonth;
    if (preset === 'ytd') firstMonth = new Date(y, 0, 1);
    else if (preset === 'l12') firstMonth = new Date(y, m - 11, 1);
    else if (preset === 'l3') firstMonth = new Date(y, m - 2, 1);
    else return { key: 'all', startMs: null, endMs: null, fromMonth: null, toMonth: null };
    var end = new Date(y, m + 1, 1).getTime() - 1;
    return { key: preset, startMs: firstMonth.getTime(), endMs: end, fromMonth: monthKey(firstMonth.getTime()), toMonth: monthKey(end) };
  }
  function monthKey(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  /**
   * Collected cents per lead id, plus money on invoices with no lead.
   * @param {Array} invoices
   * @param {Function} paymentsOf  NBDRevenue.paymentsOf (payments dated, refunds negative)
   */
  function collectedCents(invoices, paymentsOf, startMs, endMs) {
    var byLead = {}, unlinked = 0, total = 0;
    (invoices || []).forEach(function (inv) {
      if (!inv || inv.deleted === true) return;
      paymentsOf(inv).forEach(function (p) {
        var ms = toMs(p.at);
        if (!ms) return;
        if (startMs != null && ms < startMs) return;
        if (endMs != null && ms > endMs) return;
        var c = Math.round((parseFloat(p.amount) || 0) * 100);
        total += c;
        if (inv.leadId) byLead[inv.leadId] = (byLead[inv.leadId] || 0) + c; else unlinked += c;
      });
    });
    return { byLead: byLead, unlinkedCents: unlinked, totalCents: total };
  }

  /**
   * The review queue: customers with collected money (all time, > 0) and no valid
   * confirmedSource. Biggest collected dollars first (they move the answer most).
   */
  function reviewQueue(leads, allTimeByLead, skipped) {
    var skip = skipped instanceof Set ? skipped : new Set(skipped || []);
    var out = [];
    (leads || []).forEach(function (l) {
      if (!countsAsCustomer(l) || isValidSource(sourceOf(l.confirmedSource)) || skip.has(l.id)) return;
      var c = (allTimeByLead || {})[l.id] || 0;
      if (c <= 0) return;
      out.push({ id: l.id, lead: l, name: nameOf(l), intake: intakeSource(l), collectedCents: c });
    });
    out.sort(function (a, b) { return b.collectedCents - a.collectedCents || (a.id < b.id ? -1 : 1); });
    return out;
  }

  /** How many collected customers are confirmed vs total (for the progress line). */
  function coverage(leads, allTimeByLead) {
    var total = 0, done = 0;
    (leads || []).forEach(function (l) {
      if (!countsAsCustomer(l) || ((allTimeByLead || {})[l.id] || 0) <= 0) return;
      total++; if (isValidSource(sourceOf(l.confirmedSource))) done++;
    });
    return { total: total, done: done };
  }

  /** Ad spend cents for one spend key over the range's months; null when nothing was entered. */
  function spendCentsFor(spendMonths, spendKey, fromMonth, toMonth) {
    if (!spendMonths || !spendKey) return null;
    var sum = 0, any = false;
    Object.keys(spendMonths).forEach(function (mo) {
      if (fromMonth && mo < fromMonth) return;
      if (toMonth && mo > toMonth) return;
      var v = Number((spendMonths[mo] || {})[spendKey]);
      if (v > 0) { sum += Math.round(v); any = true; }
    });
    return any ? sum : null;
  }

  /**
   * The report. One row per confirmed source (fixed order), then "not confirmed
   * yet", then money on invoices with no customer, so the rows add up to the
   * collected total.
   * @param {Array} leads
   * @param {{byLead:Object, unlinkedCents:number}} coll  collectedCents() for the range
   * @param {Object|null} spendMonths  { 'YYYY-MM': { spendKey: cents } } or null (no access / none)
   * @param {{fromMonth:?string,toMonth:?string}} range
   */
  function buildReport(leads, coll, spendMonths, range) {
    range = range || {};
    var rows = {};
    SOURCE_KEYS.concat(['unconfirmed']).forEach(function (k) { rows[k] = { key: k, label: labelOf(k), customers: 0, collectedCents: 0 }; });
    var seen = {};
    (leads || []).forEach(function (l) {
      if (!l || !l.id) return;
      var c = (coll.byLead || {})[l.id];
      if (!c) return;
      seen[l.id] = true;
      var cs = sourceOf(l.confirmedSource);
      var k = isValidSource(cs) ? cs : 'unconfirmed';
      rows[k].collectedCents += c;
      if (c > 0) rows[k].customers++;
    });
    // Payments on a lead id we do not hold (deleted / other tenant's id) stay visible, not dropped.
    var orphan = 0;
    Object.keys(coll.byLead || {}).forEach(function (id) { if (!seen[id]) orphan += coll.byLead[id]; });
    var list = SOURCE_KEYS.concat(['unconfirmed']).map(function (k) { return rows[k]; });
    var unlinked = (coll.unlinkedCents || 0) + orphan;
    if (unlinked) list.push({ key: 'unlinked', label: labelOf('unlinked'), customers: 0, collectedCents: unlinked });
    var total = list.reduce(function (s, r) { return s + r.collectedCents; }, 0);
    list.forEach(function (r) {
      r.sharePct = total > 0 ? Math.round(r.collectedCents / total * 100) : null;
      var sk = spendKeysOf(r.key);
      r.spendCents = null;
      [].concat(sk || []).forEach(function (one) {
        var c = spendCentsFor(spendMonths, one, range.fromMonth, range.toMonth);
        if (c != null) r.spendCents = (r.spendCents || 0) + c;
      });
      r.perAdDollar = r.spendCents > 0 ? Math.round(r.collectedCents / r.spendCents * 100) / 100 : null;
    });
    return { rows: list, totalCents: total, customers: list.reduce(function (s, r) { return s + r.customers; }, 0) };
  }

  /** Firestore patch for an answer. `ts` is serverTimestamp() in the browser. null source clears it. */
  function cleanReferrer(r) {
    var s = String(r == null ? '' : r).replace(/\s+/g, ' ').trim();
    return s.length > REFERRER_MAX ? s.slice(0, REFERRER_MAX) : s;
  }
  // The referrer key is written only when it carries a name, or clears one the lead already has
  // (clearReferrer), so an answer without a referrer is the same four fields as before 2026-12-09.
  function answerPatch(sourceKey, note, uid, ts, referrer, clearReferrer) {
    if (sourceKey !== null && !isValidSource(sourceKey)) return null;
    if (!uid) return null;
    var n = cleanNote(note), ref = cleanReferrer(referrer);
    var keepRef = sourceKey && REFERRER_SOURCES.indexOf(sourceKey) >= 0 && ref;
    var p = { confirmedSource: sourceKey, confirmedSourceNote: sourceKey && n ? n : null, confirmedSourceBy: uid, confirmedSourceAt: ts };
    if (keepRef || clearReferrer) p.confirmedSourceReferrer = keepRef ? ref : null;
    return p;
  }

  function fmtMoney(cents) {
    var neg = cents < 0, c = Math.abs(Math.round(cents || 0));
    var d = Math.floor(c / 100), r = String(c % 100).padStart(2, '0');
    return (neg ? '-$' : '$') + String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + r;
  }

  // ── Website pages (2026-11-26) ───────────────────────────────────────
  // Per website page: leads -> inspected -> sold -> COLLECTED dollars, last
  // calendar month and the trailing 12 months. The same rules as the monthly
  // marketing report (functions/website-page-revenue.js, PR #3275; kept in
  // step by tests/lead-source-fixer-2026-10-19.test.js): the page a web lead
  // was sent from (lead.sourcePage), redirected URLs folded into their new
  // home; Inspected = an inspected-or-later stage now or in stageHistory, or
  // an inspection date already passed; Sold = numbers-logic isSale; Collected
  // = payments minus refunds dated by arrival (NBDRevenue.paymentsOf) from any
  // customer who came off that page, whenever they came in. Integer cents.
  var WP_ALIAS = {
    '/storm-check': '/roof-check', '/roof-score': '/roof-check', '/storm-report': '/roof-check',
    '/book': '/inspect', '/index': '/', 'homepage': '/',
    'estimate-funnel-v2': '/estimate', 'storm-alerts-page': '/storm-alerts',
  };
  var WP_COLLECTION = {
    estimate_leads: 'Instant Estimate', inspect_leads: 'Inspection / Storm tool', contact_leads: 'Contact form',
    free_roof_entries: 'Free Roof entry', storm_alert_subscribers: 'Storm signup',
  };
  // Built-in stage keys (functions/stage-roles.js BUILTIN_KEYS) and legacy names.
  var WP_STAGES = ('new contacted inspected claim_filed adjuster_meeting_scheduled adjuster_inspection_done scope_received ' +
    'estimate_submitted supplement_requested supplement_approved estimate_sent_cash negotiating prequal_sent loan_approved ' +
    'contract_signed job_created permit_pulled materials_ordered materials_delivered crew_scheduled install_in_progress ' +
    'install_complete final_photos deductible_collected invoiced final_payment collections closed warranty_claim warranty_scheduled ' +
    'warranty_repaired service_quoted service_approved lost').split(' ');
  var WP_LEGACY = {
    'new lead': 'new', 'estimate sent': 'estimate_submitted', 'approved': 'contract_signed', 'in progress': 'install_in_progress',
    'complete': 'closed', 'closed won': 'closed', 'closed lost': 'lost', 'won': 'closed', 'closed_won': 'closed', 'closed-won': 'closed',
  };

  function wpPageKey(lead) {
    var s = String((lead && lead.sourcePage) || '').trim();
    if (/^calcom:/i.test(s)) return 'Cal.com booking';
    s = s.replace(/^(?:page-form|message-box):/i, '');
    if (!s) {
      var col = WP_COLLECTION[lead && lead.publicLeadCollection];
      return '(page not recorded)' + (col ? ' · ' + col : '');
    }
    s = s.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].toLowerCase();
    if (s.charAt(0) === '/') {
      s = s.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
      if (s.length > 1) s = s.replace(/\/+$/, '');
      if (!s) s = '/';
    }
    return WP_ALIAS[s] || s;
  }
  /** Built-in stage key, or null for a tenant custom stage ('' = 'new'). */
  function wpStageKey(stage) {
    var s = String(stage == null ? '' : stage).trim();
    if (!s) return 'new';
    if (WP_STAGES.indexOf(s) >= 0) return s;
    var lower = s.toLowerCase();
    if (WP_LEGACY[lower]) return WP_LEGACY[lower];
    var snake = lower.replace(/[\s-]+/g, '_');
    return WP_STAGES.indexOf(snake) >= 0 ? snake : null;
  }
  function wpInspectedStage(stage) {
    var k = wpStageKey(stage);
    return !!k && k !== 'new' && k !== 'contacted' && k !== 'lost';
  }
  function wpReachedInspection(lead, nowMs, isSale) {
    if (!lead) return false;
    if (isSale(lead) || wpInspectedStage(lead.stage)) return true;
    var hist = Array.isArray(lead.stageHistory) ? lead.stageHistory : [];
    for (var i = 0; i < hist.length; i++) {
      var h = hist[i];
      if (h && (wpInspectedStage(h.to) || (h.from && wpInspectedStage(h.from)))) return true;
    }
    var insp = toMs(lead.inspectionDate);
    return insp > 0 && insp <= nowMs;
  }
  function wpAddMonths(ym, n) {
    var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + n;
    var yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
    return yy + '-' + String(mm + 1).padStart(2, '0');
  }
  /** Last calendar month and the 12 months ending with it; from inclusive, to exclusive, YYYY-MM-DD. */
  function wpWindows(todayYmd) {
    var thisMonth = String(todayYmd).slice(0, 7), last = wpAddMonths(thisMonth, -1), to = thisMonth + '-01';
    return {
      month: { from: last + '-01', to: to, label: last },
      year: { from: wpAddMonths(last, -11) + '-01', to: to, label: wpAddMonths(last, -11) + ' to ' + last },
    };
  }
  function wpDay(ms, tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }
  function wpEmpty(page) {
    return { page: page, month: { leads: 0, inspected: 0, sold: 0, collectedCents: 0 }, year: { leads: 0, inspected: 0, sold: 0, collectedCents: 0 } };
  }
  /**
   * @param {{leads:Array, invoices:Array, paymentsOf:Function, isSale:Function, nowMs:number, tz:string}} o
   * @returns {{windows, rows, total}} rows biggest 12-month collected first
   */
  function wpBuild(o) {
    var tz = o.tz || 'America/New_York', now = o.nowMs || Date.now();
    var win = wpWindows(wpDay(now, tz)), rows = {}, pageOf = {}, KEYS = ['month', 'year'];
    function row(p) { return rows[p] || (rows[p] = wpEmpty(p)); }
    function inWin(day, k) { return day >= win[k].from && day < win[k].to; }
    (o.leads || []).forEach(function (l) {
      if (!l || l.webLead !== true || l.deleted === true || l.e2eTestData || l.isProspect) return;
      var p = wpPageKey(l);
      if (l.id) pageOf[l.id] = p;
      var t = toMs(l.createdAt);
      if (!t) return;
      var day = wpDay(t, tz), insp = wpReachedInspection(l, now, o.isSale), sold = !!o.isSale(l);
      KEYS.forEach(function (k) {
        if (!inWin(day, k)) return;
        var r = row(p)[k];
        r.leads++; if (insp) r.inspected++; if (sold) r.sold++;
      });
    });
    (o.invoices || []).forEach(function (inv) {
      if (!inv || inv.deleted === true || inv.e2eTestData) return;
      var p = inv.leadId ? pageOf[inv.leadId] : null;
      if (!p) return;                                     // not a website customer
      o.paymentsOf(inv).forEach(function (pay) {
        var t = toMs(pay.at);
        if (!t) return;
        var day = wpDay(t, tz), c = Math.round((parseFloat(pay.amount) || 0) * 100);
        KEYS.forEach(function (k) { if (inWin(day, k)) row(p)[k].collectedCents += c; });
      });
    });
    var list = Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) {
      return b.year.collectedCents - a.year.collectedCents || b.year.sold - a.year.sold || b.year.leads - a.year.leads || (a.page < b.page ? -1 : 1);
    });
    var total = wpEmpty('All website pages');
    list.forEach(function (r) { KEYS.forEach(function (k) { ['leads', 'inspected', 'sold', 'collectedCents'].forEach(function (f) { total[k][f] += r[k][f]; }); }); });
    return { windows: win, rows: list, total: total };
  }

  // ── To confirm (2026-12-17) ──────────────────────────────────────────
  // Every lead (not just paying customers) with no valid confirmedSource, newest
  // first, so the owner can confirm or correct each one in one tap. The intake
  // tag stays a hint: it becomes a one-tap suggestion only where it names ONE
  // source beyond doubt, and nothing is written until the owner taps.
  var UNCONFIRMED_DAYS = 90;
  // Intake tags (dashboard.html #lSource, the bridges' tags) -> the confirmed
  // source(s) they can only mean. Thumbtack is two (a paid lead or a direct
  // hire), so both are offered and the owner picks. Website, Online, Direct,
  // Storm Alert, Other, Unknown and anything else get no suggestion.
  var INTAKE_SUGGEST = {
    'referral': ['referral'], 'door knock': ['door_knock'], 'storm canvass': ['storm_canvass'],
    'google': ['google'], 'google lsa': ['google_lsa'], 'google local services': ['google_lsa'],
    'google business profile': ['google_business'], 'angi': ['angi_homeadvisor'], 'homeadvisor': ['angi_homeadvisor'],
    'angi / homeadvisor': ['angi_homeadvisor'], 'facebook': ['meta_ads'], 'instagram': ['meta_ads'], 'nextdoor': ['nextdoor'],
    'direct mail': ['direct_mail'], 'repeat': ['repeat'], 'repeat customer': ['repeat'], 'yard sign': ['yard_sign'],
    'thumbtack': ['thumbtack_paid', 'thumbtack_direct'],
  };
  /** The one-tap suggestions for a lead's intake tag (valid keys only), or []. */
  function intakeSuggest(lead) {
    var s = String(lead && lead.source == null ? '' : lead.source).toLowerCase().replace(/\s+/g, ' ').trim();
    if (/^thumbtack\b/.test(s)) s = 'thumbtack';
    var list = Object.prototype.hasOwnProperty.call(INTAKE_SUGGEST, s) ? INTAKE_SUGGEST[s] : [];
    return list.filter(isValidSource);
  }
  /** When the lead came in (createdAt, else updatedAt, as the agent's lead_sources count), ms or 0. */
  function cameInMs(lead) { return toMs(lead && lead.createdAt) || toMs(lead && lead.updatedAt); }
  /**
   * The To confirm list. days = null for all time; otherwise leads that came in
   * within the last `days` days (an undated lead is in "all" only). Newest first.
   * @returns {{rows:Array, total:number, inWindow:number}} total = every unconfirmed lead
   */
  function unconfirmedList(leads, nowMs, days) {
    var cut = days == null ? null : (nowMs == null ? Date.now() : nowMs) - days * 86400000;
    var rows = [], total = 0;
    (leads || []).forEach(function (l) {
      if (!countsAsCustomer(l) || l.e2eTestData || isValidSource(sourceOf(l.confirmedSource))) return;
      total++;
      var t = cameInMs(l);
      if (cut != null && (!t || t < cut)) return;
      rows.push({ id: l.id, lead: l, name: nameOf(l), intake: intakeSource(l), cameInMs: t, suggest: intakeSuggest(l) });
    });
    rows.sort(function (a, b) { return (b.cameInMs || 0) - (a.cameInMs || 0) || (a.id < b.id ? -1 : 1); });
    return { rows: rows, total: total, inWindow: rows.length };
  }

  var pure = {
    isValidSource: isValidSource, sourceOf: sourceOf, spendKeysOf: spendKeysOf, labelOf: labelOf, cleanNote: cleanNote, canConfirm: canConfirm, rangeFor: rangeFor,
    collectedCents: collectedCents, reviewQueue: reviewQueue, coverage: coverage, spendCentsFor: spendCentsFor,
    buildReport: buildReport, answerPatch: answerPatch, cleanReferrer: cleanReferrer, fmtMoney: fmtMoney,
    intakeSuggest: intakeSuggest, unconfirmedList: unconfirmedList, cameInMs: cameInMs, INTAKE_SUGGEST: INTAKE_SUGGEST, UNCONFIRMED_DAYS: UNCONFIRMED_DAYS,
    wpPageKey: wpPageKey, wpStageKey: wpStageKey, wpReachedInspection: wpReachedInspection, wpWindows: wpWindows, wpBuild: wpBuild, WP_ALIAS: WP_ALIAS,
    SOURCES: SOURCES, SOURCE_KEYS: SOURCE_KEYS, SPEND_KEY: SPEND_KEY, LEGACY_SOURCE: LEGACY_SOURCE, LEGACY_SPEND_KEY: LEGACY_SPEND_KEY, RANGES: RANGES, NOTE_MAX: NOTE_MAX, FLAG: FLAG,
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (!root || !root.document) return;

  // ── browser ──────────────────────────────────────────────────────────
  var w = root, doc = root.document;
  if (w.NBDLeadSourceFixer) return;

  var overlay = null;
  var st = { tab: 'review', range: 'all', loading: false, error: '', invoices: null, spend: null, skipped: new Set(), last: null, saving: false, note: '', referrer: '', weekOffset: 0,
    th: null, thSaved: null, thState: '', appts: [], apptState: '', apptFrom: null, spendState: '', spendIn: {}, wkSpend: null,
    ucAll: false, ucShow: 50, ucLast: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m, t) { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); }
  function claims() { return w._userClaims || {}; }
  function uid() { return (w._user && w._user.uid) || (w.auth && w.auth.currentUser && w.auth.currentUser.uid) || null; }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function available() { return flagOn() && canConfirm(claims(), uid()); }
  function leads() { return w._leads || []; }
  function leadById(id) { return leads().filter(function (l) { return l && l.id === id; })[0] || null; }

  function allTime() { return collectedCents(st.invoices || [], w.NBDRevenue.paymentsOf, null, null); }
  function queue() { return reviewQueue(leads(), allTime().byLead, st.skipped); }

  function syncButton() {
    var b = doc.getElementById('leadSourceFixerBtn');
    if (b) b.hidden = !available();
  }

  async function loadData() {
    st.loading = true; st.error = ''; paint();
    try {
      if (!w.NBDRevenue || typeof w.NBDRevenue.loadInvoices !== 'function') throw new Error('Money data is not loaded on this page');
      st.invoices = await w.NBDRevenue.loadInvoices({ force: true });
      if (w.NBDRevenue.status && w.NBDRevenue.status() === 'failed') throw new Error('Payments could not be read');
      st.spend = null;
      if (w.NBDNumbersData && typeof w.NBDNumbersData.loadSpend === 'function') {
        var sp = await w.NBDNumbersData.loadSpend();
        st.spend = sp && sp.months ? sp.months : null;
      }
    } catch (e) {
      st.invoices = null; st.error = (e && e.message) || 'Could not load payments';
    }
    st.loading = false; paint();
  }

  // ── views ────────────────────────────────────────────────────────────
  function reviewHtml() {
    var q = queue(), cov = coverage(leads(), allTime().byLead);
    var h = '<p class="lsf-prog" role="status">' + cov.done + ' of ' + cov.total + ' paying customers confirmed' + (st.skipped.size ? ' · ' + st.skipped.size + ' skipped for now' : '') + '</p>';
    if (st.last) h += '<div class="lsf-undo"><span>Saved ' + esc(st.last.name) + ' as ' + esc(labelOf(st.last.key)) + '.</span><button type="button" class="lsf-btn" data-lsf-act="undo"' + (st.saving ? ' disabled' : '') + '>Undo</button></div>';
    if (!q.length) return h + '<p class="lsf-empty">' + (cov.total ? 'Every paying customer has a confirmed source. Open the Report.' : 'No customers with collected money yet.') + '</p>';
    var c = q[0], dis = st.saving ? ' disabled' : '';
    h += '<div class="lsf-card"><div class="lsf-name">' + esc(c.name) + '</div>' +
      '<div class="lsf-money">' + esc(fmtMoney(c.collectedCents)) + ' collected</div>' +
      '<div class="lsf-hint">Intake said: ' + esc(c.intake) + ' (a hint only, often wrong)</div>' +
      '<div class="lsf-q">Where did this customer really come from?</div>' +
      '<div class="lsf-opts">' + SOURCES.map(function (s) {
        return '<button type="button" class="lsf-opt" data-lsf-pick="' + esc(s.key) + '"' + dis + '>' + esc(s.label) + '</button>';
      }).join('') + '</div>' +
      '<label class="lsf-f">Referred by (Door knock and Referral only, optional)<input type="text" class="lsf-note" maxlength="' + REFERRER_MAX + '" value="' + esc(st.referrer) + '" data-lsf-referrer="1"' + dis + '></label>' +
      '<label class="lsf-f">Note (optional, saved with your tap)<input type="text" class="lsf-note" maxlength="' + NOTE_MAX + '" value="' + esc(st.note) + '" data-lsf-note="1"' + dis + '></label>' +
      '<div class="lsf-foot"><button type="button" class="lsf-btn" data-lsf-act="skip"' + dis + '>Skip for now</button></div></div>';
    return h;
  }

  function reportHtml() {
    var rg = rangeFor(st.range, Date.now());
    var rep = buildReport(leads(), collectedCents(st.invoices || [], w.NBDRevenue.paymentsOf, rg.startMs, rg.endMs), st.spend, rg);
    var h = '<div class="lsf-filters"><label class="lsf-f">Period<select class="lsf-sel" data-lsf-f="range">' +
      RANGES.map(function (r) { return '<option value="' + r.key + '"' + (r.key === st.range ? ' selected' : '') + '>' + esc(r.label) + '</option>'; }).join('') + '</select></label></div>' +
      '<p class="lsf-prog">Collected ' + esc(fmtMoney(rep.totalCents)) + ' from ' + rep.customers + ' paying customer' + (rep.customers === 1 ? '' : 's') + '. Money in, refunds out, by the day the payment arrived.</p>';
    h += '<table class="lsf-table"><thead><tr><th>Source</th><th>Customers</th><th>Collected</th><th>Share</th><th>Ad spend</th><th>Per ad $</th></tr></thead><tbody>' +
      rep.rows.map(function (r) {
        if (!r.customers && !r.collectedCents && r.key !== 'unconfirmed') return '';
        return '<tr class="lsf-row"><td class="lsf-c-name" data-label="Source">' + esc(r.label) + '</td>' +
          '<td data-label="Customers">' + r.customers + '</td>' +
          '<td data-label="Collected">' + esc(fmtMoney(r.collectedCents)) + '</td>' +
          '<td data-label="Share">' + (r.sharePct == null ? '—' : r.sharePct + '%') + '</td>' +
          '<td data-label="Ad spend">' + (r.spendCents == null ? '—' : esc(fmtMoney(r.spendCents))) + '</td>' +
          '<td data-label="Per ad $">' + (r.perAdDollar == null ? '—' : esc(fmtMoney(Math.round(r.perAdDollar * 100)))) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="lsf-foot-note">Per ad $ = collected dollars for each dollar of ad spend. Ad spend is the monthly amount entered for each paid source (Yelp, Thumbtack, Angi / HomeAdvisor, Facebook, Nextdoor, Google Local Services, direct mail); "—" means none entered or not for this source. ' + (st.spend ? '' : 'Ad spend is visible to the account owner only. ') + 'Customers not yet confirmed sit in their own row, so nothing is guessed.</p>';
    return h;
  }

  function companyTz() {
    var z = w.NBDCompanyTimeZone && typeof w.NBDCompanyTimeZone.current === 'function' ? w.NBDCompanyTimeZone.current(w._companyProfile) : '';
    if (z) return z;
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch (e) { return 'America/New_York'; }
  }
  function pagesHtml() {
    var N = w.NBDNumbers;
    if (!N || typeof N.isSale !== 'function') return '<p class="lsf-empty" role="alert">Sales data is not loaded on this page. Reload and try again.</p>';
    var rep = wpBuild({ leads: leads(), invoices: st.invoices || [], paymentsOf: w.NBDRevenue.paymentsOf, isSale: function (l) { return N.isSale(l); }, nowMs: Date.now(), tz: companyTz() });
    var cells = function (r, k) {
      return '<td data-label="Leads">' + r[k].leads + '</td><td data-label="Inspected">' + r[k].inspected + '</td>' +
        '<td data-label="Sold">' + r[k].sold + '</td><td data-label="Collected">' + esc(fmtMoney(r[k].collectedCents)) + '</td>';
    };
    var table = function (k, title) {
      var list = rep.rows.filter(function (r) { return r[k].leads || r[k].collectedCents; });
      var h = '<h3 class="lsf-q">' + esc(title) + '</h3>';
      if (!list.length) return h + '<p class="lsf-empty">No website leads or website money in this period.</p>';
      return h + '<table class="lsf-table"><thead><tr><th>Page</th><th>Leads</th><th>Inspected</th><th>Sold</th><th>Collected</th></tr></thead><tbody>' +
        list.map(function (r) { return '<tr class="lsf-row"><td class="lsf-c-name" data-label="Page">' + esc(r.page) + '</td>' + cells(r, k) + '</tr>'; }).join('') +
        '<tr class="lsf-row"><td class="lsf-c-name" data-label="Page"><strong>' + esc(rep.total.page) + '</strong></td>' + cells(rep.total, k) + '</tr></tbody></table>';
    };
    return table('month', 'Last month (' + rep.windows.month.label + ')') + table('year', 'Last 12 months (' + rep.windows.year.label + ')') +
      '<p class="lsf-foot-note">Leads, inspected and sold count website leads that came in during the period, by the page they were sent from (old addresses that now redirect count as their new page). Collected is money actually received in the period, payments minus refunds, from any customer who came off that page, whenever they first came in. Estimates, contracts and pipeline are never counted as collected.</p>';
  }

  // ── Weekly (2026-12-09): math lives in weekly-logic.js (loaded beside this file) ──
  // Owner only (spend, cost per lead and alerts): the same test as the owner-only numbers (NBDNumbersData.isOwner).
  // Alert settings live in the owner-only owner_numbers/weekly_alerts doc and the bookings come from appointments
  // (NBDWeeklyData, weekly-data.js), read when the tab opens, never for anyone else. The form keeps dollars; the doc keeps cents.
  function weeklyAllowed() { var D = w.NBDNumbersData; return !!(D && typeof D.isOwner === 'function' && D.isOwner()); }
  // The company's zone (companyProfile.timezone, then timeZone: the house order), else Eastern. Never the device's.
  function weeklyTz() {
    var p = w._companyProfile || {}, z = [p.timezone, p.timeZone];
    for (var i = 0; i < z.length; i++) {
      if (typeof z[i] !== 'string' || !z[i] || z[i].length > 64) continue;
      try { new Intl.DateTimeFormat('en-US', { timeZone: z[i] }); return z[i]; } catch (e) { /* not a zone */ }
    }
    return (w.NBDWeeklyLogic && w.NBDWeeklyLogic.DEFAULT_TZ) || 'America/New_York';
  }
  /** The week shown and, while it is still running, last week (whose alerts are shown instead). */
  function wkView() {
    var W = w.NBDWeeklyLogic, tz = weeklyTz(), now = Date.now();
    var shown = W.weekBounds(W.addDays(W.dayOf(now, tz), 7 * st.weekOffset), tz), partial = now <= shown.endMs;
    return { W: W, tz: tz, now: now, shown: shown, partial: partial, alertWeek: partial ? W.weekBounds(W.addDays(shown.from, -7), tz) : shown };
  }
  function formFrom(a) {
    st.th = { costPerBookedMaxCents: a.costPerBookedMaxCents ? String(a.costPerBookedMaxCents / 100) : '',
      volumeDropPct: a.volumeDropPct ? String(a.volumeDropPct) : '', zeroLeadSpend: a.zeroLeadSpend === true };
  }
  async function loadWeekly() {
    var D = w.NBDWeeklyData;
    if (!overlay || !weeklyAllowed() || !w.NBDWeeklyLogic || !D || typeof D.loadWeeklyAlerts !== 'function' || typeof D.loadAppointments !== 'function') return;
    var W = w.NBDWeeklyLogic, v0 = wkView(), from = W.bookingsFromMs(v0.alertWeek.from, v0.tz), jobs = [];
    if (st.thState === '' || st.thState === 'failed') {
      st.thState = 'loading';
      jobs.push(Promise.resolve(D.loadWeeklyAlerts()).then(function (a) {
        if (a) { st.thSaved = a; formFrom(a); st.thState = 'ok'; } else st.thState = 'failed';
      }, function () { st.thState = 'failed'; }));
    }
    // Spend is read again here (weekly-data.js) and kept apart (st.wkSpend): the numbers-data read answers a failed
    // read with "no spend entered", and the modal's start-up read can land after this one.
    if (typeof D.loadMonthlySpend === 'function' && (st.spendState === '' || st.spendState === 'failed')) {
      st.spendState = 'loading';
      jobs.push(Promise.resolve(D.loadMonthlySpend()).then(function (m) {
        if (m && typeof m === 'object') { st.wkSpend = m; st.spendState = 'ok'; } else st.spendState = 'failed';
      }, function () { st.spendState = 'failed'; }));
    }
    if (st.apptState !== 'loading' && (st.apptState !== 'ok' || from < st.apptFrom)) {
      st.apptState = 'loading';
      jobs.push(Promise.resolve(D.loadAppointments(from)).then(function (list) {
        if (Array.isArray(list)) { st.appts = list; st.apptFrom = from; st.apptState = 'ok'; } else st.apptState = 'failed';
      }, function () { st.apptState = 'failed'; }));
    }
    if (!jobs.length) return;
    paint();
    await Promise.all(jobs);
    paint();
    var v1 = wkView();
    if (st.apptState === 'ok' && overlay && st.tab === 'weekly' && W.bookingsFromMs(v1.alertWeek.from, v1.tz) < st.apptFrom) await loadWeekly();
  }
  /** One field of the form back to its saved value, on screen too, without redrawing the tab. */
  function thRestore(k, el) {
    var keep = st.th; formFrom(st.thSaved); var back = st.th[k]; st.th = keep; st.th[k] = back;
    try { if (k === 'zeroLeadSpend') el.checked = back; else el.value = back; } catch (e) { /* gone */ }
  }
  /**
   * Save one threshold the owner changed; nothing while the saved settings could not be read. An empty box
   * turns that alert off; a value out of range is refused (never saved as off). No redraw: focus stays put.
   */
  function saveThreshold(k, el) {
    var D = w.NBDWeeklyData, v;
    if (st.thState !== 'ok' || !D || typeof D.saveWeeklyAlerts !== 'function') return;
    if (k === 'zeroLeadSpend') v = !!el.checked;
    else {
      var raw = String(el.value == null ? '' : el.value).trim(), n = Number(raw), cost = k === 'costPerBookedMaxCents';
      v = raw === '' ? null : Math.round(cost ? n * 100 : n);
      if (v !== null && !(isFinite(v) && v >= 1 && v <= (cost ? 100000000 : 100))) {
        toast(cost ? 'Enter a dollar amount from $0.01 to $1,000,000, or empty the box to turn this alert off.' : 'Enter a percent from 1 to 100, or empty the box to turn this alert off.', 'error');
        thRestore(k, el);
        return;
      }
    }
    if (v === (st.thSaved[k] == null ? (k === 'zeroLeadSpend' ? false : null) : st.thSaved[k])) return;
    var one = {}; one[k] = v;
    Promise.resolve(D.saveWeeklyAlerts(one)).then(function (ok) {
      if (ok) { st.thSaved[k] = v; paintAlerts(); return; }
      toast('Could not save the alert settings. Only the owner can change them.', 'error');
      thRestore(k, el);
    });
  }
  function spendInputKey(srcKey) { var k = SPEND_KEY[srcKey]; return Array.isArray(k) ? k[0] : (k || null); }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthName(ym) { return MONTHS[+String(ym).slice(5, 7) - 1] + ' ' + String(ym).slice(0, 4); }
  /** Each customer's jobs as the dashboard loaded them (jobs-store.js): a repeat customer's new job is a new lead, as in the Monday digest. */
  function jobsByLead() {
    var J = w.NBDJobs, out = Object.create(null);
    if (!J || typeof J.forLead !== 'function') return out;
    leads().forEach(function (l) { var js = l && l.id != null ? J.forLead(l.id) : null; if (js && js.length) out[String(l.id)] = js; });
    return out;
  }
  function weekInput(v) {
    return { leads: leads(), appointments: st.apptState === 'ok' ? st.appts : [], jobsByLead: jobsByLead(), spendMonths: st.spendState === 'ok' ? st.wkSpend : st.spendState === 'failed' ? null : st.spend, spendKeyOf: spendKeysOf,
      sourceKeys: SOURCE_KEYS, isSourceKey: isValidSource, sourceOf: sourceOf, nowMs: v.now, tz: v.tz, weekStart: v.shown.from };
  }
  /** The month a spend box saves: the missing month of a week across two, else the week's Monday's month. */
  function boxMonth(r, rep) { return r.spendMissingMonths && r.spendMissingMonths.length ? r.spendMissingMonths[0] : rep.week.from.slice(0, 7); }
  function spendCell(r, rep) {
    if (r.spendCents != null) return esc(fmtMoney(r.spendCents));
    var key = spendInputKey(r.source);
    if (!key || st.spendState === 'failed') return '—';
    var mo = boxMonth(r, rep), missing = r.spendMissingMonths && r.spendMissingMonths.length, typed = own(st.spendIn, r.source + '|' + mo);
    var text = (missing ? esc(monthName(mo)) + ' not entered. ' + esc(fmtMoney(r.spendPartialCents || 0)) + ' is for the rest of the week.' : 'Not connected.') +
      ' Enter the ' + esc(monthName(mo)) + ' total:';
    return '<div class="lsf-spend"><span>' + text + '</span><span class="lsf-spend-in"><input type="number" min="0" step="0.01" inputmode="decimal" class="lsf-note" placeholder="Dollars" aria-label="' +
      esc(labelOf(r.source)) + ' spend for ' + esc(monthName(mo)) + ', dollars" data-lsf-spendinp="' + esc(r.source) + '" data-lsf-spendmo="' + esc(mo) + '"' + (typed ? ' value="' + esc(typed) + '"' : '') +
      '><button type="button" class="lsf-btn" data-lsf-act="spend-save" data-lsf-src="' +
      esc(r.source) + '" aria-label="Save ' + esc(labelOf(r.source)) + ' spend for ' + esc(monthName(mo)) + '">Save</button></span></div>';
  }
  function own(o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  /** The alerts list (last full week's while this one runs); redrawn alone after a threshold save. */
  function alertsHtml(v, o, rep) {
    var W = w.NBDWeeklyLogic, noBooked = st.apptState !== 'ok';
    if (st.thState !== 'ok') return '';
    var aw = v.partial ? W.weekReport(Object.assign({}, o, { weekStart: v.alertWeek.from })) : rep;
    var al = W.alerts({ report: aw, priorCounts: W.priorLeadCounts(o, aw.week.from), thresholds: st.thSaved, labelOf: labelOf })
      .filter(function (a) { return !(noBooked && a.type === 'costPerBooked'); });
    if (!al.length) return '';
    return '<h3 class="lsf-q">' + (v.partial ? 'Last week\'s alerts (' : 'Alerts for ') + esc(aw.week.from) + ' to ' + esc(aw.week.to) + (v.partial ? ')' : '') + '</h3>' +
      '<ul class="lsf-alerts" role="status">' + al.map(function (a) { return '<li>' + esc(a.message) + '</li>'; }).join('') + '</ul>';
  }
  function paintAlerts() {
    var box = overlay && st.tab === 'weekly' && w.NBDWeeklyLogic && weeklyAllowed() && overlay.querySelector('[data-lsf-alerts]');
    if (!box) return;
    var v = wkView(), o = weekInput(v);
    box.innerHTML = alertsHtml(v, o, w.NBDWeeklyLogic.weekReport(o));
  }
  function weeklyHtml() {
    var W = w.NBDWeeklyLogic;
    if (!W) return '<p class="lsf-empty" role="alert">The weekly math did not load. Reload and try again.</p>';
    if (!weeklyAllowed()) return '<p class="lsf-empty">The weekly numbers are for the account owner only.</p>';
    var v = wkView(), o = weekInput(v), rep = W.weekReport(o), money = function (c) { return c == null ? '—' : esc(fmtMoney(c)); };
    var h = '<div class="lsf-filters"><button type="button" class="lsf-btn" data-lsf-act="wk-prev">‹ Earlier</button> ' +
      '<strong class="lsf-prog">' + esc(rep.week.from) + ' to ' + esc(rep.week.to) + ' (Mon to Sun)</strong> ' +
      '<button type="button" class="lsf-btn" data-lsf-act="wk-next"' + (st.weekOffset >= 0 ? ' disabled' : '') + '>Later ›</button></div>';
    if (rep.partial) h += '<p class="lsf-prog" role="status">This week is not over yet: ' + rep.daysCounted + ' of 7 days counted so far. Spend is for those days only.</p>';
    if (st.thState === 'loading' || st.apptState === 'loading' || st.spendState === 'loading') return h + '<p class="lsf-empty" role="status">Loading the week…</p>';
    var noBooked = st.apptState !== 'ok', noSpend = st.spendState === 'failed', retry = '<div class="lsf-foot"><button type="button" class="lsf-btn" data-lsf-act="wk-retry">Try again</button></div>';
    if (noBooked) h += '<p class="lsf-empty" role="alert">Could not load bookings, so Booked is left blank. Try again.</p>' + (noSpend ? '' : retry);
    if (noSpend) h += '<p class="lsf-empty" role="alert">Could not load spend, so spend, cost per lead and the spend alerts are left blank. Try again.</p>' + retry;
    var J = w.NBDJobs;
    if (J && typeof J.loadedAt === 'function' && !J.loadedAt()) h += '<p class="lsf-prog" role="status">Repeat-customer jobs are still loading or could not be read, so they are not counted yet and the new-lead count may be low.</p>';
    h += '<div data-lsf-alerts="1">' + alertsHtml(v, o, rep) + '</div>';
    var t = rep.total;
    h += '<table class="lsf-table"><thead><tr><th>Source</th><th>Leads</th><th>Booked</th><th>Spend</th><th>Per lead</th><th>Per booked</th></tr></thead><tbody>' +
      rep.rows.map(function (r) {
        return '<tr class="lsf-row"><td class="lsf-c-name" data-label="Source">' + esc(labelOf(r.source)) + '</td><td data-label="Leads">' + r.leads + '</td><td data-label="Booked">' + (noBooked ? '—' : r.booked) +
          '</td><td data-label="Spend">' + spendCell(r, rep) + '</td><td data-label="Per lead">' + money(r.costPerLeadCents) + '</td><td data-label="Per booked">' + (noBooked ? '—' : money(r.costPerBookedCents)) + '</td></tr>';
      }).join('') +
      '<tr class="lsf-row"><td class="lsf-c-name" data-label="Source"><strong>All sources</strong></td><td data-label="Leads">' + t.leads + '</td><td data-label="Booked">' + (noBooked ? '—' : t.booked) +
      '</td><td data-label="Spend">' + (t.spendCents != null ? esc(fmtMoney(t.spendCents)) : noSpend ? '—' : t.spendMissingMonths.length ? esc(t.spendMissingMonths.map(monthName).join(', ')) + ' not entered' : 'Not connected') +
      '</td><td data-label="Per lead">' + money(t.costPerLeadCents) + '</td><td data-label="Per booked">' + (noBooked ? '—' : money(t.costPerBookedCents)) + '</td></tr></tbody></table>';
    if (rep.imported) h += '<p class="lsf-foot-note">' + rep.imported + (rep.imported === 1 ? ' customer' : ' customers') + ' brought in by import this week ' + (rep.imported === 1 ? 'is' : 'are') + ' not counted as new leads.</p>';
    if (rep.undated) h += '<p class="lsf-foot-note">' + rep.undated + (rep.undated === 1 ? ' lead has' : ' leads have') + ' no date we can read, so ' + (rep.undated === 1 ? 'it is' : 'they are') + ' not in any week.</p>';
    if (w.NBDYelpMonths) h += w.NBDYelpMonths.html({ leads: leads(), nowMs: v.now, tz: v.tz });   // yelp-months.js, same bundle
    h += '<h3 class="lsf-q">Alerts (blank = off, saved for your company)</h3>';
    if (st.thState !== 'ok') h += '<p class="lsf-empty" role="alert">Could not load your alert settings. Try again.</p>' + (noBooked || noSpend ? '' : retry);
    else {
      var th = st.th;
      h += '<div class="lsf-filters">' +
        '<label class="lsf-f">Cost per booked inspection above ($)<input type="number" min="0" step="1" class="lsf-note" data-lsf-th="costPerBookedMaxCents" value="' + esc(th.costPerBookedMaxCents) + '"></label>' +
        '<label class="lsf-f">Leads down by (%) vs prior 4 weeks<input type="number" min="0" max="100" step="1" class="lsf-note" data-lsf-th="volumeDropPct" value="' + esc(th.volumeDropPct) + '"></label>' +
        '<label class="lsf-f lsf-f-check"><input type="checkbox" data-lsf-th="zeroLeadSpend"' + (th.zeroLeadSpend ? ' checked' : '') + '> Flag spend with zero leads</label></div>';
    }
    h += '<p class="lsf-foot-note">Leads are counted by the day they came in, in your company\'s time zone (' + esc(v.tz) + '). Booked = an inspection appointment is scheduled. Spend is the monthly amount you enter per platform, split across days in whole cents. Sources with no spend entered show "Not connected", never $0. Source is the one you confirmed, otherwise unconfirmed. Alerts check full weeks only.</p>';
    return h;
  }

  // ── To confirm (2026-12-17) ──────────────────────────────────────────
  var UC_PAGE = 50;
  function ucDay(ms) {
    if (!ms) return 'date not recorded';
    try { return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: companyTz() }); }
    catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }
  function unconfirmedHtml() {
    var r = unconfirmedList(leads(), Date.now(), st.ucAll ? null : UNCONFIRMED_DAYS), dis = st.saving ? ' disabled' : '';
    var h = '<div class="lsf-filters"><button type="button" class="lsf-btn" data-lsf-act="uc-window"' + dis + '>' +
      (st.ucAll ? 'Show the last ' + UNCONFIRMED_DAYS + ' days' : 'Show all time') + '</button></div>' +
      '<p class="lsf-prog" role="status">' + r.inWindow + (r.inWindow === 1 ? ' lead' : ' leads') + ' with no confirmed source' +
      (st.ucAll ? '' : ' in the last ' + UNCONFIRMED_DAYS + ' days') + ' (' + r.total + ' all time). Newest first. Each tap saves that one lead only.</p>';
    if (st.ucLast) h += '<div class="lsf-undo"><span>Saved ' + esc(st.ucLast.name) + ' as ' + esc(labelOf(st.ucLast.key)) + '.</span><button type="button" class="lsf-btn" data-lsf-act="uc-undo"' + dis + '>Undo</button></div>';
    if (!r.rows.length) return h + '<p class="lsf-empty">' + (r.total ? 'Nothing to confirm in this period. Show all time for older leads.' : 'Every lead has a confirmed source.') + '</p>';
    var shown = r.rows.slice(0, st.ucShow);
    h += shown.map(function (c) {
      var id = esc(c.id);
      return '<div class="lsf-card lsf-uc"><div class="lsf-name">' + esc(c.name) + '</div>' +
        '<div class="lsf-hint">Came in ' + esc(ucDay(c.cameInMs)) + ' · Intake said: ' + esc(c.intake) + ' (a hint only)</div>' +
        (c.suggest.length ? '<div class="lsf-opts">' + c.suggest.map(function (k) {
          return '<button type="button" class="lsf-opt" data-lsf-uc="' + esc(k) + '" data-lsf-uclead="' + id + '"' + dis + '>Confirm: ' + esc(labelOf(k)) + '</button>';
        }).join('') + '</div>' : '') +
        '<label class="lsf-f">' + (c.suggest.length ? 'Or pick the real source' : 'Pick the real source') +
        '<select class="lsf-sel" data-lsf-ucsel="' + id + '"' + dis + '><option value="">Choose…</option>' +
        SOURCES.map(function (s) { return '<option value="' + esc(s.key) + '">' + esc(s.label) + '</option>'; }).join('') + '</select></label></div>';
    }).join('');
    if (r.rows.length > shown.length) h += '<div class="lsf-foot"><button type="button" class="lsf-btn" data-lsf-act="uc-more">Show ' + Math.min(UC_PAGE, r.rows.length - shown.length) + ' more</button></div>';
    return h;
  }
  /** One owner tap: write this one lead's confirmed source. */
  async function ucPick(id, key) {
    if (st.saving || !isValidSource(key)) return;
    var l = leadById(id);
    if (!l || isValidSource(sourceOf(l.confirmedSource))) { paint(); return; }   // gone, or already answered
    st.saving = true; paint();
    var ok = await write(id, key, '', '');
    st.saving = false;
    if (ok) st.ucLast = { id: id, name: nameOf(l), key: key };
    paint();
  }
  async function ucUndo() {
    if (st.saving || !st.ucLast) return;
    var last = st.ucLast;
    st.saving = true; paint();
    var ok = await write(last.id, null, '');
    st.saving = false;
    if (ok) st.ucLast = null;
    paint();
  }

  function bodyHtml() {
    var h = '<div class="lsf-head"><h2 class="lsf-title" id="lsfTitle">Where customers came from</h2>' +
      '<button type="button" class="lsf-x" data-lsf-act="close" aria-label="Close">×</button></div>' +
      '<div class="lsf-tabs" role="tablist">' +
      '<button type="button" role="tab" class="lsf-tab' + (st.tab === 'review' ? ' on' : '') + '" aria-selected="' + (st.tab === 'review') + '" data-lsf-tab="review">Review</button>' +
      '<button type="button" role="tab" class="lsf-tab' + (st.tab === 'report' ? ' on' : '') + '" aria-selected="' + (st.tab === 'report') + '" data-lsf-tab="report">Report</button>' +
      '<button type="button" role="tab" class="lsf-tab' + (st.tab === 'pages' ? ' on' : '') + '" aria-selected="' + (st.tab === 'pages') + '" data-lsf-tab="pages">Website pages</button>' +
      '<button type="button" role="tab" class="lsf-tab' + (st.tab === 'unconfirmed' ? ' on' : '') + '" aria-selected="' + (st.tab === 'unconfirmed') + '" data-lsf-tab="unconfirmed">To confirm</button>' +
      (weeklyAllowed() ? '<button type="button" role="tab" class="lsf-tab' + (st.tab === 'weekly' ? ' on' : '') + '" aria-selected="' + (st.tab === 'weekly') + '" data-lsf-tab="weekly">Weekly</button>' : '') + '</div>';
    // To confirm reads only the board's leads, so it does not wait for (or fail with) the payments read.
    if (st.tab === 'unconfirmed') return h + unconfirmedHtml();
    if (st.loading) return h + '<p class="lsf-empty" role="status">Loading payments…</p>';
    if (st.error) return h + '<p class="lsf-empty" role="alert">' + esc(st.error) + '</p><div class="lsf-foot"><button type="button" class="lsf-btn" data-lsf-act="retry">Try again</button></div>';
    return h + (st.tab === 'report' ? reportHtml() : st.tab === 'pages' ? pagesHtml() : st.tab === 'weekly' && weeklyAllowed() ? weeklyHtml() : reviewHtml());
  }

  function paint() {
    if (!overlay) return;
    var keep = overlay.scrollTop || 0;
    overlay.innerHTML = '<div class="lsf-box" role="dialog" aria-modal="true" aria-labelledby="lsfTitle">' + bodyHtml() + '</div>';
    overlay.scrollTop = keep;
  }

  function open() {
    if (!available()) return false;
    if (overlay) { paint(); return true; }
    st.tab = 'review'; st.error = ''; st.last = null; st.saving = false; st.note = ''; st.referrer = ''; st.skipped = new Set();
    st.ucAll = false; st.ucShow = UC_PAGE; st.ucLast = null;
    st.weekOffset = 0; st.th = null; st.thSaved = null; st.thState = ''; st.appts = []; st.apptState = ''; st.apptFrom = null; st.spendState = ''; st.spendIn = {}; st.wkSpend = null;
    if (w.NBDYelpMonths) w.NBDYelpMonths.reset();
    overlay = doc.createElement('div');
    overlay.className = 'lsf-overlay';
    overlay.setAttribute('data-lsf-overlay', '1');
    doc.body.appendChild(overlay);
    loadData();
    return true;
  }
  function close() {
    if (st.saving) return;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    else if (overlay && typeof overlay.remove === 'function') overlay.remove();
    overlay = null;
  }

  // ── the write ────────────────────────────────────────────────────────
  async function write(id, key, note, referrer) {
    if (!available()) return false;
    var db = w.db || w._db;
    if (!db || typeof w.updateDoc !== 'function' || typeof w.doc !== 'function') { toast('Could not save: the CRM is not ready, reload and try again', 'error'); return false; }
    var l = leadById(id);
    var patch = answerPatch(key, note, uid(), typeof w.serverTimestamp === 'function' ? w.serverTimestamp() : new Date(), referrer, !!(l && l.confirmedSourceReferrer));
    if (!patch) return false;
    try { await w.updateDoc(w.doc(db, 'leads', id), patch); } catch (e) {
      toast('Could not save: ' + ((e && e.code) || (e && e.message) || 'unknown error'), 'error');
      return false;
    }
    if (l) {                                               // keep the in-memory board and the report in step
      l.confirmedSource = patch.confirmedSource; l.confirmedSourceNote = patch.confirmedSourceNote; l.confirmedSourceBy = patch.confirmedSourceBy;
      if ('confirmedSourceReferrer' in patch) l.confirmedSourceReferrer = patch.confirmedSourceReferrer;
    }
    return true;
  }

  async function pick(key) {
    if (st.saving || !isValidSource(key)) return;
    var q = queue(); if (!q.length) return;
    var c = q[0];
    st.saving = true; paint();
    var ok = await write(c.id, key, st.note, st.referrer);
    st.saving = false;
    if (ok && cleanReferrer(st.referrer) && REFERRER_SOURCES.indexOf(key) < 0) toast('Saved without the referrer name: it is kept only for Door knock and Referral.', 'info');
    if (ok) { st.last = { id: c.id, name: c.name, key: key }; st.note = ''; st.referrer = ''; }
    paint();
  }
  async function undo() {
    if (st.saving || !st.last) return;
    var last = st.last;
    st.saving = true; paint();
    var ok = await write(last.id, null, '');
    st.saving = false;
    if (ok) st.last = null;
    paint();
  }

  async function saveSpend(src) {
    var W = w.NBDWeeklyLogic, key = spendInputKey(src), D = w.NBDNumbersData;
    var inp = overlay && overlay.querySelector('[data-lsf-spendinp="' + src + '"]');
    if (!W || !key || !D || !inp || !available() || !weeklyAllowed()) return;
    var cents = Math.round((parseFloat(inp.value) || 0) * 100);
    if (cents <= 0) { toast('Enter the month\'s spend in dollars first', 'info'); return; }
    var mo = inp.getAttribute && inp.getAttribute('data-lsf-spendmo');  // the month the box shows, not today's week's
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mo || '')) {
      var rep = W.weekReport(weekInput(wkView())), r = rep.rows.filter(function (x) { return x.source === src; })[0];
      mo = r ? boxMonth(r, rep) : rep.week.from.slice(0, 7);
    }
    var ok = await D.saveSpendMonth(mo, key, cents);
    if (!ok) { toast('Could not save spend. Only the owner can enter it.', 'error'); return; }
    st.spend = st.spend || {}; st.spend[mo] = Object.assign({}, st.spend[mo] || {}); st.spend[mo][key] = cents; delete st.spendIn[src + '|' + mo];
    st.wkSpend = st.wkSpend || {}; st.wkSpend[mo] = Object.assign({}, st.wkSpend[mo] || {}); st.wkSpend[mo][key] = cents;
    if (w.NBDYelpMonths) w.NBDYelpMonths.reset();   // reads the bill again
    toast('Saved ' + monthName(mo) + ' spend', 'success');
    paint();
  }

  // A bill saved in "Yelp by month" is the same number the table above shows.
  if (typeof w.addEventListener === 'function') w.addEventListener('nbd:lead-spend-saved', function (ev) {
    var d = ev && ev.detail;
    if (!overlay || !d) return;
    ['spend', 'wkSpend'].forEach(function (k) { st[k] = st[k] || {}; st[k][d.month] = Object.assign({}, st[k][d.month]); st[k][d.month][d.key] = d.cents; });
    paint();
  });

  // ── events ───────────────────────────────────────────────────────────
  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-lsf-act],[data-lsf-pick],[data-lsf-uc],[data-lsf-tab],#leadSourceFixerBtn');
    if (!t) return;
    if (t.id === 'leadSourceFixerBtn') { ev.preventDefault(); open(); return; }
    if (!overlay || !available()) return;
    var act = t.getAttribute('data-lsf-act'), p = t.getAttribute('data-lsf-pick'), tab = t.getAttribute('data-lsf-tab');
    var uc = t.getAttribute('data-lsf-uc');
    if (uc) { ucPick(t.getAttribute('data-lsf-uclead'), uc).catch(function (e) { st.saving = false; toast('Could not save: ' + (e && e.message || 'unknown error'), 'error'); paint(); }); return; }
    if (p) { pick(p).catch(function (e) { st.saving = false; toast('Could not save: ' + (e && e.message || 'unknown error'), 'error'); paint(); }); return; }
    if (tab) { st.tab = tab === 'report' || tab === 'pages' || tab === 'unconfirmed' || (tab === 'weekly' && weeklyAllowed()) ? tab : 'review'; paint(); if (st.tab === 'weekly') loadWeekly(); return; }
    if (act === 'wk-prev') { st.weekOffset--; paint(); loadWeekly(); return; }
    if (act === 'wk-next') { if (st.weekOffset < 0) st.weekOffset++; paint(); loadWeekly(); return; }
    if (act === 'wk-retry') { loadWeekly(); return; }
    if (act === 'uc-window') { if (!st.saving) { st.ucAll = !st.ucAll; st.ucShow = UC_PAGE; paint(); } return; }
    if (act === 'uc-more') { st.ucShow += UC_PAGE; paint(); return; }
    if (act === 'uc-undo') { ucUndo().catch(function (e) { st.saving = false; toast('Undo failed: ' + (e && e.message || 'unknown error'), 'error'); paint(); }); return; }
    if (act === 'spend-save') { saveSpend(t.getAttribute('data-lsf-src')).catch(function (e) { toast('Could not save spend: ' + (e && e.message || 'unknown error'), 'error'); }); return; }
    if (act === 'close') close();
    else if (act === 'retry') loadData();
    else if (act === 'skip') { var q = queue(); if (q.length) { st.skipped.add(q[0].id); st.note = ''; st.referrer = ''; paint(); } }
    else if (act === 'undo') undo().catch(function (e) { st.saving = false; toast('Undo failed: ' + (e && e.message || 'unknown error'), 'error'); paint(); });
  });
  doc.addEventListener('input', function (ev) {
    var el = ev.target;
    if (overlay && el && el.getAttribute && el.getAttribute('data-lsf-note')) st.note = String(el.value || '').slice(0, NOTE_MAX);
    if (overlay && el && el.getAttribute && el.getAttribute('data-lsf-th') && st.thState === 'ok' && st.th) {
      var tk = el.getAttribute('data-lsf-th');
      st.th[tk] = tk === 'zeroLeadSpend' ? !!el.checked : String(el.value || '').slice(0, 8);
    }
    if (overlay && el && el.getAttribute && el.getAttribute('data-lsf-referrer')) st.referrer = String(el.value || '').slice(0, REFERRER_MAX);
    var sk = overlay && el && el.getAttribute && el.getAttribute('data-lsf-spendinp'), smo = sk && el.getAttribute('data-lsf-spendmo');
    if (sk && isValidSource(sk) && /^\d{4}-\d{2}$/.test(smo || '')) st.spendIn[sk + '|' + smo] = String(el.value || '').slice(0, 12);  // per source AND month
  });
  doc.addEventListener('change', function (ev) {
    var el = ev.target, f = el && el.getAttribute && el.getAttribute('data-lsf-f');
    if (overlay && el && el.getAttribute && el.getAttribute('data-lsf-th')) { saveThreshold(el.getAttribute('data-lsf-th'), el); return; }
    var ucId = overlay && el && el.getAttribute && el.getAttribute('data-lsf-ucsel');
    if (ucId && available()) {
      if (isValidSource(el.value)) ucPick(ucId, el.value).catch(function (e) { st.saving = false; toast('Could not save: ' + (e && e.message || 'unknown error'), 'error'); paint(); });
      return;
    }
    if (overlay && f === 'range') { st.range = RANGES.some(function (r) { return r.key === el.value; }) ? el.value : 'all'; paint(); }
  });
  doc.addEventListener('keydown', function (ev) { if (overlay && ev.key === 'Escape') close(); });

  function init() {
    syncButton();
    if (w.NBDFlags && typeof w.NBDFlags.load === 'function') {
      Promise.resolve(w.NBDFlags.load()).then(syncButton, function () {});
    }
  }
  w.addEventListener('nbd:data-refreshed', syncButton);
  w.addEventListener('nbd:jobs-loaded', function () { if (overlay && st.tab === 'weekly') paint(); });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(init, 1500); });
  else setTimeout(init, 1500);
  setInterval(syncButton, 60000);

  w.NBDLeadSourceFixer = { open: open, close: close, sync: syncButton, available: available, _pure: pure };
})(typeof window !== 'undefined' ? window : this);

/* booking-events.js — the multi-event booking catalog plus tenant-safe URL
 * resolution, shared by the rep-side customer page and the homeowner portal.
 *
 * Why this file exists
 * ────────────────────
 * Until now every surface resolved exactly one booking URL: the rep's
 * cal.com username + a single `calcomEventSlug` (defaulting to
 * 'roof-inspection'). The NBD account actually publishes six event types,
 * so "Book Inspection" texted a homeowner holding a signed estimate the
 * same link as a cold lead, and a gutter job booked a roof inspection.
 *
 * Tenancy is the tricky part. crm-portal-bridge.js's _repBookingUrl()
 * already learned this the hard way: returning the house account
 * unconditionally meant a contractor who never configured Cal.com texted
 * his homeowner the PLATFORM OWNER's calendar, and every booking landed
 * there. That guard lived in exactly one file — customer-bootstrap.module.js
 * still did `calSettings.username || 'nobigdeal'` with no tenant check at
 * all. Both paths now come through here.
 *
 * Resolution order for a given `kind`, highest first:
 *   1. rep.calcomEventSlugs[kind]  — explicit per-kind config, any tenant.
 *   2. kind === 'inspection'       — the rep's existing single
 *                                    calcomEventSlug (or the legacy
 *                                    localStorage cache). This keeps every
 *                                    tenant's current behaviour byte-identical.
 *   3. NBD tenant only             — the house catalog slug below.
 *   4. ''                          — unavailable; callers must decline to
 *                                    send rather than invent a link.
 *
 * The upshot: a non-NBD tenant that has configured nothing extra sees
 * exactly one option (their inspection link), never an NBD slug. NBD sees
 * all six. A tenant that fills in calcomEventSlugs gets their own.
 */
(function () {
  'use strict';

  /* The NBD house catalog. `kind` is the stable key surfaces reason about;
   * `slug` is the cal.com event slug on the NBD account. Order is the order
   * pickers render in. The minutes are the Cal.com page's own (read there
   * 2026-12-30: this list said 30 for a 60-minute roof visit, J-135 A17), so
   * change them here when an event's length changes there. */
  var KINDS = [
    {
      kind: 'inspection',
      slug: 'roof-inspection',
      label: 'Free Roof Inspection',
      nbdLabel: 'Free Roof Check',
      meta: '60 min · At the home',
      blurb: 'The standard first visit — I get on the roof and check everything.'
    },
    {
      kind: 'question',
      slug: 'roof-question-call',
      label: '15-Minute Question Call',
      meta: '15 min · Phone',
      blurb: 'Quick answers on a quote or a claim. Nobody has to come out.'
    },
    {
      kind: 'adjuster',
      slug: 'adjuster-meeting',
      label: 'Insurance Adjuster Meeting',
      /* What a homeowner reads (portal.js). The rep's own picker keeps `label`. */
      publicLabel: 'Meeting at Your Home',
      meta: '90 min · At the home',
      blurb: 'Meet the adjuster on the roof and document the damage with them.'
    },
    {
      kind: 'estimate',
      slug: 'estimate-walkthrough',
      label: 'Estimate Walkthrough',
      meta: '30 min · Phone',
      blurb: 'Go through the estimate line by line. Nothing to sign.'
    },
    {
      kind: 'gutters',
      slug: 'gutter-siding-estimate',
      label: 'Gutters & Siding Estimate',
      meta: '30 min · At the home',
      blurb: 'Gutters, guards, siding, wood trim — no roof work required.'
    },
    {
      kind: 'interior',
      slug: 'interior-repair-estimate',
      label: 'Interior Repair Estimate',
      meta: '30 min · At the home',
      blurb: 'Drywall and ceilings — cracks, seams, or leak damage once the roof is fixed.'
    },
    {
      kind: 'lexington',
      slug: 'roof-inspection-lexington',
      label: 'Lexington & Central KY',
      meta: '60 min · At the home',
      blurb: 'Same visit, batched onto Central Kentucky days.'
    }
  ];

  var NBD_LEGAL_NAME = 'No Big Deal Home Solutions';

  function byKind(kind) {
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i].kind === kind) return KINDS[i];
    return null;
  }

  /* Same test the rest of the CRM uses (crm-portal-bridge.js, the SMS
   * sign-off helpers): no brand, or a brand whose legalName is NBD's. On
   * the homeowner portal there is no window._brand, so callers pass the
   * company name off the server-rendered view instead. */
  function isNbdTenant(ctx) {
    if (ctx && typeof ctx.isNbd === 'boolean') return ctx.isNbd;
    if (ctx && ctx.companyName) return ctx.companyName === NBD_LEGAL_NAME;
    try {
      var b = (typeof window._brand === 'function') ? ((window._msgBrand || window._brand)() || null) : null;
      return !b || (!b.legalName && !b.notPlatform) || b.legalName === NBD_LEGAL_NAME;
    } catch (e) {
      return true; /* same fall-through the existing helper uses */
    }
  }

  function legacyCal() {
    try { return JSON.parse(localStorage.getItem('nbd_cal_settings') || '{}') || {}; }
    catch (e) { return {}; }
  }

  function repOf(ctx) {
    if (ctx && ctx.rep) return ctx.rep;
    return window._currentRep || {};
  }

  function calUsername(ctx) {
    var rep = repOf(ctx);
    var u = String(rep.calcomUsername || '').trim();
    if (u) return u;
    var l = legacyCal();
    if (l.username) return String(l.username).trim();
    /* House account is NBD-only. A tenant with nothing configured gets ''
     * so callers decline to send — see the !url guards in dashboard-ui.js
     * shareCalViaSMS / shareCalViaEmail and sendBookingSMS. */
    return isNbdTenant(ctx) ? 'nobigdeal' : '';
  }

  function slugFor(kind, ctx) {
    var rep = repOf(ctx);
    var map = rep.calcomEventSlugs || {};
    if (map[kind]) return String(map[kind]).trim();

    if (kind === 'inspection') {
      var single = String(rep.calcomEventSlug || legacyCal().eventSlug || '').trim();
      if (single) return single;
    }

    if (isNbdTenant(ctx)) {
      var entry = byKind(kind);
      if (entry) return entry.slug;
    }
    return '';
  }

  function urlFor(kind, ctx) {
    var user = calUsername(ctx);
    var slug = slugFor(kind, ctx);
    if (!user || !slug) return '';
    return 'https://cal.com/' + encodeURIComponent(user) + '/' + encodeURIComponent(slug);
  }

  /* Every kind this rep can actually offer, deduped by resolved URL. A
   * tenant whose single slug answers for several kinds must not render the
   * same link six times under six different names. */
  function options(ctx) {
    var seen = {};
    var out = [];
    var nbd = isNbdTenant(ctx);
    for (var i = 0; i < KINDS.length; i++) {
      var k = KINDS[i];
      var label = (nbd && k.nbdLabel) || k.label;
      var url = urlFor(k.kind, ctx);
      if (!url || seen[url]) continue;
      seen[url] = true;
      out.push({ kind: k.kind, label: label, publicLabel: k.publicLabel || label, meta: k.meta, blurb: k.blurb, url: url });
    }
    return out;
  }

  /* Which visit fits where this job actually is. Returns a kind key; the
   * caller still has to check urlFor() is non-empty for this tenant. */
  function suggest(lead) {
    var l = lead || {};
    var stage = String(l.stage || '').toLowerCase();
    var damage = String(l.damageType || l.jobType || '').toLowerCase();

    /* Estimate is out and unsigned — the next conversation is about the
     * estimate, not another visit. */
    var sig = String((l.estimate && l.estimate.signatureStatus) || l.signatureStatus || '').toLowerCase();
    if (sig && sig !== 'signed' && sig !== 'none') return 'estimate';
    if (stage.indexOf('estimate') !== -1) return 'estimate';

    /* A claim is live but nobody has been on the roof yet — the adjuster
     * visit is the one that matters. */
    var hasClaim = !!(l.insCarrier || l.insuranceCarrier || l.claimNumber || l.claimStatus);
    if (hasClaim && takesAdjuster(l) && stage !== 'complete' && stage !== 'closed') return 'adjuster';

    /* The trades on the job come first, as on the customer's page
     * (functions/job-words.js workKind): any roof work keeps the roof visit. */
    var trades = (Array.isArray(l.trades) ? l.trades : []).map(function (t) { return String(t || '').toLowerCase(); });
    if (trades.length && !trades.some(function (t) { return /roof/.test(t); })) {
      if (/gutter|siding|soffit|fascia|window|door/.test(trades[0])) return 'gutters';
      if (/interior|drywall/.test(trades[0])) return 'interior';
    }

    if (/gutter|siding|trim|soffit|fascia/.test(damage)) return 'gutters';

    /* Interior-only work. A leak, roof or storm mention keeps the roof
     * inspection: the roof gets fixed before the ceiling does. */
    if (/drywall|interior|ceiling/.test(damage) && !/leak|roof|storm|hail|wind/.test(damage)) return 'interior';

    return 'inspection';
  }

  /* An adjuster meeting is offered on an insurance job only. The same test the
   * customer's page uses (functions/portal.js: claimPanelMode 'full' or
   * 'summary'). Where that file isn't loaded, only the job's own fields. */
  function takesAdjuster(lead) {
    var l = lead || {}, J = window.NBDJurisdiction;
    if (!J || typeof J.claimPanelMode !== 'function') return String(l.jobType || '').toLowerCase() === 'insurance' || !!(l.insCarrier || l.insuranceCarrier || l.claimNumber);
    var mode = J.claimPanelMode(l);
    return mode === 'full' || mode === 'summary';
  }

  /* The visit the rep picked on the customer page, or '' (J-135 A14,
   * 2026-12-30: the choice was never saved, so a reload put the roof
   * inspection back). It is saved with the stage it was picked at. Before the
   * estimate it holds through every stage; a visit picked before the estimate
   * went out is over, so from there only a choice made at that stage counts.
   * functions/portal-booking.js pickedKind is the customer page's half. */
  function picked(lead) {
    var l = lead || {};
    if (!byKind(l.bookingKind)) return '';
    if (l.bookingKind === 'adjuster' && !takesAdjuster(l)) return '';
    if (String(l.bookingKindStage || '') === String(l.stage || '')) return l.bookingKind;
    return suggest(l) === 'estimate' ? '' : l.bookingKind;
  }

  /* The customer page's picker: apply a choice, save it on the lead, and put
   * the last saved one back, with words, when the save fails. */
  function keep(sel, leadNow, leadId, apply) {
    var saved = sel.value;
    var say = function (m, t) { if (typeof window.showToast === 'function') window.showToast(m, t); };
    sel.addEventListener('change', async function () {
      var kind = sel.value, lead = leadNow() || {};
      if (window.NBDRole && window.NBDRole.guard && !window.NBDRole.guard()) { sel.value = saved; return; }
      if (kind === 'adjuster' && !takesAdjuster(lead)) {
        sel.value = saved;
        say('An adjuster meeting is offered only on an insurance job. Set this job to insurance first, then pick it.', 'info');
        return;
      }
      apply(kind);
      sel.disabled = true;
      var slow = setTimeout(function () { say('Still saving that visit. Stay on this page until it says saved.', 'info'); }, 8000);
      try {
        var patch = { bookingKind: kind, bookingKindStage: String(lead.stage || '') };
        await window.updateDoc(window.doc(window.db || window._db, 'leads', leadId), patch);
        Object.assign(lead, patch);
        saved = kind;
        say('Saved. Their page offers this visit when there is one to book.', 'success');
      } catch (e) {
        console.warn('[booking] visit not saved', e && e.message);
        sel.value = saved;
        apply(saved);
        say('That visit didn’t save, so it’s back to the last one. Check your connection and pick it again.', 'error');
      }
      clearTimeout(slow);
      sel.disabled = false;
    });
  }

  window.NBDBooking = {
    KINDS: KINDS,
    byKind: byKind,
    urlFor: urlFor,
    options: options,
    suggest: suggest,
    picked: picked,
    keep: keep,
    isNbdTenant: isNbdTenant
  };

  /* Thin CRM-side alias so callers read the same as the existing
   * window._repBookingUrl() they sit next to. */
  window._repBookingUrlFor = function (kind) { return urlFor(kind); };
})();

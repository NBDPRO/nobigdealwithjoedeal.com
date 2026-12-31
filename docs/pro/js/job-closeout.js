/* ══════════════════════════════════════════════════════════════════════
   job-closeout.js — the finished-job roll-up on customer.html (2026-10-22).

   Five things that must be true before a job is really closed out, read from
   data the page already has (no new fields, no writes):
     photos   — at least one After-phase photo
     invoice  — a final invoice exists (anything not draft / void / cancelled)
     paid     — paid in full (ReviewEngine.paidInFullFor: the one shared rule,
                so this card, the review ask and the referral credit agree)
     warranty — the certificate is filed (lead.warrantyCertFiledAt). Left off
                when the job carries no warranty (ctx.warrantyRequired false,
                from crm-stages.js warrantyCertRequired, 2026-12-20).
     review   — a review was asked (lead.reviewRequested)
   Plus one row that does not count toward the five (2026-12-16):
     reviewReceived — the customer left one (lead.reviewReceived / reviewRating,
                the fields catchup.js "Review received?" already writes, or
                reviewReceivedAt, the manual tick on this card). A customer may
                never leave one, so it never holds a job open.

   Pure part: evaluate(). Browser part: render(), called from
   customer-checklist.js. Shows only once the job is installed or finished.
   The one write: "Mark review received" stamps reviewReceived +
   reviewReceivedAt on the lead (a tick by the rep; nothing is sent).

   Costs logged (2026-12-17, flag closeoutCostsCheck in feature_flags/_default,
   absent = off): a sixth counted row. Done once materials AND crew / sub cost
   are on the job's /expenses rows, or the owner marked that kind "none on this
   job" (costAudit.asked.<kind> = 'na', the same answer the Job cost auditor
   saves), or the auditor marked the costs complete. The other kinds are
   optional lines. It only holds the close-out count: payments and invoices are
   never held. Owner roles also see the job's gross margin in Joe's bands
   (Master Pricing v7) once the costs are in; internal only, never on paper.
   Kinds and sums come from job-cost-audit-logic.js (loaded on demand through
   ScriptLoader while the flag is on); the margin is the profit scoreboard's
   (#3494) math. Its one write: the "none on this job" tick.

   TAMKO days left (flag tamkoRegistrations): see tamkoHtml.
   ══════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  var NOT_FINAL = { draft: 1, void: 1, voided: 1, cancelled: 1, canceled: 1 };
  var FINISHED = { install_complete: 1, final_photos: 1, deductible_collected: 1, final_payment: 1, closed: 1, warranty_claim: 1, collections: 1, invoiced: 1 };
  var ALIAS = { complete: 'closed', 'closed won': 'closed', closed_won: 'closed', 'closed-won': 'closed', won: 'closed' };

  // A review is on file: catchup.js "Review received?" (reviewReceived / a 1-5
  // reviewRating) or this card's tick (reviewReceivedAt).
  function reviewReceived(lead) {
    var l = lead || {};
    return l.reviewReceived === true || Number(l.reviewRating) > 0 || !!l.reviewReceivedAt;
  }

  function stageKey(lead) {
    var raw = String((lead && (lead._stageKey || lead.stage)) || '').trim().toLowerCase();
    return ALIAS[raw] || raw.replace(/\s+/g, '_');
  }
  // Installed or later. A tenant's custom won stage counts through stageRole.
  function isFinishedJob(lead) {
    if (!lead || lead.deleted === true) return false;
    return !!FINISHED[stageKey(lead)] || lead.stageRole === 'won';
  }

  /**
   * ctx: { photos: array|null, invoices: array|null, paidInFull: boolean,
   *        warrantyRequired: boolean|undefined }
   * null photos / invoices = not loaded yet: the row is "unknown", never "done".
   * warrantyRequired false = a repair or small job with no warranty: no
   * certificate row. Anything else keeps the row.
   */
  function baseEvaluate(lead, ctx) {
    ctx = ctx || {};
    lead = lead || {};
    var photos = Array.isArray(ctx.photos) ? ctx.photos : null;
    var invoices = Array.isArray(ctx.invoices) ? ctx.invoices : null;
    function row(key, label, state, hint, optional) { return { key: key, label: label, state: state, hint: hint, optional: optional === true }; }

    var afterCount = photos ? photos.filter(function (p) { return p && String(p.phase || '').toLowerCase() === 'after'; }).length : 0;
    var finalInv = invoices ? invoices.filter(function (i) { return i && i.deleted !== true && !NOT_FINAL[String(i.status || '').toLowerCase()]; }).length : 0;

    var rows = [
      row('photos', 'After photos', photos === null ? 'unknown' : (afterCount > 0 ? 'done' : 'todo'), 'Upload the After set'),
      row('invoice', 'Final invoice sent', invoices === null ? 'unknown' : (finalInv > 0 ? 'done' : 'todo'), 'Create and send the final invoice'),
      row('paid', 'Balance collected', invoices === null ? 'unknown' : (ctx.paidInFull === true ? 'done' : 'todo'), 'Record the final payment'),
      row('warranty', 'Warranty certificate filed', lead.warrantyCertFiledAt ? 'done' : 'todo', 'Generate the warranty certificate'),
      row('review', 'Review asked', (lead.reviewRequested === true || lead.reviewRequestedAt) ? 'done' : 'todo', 'Send the review ask once paid in full'),
      row('reviewReceived', 'Review received', reviewReceived(lead) ? 'done' : 'todo', 'Tick it when the review shows up', true)
    ].filter(function (r) { return !(r.key === 'warranty' && ctx.warrantyRequired === false); });
    var counted = rows.filter(function (r) { return !r.optional; });
    var done = counted.filter(function (r) { return r.state === 'done'; }).length;
    return { rows: rows, done: done, total: counted.length, complete: done === counted.length, next: counted.filter(function (r) { return r.state === 'todo'; })[0] || null };
  }

  // ── Costs logged (2026-12-17) ──────────────────────────────────────────
  var COSTS_FLAG = 'closeoutCostsCheck';
  // The two kinds the close-out waits on. Keys are the Job cost auditor's
  // question keys, so a "none" here and a "Not applicable" there are one answer.
  var REQUIRED_KINDS = [
    { key: 'materials', label: 'Materials', none: 'No materials on this job' },
    { key: 'sub', label: 'Crew / sub labor', none: 'No crew or sub cost on this job' }
  ];
  // Listed, never required. kind = a job-cost-audit-logic.js kind; type = the
  // auditType key the auditor saves for that cost line.
  var OPTIONAL_LINES = [
    { key: 'dumpster', label: 'Dumpster', kind: 'dumpster' },
    { key: 'permit', label: 'Permit', kind: 'permit' },
    { key: 'disposal', label: 'Disposal', kind: 'disposal' },
    { key: 'delivery', label: 'Delivery', type: 'delivery' },
    { key: 'flashings', label: 'Flashings', type: 'flashings' },
    { key: 'chimney_flashing', label: 'Chimney flashing', type: 'chimney_flashing' },
    { key: 'ice_water', label: 'Extra ice and water courses', type: 'ice_water' },
    { key: 'steep_story_layer', label: 'Steep / story / layer charge', type: 'steep_story_layer' }
  ];
  // Joe's margin bands (Master Pricing v7): 50%+ target, 40-50 under, 30-40 red, under 30 danger.
  var GM_BANDS = { targetPct: 50, underPct: 40, redPct: 30 };
  var BAND_LABEL = {
    target: 'On target (50%+)', under: 'Under target (40-50%)',
    red: 'Red (30-40%)', danger: 'Danger (under 30%)'
  };
  // Lead / acquisition cost is the source's spend (CAC), not a job cost (the scoreboard's rule).
  var NOT_JOB_COST = ['lead_acquisition'];

  function costLogic() {
    if (root && root.NBDJobCostAudit) return root.NBDJobCostAudit;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') { try { return require('./job-cost-audit-logic.js'); } catch (e) { /* not in this context */ } }
    return null;
  }
  function int(v) { var n = parseInt(v, 10); return isFinite(n) ? n : 0; }

  // Same integer compare as the scoreboard's gmBand: exactly 50.0% is target, exactly 40.0% under.
  function gmBand(grossProfitCents, collectedCents) {
    var CA = costLogic();
    if (CA && typeof CA.gmBand === 'function') return CA.gmBand(grossProfitCents, collectedCents);
    var gp = int(grossProfitCents), col = int(collectedCents);
    if (col <= 0) return null;
    if (gp * 100 >= GM_BANDS.targetPct * col) return 'target';
    if (gp * 100 >= GM_BANDS.underPct * col) return 'under';
    if (gp * 100 >= GM_BANDS.redPct * col) return 'red';
    return 'danger';
  }

  /**
   * The costs picture for one finished job.
   * ctx: { costs: array|null (the job's /expenses rows; null = not loaded),
   *        collectedCents: number|null (null = invoices not loaded) }
   * → { state: done|todo|unknown, required[], missing[], optional[], complete,
   *     collectedCents, costCents, grossProfitCents|null, gmPct|null, band|null,
   *     marginStatus: ok|no_payment|costs_missing|unknown, estimated }
   */
  function costsCheck(lead, ctx) {
    ctx = ctx || {};
    var CA = costLogic();
    var costs = Array.isArray(ctx.costs) ? ctx.costs : null;
    var collectedKnown = typeof ctx.collectedCents === 'number' && isFinite(ctx.collectedCents);
    var out = {
      state: 'unknown', required: [], missing: [], optional: [], complete: false,
      collectedCents: collectedKnown ? Math.max(0, int(ctx.collectedCents)) : null,
      costCents: null, grossProfitCents: null, gmPct: null, band: null, marginStatus: 'unknown', estimated: false
    };
    if (!CA || costs === null) return out;
    var audit = (lead && lead.costAudit) || {};
    var col = out.collectedCents || 0;
    var crew = CA.crewMarks(costs), all = CA.summarize(col, crew.logged); // the auditor's view: its answers key off these numbers
    var own = CA.summarize(col, costs.filter(function (e) { return !(e && NOT_JOB_COST.indexOf(e.category) !== -1); }));
    out.complete = CA.isComplete(audit, all);
    REQUIRED_KINDS.forEach(function (k) {
      var logged = k.key === 'sub' ? own.hasAnySub && !crew.open : own.hasMaterials;
      var none = (k.key === 'sub' && crew.none) || !(k.key === 'sub' && crew.open) && CA.askedAnswer(audit, k.key, all) === 'na';
      var cents = k.key === 'sub' ? own.subLaborCents : own.byKind.materials;
      var st = logged ? 'logged' : (none ? 'none' : (out.complete ? 'complete' : 'missing'));
      out.required.push({ key: k.key, label: k.label, noneLabel: k.none, status: st, cents: logged ? cents : 0 });
      if (st === 'missing') out.missing.push(k.key);
    });
    OPTIONAL_LINES.forEach(function (l) {
      var cents = 0;
      costs.forEach(function (e) {
        if (!CA.isLiveDirect(e) || NOT_JOB_COST.indexOf(e.category) !== -1) return;
        var hit = l.type ? e.auditType === l.type : CA.kindOf(e) === l.kind;
        if (hit) cents += CA.centsOf(e);
      });
      var none = !l.type && CA.askedAnswer(audit, l.key, all) === 'na';
      out.optional.push({ key: l.key, label: l.label, cents: cents, status: cents !== 0 ? 'logged' : (none ? 'none' : 'open') });
    });
    out.state = out.missing.length ? 'todo' : 'done';
    out.costCents = own.directCents;
    out.estimated = own.estimatedCents !== 0;
    if (out.missing.length) out.marginStatus = 'costs_missing';
    else if (!collectedKnown) out.marginStatus = 'unknown';
    else if (col <= 0) out.marginStatus = 'no_payment';
    else {
      out.marginStatus = 'ok';
      out.grossProfitCents = own.collectedCents - own.directCents;
      out.gmPct = Math.round(out.grossProfitCents / own.collectedCents * 1000) / 10;
      out.band = gmBand(out.grossProfitCents, own.collectedCents);
    }
    return out;
  }

  // The tick's patch, dotted paths on the lead: the same answer the auditor's
  // "Not applicable" saves (costAudit.asked.<kind> = 'na'); undo clears it.
  function costNonePatch(kind, on, by, stamp) {
    var p = {};
    p['costAudit.asked.' + kind] = on ? 'na' : null;
    p['costAudit.updatedBy'] = by || null;
    p['costAudit.updatedAt'] = stamp;
    return p;
  }

  function tally(res) {
    var counted = res.rows.filter(function (r) { return !r.optional; });
    var done = counted.filter(function (r) { return r.state === 'done'; }).length;
    res.done = done; res.total = counted.length; res.complete = done === counted.length;
    res.next = counted.filter(function (r) { return r.state === 'todo'; })[0] || null;
    return res;
  }

  /**
   * evaluate(lead, ctx): the base rows, plus the "Costs logged" row when
   * ctx.costsCheck is true (the closeoutCostsCheck flag). ctx.costs and
   * ctx.collectedCents feed costsCheck().
   */
  function evaluate(lead, ctx) {
    var res = baseEvaluate(lead, ctx);
    if (!ctx || ctx.costsCheck !== true) return res;
    var c = costsCheck(lead || {}, ctx);
    var missingText = c.required.filter(function (r) { return r.status === 'missing'; })
      .map(function (r) { return r.key === 'sub' ? 'crew / sub cost' : 'materials'; }).join(' and ');
    var row = { key: 'costs', label: 'Costs logged', state: c.state,
      hint: 'Enter the ' + (missingText || 'job costs') + ', or mark it none for this job', optional: false };
    var at = 0;
    res.rows.forEach(function (r, i) { if (r.key === 'paid') at = i + 1; });
    res.rows.splice(at, 0, row);
    res.costs = c;
    return tally(res);
  }

  // The rep prompt shown while the warranty row is open. Credentials are the
  // two NBD holds (Jo, 2026-10-14 / brief 2026-10-22). Add a name here only
  // after Jo confirms the credential; tests/job-closeout-2026-10-22.test.js
  // pins the list and bans the ones NBD does not hold.
  var CREDENTIALS = ['GAF Certified #1162011', 'TAMKO Pro Gold #181382'];
  var WARRANTY_PROMPT = {
    title: 'Register the warranty',
    steps: [
      'File the warranty certificate for this job (Documents tab).',
      'If this job bought a GAF or TAMKO system warranty, register it with that manufacturer under NBD’s ' + CREDENTIALS.join(' / ') + ' account. For any other brand, follow that manufacturer’s own registration.',
      'Registration is done by you in the manufacturer’s portal; nothing is filed or sent for you.'
    ]
  };

  // The tick's patch: the same reviewReceived catchup.js writes, plus when.
  function reviewReceivedPatch(stamp) { return { reviewReceived: true, reviewReceivedAt: stamp }; }

  var api = { evaluate: evaluate, isFinishedJob: isFinishedJob, reviewReceived: reviewReceived, reviewReceivedPatch: reviewReceivedPatch, CREDENTIALS: CREDENTIALS, WARRANTY_PROMPT: WARRANTY_PROMPT };
  Object.assign(api, {
    costsCheck: costsCheck, costNonePatch: costNonePatch, gmBand: gmBand, COSTS_FLAG: COSTS_FLAG,
    REQUIRED_KINDS: REQUIRED_KINDS, OPTIONAL_LINES: OPTIONAL_LINES, GM_BANDS: GM_BANDS, BAND_LABEL: BAND_LABEL
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root) return;
  root.JobCloseout = api;

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  function draftHtml(d) {
    function box(id, label, text) {
      return '<label class="jco-lbl" for="' + id + '">' + esc(label) + '</label>' +
        '<textarea id="' + id + '" class="jco-ta" readonly rows="5">' + esc(text) + '</textarea>' +
        '<button type="button" class="jco-btn" data-jco-copy="' + id + '">Copy ' + esc(label.toLowerCase()) + '</button>';
    }
    var h = '<div class="jco-draft" role="group" aria-label="Draft ' + esc(d.kind) + ' ask (not sent)">';
    if (d.email) h += box('jcoEmail', 'Email', 'Subject: ' + d.email.subject + '\n\n' + d.email.body);
    if (d.text) h += box('jcoText', 'Text', d.text);
    h += d.notes.map(function (n) { return '<p class="jco-note">' + esc(n) + '</p>'; }).join('') + '</div>';
    return h;
  }

  // One delegated listener per panel element (CSP: no inline handlers).
  function bind(panel) {
    if (panel.__jcoBound) return;
    panel.__jcoBound = true;
    panel.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-jco-draft],[data-jco-copy],[data-jco-review-got],[data-jco-packet]') : null;
      if (!t) return;
      if (t.hasAttribute('data-jco-review-got')) { markReviewReceived(t); return; }
      if (t.hasAttribute('data-jco-packet')) { root.ScriptLoader.load('/pro/js/job-packet.js?v=1').then(function () { if (root.NBDJobPacket) root.NBDJobPacket.open(); }); return; }
      if (t.hasAttribute('data-jco-copy')) {
        var ta = root.document.getElementById(t.getAttribute('data-jco-copy'));
        if (!ta) return;
        try { ta.select(); } catch (e) {}
        try {
          if (root.navigator && root.navigator.clipboard) root.navigator.clipboard.writeText(ta.value);
          else root.document.execCommand('copy');
          if (typeof root.showToast === 'function') root.showToast('Copied. Nothing was sent.', 'success');
        } catch (e) { /* the text is selected: the rep can copy by hand */ }
        return;
      }
      buildDraft(t.getAttribute('data-jco-draft'));
    });
  }

  // Read-only roles (viewer) get no tick: the same guard catchup.js uses.
  function canWrite() { return !(root.NBDRole && typeof root.NBDRole.guard === 'function' && !root.NBDRole.guard()); }

  async function markReviewReceived(btn) {
    var lead = root._currentLead;
    var id = lead && (root._customerId || lead.id);
    if (!id || reviewReceived(lead) || !canWrite()) return;
    if (!root.db || typeof root.updateDoc !== 'function' || typeof root.doc !== 'function') return;
    var stamp = typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date();
    var patch = reviewReceivedPatch(stamp);
    btn.disabled = true;
    try {
      await root.updateDoc(root.doc(root.db, 'leads', id), Object.assign({ updatedAt: stamp }, patch));
    } catch (e) {
      btn.disabled = false;
      if (typeof root.showToast === 'function') root.showToast('Could not save: ' + ((e && (e.code || e.message)) || 'error'), 'error');
      return;
    }
    // The page's copy shows it at once; the saved stamp is the server's time.
    Object.assign(lead, { reviewReceived: true, reviewReceivedAt: Date.now() });
    if (typeof root.showToast === 'function') root.showToast('Marked review received. Nothing was sent.', 'success');
    api.render(lead);
  }

  async function buildDraft(kind) {
    var lead = root._currentLead || {};
    var RE = root.ReviewEngine, PD = root.PostJobDrafts, panel = root.document.getElementById('closeoutPanel');
    if (!RE || !PD || !panel) return;
    var link = '';
    try {
      link = kind === 'review' ? await RE.getReviewLink() : await RE.referralLinkFor(lead.id);
    } catch (e) { link = ''; }
    var p = root._companyProfile;
    // The referral thank-you is the company's own setting (blank = no amount named).
    var reward = typeof PD.rewardUsd === 'function' ? PD.rewardUsd(p) : null;
    var d = PD.build(kind, lead, { link: link, company: p && (p.companyName || p.name), rewardUsd: reward });
    if (!d) { if (typeof root.showToast === 'function') root.showToast('No link set up yet for this draft', 'error'); return; }
    panel.__jcoDraft = { lead: lead.id, draft: d };
    api.render(lead);
  }

  // ── Costs logged: browser part (flag closeoutCostsCheck, absent = off) ──
  var FAR_MS = 8.64e15;
  var COST_TTL_MS = 60000;
  // Who may see job costs and margin, and tick "none": the Job cost auditor's write roles.
  var COST_ROLES = ['', 'admin', 'company_admin', 'manager'];
  function costsOn() { return !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(COSTS_FLAG)); }
  function costUid() { return (root._user && root._user.uid) || null; }
  function canSeeCosts() { return !!costUid() && COST_ROLES.indexOf(String((root._userClaims || {}).role || '')) !== -1; }

  // The job's /expenses rows, read-only and scoped like profit-tracker.js's cost
  // panel (staff: the tenant's rows; everyone else: their own). Kept on the panel
  // for a minute so the re-render after the read does not read again.
  function costsFor(panel, leadId) {
    var c = panel.__jcoCosts;
    var fresh = c && c.lead === leadId && (c.loading || Date.now() - c.at < COST_TTL_MS);
    if (!fresh) fetchCosts(panel, leadId);
    c = panel.__jcoCosts;
    return c && c.lead === leadId && Array.isArray(c.rows) ? c.rows : null;
  }
  function fetchCosts(panel, leadId) {
    var prev = panel.__jcoCosts && panel.__jcoCosts.lead === leadId ? panel.__jcoCosts.rows : null;
    var db = root.db || root._db, uid = costUid();
    panel.__jcoCosts = { lead: leadId, rows: prev, loading: true, at: Date.now() };
    if (!db || !uid || !root.getDocs || !root.query || !root.where || !root.collection) { panel.__jcoCosts.loading = false; return; }
    var cl = root._userClaims || {};
    var staff = (cl.role === 'company_admin' || cl.role === 'manager' || cl.role === 'admin') && cl.companyId;
    var scope = staff ? root.where('companyId', '==', cl.companyId) : root.where('userId', '==', uid);
    Promise.resolve().then(function () {
      return root.getDocs(root.query(root.collection(db, 'expenses'), scope, root.where('leadId', '==', leadId)));
    }).then(function (snap) {
      var rows = (snap && snap.docs ? snap.docs : []).map(function (d) { return Object.assign({ id: d.id }, d.data()); }), by = {};
      by[leadId] = rows;
      return root.NBDProduction && root.NBDProduction.crewCosts ? root.NBDProduction.crewCosts(by) : by;   // pay still owed is a cost too
    }).then(function (by) {
      var rows = by[leadId];
      panel.__jcoCosts = { lead: leadId, rows: rows, loading: false, at: Date.now() };
    }, function () {
      // A failed read is "unknown", never "no costs".
      panel.__jcoCosts = { lead: leadId, rows: prev, loading: false, at: Date.now(), failed: true };
    }).then(function () {
      var cur = root._currentLead;
      if (cur && cur.id === leadId) api.render(cur);
    });
  }

  // job-cost-audit-logic.js rides the Expenses bundle, not the customer page's
  // boot: load it here, only while the flag is on and a finished job is open.
  var COST_LOGIC_SRC = 'js/job-cost-audit-logic.js?v=4';
  function ensureCostLogic() {
    // Once a load has resolved it is not tried again (no reload loop if the file
    // did not define the logic); a failed fetch is retried on the next render.
    if (costLogic() || root.__jcoLogicLoading || root.__jcoLogicLoaded) return;
    var SL = root.ScriptLoader;
    if (!SL || typeof SL.load !== 'function') return;
    root.__jcoLogicLoading = true;
    Promise.resolve().then(function () { return SL.load(COST_LOGIC_SRC); }).then(function () {
      root.__jcoLogicLoading = false;
      root.__jcoLogicLoaded = true;
      if (root._currentLead) api.render(root._currentLead);
    }, function () { root.__jcoLogicLoading = false; /* the row stays "loading"; the next render tries again */ });
  }

  // TAMKO registration block (flag tamkoRegistrations, absent = off), drawn by tamko-registrations.js, which
  // tamko-load.js fetches: this file loads at boot, so only the hook is here. Never counts toward the five.
  function tamkoHtml(lead, paid, paidKnown) {
    var F = root.NBDFlags, T = root.NBDTenantRules, SL = root.ScriptLoader;
    if (root.NBDTamkoReg) return root.NBDTamkoReg.cardHtml(lead, paid, paidKnown);
    if (!root.__jcoTamko && F && F.enabled && F.enabled('tamkoRegistrations') && T && T.isPlatformTenant() && SL && SL.load) {
      root.__jcoTamko = 1;
      Promise.resolve(SL.load('js/tamko-load.js?v=2')).catch(function () { root.__jcoTamko = 0; });
    }
    return '';
  }

  function money0(cents) { var CA = costLogic(); return CA ? CA.money(cents) : '$' + Math.round((Number(cents) || 0) / 100); }

  // The owner-only detail under the rows: the two kinds, the optional lines, the margin.
  function costsHtml(c, write) {
    var h = '<div class="jco-costs" role="group" aria-label="Job costs (internal)"><div class="jco-costs-head">Job costs <span class="jco-hint">internal, never on customer paper</span></div>';
    c.required.forEach(function (r) {
      var txt = r.status === 'logged' ? money0(r.cents) + ' logged'
        : r.status === 'none' ? 'None on this job'
          : r.status === 'complete' ? 'Marked complete in the job cost check' : 'Not entered yet';
      h += '<div class="jco-cost-line' + (r.status === 'missing' ? ' jco-cost-missing' : '') + '"><span>' + esc(r.label) + '</span><span>' + esc(txt);
      if (write && r.status === 'missing') h += ' <button type="button" class="jco-btn jco-tick" data-jco-cost-none="' + esc(r.key) + '">' + esc(r.noneLabel) + '</button>';
      if (write && r.status === 'none') h += ' <button type="button" class="jco-btn jco-tick" data-jco-cost-undo="' + esc(r.key) + '">Undo</button>';
      h += '</span></div>';
    });
    h += '<div class="jco-cost-opt-head">Other costs (optional)</div>';
    c.optional.forEach(function (o) {
      var txt = o.status === 'logged' ? money0(o.cents) : o.status === 'none' ? 'None' : '—';
      h += '<div class="jco-cost-line jco-cost-opt"><span>' + esc(o.label) + '</span><span>' + esc(txt) + '</span></div>';
    });
    if (c.marginStatus === 'ok') {
      h += '<div class="jco-margin jco-band-' + esc(c.band) + '"><strong>Gross margin ' + esc(c.gmPct) + '%</strong> · ' + esc(BAND_LABEL[c.band] || '') +
        '<div class="jco-hint">Collected ' + esc(money0(c.collectedCents)) + ' · costs ' + esc(money0(c.costCents)) + (c.estimated ? ' · includes an estimated cost' : '') + '</div></div>';
    } else {
      var why = c.marginStatus === 'costs_missing' ? 'Margin shows once materials and crew / sub cost are in.'
        : c.marginStatus === 'no_payment' ? 'Margin shows once money is collected on this job.' : 'Margin shows once the invoices load.';
      h += '<p class="jco-note">' + esc(why) + '</p>';
    }
    h += '<p class="jco-note">This only holds the close-out count. Invoices and payments are never held.</p></div>';
    return h;
  }

  async function markCostNone(btn, on) {
    var lead = root._currentLead;
    var kind = btn.getAttribute(on ? 'data-jco-cost-none' : 'data-jco-cost-undo');
    var id = lead && (root._customerId || lead.id);
    if (!id || !canSeeCosts() || !REQUIRED_KINDS.some(function (k) { return k.key === kind; })) return;
    if (!root.db || typeof root.updateDoc !== 'function' || typeof root.doc !== 'function') return;
    var stamp = typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date();
    btn.disabled = true;
    try {
      await root.updateDoc(root.doc(root.db, 'leads', id), costNonePatch(kind, on, costUid(), stamp));
    } catch (e) {
      btn.disabled = false;
      if (typeof root.showToast === 'function') root.showToast('Could not save: ' + ((e && (e.code || e.message)) || 'error'), 'error');
      return;
    }
    var a = lead.costAudit = Object.assign({}, lead.costAudit || {});
    a.asked = Object.assign({}, a.asked || {});
    a.asked[kind] = on ? 'na' : null;
    if (typeof root.showToast === 'function') root.showToast(on ? 'Marked none for this job.' : 'Cleared.', 'success');
    api.render(lead);
  }

  // Its own delegated listener, so the card's other buttons are untouched (CSP: no inline handlers).
  function bindCosts(panel) {
    if (panel.__jcoCostsBound) return;
    panel.__jcoCostsBound = true;
    panel.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-jco-cost-none],[data-jco-cost-undo]') : null;
      if (t) markCostNone(t, t.hasAttribute('data-jco-cost-none'));
    });
  }
  // The card may draw before the flags load: draw again once they do.
  if (typeof root.addEventListener === 'function' && !root.__jcoFlagsHook) {
    root.__jcoFlagsHook = true;
    root.addEventListener('nbd:flags-loaded', function () { if (root._currentLead) api.render(root._currentLead); });
    // Who went, or their pay, was just saved on this page: read the costs again.
    root.addEventListener('nbd:crew-pay-saved', function () {
      var p = root.document.getElementById('closeoutPanel');
      if (p && p.__jcoCosts && !p.__jcoCosts.loading) p.__jcoCosts.at = 0;
      if (root._currentLead) api.render(root._currentLead);
    });
  }

  api.render = function (lead, opts) {
    var doc = root.document;
    var panel = doc && doc.getElementById('closeoutPanel');
    if (!panel) return;
    lead = lead || root._currentLead || {};
    if (!isFinishedJob(lead)) { panel.hidden = true; panel.innerHTML = ''; return; }
    var RE = root.ReviewEngine;
    var inv = null;
    try {
      var cached = root.NBDRevenue && typeof root.NBDRevenue.cached === 'function' ? root.NBDRevenue.cached() : null;
      if (Array.isArray(cached)) inv = cached.filter(function (i) { return i && i.leadId === lead.id && i.deleted !== true; });
    } catch (e) { inv = null; }
    var paid = false;
    try { paid = !!(RE && typeof RE.paidInFullFor === 'function' && RE.paidInFullFor(lead, inv === null ? undefined : inv)); } catch (e) { paid = false; }
    var costCtx = {};
    if (costsOn()) {
      ensureCostLogic();
      var colBy = null;
      try {
        var all = root.NBDRevenue && typeof root.NBDRevenue.cached === 'function' ? root.NBDRevenue.cached() : null;
        if (Array.isArray(all) && typeof root.NBDRevenue.collectedByLead === 'function') colBy = root.NBDRevenue.collectedByLead(all, 0, FAR_MS);
      } catch (e) { colBy = null; }
      costCtx = { costsCheck: true, costs: costsFor(panel, lead.id), collectedCents: colBy ? Math.round((Number(colBy[lead.id]) || 0) * 100) : null };
    }
    var warrantyRequired;
    try { warrantyRequired = typeof root.warrantyCertRequired === 'function' ? !!root.warrantyCertRequired(lead) : undefined; } catch (e) { warrantyRequired = undefined; }
    var res = evaluate(lead, Object.assign({ photos: Array.isArray(root._customerPhotos) && (root._customerPhotos.length || (opts && opts.photosLoaded)) ? root._customerPhotos : null, invoices: inv, paidInFull: paid, warrantyRequired: warrantyRequired }, costCtx));
    var costsBlock = res.costs && res.costs.state !== 'unknown' && canSeeCosts() ? costsHtml(res.costs, true) : '';
    if (res.costs && !canSeeCosts()) res.rows.forEach(function (r) { if (r.key === 'costs') r.hint = 'The owner logs this job’s costs'; });

    var rows = res.rows.map(function (r) {
      var mark = r.state === 'done' ? '✓' : (r.state === 'unknown' ? '…' : '○');
      var tail = r.state === 'todo' ? ' <span class="jco-hint">— ' + esc(r.hint) + '</span>' : '';
      if (r.key === 'reviewReceived' && r.state === 'todo' && canWrite()) {
        tail += ' <button type="button" class="jco-btn jco-tick" data-jco-review-got>Mark review received</button>';
      }
      return '<div class="jco-row' + (r.state === 'done' ? ' jco-done' : '') + '"><span class="jco-mark" aria-hidden="true">' + mark + '</span><span><span class="jco-sr">' + (r.state === 'done' ? 'Done: ' : (r.state === 'unknown' ? 'Loading: ' : 'To do: ')) + '</span>' + esc(r.label) + tail + '</span></div>';
    }).join('');
    var prompt = '';
    if (res.rows.filter(function (r) { return r.key === 'warranty' && r.state === 'todo'; }).length) {
      prompt = '<div class="jco-prompt" role="note"><strong>' + esc(WARRANTY_PROMPT.title) + '</strong><ol>' +
        WARRANTY_PROMPT.steps.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol></div>';
    }
    // Drafts (post-job-drafts-logic.js): shown, never sent.
    // The paid-job packet (js/job-packet.js, loaded on the tap).
    var drafts = paid && canWrite() ? '<div class="jco-drafts"><button type="button" class="jco-btn" data-jco-packet>Paid-job packet</button></div>' : '';
    var PD = root.PostJobDrafts;
    if (PD) {
      var mo = PD.moments(lead, { paidInFull: paid });
      var btn = function (kind, label) {
        return '<button type="button" class="jco-btn" data-jco-draft="' + kind + '">' + esc(label) + '</button>';
      };
      var btns = (mo.review ? btn('review', 'Draft review ask') : '') + (mo.referral ? btn('referral', 'Draft referral ask') : '');
      if (btns) drafts += '<div class="jco-drafts">' + btns + '</div>';
      var open = panel.__jcoDraft;
      if (open && open.lead === lead.id && open.draft) drafts += draftHtml(open.draft);
    }
    panel.innerHTML =
      '<div class="jco-head"><div class="panel-title">Finished-job check</div>' +
        '<span class="jco-count">' + (res.complete ? 'All done' : res.done + ' of ' + res.total) + '</span></div>' + rows + costsBlock + prompt + tamkoHtml(lead, paid, inv !== null) + drafts;
    bind(panel);
    if (costsBlock) bindCosts(panel);
    panel.hidden = false;
  };
})(typeof window !== 'undefined' ? window : null);

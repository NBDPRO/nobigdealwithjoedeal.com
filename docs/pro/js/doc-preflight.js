/**
 * NBD Pro — Document Pre-Flight Modal
 * ------------------------------------------------------------------
 * A schema-driven review/edit modal that runs BEFORE the document
 * generator fires. The user confirms or edits every field the
 * template will use, decides whether changes persist to the
 * customer record or only to this one document, then submits.
 *
 * Exposes: window.DocPreflight
 *
 * Architecture:
 *   DOC_SCHEMAS[type]  -> sections -> fields (with key, type, source,
 *                                             persist, required, ...)
 *   open(type, customerId)
 *     1. Load lead + estimate + photos via getCustomerDocData()
 *     2. Load any saved per-doc overrides from lead.docOverrides[type]
 *     3. Resolve each field to an initial value via its source
 *     4. Render modal with Hybrid mode (required on top, optional
 *        collapsed)
 *     5. On submit -> validate -> split edits into leadUpdates +
 *        docOverrides -> persist via applyDocEdits() -> call
 *        window.NBDDocGen.generate(type, mergedData)
 *
 * Dependencies (all global):
 *   window.NBDDocGen              — document generator
 *   window.getCustomerDocData()   — data bridge (customer.html)
 *   window.checkPrerequisites()   — prerequisite gate (customer.html)
 *   window._leadDoc               — current lead Firestore doc
 *   window._customerEstimates     — loaded estimates
 *   window._allPhotos             — loaded photos
 *   window.db, doc, updateDoc,
 *     serverTimestamp             — Firestore helpers
 *   window.showToast (optional)
 */

(function () {
  'use strict';

  // ═══════════════════════════════════════════════════════════════
  // SECTION 1: CONSTANTS & HELPERS
  // ═══════════════════════════════════════════════════════════════

  var MODAL_ID = 'docPreflightModal';
  var MODAL_STYLE_ID = 'docPreflightStyles';

  /**
   * Persist destinations:
   *   'lead'      — updates leads/{id}.<fieldKey> (customer record)
   *   'document'  — updates leads/{id}.docOverrides.<type>.<fieldKey>
   *                 (only used for this doc type going forward)
   *   'ephemeral' — not saved; passed into generate() and forgotten
   */
  var PERSIST = { LEAD: 'lead', DOCUMENT: 'document', EPHEMERAL: 'ephemeral' };

  /**
   * Role options shown in the "Add signer" dropdown. The first three
   * use canonical roles so saved-signature lookup (PR 3) can share
   * data across docs (e.g. homeowner signs contract, sig auto-fills
   * on the next change order). 'other' triggers a label prompt.
   */
  var SIGNER_ROLE_OPTIONS = [
    { role: 'homeowner', label: 'Homeowner' },
    { role: 'rep',       label: 'Rep' },
    { role: 'witness',   label: 'Witness' },
    { role: 'other',     label: 'Other' },
  ];

  // ── Co-owners (flag docClauseSetV1, Jo's decision Q52) ─────────────────────────
  // A contract needs EVERY owner on record to sign. The co-owner is its own role, 'homeowner2' ("Homeowner (co-owner)"),
  // so it has its own saved-signature lookup (leads/{id}/signatures/{role}) and its own block in the signed record; a second
  // "homeowner" used to share the first one's role and so the first one's saved signature. Flag off: none of this runs.
  var CO_OWNER_LABEL = 'Homeowner (co-owner)';
  function coOwnerOn() {
    try { return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('docClauseSetV1')); }
    catch (_) { return false; }
  }
  function isContractClassType(type) {
    var C = window.NBDDocSendChecks;
    if (C && typeof C.isContractClass === 'function') return C.isContractClass(type);
    return ['contract', 'proposal', 'work_authorization', 'estimate_esign'].indexOf(String(type || '')) !== -1;
  }
  /** The schema the pre-flight shows for a type: the contract gets an optional "Second owner" name when the flag is on. */
  function schemaFor(type) {
    var base = DOC_SCHEMAS[type];
    if (!base || type !== 'contract' || !coOwnerOn()) return base;
    return Object.assign({}, base, {
      sections: base.sections.map(function (sec) {
        if (sec.id !== 'signatures') return sec;
        return Object.assign({}, sec, { collapsed: false, fields: sec.fields.concat([
          { key: 'secondOwnerName', label: 'Second owner (optional)', type: 'text',
            source: 'lead.secondOwnerName', persist: PERSIST.LEAD,
            help: 'If the property has two owners on record, enter the second one. Both must sign the contract.' }
        ]) });
      })
    });
  }
  /** The signer row the "Add signer" picker creates for a role. */
  function signerToAdd(signers, role) {
    var opt = SIGNER_ROLE_OPTIONS.filter(function (o) { return o.role === role; })[0] || {};
    var label = opt.label || role;
    if (coOwnerOn() && (role === 'homeowner2'
        || (role === 'homeowner' && (signers || []).some(function (s) { return s && s.role === 'homeowner'; })))) {
      return { role: 'homeowner2', label: CO_OWNER_LABEL, required: true };
    }
    return { role: role, label: label, required: false };
  }
  /** A contract with a second owner needs the co-owner as a signer: adds the row, or refuses when it was switched off. */
  function ensureCoOwner(signers, secondOwnerName, type) {
    var list = Array.isArray(signers) ? signers : [];
    var name = String(secondOwnerName == null ? '' : secondOwnerName).trim();
    if (!coOwnerOn() || !name || !isContractClassType(type)) return { signers: list };
    if (!list.some(function (s) { return s && s.role === 'homeowner' && s.enabled !== false; })) return { signers: list };
    var co = list.filter(function (s) { return s && s.role === 'homeowner2'; })[0];
    if (!co) {
      return { signers: list.concat([{ role: 'homeowner2', label: CO_OWNER_LABEL, required: true, enabled: true, removable: false }]) };
    }
    if (co.enabled === false) {
      return { signers: list, error: 'A second owner (' + name.slice(0, 80) + ') is listed, so the co-owner must sign too. Switch the co-owner signer back on, or clear the second owner.' };
    }
    return { signers: co.required ? list : list.map(function (s) { return s === co ? Object.assign({}, s, { required: true }) : s; }) };
  }

  /** Tiny utility: escape HTML so user text can't break the modal. */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Show toast if available, otherwise console. */
  function toast(msg, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type || 'info');
    } else {
      console.log('[DocPreflight]', type || 'info', msg);
    }
  }

  /** Safe get of nested path like "lead.firstName". */
  function getPath(obj, path) {
    if (!obj || !path) return undefined;
    var parts = path.split('.');
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  /** Convert date-ish value to yyyy-mm-dd for <input type="date">. */
  function _nbdTenantTodayYmd() {
    // "Today" on the company's clock (Grok QA 2026-12-20): a device set to
    // another zone (or a UTC slice after 7 PM ET) dated forms a day off.
    try {
      var J = window.NBDJurisdiction;
      var tz = J && typeof J.resolveTimeZone === 'function'
        ? J.resolveTimeZone(typeof window._legal === 'function' ? window._legal() : (window._companyProfile || {})) : null;
      if (tz) return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch (_) { /* fall back to the device's own day */ }
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function toDateInput(v) {
    if (!v) return '';
    try {
      var d = (v && v.toDate) ? v.toDate() : new Date(v);
      if (isNaN(d.getTime())) return '';
      var y = d.getFullYear();
      var m = String(d.getMonth() + 1).padStart(2, '0');
      var day = String(d.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + day;
    } catch (e) { return ''; }
  }

  /** Format currency for display. */
  function fmtCurrency(v) {
    var n = parseFloat(v);
    if (isNaN(n)) return '';
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 2: FIELD SOURCE RESOLVERS
  // ═══════════════════════════════════════════════════════════════

  /**
   * Resolve a field's initial value from its `source` descriptor.
   *
   * Source formats:
   *   "lead.firstName"          — pull from window._leadDoc
   *   "estimate.grandTotal"     — pull from first estimate
   *   "estimate.lineItems"      — map estimate.lineItems to doc line-items
   *   "estimate.invoiceLineItems" — the same, minus the Sales tax / Rounding
   *                               footing rows (the invoice prints those from
   *                               its own Tax Rate (%) + rounding row)
   *   "photos"                  — all photos
   *   "photos.before"           — photos with phase=='before'
   *   "photos.after"            — photos with phase=='after'
   *   "computed.<name>"         — named computed (see computeValue)
   *   "literal:<value>"         — literal default string
   *   any other string          — treated as literal
   *
   * Priority order when hydrating:
   *   1. docOverrides[type][key]  (saved per-doc edits)
   *   2. lead[key]                (if key exists on lead)
   *   3. source resolver
   */
  // Deposit defaults retired by the deposit rule (2026-09-25). A contract
  // generated before the rule persisted its PREFILLS as per-doc overrides —
  // the 50% literal below and jobValue × 0.5. Those were never a rep's
  // choice, so resolveDepositField drops them without the "not carried
  // over" note it shows for a figure a rep did type.
  var RETIRED_SCHEDULE_LITERAL = '50% due upon contract execution; remaining balance due upon substantial completion.';
  function isRetiredDepositDefault(key, v, ctx) {
    if (key === 'paymentSchedule') return String(v == null ? '' : v).trim() === RETIRED_SCHEDULE_LITERAL;
    if (key === 'depositAmount' || key === 'payment1Amount') {
      var lead = (ctx && ctx.lead) || {};
      var est = (ctx && ctx.estimate) || {};
      // The old prefill read lead.jobValue first; the price now reads the
      // estimate first (review R4). Half of either is a retired default.
      var half = function (n) { return n > 0 && String(v) === (n * 0.5).toFixed(2); };
      return half(parseFloat(lead.jobValue || est.grandTotal || 0)) || half(_estPrice(est));
    }
    return false;
  }

  // The estimate's own total (grandTotal / total / amount, "$9,000"-style
  // strings too), else 0. Through the shared two-shape reader when loaded.
  function _estPrice(est) {
    var api = (typeof window !== 'undefined') && window.NBDCustomerEstimateRows;
    if (api && typeof api.estimateValue === 'function') return api.estimateValue(est) || 0;
    if (!est) return 0;
    var c = _depCents(est.grandTotal != null ? est.grandTotal : est.total != null ? est.total : est.amount);
    return c ? c / 100 : 0;
  }

  // ── Deposit-rule fields (review of PR #1765, 2026-09-25) ──────────
  // Deposit Amount, the contract's Payment Schedule / Terms sentence and the
  // Payment Agreement's Payment 1 / Payment 2 are DERIVED from deposit-rule.js
  // on the price the form shows. They used to resolve like every other field:
  // prefilled once at open() from lead.jobValue, then saved as a per-doc
  // override on every submit whether or not the rep touched them. So
  //   (a) editing the Contract Price left the old deposit in place, and the
  //       contract printed it as an unlabelled "rep override";
  //   (b) the NEXT contract for the lead reloaded the last contract's dollar
  //       deposit and dollar sentence as if a rep had typed them — after the
  //       price, the job type or the claim had moved — so one binding
  //       contract printed a terms paragraph contradicting its own table.
  // Now a deposit field follows the price until the rep edits it; it is
  // saved only when the rep changed it from the rule's figure, stamped with
  // the basis it was set against (price, mode, deductible, ACV); and a saved
  // one reloads only while that basis still holds. Anything dropped is named
  // in the pre-flight's deposit note, so nothing changes silently.
  var DEPOSIT_SOURCES = {
    'computed.depositAmount': true,   // contract: the deposit at signing
    'computed.depositTerms': true,    // contract: the Payment Schedule / Terms sentence
    'computed.depositPayment1': true, // payment agreement: due at signing
    'computed.depositPayment2': true  // payment agreement: the insurance ACV check
  };
  function isDepositField(field) {
    return !!(field && typeof field.source === 'string' && DEPOSIT_SOURCES[field.source]);
  }

  // Dollars (number or "$1,234.50") → integer cents; blank → null.
  function _depCents(v) {
    if (v == null || v === '') return null;
    var n = (typeof v === 'string') ? Number(v.replace(/[$,\s]/g, '')) : Number(v);
    return isFinite(n) ? Math.round(n * 100) : null;
  }

  // Is this the same value the rule would put there? Money compares by cents
  // (the input hands back a number, the prefill a "4500.00" string); the
  // sentence by its trimmed text.
  function sameDepositValue(key, a, b) {
    if (key === 'paymentSchedule') {
      return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
    }
    return _depCents(a) === _depCents(b);
  }

  // What the rule puts in a deposit field, from a plan (no rep override).
  function depositFieldDefault(source, plan) {
    if (!plan || !(plan.totalCents > 0)) return '';
    var dollars = function (c) { return (c / 100).toFixed(2); };
    switch (source) {
      case 'computed.depositAmount':
        return dollars(plan.depositCents);
      case 'computed.depositTerms':
        return plan.summary || '';
      case 'computed.depositPayment1':
        if (plan.addressHold) return dollars(0);   // the form says why; collectLegalNotes stops it
        // Due at signing. On a claim that is the deductible — the ACV check
        // is Payment 2, due when the carrier releases it, not "today" — and
        // blank when nobody has entered the deductible, so the rep must.
        // On the contract's schedule (2026-12-27) it is the payment due before
        // work begins, deductible or not.
        if (plan.mode === 'insurance' && plan.rule !== 'insurance-schedule') {
          if (plan.deductibleCents == null) return '';
          var _ded = Math.min(plan.deductibleCents, plan.totalCents);
          // Ohio ORC 4722.04 (2026-10-11): a capped deductible is the signing
          // deposit; the rest of it moves to Payment 2.
          if (plan.ohio && plan.ohio.reduced === true) _ded = Math.min(_ded, plan.depositCents);
          return dollars(_ded);
        }
        return dollars(plan.depositCents);
      case 'computed.depositPayment2':
        // The insurance ACV check; on an Ohio job the deposit cap held down
        // (ORC 4722.04, 2026-10-11) also the rest of the deductible, or a
        // cash job's second payment — due when materials are delivered / work
        // begins, never at signing.
        var _p2 = (plan.rows || []).filter(function (r) {
          return r && r.amountCents != null && (r.key === 'acv' || r.key === 'milestone' || r.key === 'deductible2');
        }).reduce(function (a, r) { return a + r.amountCents; }, 0);
        return _p2 > 0 ? dollars(_p2) : '';
    }
    return '';
  }

  // What a saved deposit override was set against. It reloads only while
  // all four still hold.
  function depositBasisOf(plan) {
    if (!plan || !(plan.totalCents > 0)) return null;
    var basis = {
      totalCents: plan.totalCents,
      mode: plan.mode || 'cash',
      deductibleCents: plan.deductibleCents == null ? null : plan.deductibleCents,
      acvCents: plan.acvValueCents == null ? null : plan.acvValueCents
    };
    // Terms typed against the old insurance schedule never reload onto the
    // contract's (2026-12-27), or the other way round.
    if (plan.rule === 'insurance-schedule') basis.rule = plan.rule;
    return basis;
  }
  function sameDepositBasis(saved, now) {
    if (!saved || typeof saved !== 'object' || !now) return false;
    var n = function (v) { return (v == null || v === '') ? null : Number(v); };
    return n(saved.totalCents) === now.totalCents && String(saved.mode) === now.mode && (saved.rule || '') === (now.rule || '')
      && n(saved.deductibleCents) === now.deductibleCents && n(saved.acvCents) === now.acvCents;
  }

  // Is the first payment of this plan due before work begins, not on a date?
  function firstDueBeforeWork(plan) {
    var R = window.NBDDepositRule;
    return !!(plan && plan.totalCents > 0 && R && typeof R.dueBeforeWork === 'function' && R.dueBeforeWork(plan) &&
      (plan.rule === 'insurance-schedule' || plan.depositCents > 0));
  }

  function resolveDepositField(field, ctx) {
    var plan = depositPlanFor(ctx, ('depositTotal' in ctx) ? { total: ctx.depositTotal } : {});
    var def = depositFieldDefault(field.source, plan);
    var ov = ctx.overrides;
    if (ov && Object.prototype.hasOwnProperty.call(ov, field.key)) {
      var saved = ov[field.key];
      // A rep's own figure, saved against this same price / mode / claim.
      if (sameDepositBasis(ov.depositBasis, depositBasisOf(plan))) return saved;
      // Anything else — a prefill saved before this fix, a figure set for a
      // different price or claim — gives way to the rule, and the note says so.
      if (Array.isArray(ctx.depositDropped) && !isEmpty(saved)
          && !isRetiredDepositDefault(field.key, saved, ctx)
          && !sameDepositValue(field.key, saved, def)) {
        ctx.depositDropped.push({ key: field.key, label: field.label || field.key, value: saved });
      }
    }
    return def;
  }

  // A few prefill defaults are NBD's own identity — company name / phone /
  // email, "NBD Inspector", "Joe Deal". For any other tenant they printed on
  // that company's customer paper (CRM audit 2026-11-06, ED-F15 / VW-F54).
  // NBD itself keeps them byte-identical; another tenant gets its own brand
  // value, or a blank for the rep to fill. Keyed on the platform-tenant check
  // (companyId), never on brand strings. Unknown identity (no check loaded)
  // keeps the literal, as before.
  var NBD_IDENTITY_LITERALS = {
    'No Big Deal Home Solutions': function (b) { return b.legalName || b.displayName || ''; },
    '(859) 420-7382': function (b) { return (b.contact && b.contact.phone) || ''; },
    'info@nobigdealwithjoedeal.com': function (b) { return (b.contact && b.contact.email) || ''; },
    'NBD Inspector': function (b) { var n = b.legalName || b.displayName || ''; return n ? n + ' Inspector' : 'Inspector'; },
    'Joe Deal': function () { return ''; },
    // NBD's name for its free visit (Joe, 2026-12-29); another company keeps the generic words.
    'Free Roof Check — No Obligation': function () { return 'Free Roof Inspection — No Obligation'; },
    'Schedule your Free Roof Check today': function () { return 'Schedule your free storm damage inspection today'; }
  };
  function tenantLiteral(key, lit) {
    if (!Object.prototype.hasOwnProperty.call(NBD_IDENTITY_LITERALS, lit)) return lit;
    var isNbd;
    try { isNbd = typeof window._isNbdPlatformTenant === 'function' ? !!window._isNbdPlatformTenant() : null; }
    catch (_) { isNbd = null; }
    if (isNbd !== false) return lit;
    var b = {};
    try { b = (typeof window._brand === 'function' && window._brand()) || {}; } catch (_) { b = {}; }
    return NBD_IDENTITY_LITERALS[lit](b);
  }

  function resolveFieldValue(field, ctx) {
    // 0. Deposit-rule fields have their own override rules (above).
    if (isDepositField(field)) return resolveDepositField(field, ctx);

    // 1. Per-doc override wins
    if (ctx.overrides && Object.prototype.hasOwnProperty.call(ctx.overrides, field.key)) {
      return ctx.overrides[field.key];
    }

    // 2. Direct lead field wins next (only for lead-persist fields)
    if (field.persist === PERSIST.LEAD && ctx.lead && Object.prototype.hasOwnProperty.call(ctx.lead, field.key)) {
      var v = ctx.lead[field.key];
      if (v !== undefined && v !== null && v !== '') return v;
    }

    // 3. Source resolver
    var src = field.source;
    if (!src) return field.default !== undefined ? field.default : '';

    if (typeof src === 'string' && src.indexOf('literal:') === 0) {
      return tenantLiteral(field.key, src.slice('literal:'.length));
    }

    if (src === 'photos') return ctx.photos || [];
    if (src === 'photos.before') return (ctx.photos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'before'; });
    if (src === 'photos.after') return (ctx.photos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'after'; });
    if (src === 'photos.during') return (ctx.photos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'during'; });

    if (typeof src === 'string' && src.indexOf('computed.') === 0) {
      return computeValue(src.slice('computed.'.length), ctx, field);
    }

    if (typeof src === 'string' && src.indexOf('lead.') === 0) {
      var _lv = getPath(ctx.lead, src.slice('lead.'.length)) || '';
      // Grok QA 2026-12-20: Roofing Contract "Description of Work" and
      // Proposal "Project Description" (required) opened blank when the lead
      // had no scopeOfWork, though an estimate was attached. Fill them from
      // that estimate: its own description, else its line names, one a line.
      if (!_lv && src === 'lead.scopeOfWork') _lv = estimateScopeText(ctx.estimate);
      return _lv;
    }

    if (typeof src === 'string' && src.indexOf('estimate.') === 0) {
      var key = src.slice('estimate.'.length);
      if (key === 'lineItems') return mapEstimateLineItems(ctx.estimate);
      if (key === 'invoiceLineItems') return withoutFootingRows(mapEstimateLineItems(ctx.estimate));
      // A Job Template estimate saves no tier (2026-09-25). Its warranty
      // wording tier comes from its job type: 'better' for roofing (the value
      // that flow always saved, so roofing paperwork is unchanged) and '' for
      // every other job type, whose sentence prints instead.
      if (key === 'tier' && ctx.jobWarranty) return ctx.jobWarranty.wordingTier || '';
      return getPath(ctx.estimate, key) || '';
    }

    // Plain literal fallback
    return src;
  }

  /**
   * Map a saved estimate into the doc line-items shape.
   *
   * Delegates to NBDCustomerEstimateRows.buildDocLineItems, which understands
   * BOTH estimate shapes. This function used to bail unless `est.lineItems`
   * was an array — but V2, the builder every estimate goes through now, writes
   * `est.rows` and never `lineItems`. So the scope came back empty for every
   * V2 estimate, and `lineItems` is required:true on proposal, contract,
   * supplement_request and invoice: every one of those documents opened with
   * an empty REQUIRED field that had to be typed by hand.
   *
   * The delegate — not a local rows[] reader — because deriving the customer
   * price from saved rows is the retail ladder, and a private copy of that
   * math is what printed the contractor's cost basis to homeowners in 2026-07.
   * customer-estimate-rows.js is loaded on both dashboard.html and
   * customer.html; the local fallback below only runs if that ever stops being
   * true, and handles the classic shape exactly as before.
   */
  // The estimate's scope as text for a description field: est.description,
  // else the customer line names (the same rows the document prints), one a
  // line, up to 12. '' with no estimate. No prices.
  function estimateScopeText(est) {
    if (!est) return '';
    if (typeof est.description === 'string' && est.description.trim()) return est.description.trim();
    var names = mapEstimateLineItems(est).map(function (it) { return String((it && (it.name || it.description)) || '').trim(); })
      .filter(function (n) { return n && n !== 'Line item'; });
    return names.slice(0, 12).join('\n');
  }

  function mapEstimateLineItems(est) {
    if (!est) return [];
    var api = (typeof window !== 'undefined') && window.NBDCustomerEstimateRows;
    if (api && typeof api.buildDocLineItems === 'function') {
      try { return api.buildDocLineItems(est); } catch (e) { /* fall through */ }
    }
    if (!Array.isArray(est.lineItems)) return [];
    return est.lineItems.map(function (it) {
      var qty = parseFloat(it.quantity || it.qty || 1) || 1;
      var rate = parseFloat(it.unitPrice || it.rate || 0);
      var amt = parseFloat(it.amount || it.total || 0);
      if (!rate && qty && amt) rate = amt / qty;
      var total = amt || (qty * rate);
      return {
        description: it.description || it.name || 'Line item',
        qty: qty,
        unit: it.unit || 'ea',
        rate: rate || 0,
        total: total || 0
      };
    });
  }

  /**
   * The estimate's items as identity only — { code, name }, no prices — for
   * NBDDocGen.resolveDocManufacturer. Reads BOTH shapes (V2 `rows`, classic
   * `lineItems`); a per-SQ estimate's customer line items are one "Roofing
   * system" line, which names no shingle at all.
   */
  function manufacturerItems(est) {
    if (!est) return [];
    var src = [].concat(Array.isArray(est.rows) ? est.rows : [], Array.isArray(est.lineItems) ? est.lineItems : []);
    return src.map(function (r) {
      return { code: String((r && r.code) || ''), name: String((r && (r.name || r.description)) || '') };
    }).filter(function (r) { return r.code || r.name; });
  }

  // ── Invoice tax + Save-to-estimate totals (2026-10-05) ────────────
  // estimate.taxRate is a DECIMAL (0.07). The invoice's Tax Rate (%) field
  // shows a percent. Money below is integer cents.
  function isPerSqEstimate(est) {
    return !!est && ((est.priceMode === 'per-sq') || (est.prices != null));
  }

  // ── Who may "Save to estimate" (review R6-2-1, 2026-10-07) ─────────
  // Every builder (V2, the V3 wizard on top of it, Classic, Job Templates)
  // saves its lines on est.rows, and every surface that prints or bills the
  // job reads rows: the e-sign contract and estimate link (buildDisplayRows),
  // the CRM invoice and the deposit / final drafts (buildRowItems), Stripe's
  // pay-link check, the portal. Save used to write est.lineItems and re-total
  // grandTotal, leaving rows alone: a $10,700 estimate plus a $1,000 line
  // became $11,775 over $10,775 of printed lines, Stripe refused the link,
  // and the next builder save put it back to $10,700.
  // Writing rows from here is not safe either: each builder rebuilds rows
  // from its own inputs (catalog codes, measurements, tier rates), so a
  // pre-flight row would be dropped or undone on the next reopen, and the
  // cost split, O&P, upgrades and deposit plan beside it would go stale.
  // So a builder estimate is changed in its builder. Save stays for the
  // estimates whose lines really are lineItems: a logged (amount-only)
  // estimate and legacy docs.
  var SAVE_BLOCK_BUILDER = 'This estimate was made in the estimate builder. Change its lines there, so the contract, invoice and payment link all get the new price. To change only this document, keep using Override.';
  // Jo, 2026-10-07: a signed estimate stays editable, but the signed price is
  // what the homeowner is billed. This side door re-prices the estimate the
  // bills read, so it stays shut once the homeowner has signed.
  var SAVE_BLOCK_SIGNED = 'The homeowner signed this estimate, so its price stays what they signed. To change only this document, keep using Override.';
  function isBuilderEstimate(est) {
    return !!est && Array.isArray(est.rows) && est.rows.length > 0;
  }
  function saveToEstimateBlock(est) {
    if (isBuilderEstimate(est)) return SAVE_BLOCK_BUILDER;
    if (est && est.signatureStatus === 'signed') return SAVE_BLOCK_SIGNED;
    // Signed on paper or by link counts too (flag estimateRecord).
    if (typeof window !== 'undefined' && window.NBDEstimateRecord && window.NBDEstimateRecord.lockOf(est)) return SAVE_BLOCK_SIGNED;
    return '';
  }

  // The estimate's tax rate as the invoice field shows it: 0.07 → 7. A per-SQ
  // estimate's one customer line IS the tier price with tax inside it, so 0.
  function invoiceTaxRatePct(est) {
    if (!est || isPerSqEstimate(est)) return 0;
    var r = Number(est.taxRate);
    if (!isFinite(r) || r <= 0) return 0;
    return Math.round(r * 1e6) / 1e4;
  }

  function moneyCents(v) {
    var n = parseFloat(typeof v === 'string' ? v.replace(/[$,\s]/g, '') : v);
    return isFinite(n) ? Math.round(n * 100) : 0;
  }

  // One row's amount in cents: its total, else qty × rate (the editor's rule).
  function lineItemCents(it) {
    it = it || {};
    var amt = parseFloat(it.total != null ? it.total : it.amount);
    if (isFinite(amt)) return Math.round(amt * 100);
    var qty = parseFloat(it.qty != null ? it.qty : it.quantity) || 0;
    var rate = parseFloat(it.rate != null ? it.rate : it.unitPrice) || 0;
    return Math.round(qty * rate * 100);
  }
  function lineItemsCents(items) {
    return (Array.isArray(items) ? items : []).reduce(function (s, it) { return s + lineItemCents(it); }, 0);
  }

  // buildDocLineItems (customer-estimate-rows.js, R2-2-2 #2247) ends a
  // classic estimate's lines with derived footing rows — "Sales tax (r%)"
  // (code TAX) and "Rounding" / "Minimum job charge adjustment" (code ADJ) —
  // so a contract foots to the price. They are computed from the saved
  // subtotal/tax/grandTotal on every read, so they are never saved back as
  // priced lines, and the invoice (which prints tax from its Tax Rate (%) and
  // the rounding row below) prefills without them so tax is not counted twice.
  function isFootingRow(it) {
    return !!it && (it.code === 'TAX' || it.code === 'ADJ');
  }
  function withoutFootingRows(items) {
    return (Array.isArray(items) ? items : []).filter(function (it) { return !isFootingRow(it); });
  }

  // The money in a list of lines (qty, rate, amount per row) — rewording a
  // description is not a price change.
  function lineItemsMoneyKey(items) {
    return (Array.isArray(items) ? items : []).map(function (it) {
      it = it || {};
      var qty = parseFloat(it.qty != null ? it.qty : it.quantity);
      return (isFinite(qty) ? qty : '') + '|' + moneyCents(it.rate != null ? it.rate : it.unitPrice) + '|' + lineItemCents(it);
    }).join(';');
  }

  function estimateGrandCents(est) {
    return moneyCents(est && (est.grandTotal != null ? est.grandTotal : est.total));
  }

  // The quote's rounding step: the tenant's builder setting when the builder
  // is loaded, else the config's, else $25.
  function quoteRoundStepCents() {
    try {
      var EB = window.EstimateBuilderV2;
      var s = EB && typeof EB.loadSettings === 'function' ? EB.loadSettings() : null;
      var c = s ? Math.round(Number(s.roundTo) * 100) : 0;
      if (c > 0) return c;
    } catch (e) { /* fall through */ }
    var cfg = window.NBD_ESTIMATE_CONFIG;
    return (cfg && cfg.ROUND_TO_CENTS > 0) ? cfg.ROUND_TO_CENTS : 2500;
  }

  // The quote's rule on a new line sum: tax at the estimate's saved rate,
  // total UP to the next step, then the job minimum the estimate was floored
  // to (estimate-builder-v2.js resolveEstimate). The floor is only known when
  // the estimate was floored — its saved grandTotal is that floor.
  function quoteTotalsCents(est, subtotalCents) {
    var rate = Number(est && est.taxRate);
    if (!isFinite(rate) || rate < 0) rate = 0;
    var taxCents = Math.round(subtotalCents * rate);
    // A roof package priced by whole squares (minSqRule 2) is not rounded, nor is a low-slope roof billed that way.
    var rows = est && Array.isArray(est.rows) ? est.rows : [];
    var exact = rows.some(function (r) { return r && /^JT PKG-/.test(String(r.code)); }) ? est.minSqRule === 2
      : rows.some(function (r) { return r && r.wholeSq === true; });
    var step = exact ? 1 : quoteRoundStepCents();
    var totalCents = Math.ceil((subtotalCents + taxCents) / step) * step;   // UP to the next step (2026-12-20)
    var floorCents = 0;
    if (est && est.minJobApplied) {
      floorCents = est.minJobCharge != null && Number(est.minJobCharge) > 0
        ? moneyCents(est.minJobCharge) : estimateGrandCents(est);
    }
    var floored = floorCents > 0 && totalCents < floorCents;
    if (floored) totalCents = floorCents;
    return { subtotalCents: subtotalCents, taxCents: taxCents, totalCents: totalCents,
      minJobApplied: floored, floorCents: floorCents };
  }

  /**
   * The job's deposit plan from deposit-rule.js (2026-09-25): the contract
   * price the pre-flight prefills (computed.jobValue's own priority), the
   * estimate's mode + claim, the lead's deductible as fallback.
   * extra.total / extra.overrideAmount carry the form's Contract Price and a
   * rep-edited Deposit Amount. An extra.total that is PRESENT but blank (the
   * rep cleared the price) means no price — never a silent fall back to
   * lead.jobValue (review fix, 2026-09-25).
   */
  function depositPlanFor(ctx, extra) {
    var R = (typeof window !== 'undefined') && window.NBDDepositRule;
    if (!R) return null;
    ctx = ctx || {};
    extra = extra || {};
    var lead = ctx.lead || {};
    var est = ctx.estimate || {};
    var total = Object.prototype.hasOwnProperty.call(extra, 'total') && extra.total !== undefined
      ? extra.total
      : (_estPrice(est) > 0 ? _estPrice(est) : (lead.jobValue || 0)); // estimate first (review R4)
    // Cents here, so a "$9,000.00"-style value can't be read as no price.
    var opts = { totalCents: Math.max(0, _depCents(total) || 0), lead: lead };
    // The address as the form shows it now (Kentucky hold, 2026-09-27).
    if (state && state.values && state.values.address) opts.address = state.values.address;
    if (extra.overrideAmount != null && extra.overrideAmount !== '') opts.overrideAmount = extra.overrideAmount;
    return R.fromEstimate(est, opts);
  }

  /** Named computed values. */
  function computeValue(name, ctx, field) {
    var lead = ctx.lead || {};
    var est = ctx.estimate || {};
    switch (name) {
      case 'homeownerName':
        return ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim();
      case 'today':
        return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
      case 'todayISO':
        return _nbdTenantTodayYmd();
      case 'quoteLastDay': {
        // The quote's own last day (saved, or 30 days from the day it was made), or 30
        // days from today with no quote. Blank once it has passed, or when it is over a year away: the rep picks a new one.
        var _td = _nbdTenantTodayYmd();
        var _add = function (ymd) { return new Date(Date.parse(ymd + 'T00:00:00Z') + 30 * 86400000).toISOString().slice(0, 10); };
        var _made = estimateIssuedYmd(est);
        var _last = /^\d{4}-\d{2}-\d{2}$/.test(String(est.validThrough || '')) ? est.validThrough : (_made ? _add(_made) : '');
        return !_last ? _add(_td) : (_last >= _td && _last <= lastDayMax() ? _last : '');
      }
      case 'jobValue': {
        // The estimate being documented wins over lead.jobValue (review
        // R2-2-4, 2026-10-06): a revised estimate's contract prefilled the
        // lead's older number. lead.jobValue only when no estimate is selected
        // or it carries no price.
        var estPrice = Number(est.grandTotal || est.total || est.amount) || 0;
        return estPrice > 0 ? estPrice : (lead.jobValue || 0);
      }
      case 'invoiceTaxRatePct':
        return invoiceTaxRatePct(ctx.estimate);
      case 'invoiceNumber':
        return 'INV-' + new Date().getFullYear() + '-' + String(Date.now()).slice(-5);
      case 'receiptNumber':
        return 'RCT-' + new Date().getFullYear() + '-' + String(Date.now()).slice(-5);
      case 'depositAmount':
      case 'depositTerms':
      case 'depositPayment1':
      case 'depositPayment2':
        // deposit-rule.js (2026-09-25) — depositAmount was a flat
        // jobValue × 0.5, so a $555 repair's contract asked $277.50 and an
        // insurance job's asked half the claim instead of the deductible +
        // ACV payment. resolveDepositField normally answers these (it also
        // decides whether a saved figure still applies); this is the bare
        // rule for any other caller.
        return depositFieldDefault('computed.' + name,
          depositPlanFor(ctx, ('depositTotal' in ctx) ? { total: ctx.depositTotal } : {}));
      // Template library (2026-10-04) — each prefills from what the CRM
      // already knows, so nothing is retyped.
      case 'propertyState':
        // OH / KY from the same classifier the contract uses; '' otherwise.
        try {
          var _jx = window.NBDJurisdiction;
          var _st = _jx ? _jx.classify({ address: lead.address || '', zip: lead.zip || '', state: lead.state || '' }).state : '';
          return (_st === 'OH' || _st === 'KY') ? _st : '';
        } catch (e) { return ''; }
      case 'contractDate':
        // The Notice of Right to Cancel for the contract being signed NOW:
        // today. Never the lead's old contractSignedAt / contractFiledAt —
        // those belong to an earlier contract, and a notice dated from them
        // tells the homeowner the wrong last day to cancel (review R4 D8,
        // 2026-10-08). The one exception: a signing whose notice could not
        // be re-dated (lead.cancelPacketStale) — the replacement notice is
        // dated that signing day (cancelPacketSignedOn).
        if (lead.cancelPacketStale === true && /^\d{4}-\d{2}-\d{2}$/.test(String(lead.cancelPacketSignedOn || ''))) {
          return String(lead.cancelPacketSignedOn);
        }
        return toDateInput(new Date());
      case 'signedContractDate':
        // The change order's "Original Contract Date": only a date the CRM
        // actually holds — never today, which would misstate the contract.
        return toDateInput(lead.contractSignedAt || lead.contractFiledAt);
      case 'payerType':
        return (lead.insCarrier || lead.claimNumber) ? 'insurance' : 'homeowner';
      case 'shingleLine':
        // The shingle actually on the estimate; never the resolver's
        // no-estimate default.
        try {
          var _m = window.NBDDocGen && window.NBDDocGen.resolveDocManufacturer
            ? window.NBDDocGen.resolveDocManufacturer(manufacturerItems(est)) : null;
          return (_m && _m.manufacturerName && _m.manufacturerName !== _m.manufacturer + ' shingles') ? _m.manufacturerName : '';
        } catch (e) { return ''; }
      case 'dueDate':
        // The ONE invoice due-date rule (deposit-rule.js INVOICE_DUE_DAYS —
        // Jo 2026-10-05: 7 days everywhere). This said +30, so a generated
        // invoice disagreed with the CRM invoice and the Stripe invoice.
        var _drDue = window.NBDDepositRule;
        return toDateInput(new Date(_drDue ? _drDue.invoiceDueDateMs(Date.now()) : Date.now() + 7 * 86400000));
      case 'invoiceTerms':
        var _drTerms = window.NBDDepositRule;
        return (_drTerms ? _drTerms.netTermsText() : 'Net 7.') + ' Check, ACH, or credit card accepted.';
      case 'scopeItems':
        // Prefer lead.scopeOfWork as newline list, else estimate description
        var raw = lead.scopeOfWork || est.description || '';
        if (!raw) {
          return [
            'Remove existing roofing materials',
            'Install new architectural asphalt shingles',
            'Install premium underlayment & ice/water shield',
            'Install flashing & ridge vents',
            'Final cleanup & debris removal'
          ];
        }
        return raw.split(/\r?\n|•|;/).map(function (s) { return s.trim(); }).filter(Boolean);
      default:
        return field.default !== undefined ? field.default : '';
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 3: DOC SCHEMAS
  // ═══════════════════════════════════════════════════════════════
  //
  // Each schema describes the pre-flight form for one doc type.
  // Sections are rendered top-to-bottom. Fields inside sections are
  // rendered in order. Required fields float to the top automatically
  // in Hybrid mode.
  //
  // Schema shape:
  // {
  //   title:   'Proposal',
  //   subtitle:'Review before generating',
  //   sections: [
  //     { id, title, collapsed, fields: [
  //       { key, label, type, source, persist, required?, placeholder?,
  //         help?, options?, rows?, default? }
  //     ]}
  //   ]
  // }

  var CUSTOMER_SECTION = {
    id: 'customer',
    title: 'Customer',
    collapsed: false,
    fields: [
      { key: 'firstName',     label: 'First Name',     type: 'text',  source: 'lead.firstName',  persist: PERSIST.LEAD, required: true },
      { key: 'lastName',      label: 'Last Name',      type: 'text',  source: 'lead.lastName',   persist: PERSIST.LEAD, required: true },
      { key: 'address',       label: 'Property Address', type: 'text', source: 'lead.address',  persist: PERSIST.LEAD, required: true, placeholder: '123 Main St, Cincinnati, OH' },
      { key: 'phone',         label: 'Phone',          type: 'tel',   source: 'lead.phone',      persist: PERSIST.LEAD },
      { key: 'email',         label: 'Email',          type: 'email', source: 'lead.email',      persist: PERSIST.LEAD }
    ]
  };

  var COMPANY_SECTION_FIELDS = [
    { key: 'companyName',    label: 'Company Name',  type: 'text',  source: 'literal:No Big Deal Home Solutions', persist: PERSIST.DOCUMENT },
    { key: 'companyPhone',   label: 'Company Phone', type: 'tel',   source: 'literal:(859) 420-7382',            persist: PERSIST.DOCUMENT },
    { key: 'companyEmail',   label: 'Company Email', type: 'email', source: 'literal:info@nobigdealwithjoedeal.com', persist: PERSIST.DOCUMENT }
  ];

  // Jo, 2026-10-06 (final): each package carries a WRITTEN labor warranty —
  // Economy 1, Good/Standard 5, Better/Preferred 10, Best/Elite 20 years
  // (estimate-config.js TIER_LABOR_YEARS; Beyond = Elite's 20) —
  // plus the NBD Pledge (a promise, never a "lifetime warranty").
  // Five tiers (Jo, 2026-10-02): Economy is a 1-YEAR labor warranty + the
  // shingle maker's standard limited warranty, NO system warranty; Beyond is
  // Best's terms + TAMKO's HailGuard hail warranty.
  var WARRANTY_TIER_OPTIONS = [
    { value: 'economy', label: 'Economy — 1-Year Labor + Mfr Standard Limited (no system warranty)' },
    { value: 'good',   label: 'Good — 5-Year Labor + Mfr per package' },
    { value: 'better', label: 'Better — 10-Year Labor + Mfr per package (transferable)' },
    { value: 'best',   label: 'Best — 20-Year Labor + Mfr per package (fully transferable + inspection)' },
    { value: 'beyond', label: 'Beyond — 20-Year Labor + TAMKO HailGuard hail warranty (fully transferable + inspection)' }
  ];

  // The tier's workmanship sentence: estimate-config.js tierWarrantyText when
  // loaded (it isn't on customer.html), else this copy of it. An unknown tier
  // gets a plain "per your package" sentence with no transfer/inspection perks.
  function tierWarrantySentence(tier) {
    var cfg = (typeof window !== 'undefined') ? window.NBD_ESTIMATE_CONFIG : null;
    if (cfg && typeof cfg.tierWarrantyText === 'function') return cfg.tierWarrantyText(tier);
    return ({
      economy: '1-year written workmanship (labor) warranty; does not transfer on sale of property; the shingle manufacturer\'s standard limited warranty applies; no system warranty.',
      good:    '5-year written workmanship (labor) warranty; does not transfer on sale of property; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      better:  '10-year written workmanship (labor) warranty; transferable to one subsequent owner within 30 days of sale; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      best:    '20-year written workmanship (labor) warranty; fully transferable — follows the property through all subsequent owners; annual courtesy inspection included; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      beyond:  '20-year written workmanship (labor) warranty; fully transferable — follows the property through all subsequent owners; annual courtesy inspection included; plus TAMKO\'s HailGuard hail warranty on the shingles (manufacturer terms apply).'
    })[tier] || 'Written workmanship (labor) warranty per your package — see your estimate.';
  }
  // A roof that is not GAF shingles (tenant-rules.js) drops the System Plus part.
  function roofTakesSystemPlus(est) {
    var TR = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
    return !(TR && typeof TR.gafSystemPlusFits === 'function') || TR.gafSystemPlusFits(manufacturerItems(est));
  }
  function warrantyForRoof(sentence, est) {
    return roofTakesSystemPlus(est) ? sentence : window.NBDTenantRules.withoutSystemPlus(sentence);
  }

  var DOC_SCHEMAS = {

    // ── 1. PROPOSAL ─────────────────────────────────────────────
    proposal: {
      title: 'Proposal / Estimate',
      subtitle: 'Confirm the details before generating the proposal PDF.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'project', title: 'Project', collapsed: false,
          fields: [
            { key: 'date', label: 'Proposal Date', type: 'date', source: 'computed.todayISO', persist: PERSIST.DOCUMENT, required: true },
            { key: 'validThrough', label: 'Good through', type: 'date', source: 'computed.quoteLastDay', persist: PERSIST.EPHEMERAL, required: true, yearMax: true,
              help: 'The last day of this price. It prints on the proposal, and a signing link for it ends the same day. A year from now at most. Blank means the quote\'s last day has passed or is over a year away, so pick a new one.' },
            { key: 'projectDescription', label: 'Project Description', type: 'textarea', rows: 3, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD,
              placeholder: 'Complete roof replacement including removal of existing materials, installation of new architectural shingles, flashing, underlayment, and cleanup.' },
            { key: 'scopeItems', label: 'Scope of Work (bullet list)', type: 'scope-list',
              source: 'computed.scopeItems', persist: PERSIST.DOCUMENT,
              help: 'Bullet points that appear under "Scope of Work" in the proposal.' }
          ]
        },
        {
          id: 'pricing', title: 'Pricing & Line Items', collapsed: false,
          fields: [
            { key: 'lineItems', label: 'Line Items', type: 'line-items',
              source: 'estimate.lineItems', persist: PERSIST.DOCUMENT, required: true,
              help: 'Pulled from the current estimate. Override to edit just this proposal, or Save to estimate to update the source.' },
            { key: 'totalPrice', label: 'Total Price', type: 'currency',
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT, required: true }
          ]
        },
        {
          id: 'warranty', title: 'Warranty', collapsed: true,
          fields: [
            { key: 'warrantyTier', label: 'Warranty Tier', type: 'warranty-tier',
              // 2026-09-17: was source:'lead.warrantyTier' — a field nothing
              // in this codebase ever writes (repo-wide grep for
              // `warrantyTier =` returns zero hits), so it silently fell
              // through to the 'better' literal below on every document,
              // regardless of the tier the estimate was actually priced and
              // sold at. estimate.tier is the real, rep-chosen field the
              // estimate builder maintains (estimate-v2-ui.js) — read that
              // instead, same as every other estimate-derived field on this
              // schema (see PERSIST.DOCUMENT below: a value read from the
              // estimate has no "customer record" to update back).
              source: 'estimate.tier', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'photos', title: 'Site Photos', collapsed: true,
          fields: [
            { key: 'photos', label: 'Photos to include', type: 'photo-selector',
              source: 'photos', persist: PERSIST.DOCUMENT,
              help: 'Select which photos appear in the proposal. At least 2 recommended.' }
          ]
        },
        {
          id: 'terms', title: 'Terms & Notes', collapsed: true,
          fields: [
            { key: 'termsNote', label: 'Custom note to homeowner', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'Optional note that appears above standard terms.' }
          ]
        }
      ]
    },

    // ── 2. CONTRACT ─────────────────────────────────────────────
    contract: {
      title: 'Roofing Contract',
      subtitle: 'Final review before the contract is generated.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'project', title: 'Project', collapsed: false,
          fields: [
            { key: 'projectDescription', label: 'Description of Work', type: 'textarea', rows: 3, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'lineItems', label: 'Line Items', type: 'line-items',
              source: 'estimate.lineItems', persist: PERSIST.DOCUMENT, required: true },
            { key: 'totalPrice', label: 'Contract Price', type: 'currency',
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT, required: true }
          ]
        },
        {
          id: 'warranty', title: 'Warranty', collapsed: false,
          fields: [
            { key: 'warrantyTier', label: 'Warranty Tier', type: 'warranty-tier',
              // 2026-09-17: see the proposal schema's identical comment above
              // — was sourced from a lead field nothing ever writes.
              source: 'estimate.tier', persist: PERSIST.DOCUMENT, required: true }
          ]
        },
        {
          id: 'payment', title: 'Payment & Schedule', collapsed: false,
          fields: [
            // Deposit rule (2026-09-25): both prefill from deposit-rule.js —
            // cash $2,000 or less no deposit, over it 50%, Ohio insurance the
            // agreement's schedule. A Deposit Amount the rep edits is
            // a rep override: the contract's schedule honors it (never below
            // an insurance deductible). Were "Typically 50%" + a 50% literal.
            // Both follow the Contract Price until edited, and save only when
            // edited (resolveDepositField, review fix 2026-09-25).
            { key: 'depositAmount', label: 'Deposit Amount', type: 'currency',
              source: 'computed.depositAmount', persist: PERSIST.DOCUMENT, required: true,
              help: 'Set by the deposit rule and follows the Contract Price. Edit it to override — an override is labelled below and kept only for this price and claim.' },
            { key: 'paymentSchedule', label: 'Payment Schedule / Terms', type: 'textarea', rows: 2,
              source: 'computed.depositTerms',
              persist: PERSIST.DOCUMENT },
            { key: 'startDate', label: 'Start Date', type: 'date',
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT, required: true },
            { key: 'estimatedCompletion', label: 'Estimated Completion', type: 'text',
              source: 'literal:5-7 business days', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'signatures', title: 'Signatures & Authorization', collapsed: true,
          fields: [
            { key: 'authorizedBy', label: 'Authorized by (contractor rep)', type: 'text',
              source: 'literal:Joe Deal', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 3. WORK AUTHORIZATION ───────────────────────────────────
    work_authorization: {
      title: 'Work Authorization',
      subtitle: 'Authorization form for starting work on-site.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'scope', title: 'Scope', collapsed: false,
          fields: [
            { key: 'projectAddress', label: 'Project Address', type: 'text',
              source: 'lead.address', persist: PERSIST.LEAD, required: true },
            { key: 'scopeOfWork', label: 'Scope of Work', type: 'textarea', rows: 4, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'authorizedBy', label: 'Authorized By', type: 'text', required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Homeowner name' },
            { key: 'authDate', label: 'Authorization Date', type: 'date',
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT, required: true },
            { key: 'startDate', label: 'Authorized Start Date', type: 'date',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'emergencyContact', label: 'Emergency Contact', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Name & phone' },
            { key: 'accessInstructions', label: 'Property Access Instructions', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Gate code, dogs, parking, etc.' }
          ]
        }
      ]
    },

    // ── 4. SCOPE OF WORK ────────────────────────────────────────
    scope_of_work: {
      title: 'Scope of Work',
      subtitle: 'Detailed scope document.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'scope', title: 'Scope', collapsed: false,
          fields: [
            { key: 'projectScope', label: 'Project Scope Summary', type: 'textarea', rows: 3, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'scopeItems', label: 'Scope Bullets', type: 'scope-list',
              source: 'computed.scopeItems', persist: PERSIST.DOCUMENT },
            { key: 'materials', label: 'Materials', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'e.g., GAF Timberline HDZ architectural shingles, ice & water shield, synthetic underlayment' },
            { key: 'labor', label: 'Labor Notes', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'Crew size, safety protocols, supervisor' },
            { key: 'timeline', label: 'Timeline', type: 'text',
              source: 'literal:5-7 business days', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 5. INSPECTION REPORT (HOMEOWNER) ────────────────────────
    inspectionHomeowner: {
      title: 'Roof Condition Report',
      subtitle: 'Condition report for the homeowner.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'property', title: 'Property Details', collapsed: false,
          fields: [
            { key: 'inspectionDate', label: 'Inspection Date', type: 'date',
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT, required: true },
            { key: 'inspectorName', label: 'Checked by', type: 'text',
              source: 'literal:Joe Deal', persist: PERSIST.DOCUMENT, required: true },
            { key: 'roofAge', label: 'Roof Age (years)', type: 'number',
              source: 'lead.roofAge', persist: PERSIST.LEAD },
            { key: 'roofType', label: 'Roof Type', type: 'text',
              source: 'lead.roofType', persist: PERSIST.LEAD, placeholder: 'e.g., 3-tab, architectural' },
            { key: 'squareFootage', label: 'Square Footage', type: 'number',
              source: 'lead.squareFootage', persist: PERSIST.LEAD }
          ]
        },
        {
          id: 'condition', title: 'Roof Condition Notes', collapsed: false,
          fields: [
            { key: 'overallDescription', label: 'Overall Assessment', type: 'textarea', rows: 3, required: true,
              source: 'literal:',
              persist: PERSIST.DOCUMENT },
            { key: 'roofCondition', label: 'Roof Notes', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'gutterCondition', label: 'Gutter Notes', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'photos', title: 'Inspection Photos', collapsed: false,
          fields: [
            { key: 'photos', label: 'Photos to include', type: 'photo-selector',
              source: 'photos', persist: PERSIST.DOCUMENT, required: true }
          ]
        },
        {
          id: 'recommendations', title: 'Recommendations', collapsed: true,
          fields: [
            { key: 'recommendationsNote', label: 'Recommendations Summary', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'Summary of recommended repairs or replacement.' }
          ]
        }
      ]
    },

    // ── 6. INSPECTION REPORT (INSURANCE) ────────────────────────
    inspectionInsurance: {
      title: 'Roof Condition Report (Insurance)',
      subtitle: 'Report for insurance adjuster.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'claim', title: 'Claim Info', collapsed: false,
          fields: [
            { key: 'insCarrier', label: 'Insurance Carrier', type: 'text', required: true,
              source: 'lead.insCarrier', persist: PERSIST.LEAD, placeholder: 'e.g., State Farm' },
            { key: 'claimNumber', label: 'Claim Number', type: 'text', required: true,
              source: 'lead.claimNumber', persist: PERSIST.LEAD },
            { key: 'policyNumber', label: 'Policy Number', type: 'text',
              source: 'lead.policyNumber', persist: PERSIST.LEAD },
            { key: 'dateOfLoss', label: 'Date of Loss', type: 'date', required: true,
              source: 'lead.dateOfLoss', persist: PERSIST.LEAD },
            { key: 'damageType', label: 'Damage Type', type: 'select', required: true,
              source: 'lead.damageType', persist: PERSIST.LEAD,
              options: [
                { value: 'Wind', label: 'Wind' },
                { value: 'Hail', label: 'Hail' },
                { value: 'Wind & Hail', label: 'Wind & Hail' },
                { value: 'Fallen Tree', label: 'Fallen Tree' },
                { value: 'Ice Dam', label: 'Ice Dam' },
                { value: 'Other', label: 'Other' }
              ] }
          ]
        },
        {
          id: 'property', title: 'Property & Inspection', collapsed: false,
          fields: [
            { key: 'inspectionDate', label: 'Inspection Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'inspectorName', label: 'Checked by', type: 'text', required: true,
              source: 'literal:Joe Deal', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'damage', title: 'Damage & Scope', collapsed: false,
          fields: [
            { key: 'damageNotes', label: 'Damage Description', type: 'textarea', rows: 3, required: true,
              source: 'literal:',
              persist: PERSIST.DOCUMENT },
            { key: 'scopeItems', label: 'Scope of Restoration', type: 'scope-list',
              source: 'computed.scopeItems', persist: PERSIST.DOCUMENT },
            { key: 'estimatedRepairCost', label: 'Estimated Repair Cost', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'photos', title: 'Photo Evidence', collapsed: false,
          fields: [
            { key: 'photos', label: 'Photos to include', type: 'photo-selector',
              source: 'photos', persist: PERSIST.DOCUMENT, required: true,
              help: 'Select damage photos for the adjuster.' }
          ]
        }
      ]
    },

    // ── 7. SUPPLEMENT REQUEST ───────────────────────────────────
    supplement_request: {
      title: 'Supplement Request',
      subtitle: 'Additional scope items for the insurance carrier.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'claim', title: 'Claim Info', collapsed: false,
          fields: [
            { key: 'insCarrier', label: 'Carrier', type: 'text', required: true,
              source: 'lead.insCarrier', persist: PERSIST.LEAD },
            { key: 'claimNumber', label: 'Claim Number', type: 'text', required: true,
              source: 'lead.claimNumber', persist: PERSIST.LEAD },
            { key: 'policyNumber', label: 'Policy Number', type: 'text',
              source: 'lead.policyNumber', persist: PERSIST.LEAD },
            { key: 'dateOfLoss', label: 'Date of Loss', type: 'date',
              source: 'lead.dateOfLoss', persist: PERSIST.LEAD }
          ]
        },
        {
          id: 'scope', title: 'Supplement Scope', collapsed: false,
          fields: [
            { key: 'originalApproved', label: 'Original Approved Amount', type: 'currency',
              source: 'literal:', persist: PERSIST.DOCUMENT,
              help: 'The carrier-approved amount before this supplement (drives the New Project Total).' },
            { key: 'originalScope', label: 'Original Approved Scope', type: 'textarea', rows: 3,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'supplementItems', label: 'Supplement Line Items', type: 'line-items',
              source: 'estimate.lineItems', persist: PERSIST.DOCUMENT, required: true,
              help: 'Items being added to the claim.' },
            { key: 'justification', label: 'Justification', type: 'textarea', rows: 4, required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'Why are these items needed? Reference code, manufacturer spec, photos, etc.' }
          ]
        },
        {
          id: 'docs', title: 'Supporting Documentation Included', collapsed: false,
          fields: [
            { key: 'docPhotos', label: 'Photographs of additional damage', type: 'checkbox', checkboxLabel: 'Attached',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'docRevisedScope', label: 'Revised scope of work', type: 'checkbox', checkboxLabel: 'Attached',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'docManufacturerSpecs', label: 'Manufacturer specifications', type: 'checkbox', checkboxLabel: 'Attached',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'docCodeCompliance', label: 'Code compliance documentation', type: 'checkbox', checkboxLabel: 'Attached',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'docThirdParty', label: 'Third-party assessment', type: 'checkbox', checkboxLabel: 'Attached',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'photos', title: 'Photo Evidence', collapsed: false,
          fields: [
            { key: 'photos', label: 'Photos to include', type: 'photo-selector',
              source: 'literal:', persist: PERSIST.DOCUMENT,
              help: 'Optional: pick photos of the additional damage. With none picked, the section is left out.' }
          ]
        }
      ]
    },

    // ── 8. WARRANTY CERTIFICATE ─────────────────────────────────
    warranty_certificate: {
      title: 'Warranty Certificate',
      subtitle: 'Official warranty document for completed work.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'warranty', title: 'Warranty Details', collapsed: false,
          fields: [
            { key: 'installDate', label: 'Install Completion Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'warrantyTier', label: 'Warranty Tier', type: 'warranty-tier', required: true,
              // 2026-09-17: see the proposal schema's identical comment
              // (§ warranty section above) — was sourced from a lead field
              // nothing ever writes.
              source: 'estimate.tier', persist: PERSIST.DOCUMENT },
            { key: 'coverageDetails', label: 'Coverage Details', type: 'textarea', rows: 3,
              source: 'literal:Workmanship warranty as shown above. Manufacturer warranties per shingle product datasheet.',
              persist: PERSIST.DOCUMENT },
            { key: 'transferable', label: 'Transferable to next owner?', type: 'checkbox',
              source: 'literal:false', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 9. CERTIFICATE OF COMPLETION ────────────────────────────
    certificate_of_completion: {
      title: 'Certificate of Completion',
      subtitle: 'Proof that the job is complete and signed off.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'completion', title: 'Completion Details', collapsed: false,
          fields: [
            { key: 'completionDate', label: 'Completion Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'scopeCompleted', label: 'Scope Completed', type: 'textarea', rows: 3, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'qualitySignoff', label: 'Quality Sign-off Note', type: 'textarea', rows: 2,
              source: 'literal:Work completed to specification. Final walkthrough passed.',
              persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'checklist', title: 'Completion Checklist', collapsed: false,
          fields: [
            { key: 'chkMaterials', label: 'All materials installed per manufacturer specifications', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkFlashing', label: 'Flashing and waterproofing completed at all penetrations', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkVentilation', label: 'Ventilation system installed and verified', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkCleanup', label: 'Property cleaned and all debris removed', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkNailSweep', label: 'Magnetic nail sweep of entire property completed', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkQualityInspection', label: 'Final quality inspection completed by crew lead', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'chkWalkthrough', label: 'Homeowner walkthrough and approval obtained', type: 'checkbox', checkboxLabel: 'Done',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'photos', title: 'Before & After Photos', collapsed: false,
          fields: [
            { key: 'beforePhotos', label: 'Before Photos', type: 'photo-selector',
              source: 'photos.before', persist: PERSIST.DOCUMENT, required: true },
            { key: 'afterPhotos', label: 'After Photos', type: 'photo-selector',
              source: 'photos.after', persist: PERSIST.DOCUMENT, required: true }
          ]
        }
      ]
    },

    // ── 10. INVOICE ─────────────────────────────────────────────
    invoice: {
      title: 'Invoice',
      subtitle: 'Review invoice line items and totals.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'invoice', title: 'Invoice Info', collapsed: false,
          fields: [
            { key: 'invoiceNumber', label: 'Invoice Number', type: 'text', required: true,
              source: 'computed.invoiceNumber', persist: PERSIST.DOCUMENT },
            { key: 'invoiceDate', label: 'Invoice Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'dueDate', label: 'Due Date', type: 'date', required: true,
              source: 'computed.dueDate', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'items', title: 'Line Items & Totals', collapsed: false,
          fields: [
            { key: 'lineItems', label: 'Line Items', type: 'line-items', required: true,
              source: 'estimate.invoiceLineItems', persist: PERSIST.DOCUMENT },
            { key: 'subtotal', label: 'Subtotal', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT },
            // A PERCENT (7 = 7%), prefilled from the estimate's saved decimal
            // taxRate. hydrateDerivedFields hands the renderers taxRate =
            // this / 100. It was `taxRate`, defaulted to 0 and read as a
            // decimal, so a $525 job invoiced $480 and typing 7 billed 700%
            // tax (2026-10-05). New key on purpose: a `taxRate` saved under
            // the old meaning is never reloaded as a percent.
            { key: 'taxRatePct', label: 'Tax Rate (%)', type: 'number',
              source: 'computed.invoiceTaxRatePct', persist: PERSIST.DOCUMENT },
            { key: 'totalPrice', label: 'Total Due', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'terms', title: 'Payment Terms', collapsed: true,
          fields: [
            { key: 'paymentTerms', label: 'Payment Terms', type: 'textarea', rows: 2,
              source: 'computed.invoiceTerms',
              persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 10b. RECEIPT ────────────────────────────────────────────
    //
    // The closing document for a job that has been paid. Kept separate from
    // the invoice on purpose: handing someone who has already paid a document
    // headed INVOICE, with payment terms and a late-fee clause, reads as
    // another bill.
    //
    // `paidInFull` is an explicit checkbox rather than something inferred.
    // Contract Total is optional — when it is left blank the receipt states
    // only what was received and shows no balance line, because a balance we
    // were not told is a balance we must not assert.
    receipt: {
      title: 'Receipt',
      subtitle: 'Proof of payment for a job that has been paid.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'payment', title: 'Payment', collapsed: false,
          fields: [
            { key: 'receiptNumber', label: 'Receipt Number', type: 'text', required: true,
              source: 'computed.receiptNumber', persist: PERSIST.DOCUMENT },
            { key: 'paymentDate', label: 'Date Paid', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'amountPaid', label: 'Amount Received', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT },
            { key: 'paymentMethod', label: 'Payment Method', type: 'select', required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              options: [
                { value: '', label: 'Select…' },
                { value: 'PayPal', label: 'PayPal' },
                { value: 'Venmo', label: 'Venmo' },
                { value: 'Zelle', label: 'Zelle' },
                { value: 'Check', label: 'Check' },
                { value: 'Cash', label: 'Cash' },
                { value: 'Credit Card', label: 'Credit Card' },
                { value: 'Bank Transfer / ACH', label: 'Bank Transfer / ACH' },
                { value: 'Financing', label: 'Financing' }
              ] },
            { key: 'paymentReference', label: 'Reference (check no. / transaction ID)', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'optional' },
            { key: 'paidInFull', label: 'This settles the job in full', type: 'checkbox',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'work', title: 'What This Covers', collapsed: false,
          fields: [
            { key: 'workPerformed', label: 'Work Performed', type: 'textarea', rows: 3, required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'What the customer paid for, in their words as much as yours.' },
            { key: 'lineItems', label: 'Line Items (optional)', type: 'line-items',
              source: 'estimate.lineItems', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'balance', title: 'Balance (optional)', collapsed: true,
          fields: [
            // GBB audit follow-up, 2026-09-09: was 'literal:' (always blank),
            // so a receipt's own balance math started from a number the rep
            // had to remember and retype rather than the same contract/
            // estimate total already on file — the one figure most likely to
            // silently drift from what the customer actually signed for.
            // Pre-fill from the same computed.jobValue every other doc type
            // reads (proposal/contract/invoice above); still editable/
            // clearable — clearing it back out still omits the section.
            { key: 'contractTotal', label: 'Contract Total', type: 'currency',
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT,
              placeholder: 'leave blank to omit the balance section entirely' },
            { key: 'priorPayments', label: 'Previous Payments', type: 'currency',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 11. CHANGE ORDER ────────────────────────────────────────
    change_order: {
      title: 'Change Order',
      subtitle: 'Modification to an existing contract.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'original', title: 'Original Contract', collapsed: false,
          fields: [
            { key: 'originalContractNumber', label: 'Original Contract #', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'e.g., CON-2026-001' },
            { key: 'originalContractDate', label: 'Original Contract Date', type: 'date',
              source: 'computed.signedContractDate', persist: PERSIST.DOCUMENT },
            { key: 'changeOrderNumber', label: 'Change Order #', type: 'text',
              source: 'literal:CO-001', persist: PERSIST.DOCUMENT },
            { key: 'originalTotal', label: 'Original Total', type: 'currency',
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'changes', title: 'Changes', collapsed: false,
          fields: [
            { key: 'changeDescription', label: 'Description of Changes', type: 'textarea', rows: 4, required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'What is being added, removed, or changed and why.' },
            { key: 'changeAmount', label: 'Change Amount (+/-)', type: 'currency', required: true,
              source: 'literal:0', persist: PERSIST.DOCUMENT,
              help: 'Positive for additions, negative for credits.' },
            // 2026-10-04: was required with a literal 0 default, and the
            // renderer trusted it — a rep who filled in only the change
            // amount printed "New Total $0.00" on a signed change order.
            { key: 'newTotal', label: 'New Contract Total', type: 'currency',
              source: 'literal:', persist: PERSIST.EPHEMERAL,
              help: 'Leave blank to compute it: original total + change amount.' }
          ]
        },
        {
          id: 'schedule', title: 'Effect on Schedule', collapsed: false,
          fields: [
            { key: 'scheduleDays', label: 'Working days added (+) or saved (−)', type: 'number',
              source: 'literal:', persist: PERSIST.EPHEMERAL, placeholder: '0' },
            { key: 'newCompletionDate', label: 'New estimated completion', type: 'date',
              source: 'literal:', persist: PERSIST.EPHEMERAL },
            { key: 'scheduleImpact', label: 'Schedule note', type: 'textarea', rows: 2,
              source: 'literal:No change to estimated completion date.', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 11b. LIEN WAIVER (template library, 2026-10-04) ─────────
    // One document, four kinds x two states. The waiver is the contractor's,
    // so the contractor signs; a mortgage company usually wants it before it
    // endorses an insurance check.
    lien_waiver: {
      title: 'Lien Waiver',
      subtitle: 'Gives up the contractor’s lien rights for one payment.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'waiver', title: 'Waiver', collapsed: false,
          fields: [
            { key: 'waiverKind', label: 'Kind of waiver', type: 'select', required: true,
              source: 'literal:conditional_progress', persist: PERSIST.EPHEMERAL,
              options: [
                { value: 'conditional_progress',   label: 'Conditional — progress payment (before the check clears)' },
                { value: 'unconditional_progress', label: 'Unconditional — progress payment (money received)' },
                { value: 'conditional_final',      label: 'Conditional — final payment (before the check clears)' },
                { value: 'unconditional_final',    label: 'Unconditional — final payment (money received)' }
              ],
              help: 'Conditional until the money has cleared. Unconditional only after it has.' },
            { key: 'waiverState', label: 'Property state', type: 'select', required: true,
              source: 'computed.propertyState', persist: PERSIST.EPHEMERAL,
              options: [{ value: 'OH', label: 'Ohio' }, { value: 'KY', label: 'Kentucky' }] },
            { key: 'amount', label: 'Payment amount', type: 'currency', required: true,
              source: 'literal:', persist: PERSIST.EPHEMERAL },
            { key: 'throughDate', label: 'Work covered through (progress waivers)', type: 'date',
              source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
            { key: 'checkNumber', label: 'Check / payment reference no.', type: 'text',
              source: 'literal:', persist: PERSIST.EPHEMERAL }
          ]
        },
        {
          id: 'payer', title: 'Who Is Paying', collapsed: false,
          fields: [
            { key: 'payerType', label: 'Paid by', type: 'select', required: true,
              source: 'computed.payerType', persist: PERSIST.EPHEMERAL,
              options: [
                { value: 'homeowner', label: 'Homeowner' },
                { value: 'insurance', label: 'Insurance company (check to the owner)' },
                { value: 'mortgage',  label: 'Mortgage company' }
              ] },
            { key: 'insCarrier', label: 'Insurance company', type: 'text',
              source: 'lead.insCarrier', persist: PERSIST.LEAD },
            { key: 'claimNumber', label: 'Owner’s claim number', type: 'text',
              source: 'lead.claimNumber', persist: PERSIST.LEAD },
            { key: 'mortgageCompany', label: 'Mortgage company', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'loanNumber', label: 'Mortgage loan no.', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'extra', title: 'Exceptions & Notary', collapsed: true,
          fields: [
            { key: 'exceptions', label: 'Amounts NOT waived', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.EPHEMERAL, placeholder: 'Leave blank for none.' },
            { key: 'includeNotary', label: 'Add a notary block', type: 'checkbox',
              source: 'literal:false', persist: PERSIST.DOCUMENT,
              help: 'Some mortgage companies ask for a notarized waiver.' }
          ]
        }
      ]
    },

    // ── 11c. RIGHT TO CANCEL (template library, 2026-10-04) ─────
    right_to_cancel: {
      title: 'Notice of Right to Cancel',
      subtitle: 'The 3-business-day cancellation notice for a contract signed at the home.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'contract', title: 'Contract', collapsed: false,
          fields: [
            { key: 'contractDate', label: 'Contract date', type: 'date', required: true,
              source: 'computed.contractDate', persist: PERSIST.EPHEMERAL,
              help: 'The day the homeowner signed. The cancel deadline is counted from it.' }
          ]
        }
      ]
    },

    // ── 11d. MATERIAL & COLOR SELECTION (template library) ──────
    material_selection: {
      title: 'Material & Color Selection',
      subtitle: 'Homeowner signs off on materials and colors before ordering.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'roof', title: 'Roof', collapsed: false,
          fields: [
            { key: 'shingleLine', label: 'Shingle line', type: 'text',
              source: 'computed.shingleLine', persist: PERSIST.DOCUMENT, placeholder: 'e.g., TAMKO Titan XT' },
            { key: 'shingleColor', label: 'Shingle color', type: 'text', required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'underlayment', label: 'Underlayment', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'dripEdge', label: 'Drip edge (style / color)', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'ventilation', label: 'Roof vents', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'e.g., ridge vent' }
          ]
        },
        {
          id: 'gutters', title: 'Gutters', collapsed: false,
          fields: [
            { key: 'gutters', label: 'Gutters (size / style)', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'e.g., 6" K-style seamless' },
            { key: 'gutterColor', label: 'Gutter color', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'gutterGuards', label: 'Gutter guards', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT }
          ]
        },
        {
          id: 'other', title: 'Other', collapsed: true,
          fields: [
            { key: 'otherSelections', label: 'Other selections', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'selectionNotes', label: 'Notes', type: 'textarea', rows: 2,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'warrantyTier', label: 'Package', type: 'warranty-tier',
              source: 'estimate.tier', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 11e. GOOD-BETTER-BEST OPTIONS (template library) ────────
    // The per-tier prices come from the estimate itself (hydrateDerivedFields),
    // never from a field the rep retypes.
    proposal_options: {
      title: 'Roof System Options',
      subtitle: 'One page comparing every priced package on the estimate.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'options', title: 'Options', collapsed: false,
          fields: [
            { key: 'date', label: 'Date', type: 'date', source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
            { key: 'projectDescription', label: 'Scope (same for every option)', type: 'textarea', rows: 3,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD }
          ]
        }
      ]
    },

    // ── 11f. INSURANCE JOB: SCOPE & NEXT STEPS (template library) ─
    insurance_next_steps: {
      title: 'Insurance Job: Scope & Next Steps',
      subtitle: 'Homeowner letter: who does what on an insurance job.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'scope', title: 'Scope', collapsed: false,
          fields: [
            { key: 'scopeOfWork', label: 'What we found and recommend', type: 'textarea', rows: 4,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'insCarrier', label: 'Homeowner’s insurance company', type: 'text',
              source: 'lead.insCarrier', persist: PERSIST.LEAD },
            { key: 'claimNumber', label: 'Homeowner’s claim number', type: 'text',
              source: 'lead.claimNumber', persist: PERSIST.LEAD },
            { key: 'dateOfLoss', label: 'Date of loss', type: 'date',
              source: 'lead.dateOfLoss', persist: PERSIST.LEAD }
          ]
        }
      ]
    },

    // ── 12. BEFORE & AFTER REPORT ───────────────────────────────
    before_after_report: {
      title: 'Before & After Report',
      subtitle: 'Visual comparison of the project.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'project', title: 'Project', collapsed: false,
          fields: [
            { key: 'projectType', label: 'Project Type', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'e.g. Roof Replacement, Siding, Gutters' },
            { key: 'projectDescription', label: 'Project Description', type: 'textarea', rows: 2, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'duration', label: 'Project Duration', type: 'text',
              source: 'literal:5 business days', persist: PERSIST.DOCUMENT },
            { key: 'highlights', label: 'Project Highlights', type: 'textarea', rows: 4,
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'One highlight per line (leave blank to omit the section)' }
          ]
        },
        {
          id: 'photos', title: 'Photo Selection', collapsed: false,
          fields: [
            { key: 'beforePhotos', label: 'Before Photos', type: 'photo-selector', required: true,
              source: 'photos.before', persist: PERSIST.DOCUMENT },
            { key: 'afterPhotos', label: 'After Photos', type: 'photo-selector', required: true,
              source: 'photos.after', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 13. FINANCING OPTIONS ───────────────────────────────────
    financing_options: {
      title: 'Financing Options',
      subtitle: 'Payment plan options for the customer.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'financing', title: 'Financing', collapsed: false,
          fields: [
            { key: 'jobTotal', label: 'Job Total', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT },
            { key: 'term12', label: '12-month payment', type: 'currency',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Monthly payment' },
            { key: 'term24', label: '24-month payment', type: 'currency',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'term60', label: '60-month payment', type: 'currency',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'interestRate', label: 'Interest Rate', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Varies by credit (Acorn Finance)' },
            { key: 'applicationLink', label: 'Application Link', type: 'text',
              source: 'literal:nobigdealwithjoedeal.com/financing', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 14. COMPANY INTRO ───────────────────────────────────────
    company_intro: {
      title: 'Company Introduction',
      subtitle: 'About-us handout for new leads.',
      sections: [
        {
          id: 'company', title: 'Company Info', collapsed: false,
          fields: COMPANY_SECTION_FIELDS.concat([
            { key: 'serviceArea', label: 'Service Area', type: 'text',
              source: 'literal:Greater Cincinnati & Northern Kentucky', persist: PERSIST.DOCUMENT },
            { key: 'services', label: 'Services Offered', type: 'textarea', rows: 2,
              source: 'literal:Roofing, Siding, Gutters, Windows, Roof Checks', persist: PERSIST.DOCUMENT }
          ])
        },
        {
          id: 'social', title: 'Social Proof', collapsed: true,
          fields: [
            { key: 'testimonialsNote', label: 'Featured Testimonial', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'Optional featured testimonial to include.' }
          ]
        }
      ]
    },

    // ── 15. REFERRAL CARD ───────────────────────────────────────
    referral_card: {
      title: 'Referral Card',
      subtitle: 'Give the homeowner a card to share.',
      sections: [
        {
          id: 'customer', title: 'Customer', collapsed: false,
          fields: [
            { key: 'firstName', label: 'First Name', type: 'text', required: true,
              source: 'lead.firstName', persist: PERSIST.LEAD },
            { key: 'lastName',  label: 'Last Name',  type: 'text', required: true,
              source: 'lead.lastName',  persist: PERSIST.LEAD }
          ]
        },
        {
          id: 'referral', title: 'Referral Details', collapsed: false,
          fields: [
            { key: 'referralCode', label: 'Referral Code', type: 'text', required: true,
              source: 'lead.referralCode', persist: PERSIST.LEAD, placeholder: 'Auto-generated or custom' },
            { key: 'bonusAmount', label: 'Referral Bonus', type: 'currency',
              help: 'Leave blank to print no reward.',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'terms', label: 'Terms', type: 'textarea', rows: 2,
              source: 'literal:',
              persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 16. STORM CHECKLIST ─────────────────────────────────────
    storm_checklist: {
      title: 'Storm Checklist',
      subtitle: 'Post-storm homeowner checklist.',
      sections: [
        {
          id: 'storm', title: 'Storm Event', collapsed: false,
          fields: [
            { key: 'stormDate', label: 'Storm Event Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'stormType', label: 'Storm Type', type: 'select',
              source: 'literal:Hail', persist: PERSIST.DOCUMENT,
              options: [
                { value: 'Hail', label: 'Hail' },
                { value: 'Wind', label: 'Wind' },
                { value: 'Tornado', label: 'Tornado' },
                { value: 'Ice', label: 'Ice' },
                { value: 'Other', label: 'Other' }
              ] },
            { key: 'checklistNotes', label: 'Additional Notes', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'emergencyPhone', label: 'Emergency Contact Phone', type: 'tel',
              source: 'literal:(859) 420-7382', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 17. CLAIM GUIDE ─────────────────────────────────────────
    claim_guide: {
      title: 'Insurance Claim Guide',
      subtitle: 'Only for a homeowner who has already submitted a claim.',
      sections: [
        {
          id: 'carrier', title: 'Carrier', collapsed: false,
          fields: [
            { key: 'insCarrier', label: 'Carrier', type: 'select',
              source: 'lead.insCarrier', persist: PERSIST.LEAD,
              options: [
                { value: 'State Farm', label: 'State Farm' },
                { value: 'Allstate', label: 'Allstate' },
                { value: 'Liberty Mutual', label: 'Liberty Mutual' },
                { value: 'USAA', label: 'USAA' },
                { value: 'Nationwide', label: 'Nationwide' },
                { value: 'Farmers', label: 'Farmers' },
                { value: 'Other', label: 'Other' }
              ] },
            { key: 'claimNumber', label: 'Homeowner’s claim number', type: 'text', required: true,
              source: 'lead.claimNumber', persist: PERSIST.LEAD,
              help: 'No claim number yet? Give them the estimate and photos only.' },
            { key: 'timeline', label: 'Expected Timeline', type: 'text',
              source: 'literal:Timelines vary by insurer', persist: PERSIST.DOCUMENT },
            { key: 'guideNotes', label: 'What to Expect', type: 'textarea', rows: 4,
              source: 'literal:Your insurer decides when its adjuster comes out. If you ask us to, we can be at the home to point out the damage we documented.',
              persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 18. DOOR HANGER ─────────────────────────────────────────
    door_hanger: {
      title: 'Door Hanger',
      subtitle: 'Canvassing door hanger.',
      sections: [
        {
          id: 'company', title: 'Company Info', collapsed: false,
          fields: COMPANY_SECTION_FIELDS.concat([
            { key: 'headline', label: 'Headline', type: 'text',
              source: 'literal:Free Roof Check — No Obligation', persist: PERSIST.DOCUMENT },
            { key: 'services', label: 'Services', type: 'textarea', rows: 2,
              source: 'literal:Storm damage repair • Roof replacement • Gutters',
              persist: PERSIST.DOCUMENT },
            { key: 'nearbyJobAddress', label: 'Nearby job address (optional)', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT,
              help: 'Only fill this in if a crew really is working on a job nearby. Left blank, the "crew working nearby" line does not print.' }
          ])
        }
      ]
    },

    // ── 19. NEIGHBORHOOD MAILER ─────────────────────────────────
    neighborhood_mailer: {
      title: 'Neighborhood Mailer',
      subtitle: 'Storm-event neighborhood mail piece.',
      sections: [
        {
          id: 'event', title: 'Storm Event', collapsed: false,
          fields: [
            { key: 'stormDate', label: 'Storm Event Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'affectedArea', label: 'Affected Area', type: 'text', required: true,
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'e.g., West Chester, OH' },
            { key: 'neighborhoodName', label: 'Neighborhood Name', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Defaults to Affected Area' },
            { key: 'ctaText', label: 'Call to Action', type: 'text',
              source: 'literal:Schedule your Free Roof Check today', persist: PERSIST.DOCUMENT }
          ]
        },
        { id: 'company', title: 'Company Info', collapsed: true, fields: COMPANY_SECTION_FIELDS }
      ]
    },

    // ── 20. TESTIMONIAL SHEET ───────────────────────────────────
    testimonial_sheet: {
      title: 'Testimonial Sheet',
      subtitle: 'Customer testimonials handout.',
      sections: [
        {
          id: 'testimonials', title: 'Testimonials', collapsed: false,
          fields: [
            { key: 'testimonial1', label: 'Testimonial #1', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT, placeholder: 'Customer quote + name' },
            { key: 'rating1', label: 'Rating #1', type: 'select',
              source: 'literal:5', persist: PERSIST.DOCUMENT,
              options: [
                { value: '5', label: '5 stars' },
                { value: '4', label: '4 stars' },
                { value: '3', label: '3 stars' }
              ] },
            { key: 'testimonial2', label: 'Testimonial #2', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'rating2', label: 'Rating #2', type: 'select',
              source: 'literal:5', persist: PERSIST.DOCUMENT,
              options: [
                { value: '5', label: '5 stars' },
                { value: '4', label: '4 stars' },
                { value: '3', label: '3 stars' }
              ] },
            { key: 'testimonial3', label: 'Testimonial #3', type: 'textarea', rows: 3,
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'rating3', label: 'Rating #3', type: 'select',
              source: 'literal:5', persist: PERSIST.DOCUMENT,
              options: [
                { value: '5', label: '5 stars' },
                { value: '4', label: '4 stars' },
                { value: '3', label: '3 stars' }
              ] }
          ]
        }
      ]
    },

    // ── 21. THANK YOU ───────────────────────────────────────────
    thank_you: {
      title: 'Thank You Letter',
      subtitle: 'Post-job thank-you for the customer.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'thankyou', title: 'Thank You Details', collapsed: false,
          fields: [
            { key: 'projectType', label: 'Project Type', type: 'text',
              source: 'literal:', persist: PERSIST.DOCUMENT,
              placeholder: 'e.g. roof replacement, siding install, gutter repair' },
            { key: 'completionDate', label: 'Completion Date', type: 'date',
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT },
            { key: 'projectSummary', label: 'Project Summary', type: 'textarea', rows: 3, required: true,
              source: 'lead.scopeOfWork', persist: PERSIST.LEAD },
            { key: 'personalNote', label: 'Personal Note', type: 'textarea', rows: 3,
              source: 'literal:It was a pleasure working with you. Thank you for choosing No Big Deal Home Solutions.',
              persist: PERSIST.DOCUMENT },
            { key: 'reviewLink', label: 'Google Review Link', type: 'text',
              source: 'literal:https://g.page/r/CXzIjLwvtRPdEBM/review', persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    },

    // ── 22. PAYMENT AGREEMENT ───────────────────────────────────
    payment_agreement: {
      title: 'Payment Agreement',
      subtitle: 'Payment schedule agreement.',
      sections: [
        CUSTOMER_SECTION,
        {
          id: 'agreement', title: 'Agreement', collapsed: false,
          fields: [
            { key: 'totalPrice', label: 'Total Amount', type: 'currency', required: true,
              source: 'computed.jobValue', persist: PERSIST.DOCUMENT },
            // Deposit rule (review fix, 2026-09-25): Payment 1 is what is due
            // at signing — the deductible on a claim, the cash deposit
            // otherwise — and Payment 2 is a claim's ACV check, due when the
            // carrier releases it. Payment 1 used to be the WHOLE up-front
            // amount (deductible + ACV) dated today, and a sub-$2,000 cash
            // job printed "1. Deposit $0.00 Pending". submit() adds the
            // balance as the final payment so the schedule foots.
            { key: 'payment1Amount', label: 'Payment 1 Amount', type: 'currency', required: true,
              source: 'computed.depositPayment1', persist: PERSIST.DOCUMENT,
              help: 'From the deposit rule: the deposit on a cash job. An insurance job outside Kentucky: what the note below says is due first.' },
            { key: 'payment1Date', label: 'Payment 1 Date', type: 'date', required: true,
              source: 'computed.todayISO', persist: PERSIST.DOCUMENT,
              help: 'If the note below says “before work begins”, leave this as filled in to print “Before work begins”. A date you enter prints as the due date.' },
            { key: 'payment2Amount', label: 'Payment 2 Amount', type: 'currency',
              source: 'computed.depositPayment2', persist: PERSIST.DOCUMENT,
              help: 'An ACV check due when the carrier releases it (leave the date blank), if the note below has one. On an Ohio job over $25,000: the payment due when materials are delivered or work begins. The balance prints as the final payment.' },
            { key: 'payment2Date', label: 'Payment 2 Date', type: 'date',
              source: 'literal:', persist: PERSIST.DOCUMENT },
            { key: 'paymentTerms', label: 'Terms', type: 'textarea', rows: 2,
              source: 'literal:Payments are non-refundable once work has begun. Late payments subject to simple interest at 8% per year (not compounded).',
              persist: PERSIST.DOCUMENT }
          ]
        }
      ]
    }
  };

  // ═══════════════════════════════════════════════════════════════
  // SECTION 4: STATE
  // ═══════════════════════════════════════════════════════════════

  var state = {
    open: false,
    type: null,
    customerId: null,
    schema: null,
    values: {},        // { fieldKey: currentValue }
    fieldIndex: {},    // { fieldKey: fieldDefinition }
    showAll: false,
    lineItemsMode: {}, // { fieldKey: 'locked' | 'override' }
    signers: [],       // [{ role, label, required, enabled, removable }]
    softAck: false,    // address-completeness warning acknowledged this open()
    softIssues: [],    // [{ label, message }] from FIELD_VALIDATORS
    // Kentucky SB 153 (2026-09-27): rep-facing legal notes for a contract /
    // proposal on a Kentucky insurance job — [{ level: 'block'|'warn', message }].
    legalNotes: [],
    estimate: null,    // the estimate this open() resolved (jurisdiction facts)
    // NBDCustomerEstimateRows.estimateWarranty(estimate) for this open():
    // non-null with a string `text` when the estimate is a Job Template one
    // whose warranty comes from its JOB TYPE, not a tier (2026-09-25).
    jobWarranty: null,
    // Deposit rule (review fix, 2026-09-25), set by open() for documents
    // that state payment terms:
    //   { ctx: {lead, estimate},
    //     defaults: { fieldKey: what the rule puts there at the form's
    //                 current price } — a field still equal to its default
    //                 is untouched, so it follows the price,
    //     dropped:  [{key,label,value}] saved figures that no longer apply }
    deposit: null,
    // Payment Agreement: did the rep enter Payment 1 Date (2026-12-27)? The
    // prefill, saved on every agreement, printed as the next one's due date.
    payment1DateEntered: false,
    // Call to Close P1 (2026-11-09), proposal only: what a filed call said
    // the work includes that this proposal leaves out (saidVsProposal), and
    // the lead's briefs it was read from. Shown, never applied by itself.
    callSaid: [],
    saidBriefs: []
  };

  // True when this document's warranty is decided by the estimate's job type,
  // so the Good/Better/Best warranty cards must not be offered: picking
  // "Better" there is how a gutter contract used to promise a lifetime
  // workmanship warranty. Roofing (text === null) keeps the cards.
  function jobWarrantyGoverns() {
    return !!(state.jobWarranty && typeof state.jobWarranty.text === 'string');
  }

  // `required` as this open() enforces it. The warranty-tier field is
  // satisfied by the estimate itself when the job type governs the warranty
  // (an empty tier is then correct, not missing).
  function fieldRequired(f) {
    if (!f || !f.required) return false;
    return !(f.type === 'warranty-tier' && jobWarrantyGoverns());
  }

  // ── Deposit state helpers (review fix, 2026-09-25) ──────────────────
  // A deposit field the rep has not changed from the rule's figure.
  function depositTouched(key) {
    var d = state.deposit;
    if (!d || !Object.prototype.hasOwnProperty.call(d.defaults, key)) return false;
    return !sameDepositValue(key, state.values[key], d.defaults[key]);
  }

  // Re-ask the rule at the form's current price. Every field still showing
  // its old default follows the new one (in the DOM too when the modal is
  // up); an edited field is left alone — it is the rep's override. The terms
  // sentence follows the plan INCLUDING an edited Deposit Amount, so the
  // form never shows a sentence that disagrees with the deposit above it.
  function refreshDepositDefaults(modal) {
    var d = state.deposit;
    if (!d) return;
    var rulePlan = depositPlanFor(d.ctx, { total: state.values.totalPrice });
    var termsPlan = currentDepositPlan() || rulePlan;
    Object.keys(d.defaults).forEach(function (k) {
      var f = state.fieldIndex[k];
      var src = f && f.source;
      var next = depositFieldDefault(src, src === 'computed.depositTerms' ? termsPlan : rulePlan);
      if (sameDepositValue(k, state.values[k], d.defaults[k]) && !sameDepositValue(k, state.values[k], next)) {
        state.values[k] = next;
        if (modal && modal.querySelector) {
          var el = modal.querySelector('[data-field="' + CSS.escape(k) + '"]');
          if (el) el.value = next;
          updateFieldMissingState(k);
        }
      }
      d.defaults[k] = next;
    });
  }

  // The plan this document will print right now: the rule at the form's
  // price, with an edited contract Deposit Amount as the rep override.
  function currentDepositPlan() {
    var d = state.deposit;
    if (!d) return null;
    var extra = { total: state.values.totalPrice };
    if (state.fieldIndex.depositAmount && depositTouched('depositAmount')) {
      extra.overrideAmount = state.values.depositAmount;
    }
    return depositPlanFor(d.ctx, extra);
  }

  // Rep-facing note under the payment fields: what prints, and anything the
  // rep must know — an override (with the rule's own figure), a claim with no
  // deductible, the old $2,500 placeholder, a saved figure that was dropped.
  // Rep-only: none of this reaches the document.
  function depositNoteHTML() {
    var d = state.deposit;
    if (!d || !Object.keys(d.defaults).length) return '';
    var plan = currentDepositPlan();
    var out = [];
    if (plan && plan.totalCents > 0) {
      out.push('<div><strong>' + esc(plan.label) + ': ' + esc(plan.valueText) + '</strong> — ' + esc(plan.summary) + '</div>');
      if (plan.repNote) out.push('<div class="dpf-deposit-warn">' + esc(plan.repNote) + '</div>');
    } else {
      out.push('<div>Enter the price to set the deposit.</div>');
    }
    if (state.fieldIndex.paymentSchedule && depositTouched('paymentSchedule')) {
      out.push('<div class="dpf-deposit-warn">Payment Schedule / Terms is your own wording and prints as written — check it agrees with the deposit above.</div>');
    }
    (d.dropped || []).forEach(function (x) {
      out.push('<div class="dpf-deposit-warn">Not carried over from the last one: ' + esc(x.label) + ' “' + esc(x.value) +
        '” — it was set for a different price or claim, or before the deposit rule. The rule’s figure is shown; edit the field to override it again.</div>');
    });
    return out.join('');
  }

  function updateDepositNote(modal) {
    var root = modal || document.getElementById(MODAL_ID);
    var el = root && root.querySelector ? root.querySelector('[data-dpf-deposit-note]') : null;
    if (el) el.innerHTML = depositNoteHTML();
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 5: STYLES (injected once)
  // ═══════════════════════════════════════════════════════════════

  function injectStyles() {
    if (document.getElementById(MODAL_STYLE_ID)) return;
    var css = [
      '.dpf-overlay{position:fixed;inset:0;z-index:var(--z-overlay,10000);background:rgba(0,0,0,.82);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;animation:dpf-fade .18s ease-out;}',
      '@keyframes dpf-fade{from{opacity:0}to{opacity:1}}',
      '@keyframes dpf-slide{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}',
      '.dpf-card{width:100%;max-width:720px;max-height:90vh;background:var(--s,#111418);border:1px solid var(--br,rgba(255,255,255,.09));border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 60px rgba(0,0,0,.6);animation:dpf-slide .22s ease-out;}',
      '.dpf-header{padding:18px 22px 14px;border-bottom:1px solid var(--br,rgba(255,255,255,.09));display:flex;align-items:flex-start;justify-content:space-between;gap:12px;background:linear-gradient(180deg,var(--s2,#181C22) 0%,var(--s,#111418) 100%);}',
      '.dpf-title{font-family:"Barlow Condensed",sans-serif;font-size:22px;font-weight:700;color:var(--t,#E8EAF0);text-transform:uppercase;letter-spacing:.04em;line-height:1.1;margin:0;}',
      '.dpf-subtitle{font-size:12px;color:var(--m,#6B7280);margin-top:4px;}',
      '.dpf-actions{display:flex;gap:8px;align-items:center;flex-shrink:0;}',
      '.dpf-icon-btn{background:var(--s3,#1E2229);border:1px solid var(--br,rgba(255,255,255,.09));color:var(--t,#E8EAF0);width:32px;height:32px;border-radius:8px;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:all .15s;}',
      '.dpf-icon-btn:hover{background:var(--s2,#181C22);border-color:var(--orange,#BD5728);}',
      '.dpf-showall{background:var(--s3,#1E2229);border:1px solid var(--br,rgba(255,255,255,.09));color:var(--m,#6B7280);padding:6px 12px;border-radius:8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;cursor:pointer;transition:all .15s;}',
      '.dpf-showall:hover{color:var(--t,#E8EAF0);border-color:var(--orange,#BD5728);}',
      '.dpf-showall.active{color:var(--orange,#BD5728);border-color:var(--orange,#BD5728);background:color-mix(in srgb, var(--orange) 8%, transparent);}',
      '.dpf-body{flex:1;overflow-y:auto;padding:20px 22px;scroll-behavior:smooth;}',
      '.dpf-body::-webkit-scrollbar{width:10px;}',
      '.dpf-body::-webkit-scrollbar-track{background:var(--s,#111418);}',
      '.dpf-body::-webkit-scrollbar-thumb{background:var(--s3,#1E2229);border-radius:5px;}',
      '.dpf-required-banner{background:color-mix(in srgb, var(--orange) 8%, transparent);border:1px solid color-mix(in srgb, var(--orange) 25%, transparent);border-radius:10px;padding:12px 14px;margin-bottom:18px;font-size:12px;color:var(--orange,#BD5728);display:flex;align-items:center;gap:10px;}',
      '.dpf-required-banner.hidden{display:none;}',
      '.dpf-section{margin-bottom:16px;border:1px solid var(--br,rgba(255,255,255,.09));border-radius:10px;background:var(--s2,#181C22);overflow:hidden;}',
      '.dpf-section-head{padding:12px 16px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;-webkit-user-select:none;user-select:none;transition:background .15s;}',
      '.dpf-section-head:hover{background:var(--s3,#1E2229);}',
      '.dpf-section-title{font-family:"Barlow Condensed",sans-serif;font-size:14px;font-weight:700;color:var(--t,#E8EAF0);text-transform:uppercase;letter-spacing:.06em;margin:0;border-bottom:2px solid var(--orange,#BD5728);padding-bottom:3px;display:inline-block;}',
      '.dpf-section-chevron{font-size:16px;color:var(--m,#6B7280);transition:transform .2s;}',
      '.dpf-section.collapsed .dpf-section-chevron{transform:rotate(-90deg);}',
      '.dpf-section-body{padding:4px 16px 16px;}',
      '.dpf-section.collapsed .dpf-section-body{display:none;}',
      '.dpf-field{margin:12px 0;}',
      '.dpf-field-label{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--t,#E8EAF0);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;}',
      '.dpf-required-dot{width:6px;height:6px;border-radius:50%;background:var(--red,#E05252);display:inline-block;}',
      '.dpf-persist-badge{margin-left:auto;font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;padding:2px 6px;border-radius:3px;}',
      '.dpf-persist-badge.lead{background:rgba(46,204,138,.12);color:var(--green,#2ECC8A);border:1px solid rgba(46,204,138,.3);}',
      '.dpf-persist-badge.document{background:rgba(155,109,255,.12);color:var(--purple,#9B6DFF);border:1px solid rgba(155,109,255,.3);}',
      '.dpf-persist-badge.ephemeral{background:var(--s3,#1E2229);color:var(--m,#6B7280);border:1px solid var(--br,rgba(255,255,255,.09));}',
      '.dpf-input,.dpf-textarea,.dpf-select{width:100%;background:var(--s,#111418);border:1px solid var(--br,rgba(255,255,255,.09));color:var(--t,#E8EAF0);padding:10px 12px;border-radius:8px;font-size:13px;font-family:inherit;box-sizing:border-box;transition:border-color .15s;}',
      '.dpf-input:focus,.dpf-textarea:focus,.dpf-select:focus{outline:none;border-color:var(--orange,#BD5728);box-shadow:0 0 0 2px color-mix(in srgb, var(--orange) 15%, transparent);}',
      '.dpf-textarea{resize:vertical;min-height:60px;font-family:inherit;line-height:1.45;}',
      '.dpf-field.missing .dpf-input,.dpf-field.missing .dpf-textarea,.dpf-field.missing .dpf-select{border-color:var(--red,#E05252);}',
      '.dpf-field-help{font-size:11px;color:var(--m,#6B7280);margin-top:5px;line-height:1.4;}',
      // Deposit note (2026-09-25): the plan the document will print, and
      // any rep override / missing deductible / dropped saved figure.
      '.dpf-deposit-note{font-size:12px;line-height:1.45;color:var(--t,#E8EAF0);background:var(--s2,#181C22);border:1px solid var(--br,rgba(255,255,255,.09));border-radius:8px;padding:10px 12px;margin:4px 0 12px;overflow-wrap:anywhere;}',
      '.dpf-deposit-note:empty{display:none;}',
      '.dpf-deposit-warn{margin-top:6px;color:var(--orange,#BD5728);font-weight:600;}',
      '.dpf-field-error{font-size:11px;color:var(--red,#E05252);margin-top:5px;display:none;}',
      '.dpf-field.missing .dpf-field-error{display:block;}',
      '.dpf-currency-wrap{position:relative;}',
      '.dpf-currency-wrap::before{content:"$";position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--m,#6B7280);font-size:13px;pointer-events:none;}',
      '.dpf-currency-wrap .dpf-input{padding-left:24px;}',
      '.dpf-checkbox-wrap{display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--s,#111418);border:1px solid var(--br,rgba(255,255,255,.09));border-radius:8px;cursor:pointer;}',
      '.dpf-checkbox-wrap input{width:18px;height:18px;accent-color:var(--orange,#BD5728);cursor:pointer;}',
      '.dpf-checkbox-wrap span{font-size:13px;color:var(--t,#E8EAF0);}',
      '.dpf-line-items{border:1px solid var(--br,rgba(255,255,255,.09));border-radius:8px;background:var(--s,#111418);overflow:hidden;}',
      '.dpf-line-items-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:var(--s3,#1E2229);border-bottom:1px solid var(--br,rgba(255,255,255,.09));gap:8px;flex-wrap:wrap;}',
      '.dpf-line-items-badge{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--green,#2ECC8A);padding:3px 8px;background:rgba(46,204,138,.1);border:1px solid rgba(46,204,138,.3);border-radius:3px;}',
      '.dpf-line-items-badge.override{color:var(--purple,#9B6DFF);background:rgba(155,109,255,.1);border-color:rgba(155,109,255,.3);}',
      '.dpf-line-items-btns{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap;}',
      '.dpf-li-hint{flex-basis:100%;font-size:11px;line-height:1.4;color:var(--m,#6B7280);}',
      '.dpf-mini-btn{background:var(--s2,#181C22);border:1px solid var(--br,rgba(255,255,255,.09));color:var(--t,#E8EAF0);font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;padding:5px 9px;border-radius:5px;cursor:pointer;transition:all .15s;}',
      '.dpf-mini-btn:hover{border-color:var(--orange,#BD5728);color:var(--orange,#BD5728);}',
      '.dpf-mini-btn.danger:hover{border-color:var(--red,#E05252);color:var(--red,#E05252);}',
      '.dpf-said{border:1px solid color-mix(in srgb, var(--orange,#BD5728) 35%, transparent);border-radius:10px;padding:12px 14px;margin-bottom:14px;}',
      '.dpf-said-title{font-size:13px;font-weight:700;color:var(--t,#E8EAF0);}',
      '.dpf-said-help{font-size:12px;color:var(--m,#6B7280);margin:2px 0 8px;}',
      '.dpf-said-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid var(--br,rgba(255,255,255,.09));}',
      '.dpf-said-row strong{font-size:13px;color:var(--t,#E8EAF0);}',
      '.dpf-said-quote{font-size:12px;color:var(--m,#6B7280);font-style:italic;margin-top:2px;overflow-wrap:anywhere;}',
      '.dpf-said-row .dpf-mini-btn{min-height:44px;flex-shrink:0;}',
      '.dpf-li-table{width:100%;border-collapse:collapse;font-size:12px;}',
      '.dpf-li-table th{padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--m,#6B7280);border-bottom:1px solid var(--br,rgba(255,255,255,.09));font-weight:600;}',
      '.dpf-li-table td{padding:6px 8px;border-bottom:1px solid var(--br,rgba(255,255,255,.09));}',
      '.dpf-li-table tr:last-child td{border-bottom:none;}',
      '.dpf-li-table input{width:100%;background:transparent;border:1px solid transparent;color:var(--t,#E8EAF0);padding:6px 8px;font-size:12px;border-radius:4px;font-family:inherit;box-sizing:border-box;}',
      '.dpf-li-table input:focus{outline:none;border-color:var(--orange,#BD5728);background:var(--s2,#181C22);}',
      '.dpf-li-table input[readonly]{opacity:.75;cursor:default;}',
      '.dpf-li-table .dpf-li-qty,.dpf-li-table .dpf-li-rate,.dpf-li-table .dpf-li-total{text-align:right;}',
      '.dpf-li-table .col-desc{width:44%;}',
      '.dpf-li-table .col-qty{width:10%;}',
      '.dpf-li-table .col-unit{width:10%;}',
      '.dpf-li-table .col-rate{width:14%;}',
      '.dpf-li-table .col-total{width:16%;}',
      '.dpf-li-table .col-x{width:6%;}',
      '.dpf-li-x{background:transparent;border:none;color:var(--m,#6B7280);font-size:14px;cursor:pointer;padding:4px;}',
      '.dpf-li-x:hover{color:var(--red,#E05252);}',
      '.dpf-li-footer{padding:10px 12px;background:var(--s3,#1E2229);border-top:1px solid var(--br,rgba(255,255,255,.09));display:flex;align-items:center;justify-content:space-between;}',
      '.dpf-li-total-final{font-size:14px;font-weight:700;color:var(--orange,#BD5728);font-family:"Barlow Condensed",sans-serif;}',
      '.dpf-scope-list{display:flex;flex-direction:column;gap:6px;}',
      '.dpf-scope-row{display:flex;align-items:center;gap:6px;}',
      '.dpf-scope-row .dpf-input{flex:1;}',
      '.dpf-photo-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;padding:4px 0;}',
      '.dpf-photo-cell{position:relative;aspect-ratio:1;border-radius:6px;overflow:hidden;border:2px solid var(--br,rgba(255,255,255,.09));cursor:pointer;transition:all .15s;}',
      '.dpf-photo-cell img{width:100%;height:100%;object-fit:cover;display:block;}',
      '.dpf-photo-cell.selected{border-color:var(--orange,#BD5728);box-shadow:0 0 0 2px color-mix(in srgb, var(--orange) 25%, transparent);}',
      '.dpf-photo-check{position:absolute;top:4px;right:4px;width:20px;height:20px;background:rgba(0,0,0,.7);border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px;font-weight:700;}',
      '.dpf-photo-cell.selected .dpf-photo-check{background:var(--orange,#BD5728);}',
      '.dpf-photo-phase{position:absolute;bottom:4px;left:4px;right:4px;background:rgba(0,0,0,.75);color:#fff;font-size:9px;text-transform:uppercase;letter-spacing:.06em;padding:2px 5px;border-radius:3px;text-align:center;}',
      '.dpf-photo-empty{grid-column:1/-1;padding:20px;text-align:center;color:var(--m,#6B7280);font-size:12px;border:1px dashed var(--br,rgba(255,255,255,.09));border-radius:6px;}',
      '.dpf-warranty-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;}',
      '.dpf-warranty-card{padding:14px 12px;border:2px solid var(--br,rgba(255,255,255,.09));border-radius:10px;background:var(--s,#111418);cursor:pointer;transition:all .15s;text-align:center;}',
      '.dpf-warranty-card:hover{border-color:var(--orange,#BD5728);}',
      '.dpf-warranty-card.selected{border-color:var(--orange,#BD5728);background:color-mix(in srgb, var(--orange) 6%, transparent);}',
      '.dpf-warranty-name{font-family:"Barlow Condensed",sans-serif;font-size:18px;font-weight:700;text-transform:uppercase;color:var(--t,#E8EAF0);letter-spacing:.04em;}',
      '.dpf-warranty-tag{font-size:11px;color:var(--orange,#BD5728);margin-top:2px;font-weight:600;}',
      '.dpf-warranty-desc{font-size:10px;color:var(--m,#6B7280);margin-top:6px;line-height:1.4;}',
      '.dpf-footer{padding:14px 22px;border-top:1px solid var(--br,rgba(255,255,255,.09));background:var(--s2,#181C22);display:flex;gap:10px;align-items:center;}',
      '.dpf-btn-cancel{background:transparent;border:1px solid var(--br,rgba(255,255,255,.09));color:var(--m,#6B7280);padding:12px 20px;border-radius:8px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;cursor:pointer;transition:all .15s;font-family:inherit;}',
      '.dpf-btn-cancel:hover{color:var(--t,#E8EAF0);border-color:var(--t,#E8EAF0);}',
      '.dpf-btn-submit{background:var(--orange,#BD5728);border:none;color:#fff;padding:12px 22px;border-radius:8px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;cursor:pointer;transition:all .15s;flex:1;font-family:inherit;box-shadow:0 4px 12px color-mix(in srgb, var(--orange) 25%, transparent);}',
      '.dpf-btn-submit:hover{background:var(--ob,#dd875f);transform:translateY(-1px);box-shadow:0 6px 16px color-mix(in srgb, var(--orange) 35%, transparent);}',
      '.dpf-btn-submit:disabled{opacity:.5;cursor:not-allowed;transform:none;box-shadow:none;}',
      // Signers section
      '.dpf-signers{margin-bottom:16px;border:1px solid var(--br,rgba(255,255,255,.09));border-radius:10px;background:var(--s2,#181C22);overflow:hidden;}',
      '.dpf-signers-head{padding:12px 16px;border-bottom:1px solid var(--br,rgba(255,255,255,.09));background:var(--s3,#1E2229);}',
      '.dpf-signers-title{font-family:"Barlow Condensed",sans-serif;font-size:14px;font-weight:700;color:var(--t,#E8EAF0);text-transform:uppercase;letter-spacing:.06em;border-bottom:2px solid var(--orange,#BD5728);padding-bottom:3px;display:inline-block;margin:0;}',
      '.dpf-signers-help{font-size:11px;color:var(--m,#6B7280);margin-top:6px;line-height:1.4;}',
      '.dpf-signers-body{padding:6px 16px 12px;}',
      '.dpf-signer-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--br,rgba(255,255,255,.06));}',
      '.dpf-signer-row:last-child{border-bottom:none;}',
      '.dpf-signer-row input[type="checkbox"]{width:18px;height:18px;accent-color:var(--orange,#BD5728);cursor:pointer;flex-shrink:0;}',
      '.dpf-signer-label-input{flex:1;background:transparent;border:1px solid transparent;color:var(--t,#E8EAF0);padding:6px 8px;font-size:13px;border-radius:6px;font-family:inherit;min-width:0;}',
      '.dpf-signer-label-input:focus{outline:none;border-color:var(--orange,#BD5728);background:var(--s,#111418);}',
      '.dpf-signer-required-tag{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;padding:2px 6px;border-radius:3px;background:rgba(224,82,82,.12);color:var(--red,#E05252);border:1px solid rgba(224,82,82,.3);flex-shrink:0;}',
      '.dpf-signer-remove{background:transparent;border:none;color:var(--m,#6B7280);font-size:18px;cursor:pointer;padding:4px 8px;line-height:1;flex-shrink:0;}',
      '.dpf-signer-remove:hover{color:var(--red,#E05252);}',
      '.dpf-signer-add{display:flex;gap:8px;align-items:center;margin-top:10px;padding-top:10px;border-top:1px dashed var(--br,rgba(255,255,255,.09));}',
      '.dpf-signer-add label{font-size:11px;color:var(--m,#6B7280);text-transform:uppercase;letter-spacing:.05em;font-weight:600;}',
      '.dpf-signer-add select{background:var(--s,#111418);border:1px solid var(--br,rgba(255,255,255,.09));color:var(--t,#E8EAF0);padding:6px 10px;border-radius:6px;font-size:12px;font-family:inherit;cursor:pointer;}',
      '.dpf-signer-add select:focus{outline:none;border-color:var(--orange,#BD5728);}',
      '.dpf-signers-empty{font-size:12px;color:var(--m,#6B7280);font-style:italic;padding:8px 0;}',
      '@media (max-width:640px){',
      '  .dpf-overlay{padding:0;}',
      '  .dpf-card{max-width:100vw;max-height:100vh;border-radius:0;}',
      '  .dpf-warranty-grid{grid-template-columns:1fr;}',
      '  .dpf-li-table .col-desc{width:38%;}',
      '  .dpf-header{padding:14px 16px 10px;}',
      '  .dpf-body{padding:14px 16px;}',
      '  .dpf-footer{padding:12px 16px;flex-direction:column-reverse;}',
      '  .dpf-btn-cancel,.dpf-btn-submit{width:100%;}',
      '}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = MODAL_STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 6: FIELD RENDERERS
  // ═══════════════════════════════════════════════════════════════

  function renderField(field, value) {
    var helpHTML = field.help ? '<div class="dpf-field-help">' + esc(field.help) + '</div>' : '';
    var errorHTML = '<div class="dpf-field-error">This field is required.</div>';
    var labelHTML = renderLabel(field);
    var bodyHTML = '';

    switch (field.type) {
      case 'text':
      case 'email':
      case 'tel':
        bodyHTML = '<input class="dpf-input" type="' + field.type + '" data-field="' + esc(field.key) + '" value="' + esc(value || '') + '" placeholder="' + esc(field.placeholder || '') + '">';
        break;
      case 'number':
        bodyHTML = '<input class="dpf-input" type="number" step="any" data-field="' + esc(field.key) + '" value="' + esc(value === 0 ? '0' : (value || '')) + '" placeholder="' + esc(field.placeholder || '') + '">';
        break;
      case 'date':
        bodyHTML = '<input class="dpf-input" type="date" data-field="' + esc(field.key) + '" value="' + esc(toDateInput(value) || value || '') + '"' + (field.yearMax ? ' max="' + lastDayMax() + '"' : '') + '>';
        break;
      case 'currency':
        bodyHTML = '<div class="dpf-currency-wrap"><input class="dpf-input" type="number" step="0.01" data-field="' + esc(field.key) + '" value="' + esc(value === 0 ? '0' : (value || '')) + '" placeholder="0.00"></div>';
        break;
      case 'textarea':
        bodyHTML = '<textarea class="dpf-textarea" rows="' + (field.rows || 3) + '" data-field="' + esc(field.key) + '" placeholder="' + esc(field.placeholder || '') + '">' + esc(value || '') + '</textarea>';
        break;
      case 'select':
        var optsHTML = (field.options || []).map(function (o) {
          var sel = String(o.value) === String(value) ? ' selected' : '';
          return '<option value="' + esc(o.value) + '"' + sel + '>' + esc(o.label) + '</option>';
        }).join('');
        bodyHTML = '<select class="dpf-select" data-field="' + esc(field.key) + '">' + (value ? '' : '<option value="">Select...</option>') + optsHTML + '</select>';
        break;
      case 'checkbox':
        var checked = (value === true || value === 'true' || value === 1 || value === '1') ? ' checked' : '';
        bodyHTML = '<label class="dpf-checkbox-wrap"><input type="checkbox" data-field="' + esc(field.key) + '"' + checked + '><span>' + esc(field.checkboxLabel || 'Yes') + '</span></label>';
        break;
      case 'line-items':
        bodyHTML = renderLineItems(field, value);
        break;
      case 'scope-list':
        bodyHTML = renderScopeList(field, value);
        break;
      case 'photo-selector':
        bodyHTML = renderPhotoSelector(field, value);
        break;
      case 'warranty-tier':
        bodyHTML = renderWarrantyTier(field, value);
        break;
      default:
        bodyHTML = '<input class="dpf-input" type="text" data-field="' + esc(field.key) + '" value="' + esc(value || '') + '">';
    }

    var missingCls = fieldRequired(field) && isEmpty(value) ? ' missing' : '';
    return '<div class="dpf-field' + missingCls + '" data-field-wrap="' + esc(field.key) + '">' +
      labelHTML + bodyHTML + helpHTML + errorHTML +
      '</div>';
  }

  function renderLabel(field) {
    var dot = fieldRequired(field) ? '<span class="dpf-required-dot" title="Required"></span>' : '';
    var badge = '<span class="dpf-persist-badge ' + field.persist + '" title="' + persistTooltip(field.persist) + '">' + persistLabel(field.persist) + '</span>';
    return '<div class="dpf-field-label">' + dot + esc(field.label) + badge + '</div>';
  }

  function persistLabel(p) {
    if (p === PERSIST.LEAD) return 'Updates customer';
    if (p === PERSIST.DOCUMENT) return 'This doc only';
    return 'Ephemeral';
  }

  function persistTooltip(p) {
    if (p === PERSIST.LEAD) return 'Edits saved to the customer record.';
    if (p === PERSIST.DOCUMENT) return 'Edits saved as an override for this document type only.';
    return 'Edits used once and discarded.';
  }

  /** The latest last day a proposal can print: a year from now (Joe, 2026-12-29). */
  function lastDayMax() {
    return new Date(Date.parse(_nbdTenantTodayYmd() + 'T00:00:00Z') + 365 * 86400000).toISOString().slice(0, 10);
  }

  /** The label of a last-day box holding a day over a year away; '' when none does. */
  function dayTooFar(fields, values) {
    var k = Object.keys(fields).filter(function (x) { return fields[x].yearMax && String(values[x] || '') > lastDayMax(); })[0];
    return k ? fields[k].label : '';
  }

  function isEmpty(v) {
    if (v === null || v === undefined || v === '') return true;
    if (Array.isArray(v) && v.length === 0) return true;
    return false;
  }

  // ── ADDRESS COMPLETENESS ────────────────────────────────────────
  // `required` only asserts non-empty, so "Fairfield, OH 45014" — a
  // Thumbtack lead that never shared its street — passed the gate and
  // five invoices generated on 2026-08-18 carrying no street address.
  // These check the address is actually deliverable. See
  // documentation/audit/CRM-ADDRESS-INTEGRITY-2026-08-18.md.
  var ADDR_HOUSE_NUMBER = /^\s*\d+[a-zA-Z]?\s+\S/;   // "100 Kentucky Ave"
  var ADDR_LEGACY_MANGLED = /^\s*\d+[a-zA-Z]?\s*,/;   // "7003, Wrenfield Trace, ..."
  var ADDR_ZIP = /\b\d{5}(-\d{4})?\b/;
  var ADDR_STATE = /\b(OH|KY|IN)\b/i;

  function validateAddressCompleteness(v) {
    var t = String(v == null ? '' : v).trim();
    if (!t) return null;  // `required` already covers empty
    if (ADDR_LEGACY_MANGLED.test(t)) {
      return 'looks mangled (comma straight after the house number) — check it against the customer folder';
    }
    var gaps = [];
    if (!ADDR_HOUSE_NUMBER.test(t)) gaps.push('street number');
    if (!ADDR_STATE.test(t)) gaps.push('state');
    if (!ADDR_ZIP.test(t)) gaps.push('ZIP');
    if (!gaps.length) return null;
    return 'missing ' + gaps.join(' + ');
  }

  // ── KENTUCKY SB 153 (2026-09-27) ────────────────────────────────
  // ky-insurance-law.js decides; these gather the facts (the address the
  // form shows NOW, the lead's job type / claim / carrier, the estimate's
  // mode). A Kentucky insurance contract or proposal:
  //   - is BLOCKED without the contractor's business address on the Company
  //     Profile (KRS 367.624(1) mailing address; (4) the cancellation form's
  //     physical address) — never invented, never NBD's;
  //   - shows (non-blocking) that nothing is due at signing: deposit-rule.js
  //     holds the deductible + ACV payment until after the insurer's written
  //     decision and the 5-business-day window (KRS 367.626; Jo, 2026-09-27).
  function legalJurisdiction() {
    var J = window.NBDJurisdiction;
    if (!J) return null;
    var lead = window._leadDoc || {};
    var est = state.estimate || {};
    return J.classify({
      address: state.values.address || state.values.homeownerAddress || lead.address || '',
      zip: lead.zip || '',
      state: lead.state || '',
      jobType: lead.jobType || '',
      mode: est.mode || est.jobMode || '',
      claimNumber: state.values.claimNumber || lead.claimNumber || '',
      insuranceCarrier: lead.insuranceCarrier || '',
      insCarrier: lead.insCarrier || '',
      insurance: est.insurance === true ? true : undefined
    });
  }

  // brand.contact.mailingAddress ("Mailing Address (one line)") — the same
  // source the contract prints; never businessAddress (Jo, 2026-09-27).
  function contractorBusinessAddress() {
    var DG = window.NBDDocGen;
    if (DG && typeof DG._contractorPhysicalAddress === 'function') return DG._contractorPhysicalAddress();
    var J = window.NBDJurisdiction;
    var cp = (window._legal ? window._legal() : window._companyProfile) || {};
    return J ? J.contractorMailingAddress(cp) : '';
  }

  function collectLegalNotes() {
    var J = window.NBDJurisdiction;
    // Over $25,000 with no clear state there are no payment terms to print, so
    // the papers that are signed on them wait for the address (2026-12-31).
    if (state.type === 'contract' || state.type === 'payment_agreement' || state.type === 'work_authorization') {
      var held = currentDepositPlan() || depositPlanFor({ lead: window._leadDoc, estimate: state.estimate });
      if (held && held.signHold) return [{ level: 'block', message: held.signHold }];
    }
    if (!J || (state.type !== 'contract' && state.type !== 'proposal')) return [];
    var j = legalJurisdiction();
    if (!j || !j.kyInsurance) return [];
    var out = [];
    if (!contractorBusinessAddress()) out.push({ level: 'block', message: J.MSG.addressRequired });
    // The deposit is no longer a warning: deposit-rule.js itself puts $0 at
    // signing on a Kentucky insurance job (Jo, 2026-09-27). Say so.
    out.push({ level: 'warn', message: J.MSG.depositHold });
    if (!j.stateKnown) out.push({ level: 'warn', message: J.MSG.stateUnknown });
    return out;
  }

  // Field-key → validator. Runs on submit, after the required check.
  var FIELD_VALIDATORS = {
    address: validateAddressCompleteness,
    projectAddress: validateAddressCompleteness,
    homeownerAddress: validateAddressCompleteness,
    propertyAddress: validateAddressCompleteness
  };

  function collectSoftIssues() {
    var out = [];
    Object.keys(state.fieldIndex).forEach(function (k) {
      var fn = FIELD_VALIDATORS[k];
      if (typeof fn !== 'function') return;
      var msg = fn(state.values[k]);
      if (msg) out.push({ label: state.fieldIndex[k].label || k, message: msg });
    });
    return out;
  }

  // ── LINE ITEMS RENDERER ─────────────────────────────────────
  function renderLineItems(field, value) {
    var items = Array.isArray(value) ? value : [];
    var mode = state.lineItemsMode[field.key] || 'locked';
    var readonly = mode === 'locked';
    var badgeCls = readonly ? '' : ' override';
    var badgeText = readonly ? 'From estimate' : 'Override mode';

    var overrideBtn = readonly
      ? '<button type="button" class="dpf-mini-btn" data-li-override="' + esc(field.key) + '">Override</button>'
      : '<button type="button" class="dpf-mini-btn danger" data-li-revert="' + esc(field.key) + '">Revert to estimate</button>';

    var addBtn = readonly ? '' : '<button type="button" class="dpf-mini-btn" data-li-add="' + esc(field.key) + '">+ Add item</button>';
    // A builder or signed estimate gets the reason instead of the button.
    var saveBlock = readonly ? '' : saveToEstimateBlock(state.estimate || pickPreflightEstimate());
    var saveBtn = readonly ? ''
      : saveBlock ? '<span class="dpf-li-hint" data-li-save-blocked="' + esc(field.key) + '">' + esc(saveBlock) + '</span>'
      : '<button type="button" class="dpf-mini-btn" data-li-save-est="' + esc(field.key) + '">Save to estimate</button>';

    var rowsHTML = items.map(function (it, idx) {
      var qty = parseFloat(it.qty || 0);
      var rate = parseFloat(it.rate || 0);
      var total = (it.total !== undefined && it.total !== null && !isNaN(parseFloat(it.total))) ? parseFloat(it.total) : (qty * rate);
      var ro = readonly ? ' readonly' : '';
      var xBtn = readonly ? '' : '<button type="button" class="dpf-li-x" data-li-remove="' + esc(field.key) + '" data-idx="' + idx + '" title="Remove">&times;</button>';
      return '<tr>' +
        '<td class="col-desc"><input type="text" data-li-field="' + esc(field.key) + '" data-li-prop="description" data-idx="' + idx + '" value="' + esc(it.description || '') + '"' + ro + '></td>' +
        '<td class="col-qty dpf-li-qty"><input type="number" step="any" data-li-field="' + esc(field.key) + '" data-li-prop="qty" data-idx="' + idx + '" value="' + esc(qty) + '"' + ro + '></td>' +
        '<td class="col-unit"><input type="text" data-li-field="' + esc(field.key) + '" data-li-prop="unit" data-idx="' + idx + '" value="' + esc(it.unit || 'ea') + '"' + ro + '></td>' +
        '<td class="col-rate dpf-li-rate"><input type="number" step="any" data-li-field="' + esc(field.key) + '" data-li-prop="rate" data-idx="' + idx + '" value="' + esc(rate) + '"' + ro + '></td>' +
        '<td class="col-total dpf-li-total"><input type="number" step="any" data-li-field="' + esc(field.key) + '" data-li-prop="total" data-idx="' + idx + '" value="' + esc(total.toFixed(2)) + '"' + ro + '></td>' +
        (readonly ? '' : '<td class="col-x">' + xBtn + '</td>') +
      '</tr>';
    }).join('');

    if (!rowsHTML) {
      var colspan = readonly ? 5 : 6;
      rowsHTML = '<tr><td colspan="' + colspan + '" style="text-align:center;color:var(--m,#6B7280);padding:16px;font-size:11px;">No line items yet. Click Override to start adding.</td></tr>';
    }

    var grandTotal = items.reduce(function (sum, it) {
      var t = parseFloat(it.total);
      if (isNaN(t)) t = (parseFloat(it.qty) || 0) * (parseFloat(it.rate) || 0);
      return sum + t;
    }, 0);

    return '<div class="dpf-line-items">' +
      '<div class="dpf-line-items-head">' +
        '<span class="dpf-line-items-badge' + badgeCls + '">' + badgeText + '</span>' +
        '<div class="dpf-line-items-btns">' + overrideBtn + addBtn + saveBtn + '</div>' +
      '</div>' +
      '<table class="dpf-li-table"><thead><tr>' +
        '<th class="col-desc">Description</th>' +
        '<th class="col-qty dpf-li-qty">Qty</th>' +
        '<th class="col-unit">Unit</th>' +
        '<th class="col-rate dpf-li-rate">Rate</th>' +
        '<th class="col-total dpf-li-total">Total</th>' +
        (readonly ? '' : '<th class="col-x"></th>') +
      '</tr></thead><tbody>' + rowsHTML + '</tbody></table>' +
      '<div class="dpf-li-footer"><span style="font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--m,#6B7280);">Grand Total</span><span class="dpf-li-total-final">' + fmtCurrency(grandTotal) + '</span></div>' +
    '</div>';
  }

  // ── SCOPE LIST RENDERER ─────────────────────────────────────
  function renderScopeList(field, value) {
    var items = Array.isArray(value) ? value : (value ? [value] : []);
    if (items.length === 0) items = [''];
    var rows = items.map(function (it, idx) {
      return '<div class="dpf-scope-row">' +
        '<span style="color:var(--orange,#BD5728);font-weight:700;">&bull;</span>' +
        '<input class="dpf-input" type="text" data-scope-field="' + esc(field.key) + '" data-idx="' + idx + '" value="' + esc(it) + '" placeholder="Scope item">' +
        '<button type="button" class="dpf-li-x" data-scope-remove="' + esc(field.key) + '" data-idx="' + idx + '" title="Remove">&times;</button>' +
      '</div>';
    }).join('');
    return '<div class="dpf-scope-list">' + rows + '</div>' +
      '<button type="button" class="dpf-mini-btn" style="margin-top:8px;" data-scope-add="' + esc(field.key) + '">+ Add scope item</button>';
  }

  // ── PHOTO SELECTOR RENDERER ─────────────────────────────────
  function renderPhotoSelector(field, value) {
    var allPool;
    if (field.source === 'photos.before') allPool = (window._allPhotos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'before'; });
    else if (field.source === 'photos.after') allPool = (window._allPhotos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'after'; });
    else if (field.source === 'photos.during') allPool = (window._allPhotos || []).filter(function (p) { return (p.phase || '').toLowerCase() === 'during'; });
    else allPool = window._allPhotos || [];

    if (!allPool.length) {
      return '<div class="dpf-photo-empty">No photos available for this customer.</div>';
    }

    var selectedIds = Array.isArray(value) ? value.map(function (p) { return typeof p === 'string' ? p : p.id; }).filter(Boolean) : [];

    var cells = allPool.map(function (p) {
      var isSel = selectedIds.indexOf(p.id) !== -1;
      var cls = isSel ? ' selected' : '';
      var phaseLabel = p.phase ? '<div class="dpf-photo-phase">' + esc(p.phase) + '</div>' : '';
      return '<div class="dpf-photo-cell' + cls + '" data-photo-field="' + esc(field.key) + '" data-photo-id="' + esc(p.id) + '">' +
        '<img src="' + esc(p.url) + '" alt="" loading="lazy">' +
        '<div class="dpf-photo-check">' + (isSel ? '&#10003;' : '') + '</div>' +
        phaseLabel +
      '</div>';
    }).join('');

    return '<div class="dpf-photo-grid">' + cells + '</div>';
  }

  // ── WARRANTY TIER RENDERER ──────────────────────────────────
  function renderWarrantyTier(field, value) {
    // Job-type warranty (2026-09-25): the estimate already decides it, so show
    // what will print instead of offering tier cards that would override it.
    if (jobWarrantyGoverns()) {
      var jt = state.jobWarranty.text;
      return '<div class="dpf-warranty-grid"><div class="dpf-warranty-card selected" data-job-warranty="1">' +
        '<div class="dpf-warranty-name">From the estimate</div>' +
        '<div class="dpf-warranty-desc">' + (jt
          ? esc(jt)
          // An estimate saved before job-type warranties never had the repair
          // box, so "quoted without one" would be false for it (review
          // 2026-09-25) — tell the rep how to attach one instead.
          : state.jobWarranty.legacy
            ? 'No workmanship warranty — this estimate predates job-type warranties; re-create it from Job Templates to attach one.'
            : 'No workmanship warranty — this job type carries none, or the repair was quoted without one.') +
        '</div></div></div>';
    }
    // Another company (2026-11-17): its OWN enabled tiers, names and
    // workmanship sentence — the same tenant-rules answer the fill step
    // prints — never NBD's labor-year ladder or TAMKO HailGuard. Same test
    // as the fill step's _wTenant, so NBD (or no rules loaded) is unchanged.
    var _tr = window.NBDTenantRules;
    if (_tr && typeof _tr.isPlatformTenant === 'function' && _tr.isPlatformTenant() === false) {
      var order = (typeof _tr.tierOrder === 'function') ? _tr.tierOrder() : [];
      // Selected only when the value IS one of its tiers: no card is shown
      // picked for a value that would print something else.
      var tcur = String(value || '').toLowerCase();
      var tcards = order.map(function (id) {
        var name = (typeof _tr.labelOverride === 'function' && _tr.labelOverride(id)) || id;
        var lines = (typeof _tr.warrantyLines === 'function') ? _tr.warrantyLines({ tier: id, isNbd: false }) : null;
        var work = (lines && lines.workmanship) || '';
        return '<div class="dpf-warranty-card' + (id === tcur ? ' selected' : '') + '" data-warranty-field="' + esc(field.key) + '" data-warranty-tier="' + esc(id) + '">' +
          '<div class="dpf-warranty-name">' + esc(name) + '</div>' +
          '<div class="dpf-warranty-tag">' + (work ? 'Workmanship warranty' : 'No workmanship warranty') + '</div>' +
          '<div class="dpf-warranty-desc">' + (work
            ? esc(work)
            : 'No workmanship warranty is set for this package, so the document prints none.') + '</div>' +
        '</div>';
      }).join('');
      return '<div class="dpf-warranty-grid">' + tcards + '</div>';
    }
    // GBB audit, 2026-09-09: was 5/10/20-year — see WARRANTY_TIER_OPTIONS above.
    // Five tiers since 2026-10-02; written labor years by package (Jo, 2026-10-06).
    var tiers = [
      { id: 'economy', name: 'Economy', tag: '1-Year Labor',              desc: '1-year workmanship (labor) warranty. Shingle manufacturer\'s standard limited warranty; no system warranty.' },
      { id: 'good',   name: 'Standard',  tag: '5-Year Labor',                desc: '5-year written workmanship (labor) warranty, non-transferable. Manufacturer warranty per package.' },
      { id: 'better', name: 'Preferred', tag: '10-Year Labor',               desc: '10-year written workmanship (labor) warranty, transferable to 1 subsequent owner. Manufacturer warranty per package.' },
      { id: 'best',   name: 'Elite',     tag: '20-Year Labor',               desc: '20-year written workmanship (labor) warranty, fully transferable + annual inspection. Manufacturer warranty per package.' },
      { id: 'beyond', name: 'Beyond', tag: '20-Year Labor + HailGuard',   desc: '20-year written workmanship (labor) warranty, fully transferable + annual inspection. TAMKO HailGuard shingles with TAMKO\'s hail warranty.' }
    ];
    var cur = (value || 'better').toLowerCase();
    var cards = tiers.map(function (t) {
      var sel = t.id === cur ? ' selected' : '';
      return '<div class="dpf-warranty-card' + sel + '" data-warranty-field="' + esc(field.key) + '" data-warranty-tier="' + t.id + '">' +
        '<div class="dpf-warranty-name">' + t.name + '</div>' +
        '<div class="dpf-warranty-tag">' + t.tag + '</div>' +
        '<div class="dpf-warranty-desc">' + t.desc + '</div>' +
      '</div>';
    }).join('');
    return '<div class="dpf-warranty-grid">' + cards + '</div>';
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 7: MODAL ASSEMBLY
  // ═══════════════════════════════════════════════════════════════

  /**
   * Render the Signers section: one checkbox row per signer in
   * state.signers (template defaults + any ad-hoc additions) plus an
   * "Add signer" dropdown. The selected signers flow into
   * mergedData.signers at submit() and become canvas blocks in the
   * generated doc. Returns '' if no signers (UI hidden entirely).
   */
  function renderSignersSection() {
    if (!Array.isArray(state.signers)) return '';
    var rowsHTML;
    if (state.signers.length === 0) {
      rowsHTML = '<div class="dpf-signers-empty">No signers configured. Use the picker below to add one if this document needs a signature.</div>';
    } else {
      rowsHTML = state.signers.map(function (s, idx) {
        var safeLabel = esc(s.label);
        var requiredTag = s.required ? '<span class="dpf-signer-required-tag">Required</span>' : '';
        var removeBtn = s.removable
          ? '<button type="button" class="dpf-signer-remove" data-dpf-signer-remove="' + idx + '" title="Remove signer">&times;</button>'
          : '<span style="display:inline-block;width:28px;flex-shrink:0;"></span>';
        return '<div class="dpf-signer-row" data-signer-idx="' + idx + '">' +
          '<input type="checkbox" data-dpf-signer-toggle="' + idx + '"' + (s.enabled ? ' checked' : '') + ' />' +
          '<input type="text" class="dpf-signer-label-input" data-dpf-signer-label="' + idx + '" value="' + safeLabel + '" />' +
          requiredTag +
          removeBtn +
        '</div>';
      }).join('');
    }

    var _roleOptions = coOwnerOn()
      ? SIGNER_ROLE_OPTIONS.slice(0, 1).concat([{ role: 'homeowner2', label: CO_OWNER_LABEL }], SIGNER_ROLE_OPTIONS.slice(1))
      : SIGNER_ROLE_OPTIONS;
    var addOptionsHTML = _roleOptions.map(function (o) {
      return '<option value="' + esc(o.role) + '">' + esc(o.label) + '</option>';
    }).join('');

    return '<div class="dpf-signers">' +
      '<div class="dpf-signers-head">' +
        '<h3 class="dpf-signers-title">Signers</h3>' +
        '<div class="dpf-signers-help">Each enabled signer becomes a sign-here box in the generated document. Uncheck to skip, edit labels inline, or add another with the picker below.</div>' +
      '</div>' +
      '<div class="dpf-signers-body">' +
        rowsHTML +
        '<div class="dpf-signer-add">' +
          '<label for="dpf-add-signer">Add signer:</label>' +
          '<select id="dpf-add-signer" data-dpf-signer-add>' +
            '<option value="">&mdash; pick role &mdash;</option>' +
            addOptionsHTML +
          '</select>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function renderModal() {
    var schema = state.schema;
    var sectionsHTML = schema.sections.map(function (sec) {
      var collapsed = (sec.collapsed && !state.showAll) ? ' collapsed' : '';
      // The deposit note sits right under the last deposit field (2026-09-25).
      var lastDep = -1;
      if (state.deposit) sec.fields.forEach(function (f, i) { if (isDepositField(f)) lastDep = i; });
      var fieldsHTML = sec.fields.map(function (f, i) {
        return renderField(f, state.values[f.key]) +
          (i === lastDep ? '<div class="dpf-deposit-note" data-dpf-deposit-note>' + depositNoteHTML() + '</div>' : '');
      }).join('');
      return '<div class="dpf-section' + collapsed + '" data-section="' + esc(sec.id) + '">' +
        '<div class="dpf-section-head" data-section-toggle="' + esc(sec.id) + '">' +
          '<h3 class="dpf-section-title">' + esc(sec.title) + '</h3>' +
          '<span class="dpf-section-chevron">&#9660;</span>' +
        '</div>' +
        '<div class="dpf-section-body">' + fieldsHTML + '</div>' +
      '</div>';
    }).join('');

    var missingCount = countMissingRequired();
    var bannerHTML = missingCount > 0
      ? '<div class="dpf-required-banner"><span style="font-size:14px;">&#9888;</span><span><strong>' + missingCount + ' required field' + (missingCount > 1 ? 's' : '') + '</strong> need attention before generating.</span></div>'
      : '<div class="dpf-required-banner hidden"></div>';

    // Address-completeness warning. Soft-blocks the first submit; the
    // button becomes GENERATE ANYWAY so a thin address can never leave
    // silently, but a genuinely street-less Thumbtack lead is not a
    // dead end.
    var softHTML = state.softIssues.length
      ? '<div class="dpf-required-banner" style="border-color:color-mix(in srgb, var(--red,#E05252) 35%, transparent);color:var(--red,#E05252);">' +
          '<span style="font-size:14px;">&#9888;</span><span><strong>Check the address before this goes out.</strong> ' +
          state.softIssues.map(function (i) { return esc(i.label) + ' ' + esc(i.message); }).join('; ') +
          '.</span></div>'
      : '';

    // Kentucky insurance job: the blocking address note in red, the deposit
    // warning in amber (2026-09-27).
    var legalHTML = (state.legalNotes || []).map(function (n) {
      var red = n.level === 'block';
      return '<div class="dpf-required-banner" data-dpf-legal="' + (red ? 'block' : 'warn') + '" style="border-color:color-mix(in srgb, ' +
        (red ? 'var(--red,#E05252)' : 'var(--orange,#BD5728)') + ' 35%, transparent);color:' +
        (red ? 'var(--red,#E05252)' : 'var(--orange,#BD5728)') + ';">' +
        '<span style="font-size:14px;">&#9888;</span><span>' + (red ? '<strong>Cannot send yet.</strong> ' : '<strong>Kentucky insurance job.</strong> ') +
        esc(n.message) + '</span></div>';
    }).join('');

    var html =
      '<div class="dpf-overlay" id="' + MODAL_ID + '" data-dpf-overlay>' +
        '<div class="dpf-card" role="dialog" aria-labelledby="dpf-title">' +
          '<div class="dpf-header">' +
            '<div>' +
              '<h2 class="dpf-title" id="dpf-title">' + esc(schema.title) + '</h2>' +
              '<div class="dpf-subtitle">' + esc(schema.subtitle || 'Review before generating.') + '</div>' +
            '</div>' +
            '<div class="dpf-actions">' +
              '<button type="button" class="dpf-showall' + (state.showAll ? ' active' : '') + '" data-dpf-showall>' + (state.showAll ? 'Collapse' : 'Show all fields') + '</button>' +
              '<button type="button" class="dpf-icon-btn" data-dpf-close title="Close">&times;</button>' +
            '</div>' +
          '</div>' +
          '<div class="dpf-body">' +
            bannerHTML +
            legalHTML +
            softHTML +
            (state.type === 'proposal' ? '<div data-dpf-said-host>' + saidHtml() + '</div>' : '') +
            sectionsHTML +
            renderSignersSection() +
          '</div>' +
          '<div class="dpf-footer">' +
            '<button type="button" class="dpf-btn-cancel" data-dpf-close>Cancel</button>' +
            '<button type="button" class="dpf-btn-submit" data-dpf-submit>' + (state.softIssues.length ? 'Generate Anyway &rarr;' : 'Generate Document &rarr;') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    // Remove any prior modal before re-inserting
    var prior = document.getElementById(MODAL_ID);
    if (prior) prior.remove();

    var wrap = document.createElement('div');
    wrap.innerHTML = html;
    document.body.appendChild(wrap.firstChild);
    bindModalEvents();
  }

  function countMissingRequired() {
    var n = 0;
    Object.keys(state.fieldIndex).forEach(function (k) {
      var f = state.fieldIndex[k];
      if (fieldRequired(f) && isEmpty(state.values[k])) n++;
    });
    return n;
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 8: EVENT BINDING
  // ═══════════════════════════════════════════════════════════════

  /**
   * Bind events once using delegation at the modal root. Because all
   * handlers live on the root, a partial re-render via redrawField()
   * does not require rebinding — the fresh child elements are picked
   * up automatically by event bubbling.
   */
  function bindModalEvents() {
    var modal = document.getElementById(MODAL_ID);
    if (!modal) return;

    // Remove any prior keydown handler (safe no-op if not attached)
    // then attach a fresh one so Esc only closes the current modal.
    document.removeEventListener('keydown', escHandler);
    document.addEventListener('keydown', escHandler);

    // Click delegation (handles overlay close, buttons, photo/warranty cards)
    modal.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      // Overlay backdrop click closes (only if clicking exactly the overlay)
      if (t.hasAttribute && t.hasAttribute('data-dpf-overlay')) { close(); return; }

      var closeBtn = t.closest ? t.closest('[data-dpf-close]') : null;
      if (closeBtn) { close(); return; }

      var showAllBtn = t.closest ? t.closest('[data-dpf-showall]') : null;
      if (showAllBtn) {
        state.showAll = !state.showAll;
        renderModal();
        return;
      }

      var saidBtn = t.closest ? t.closest('[data-dpf-said-copy]') : null;
      if (saidBtn) { said.copy(saidBtn.getAttribute('data-dpf-said-copy')); return; }

      var secHead = t.closest ? t.closest('[data-section-toggle]') : null;
      if (secHead) {
        var sec = secHead.closest('.dpf-section');
        if (sec) sec.classList.toggle('collapsed');
        return;
      }

      // Signer remove
      var sigRemove = t.closest ? t.closest('[data-dpf-signer-remove]') : null;
      if (sigRemove) {
        var rmIdx = parseInt(sigRemove.getAttribute('data-dpf-signer-remove'), 10);
        if (!isNaN(rmIdx) && state.signers[rmIdx] && state.signers[rmIdx].removable) {
          state.signers.splice(rmIdx, 1);
          renderModal();
        }
        return;
      }

      // Line item buttons
      var overrideBtn = t.closest ? t.closest('[data-li-override]') : null;
      if (overrideBtn) {
        var k1 = overrideBtn.getAttribute('data-li-override');
        state.lineItemsMode[k1] = 'override';
        redrawField(k1);
        return;
      }
      var revertBtn = t.closest ? t.closest('[data-li-revert]') : null;
      if (revertBtn) {
        var k2 = revertBtn.getAttribute('data-li-revert');
        var est = pickPreflightEstimate();
        state.values[k2] = mapEstimateLineItems(est);
        state.lineItemsMode[k2] = 'locked';
        redrawField(k2);
        return;
      }
      var addBtn = t.closest ? t.closest('[data-li-add]') : null;
      if (addBtn) {
        var k3 = addBtn.getAttribute('data-li-add');
        var arr3 = Array.isArray(state.values[k3]) ? state.values[k3].slice() : [];
        arr3.push({ description: '', qty: 1, unit: 'ea', rate: 0, total: 0 });
        state.values[k3] = arr3;
        redrawField(k3);
        return;
      }
      var removeBtn = t.closest ? t.closest('[data-li-remove]') : null;
      if (removeBtn) {
        var k4 = removeBtn.getAttribute('data-li-remove');
        var idx4 = parseInt(removeBtn.getAttribute('data-idx'), 10);
        var arr4 = Array.isArray(state.values[k4]) ? state.values[k4].slice() : [];
        arr4.splice(idx4, 1);
        state.values[k4] = arr4;
        redrawField(k4);
        return;
      }
      var saveEstBtn = t.closest ? t.closest('[data-li-save-est]') : null;
      if (saveEstBtn) {
        var k5 = saveEstBtn.getAttribute('data-li-save-est');
        saveLineItemsToEstimate(k5);
        return;
      }

      // Scope list
      var scopeAdd = t.closest ? t.closest('[data-scope-add]') : null;
      if (scopeAdd) {
        var k6 = scopeAdd.getAttribute('data-scope-add');
        var arr6 = Array.isArray(state.values[k6]) ? state.values[k6].slice() : [];
        arr6.push('');
        state.values[k6] = arr6;
        redrawField(k6);
        return;
      }
      var scopeRem = t.closest ? t.closest('[data-scope-remove]') : null;
      if (scopeRem) {
        var k7 = scopeRem.getAttribute('data-scope-remove');
        var idx7 = parseInt(scopeRem.getAttribute('data-idx'), 10);
        var arr7 = Array.isArray(state.values[k7]) ? state.values[k7].slice() : [];
        arr7.splice(idx7, 1);
        if (arr7.length === 0) arr7.push('');
        state.values[k7] = arr7;
        redrawField(k7);
        return;
      }

      // Photo selector
      var photoCell = t.closest ? t.closest('[data-photo-field]') : null;
      if (photoCell) {
        var k8 = photoCell.getAttribute('data-photo-field');
        var id8 = photoCell.getAttribute('data-photo-id');
        var current = Array.isArray(state.values[k8]) ? state.values[k8].slice() : [];
        var ids = current.map(function (p) { return typeof p === 'string' ? p : (p && p.id); });
        var pos = ids.indexOf(id8);
        if (pos === -1) {
          var photo = (window._allPhotos || []).find(function (p) { return p.id === id8; });
          if (photo) current.push(photo);
        } else {
          current.splice(pos, 1);
        }
        state.values[k8] = current;
        redrawField(k8);
        return;
      }

      // Warranty tier card
      var warrantyCard = t.closest ? t.closest('[data-warranty-field]') : null;
      if (warrantyCard) {
        var k9 = warrantyCard.getAttribute('data-warranty-field');
        var tier = warrantyCard.getAttribute('data-warranty-tier');
        state.values[k9] = tier;
        redrawField(k9);
        return;
      }

      // Submit
      var submitBtn = t.closest ? t.closest('[data-dpf-submit]') : null;
      if (submitBtn) {
        submit();
        return;
      }
    });

    // Input delegation — handles all simple fields (text/textarea/select/etc)
    // plus line-items and scope-list inputs
    var inputHandler = function (e) {
      var el = e.target;
      if (!el) return;

      // Signer checkbox toggle
      if (el.hasAttribute && el.hasAttribute('data-dpf-signer-toggle')) {
        var sIdx = parseInt(el.getAttribute('data-dpf-signer-toggle'), 10);
        if (!isNaN(sIdx) && state.signers[sIdx]) state.signers[sIdx].enabled = !!el.checked;
        return;
      }

      // Signer label text change
      if (el.hasAttribute && el.hasAttribute('data-dpf-signer-label')) {
        var lIdx = parseInt(el.getAttribute('data-dpf-signer-label'), 10);
        if (!isNaN(lIdx) && state.signers[lIdx]) state.signers[lIdx].label = el.value;
        return;
      }

      // Add signer dropdown
      if (el.hasAttribute && el.hasAttribute('data-dpf-signer-add')) {
        var role = el.value;
        if (!role) return;
        el.value = ''; // reset so the same role can be added again
        var added = signerToAdd(state.signers, role);
        var pushSigner = function (label) {
          state.signers.push({
            role: added.role,
            label: label,
            required: added.required,
            enabled: true,
            removable: true,
          });
          renderModal();
        };
        if (role === 'other') {
          window.nbdPrompt('Label for this signer (e.g. "Project Manager"):', '').then(function (custom) {
            if (custom === null) return; // cancelled
            pushSigner(custom.trim() || 'Signer');
          });
          return;
        }
        pushSigner(added.label);
        return;
      }

      // Simple field
      if (el.hasAttribute && el.hasAttribute('data-field')) {
        var key = el.getAttribute('data-field');
        var v;
        if (el.type === 'checkbox') v = el.checked;
        else if (el.type === 'number') v = el.value === '' ? '' : parseFloat(el.value);
        else v = el.value;
        state.values[key] = v;
        if (key === 'payment1Date') state.payment1DateEntered = true;
        updateFieldMissingState(key);
        said.refresh();
        // Deposit rule (2026-09-25): an untouched deposit follows the price;
        // the note re-states the plan on every price or deposit edit.
        if (state.deposit && (key === 'totalPrice' || Object.prototype.hasOwnProperty.call(state.deposit.defaults, key))) {
          refreshDepositDefaults(modal);
          updateDepositNote(modal);
        }
        return;
      }

      // Line item cell
      if (el.hasAttribute && el.hasAttribute('data-li-field')) {
        var key2 = el.getAttribute('data-li-field');
        var prop = el.getAttribute('data-li-prop');
        var idx = parseInt(el.getAttribute('data-idx'), 10);
        var arr = Array.isArray(state.values[key2]) ? state.values[key2] : [];
        if (!arr[idx]) arr[idx] = {};
        var v2 = el.value;
        if (prop === 'qty' || prop === 'rate' || prop === 'total') {
          v2 = v2 === '' ? '' : parseFloat(v2);
        }
        arr[idx][prop] = v2;
        if (prop === 'qty' || prop === 'rate') {
          var qty = parseFloat(arr[idx].qty) || 0;
          var rate = parseFloat(arr[idx].rate) || 0;
          arr[idx].total = qty * rate;
          var totalEl = modal.querySelector('[data-li-field="' + CSS.escape(key2) + '"][data-li-prop="total"][data-idx="' + idx + '"]');
          if (totalEl) totalEl.value = (qty * rate).toFixed(2);
        }
        state.values[key2] = arr;
        updateLineItemsGrandTotal(key2);
        said.refresh();
        return;
      }

      // Scope list item
      if (el.hasAttribute && el.hasAttribute('data-scope-field')) {
        var key3 = el.getAttribute('data-scope-field');
        var idx3 = parseInt(el.getAttribute('data-idx'), 10);
        var arr3 = Array.isArray(state.values[key3]) ? state.values[key3].slice() : [];
        arr3[idx3] = el.value;
        state.values[key3] = arr3;
        said.refresh();
        return;
      }
    };
    modal.addEventListener('input', inputHandler);
    modal.addEventListener('change', inputHandler);
  }

  function escHandler(e) {
    if (e.key === 'Escape' && state.open) close();
  }

  function updateFieldMissingState(key) {
    var wrap = document.querySelector('[data-field-wrap="' + CSS.escape(key) + '"]');
    if (!wrap) return;
    var f = state.fieldIndex[key];
    if (!f) return;
    if (fieldRequired(f) && isEmpty(state.values[key])) wrap.classList.add('missing');
    else wrap.classList.remove('missing');
    // Update banner count
    var banner = document.querySelector('#' + MODAL_ID + ' .dpf-required-banner');
    if (banner) {
      var n = countMissingRequired();
      if (n > 0) {
        banner.classList.remove('hidden');
        banner.innerHTML = '<span style="font-size:14px;">&#9888;</span><span><strong>' + n + ' required field' + (n > 1 ? 's' : '') + '</strong> need attention before generating.</span>';
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  function updateLineItemsGrandTotal(key) {
    var modal = document.getElementById(MODAL_ID);
    if (!modal) return;
    var arr = state.values[key] || [];
    var total = arr.reduce(function (sum, it) {
      var t = parseFloat(it.total);
      if (isNaN(t)) t = (parseFloat(it.qty) || 0) * (parseFloat(it.rate) || 0);
      return sum + t;
    }, 0);
    var wrap = modal.querySelector('[data-field-wrap="' + CSS.escape(key) + '"]');
    if (!wrap) return;
    var el = wrap.querySelector('.dpf-li-total-final');
    if (el) el.textContent = fmtCurrency(total);
  }

  /**
   * Re-render a single field in place (for structural changes like
   * adding/removing rows). Event listeners live on the modal root via
   * delegation, so no rebinding is needed after replacing children.
   */
  function redrawField(key) {
    var wrap = document.querySelector('[data-field-wrap="' + CSS.escape(key) + '"]');
    if (!wrap) return;
    var f = state.fieldIndex[key];
    if (!f) return;
    var fragment = document.createElement('div');
    fragment.innerHTML = renderField(f, state.values[key]);
    var newEl = fragment.firstChild;
    wrap.parentNode.replaceChild(newEl, wrap);
    updateLineItemsGrandTotal(key);
    updateFieldMissingState(key);
  }

  // ── Said on a call, not in this proposal (Call to Close P1, 2026-11-09) ──
  // call-to-close-logic.js (lazy) reads the lead's call briefs and compares
  // what a call said the work includes (fixed phrases, accepted promises and
  // grounded mentions only; no model call) with this proposal. Each item
  // shows the words that were said and "Copy into scope", which only adds a
  // fixed phrase to the visible scope list: nothing is written until the
  // person presses Generate, and nothing here ever stops Generate (Q10).
  var CTC_JS = '/pro/js/call-to-close-logic.js?v=3';
  function saidProposal() {
    var v = state.values || {};
    return { projectDescription: v.projectDescription, scopeItems: v.scopeItems, termsNote: v.termsNote, lineItems: v.lineItems };
  }
  // Each load takes a ticket; close() and a newer load void the older ones,
  // so a reopen of the same lead never shows a stale result.
  var saidTicket = 0;
  async function loadSaid(leadId) {
    var mine = ++saidTicket;
    try {
      if (!window.NBDCallToClose && window.ScriptLoader && typeof window.ScriptLoader.load === 'function') await window.ScriptLoader.load(CTC_JS);
      var C = window.NBDCallToClose;
      if (!C || !leadId) return;
      var cl = window._userClaims || {};
      var me = window.auth && window.auth.currentUser;
      var briefs = await C.loadLeadBriefs({
        db: window.db, collection: window.collection, query: window.query, where: window.where,
        getDocs: window.getDocs, doc: window.doc, getDoc: window.getDoc,
      }, { uid: me && me.uid, role: cl.role || '', companyId: cl.companyId || '' }, leadId);
      if (mine !== saidTicket || !state.open || state.type !== 'proposal' || state.customerId !== leadId) return;
      state.saidBriefs = briefs;
      state.callSaid = C.saidVsProposal(briefs, saidProposal());
      redrawSaid();
    } catch (_) { /* a help, never a gate */ }
  }
  function saidHtml() {
    var items = state.callSaid || [];
    if (!items.length) return '';
    return '<div class="dpf-said" role="group" aria-label="Said on a call, not in this proposal">' +
      '<div class="dpf-said-title">Said on a call, not in this proposal</div>' +
      '<div class="dpf-said-help">Copy what belongs into the scope list. The quotes are for you and never go on the document. Generate still works either way.</div>' +
      items.map(function (it) {
        return '<div class="dpf-said-row"><div><strong>' + esc(it.label) + '</strong><div class="dpf-said-quote">' +
          (it.quote ? '&ldquo;' + esc(it.quote) + '&rdquo;' : 'Mentioned on the call.') + '</div></div>' +
          '<button type="button" class="dpf-mini-btn" data-dpf-said-copy="' + esc(it.key) + '">Copy into scope</button></div>';
      }).join('') + '</div>';
  }
  function redrawSaid() {
    var host = document.querySelector('[data-dpf-said-host]');
    if (host) host.innerHTML = saidHtml();
  }
  var said = {
    html: saidHtml,
    load: loadSaid,
    // Recompute from the briefs already read (no new read): a row or a
    // description typed by hand clears its item without a Copy.
    refresh: function () {
      var C = window.NBDCallToClose;
      if (!C || state.type !== 'proposal' || !(state.saidBriefs || []).length) return;
      var next = C.saidVsProposal(state.saidBriefs, saidProposal());
      if (JSON.stringify(next) === JSON.stringify(state.callSaid || [])) return;
      state.callSaid = next;
      redrawSaid();
    },
    redraw: function (key) { redrawField(key); },
    copy: function (key) {
      var C = window.NBDCallToClose;
      var it = (state.callSaid || []).filter(function (x) { return x.key === key; })[0];
      if (!it || !C || !state.fieldIndex.scopeItems) return;
      state.values.scopeItems = C.copyIntoScope(state.values.scopeItems, it.phrase);
      state.callSaid = state.callSaid.filter(function (x) { return x.key !== key; });
      said.redraw('scopeItems');
      redrawSaid();
    },
  };

  // ═══════════════════════════════════════════════════════════════
  // SECTION 9: PERSISTENCE
  // ═══════════════════════════════════════════════════════════════

  /**
   * Split current values into leadUpdates vs docOverrides and persist.
   * @param {string} customerId
   * @param {object} leadUpdates
   * @param {string} docType
   * @param {object} docOverrides
   */
  async function applyDocEdits(customerId, leadUpdates, docType, docOverrides) {
    if (!customerId) return;
    if (!window.db || !window.doc || !window.updateDoc || !window.serverTimestamp) {
      console.warn('[DocPreflight] Firestore helpers missing; skipping persistence.');
      return;
    }
    // Firestore rejects `undefined` field values outright. A single undefined
    // edit (e.g. an emptied/optional inspection-report input) previously failed
    // the ENTIRE save with "Unsupported field value: undefined". Strip undefined
    // recursively so the valid edits still persist. (QA 2026-06-07, finding M-4.)
    function _stripUndefined(v) {
      if (Array.isArray(v)) return v.map(_stripUndefined);
      if (v && typeof v === 'object' && v.constructor === Object) {
        var o = {};
        Object.keys(v).forEach(function (k) { if (v[k] !== undefined) o[k] = _stripUndefined(v[k]); });
        return o;
      }
      return v;
    }
    var updates = {};
    Object.keys(leadUpdates || {}).forEach(function (k) {
      if (leadUpdates[k] !== undefined) updates[k] = _stripUndefined(leadUpdates[k]);
    });
    if (docOverrides && Object.keys(docOverrides).length) {
      updates['docOverrides.' + docType] = _stripUndefined(docOverrides);
    }
    // A preflight that persists `phone` back to the lead must refresh the
    // normalized inbound-SMS match key with it — incomingSMS queries leads
    // by phoneDigits and a bare phone write leaves a stale key. Canonical
    // transform — keep identical to functions/phone-utils.js.
    if (Object.prototype.hasOwnProperty.call(updates, 'phone')) {
      updates.phoneDigits = String(updates.phone || '').replace(/\D/g, '').replace(/^1/, '').slice(-10);
    }
    if (!Object.keys(updates).length) return;
    updates.updatedAt = window.serverTimestamp();
    try {
      await window.updateDoc(window.doc(window.db, 'leads', customerId), updates);
    } catch (err) {
      console.error('[DocPreflight] Persist failed', err);
      toast('Failed to save edits: ' + (err && err.message ? err.message : 'unknown error'), 'error');
      throw err;
    }
  }

  /**
   * Which estimate feeds document generation (audit 2026-08-02 + Jo
   * 2026-08-05): the lead's ★ Primary estimate (#1036/#1037) when it's set
   * and present, else [0] of _customerEstimates — which loadEstimates now
   * sorts createdAt DESC, so the fallback is deterministically the newest.
   * Declared once and used by ALL doc-preflight readers (revert, save-back,
   * hydrate) so a revert can never target a different doc than the save.
   */
  function pickPreflightEstimate() {
    var ests = window._customerEstimates || [];
    var primaryId = ((window._currentLead || window._leadDoc || {}).primaryEstimateId) || null;
    if (primaryId) {
      for (var i = 0; i < ests.length; i++) {
        if (String(ests[i].id) === String(primaryId)) return ests[i];
      }
    }
    // A quote still waiting on a pick has no price or lines for a document (two-option-logic.js).
    var R = window.NBDCustomerEstimateRows;
    for (var j = 0; j < ests.length; j++) {
      if (!(R && typeof R.pickState === 'function' && (R.pickState(ests[j]) || {}).open)) return ests[j];
    }
    return undefined;
  }

  /**
   * The estimate's own created day as YYYY-MM-DD (CRM-046 follow-up,
   * Lincoln's third look, 2026-12-14): its createdAt (a Firestore Timestamp,
   * a Date, an ISO string or epoch ms) read as a local calendar day, the
   * rule estimate-view.js applies to the same createdAt. null when absent.
   */
  function estimateIssuedYmd(est) {
    var c = est && est.createdAt;
    if (c == null || c === '') return null;
    // A bare day is taken as written: new Date('2026-11-20') is UTC midnight,
    // which reads as Nov 19 in the evening hours of a US time zone.
    if (typeof c === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c)) return c;
    var d = null;
    if (typeof c.toDate === 'function') d = c.toDate();
    else if (typeof c.seconds === 'number') d = new Date(c.seconds * 1000);
    else if (Object.prototype.toString.call(c) === '[object Date]' || typeof c === 'string' || typeof c === 'number') d = new Date(c);
    if (!d || typeof d.getTime !== 'function' || isNaN(d.getTime())) return null;
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /**
   * A re-totalled PRIMARY estimate moves the lead's jobValue (review R6-2-7,
   * 2026-10-07): the kanban, Home, Numbers and crm_summary read jobValue, not
   * the estimate. Same rules as window._saveEstimate's edit branch (R2-2-3):
   * only the lead's primary estimate, never a $0, only when it changed, and
   * best-effort — the estimate is already saved, so a lead-write failure
   * warns instead of failing the Save.
   */
  async function restampPrimaryJobValue(est, newTotal) {
    var lead = window._currentLead || window._leadDoc || null;
    var leadId = (est && est.leadId) || state.customerId || window._customerId || null;
    var newVal = Number(newTotal);
    if (!lead || !leadId || !est || String(lead.primaryEstimateId || '') !== String(est.id)) return;
    if (!isFinite(newVal) || newVal <= 0 || newVal === Number(lead.jobValue)) return;
    try {
      await window.updateDoc(window.doc(window.db, 'leads', leadId), {
        jobValue: newVal,
        lastEstimateAt: window.serverTimestamp ? window.serverTimestamp() : new Date()
      });
      lead.jobValue = newVal;
    } catch (err) {
      console.warn('[DocPreflight] lead jobValue re-stamp failed', err);
    }
  }

  /**
   * Save the current line-items state back onto the underlying estimate document.
   */
  async function saveLineItemsToEstimate(fieldKey) {
    // These lines came from the SIGNED price (review R6-2-2): saving them back
    // would overwrite the rep's unsigned revision with the signed scope.
    if (state.signedBill) {
      toast('These lines are the signed price. Change the estimate in the builder, then have the homeowner re-sign.', 'error');
      return;
    }
    var est = pickPreflightEstimate();
    if (!est || !est.id) {
      toast('No estimate found to update.', 'error');
      return;
    }
    // A builder estimate (rows) or a signed one is not re-priced from here —
    // see saveToEstimateBlock. Nothing is written.
    var blocked = saveToEstimateBlock(est);
    if (blocked) {
      toast(blocked, 'error');
      return;
    }
    if (!window.db || !window.doc || !window.updateDoc) {
      toast('Firestore not available.', 'error');
      return;
    }
    // Footing rows (Sales tax / Rounding, see isFootingRow) are re-derived
    // from subtotal/tax/grandTotal on every read; saved as plain lines they
    // would lose their code and print the tax twice on the next document.
    var items = withoutFootingRows(state.values[fieldKey] || []);
    var mapped = items.map(function (it) {
      var qty = parseFloat(it.qty) || 0;
      var rate = parseFloat(it.rate) || 0;
      var amount = parseFloat(it.total);
      if (isNaN(amount)) amount = qty * rate;
      return {
        description: it.description || '',
        quantity: qty,
        unit: it.unit || 'ea',
        unitPrice: rate,
        amount: amount
      };
    });
    var lineItemsTotal = mapped.reduce(function (s, i) { return s + (parseFloat(i.amount) || 0); }, 0);
    // V2-pkb (estimate-qa-2026-06-08): for PER-SQ estimates the grandTotal is
    // locked to the selected tier price — editing the internal line items here
    // must NOT overwrite it. (Detected via the saved priceMode/prices fields.)
    var perSqLocked = isPerSqEstimate(est);
    // grandTotal is the customer total — subtotal + tax + rounding / job
    // minimum. It was set to the bare line sum, so Save with no edits turned
    // a $525 estimate into $480 (2026-10-05). Unchanged lines keep the saved
    // totals; changed lines re-total by the quote's own rule.
    var linesChanged = lineItemsMoneyKey(items) !== lineItemsMoneyKey(withoutFootingRows(mapEstimateLineItems(est)));
    var totals = (!perSqLocked && linesChanged) ? quoteTotalsCents(est, lineItemsCents(items)) : null;
    var estUpdate = {
      lineItems: mapped,
      lineItemsTotal: lineItemsTotal,
      updatedAt: window.serverTimestamp ? window.serverTimestamp() : new Date()
    };
    if (totals) {
      estUpdate.subtotal = totals.subtotalCents / 100;
      estUpdate.tax = totals.taxCents / 100;
      estUpdate.grandTotal = totals.totalCents / 100;
      estUpdate.minJobApplied = totals.minJobApplied;
      // Keep the floor known after a re-total lifts the job above it.
      if (totals.floorCents > 0) estUpdate.minJobCharge = totals.floorCents / 100;
      // A quote once saved with its tax to be confirmed: papers made at the old price are out of date (held-tax.js).
      if (est.heldTax) {
        estUpdate.heldTaxKey = ['lines', totals.totalCents, Date.now()].join('|');
        estUpdate.heldTaxAt = estUpdate.updatedAt;
      }
    }
    try {
      await window.updateDoc(window.doc(window.db, 'estimates', est.id), estUpdate);
      if (window.NBDEstimateRecord) window.NBDEstimateRecord.afterSave({ id: est.id, prev: Object.assign({}, est), next: estUpdate });
      // Mutate cached copy so subsequent fields see it
      est.lineItems = mapped;
      est.lineItemsTotal = lineItemsTotal;
      if (totals) {
        est.subtotal = estUpdate.subtotal;
        est.tax = estUpdate.tax;
        est.grandTotal = estUpdate.grandTotal;
        est.minJobApplied = estUpdate.minJobApplied;
        if (estUpdate.heldTaxKey) est.heldTaxKey = estUpdate.heldTaxKey;
        if (estUpdate.minJobCharge != null) est.minJobCharge = estUpdate.minJobCharge;
        await restampPrimaryJobValue(est, estUpdate.grandTotal);
      }
      toast('Line items saved to estimate.', 'success');
    } catch (err) {
      console.error('[DocPreflight] Save to estimate failed', err);
      toast('Failed to save to estimate: ' + (err && err.message ? err.message : 'unknown error'), 'error');
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 10: OPEN / CLOSE / SUBMIT
  // ═══════════════════════════════════════════════════════════════

  /**
   * Open the pre-flight modal for a doc type.
   * @param {string} type      — doc type key
   * @param {string} customerId — current lead id
   */
  function open(type, customerId) {
    // Phase 5 (flag docClauseSetV1): register the flag-gated schemas before the lookup (a no-op with the flag off).
    try { if (window.NBDDocGen && typeof window.NBDDocGen.syncPhase5Types === 'function') window.NBDDocGen.syncPhase5Types(); } catch (_) { /* fall through to the lookup */ }
    if (!DOC_SCHEMAS[type]) {
      console.warn('[DocPreflight] No schema for type:', type, '— falling back to direct generate.');
      if (window.NBDDocGen && typeof window.NBDDocGen.generate === 'function') {
        var fallbackData = typeof window.getCustomerDocData === 'function' ? window.getCustomerDocData() : {};
        window.NBDDocGen.generate(type, fallbackData);
      }
      return;
    }

    injectStyles();

    // Hydrate context
    var lead = window._leadDoc || {};
    var estimate = pickPreflightEstimate() || null;
    // A bill (invoice / receipt) charges the SIGNED price until the homeowner
    // re-signs, however the estimate was edited since (review R6-2-2, Jo
    // 2026-10-07 — customer-estimate-rows.js signedView). Every other document
    // (a contract for the re-sign, a proposal) reads the estimate as saved.
    var signedBill = false;
    var _sp = window.NBDCustomerEstimateRows;
    if (estimate && (type === 'invoice' || type === 'receipt') && _sp && typeof _sp.hasUnsignedChanges === 'function'
        && _sp.hasUnsignedChanges(estimate)) {
      estimate = _sp.signedView(estimate);
      signedBill = true;
    }
    var photos = window._allPhotos || [];
    var overrides = (lead.docOverrides && lead.docOverrides[type]) || {};

    // Job-type workmanship warranty (2026-09-25): null for anything that is
    // not a Job Template estimate, so every other document is untouched.
    var _rowsApi = window.NBDCustomerEstimateRows;
    // A warranty certificate certifies what was SIGNED: a siding package (or
    // a tier) changed after signing never reaches it until the homeowner
    // re-signs (warrantyPackage locks at signing, Jo 2026-10-15).
    var _warrantyEst = estimate;
    if (estimate && type === 'warranty_certificate' && _sp && typeof _sp.hasUnsignedChanges === 'function'
        && _sp.hasUnsignedChanges(estimate)) {
      _warrantyEst = _sp.signedView(estimate);
    }
    var jobWarranty = (_rowsApi && typeof _rowsApi.estimateWarranty === 'function')
      ? _rowsApi.estimateWarranty(_warrantyEst) : null;
    // A warranty certificate for a job that carries no workmanship warranty
    // would certify a promise nobody made. Say so instead of opening.
    if (type === 'warranty_certificate' && jobWarranty && jobWarranty.text === '') {
      toast('This estimate carries no workmanship warranty, so there is no warranty to certify.', 'error');
      return;
    }

    var ctx = { lead: lead, estimate: estimate, photos: photos, overrides: overrides, jobWarranty: jobWarranty, depositDropped: [] };
    var schema = schemaFor(type);
    var values = {};
    var fieldIndex = {};
    var lineItemsMode = {};
    state.jobWarranty = jobWarranty;
    var jobGoverns = jobWarrantyGoverns();

    var depositFields = [];
    schema.sections.forEach(function (sec) {
      sec.fields.forEach(function (field) {
        fieldIndex[field.key] = field;
        if (field.type === 'line-items') lineItemsMode[field.key] = 'locked';
        // Deposit fields resolve below, once the price they follow is known.
        if (isDepositField(field)) { depositFields.push(field); return; }
        values[field.key] = resolveFieldValue(field, ctx);
        // The job type decides this warranty: no tier, and a tier saved on an
        // earlier document for this lead (docOverrides) must not come back.
        if (jobGoverns && field.type === 'warranty-tier') values[field.key] = '';
      });
    });

    // Deposit rule (review fix, 2026-09-25). The deposit fields derive from
    // the price THIS form shows — a saved Contract Price included — not from
    // lead.jobValue, so the prefill and the price never start out apart.
    // submit() re-asks the rule at the final price; the contract and the
    // proposal print its plan even though the proposal has no deposit field.
    state.deposit = null;
    if (depositFields.length || type === 'contract' || type === 'proposal') {
      if (Object.prototype.hasOwnProperty.call(values, 'totalPrice')) ctx.depositTotal = values.totalPrice;
      var depDefaults = {};
      var depPlan = depositPlanFor(ctx, ('depositTotal' in ctx) ? { total: ctx.depositTotal } : {});
      depositFields.forEach(function (field) {
        values[field.key] = resolveFieldValue(field, ctx);
        depDefaults[field.key] = depositFieldDefault(field.source, depPlan);
      });
      state.deposit = { ctx: { lead: lead, estimate: estimate }, defaults: depDefaults, dropped: ctx.depositDropped };
      // A saved Payment 1 Date nobody marked as entered is an old prefill.
      if (fieldIndex.payment1Date && firstDueBeforeWork(depPlan) && overrides.payment1DateEntered !== true) {
        values.payment1Date = resolveFieldValue(fieldIndex.payment1Date, Object.assign({}, ctx, { overrides: {} }));
      }
    }
    state.payment1DateEntered = !!fieldIndex.payment1Date && overrides.payment1DateEntered === true;

    state.open = true;
    state.type = type;
    state.customerId = customerId || window._customerId || null;
    state.schema = schema;
    state.values = values;
    state.fieldIndex = fieldIndex;
    // A reloaded Deposit Amount override restates the untouched terms
    // sentence before the form first shows it (2026-09-25).
    if (state.deposit) refreshDepositDefaults(null);
    state.lineItemsMode = lineItemsMode;
    state.showAll = false;
    // Per-open reset: an address warning acknowledged on the last document
    // must never carry into this one.
    state.softAck = false;
    state.softIssues = [];
    state.estimate = estimate;
    state.signedBill = signedBill;
    state.legalNotes = collectLegalNotes();

    // Seed signers from the template's defaultSigners (declared on the
    // NBDDocGen.DOCUMENT_TYPES entry). Each becomes a toggleable row;
    // the rep can uncheck, rename inline, or add ad-hoc signers.
    var docTypeEntry = (window.NBDDocGen && window.NBDDocGen.DOCUMENT_TYPES && window.NBDDocGen.DOCUMENT_TYPES[type]) || {};
    var defaults = (window.NBDDocGen && typeof window.NBDDocGen.defaultSignersFor === 'function')
      ? window.NBDDocGen.defaultSignersFor(type)
      : (Array.isArray(docTypeEntry.defaultSigners) ? docTypeEntry.defaultSigners : []);
    // De-brand the seeded labels. DOCUMENT_TYPES.defaultSigners carries NBD
    // defaults like "Authorized NBD Representative" and "NBD Inspector"; the
    // EMITTED pdf is already corrected, because renderSignatureBlock runs every
    // label through NBDDocGen._deBrandSignerLabel. This modal was the one place
    // that copied them raw, so a tenant saw the platform owner's name pre-filled
    // in his own signer box across 7 doc types. The chokepoint already exists —
    // it just was never called from here.
    var _deBrand = (window.NBDDocGen && typeof window.NBDDocGen._deBrandSignerLabel === 'function')
      ? window.NBDDocGen._deBrandSignerLabel.bind(window.NBDDocGen)
      : function (x) { return x; };
    state.signers = defaults.map(function (s) {
      return {
        role: s.role || 'signer',
        label: _deBrand(s.label || s.role || 'Signer'),
        required: s.required !== false,
        enabled: true,
        removable: false,
      };
    });

    state.callSaid = [];
    state.saidBriefs = [];
    renderModal();
    // Said vs. proposal: after the form is open, never before or instead of it.
    if (type === 'proposal') loadSaid(state.customerId);
  }

  function close() {
    var m = document.getElementById(MODAL_ID);
    if (m) m.remove();
    document.removeEventListener('keydown', escHandler);
    state.open = false;
    saidTicket++;
    state.type = null;
    state.schema = null;
    state.values = {};
    state.fieldIndex = {};
    state.jobWarranty = null;
    state.deposit = null;
    state.legalNotes = [];
    state.estimate = null;
  }

  /**
   * Validate, persist, and fire the document generator.
   */
  // Same key as script-loader.js's estimates bundle (tests/roof-details-on-contract-2026-12-28.test.js compares them).
  var SCOPE_JS = 'js/estimate-scope-standard.js?v=14';
  var LINE_VIEW_JS = 'js/estimate-line-view.js?v=1';

  /**
   * The lines a contract or proposal prints when the rep chose what the homeowner sees on each one
   * (estimate-line-view.js), or null. Lines and price still the estimate's own: exactly what its other papers print.
   * Reworded or repriced on this form: the same picks on this document's lines, checked against its own price.
   */
  function pickedLinesFor(est, items, price) {
    var V = window.NBDEstimateLineView, view = V && V.viewOf(est);
    if (!view) return null;
    var own = mapEstimateLineItems(est), list = Array.isArray(items) ? items : own;
    var names = function (l) { return l.map(function (i) { return String((i && i.description) || ''); }).join('\n'); };
    if (moneyCents(price) === estimateGrandCents(est) && names(list) === names(own) && lineItemsMoneyKey(list) === lineItemsMoneyKey(own)) return V.customerLines(est);
    return V.shape(list.map(function (i) {
      return { code: i.code, desc: i.description, qty: isFootingRow(i) ? '' : (i.qty != null ? i.qty : i.quantity || 1) + ' ' + (i.unit || 'ea'),
        rate: i.rate != null ? i.rate : i.unitPrice, total: lineItemCents(i) / 100 };
    }), view, moneyCents(price));
  }

  /**
   * The same for an invoice, which prints its own Subtotal, tax and total: the lines (and section totals) only.
   * Its lines never carry the tax and rounding rows, so they are checked against each other, not the price.
   */
  function pickedInvoiceLinesFor(est, items) {
    var V = window.NBDEstimateLineView, view = V && V.viewOf(est);
    if (!view) return null;
    var own = withoutFootingRows(mapEstimateLineItems(est)), list = Array.isArray(items) ? items : own;
    var names = function (l) { return l.map(function (i) { return String((i && i.description) || ''); }).join('\n'); };
    var p = (names(list) === names(own) && lineItemsMoneyKey(list) === lineItemsMoneyKey(own))
      ? V.customerLines(est) : pickedLinesFor(est, list, lineItemsCents(list) / 100);
    if (!p) return null;
    var rows = p.rows.filter(function (r) { return r.k !== 'sub' && r.k !== 'foot'; });
    return { show: p.show, numbers: p.numbers, amounts: rows.some(function (r) { return !!r.amount; }), rows: rows };
  }

  async function submit() {
    // A money or number box holding something that isn't a number reads as
    // blank to the page, so a typo silently became $0 on a signed change order
    // (Grok QA 2026-12-20). Name the box and stop instead.
    var notNumbers = [];
    var _root = document.getElementById(MODAL_ID);
    if (_root && _root.querySelectorAll) {
      Array.prototype.forEach.call(_root.querySelectorAll('input[type="number"][data-field]'), function (el) {
        if (el.validity && el.validity.badInput) {
          var fk = el.getAttribute('data-field');
          var fdef = state.fieldIndex[fk];
          notNumbers.push((fdef && fdef.label) || fk);
        }
      });
    }
    if (notNumbers.length) {
      toast('Enter a number in: ' + notNumbers.join(', '), 'error');
      return;
    }

    // A thank-you letter asks for a review: Yelp forbids asking, so no Yelp link goes on one.
    var RE = window.ReviewEngine;
    var badLink = state.fieldIndex.reviewLink && RE && RE.linkProblem ? RE.linkProblem(state.values.reviewLink) : '';
    if (badLink) {
      toast(badLink, 'error');
      return;
    }

    var late = dayTooFar(state.fieldIndex, state.values);
    if (late) {
      toast('Pick a last day no more than a year from now in: ' + late, 'error');
      return;
    }

    // Validate required fields
    var missing = [];
    Object.keys(state.fieldIndex).forEach(function (k) {
      var f = state.fieldIndex[k];
      if (fieldRequired(f) && isEmpty(state.values[k])) missing.push(f.label);
    });
    if (missing.length) {
      toast('Missing required fields: ' + missing.join(', '), 'error');
      // Re-run render to highlight missing and expand their sections
      state.showAll = true;
      renderModal();
      return;
    }

    // Kentucky insurance contract / proposal (2026-09-27): re-read against
    // the address as typed now. No business address → blocked (KRS 367.624);
    // the deposit warning stays on screen but never blocks.
    state.legalNotes = collectLegalNotes();
    var legalBlock = state.legalNotes.filter(function (n) { return n.level === 'block'; })[0];
    if (legalBlock) {
      toast(legalBlock.message, 'error');
      renderModal();
      return;
    }

    // Address completeness. Present but undeliverable addresses used to
    // sail through because `required` only tests non-empty. First submit
    // surfaces the problem and re-renders; a second, deliberate click
    // proceeds. Acknowledgement is per-open(), so it cannot carry over.
    var soft = collectSoftIssues();
    if (soft.length && !state.softAck) {
      state.softIssues = soft;
      state.softAck = true;
      state.showAll = true;
      toast('Address looks incomplete — review, then click again to generate anyway', 'error');
      renderModal();
      return;
    }

    // Split updates by persist destination
    var leadUpdates = {};
    var docOverrides = {};
    var mergedData = {};
    Object.keys(state.fieldIndex).forEach(function (k) {
      var f = state.fieldIndex[k];
      var v = state.values[k];
      mergedData[k] = v;
      if (f.persist === PERSIST.LEAD) {
        leadUpdates[k] = v;
      } else if (f.persist === PERSIST.DOCUMENT) {
        docOverrides[k] = v;
      }
    });

    // Job-type warranty: the renderers print this sentence ('' = none) in
    // place of a tier's lifetime wording (document-generator.js
    // renderWarrantyFor, the warranty certificate, the server contract).
    if (jobWarrantyGoverns()) {
      mergedData.warrantyTier = '';
      mergedData.workmanshipWarranty = state.jobWarranty.text;
      mergedData.workmanshipWarrantyYears = state.jobWarranty.years;
      mergedData.warrantyKind = state.jobWarranty.kind;
    }

    // Deposit plan (2026-09-25; review fixes the same day) for the documents
    // that state payment terms: deposit-rule.js at the FINAL price, with a
    // Deposit Amount the rep actually edited as the rep override (never below
    // an insurance deductible). The server contract turns it into its
    // Payment Schedule table; the proposal prints its sentence.
    if (state.deposit) {
      // Catch the price up first: a field still at its default follows it,
      // even when the price changed without an input event.
      refreshDepositDefaults(null);
      var _dpKeys = Object.keys(state.deposit.defaults);
      var _dpTouched = {};
      _dpKeys.forEach(function (k) {
        _dpTouched[k] = depositTouched(k);
        mergedData[k] = state.values[k];
      });
      var _dpRule = depositPlanFor(state.deposit.ctx, { total: mergedData.totalPrice });
      var _dpPlan = currentDepositPlan();
      _dpKeys.forEach(function (k) {
        // Untouched: not a per-doc override. It is re-derived next time, so
        // it can never come back after the price, job type or claim moves.
        if (!_dpTouched[k]) delete docOverrides[k];
      });
      // Edited: saved with the basis it was set against, and reloaded only
      // while that basis still holds (resolveDepositField).
      if (_dpKeys.some(function (k) { return _dpTouched[k]; }) && depositBasisOf(_dpRule)) {
        docOverrides.depositBasis = depositBasisOf(_dpRule);
      }

      if ((state.type === 'contract' || state.type === 'proposal')
          && _dpPlan && _dpPlan.totalCents > 0 && window.NBDDepositRule) {
        mergedData.depositPlan = window.NBDDepositRule.toStored(_dpPlan);
        // The figure the plan settled on (an override below a deductible is
        // raised to it), so nothing downstream reads a different number.
        if (state.fieldIndex.depositAmount) mergedData.depositAmount = (_dpPlan.depositCents / 100).toFixed(2);
        // An untouched terms paragraph states the FINAL plan (an edited
        // Deposit Amount included), never an earlier default.
        if (state.fieldIndex.paymentSchedule && !_dpTouched.paymentSchedule) mergedData.paymentSchedule = _dpPlan.summary;
      }

      if (state.fieldIndex.payment1Date) {
        if (state.payment1DateEntered) docOverrides.payment1DateEntered = true;
        else if (firstDueBeforeWork(_dpRule)) delete docOverrides.payment1Date;
        _dpTouched.payment1Date = state.payment1DateEntered;
      }

      if (state.type === 'payment_agreement' && _dpRule && _dpRule.totalCents > 0) {
        applyPaymentAgreementPlan(mergedData, _dpRule, _dpTouched);
      }
    }

    // Derive extra fields the templates expect
    hydrateDerivedFields(mergedData);

    // Which law the document is written under (ky-insurance-law.js). The
    // generator re-derives it too and only ever ADDS a Kentucky signal.
    var _jur = legalJurisdiction();
    if (_jur) mergedData.jurisdiction = _jur;

    // Fail-closed send check (flag docEvidenceFoundation, default OFF): the same check
    // NBDDocGen.generate() runs, asked here first so a contract with a blank price,
    // address, name, mailing address, entity name, start or completion keeps this modal
    // open with the list of what is missing instead of closing it on a refusal.
    if (window.NBDDocGen && typeof window.NBDDocGen._docSendGate === 'function'
        && !window.NBDDocGen._docSendGate(state.type, mergedData, '')) {
      return;
    }

    // Co-owners (flag docClauseSetV1, Q52): a second owner on the lead (or typed above) means the co-owner signs too.
    // Adds the co-owner row, or keeps this modal open when it was switched off. Flag off: returns the list untouched.
    if (Array.isArray(state.signers) && state.signers.length) {
      var _coName = mergedData.secondOwnerName != null ? mergedData.secondOwnerName
        : (((window._currentLead || window._leadDoc || {}).secondOwnerName) || '');
      var _co = ensureCoOwner(state.signers, _coName, state.type);
      if (_co.error) { toast(_co.error, 'error'); return; }
      state.signers = _co.signers;
    }

    // Attach signers chosen in the modal. The document generator
    // checks for data.signers and emits interactive canvas blocks
    // when present (bypassing the server-render path so the canvases
    // make it into the rendered HTML).
    if (Array.isArray(state.signers) && state.signers.length) {
      var activeSigners = state.signers
        .filter(function (s) { return s.enabled !== false; })
        .map(function (s) {
          return {
            role: s.role,
            label: (s.label || '').trim() || s.role,
            required: !!s.required,
          };
        });
      if (activeSigners.length) mergedData.signers = activeSigners;
    }

    // Persist
    var submitBtn = document.querySelector('[data-dpf-submit]');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Saving...'; }

    try {
      if (state.customerId) {
        await applyDocEdits(state.customerId, leadUpdates, state.type, docOverrides);
      }
    } catch (err) {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Generate Document →'; }
      return;
    }

    // The contract states the roof details picked on its estimate (valleys, pipe boot color, drip edge color) in the
    // quote's words, from the estimate builder's file, loaded only here. No wording, no contract: never one that
    // quietly leaves them out.
    if (state.type === 'contract' && state.estimate && state.estimate.roofDetails) {
      if (!window.NBDEstimateScope && window.ScriptLoader) await window.ScriptLoader.load(SCOPE_JS);
      if (!window.NBDEstimateScope) {
        toast('The roof details on this estimate did not load. Check your connection and try again.', 'error');
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Generate Document →'; }
        return;
      }
      mergedData.roofDetails = state.estimate.roofDetails;
    }

    // What the rep chose to show on each line of this estimate. Same rule: without the reader, no document, because the
    // plain table would print the numbers that were turned off.
    if (['contract', 'proposal', 'invoice'].indexOf(state.type) !== -1 && state.estimate && state.estimate.lineView) {
      if (!window.NBDEstimateLineView && window.ScriptLoader) await window.ScriptLoader.load(LINE_VIEW_JS);
      if (!window.NBDEstimateLineView) {
        toast('What to show on each line did not load. Check your connection and try again.', 'error');
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Generate Document →'; }
        return;
      }
      var _picked = state.type === 'invoice' ? pickedInvoiceLinesFor(state.estimate, state.values.lineItems)
        : pickedLinesFor(state.estimate, state.values.lineItems, state.values.totalPrice);
      if (_picked) mergedData.customerLines = _picked;
    }

    // Which customer this document is for (Grok QA 2026-12-20, P0). generate()
    // files the document on leads/{id}/documents only when it knows the lead:
    // data.leadId, data.customer.id, else window._customerId, which only the
    // customer page sets. Opened from the dashboard (Documents window, a
    // pipeline card), mergedData carried none of them, so "Save to Customer"
    // filed nothing and the invoice was gone after a reload.
    if (state.customerId && !mergedData.leadId) mergedData.leadId = state.customerId;

    // The estimate this paper is made from, and which price and address it had (held-tax.js): saved with the document, so a
    // later correction is judged against this one (functions/signed-work.js).
    if (state.estimate && state.estimate.id) mergedData.madeFrom = { estimateId: String(state.estimate.id), key: String(state.estimate.heldTaxKey || '') };

    // Fire generator
    if (window.NBDDocGen && typeof window.NBDDocGen.generate === 'function') {
      try {
        window.NBDDocGen.generate(state.type, mergedData);
      } catch (err) {
        console.error('[DocPreflight] Generator threw', err);
        toast('Generator failed: ' + (err && err.message ? err.message : 'unknown error'), 'error');
      }
    } else {
      toast('Document generator not loaded.', 'error');
    }

    // Log the generated doc in the history list if helper exists
    // (customer-tasks-ui.js — customer.html only, registry-only since Globals
    // Tranche 3 T3-C, 2026-09-18; absent on dashboard.html → no-op, as before).
    var _logDocReg = window.__NBD_CALL_REGISTRY;
    if (_logDocReg && typeof _logDocReg.logGeneratedDoc === 'function') {
      try { _logDocReg.logGeneratedDoc(state.type, mergedData); } catch (e) { /* ignore */ }
    }

    close();
  }

  /**
   * Payment Agreement rows from the deposit rule (review fix, 2026-09-25).
   * Payment 1 is named for what it is (the deductible on a claim, else the
   * deposit); an untouched Payment 2 on a claim is the ACV check, due when
   * the carrier releases it; and the balance becomes the final payment, so
   * the schedule foots to the total. The schema never collected a final
   * payment, so every agreement printed a "does not match" warning under a
   * schedule that stopped at the deposit. Additive only: a value the data
   * already carries is kept.
   */
  function applyPaymentAgreementPlan(data, plan, touched) {
    // The contract's schedule (2026-12-27): a deposit due before work begins,
    // not a deductible due the day the paper is made.
    // A cash deposit is due then too; its balance keeps the cash words.
    var schedule = plan.rule === 'insurance-schedule';
    var ins = plan.mode === 'insurance' && !schedule;
    if (firstDueBeforeWork(plan)) {
      // Payment 1 Date prefills with today; a date the rep entered prints as
      // entered, today's included.
      if (data.depositDue == null && (isEmpty(data.payment1Date) || !(touched && touched.payment1Date))) {
        data.depositDue = 'Before work begins';
      }
      if (!isEmpty(data.payment2Amount) && data.progressDue == null && !data.payment2Date) {
        data.progressDue = 'When your materials are delivered or work begins';
      }
      if (schedule && data.finalDue == null) data.finalDue = 'When the work is complete';
    }
    if (data.depositLabel == null) data.depositLabel = ins ? 'Your deductible' : 'Deposit';
    if (ins && !(touched && touched.payment2Amount) && !isEmpty(data.payment2Amount)) {
      if (data.progressLabel == null) data.progressLabel = 'Insurance ACV payment (your carrier’s first check)';
      if (data.progressDue == null && !data.payment2Date) data.progressDue = 'When your carrier releases it';
    }
    var total = _depCents(data.totalPrice);
    var rest = (total == null) ? 0 : total - (_depCents(data.payment1Amount) || 0) - (_depCents(data.payment2Amount) || 0);
    if (data.finalAmount == null && rest > 0) {
      data.finalAmount = (rest / 100).toFixed(2);
      if (data.finalLabel == null) data.finalLabel = 'Balance';
      if (data.finalDue == null) {
        // ACV not known yet and no Payment 2: the balance still carries the
        // ACV check, so it says so (the rule's own wording).
        var bal = (plan.rows || []).filter(function (r) { return r && r.key === 'balance'; })[0];
        data.finalDue = (ins && !plan.acvKnown && isEmpty(data.payment2Amount) && bal && bal.due && bal.due !== 'On completion')
          ? bal.due : 'Upon project completion';
      }
    }
  }

  /**
   * Add template-convenience fields that the NBDDocGen templates expect
   * but that we don't expose directly in the schema.
   */
  function hydrateDerivedFields(data) {
    // Names
    if (!data.homeownerName) {
      data.homeownerName = ((data.firstName || '') + ' ' + (data.lastName || '')).trim();
    }
    data.customerName = data.homeownerName;
    data.claimantName = data.homeownerName;

    // Address aliases
    data.homeownerAddress = data.address || data.homeownerAddress || '';
    data.propertyAddress = data.address || '';

    // Extra properties worked under one job (Customer ET: 100 AND
    // 102 Kentucky Ave on invoice NBD-2026-0810-XXXX). Sourced from the lead
    // — the rep maintains them on the customer record, documents just
    // reflect them — so there is no per-document copy to drift. Always an
    // array; renderers omit the SERVICE LOCATIONS block when it is empty.
    if (!Array.isArray(data.serviceAddresses)) {
      var _lead = window._leadDoc || {};
      data.serviceAddresses = Array.isArray(_lead.serviceAddresses) ? _lead.serviceAddresses : [];
    }
    data.serviceAddresses = data.serviceAddresses
      .map(function (a) { return String(a == null ? '' : a).trim(); })
      .filter(Boolean);

    // Date fallback
    if (!data.date) {
      data.date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    }

    // ─── DocPreflight → renderer key bridges (contract audit 2026-06-25) ───
    // The preflight modal and several renderers grew divergent key vocabularies;
    // the only prior bridge was the name/address/totalPrice aliases below. Bridge
    // the rest here so rep-entered values actually reach the rendered document.
    // ADDITIVE ONLY — never clobber a value the doc already supplies, so a key
    // shared across doc types can't cross-contaminate (each fires only when its
    // source key is present, which is doc-type-specific). NUMERIC targets are
    // aliased HERE, before totalPrice is formatted to a "$..." string below,
    // because their renderers parseFloat() the raw value.
    if (data.totalAmount == null && data.totalPrice) data.totalAmount = data.totalPrice;            // payment_agreement reads d.totalAmount
    if (data.depositAmount == null && data.payment1Amount) data.depositAmount = data.payment1Amount; // payment_agreement
    if (data.progressAmount == null && data.payment2Amount) data.progressAmount = data.payment2Amount; // payment_agreement
    if (data.depositDue == null && data.payment1Date) data.depositDue = data.payment1Date;          // payment_agreement
    if (data.progressDue == null && data.payment2Date) data.progressDue = data.payment2Date;        // payment_agreement
    if (data.totalPrice == null && data.jobTotal) data.totalPrice = data.jobTotal;                  // financing_options reads d.totalPrice
    // Pure key renames (string/date display — no formatting dependency):
    if (data.projectDescription == null && data.projectScope) data.projectDescription = data.projectScope;             // scope_of_work
    if (data.workDescription == null && data.projectDescription) data.workDescription = data.projectDescription;        // before_after_report
    if (data.estimatedTimeline == null && data.timeline) data.estimatedTimeline = data.timeline;                       // scope_of_work
    if (data.changesDescription == null && data.changeDescription) data.changesDescription = data.changeDescription;    // change_order
    if (data.insuranceCompany == null && data.insCarrier) data.insuranceCompany = data.insCarrier;                     // supplement_request
    if (data.issueDate == null && data.installDate) data.issueDate = data.installDate;                                 // warranty_certificate
    // Job-type warranty (2026-09-25) wins over the tier bridges below: its
    // sentence, or null for none so contract.hbs drops the section instead of
    // printing a promise. warrantyTier is '' here, so neither bridge fires.
    if (data.warrantyTier && !roofTakesSystemPlus(state.estimate)) data.gafSystemPlus = false;                        // the on-screen warranty box (renderWarrantyBadge)
    if (data.warranty == null && typeof data.workmanshipWarranty === 'string') data.warranty = data.workmanshipWarranty || null;
    if (data.warranty == null && data.warrantyTier) {                                                                // contract (renderer's "5 · Warranty"
      // section is dropped entirely when warranty is null/empty). Mirrors
      // renderWarrantyBadge's composition. Five tiers since 2026-10-02.
      // Two separate lines (Jo, 2026-10-06): the workmanship warranty — NBD's
      // NBD Pledge, or another company's OWN configured sentence ('' = none,
      // never NBD's ladder) — and the manufacturer warranty THIS job bought
      // (the estimate's shingle + any extended manufacturer warranty sold).
      // Replaces the tier-guessed "Enhanced/Premium manufacturer coverage".
      var _wTR = window.NBDTenantRules;
      var _wTenant = !!(_wTR && typeof _wTR.isPlatformTenant === 'function' && _wTR.isPlatformTenant() === false);
      var _wEst = state.estimate || null;
      var _wLines = (_wTR && typeof _wTR.warrantyLines === 'function')
        ? _wTR.warrantyLines({ tier: data.warrantyTier, isNbd: !_wTenant, lineItems: manufacturerItems(_wEst), extendedWarranty: (_wEst && _wEst.extendedWarranty) || data.extendedWarranty || null })
        : null;
      data.warranty = _wTenant ? ((_wLines && _wLines.workmanship) || '') : warrantyForRoof(tierWarrantySentence(data.warrantyTier), _wEst);
      if (data.manufacturerWarranty == null && _wLines) data.manufacturerWarranty = _wLines.manufacturer;
      if (_wLines) data.warrantyIsPledge = !_wTenant && !!_wLines.isPledge;
      // NBD's Pledge (a promise, every tier) prints as its own block (2026-10-06).
      if (_wLines && !_wTenant && _wLines.pledge) data.warrantyPledge = _wLines.pledge;
    }
    if (data.scopeSummary == null && data.scopeCompleted) data.scopeSummary = data.scopeCompleted;                     // certificate_of_completion

    // Template library (2026-10-04). What the shingle on the estimate IS —
    // code + name only, never a price — for the manufacturer resolver
    // (warranty certificate, material selection). The pre-flight never passed
    // it, so every certificate generated through this modal fell back to the
    // resolver's GAF default and named GAF's warranty on TAMKO roofs.
    // Scoped to the documents that read each field, so every other
    // document's merge data stays exactly what it was.
    var _est = state.estimate || null;
    if ((state.type === 'warranty_certificate' || state.type === 'material_selection' || state.type === 'proposal_options') && data.estimateLineItems == null) {
      data.estimateLineItems = manufacturerItems(_est);
    }
    if (state.type === 'proposal' || state.type === 'proposal_options') {
      if (_est && _est.taxToConfirm === true) data.taxNote = window.NBDCustomerEstimateRows.taxNote(_est);
      // No signature or initials while the price or its terms wait for the address (deposit-rule.js signLater).
      var _DR = window.NBDDepositRule, _dp = currentDepositPlan();
      var _later = _DR && _DR.signLater && ((_dp && _dp.signHold) ? _DR.SIGN_LATER : _DR.signLater(_est, window._leadDoc));
      if (_later) data.signLater = _later;
    }
    // CRM-046 follow-up (2026-12-14): the proposal states the estimate's own
    // saved valid-through date (YYYY-MM-DD), not a second "date + 30".
    if (state.type === 'proposal' && data.validThrough == null && _est && /^\d{4}-\d{2}-\d{2}$/.test(String(_est.validThrough || ''))) {
      data.validThrough = _est.validThrough;
    }
    // Lincoln's third look (2026-12-14): an older estimate with no saved date
    // gives the proposal its own created day, so the proposal and the
    // homeowner estimate page (estimate-view.js, same rule) count 30 days from
    // the same day; only without it does the proposal count from its own date.
    if (state.type === 'proposal' && data.validThrough == null && data.estimateIssuedYmd == null) {
      var _issued = estimateIssuedYmd(_est);
      if (_issued) data.estimateIssuedYmd = _issued;
    }
    // Good-Better-Best options: every tier price the estimate saved (dollars,
    // estimate-v2-ui.js `prices`) and the tier it was quoted at.
    if (state.type === 'proposal_options') {
      if (data.tierPrices == null && _est && _est.prices && typeof _est.prices === 'object') data.tierPrices = _est.prices;
      if (data.selectedTier == null && _est) data.selectedTier = _est.selectedTier || _est.tier || '';
      if (data.deductible == null) {
        var _ld = window._leadDoc || {};
        data.deductible = _ld.deductibleOrOwedByHO || _ld.deductible || '';
      }
    }
    if (!data.neighborhoodName && data.affectedArea) data.neighborhoodName = data.affectedArea;                       // neighborhood_mailer (required Affected Area → neighborhood label)

    // Contract warranty-bridge gap (GBB audit §9, 2026-09-09). The `contract`
    // schema above collects warrantyTier ('good'/'better'/'best') but never a
    // free-text `warranty` field — and functions/print/templates/contract.hbs
    // ({{#if warranty}}) silently drops its entire "5 · Warranty" section
    // when that field is null. The client-side fallback renderer
    // (document-generator.js renderContract) reads warrantyTier directly via
    // renderWarrantyBadge() and was never affected — this bridge is purely so
    // the SERVER-rendered contract PDF states a warranty too, once it
    // actually reaches this template (today it's masked by an unrelated
    // paymentSchedule.map crash in _buildServerPayload that falls back to the
    // client renderer first — see the audit's "fix both together" note).
    // Same written-years + transferability model every other generator reads;
    // window.NBD_ESTIMATE_CONFIG isn't loaded on customer.html (only
    // dashboard.html), so this needs the same local fallback pattern used
    // elsewhere (_v2TierLabel() etc.) rather than assuming the config global.
    if (data.warranty == null && data.warrantyTier) {
      data.warranty = warrantyForRoof(tierWarrantySentence(data.warrantyTier), state.estimate);
    }

    // Currency display version of totalPrice when supplied as number
    if (data.totalPrice !== undefined && data.totalPrice !== null && data.totalPrice !== '') {
      var tp = parseFloat(data.totalPrice);
      if (!isNaN(tp)) {
        data.totalPrice = '$' + tp.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
    }
    if (data.contractPrice === undefined && data.totalPrice) data.contractPrice = data.totalPrice;
    if (data.estimateAmount === undefined && data.totalPrice) data.estimateAmount = data.totalPrice;
    if (data.estimatedRepairCost !== undefined && data.estimatedRepairCost !== null && data.estimatedRepairCost !== '') {
      var rc = parseFloat(data.estimatedRepairCost);
      if (!isNaN(rc)) {
        data.estimatedRepairCost = '$' + rc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
    }
    // inspectionInsurance renders {{totalPrice}}, but the modal collects the
    // figure as estimatedRepairCost — bridge it AFTER both are $-formatted so
    // the certificate shows the rep's repair cost instead of the $0.00 default.
    if (data.totalPrice == null && data.estimatedRepairCost) data.totalPrice = data.estimatedRepairCost;

    // Invoice tax (2026-10-05). The field is a percent; the renderers
    // (renderInvoice, _buildServerPayload) take a decimal taxRate. Tax is
    // cents-rounded here so both renderers print the same figure. While the
    // lines and the rate are still the estimate's own, the invoice carries
    // the quote's rounding / job-minimum row so it totals the estimate's
    // grandTotal ($480 + $33.60 tax + $11.40 rounding = $525). The quote rounds
    // UP to the next step (#3568), so any gap under one whole step is rounding;
    // a wider one is not, so it is never labelled as one.
    if (data.taxRatePct !== undefined) {
      var _pct = parseFloat(data.taxRatePct);
      if (!isFinite(_pct) || _pct < 0) _pct = 0;
      data.taxRate = _pct / 100;
      var _subC = lineItemsCents(data.lineItems);
      var _taxC = Math.round(_subC * data.taxRate);
      data.tax = _taxC / 100;
      var _invEst = state.estimate || null;
      if (_invEst && !isPerSqEstimate(_invEst)
          && Math.abs(_pct - invoiceTaxRatePct(_invEst)) < 1e-9
          && lineItemsMoneyKey(data.lineItems) === lineItemsMoneyKey(withoutFootingRows(mapEstimateLineItems(_invEst)))) {
        var _grandC = estimateGrandCents(_invEst);
        var _adjC = _grandC - _subC - _taxC;
        var _isFloor = !!_invEst.minJobApplied && _adjC > 0;
        if (_grandC > 0 && _adjC !== 0 && (_isFloor || Math.abs(_adjC) < quoteRoundStepCents())) {
          data.roundingAdjustment = _adjC / 100;
          data.roundingLabel = _isFloor ? 'Minimum job charge adjustment' : 'Rounding';
        }
      }
    }

    // Line items: templates expect qty/unitPrice/total on each row
    if (Array.isArray(data.lineItems)) {
      data.lineItems = data.lineItems.map(function (it) {
        var qty = parseFloat(it.qty || it.quantity || 1) || 1;
        var unitPrice = parseFloat(it.rate || it.unitPrice || 0) || 0;
        var total = parseFloat(it.total || it.amount);
        if (isNaN(total)) total = qty * unitPrice;
        return {
          description: it.description || '',
          qty: qty,
          unit: it.unit || 'ea',
          unitPrice: unitPrice,
          total: total
        };
      });
    }

    // Photos array: flatten to url list for templates that expect urls
    if (Array.isArray(data.photos)) {
      data.photoUrls = data.photos.map(function (p) { return typeof p === 'string' ? p : p.url; }).filter(Boolean);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // PHASE 5 SCHEMAS (flag docClauseSetV1, default OFF). Added to DOC_SCHEMAS only while the flag is on
  // (NBDDocGen.syncPhase5Types calls syncPhase5 with the answer), so flag off leaves DOC_SCHEMAS as it was.
  // ═══════════════════════════════════════════════════════════════
  var P5_SCHEMAS = {};
  (function () {
    var items = [['driveway', 'Driveway and walkways'], ['landscaping', 'Landscaping, plants and fences'], ['gutters', 'Gutters and downspouts'],
      ['satellite_dish', 'Satellite dish or antenna'], ['solar', 'Solar panels'], ['skylights', 'Skylights'], ['wall_items', 'Items on interior walls'],
      ['attic_items', 'Items stored in the attic'], ['ceilings', 'Interior ceilings (cracks, nail pops)'], ['pets', 'Pets'],
      ['utilities', 'Power and water'], ['parking', 'Parking for crew and dumpster']];
    P5_SCHEMAS.property_condition = {
      title: 'Property Condition & Access Acknowledgment',
      subtitle: 'Walk the property with the homeowner before work starts. The homeowner ticks each item and signs.',
      sections: [
        CUSTOMER_SECTION,
        { id: 'walk', title: 'Walk-through', collapsed: false, fields: [
          { key: 'walkedOn', label: 'Date walked', type: 'date', source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
          { key: 'pcPhotoIds', label: 'Photo IDs (this customer\u2019s photos, separated by commas)', type: 'text', source: 'literal:', persist: PERSIST.DOCUMENT }
        ] },
        { id: 'notes', title: 'Notes by item', collapsed: false, fields: items.map(function (it) {
          return { key: 'pcNote_' + it[0], label: it[1], type: 'textarea', rows: 2, source: 'literal:', persist: PERSIST.DOCUMENT };
        }) }
      ]
    };
  })();
  P5_SCHEMAS.decking_authorization = {
    title: 'Hidden Conditions / Decking Authorization',
    subtitle: 'Damaged decking found at tear-off: the homeowner approves or declines replacing it. The per-sheet price is Company Profile\u2019s.',
    sections: [
      CUSTOMER_SECTION,
      { id: 'found', title: 'What was found', collapsed: false, fields: [
        { key: 'deckingSheets', label: 'Sheets to replace', type: 'number', required: true, source: 'literal:', persist: PERSIST.DOCUMENT },
        { key: 'deckingFoundOn', label: 'Date found', type: 'date', source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
        { key: 'deckingWhere', label: 'Where on the roof', type: 'text', source: 'literal:', persist: PERSIST.DOCUMENT },
        { key: 'deckingPhotoIds', label: 'Photo IDs (this customer\u2019s photos, separated by commas)', type: 'text', source: 'literal:', persist: PERSIST.DOCUMENT }
      ] }
    ]
  };
  P5_SCHEMAS.emergency_services_request = {
    title: 'Emergency Services Request',
    subtitle: 'A separate request the homeowner signs and dates, for tarp or dry-in work before the cancellation period ends.',
    sections: [
      CUSTOMER_SECTION,
      { id: 'work', title: 'Work requested', collapsed: false, fields: [
        { key: 'emergencyWork', label: 'Work the homeowner is asking for', type: 'textarea', rows: 3, required: true, source: 'literal:', persist: PERSIST.DOCUMENT,
          placeholder: 'e.g., tarp the north slope and dry in the opening over the kitchen' }
      ] }
    ]
  };
  P5_SCHEMAS.final_walkthrough = {
    title: 'Final Walkthrough & Punch List',
    subtitle: 'Sign-off after the walkthrough: the dates and any open items. Leave the items blank only if there are none.',
    sections: [
      CUSTOMER_SECTION,
      { id: 'walk', title: 'Walkthrough', collapsed: false, fields: [
        { key: 'completionDate', label: 'Completion date', type: 'date', required: true, source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
        { key: 'walkthroughDate', label: 'Walkthrough date', type: 'date', required: true, source: 'computed.todayISO', persist: PERSIST.EPHEMERAL },
        { key: 'punchItemsText', label: 'Open items (one per line; add " | 150" for the dollar amount held; blank = none)', type: 'textarea', rows: 4, source: 'literal:', persist: PERSIST.DOCUMENT }
      ] }
    ]
  };
  P5_SCHEMAS.ohio_insurance_ack = {
    title: 'Ohio Insurance Job Acknowledgment',
    subtitle: 'For an Ohio property whose repair may be paid by insurance. Kentucky jobs use the Kentucky notices instead.',
    sections: [
      CUSTOMER_SECTION,
      { id: 'claim', title: 'Homeowner\u2019s insurance', collapsed: false, fields: [
        { key: 'insCarrier', label: 'Homeowner\u2019s insurance company', type: 'text', source: 'lead.insCarrier', persist: PERSIST.LEAD },
        { key: 'claimNumber', label: 'Homeowner\u2019s claim number', type: 'text', source: 'lead.claimNumber', persist: PERSIST.LEAD }
      ] }
    ]
  };
  function syncPhase5(on) {
    Object.keys(P5_SCHEMAS).forEach(function (t) { if (on) DOC_SCHEMAS[t] = P5_SCHEMAS[t]; else delete DOC_SCHEMAS[t]; });
  }

  // ═══════════════════════════════════════════════════════════════
  // SECTION 11: PUBLIC API
  // ═══════════════════════════════════════════════════════════════

  window.DocPreflight = {
    open: open,
    close: close,
    submit: submit,
    DOC_SCHEMAS: DOC_SCHEMAS,
    // Co-owners (flag docClauseSetV1): the schema shown, the signer row the picker adds, the co-owner requirement.
    schemaFor: schemaFor,
    signerToAdd: signerToAdd,
    ensureCoOwner: ensureCoOwner,
    syncPhase5: syncPhase5,
    // Internal helpers exposed for debugging / testing only:
    _state: state,
    _resolveFieldValue: resolveFieldValue,
    _applyDocEdits: applyDocEdits,
    _hydrateDerivedFields: hydrateDerivedFields,
    _pickedLinesFor: pickedLinesFor,
    _pickedInvoiceLinesFor: pickedInvoiceLinesFor,
    _estimateScopeText: estimateScopeText,
    _saveLineItemsToEstimate: saveLineItemsToEstimate,
    _renderLineItems: renderLineItems,
    _said: said,
    _dayTooFar: dayTooFar
  };

})();

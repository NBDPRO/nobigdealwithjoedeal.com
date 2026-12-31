/**
 * deposit-rule.js — THE deposit rule. Every surface that computes or prints a
 * deposit, down payment or "due at signing" amount asks this file.
 *
 * Jo's rule (2026-09-25, authoritative):
 *   • CASH jobs of $2,000 total or less: no deposit — payment due on completion.
 *   • CASH jobs over $2,000: 50% deposit at signing, balance on completion.
 *   (Threshold edge, Joe 2026-12-14 / confirmed 12-17: a job of EXACTLY
 *   $2,000 is paid in full at completion; until then $2,000 itself took 50%.
 *   The tenant field keeps its name CASH_NO_DEPOSIT_UNDER_CENTS /
 *   noDepositUnderCents, but the amount it holds is now "at or under".)
 *   • INSURANCE-claim jobs: the homeowner's DEDUCTIBLE plus the insurance ACV
 *     payment (the carrier's first check), both up front when possible; the
 *     MINIMUM is the deductible. The deductible is always collected — never
 *     waived, reduced, rebated or absorbed (illegal in OH/KY) — and no sentence
 *     this file writes may imply otherwise. ACV not known yet: the deposit is
 *     the deductible, and the copy says the ACV payment is due when the
 *     carrier releases it.
 *
 * WHY one file (2026-09-25): the app contradicted itself. V2's on-screen
 * Retail Quote fell back to 50/50, the server Retail Quote PDF hard-coded
 * "25% at contract signing", invoices defaulted to 50%, insurance quotes
 * printed a $0 deposit, the contract defaulted to "Fifty percent", and Job
 * Templates saved no deposit at all (so a $555 repair invoiced a 50% deposit).
 * Each of those now calls compute() / fromEstimate() below instead of doing
 * its own arithmetic.
 *
 * Thresholds: window.NBD_ESTIMATE_CONFIG.DEPOSIT_RULE (estimate-config.js),
 * tenant-overridable later. customer.html does not load estimate-config.js, so
 * DEFAULTS below is the fallback; tests/deposit-rule.test.js holds the two
 * equal so they cannot drift.
 *
 * Money is integer cents throughout, and deposit + balance === total exactly.
 *
 * The ACV input is the carrier scope's ACTUAL CASH VALUE line (RCV minus
 * depreciation, before the deductible) — the `acv` field the classic builder,
 * V2's claim block and estimate-finalization's insurance scope already carry.
 * The carrier's first check is ACV − deductible, so "deductible + ACV check"
 * equals the ACV value whenever the ACV exceeds the deductible.
 *
 * KENTUCKY INSURANCE JOBS (Jo, 2026-09-27; KRS 367.626): NOTHING is due at
 * signing. The deductible and the ACV payment are due after the insurer's
 * written coverage decision and the 5-business-day cancellation window; the
 * balance on completion. Emergency tarp/repair work stays billable on its own
 * invoice (367.626(3)). A rep override cannot raise it. Which jobs: the
 * caller passes the job's location (address / zip / state / jurisdiction) and
 * ky-insurance-law.js decides — Kentucky, or an insurance job whose state
 * cannot be read (fail closed, the same test the contract uses). A caller
 * that passes NO location (legacy / unit callers) gets the rule as before.
 * Ohio and cash jobs are unchanged.
 *
 * NBD'S OHIO INSURANCE JOBS (Joe, 2026-12-27): the signed agreement (section 3,
 * and section 7 for insurance jobs) has one schedule: over $2,000, 50% of the
 * contract price before work begins and the balance when the work is complete;
 * $2,000 or less, all of it when the work is complete. So an insurance job that
 * the Kentucky hold does not catch follows that schedule (rule
 * 'insurance-schedule'), not "the deductible at signing + the ACV check". The
 * deductible stays the homeowner's: the copy says so and never calls it waived,
 * reduced or absorbed.
 *   - A CASH job keeps its rule (nothing up front at $2,000 or less, 50% over
 *     it) and its amounts; only the date changes, from "at
 *     signing" to "before work begins", the words of both agreements, Ohio's
 *     and Kentucky's (Joe, same day). The Kentucky insurance hold is untouched.
 *   - INSURANCE_SCHEDULE turns both on, for NBD only. Another company passes its
 *     own config without the key, and its insurance jobs keep the rule above.
 *   - New documents only: an estimate stamped with the old plan (rule
 *     'insurance'), or signed / sent with no plan, keeps the old terms on every
 *     paper made from it (keepsPriorInsuranceTerms) until it is edited and saved.
 *     A cash one stamped or sent with "at signing" does the same (keepsPriorCashTerms).
 *     A deal page says which of the two its estimate had (payTerms: payTermsOf).
 *
 * OHIO HOME-CONSTRUCTION DOWN-PAYMENT CAP (Jo, 2026-10-11; ORC 4722.04 —
 * documentation/audit/GROK-SITE-AUDIT-OHIO-4722-2026-10-11.md and
 * documentation/projects/OHIO-4722-DEPOSIT-CAP-2026-10-11.md): on an OHIO
 * property (the PROPERTY address state, never the company's home state) whose
 * contract price is OVER OH_CAP_MIN_CENTS ($25,000.00), the amount taken
 * before performance begins is capped at OH_CAP_PCT (10%) of the contract
 * price. The cap reaches a "home construction service contract", which
 * 4722.01(C) defines as one "for an amount exceeding twenty-five thousand
 * dollars" (statute in force since 2012-08-31, HB 383): so a contract of
 * exactly $25,000.00 is NOT covered and $25,000.01 is (legal cross-check
 * 2026-10-16). 4722.02(A)'s "equals or exceeds" governs the written-contract
 * contents, not this cap. Legal routes, all config-driven:
 *   1. the 10% cap itself (cash: min(rule deposit, 10%));
 *   2. special-order allowance: up to OH_SPECIAL_ORDER_PCT (75%) of the
 *      amount of special-order, non-returnable items (input.specialOrder,
 *      dollars, the item's price on the estimate) may be collected on top;
 *   3. milestone schedule: after the signing deposit, payment 2 is due when
 *      the materials are delivered / work begins (OH_MILESTONE_PCT of the
 *      contract, 10/40/50 by default), the balance on completion. COUNSEL
 *      QUESTION: whether delivery counts as "performance begins" — payment 2
 *      is worded as due on delivery/start, never at signing;
 *   4. construction-loan jobs (input.constructionLoan === true): not capped
 *      (4722.04 lets loan payments be accepted);
 *   5. insurance jobs: the deductible stays the signing deposit; if it would
 *      exceed the cap it is capped and the rest of the deductible, with the
 *      ACV payment, moves to the milestone — the deductible is still always
 *      collected. Kentucky logic is untouched (the KY hold runs first).
 * OVER THE THRESHOLD, NO CLEAR STATE = NO PAYMENT TERMS (Joe, 2026-12-31: "Yes to
 * all three"; the Quick Quote rule of 2026-12-30, on every other paper). When the
 * job's address, state and ZIP name no state, or one of them reads Ohio and
 * another a different state, the plan is rule 'address-hold': nothing is asked,
 * the papers say the terms come once the address is confirmed, an invoice bills
 * nothing, and a contract is not made until the address is right. There is no 10%
 * stand-in. The Kentucky insurance hold runs first and keeps its own words. Only a
 * caller that passes no location at all (a bare total) still gets the plan with
 * stateWarning (repNote), as before.
 * Cost-plus contracts are deliberately NOT modelled (not recommended without
 * counsel).
 *
 * "50%" IS NEVER MORE THAN HALF (J-110, 2026-12-30): the percentage deposit
 * used to round to the nearest $25, so on every other $25 total the "50%
 * deposit" was $12.50 over half the price. NBD's is now the exact percentage, to
 * the cent, like its insurance schedule and its Quick Quote already were; a
 * company with its own rounding step rounds DOWN to it. The Ohio cap's two
 * payments keep the $25 step, also down. A paper already made keeps its amount (_kept).
 *
 * Persisted plans (toStored) carry display strings and cents only — never a
 * cost figure — so the homeowner portal can print exactly what the rep's
 * paperwork printed without running this file server-side.
 */
(function () {
  'use strict';

  var DEFAULTS = Object.freeze({
    CASH_NO_DEPOSIT_UNDER_CENTS: 200000, // cash $2,000.00 or less → no deposit (at or under, 2026-12-17)
    CASH_DEPOSIT_PCT: 50,                // cash over $2,000.00 → 50% at signing
    CASH_DEPOSIT_ROUND_TO_CENTS: 1,      // the percentage deposit rounds DOWN to this step: exact cents
    INSURANCE_SCHEDULE: 1,               // insurance jobs outside Kentucky follow the contract's schedule (NBD only — see config())
    // Ohio ORC 4722.04 (in force since 2012; built here 2026-10-11) — see the header. All overridable.
    OH_CAP_ENABLED: 1,                   // 0 switches the Ohio cap off (counsel says otherwise)
    OH_CAP_MIN_CENTS: 2500000,           // contract price OVER $25,000.00 is covered (4722.01(C) "exceeding")
    OH_CAP_PCT: 10,                      // most that may be taken at signing, % of contract price
    OH_SPECIAL_ORDER_PCT: 75,            // of a special-order, non-returnable item, on top of the cap
    OH_MILESTONE_ENABLED: 1,             // payment 2 due when materials are delivered / work begins
    OH_MILESTONE_PCT: 40                 // payment 2, % of contract price (10 / 40 / 50 by default)
  });
  var OLD_STEP_CENTS = 2500;             // the step every deposit rounded to (to the nearest) before 2026-12-30
  // Over the Ohio threshold with no clear state (2026-12-31; see the header).
  // The customer sentence is Lincoln's, 2026-12-31.
  var ADDRESS_RULE = 'address-hold';
  var ADDRESS_TERMS = 'Payment terms will be added once we confirm the property address.';
  var OH_MILESTONE_DUE = 'When your materials are delivered or work begins';
  // The agreement's own words for its two payment dates (2026-12-27).
  var SCHEDULE_RULE = 'insurance-schedule';
  var BEFORE_WORK = 'Before work begins';
  var AT_SIGNING = 'At signing';
  var DUE_AT_SIGNING = 'Due at signing';
  var ON_DONE = 'On completion';
  var ACV_ROW = 'Insurance ACV payment (your carrier’s first check)';
  var NO_CLAIM_PAY = 'Job total is at or below the deductible — no insurance payment is expected on this job.';
  var DUE_BEFORE_WORK = 'Due before work begins';
  var WORK_DONE = 'When the work is complete';
  var PRIOR_TERMS_NOTE = 'This estimate was saved on the old insurance payment terms (deductible at signing), so its papers keep them. ' +
    'Edit and save it to use the contract’s payment schedule.';

  var ACV_WORDS = 'insurance ACV payment (your carrier’s first check)';
  var KY_DUE = 'After your insurer’s written coverage decision and the 5-business-day cancellation window';
  var KY_REP_NOTE = 'Kentucky insurance job: nothing is due at signing (KRS 367.626). The deductible and ACV payment become due after ' +
    'the insurer’s written coverage decision and the 5-business-day cancellation window. Bill emergency tarp or repair work ' +
    '(KRS 367.626(3)) on its own invoice.';

  function _jurisdictionApi() {
    var r = _root();
    if (r && r.NBDJurisdiction) return r.NBDJurisdiction;
    if (typeof require === 'function') {
      try { return require('./ky-insurance-law.js'); } catch (_) { /* browser / sandbox */ }
    }
    return null;
  }

  // Does this insurance job get the Kentucky hold? An explicit flag, a stamped
  // jurisdiction, or — when the caller passed the job's location at all —
  // ky-insurance-law.js's classification (Kentucky, or no readable state).
  // When input.lead is passed, its own address / zip / state fill in any the
  // caller left blank, and the lead counts as "location passed".
  function _kyHold(input, insurance) {
    if (!insurance) return false;
    if (input.kentucky === true || input.kyInsurance === true) return true;
    var j = input.jurisdiction;
    if (j && typeof j === 'object' && (j.kyInsurance === true || j.kentucky === true)) return true;
    var lead = (input.lead && typeof input.lead === 'object') ? input.lead : null;
    var hasLoc = !!lead || Object.prototype.hasOwnProperty.call(input, 'address') ||
      Object.prototype.hasOwnProperty.call(input, 'zip') || Object.prototype.hasOwnProperty.call(input, 'state');
    if (!hasLoc) return false;
    var J = _jurisdictionApi();
    if (!J) return false;
    var l = lead || {};
    return J.classify({
      address: input.address || l.address || l.propertyAddress || '',
      zip: input.zip || l.zip || l.zipCode || '',
      state: input.state || l.state || '',
      mode: 'insurance'
    }).kyInsurance === true;
  }

  // Is the LEAD an insurance job, whatever mode the estimate was priced in?
  // The SAME ky-insurance-law.js isInsurance test, on the same lead fields,
  // that puts the KRS 367.624 notices on the contract
  // (document-generator.js _jurisdiction, ky-insurance-law.js payLinkHold):
  // jobType 'insurance', a claim number or a carrier on file. Before
  // 2026-10-03 only est.mode === 'insurance' counted here, so a Kentucky lead
  // with a claim priced in cash / per-square mode got the KY notices AND a
  // 30-50% deposit at signing — an advance payment KRS 367.626 forbids.
  function _leadInsurance(lead) {
    if (!lead || typeof lead !== 'object') return false;
    var J = _jurisdictionApi();
    if (!J || typeof J.isInsurance !== 'function') return false;
    return J.isInsurance({
      jobType: lead.jobType, claimNumber: lead.claimNumber,
      insuranceCarrier: lead.insuranceCarrier, insCarrier: lead.insCarrier,
      fundingType: lead.fundingType
    }) === true;
  }

  // The Kentucky insurance plan: $0 at signing; the deductible + ACV payment
  // after the window; the balance on completion. Amounts shown when known.
  function _kyPlan(totalCents, dedCents, acvCents) {
    var mode = 'insurance';
    var base = { rule: 'insurance-ky', mode: mode, totalCents: totalCents, depositCents: 0, kyHold: true,
      label: DUE_AT_SIGNING, valueText: fmtCents(0), repNote: KY_REP_NOTE,
      terms: 'Nothing at signing; your deductible and insurance ACV payment ' + KY_DUE.charAt(0).toLowerCase() + KY_DUE.slice(1) +
        '; the balance on completion.' };
    if (dedCents == null) {
      base.needsDeductible = true;
      base.summary = 'Nothing is due at signing. Your insurance deductible and your ' + ACV_WORDS + ' are due after your insurer’s ' +
        'written coverage decision and the 5-business-day cancellation window, and the rest of the balance is due on completion.';
      base.rows = [
        _row('deductible', 'Your deductible', KY_DUE, null, 'Per your policy'),
        _row('acv', ACV_ROW, KY_DUE, null, 'Set by your carrier'),
        _row('balance', 'Balance', ON_DONE, null, 'Remainder of ' + fmtCents(totalCents))
      ];
      return _plan(base);
    }
    var acvCheck = (acvCents == null) ? null : Math.max(0, acvCents - dedCents);
    base.deductibleCents = dedCents; base.acvValueCents = acvCents; base.acvCheckCents = acvCheck;
    if (dedCents >= totalCents) {
      base.summary = 'Nothing is due at signing. The job total of ' + fmtCents(totalCents) + ' is at or below your ' + fmtCents(dedCents) +
        ' deductible, and it is due after your insurer’s written coverage decision and the 5-business-day cancellation window.';
      base.rows = [_row('deductible', 'Job total (at or below your deductible)', KY_DUE, totalCents)];
      return _plan(base);
    }
    if (acvCheck != null && acvCheck > 0) {
      var later = Math.min(totalCents, dedCents + acvCheck);
      var acvPart = later - dedCents;
      var rest = totalCents - later;
      base.rows = [
        _row('deductible', 'Your deductible', KY_DUE, dedCents),
        _row('acv', ACV_ROW, KY_DUE, acvPart)
      ];
      if (rest > 0) base.rows.push(_row('balance', 'Balance', ON_DONE, rest));
      base.summary = 'Nothing is due at signing. Your ' + fmtCents(dedCents) + ' deductible and your ' + fmtCents(acvPart) + ' ' + ACV_WORDS +
        ' are due after your insurer’s written coverage decision and the 5-business-day cancellation window' +
        (rest > 0 ? '; the balance of ' + fmtCents(rest) + ' is due on completion.' : '.');
      return _plan(base);
    }
    var balI = totalCents - dedCents;
    base.rows = [
      _row('deductible', 'Your deductible', KY_DUE, dedCents),
      _row('balance', 'Balance', (acvCheck === 0 ? ON_DONE : 'Insurance ACV payment after the cancellation window; the rest on completion'), balI)
    ];
    base.summary = 'Nothing is due at signing. Your ' + fmtCents(dedCents) + ' deductible is due after your insurer’s written coverage ' +
      'decision and the 5-business-day cancellation window' +
      (acvCheck === 0 ? '; the balance of ' + fmtCents(balI) + ' is due on completion.'
        : '. Your ' + ACV_WORDS + ' is due after that window too, and the rest of the ' + fmtCents(balI) + ' balance is due on completion.');
    return _plan(base);
  }

  function _root() {
    return (typeof window !== 'undefined') ? window : null;
  }

  function _int(v) {
    var n = Number(v);
    return (isFinite(n) && n >= 0) ? Math.round(n) : null;
  }

  // Resolve the thresholds: an explicit config (tests, a tenant later) → the
  // loaded estimate-config.js → DEFAULTS, per field, so one bad value can
  // never zero the whole rule.
  function config(override) {
    var r = _root();
    // The company's own rule (tenant-rules.js, Settings → Business rules,
    // 2026-10-04) sits between an explicit override and the configured NBD
    // rule. null for NBD with no saved rule → unchanged. Kentucky insurance
    // jobs never reach these numbers: _kyHold below runs first, per property.
    var tr = r && r.NBDTenantRules;
    var own = (!override && tr && typeof tr.depositConfig === 'function') ? tr.depositConfig() : null;
    var src = override || own || (r && r.NBD_ESTIMATE_CONFIG && r.NBD_ESTIMATE_CONFIG.DEPOSIT_RULE) || {};
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var v = _int(src[k]);
      out[k] = (v == null) ? DEFAULTS[k] : v;
    });
    // The contract schedule is NBD's own agreement. A company's own config that
    // does not name it (every other company's) keeps the deductible rule.
    out.INSURANCE_SCHEDULE = (((override || own) && _int(src.INSURANCE_SCHEDULE) == null) ? 0 : out.INSURANCE_SCHEDULE) ? 1 : 0;
    if (out.CASH_DEPOSIT_PCT > 100) out.CASH_DEPOSIT_PCT = DEFAULTS.CASH_DEPOSIT_PCT;
    if (!out.CASH_DEPOSIT_ROUND_TO_CENTS) out.CASH_DEPOSIT_ROUND_TO_CENTS = 1;
    // Ohio cap: bad percentages fall back per field; the two scheduled
    // payments can never sum past the whole contract.
    if (out.OH_CAP_PCT > 100) out.OH_CAP_PCT = DEFAULTS.OH_CAP_PCT;
    if (out.OH_SPECIAL_ORDER_PCT > 100) out.OH_SPECIAL_ORDER_PCT = DEFAULTS.OH_SPECIAL_ORDER_PCT;
    if (out.OH_MILESTONE_PCT > 100) out.OH_MILESTONE_PCT = DEFAULTS.OH_MILESTONE_PCT;
    if (out.OH_CAP_PCT + out.OH_MILESTONE_PCT > 100) out.OH_MILESTONE_PCT = Math.max(0, 100 - out.OH_CAP_PCT);
    out.OH_CAP_ENABLED = out.OH_CAP_ENABLED ? 1 : 0;
    out.OH_MILESTONE_ENABLED = out.OH_MILESTONE_ENABLED ? 1 : 0;
    return out;
  }

  // Dollars (number or "$1,234.50" string) → integer cents; blank/NaN → null.
  function toCents(v) {
    if (v == null || v === '') return null;
    var n = (typeof v === 'string') ? Number(v.replace(/[$,\s]/g, '')) : Number(v);
    if (!isFinite(n)) return null;
    return Math.round(n * 100);
  }

  // House money style (render-pdf.js `money`, estimate-view.js): whole dollars
  // when whole, cents when present — $1,000 / $3,494.07.
  function fmtCents(cents) {
    var c = Math.round(Number(cents) || 0);
    var neg = c < 0;
    c = Math.abs(c);
    var d = (c % 100 === 0) ? 0 : 2;
    return (neg ? '-' : '') + '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function isInsuranceMode(mode) {
    return String(mode == null ? '' : mode).trim().toLowerCase() === 'insurance';
  }

  function _clamp(c, total) { return Math.max(0, Math.min(total, c)); }

  function _pctDeposit(totalCents, pct, stepCents) {
    if (pct >= 100) return totalCents;
    if (pct <= 0) return 0;
    // Down to the step, never up: "50%" is never more than half.
    return _clamp(_floorStep(Math.round(totalCents * pct / 100), stepCents), totalCents);
  }

  // The deposit already on this estimate's papers. One stamped before
  // 2026-12-30 was rounded to the nearest $25; its later papers and its invoice
  // ask for the same amount until the price changes. Anything further off than
  // that rounding is not one of those, and the rule decides. → cents or null
  function _kept(input, totalCents, depositCents) {
    var k = input.stamp;
    if (!k || k.mode !== 'cash' || _int(k.totalCents) !== totalCents) return null;
    var was = _int(k.depositCents);
    if (was != null && k.ohio && k.ohio.reduced) was += _int(k.ohio.milestoneCents) || 0;
    return (was > 0 && Math.abs(was - depositCents) <= OLD_STEP_CENTS) ? was : null;
  }

  function _validPct(v) {
    if (v == null || v === '') return null;
    var n = Number(v);
    return (isFinite(n) && n >= 0 && n <= 100) ? n : null;
  }

  function _row(key, label, due, amountCents, amountText) {
    return {
      key: key, label: label, due: due,
      amountCents: (amountCents == null ? null : amountCents),
      amountText: amountText || (amountCents == null ? '' : fmtCents(amountCents))
    };
  }

  function _plan(base) {
    var p = {
      version: 1,
      rule: base.rule,
      kind: base.kind || base.rule,
      mode: base.mode,
      totalCents: base.totalCents,
      depositCents: base.depositCents,
      balanceCents: base.totalCents - base.depositCents,
      pct: base.totalCents > 0 ? Math.round(base.depositCents * 100 / base.totalCents) : 0,
      deductibleCents: base.deductibleCents == null ? null : base.deductibleCents,
      acvValueCents: base.acvValueCents == null ? null : base.acvValueCents,
      acvCheckCents: base.acvCheckCents == null ? null : base.acvCheckCents,
      acvKnown: base.acvCheckCents != null,
      needsDeductible: !!base.needsDeductible,
      label: base.label,
      valueText: base.valueText,
      summary: base.summary,
      terms: base.terms,
      rows: base.rows,
      override: base.override || null,
      repNote: base.repNote || '',
      kyHold: !!base.kyHold
    };
    if (base.pctLabel != null) p.pct = base.pctLabel;
    return p;
  }

  // "Your insurance deductible …": the agreement's sentence, on every
  // contract-schedule plan. Never a promise about it, never an amount to skip.
  function _dedOwed(dedCents) {
    return 'Your ' + (dedCents != null ? fmtCents(dedCents) + ' ' : '') + 'insurance deductible is your responsibility.';
  }

  // Insurance on the contract's payment schedule (NBD outside Kentucky,
  // 2026-12-27). depCents is due before work begins; 0 = all of it when the
  // work is complete. The 50% is exact, not rounded to $25: the contract says 50%.
  function _schedulePlan(totalCents, depCents, dedCents, acvCents, what, more) {
    var bal = totalCents - depCents;
    var rows = depCents > 0 ? [_row('deposit', what, BEFORE_WORK, depCents)]
      : [_row('completion', 'Full contract price', WORK_DONE, totalCents)];
    if (depCents > 0 && bal > 0) rows.push(_row('balance', 'Balance', WORK_DONE, bal));
    // The sentence with its amounts (summary) or without them (terms).
    var say = function (amounts) {
      var of = function (cents) { return amounts ? ' of ' + fmtCents(cents) : ''; };
      var done = ' is due when the work is complete. ';
      return (depCents > 0
        ? (what === 'Deposit' ? 'A deposit' + of(depCents) : what + (amounts ? ', ' + fmtCents(depCents) + ',' : '')) + ' is due before work begins' +
          (bal > 0 ? ', and the balance' + of(bal) + done : '. ')
        : 'The full contract price' + of(totalCents) + done) + _dedOwed(amounts ? dedCents : null);
    };
    return _plan(Object.assign({ rule: SCHEDULE_RULE, mode: 'insurance', totalCents: totalCents, depositCents: depCents,
      deductibleCents: dedCents, acvValueCents: acvCents,
      acvCheckCents: (acvCents == null || dedCents == null) ? null : Math.max(0, acvCents - dedCents),
      label: depCents > 0 ? DUE_BEFORE_WORK : 'Due when the work is complete',
      valueText: fmtCents(depCents > 0 ? depCents : totalCents),
      summary: say(true), terms: say(false), rows: rows,
      repNote: dedCents == null ? 'No deductible entered. It does not change this schedule, but enter it so the papers name it.'
        : (dedCents >= totalCents ? NO_CLAIM_PAY : '')
    }, more || {}));
  }

  // ── The rule itself, no override ───────────────────────────────────────
  function _rulePlan(totalCents, insurance, dedCents, acvCents, c, stepCents, schedule, input) {
    var mode = insurance ? 'insurance' : 'cash';
    if (!(totalCents > 0)) {
      return _plan({ rule: 'none', mode: mode, totalCents: 0, depositCents: 0,
        label: DUE_AT_SIGNING, valueText: fmtCents(0), summary: '', terms: '', rows: [] });
    }

    if (!insurance) {
      var pct = c.CASH_DEPOSIT_PCT;
      if (totalCents <= c.CASH_NO_DEPOSIT_UNDER_CENTS || pct <= 0) {
        return _plan({ rule: 'cash-none', mode: mode, totalCents: totalCents, depositCents: 0,
          label: DUE_AT_SIGNING, valueText: 'No deposit',
          summary: 'No deposit. The full ' + fmtCents(totalCents) + ' is due on completion.',
          terms: 'No deposit — payment in full on completion.',
          rows: [_row('completion', 'Payment in full', ON_DONE, totalCents)] });
      }
      var dep = _pctDeposit(totalCents, pct, stepCents);
      dep = _kept(input, totalCents, dep) || dep;
      var bal = totalCents - dep;
      var rows = [_row('deposit', pct + '% deposit', AT_SIGNING, dep)];
      if (bal > 0) rows.push(_row('balance', 'Balance', ON_DONE, bal));
      return _plan({ rule: 'cash-percent', mode: mode, totalCents: totalCents, depositCents: dep, pctLabel: pct,
        label: DUE_AT_SIGNING, valueText: fmtCents(dep),
        summary: pct + '% deposit of ' + fmtCents(dep) + ' due at signing' +
          (bal > 0 ? '; balance of ' + fmtCents(bal) + ' due on completion.' : '.'),
        terms: pct + '% deposit at signing; balance on completion.',
        rows: rows });
    }

    // ── Insurance ──
    if (schedule) {
      var half = (totalCents <= c.CASH_NO_DEPOSIT_UNDER_CENTS || c.CASH_DEPOSIT_PCT <= 0) ? 0
        : _pctDeposit(totalCents, c.CASH_DEPOSIT_PCT, 1);
      return _schedulePlan(totalCents, half, dedCents, acvCents, c.CASH_DEPOSIT_PCT + '% of the contract price',
        half > 0 ? { pctLabel: c.CASH_DEPOSIT_PCT } : null);
    }
    if (dedCents == null) {
      // No deductible entered. It is still due — the copy says so without a
      // number, and the rep surfaces warn (repNote). $0 is never printed as
      // "the deductible".
      return _plan({ rule: 'insurance', mode: mode, totalCents: totalCents, depositCents: 0, needsDeductible: true,
        label: DUE_AT_SIGNING, valueText: 'Your deductible',
        summary: 'Your insurance deductible is due at signing. Your ' + ACV_WORDS +
          ' is due when your carrier releases it, and the rest of the balance is due on completion.',
        terms: 'Your deductible at signing; your insurance ACV payment when your carrier releases it; the balance on completion.',
        rows: [
          _row('deductible', 'Your deductible', AT_SIGNING, null, 'Per your policy'),
          _row('acv', ACV_ROW, 'When your carrier releases it', null, 'Set by your carrier'),
          _row('balance', 'Balance', ON_DONE, null, 'Remainder of ' + fmtCents(totalCents))
        ],
        repNote: 'No deductible entered — the deductible is always collected, so enter it to set the deposit.' });
    }

    var acvCheck = (acvCents == null) ? null : Math.max(0, acvCents - dedCents);

    if (dedCents >= totalCents) {
      return _plan({ rule: 'insurance', mode: mode, totalCents: totalCents, depositCents: totalCents,
        deductibleCents: dedCents, acvValueCents: acvCents, acvCheckCents: acvCheck,
        label: DUE_AT_SIGNING, valueText: fmtCents(totalCents),
        summary: 'The job total of ' + fmtCents(totalCents) + ' is at or below your ' + fmtCents(dedCents) +
          ' deductible, so the full ' + fmtCents(totalCents) + ' is due at signing.',
        terms: 'The full job total at signing (it is at or below your deductible).',
        rows: [_row('deductible', 'Job total (at or below your deductible)', AT_SIGNING, totalCents)],
        repNote: NO_CLAIM_PAY });
    }

    if (acvCheck != null && acvCheck > 0) {
      var upfront = Math.min(totalCents, dedCents + acvCheck);
      var acvPart = upfront - dedCents;
      var rest = totalCents - upfront;
      var r2 = [
        _row('deductible', 'Your deductible', AT_SIGNING, dedCents),
        _row('acv', ACV_ROW, 'Up front — as soon as your carrier releases it', acvPart)
      ];
      if (rest > 0) r2.push(_row('balance', 'Balance', ON_DONE, rest));
      return _plan({ rule: 'insurance', mode: mode, totalCents: totalCents, depositCents: upfront,
        deductibleCents: dedCents, acvValueCents: acvCents, acvCheckCents: acvCheck,
        label: 'Due up front', valueText: fmtCents(upfront),
        summary: 'Due up front: your ' + fmtCents(dedCents) + ' deductible at signing, plus your ' + fmtCents(acvPart) +
          ' ' + ACV_WORDS + ' as soon as your carrier releases it — ' + fmtCents(upfront) + ' in all.' +
          (rest > 0 ? ' Balance of ' + fmtCents(rest) + ' due on completion.' : ''),
        terms: 'Your deductible at signing and your insurance ACV payment as soon as it is released; the balance on completion.',
        rows: r2 });
    }

    var balI = totalCents - dedCents;
    if (acvCheck === 0) {
      // ACV known and at or below the deductible: the carrier's first check is
      // $0, so there is no ACV payment to ask for up front.
      return _plan({ rule: 'insurance', mode: mode, totalCents: totalCents, depositCents: dedCents,
        deductibleCents: dedCents, acvValueCents: acvCents, acvCheckCents: 0,
        label: DUE_AT_SIGNING, valueText: fmtCents(dedCents),
        summary: 'Your ' + fmtCents(dedCents) + ' deductible is due at signing; balance of ' + fmtCents(balI) + ' due on completion.',
        terms: 'Your deductible at signing; the balance on completion.',
        rows: [_row('deductible', 'Your deductible', AT_SIGNING, dedCents),
               _row('balance', 'Balance', ON_DONE, balI)] });
    }

    // ACV not known yet: the deposit is the deductible, and the ACV payment is
    // due when the carrier releases it.
    return _plan({ rule: 'insurance', mode: mode, totalCents: totalCents, depositCents: dedCents,
      deductibleCents: dedCents, acvValueCents: null, acvCheckCents: null,
      label: DUE_AT_SIGNING, valueText: fmtCents(dedCents),
      summary: 'Your ' + fmtCents(dedCents) + ' deductible is due at signing. Your ' + ACV_WORDS +
        ' is due when your carrier releases it, and the rest of the ' + fmtCents(balI) + ' balance is due on completion.',
      terms: 'Your deductible at signing; your insurance ACV payment when your carrier releases it; the balance on completion.',
      rows: [_row('deductible', 'Your deductible', AT_SIGNING, dedCents),
             _row('balance', 'Balance', 'Insurance ACV payment when your carrier releases it; the rest on completion', balI)] });
  }

  /**
   * compute(input) → plan
   *   input.total | input.totalCents   job total (dollars | integer cents)
   *   input.mode                       'insurance' | anything else = cash
   *   input.deductible, input.acv      dollars (insurance only; 0/blank = not entered)
   *   input.overridePct | input.overrideAmount   an existing REP OVERRIDE
   *       (classic builder "Override %", doc pre-flight "Deposit Amount").
   *       Honored and labelled (plan.kind 'override', plan.repNote); on an
   *       insurance job it can never go below the deductible.
   *   input.roundToCents, input.config  optional (tests / tenant settings)
   *   input.priorInsuranceTerms        true → the insurance terms from before
   *       2026-12-27 (deductible at signing), for papers of an old estimate
   *   input.stamp                      the estimate's saved deposit plan: a cash
   *       deposit rounded the old way ($25) stays the amount on its papers
   *   input.priorCashTerms             true → a cash deposit stays due "at signing"
   *   input.lead                       optional lead doc: its claim number /
   *       carrier / jobType make the job an insurance job for the Kentucky
   *       hold even in cash mode (the contract's isInsurance test), and its
   *       address / zip / state fill in a location the caller left blank.
   */
  function _computeBase(input) {
    input = input || {};
    var c = config(input.config);
    var totalCents = (input.totalCents != null) ? _int(input.totalCents) : toCents(input.total);
    if (!(totalCents > 0)) totalCents = 0;
    var insurance = isInsuranceMode(input.mode);
    var ded = insurance ? toCents(input.deductible) : null;
    if (!(ded > 0)) ded = null;
    var acv = insurance ? toCents(input.acv) : null;
    if (!(acv > 0)) acv = null;
    var step = _int(input.roundToCents) || c.CASH_DEPOSIT_ROUND_TO_CENTS;

    // Kentucky insurance job: $0 at signing, whatever the override says. The
    // estimate's mode OR the lead's own insurance signals make it one.
    if (totalCents > 0 && _kyHold(input, insurance || _leadInsurance(input.lead))) {
      var kDed = ded, kAcv = acv;
      if (!insurance) {
        // Priced in cash mode: read the claim figures the caller still has.
        kDed = toCents(input.deductible); if (!(kDed > 0)) kDed = null;
        kAcv = toCents(input.acv); if (!(kAcv > 0)) kAcv = null;
      }
      var ky = _kyPlan(totalCents, kDed, kAcv);
      var hadOverride = (input.overrideAmount != null && input.overrideAmount !== '') || _validPct(input.overridePct) != null;
      if (hadOverride) ky.repNote = 'Rep override ignored — ' + KY_REP_NOTE.charAt(0).toLowerCase() + KY_REP_NOTE.slice(1);
      return ky;
    }

    var schedule = insurance && c.INSURANCE_SCHEDULE === 1 && input.priorInsuranceTerms !== true;
    var base = _rulePlan(totalCents, insurance, ded, acv, c, step, schedule, input);
    if (!(totalCents > 0)) return base;

    var ovAmt = (input.overrideAmount != null && input.overrideAmount !== '') ? toCents(input.overrideAmount) : null;
    if (ovAmt != null && ovAmt < 0) ovAmt = null;
    var ovPct = (ovAmt == null) ? _validPct(input.overridePct) : null;
    if (ovAmt == null && ovPct == null) return base;

    var dep = (ovAmt != null) ? _clamp(ovAmt, totalCents) : _pctDeposit(totalCents, ovPct, step);
    if (ovAmt == null && !insurance) dep = _kept(input, totalCents, dep) || dep;
    if (schedule) {
      // The contract schedule's deposit is not the deductible, so there is no
      // floor to hold: the deductible sentence prints whatever the rep types.
      if (dep === base.depositCents) return base;
      return _schedulePlan(totalCents, dep, ded, acv, ovPct != null ? ovPct + '% of the contract price' : 'Deposit', {
        kind: 'override', pctLabel: ovPct,
        override: { pct: ovPct, amountCents: ovAmt, ruleDepositCents: base.depositCents, raisedToDeductible: false },
        repNote: 'Rep override — the contract’s schedule would ask ' + fmtCents(base.depositCents) + ' before work begins.' });
    }
    if (insurance && ded == null && dep === 0) {
      // Never let an override print "no deposit" on a claim whose deductible
      // nobody has entered — the deductible is still owed.
      base.repNote = 'Rep override of $0 ignored — the deductible is always collected; enter it to set the deposit.';
      return base;
    }
    var raised = false;
    if (insurance && ded != null) {
      var floor = Math.min(ded, totalCents);
      if (dep < floor) { dep = floor; raised = true; }
    }
    if (dep === base.depositCents) {
      // The override says what the rule says — or asked for less than the
      // deductible and was raised back to it. Either way the rule's own plan
      // stands; only the raise is worth telling the rep about.
      if (raised) base.repNote = 'Rep override of ' + fmtCents(ovAmt != null ? ovAmt : _pctDeposit(totalCents, ovPct, step)) +
        ' raised to the ' + fmtCents(dep) + ' deductible, which is never reduced.';
      return base;
    }

    var bal = totalCents - dep;
    var pctWord = (ovPct != null) ? (ovPct + '% deposit') : 'Deposit';
    var rows = dep > 0
      ? [_row('deposit', pctWord, AT_SIGNING, dep)]
      : [_row('completion', 'Payment in full', ON_DONE, totalCents)];
    if (dep > 0 && bal > 0) rows.push(_row('balance', 'Balance', ON_DONE, bal));
    var summary = dep > 0
      ? (pctWord + ' of ' + fmtCents(dep) + ' due at signing' + (bal > 0 ? '; balance of ' + fmtCents(bal) + ' due on completion.' : '.'))
      : ('No deposit. The full ' + fmtCents(totalCents) + ' is due on completion.');
    if (insurance && ded != null) summary += ' The deposit includes your ' + fmtCents(Math.min(ded, totalCents)) + ' deductible.';
    else if (insurance) summary += ' Your insurance deductible is always collected in full.';
    return _plan({ rule: base.rule, kind: 'override', mode: base.mode, totalCents: totalCents, depositCents: dep,
      pctLabel: ovPct != null ? ovPct : null,
      deductibleCents: base.deductibleCents, acvValueCents: base.acvValueCents, acvCheckCents: base.acvCheckCents,
      label: DUE_AT_SIGNING, valueText: dep > 0 ? fmtCents(dep) : 'No deposit',
      summary: summary,
      terms: dep > 0 ? (pctWord + ' at signing; balance on completion.') : 'No deposit — payment in full on completion.',
      rows: rows,
      override: { pct: ovPct, amountCents: ovAmt, ruleDepositCents: base.depositCents, raisedToDeductible: raised },
      repNote: (insurance && ded == null)
        ? 'Rep override — enter the deductible: the deposit can never be less than it.'
        : ('Rep override — the deposit rule would ask ' + fmtCents(base.depositCents) +
          (raised ? '; raised to the deductible, which is never reduced' : '') + '.') });
  }

  // ── Ohio ORC 4722.04 down-payment cap ────────────────────────────────────
  // The PROPERTY's state: ky-insurance-law.js classify() when loaded (same
  // reader the Kentucky hold uses), else a minimal reader of an explicit
  // state field or ", OH 45xxx" so a page that forgot to load it still caps.
  function _place(input) {
    var l = (input.lead && typeof input.lead === 'object') ? input.lead : {};
    return {
      address: input.address || l.address || l.propertyAddress || '',
      zip: input.zip || l.zip || l.zipCode || '',
      state: input.state || l.state || ''
    };
  }
  function _propertyState(input) {
    var ctx = _place(input);
    var J = _jurisdictionApi();
    if (J && typeof J.classify === 'function') return J.classify(ctx).state || '';
    var st = String(ctx.state || '').trim().toUpperCase();
    var text = String(ctx.address || '') + ' ' + String(ctx.zip || '');
    if (st === 'KY' || st === 'KENTUCKY' || /\b(KY|Kentucky)\b[,.\s]*\d{5}/.test(text)) return 'KY';
    if (st === 'OH' || st === 'OHIO') return 'OH';
    if (/(?:,\s*|\s)(OH|Ohio)\.?,?\s+\d{5}/.test(text) || /,\s*OH\.?\s*$/.test(text)) return 'OH';
    return '';
  }

  function _truthy(v) { return v === true || v === 'true' || v === 1 || v === '1' || v === 'yes'; }

  // { covered, state, unknown, loanExempt } for a job of totalCents.
  function _ohioCoverage(input, totalCents, c) {
    var out = { covered: false, state: '', unknown: false, loanExempt: false };
    if (!c.OH_CAP_ENABLED || !(totalCents > 0) || totalCents <= c.OH_CAP_MIN_CENTS) return out;
    var st = _propertyState(input);
    out.state = st;
    if (!st) { out.unknown = true; return out; }
    if (st !== 'OH') return out;
    if (_truthy(input.constructionLoan)) { out.loanExempt = true; return out; }
    out.covered = true;
    return out;
  }

  function _floorStep(cents, step) {
    var st = step > 0 ? step : 1;
    return Math.floor(cents / st) * st;
  }

  var OH_WHY = 'Ohio home-construction contract over $25,000 (ORC 4722.04): no more than the cap may be taken before work begins.';

  function _ohioAdjust(plan, input) {
    if (!plan || !(plan.totalCents > 0) || plan.kyHold) return plan;
    var c = config(input.config);
    var total = plan.totalCents;
    var cov = _ohioCoverage(input, total, c);
    var join = function (a, b) { return a ? (a + ' ' + b) : b; };

    if (cov.unknown) {
      plan.stateWarning = 'Property state not readable — the Ohio ' + c.OH_CAP_PCT + '% down-payment limit (ORC 4722.04) could not be checked on this ' +
        fmtCents(total) + ' job. Enter the property address with its state' +
        (plan.depositCents > Math.floor(total * c.OH_CAP_PCT / 100) ? ' (this deposit is above ' + c.OH_CAP_PCT + '%)' : '') + '.';
      plan.repNote = join(plan.repNote, plan.stateWarning);
      return plan;
    }
    if (cov.loanExempt) {
      plan.ohio = { applies: false, loan: true, state: 'OH', capPct: c.OH_CAP_PCT };
      plan.repNote = join(plan.repNote, 'Construction-loan job: the Ohio ' + c.OH_CAP_PCT + '% down-payment cap is not applied (ORC 4722.04 accepts loan payments).');
      return plan;
    }
    if (!cov.covered) return plan;

    // On the contract schedule an insurance job's payments split like a cash
    // job's (10 / 40 / 50), with the contract's dates and the deductible line.
    var schedule = plan.rule === SCHEDULE_RULE;
    var insurance = plan.mode === 'insurance' && !schedule;
    var step = _int(input.roundToCents) || (c.CASH_DEPOSIT_ROUND_TO_CENTS > 1 ? c.CASH_DEPOSIT_ROUND_TO_CENTS : OLD_STEP_CENTS);
    var cap10 = _clamp(_floorStep(Math.floor(total * c.OH_CAP_PCT / 100), step), total);
    var soIn = toCents(input.specialOrderCents != null ? input.specialOrderCents / 100 : input.specialOrder);
    var soAmt = (soIn != null && soIn > 0) ? Math.min(soIn, total) : 0;
    var soAllow = soAmt > 0 ? Math.floor(soAmt * c.OH_SPECIAL_ORDER_PCT / 100) : 0;
    var capTotal = Math.min(total, cap10 + soAllow);

    var info = { applies: true, state: 'OH', capPct: c.OH_CAP_PCT, capCents: cap10, specialOrderCents: soAmt,
      specialOrderPct: c.OH_SPECIAL_ORDER_PCT, specialOrderAllowanceCents: soAllow, limitCents: capTotal,
      ruleDepositCents: plan.depositCents, reduced: false, milestoneCents: 0 };

    if (insurance && plan.needsDeductible) {
      plan.ohio = info;
      plan.repNote = join(plan.repNote, 'Ohio job over $25,000: once the deductible is entered, no more than ' + fmtCents(capTotal) +
        ' (' + c.OH_CAP_PCT + '%) will be due at signing (ORC 4722.04).');
      return plan;
    }

    var preWork = plan.depositCents;                      // what the rule wanted before work begins
    var wanted;                                           // what it wanted AT SIGNING
    if (insurance && !plan.override && plan.deductibleCents != null) wanted = Math.min(plan.deductibleCents, total);
    else wanted = preWork;
    if (preWork <= capTotal) { plan.ohio = info; return plan; }   // already within the limit

    var signing = Math.min(wanted, capTotal);
    var later = 0;
    if (c.OH_MILESTONE_ENABLED) {
      later = preWork - signing;
      if (!insurance) {
        var target = _pctDeposit(total, c.OH_CAP_PCT + c.OH_MILESTONE_PCT, step);
        target = _kept(input, total, target) || target;
        later = Math.max(0, Math.min(later, target - signing));
      }
      later = Math.max(0, Math.min(later, total - signing));
    }
    var bal = total - signing - later;
    var rows = [];
    var due2 = OH_MILESTONE_DUE;
    var due2Lc = due2.charAt(0).toLowerCase() + due2.slice(1);
    var money = fmtCents;
    var pctShown = c.OH_CAP_PCT;
    var summary;

    if (!insurance) {
      var due1 = schedule ? BEFORE_WORK : AT_SIGNING;
      rows.push(_row('deposit', schedule ? pctShown + '% of the contract price' : pctShown + '% deposit', due1, Math.min(signing, cap10)));
      if (signing > cap10) rows.push(_row('special-order', 'Special-order materials (' + c.OH_SPECIAL_ORDER_PCT + '% of ' + money(soAmt) + ')', due1, signing - cap10));
      if (later > 0) rows.push(_row('milestone', 'Second payment', due2, later));
      if (bal > 0) rows.push(_row('balance', 'Balance', schedule ? WORK_DONE : ON_DONE, bal));
      var first = money(Math.min(signing, cap10));
      var extra = signing > cap10 ? ', plus ' + money(signing - cap10) + ' for your special-order materials' : '';
      summary = schedule
        ? pctShown + '% of the contract price, ' + first + ', is due before work begins' + extra +
          (later > 0 ? '. ' + money(later) + ' is due ' + due2Lc : '') +
          (bal > 0 ? ', and the balance of ' + money(bal) + ' is due when the work is complete. ' : '. ') + _dedOwed(plan.deductibleCents)
        : pctShown + '% deposit of ' + first + ' due at signing' + extra +
          (later > 0 ? '; ' + money(later) + ' due ' + due2Lc : '') +
          (bal > 0 ? '; balance of ' + money(bal) + ' due on completion.' : '.');
    } else {
      var ded = plan.deductibleCents;
      var acvPart = (plan.acvCheckCents != null && plan.acvCheckCents > 0 && ded != null)
        ? Math.max(0, Math.min(total, ded + plan.acvCheckCents) - ded) : 0;
      var dedSigning = Math.min(signing, ded != null ? Math.min(ded, total) : signing);
      var dedLeft = (ded != null) ? Math.max(0, Math.min(ded, total) - dedSigning) : 0;
      rows.push(_row('deductible', dedLeft > 0 ? 'Your deductible (first part)' : 'Your deductible', AT_SIGNING, dedSigning));
      if (signing > dedSigning) rows.push(_row('deposit-extra', 'Deposit toward the job', AT_SIGNING, signing - dedSigning));
      var laterLeft = later;
      if (dedLeft > 0 && laterLeft > 0) {
        var d2 = Math.min(dedLeft, laterLeft);
        rows.push(_row('deductible2', 'Rest of your deductible', due2, d2));
        laterLeft -= d2;
      }
      if (acvPart > 0 && laterLeft > 0) {
        var a2 = Math.min(acvPart, laterLeft);
        rows.push(_row('acv', ACV_ROW, due2, a2));
        laterLeft -= a2;
      }
      if (laterLeft > 0) rows.push(_row('milestone', 'Second payment', due2, laterLeft));
      if (bal > 0) rows.push(_row('balance', 'Balance', ON_DONE, bal));
      summary = 'Due at signing: ' + money(signing) + (ded != null && signing >= Math.min(ded, total) ? ' (your deductible)' :
        ' (' + c.OH_CAP_PCT + '% of the contract price' + (ded != null ? ', toward your ' + money(ded) + ' deductible' : '') + ')') +
        (later > 0 ? '; ' + money(later) + ' due ' + due2Lc +
          (dedLeft > 0 ? ' (the rest of your deductible' + (acvPart > 0 ? ' and your insurance ACV payment' : '') + ')' : ' (your insurance ACV payment)') : '') +
        (bal > 0 ? '; balance of ' + money(bal) + ' due on completion.' : '.');
    }

    info.reduced = true; info.milestoneCents = later; info.signingCents = signing;
    var why = OH_WHY + ' Rule would have asked ' + money(preWork) + ' before work begins; ' + money(signing) + (schedule ? ' is due before work begins' : ' is due at signing') +
      (later > 0 ? ' and ' + money(later) + ' ' + due2Lc : '') + '.' +
      (insurance && plan.deductibleCents != null && plan.deductibleCents > signing ? ' The deductible is still collected in full — never waived or reduced.' : '') +
      (soAllow > 0 ? ' Includes ' + money(soAllow) + ' (' + c.OH_SPECIAL_ORDER_PCT + '% of ' + money(soAmt) + ') for special-order materials.' : '') +
      (c.OH_MILESTONE_ENABLED ? '' : ' The milestone payment is switched off, so the rest is due on completion.');
    var out = _plan({
      rule: plan.rule, kind: plan.override ? 'override' : 'ohio-cap', mode: plan.mode, totalCents: total, depositCents: signing,
      deductibleCents: plan.deductibleCents, acvValueCents: plan.acvValueCents, acvCheckCents: plan.acvCheckCents,
      label: schedule ? DUE_BEFORE_WORK : DUE_AT_SIGNING, valueText: money(signing),
      summary: summary,
      terms: schedule ? pctShown + '% of the contract price is due before work begins' +
        (later > 0 ? ', the next payment ' + due2Lc : '') +
        ', and the balance when the work is complete. ' + _dedOwed(null)
        : (insurance ? 'Your deductible at signing' : pctShown + '% deposit at signing') +
        (later > 0 ? '; the next payment ' + due2Lc : '') + '; the balance on completion.',
      rows: rows, override: plan.override,
      repNote: join(plan.repNote, why)
    });
    out.ohio = info;
    return out;
  }

  // Which part of the location is wrong on a job over the Ohio threshold:
  // 'mixed' (one part reads Ohio, another a different state), 'none' (no state
  // to read), '' (clear, not over the threshold, or no location passed).
  // quick-quote-logic.js asks the same question; the tests hold the two equal.
  function _stateWord(v) {
    var m = /^\s*(oh|ohio|ky|kentucky|in|indiana)\s*$/i.exec(v || '');
    return m ? { o: 'OH', k: 'KY', i: 'IN' }[m[1].charAt(0).toLowerCase()] : '';
  }
  function _addressProblem(input, totalCents) {
    var c = config(input.config);
    if (!c.OH_CAP_ENABLED || !(totalCents > c.OH_CAP_MIN_CENTS)) return '';
    if (!(input.lead && typeof input.lead === 'object') && !['address', 'zip', 'state'].some(function (k) { return k in input; })) return '';
    var at = _place(input);
    var J = _jurisdictionApi();
    if (!J || typeof J.classify !== 'function') return _propertyState(input) ? '' : 'none';
    var r = J.classify(at);
    var signs = [r.state, r.addressState, r.zipState, _stateWord(at.state)].filter(Boolean);
    if (!signs.length) return 'none';
    return signs.indexOf('OH') !== -1 && signs.some(function (s) { return s !== 'OH'; }) ? 'mixed' : '';
  }
  // Does the sales tax wait for the address too? Its rate goes by the state, so
  // an estimate that charges tax and is over the threshold prints none while the
  // state is not clear (Joe, 2026-12-31). input: as compute, plus total and tax.
  // The estimate is saved with no tax and taxToConfirm: true, and nothing is
  // signed or billed from it until it is saved again with the address right.
  function taxWaits(input) {
    return toCents(input.tax) > 0 && !!_addressProblem(input, toCents(input.total));
  }
  // The state and sales tax rate of NBD's estimate or quote that was saved with its tax
  // to be confirmed, now that the address is clear: Joe's flat rate for the state until
  // his CPA confirms (2026-12-31), not the county's. null while the address is not clear,
  // and in any other state. The callers ask it only for NBD, and only for one so marked.
  var HELD_TAX = { OH: 0.065, KY: 0.06 };
  function heldTaxRate(input) {
    var st = _addressProblem(input, Infinity) ? '' : _propertyState(input);
    return HELD_TAX[st] ? { state: st, rate: HELD_TAX[st] } : null;
  }
  // The most an unsigned estimate can come to, every package, option and add-on
  // it offers counted: the $25,000 question goes by that for the whole paper, so
  // no two of its packages say different things (Lincoln, 2026-12-31).
  function topCents(est) {
    est = est || {};
    if (est.signedPrice) return 0;
    var q = est.quickQuote || {}, p = est.prices || {}, b = (est.tierRows || {}).tiers || {};
    var all = [_int(q.baseTotalCents), _int(q.totalWithOptionCents), _int(est.topCents), toCents(est.grandTotal)]
      .concat(Object.keys(p).map(function (k) { return toCents(p[k]); }), Object.keys(b).map(function (k) { return toCents((b[k] || {}).grandTotal); }),
        (est.quoteOptions || []).map(function (o) { return _int(o && o.totalCents); }));
    return Math.max.apply(null, all) + Math.round(_int(est.optionalCents) * (1 + (Number(est.taxRate) || 0)));
  }
  // Does this saved estimate still wait for its sales tax? It is marked when it
  // is saved. A Quick Quote not saved since the mark is asked fresh.
  function taxHeld(est, lead, cfg) {
    est = est || {};
    var q = est.quickQuote || {};
    return est.taxToConfirm === true || (q.taxOn === true && q.taxPct > 0 && !est.signedPrice
      && !!_addressProblem({ lead: lead || {}, config: cfg }, topCents(est)));
  }
  var ON_BOTH = ' on the customer’s record and on the estimate, then ';
  var TAX_SAVE_AGAIN = 'This estimate was saved with its sales tax still to be confirmed. Check the address' + ON_BOTH + 'open the estimate and save it again.';
  // What a paper says where its signature lines were, while the price or its
  // terms wait for the address (Joe, 2026-12-31). '' = it can be signed.
  var SIGN_LATER = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';
  function signLater(est, lead, cfg) {
    if (!est || est.signedPrice) return '';
    var p = est.depositPlan || {};
    return est.taxToConfirm === true || p.addressHold || fromEstimate(est, { lead: lead || null, config: cfg }).addressHold ? SIGN_LATER : '';
  }
  function _addressPlan(base, problem, input) {
    var none = problem === 'none';
    var plan = _plan(Object.assign({}, base, { rule: ADDRESS_RULE, kind: ADDRESS_RULE, depositCents: 0, needsDeductible: false,
      label: 'Payment terms', valueText: 'Added once we confirm the property address',
      summary: ADDRESS_TERMS, terms: ADDRESS_TERMS, rows: [],
      repNote: problem === 'tax' ? TAX_SAVE_AGAIN
        : (base.totalCents > config(input.config).OH_CAP_MIN_CENTS ? 'This job is over ' : 'This estimate offers a price over ') + fmtCents(config(input.config).OH_CAP_MIN_CENTS) + ' and its address' +
          (none ? ' has no state' : ', state and ZIP don’t agree on the state') + ', so no payment terms print. ' +
          (none ? 'Add the state, like OH or KY,' : 'Correct them') + ON_BOTH + 'save the estimate again.' }));
    plan.addressHold = true;
    return plan;
  }

  /**
   * compute(input) → plan. See _computeBase for the inputs; the Ohio cap adds
   *   input.specialOrder | input.specialOrderCents   special-order,
   *       non-returnable items' amount on the estimate (dollars | cents)
   *   input.constructionLoan                         true → cap not applied
   * and reads the property state from input.address / zip / state / lead.
   */
  function compute(input) {
    input = input || {};
    var base = _computeBase(input);
    // Without its tax a price can fall under the threshold: it is still held.
    var problem = base.kyHold ? '' : input.taxToConfirm !== true ? _addressProblem(input, Math.max(base.totalCents, input.topCents || 0))
      : _addressProblem(input, Infinity) || 'tax';
    if (problem) return _addressPlan(base, problem, input);
    return _cashDates(_ohioAdjust(base, input), input);
  }

  // NBD's cash deposit is due before work begins, as both its agreements say
  // (2026-12-27; see the header). The words only: no amount moves.
  function _cashDates(plan, input) {
    if (plan.mode !== 'cash' || plan.kyHold || !(plan.totalCents > 0) || input.priorCashTerms === true) return plan;
    if (config(input.config).INSURANCE_SCHEDULE !== 1) return plan;
    var words = function (s) { return String(s || '').replace(/\bat signing\b/g, 'before work begins'); };
    plan.label = DUE_BEFORE_WORK;
    plan.summary = words(plan.summary);
    plan.terms = words(plan.terms);
    plan.repNote = words(plan.repNote);
    plan.rows.forEach(function (r) { if (r.due === AT_SIGNING) r.due = BEFORE_WORK; });
    return plan;
  }
  // Is this plan's first payment due before work begins (not at signing)?
  function dueBeforeWork(plan) {
    return !!plan && (plan.rule === SCHEDULE_RULE || plan.label === DUE_BEFORE_WORK);
  }

  function _first() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (v != null && v !== '' && isFinite(Number(v))) return v;
    }
    return null;
  }
  // A deductible of 0 is "not entered" (V2's claim input coerces a cleared
  // field to 0), so it falls through to the lead's recorded deductible.
  function _firstPositive() {
    for (var i = 0; i < arguments.length; i++) {
      var c = toCents(arguments[i]);
      if (c != null && c > 0) return c / 100;
    }
    return null;
  }

  // V2 defaulted state.claim.deductible to a $2,500 PLACEHOLDER until this
  // rule landed (2026-09-25) and saved the claim whenever the deductible was
  // non-null — i.e. always — so every V2 estimate saved before the rule
  // carries claim.deductible 2500 whether or not anybody entered it. Such a
  // doc has no depositPlan stamp (the rule writes one on every save), so
  // "no stamp + exactly $2,500" is the unconfirmed placeholder: the lead's
  // recorded deductible wins, and with none the deductible is treated as not
  // entered (and the rep is told why) — never printed as the homeowner's.
  // V2's prefillFromLead has treated 2500 as unset for the same reason.
  var LEGACY_PLACEHOLDER_DEDUCTIBLE_CENTS = 250000;
  function hasLegacyPlaceholderDeductible(est) {
    if (!est || typeof est !== 'object' || est.depositPlan) return false;
    var c = est.claim;
    return !!(c && typeof c === 'object' && toCents(c.deductible) === LEGACY_PLACEHOLDER_DEDUCTIBLE_CENTS);
  }

  /**
   * keepsPriorInsuranceTerms(est) — was this estimate put in front of the
   * homeowner on the insurance terms from before 2026-12-27? Its stamp says so
   * (rule 'insurance'); with no stamp, a signed or sent one is taken to be.
   * "New documents only" (Joe): every paper made from it states the same terms.
   */
  function keepsPriorInsuranceTerms(est) {
    return _prior(est, function (p) { return p.rule === 'insurance'; });
  }
  // The same for a cash deposit stamped, or sent, as due "at signing".
  function keepsPriorCashTerms(est) {
    return _prior(est, function (p) { return /^cash/.test(p.rule) && p.label === DUE_AT_SIGNING; });
  }
  function _prior(est, test) {
    if (!est || typeof est !== 'object') return false;
    if (est.payTerms) return est.payTerms === 'prior';
    var p = est.depositPlan;
    return (p && p.rule) ? test(p) : _wentOut(est);
  }
  // Which terms a deal page made from this estimate must state: 'prior' or
  // 'contract'. Saved on the deal, whose snapshot is not the estimate doc.
  function payTermsOf(est) {
    return (keepsPriorInsuranceTerms(est) || keepsPriorCashTerms(est)) ? 'prior' : 'contract';
  }
  function _wentOut(est) {
    var out = function (v) { return ['sent', 'viewed', 'signed', 'accepted', 'approved'].indexOf(String(v || '').toLowerCase()) !== -1; };
    return out(est.signatureStatus) || out(est.status) || !!(est.signedPrice || est.signedAt || est.sentAt || est.acceptedAt || est.acceptedDealId);
  }

  /**
   * fromEstimate(est, opts) → plan for a SAVED or in-builder estimate doc
   * (classic, V2 or Job Template shape).
   *   opts.total / opts.totalCents — price to split (an invoice folds in
   *     approved supplements, so it passes its own total)
   *   opts.claim — live claim fields (V2 state.claim) instead of est.claim
   *   opts.lead  — lead doc; its deductible fills in when the estimate has
   *     none, or only the old $2,500 placeholder (see above)
   *   opts.overrideAmount / opts.overridePct — a rep override from the caller
   * A stored plan's override is honored; a stored plan's AMOUNT is not — the
   * deposit is recomputed, so an estimate saved under the old 50/50 / 25% / $0
   * logic gets the rule, not its stale number. One exception: the same deposit
   * rounded the old way, to the nearest $25, keeps its amount (_kept).
   */
  function fromEstimate(est, opts) {
    est = est || {};
    opts = opts || {};
    var totalCents = (opts.totalCents != null) ? _int(opts.totalCents)
      : toCents(_first(opts.total, est.grandTotal, est.total));
    var mode = opts.mode || est.mode || est.jobMode || (est.insurance === true ? 'insurance' : '');
    var claim = opts.claim || est.claim
      || ((est.insurance && typeof est.insurance === 'object') ? est.insurance : null) || {};
    var lead = opts.lead || {};
    // A live claim (opts.claim — V2's state) is the rep's current entry; only
    // the SAVED claim can carry the old placeholder.
    var placeholder = !opts.claim && hasLegacyPlaceholderDeductible(est);
    var leadDeductible = _firstPositive(lead.deductibleOrOwedByHO, lead.deductible);
    var deductible = placeholder ? leadDeductible : _firstPositive(claim.deductible, leadDeductible);
    var input = {
      totalCents: totalCents, mode: mode,
      deductible: deductible, acv: _first(claim.acv),
      config: opts.config, roundToCents: opts.roundToCents, stamp: est.depositStamp || est.depositPlan || null,
      priorInsuranceTerms: keepsPriorInsuranceTerms(est),
      priorCashTerms: keepsPriorCashTerms(est),
      taxToConfirm: taxHeld(est, lead, opts.config), topCents: topCents(est),
      // The job's location, for the Kentucky hold (2026-09-27): always
      // passed from here, so an insurance estimate with no readable state is
      // held like the contract treats it (fail closed).
      address: (opts.address != null ? opts.address : (est.addr || est.address || est.propertyAddress || lead.address || '')),
      zip: opts.zip || lead.zip || '',
      state: opts.state || lead.state || '',
      jurisdiction: opts.jurisdiction || null,
      // Ohio ORC 4722.04 inputs (2026-10-11): the estimate's own special-order
      // amount (dollars) and its construction-loan flag; a caller can override.
      specialOrder: _first(opts.specialOrder, est.specialOrderAmount, est.specialOrder),
      constructionLoan: (opts.constructionLoan != null) ? opts.constructionLoan : (est.constructionLoan === true),
      // The lead's insurance signals (claim number, carrier, jobType) decide
      // the Kentucky hold too, not just the estimate's mode (2026-10-03).
      lead: opts.lead || null
    };
    var stored = est.depositPlan && est.depositPlan.override;
    if (opts.overrideAmount != null && opts.overrideAmount !== '') input.overrideAmount = opts.overrideAmount;
    else if (opts.overridePct != null && opts.overridePct !== '') input.overridePct = opts.overridePct;
    else if (stored && stored.amountCents != null) input.overrideAmount = stored.amountCents / 100;
    else if (stored && stored.pct != null) input.overridePct = stored.pct;
    else if (est.depositPctOverride != null && est.depositPctOverride !== '') input.overridePct = est.depositPctOverride;
    else if (est.depositOverridePct != null && est.depositOverridePct !== '') input.overridePct = est.depositOverridePct;
    var plan = compute(input);
    if (plan.rule === 'insurance' && config(opts.config).INSURANCE_SCHEDULE === 1) {
      plan.repNote = plan.repNote ? plan.repNote + ' ' + PRIOR_TERMS_NOTE : PRIOR_TERMS_NOTE;
    }
    if (placeholder && plan.mode === 'insurance' && plan.totalCents > 0) {
      var why = (leadDeductible != null)
        ? 'This estimate was saved with the old $2,500 placeholder deductible, so the customer record’s ' +
          fmtCents(toCents(leadDeductible)) + ' deductible is used.'
        : 'This estimate was saved with the old $2,500 placeholder deductible, which nobody confirmed — enter the real deductible to set the deposit.';
      plan.repNote = (plan.repNote && !plan.needsDeductible) ? (why + ' ' + plan.repNote) : why;
      plan.legacyPlaceholderDeductible = true;
    }
    return plan;
  }

  // The persisted / whitelisted shape: display strings + cents, no repNote
  // (rep-facing) and no claim internals beyond what the summary already says.
  function toStored(plan) {
    if (!plan || !(plan.totalCents > 0)) return null;
    return {
      v: 1,
      kind: plan.kind, rule: plan.rule, mode: plan.mode,
      totalCents: plan.totalCents, depositCents: plan.depositCents, balanceCents: plan.balanceCents,
      pct: plan.pct,
      label: plan.label, valueText: plan.valueText, summary: plan.summary, terms: plan.terms,
      rows: (plan.rows || []).map(function (r) {
        return { label: r.label, due: r.due, amountCents: r.amountCents, amountText: r.amountText };
      }),
      override: plan.override ? {
        pct: plan.override.pct == null ? null : plan.override.pct,
        amountCents: plan.override.amountCents == null ? null : plan.override.amountCents
      } : null,
      // Ohio ORC 4722.04 cap (2026-10-11): cents + the milestone, nothing rep-facing.
      ohio: (plan.ohio && plan.ohio.applies) ? {
        capPct: plan.ohio.capPct, limitCents: plan.ohio.limitCents, reduced: plan.ohio.reduced === true,
        milestoneCents: plan.ohio.milestoneCents || 0, specialOrderCents: plan.ohio.specialOrderCents || 0
      } : null
    };
  }

  /**
   * invoiceDeposit(plan) → { depositCents, awaitingCarrierNumbers, note }
   * What the job's invoice asks for BEFORE the balance — the invoice's
   * depositAmount, which invoice-charge.js chargeDueNow charges first (the
   * pay link, the Stripe invoice, the portal's amount-due card).
   *
   * Insurance jobs, Kentucky and Ohio alike (Jo's rule, 2026-09-25): the
   * deductible + the carrier's first (ACV) check, from the figures recorded
   * on the claim; the rest (depreciation, supplements) on completion.
   * Before 2026-10-07 (homeowner money audit H2) a Kentucky invoice carried
   * plan.depositCents — $0, because nothing is due AT SIGNING — so once the
   * KRS 367.626 window ran, the link charged the whole job ($13,250) instead
   * of the $9,000 the estimate, deal room and portal plan promised. The KY
   * hold itself (ky-insurance-law.js payLinkHold) still decides WHEN.
   *
   * Never a guess: an insurance job with no deductible, or a Kentucky job
   * with no ACV, is awaitingCarrierNumbers — the invoice bills nothing until
   * the rep enters them (an Ohio deductible with no ACV yet stays the
   * deductible, which the rule says is always due).
   *
   * A job over $25,000 with no clear state (rule 'address-hold', 2026-12-31) bills
   * nothing the same way, until the address is right: awaitingAddress says which.
   *
   * On the contract schedule (2026-12-27) the claim's figures decide nothing:
   * the invoice asks for the payment due before work begins, like a cash job's.
   */
  var AWAITING_NOTE = 'Waiting on the carrier’s numbers — enter the deductible and the ACV on the estimate, then tap ' +
    'Create Invoice again. Nothing is billed until then.';
  function invoiceDeposit(plan) {
    var none = { depositCents: 0, milestoneCents: 0, awaitingCarrierNumbers: false, note: '' };
    if (!plan || !(plan.totalCents > 0)) return none;
    if (plan.rule === ADDRESS_RULE) {
      return { depositCents: 0, milestoneCents: 0, awaitingCarrierNumbers: true, awaitingAddress: true,
        note: (plan.repNote || '') + ' Then tap Create Invoice again. Nothing is billed until then.' };
    }
    var total = plan.totalCents;
    var insurance = plan.mode === 'insurance' || plan.kyHold === true;
    // Ohio cap (2026-10-11): the invoice asks for the SIGNING deposit; the
    // milestone payment is held until the rep releases it (invoice-charge.js).
    var ms = (plan.ohio && plan.ohio.applies && plan.ohio.reduced) ? (plan.ohio.milestoneCents || 0) : 0;
    if (!insurance || plan.rule === SCHEDULE_RULE) return { depositCents: plan.depositCents, milestoneCents: ms, awaitingCarrierNumbers: false, note: '' };
    if (plan.needsDeductible || plan.deductibleCents == null) {
      return { depositCents: 0, milestoneCents: 0, awaitingCarrierNumbers: true, note: AWAITING_NOTE };
    }
    if (!plan.kyHold) return { depositCents: plan.depositCents, milestoneCents: ms, awaitingCarrierNumbers: false, note: '' };
    var ded = plan.deductibleCents;
    if (ded >= total) return { depositCents: total, milestoneCents: 0, awaitingCarrierNumbers: false, note: '' };
    if (plan.acvCheckCents == null) return { depositCents: 0, milestoneCents: 0, awaitingCarrierNumbers: true, note: AWAITING_NOTE };
    return { depositCents: Math.min(total, ded + plan.acvCheckCents), milestoneCents: 0, awaitingCarrierNumbers: false, note: '' };
  }

  /**
   * chargeDueNow(inv, o) — what an invoice asks for RIGHT NOW, in cents. The
   * rule and its history are in functions/invoice-charge.js (the pay link,
   * the Stripe invoice and the portal card use it from there); it lives here
   * so the browser's invoice email, text, reminder and detail view ask for
   * the same amount (2026-12-22: an Ohio job over $25,000 was emailed
   * "Due now: $28,800.00" while the link charged nothing until release).
   * inv: the CRM invoice doc (dollar fields). o.totalCents: the caller's
   * reconciled total (functions/stripe.js).
   * → { kind, chargeCents, balanceCents, depositLeftCents, nextCents? }
   *   kind: 'deposit' | 'milestone' | 'balance' | 'none', or $0 due while
   *   'scheduled' (Ohio: next payment not released) / 'awaiting' (carrier
   *   numbers missing).
   */
  function chargeDueNow(inv, o) {
    var c = function (v) { var n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : 0; };
    var i = inv || {};
    var paidC = Math.max(0, c(i.amountPaid));
    // No total on the doc (a thin legacy / mirror row): what is owed + paid.
    var hasTotal = i.total != null && i.total !== '' && Number.isFinite(Number(i.total));
    var totalC = (o && o.totalCents != null) ? Math.round(Number(o.totalCents))
      : (hasTotal ? c(i.total) : Math.max(0, c(i.balanceDue)) + paidC);
    var balanceC = Math.max(0, totalC - paidC);
    var depC = Math.max(0, c(i.depositAmount));
    var split = depC > 0 && depC < totalC;
    var depMet = i.depositPaid === true || paidC >= depC;
    var depLeftC = split && !depMet ? Math.min(depC - paidC, balanceC) : 0;
    var res = function (kind, chargeC, more) {
      return Object.assign({ kind: kind, chargeCents: chargeC, balanceCents: balanceC, depositLeftCents: depLeftC }, more || {});
    };
    if (!(balanceC > 0)) { depLeftC = 0; return res('none', 0); }
    // An insurance invoice made before the carrier's numbers were on the claim
    // (invoiceDeposit above, 2026-10-07): nothing is charged — not the whole
    // job, which is what an invoice with no deposit used to charge.
    if (i.awaitingCarrierNumbers === true) { depLeftC = 0; return res('awaiting', 0); }
    if (depLeftC > 0) return res('deposit', depLeftC);
    if (i.ohioHold === true && depC > 0) {
      var msC = Math.max(0, c(i.milestoneAmount));
      if (i.milestoneReleased !== true) return res('scheduled', 0, { nextCents: msC > 0 ? Math.min(msC, balanceC) : null });
      var msTarget = Math.min(totalC, depC + msC);
      if (msC > 0 && paidC < msTarget) return res('milestone', Math.min(msTarget - paidC, balanceC));
    }
    return res('balance', balanceC);
  }

  /**
   * payLinkFits(inv, due) — does the invoice's saved pay link charge exactly
   * what is due now? A link minted for the paid deposit, or for the whole
   * total, does not (the test invoice-charge.js portalBalanceCard makes for
   * the portal). An unstamped link charged the whole balance.
   */
  function payLinkFits(inv, due) {
    var i = inv || {}, d = due || chargeDueNow(i), c = i.stripeChargeCents, p = i.stripeChargePaidCents;
    if (c == null || c === '') return d.kind === 'balance';
    return Math.round(Number(c)) === d.chargeCents && (!i.stripeChargeKind || i.stripeChargeKind === d.kind)
      && (p == null || p === '' || Math.round(Number(p)) === Math.round((Number(i.amountPaid) || 0) * 100));
  }

  // Generic statement of the rule for boilerplate that knows no job (company
  // profile payment-terms defaults, contract fallback).
  function policyText(override) {
    var c = config(override);
    var under = fmtCents(c.CASH_NO_DEPOSIT_UNDER_CENTS);
    var pct = c.CASH_DEPOSIT_PCT;
    var when = c.INSURANCE_SCHEDULE ? 'before work begins; ' : 'at contract signing, ';
    var done = 'is due when the work is complete. ';
    var half = pct + '% of the contract price is due before work begins and the balance ' + done;
    var full = 'the full contract price ' + done;
    // A company that takes no cash deposit (pct 0 — a new company's neutral
    // default until it sets its own rule, 2026-10-04) says exactly that.
    var cash = (c.CASH_DEPOSIT_PCT <= 0)
      ? 'Cash jobs: no deposit — payment in full on completion. '
      : (c.CASH_NO_DEPOSIT_UNDER_CENTS > 0
        ? 'Cash jobs of ' + under + ' or less: no deposit — payment in full on completion. ' +
          'Cash jobs over ' + under + ': ' + c.CASH_DEPOSIT_PCT + '% deposit ' + when + 'balance on completion. '
        : 'Cash jobs: ' + c.CASH_DEPOSIT_PCT + '% deposit ' + when + 'balance on completion. ');
    var ohio = (c.OH_CAP_ENABLED && c.CASH_DEPOSIT_PCT > c.OH_CAP_PCT)
      ? 'Ohio jobs over ' + fmtCents(c.OH_CAP_MIN_CENTS) + ': the deposit ' + (c.INSURANCE_SCHEDULE ? 'before work begins' : 'at signing') + ' is limited to ' + c.OH_CAP_PCT +
        '% of the contract price' + (c.OH_SPECIAL_ORDER_PCT > 0 ? ' (plus up to ' + c.OH_SPECIAL_ORDER_PCT + '% of any special-order, non-returnable materials)' : '') +
        (c.OH_MILESTONE_ENABLED && c.OH_MILESTONE_PCT > 0 ? '; a second payment of ' + c.OH_MILESTONE_PCT + '% is due when materials are delivered or work begins' : '') +
        '; the balance is due on completion. '
      : '';
    var claims = !c.INSURANCE_SCHEDULE
      ? 'Insurance claims: the homeowner’s deductible is due at signing and the insurance ACV payment (the carrier’s first check) ' +
        'is due as soon as the carrier releases it; the balance is due on completion. '
      : 'Ohio insurance claims' + (pct > 0 && c.CASH_NO_DEPOSIT_UNDER_CENTS > 0
        ? ' over ' + under + ': ' + half + 'Ohio insurance claims of ' + under + ' or less: ' + full
        : ': ' + (pct > 0 ? half : full));
    return cash + ohio + claims +
      'Kentucky insurance claims: nothing is due at signing; the deductible and the ACV payment are due after the insurer’s ' +
      'written coverage decision and the 5-business-day cancellation window. ' +
      'The deductible is the homeowner’s responsibility and is never waived or reduced.';
  }

  // ONE due-date rule for every invoice (2026-10-03). The Stripe invoice
  // (functions/stripe-crm-invoice.js days_until_due) and the NBD-500 PDF
  // (money-paper-logic.js) said 7 days — Jo's live-CRM handoff, 2026-09-30:
  // "7 days; was 14" — while the CRM invoice doc and its terms said Net 14,
  // so one bill carried two due dates. Every writer now reads this value.
  var INVOICE_DUE_DAYS = 7;
  var INVOICE_DUE_ZONE = 'America/New_York';
  // Eastern wall-clock time minus the instant (EDT -4h, EST -5h).
  function _etOffsetMs(t) {
    var p = new Intl.DateTimeFormat('en-US', { timeZone: INVOICE_DUE_ZONE, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(t));
    var g = function (k) { for (var i = 0; i < p.length; i++) if (p[i].type === k) return +p[i].value; return 0; };
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(t / 1000) * 1000;
  }
  // 7 Eastern CALENDAR days on, same wall-clock time. Adding 168h made the
  // due date the 6th day across the November DST change (review round 4
  // R4-6-7): created Oct 31 12:30am ET, due Nov 6 11:30pm.
  function invoiceDueDateMs(nowMs) {
    var n = Number(nowMs);
    var t = Number.isFinite(n) ? n : Date.now();
    var wall = t + _etOffsetMs(t) + INVOICE_DUE_DAYS * 86400000; // the target, as Eastern wall time
    var guess = wall - _etOffsetMs(t);
    return wall - _etOffsetMs(guess);
  }
  // The terms line of a new invoice. "Net 7" is a payment term too, so a job
  // whose address is not clear prints only the sentence.
  function invoiceTerms(plan) {
    var says = (plan && plan.summary) || '';
    return (plan && plan.rule === ADDRESS_RULE) ? says : netTermsText() + (says ? ' ' + says : '');
  }
  function netTermsText() { return 'Net ' + INVOICE_DUE_DAYS + '.'; }

  var API = {
    INVOICE_DUE_DAYS: INVOICE_DUE_DAYS,
    invoiceDueDateMs: invoiceDueDateMs,
    netTermsText: netTermsText,
    invoiceTerms: invoiceTerms,
    DEFAULTS: DEFAULTS,
    config: config,
    compute: compute,
    taxWaits: taxWaits,
    heldTaxRate: heldTaxRate,
    taxHeld: taxHeld,
    signLater: signLater,
    SIGN_LATER: SIGN_LATER,
    topCents: topCents,
    TAX_SAVE_AGAIN: TAX_SAVE_AGAIN,
    fromEstimate: fromEstimate,
    toStored: toStored,
    invoiceDeposit: invoiceDeposit,
    chargeDueNow: chargeDueNow,
    payLinkFits: payLinkFits,
    policyText: policyText,
    hasLegacyPlaceholderDeductible: hasLegacyPlaceholderDeductible,
    keepsPriorInsuranceTerms: keepsPriorInsuranceTerms,
    keepsPriorCashTerms: keepsPriorCashTerms,
    payTermsOf: payTermsOf,
    dueBeforeWork: dueBeforeWork,
    fmtCents: fmtCents,
    toCents: toCents,
    isInsuranceMode: isInsuranceMode
  };

  if (typeof window !== 'undefined') window.NBDDepositRule = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();

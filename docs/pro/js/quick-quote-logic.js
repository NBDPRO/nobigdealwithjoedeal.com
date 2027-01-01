/**
 * quick-quote-logic.js — Quick Quote, pure (2026-12-14, J-021, NBD-9417 live quote test).
 * documentation/projects/QUICK-QUOTE-2026-12-14.md
 *
 * Joe's spec: a customer quote built in about 60 seconds from the customer page.
 * Free-text lines with one flat price each, optional add-ons shown apart from the
 * base total, no forced tax and no overhead-and-profit line, quote date, valid-through,
 * intro note and payment terms, a clean proposal-style PDF and an email with an
 * optional card payment link.
 *
 * ONE MODULE, TWO COPIES (like card-fee.js): docs/pro/js/quick-quote-logic.js
 * (window.NBDQuickQuote) and functions/quick-quote-logic.js. The test pins them
 * byte-identical after EOL normalisation: edit one, copy it over.
 *
 * Money is integer cents everywhere. Nothing here touches the network.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDQuickQuote = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Joe's header for NBD's own quotes (spec, 2026-12-14). Another tenant's
  // quote reads its own company profile (companyFor).
  var NBD_OWNER_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
  var NBD_COMPANY = Object.freeze({
    name: 'No Big Deal Solutions LLC',
    email: 'info@nobigdealwithjoedeal.com',
    phone: '(859) 420-7382',
    website: 'nobigdealwithjoedeal.com',
    signoff: 'Joe Deal', // the covering email only
    mailName: 'No Big Deal Home Solutions', // under Joe's name in a customer email (Joe, 2026-12-30); papers keep the LLC
    // Who signs for the LLC on the paper: Managing Member, never "Owner"
    // (document-generator.js NBD_REP_SIGNER, Joe 2026-12-19).
    signer: 'Jonathan Deal, Managing Member'
  });
  var DEPOSIT_THRESHOLD_CENTS = 200000; // "over $2,000"
  var CARD_FEE_PCT = 3;
  // Joe, 2026-11-18 and 2026-12-30: never more than the card costs. The server works out the figure
  // (functions/quick-quote.js linkPlan); this file only words it. Off until quickQuoteFeeCap is on.
  var FEE_CAP_FLAG = 'quickQuoteFeeCap';
  var FEE_CAP_RULE = CARD_FEE_PCT + '% of the payment, or our estimated cost to process the card if that is less';
  // NBD Document Standard orange. The PDF and the email leave the CRM, where no theme tokens exist.
  var DOC_ORANGE = '#BD5728';
  // Joe, 2026-12-29: no fee on debit cards. The pay page asks for the card type (functions/quick-quote-pay.js).
  var DEBIT_NOTE = 'Debit cards have no card fee. You can also pay by check or bank transfer (ACH) with no fee.';
  var VALID_DAYS = 30;
  var MAX_VALID_DAYS = 365;
  var MAX_LINES = 40;
  var MAX_OPTIONS = 10;
  var MAX_PHOTOS = 6;
  var MAX_TEXT = 300;
  var MAX_NOTE = 2000;
  var MAX_LINE_CENTS = 100000000; // $1,000,000 per line

  // ── Words a customer quote never prints (Joe's rules for every CRM PDF/email) ──
  // Each entry: [id, regex, what to write instead]. Matching is whole-word and
  // case-insensitive. "GAF Certified" is allowed and nothing here touches it.
  var FORBIDDEN = [
    ['license-claim', /\blicen[cs]ed\b/i, 'leave it out'],
    ['lifetime', /\blifetime\b/i, 'leave it out'],
    ['warranty-years', /\bwarrant(y|ies)\b[^.\n]{0,30}\b\d+\s*-?\s*(year|yr)s?\b|\b\d+\s*-?\s*(year|yr)s?\b[^.\n]{0,30}\bwarrant(y|ies)\b/i, 'leave out the years'],
    ['pledge', /\bNBD\s+Pledge\b/i, 'leave it out'],
    ['inspection', /\binspect(ion|ions|ed|ing)?\b/i, 'Roof Check'],
    ['insurance', /\binsur(ance|ed|er|ers)\b/i, 'leave it out'],
    ['claim', /\bclaims?\b/i, 'leave it out'],
    ['adjuster', /\badjust(er|ers|or|ors)\b/i, 'leave it out'],
    ['storm', /\bstorms?\b/i, 'leave it out'],
    ['matching', /\bmatch(ing|es|ed)?\b/i, 'say compatible, available or repairable'],
    ['dba', /\bd\s*\/\s*b\s*\/\s*a\b|\bdba\b/i, 'leave it out'],
    ['hourly', /\bhourly\b|\bper\s+hour\b|\/\s*hr\b|\bman[- ]?hours?\b|\blabor\s+hours?\b/i, 'use a flat price'],
    ['overhead-profit', /\bO\s*&\s*P\b|\boverhead\b|\bmark-?up\b|\bmargin\b/i, 'leave it out'],
    ['yelp', /\byelp\b/i, 'leave it out'],
    ['old-name', /\bNo\s+Big\s+Deal\s+Home\s+Solutions\b/i, 'No Big Deal Solutions LLC'],
    ['cost', /\b(our|contractor|material|labor)\s+costs?\b|\bcost\s+basis\b|\bat\s+cost\b/i, 'show the price only']
  ];

  /** -> [{ id, word, hint }] for every forbidden term found in `text`. */
  function scanForbidden(text) {
    var s = String(text == null ? '' : text);
    var out = [];
    for (var i = 0; i < FORBIDDEN.length; i++) {
      var m = FORBIDDEN[i][1].exec(s);
      if (m) out.push({ id: FORBIDDEN[i][0], word: m[0], hint: FORBIDDEN[i][2] });
    }
    return out;
  }

  // ── Money ───────────────────────────────────────────────────────────────
  /** "$1,250.50" / "1250.5" / 1250.5 -> 125050. Unreadable or negative -> null. */
  function parseMoneyToCents(v) {
    if (typeof v === 'number') {
      if (!isFinite(v) || v < 0) return null;
      return Math.round(v * 100);
    }
    var s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
    if (s === '' || !/^\d*(\.\d{0,2})?$/.test(s) || s === '.') return null;
    var parts = s.split('.');
    var dollars = parts[0] === '' ? 0 : parseInt(parts[0], 10);
    var cents = parts[1] ? parseInt((parts[1] + '0').slice(0, 2), 10) : 0;
    var total = dollars * 100 + cents;
    return isFinite(total) ? total : null;
  }

  function fmtCents(c) {
    var n = Math.round(Number(c) || 0);
    var neg = n < 0; n = Math.abs(n);
    var d = Math.floor(n / 100), r = n % 100;
    var ds = String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + '$' + ds + '.' + (r < 10 ? '0' : '') + r;
  }

  function _text(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max || MAX_TEXT);
  }
  function _note(v) {
    return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_NOTE);
  }

  // ── Quantities (J-135 A7, 2026-12-30) ───────────────────────────────────
  // A line can say how much of it there is: qty and unit, which the customer
  // reads, and a price for each unit, which only the company reads. With all
  // of it, the line's price is qty x unit price. Without a quantity a line is
  // the one flat price it always was. unitCents never leaves the quote record:
  // no paper, email or customer page prints it.
  var MAX_QTY = 100000;
  function _blank(v) { return v == null || String(v).trim() === ''; }
  /** "1,250.5" -> 1250.5. Zero, negative, unreadable or finer than hundredths -> null. */
  function parseQty(v) {
    var s = String(v == null ? '' : v).replace(/[,\s]/g, '');
    if (!/^\d*(\.\d{0,2})?$/.test(s) || !/\d/.test(s)) return null;
    var n = Math.round(Number(s) * 100) / 100;
    return n > 0 && n <= MAX_QTY ? n : null;
  }
  /** "120 LF"; '' for a line with no quantity. */
  function qtyText(l) {
    if (!l || !(l.qty > 0)) return '';
    var p = String(l.qty).split('.');
    return p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (p[1] ? '.' + p[1] : '') + (l.unit ? ' ' + l.unit : '');
  }
  function hasQty(lines) { return (lines || []).some(function (l) { return l.qty > 0; }); }
  /** One line in words, for a place with no quantity column: "6-inch gutters (120 LF)". */
  function lineWords(l) { var q = qtyText(l); return l.text + (q ? ' (' + q + ')' : ''); }
  /** What a Qty column says on a quote where some lines have quantities: a flat line is one lot. */
  function qtyCell(l) { return qtyText(l) || '1 lot'; }

  /**
   * Lines as typed -> [{ text, cents }], plus { qty, unit, unitCents } on a line
   * that has a quantity. A row with nothing in it is a blank row and is
   * dropped; a row with text and no readable price is kept with cents null so
   * the caller can point at it.
   */
  function normalizeLines(rows, max) {
    return _rows(rows, max).map(function (l) { delete l.bad; return l; });
  }
  function _rows(rows, max) {
    var out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      r = r || {};
      var text = _text(r.text != null ? r.text : r.description);
      var raw = r.cents != null ? r.cents : r.price;
      var cents = (typeof r.cents === 'number' && isFinite(r.cents) && Math.floor(r.cents) === r.cents && r.cents >= 0) ? r.cents : parseMoneyToCents(raw);
      var blankPrice = raw == null || String(raw).trim() === '';
      var rawUnit = r.unitCents != null ? r.unitCents / 100 : r.unitPrice;
      if (!text && blankPrice && _blank(r.qty) && _blank(rawUnit)) return;
      var line = { text: text, cents: cents };
      if (!_blank(r.qty) || !_blank(rawUnit)) {
        var qty = parseQty(r.qty), unitCents = _blank(rawUnit) ? null : parseMoneyToCents(rawUnit);
        if (qty == null) line.bad = _blank(r.qty) ? 'noQty' : 'qty';
        else {
          line.qty = qty; line.unit = _text(r.unit, 12);
          if (!_blank(rawUnit) && !(unitCents > 0)) { line.bad = 'unitPrice'; line.cents = null; }
          else if (unitCents) { line.unitCents = unitCents; line.cents = Math.round(Math.round(qty * 100) * unitCents / 100); }
        }
      }
      if (line.cents != null && line.cents > MAX_LINE_CENTS) line.cents = null;
      out.push(line);
    });
    return out.slice(0, max || MAX_LINES);
  }

  /** Problems that stop a quote from being saved or sent. -> [string]. */
  function validate(q) {
    q = q || {};
    var errs = [];
    var lines = _rows(q.lines);
    var opts = _rows(q.options, MAX_OPTIONS);
    var QTY_ERR = { qty: ' needs a quantity above zero, like 120 or 12.5.', noQty: ' has a unit price but no quantity.', unitPrice: ' needs a unit price above zero, or none.' };
    if (!lines.length) errs.push('Add at least one line with a price.');
    lines.forEach(function (l, i) {
      if (!l.text) errs.push('Line ' + (i + 1) + ' needs a description.');
      if (l.bad) errs.push('Line ' + (i + 1) + QTY_ERR[l.bad]);
      else if (l.cents == null) errs.push('Line ' + (i + 1) + ' needs a price.');
    });
    opts.forEach(function (l, i) {
      if (!l.text) errs.push('Option ' + (i + 1) + ' needs a description.');
      if (l.bad) errs.push('Option ' + (i + 1) + QTY_ERR[l.bad]);
      else if (l.cents == null) errs.push('Option ' + (i + 1) + ' needs a price.');
    });
    var t = taxPct(q.taxPct);
    if (q.taxOn === true && !(t > 0)) errs.push('Enter a tax rate, or turn tax off.');
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.validThrough || '') && q.validThrough > lastDayMax(q.now)) errs.push('Pick a valid through date no more than a year from now.');
    return errs;
  }

  function taxPct(v) {
    var n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
    return isFinite(n) && n > 0 && n <= 20 ? Math.round(n * 1000) / 1000 : 0;
  }
  function _taxOf(cents, pct) { return pct > 0 ? Math.round(cents * pct / 100) : 0; }

  /**
   * Totals. Tax is opt-in (taxOn true and a rate); there is never an overhead
   * or profit line. Options are NOT in the base total.
   */
  function computeTotals(q) {
    q = q || {};
    var lines = normalizeLines(q.lines);
    var opts = normalizeLines(q.options, MAX_OPTIONS);
    var pct = q.taxOn === true ? taxPct(q.taxPct) : 0;
    var sum = function (arr) { return arr.reduce(function (s, l) { return s + (l.cents || 0); }, 0); };
    var baseSub = sum(lines), optSub = sum(opts);
    var baseTax = _taxOf(baseSub, pct), optTax = _taxOf(optSub, pct);
    return {
      lines: lines,
      options: opts,
      taxPct: pct,
      baseSubtotalCents: baseSub,
      baseTaxCents: baseTax,
      baseTotalCents: baseSub + baseTax,
      optionSubtotalCents: optSub,
      optionTaxCents: optTax,
      optionTotalCents: optSub + optTax,
      totalWithOptionCents: baseSub + baseTax + optSub + optTax
    };
  }

  // ── Dates ───────────────────────────────────────────────────────────────
  function _isoDay(d) {
    var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    return y + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  /** The latest day a quote can be good through: a year from now (Joe, 2026-12-29). YYYY-MM-DD in local time. */
  function lastDayMax(now) {
    var d = now instanceof Date ? new Date(now.getTime()) : new Date();
    d.setDate(d.getDate() + MAX_VALID_DAYS);
    return _isoDay(d);
  }
  /** -> { quoteDate, validThrough } as YYYY-MM-DD in local time. */
  function defaultDates(now) {
    var d = now instanceof Date ? new Date(now.getTime()) : new Date();
    var v = new Date(d.getTime()); v.setDate(v.getDate() + VALID_DAYS);
    return { quoteDate: _isoDay(d), validThrough: _isoDay(v) };
  }
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  /** "2026-12-14" -> "December 14, 2026". Anything else -> ''. */
  function longDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    var mi = parseInt(m[2], 10) - 1;
    if (mi < 0 || mi > 11) return '';
    return MONTHS[mi] + ' ' + parseInt(m[3], 10) + ', ' + m[1];
  }

  // ── Payment terms (Joe, 2026-12-14) ─────────────────────────────────────
  // Over $2,000: 50% deposit to schedule, balance at completion.
  // $2,000 or less: due at completion.
  // Kentucky insurance job: nothing at signing or before the cancellation
  // period ends. The words never mention insurance (Joe's wording rules).
  //
  // The amounts come from deposit-rule.js like every other paper (2026-12-22):
  // an Ohio job over $25,000 is held to its 10% at signing, and another
  // company gets its own deposit rule (o.depositConfig, tenant-rules.js /
  // tenant-ops-logic.js depositConfigFor), never NBD's 50%.
  //
  // Any other insurance job (2026-12-30) follows the signed agreement's one
  // schedule, never the cash deposit: deposit-rule.js 'insurance-schedule',
  // 50% before work begins over $2,000 and the balance when the work is
  // complete, with Ohio's 10% over $25,000. Another company has no such
  // schedule on file, so its quote asks for nothing and points to its contract.
  //
  // Typed terms (2026-12-30): on an Ohio property whose price, with or without
  // the option, is over $25,000, no more than 10% may be taken before work
  // begins (ORC 4722.04). "Half to order the shingles" has no number to check,
  // so typed terms are not printed on such a quote at all: terms.locked.
  //
  // Card links (2026-12-30) are held to the same 10%, option or not: see
  // paymentLinkPlan. terms.linkLimit carries what deposit-rule.js found.
  var KY_TERMS = 'Nothing is due at signing, and no payment is due before your cancellation period ends. The balance is due at completion.';
  function _depositRule() {
    if (typeof window !== 'undefined' && window.NBDDepositRule) return window.NBDDepositRule;
    if (typeof require === 'function') {
      try { return require('./deposit-rule'); } catch (_) { /* browser / sandbox */ }
    }
    return null;
  }
  // What deposit-rule.js says may be taken before work begins on one total:
  // capCents null = no Ohio limit; unknown = over $25,000 with no readable state.
  function _limitOf(p) { return { capCents: p.ohio && p.ohio.applies ? p.ohio.limitCents : null, unknown: !!p.stateWarning }; }
  // Does one part of the address read Ohio and another a different state? The
  // record is read as Kentucky then, which is right for the claim rules but
  // would lift Ohio's limit, so a card link treats the state as not known and,
  // over $25,000, the quote prints no payment terms until it is corrected
  // (Joe, 2026-12-30). null = the law file is not here to ask.
  var MIXED_ADDRESS = 'This job is over $25,000 and its address, state and ZIP don\u2019t agree on the state, so the quote prints no payment terms. Correct them on the customer\u2019s record.';
  // The same when no state can be read at all (Joe, 2026-12-30: "no payment terms print until the state is filled in").
  var NO_STATE = 'This job is over $25,000 and its address has no state, so the quote prints no payment terms. Add the state, like OH or KY, to the address on the customer\u2019s record.';
  function _stateWord(v) { var m = /^\s*(oh|ohio|ky|kentucky|in|indiana)\s*$/i.exec(v || ''); return m ? { o: 'OH', k: 'KY', i: 'IN' }[m[1].charAt(0).toLowerCase()] : ''; }
  // -> 'mixed', 'none' or '' (the state is clear); null = not checked.
  function _stateProblem(o) {
    var J = typeof window !== 'undefined' && window.NBDJurisdiction;
    if (!J && typeof require === 'function') { try { J = require('./ky-insurance-law'); } catch (_) { /* browser / sandbox */ } }
    if (!J || typeof J.classify !== 'function') return null;
    var c = J.classify({ address: o.address || '', zip: o.zip || '', state: o.state || '' });
    var signs = [c.state, c.addressState, c.zipState, _stateWord(o.state)].filter(Boolean);
    if (!signs.length) return 'none';
    return signs.indexOf('OH') !== -1 && signs.some(function (s) { return s !== 'OH'; }) ? 'mixed' : '';
  }
  // The same question for a whole quote: only over $25,000, counting an option.
  function _overProblem(o, total, withOpt) { return (o.hasOption ? withOpt : total) > LINK_CHECK_OVER_CENTS ? _stateProblem(o) : ''; }
  // The rate depends on the state, so while it is not clear a quote prints no
  // tax figure, and its totals are before tax (Joe, 2026-12-31). The typed rate
  // is saved, and prints once the address is corrected.
  function _taxWarning(problem) {
    return 'This job is over $25,000 and its address' + (problem === 'none' ? ' has no state, so sales tax prints as to be confirmed. Add the state, like OH or KY,'
      : ', state and ZIP don\u2019t agree on the state, so sales tax prints as to be confirmed. Correct them') + ' on the customer\u2019s record.';
  }
  var TAX_TO_CONFIRM = 'Sales tax: to be confirmed once the address is fixed';
  // Saved while the tax was held, it stays held until it is saved again, so its
  // papers, its saved price and a contract made from it always say the same.
  var SAVE_AGAIN = 'This quote was saved with its sales tax still to be confirmed. Check the address on the customer\u2019s record, then open the quote and save it again.';
  // Nothing on a held quote is signed: no acceptance boxes and no signature lines
  // until it is fixed and saved again (Joe, 2026-12-31).
  var SIGN_LATER = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';
  function _withoutTax(t) {
    return Object.assign({}, t, { taxNote: TAX_TO_CONFIRM, baseTaxCents: 0, baseTotalCents: t.baseSubtotalCents,
      optionTaxCents: 0, optionTotalCents: t.optionSubtotalCents, totalWithOptionCents: t.baseSubtotalCents + t.optionSubtotalCents });
  }
  function _beforeTax(t) { return t.taxNote ? ' before sales tax' : ''; }
  // The two together. The option is not chosen yet, so the lower limit holds.
  function _linkLimit(base, withOption, o) {
    if (!base || withOption === undefined) return null;
    var caps = [base.capCents, withOption && withOption.capCents].filter(function (c) { return typeof c === 'number'; });
    return { capCents: caps.length ? Math.min.apply(null, caps) : null, unknown: base.unknown || !!(withOption && withOption.unknown) || _stateProblem(o) !== '',
      byOption: base.capCents === null && !base.unknown };
  }
  // -> { depositCents, pct, laterCents, warning, limit } for one total.
  function _depositFor(total, o) {
    var R = _depositRule();
    if (!R) {
      var half = total > DEPOSIT_THRESHOLD_CENTS ? Math.round(total / 2) : 0;
      return { depositCents: half, pct: 50, laterCents: 0, warning: '' };
    }
    // NBD's quote deposit is an exact 50%, not rounded to $25; another
    // company's rounds the way its own rule says.
    var p = R.compute({ totalCents: total, mode: 'cash', address: o.address || '', zip: o.zip || '', state: o.state || '',
      config: o.depositConfig || {}, roundToCents: o.depositConfig ? null : 1 });
    var capped = !!(p.ohio && p.ohio.reduced);
    return { depositCents: p.depositCents, pct: capped ? p.ohio.capPct : p.pct, laterCents: capped ? p.ohio.milestoneCents : 0, warning: p.stateWarning || '', limited: !!(p.ohio && p.ohio.applies), limit: _limitOf(p) };
  }
  function _depositText(total, d, optionPct) {
    var bal = total - d.depositCents - d.laterCents;
    return d.pct + '% deposit (' + fmtCents(d.depositCents) + ') to schedule the work.'
      + (d.laterCents > 0 ? ' ' + fmtCents(d.laterCents) + ' is due when your materials are delivered or work begins.' : '')
      + (bal > 0 ? ' The balance (' + fmtCents(bal) + ') is due at completion.' : '')
      + (optionPct ? ' If you add the option, the deposit is ' + optionPct + '% of the new total.' : '');
  }
  var CONTRACT_TERMS = 'Nothing is due with this quote. Payment follows the schedule in your contract.';
  // An insurance job outside the Kentucky hold. The words never say insurance.
  function _scheduleFor(total, o) {
    var R = _depositRule();
    var p = R && R.compute({ totalCents: total, mode: 'insurance', address: o.address || '', zip: o.zip || '', state: o.state || '',
      config: o.depositConfig || { INSURANCE_SCHEDULE: 1 }, roundToCents: o.depositConfig ? null : 1 });
    if (p && p.kyHold) return { kind: 'ky', depositCents: 0, text: KY_TERMS };
    if (!p || p.rule !== 'insurance-schedule') return { kind: 'contract', depositCents: 0, text: CONTRACT_TERMS, limit: p ? _limitOf(p) : undefined };
    var dep = p.depositCents;
    if (!(dep > 0)) return { kind: 'completion', depositCents: 0, text: 'Payment in full (' + fmtCents(total) + ') is due when the work is complete.', limit: _limitOf(p) };
    var capped = !!(p.ohio && p.ohio.reduced), later = capped ? p.ohio.milestoneCents : 0, bal = total - dep - later, pct = capped ? p.ohio.capPct : p.pct;
    return { kind: 'schedule', depositCents: dep, pct: pct, warning: p.stateWarning || '', limit: _limitOf(p),
      text: pct + '% of the contract price (' + fmtCents(dep) + ') is due before work begins.'
        + (later > 0 ? ' ' + fmtCents(later) + ' is due when your materials are delivered or work begins.' : '')
        + (bal > 0 ? ' The balance (' + fmtCents(bal) + ') is due when the work is complete.' : '') };
  }
  function _fullText(total) { return 'Payment in full (' + fmtCents(total) + ') is due at completion.'; }
  function defaultTerms(o) {
    o = Object.assign({}, o);
    o.state = _stateWord(o.state) || o.state;   // "Ohio" typed out in full is still Ohio
    var total = Math.max(0, Math.round(Number(o.totalCents) || 0));
    if (o.kyInsurance === true) return { kind: 'ky', depositCents: 0, dueNowCents: 0, text: KY_TERMS };
    var withOpt = Math.max(total, Math.round(Number(o.withOptionCents) || 0));
    var problem = _overProblem(o, total, withOpt);
    if (problem || o.taxToConfirm === true) {
      return { kind: 'unclear', depositCents: 0, dueNowCents: 0, text: '', warning: !problem ? SAVE_AGAIN : problem === 'none' ? NO_STATE : MIXED_ADDRESS, saveAgain: problem ? '' : SAVE_AGAIN, locked: true, linkLimit: { capCents: null, unknown: true, byOption: false } };
    }
    if (o.insurance === true) {
      var s = _scheduleFor(total, o), more = o.hasOption ? _scheduleFor(withOpt, o) : null;
      return { kind: s.kind, depositCents: s.depositCents, dueNowCents: s.depositCents, warning: s.warning || '', linkLimit: _linkLimit(s.limit, more ? more.limit : null, o),
        text: s.text + (more && more.kind === 'schedule' ? ' If you add the option, the payment before work begins is ' + more.pct + '% of the new total.' : '') };
    }
    var d = _depositFor(total, o), opt = o.hasOption ? _depositFor(withOpt, o) : null, locked = d.limited || !!(opt && opt.limited), linkLimit = _linkLimit(d.limit, opt ? opt.limit : null, o);
    if (!(d.depositCents > 0)) return { kind: 'completion', depositCents: 0, dueNowCents: 0, text: _fullText(total), locked: locked, linkLimit: linkLimit };
    return {
      kind: d.pct === 50 ? 'deposit50' : 'deposit', depositCents: d.depositCents, dueNowCents: d.depositCents,
      text: _depositText(total, d, opt ? opt.pct : 0), warning: d.warning, locked: locked, linkLimit: linkLimit
    };
  }
  function _hasDeposit(tm) { return !!tm && tm.kind !== 'ky' && tm.depositCents > 0; }

  /**
   * Did someone type their own payment terms? The default wording carries the
   * quote's own amounts, so text that is the default apart from its dollar
   * figures is still the default: it is rebuilt for the current total, never
   * kept from an earlier price. An Ohio schedule or another company's own
   * percentage is not in this list: those records say termsDefault: true.
   */
  function termsEdited(text) {
    var shape = function (s) { return _note(s).replace(/\$[\d,]+\.\d{2}/g, '$'); };
    var t = shape(text);
    if (!t) return false;
    return ![
      { totalCents: 1 },
      { totalCents: DEPOSIT_THRESHOLD_CENTS + 1 },
      { totalCents: DEPOSIT_THRESHOLD_CENTS + 1, hasOption: true },
      { kyInsurance: true }
    ].some(function (o) { return shape(defaultTerms(o).text) === t; });
  }

  // ── Card fee on the payment link ────────────────────────────────────────
  /** Is the fee capped? The server says so (input.feeCap); in the CRM the switch does. */
  function feeCapOn(input) {
    if (input && typeof input.feeCap === 'boolean') return input.feeCap;
    var f = typeof window !== 'undefined' && window.NBDFlags;
    return !!(f && typeof f.enabled === 'function' && f.enabled(FEE_CAP_FLAG) === true);
  }

  /** 3% of the amount, to the cent. A Kentucky insurance job carries none. */
  function cardFeeCents(amountCents, kyInsurance) {
    var a = Math.round(Number(amountCents) || 0);
    if (kyInsurance === true || a <= 0) return 0;
    return Math.round(a * CARD_FEE_PCT / 100);
  }

  var FINAL_CONTRACT = 'Work will begin only after the homeowner and the contractor sign the final contract.';

  var LINK_CHECK_OVER_CENTS = 2500000;   // deposit-rule.js OH_CAP_MIN_CENTS

  /**
   * What a payment link would charge. choice: 'deposit' | 'base' | 'withOption'.
   * -> { ok, amountCents, feeCents, totalCents, label, reason }
   * The fee and total are what a credit card pays. A debit card pays amountCents.
   *
   * Ohio (2026-12-30): over $25,000, no link asks for more than 10% of the
   * price before work begins (ORC 4722.04), so the full price is refused:
   * OHIO_LIMIT. While an option could take the job over $25,000, its limit
   * already holds (byOption). Over $25,000 with no clear state, or with terms
   * that carry no linkLimit, every amount is refused: STATE_UNKNOWN.
   */
  function paymentLinkPlan(totals, terms, choice, kyInsurance) {
    var t = totals || {}, tm = terms || {};
    // Nothing is due at signing on a Kentucky insurance job, so its quote never carries a link.
    if (kyInsurance === true) return { ok: false, reason: 'KY_INSURANCE' };
    var unclear = { ok: false, reason: 'STATE_UNKNOWN', byOption: !((t.baseTotalCents || 0) > LINK_CHECK_OVER_CENTS) };
    if (tm.kind === 'unclear') return unclear;
    var c = choice || (_hasDeposit(tm) ? 'deposit' : 'base');
    var amount = 0, label = '';
    if (c === 'deposit') {
      if (!_hasDeposit(tm)) return { ok: false, reason: 'NO_DEPOSIT' };
      amount = tm.depositCents; label = tm.kind === 'schedule' ? 'Payment due before work begins' : 'Deposit to schedule the work';
    } else if (c === 'withOption') {
      if (!(t.optionTotalCents > 0)) return { ok: false, reason: 'NO_OPTION' };
      amount = t.totalWithOptionCents; label = 'Quote total with option';
    } else {
      amount = t.baseTotalCents; label = 'Quote total';
    }
    if (!(amount > 0)) return { ok: false, reason: 'ZERO' };
    var lim = tm.linkLimit, most = Math.max(t.baseTotalCents || 0, t.optionTotalCents > 0 ? t.totalWithOptionCents || 0 : 0);
    if (most > LINK_CHECK_OVER_CENTS && (!lim || lim.unknown)) return unclear;
    if (lim && typeof lim.capCents === 'number' && amount > lim.capCents) return { ok: false, reason: 'OHIO_LIMIT', byOption: lim.byOption === true };
    var fee = cardFeeCents(amount, kyInsurance);
    return { ok: true, choice: c, amountCents: amount, feeCents: fee, totalCents: amount + fee, label: label };
  }

  // ── Is it an insurance job? ─────────────────────────────────────────────
  /**
   * Read from the customer's record AND their jobs (2026-12-30): a customer
   * marked cash with an insurance job used to get cash deposit terms. One sign
   * is enough on either: type, funding, carrier, claim number, claim status, an
   * insurance stage, or a job title that says insurance or claim. A job that is
   * lost, or closed and paid in full (isOpen), is over and does not count.
   *   J: ky-insurance-law.js.   isOpen: jobs-store.js / jobs-logic.js.
   *   jobs: every job on the customer, or null when they could not be read.
   * -> { insurance, ky, job: the title of the job that says so, unread }
   * ky fails closed: any Kentucky address, or no state on the customer's record.
   */
  function customerKind(lead, jobs, J, isOpen) {
    var l = lead || {};
    if (!J || typeof J.classify !== 'function' || !Array.isArray(jobs)) return { insurance: false, ky: false, job: '', unread: true };
    var says = function (r) { return J.isInsurance(r) || J.hasClaimSignals(r); };
    var title = function (j) { return _text(j.title, 60); };
    var hits = jobs.filter(function (j) {
      if (!j || j.deleted === true || (isOpen && !isOpen(j))) return false;
      // The job on the customer's card is the record itself: the record is the newer of the two.
      return (j.id !== l.activeJobId && says(j)) || /\binsur|\bclaim/i.test(title(j));
    });
    if (!hits.length && !says(l)) return { insurance: false, ky: false, job: '', unread: false };
    var at = J.classify({ address: customerFromLead(l).address, zip: l.zip || l.zipCode || '', state: l.state || '', mode: 'insurance' });
    var kyJob = hits.some(function (j) { return J.classify({ address: (j.property && j.property.address) || '', mode: 'insurance' }).kentucky; });
    return { insurance: true, ky: at.kyInsurance || kyJob, job: hits.length ? title(hits[0]) : '', unread: false };
  }
  /** The browser's read of those jobs. null = not readable (or an empty answer from this device's own copy). */
  async function readJobs(w, leadId) {
    try {
      var snap = await w.getDocs(w.collection(w.db, 'leads', String(leadId), 'jobs')), out = [];
      snap.forEach(function (d) { out.push(Object.assign({ id: d.id }, d.data())); });
      return !out.length && snap.metadata && snap.metadata.fromCache ? null : out;
    } catch (_) { return null; }
  }

  // ── Company and customer ────────────────────────────────────────────────
  /** NBD's own header from Joe's spec; another tenant's from its profile. */
  function companyFor(tenantKey, profile) {
    if (!tenantKey || tenantKey === NBD_OWNER_UID) return Object.assign({}, NBD_COMPANY);
    var p = profile || {};
    var brand = p.brand || {};
    // The browser's profile carries NBD's defaults until the company sets its
    // own name; another company's quote never prints them.
    if (brand.legalName === 'No Big Deal Home Solutions') brand = {};
    var contact = brand.contact || {};
    return {
      // brand.legalName is where Settings saves the name (2026-12-22): without
      // it the header and the contractor signature line printed blank.
      name: _text(p.legalName || p.companyName || brand.name || p.name || brand.legalName || brand.displayName, 120),
      email: _text(contact.email || p.email, 120),
      phone: _text(contact.phone || p.phone, 40),
      website: _text(contact.website || p.website, 120).replace(/^https?:\/\//i, ''),
      signoff: _text(p.ownerName ? p.ownerName + ', Owner' : '', 120),
      // The company's own signer and title (Company Profile); none set = its name alone.
      signer: _text(brand.signerName ? [brand.signerName, brand.signerTitle].filter(Boolean).join(', ') : p.ownerName, 120)
    };
  }

  /** The customer block, from the lead record. Never blank where the lead has it. */
  function customerFromLead(lead) {
    var l = lead || {};
    var name = _text([l.firstName, l.lastName].filter(Boolean).join(' ') || l.name || l.customerName, 120);
    var addr = _text(l.address || l.propertyAddress || [l.street, l.city, l.state, l.zip].filter(Boolean).join(', '), 200);
    return {
      name: name,
      address: addr,
      email: _text(l.email || l.customerEmail || l.homeownerEmail, 160),
      phone: _text(l.phone || l.phoneNumber || l.mobile, 40),
      crmId: _text(l.customerId, 40)
    };
  }

  // ── The job template paper (2026-12-26, quick proposal) ─────────────────
  // A quote built from job templates can carry the template proposal's own look
  // (record field quickQuote.paper): each job by name with its words and its
  // price, then one total (Joe, 2026-12-26: "Jobs and one total"). The phone
  // screen, the PDF and the email attachment draw that one document, here. The
  // prices are the quote's own lines, one per job; the paper holds only words.
  // Edited since (paperKey), the plain layout prints, as for any quick quote.
  function paperKey(q) {
    var s = _note(q && q.intro) + '|' + normalizeLines(q && q.lines).map(function (l) { return l.text + '=' + l.cents; }).join('|');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + '.' + s.length;
  }
  function paperFor(q, totals) {
    var p = q && q.paper, jobs = p && Array.isArray(p.jobs) ? p.jobs : [];
    if (_text(q && q.color) || _note(q && q.scope)) return null; // it has no place for them: the plain layout prints
    if (!jobs.length || jobs.length !== totals.lines.length || p.key !== paperKey(q)) return null;
    return {
      jobs: jobs.map(function (x, i) { return { name: _text(x && x.name, 160), text: _note(x && x.text), cents: totals.lines[i].cents }; }),
      note: _note(p.note), tier: _text(p.tier, 40), warranty: _note(p.warranty)
    };
  }
  /**
   * Logo and heading colors for the paper. NBD: the navy print logo. Another
   * company: its own from Company Profile, or none. Never NBD's.
   */
  function brandFor(tenantKey, profile) {
    var nbd = !tenantKey || tenantKey === NBD_OWNER_UID;
    var b = nbd ? {} : (profile && profile.brand) || {};
    if (b.legalName === 'No Big Deal Home Solutions') b = {};
    var c = b.colors || {};
    var hex = function (v, d) { return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : d; };
    return {
      logo: nbd ? 'https://nobigdealwithjoedeal.com/assets/images/nbd-logo-light-bg.png' : (/^https:\/\//.test(String(b.logoUrl || '')) ? String(b.logoUrl) : ''),
      primary: hex(c.primary, '#1A3057'), accent: hex(c.accent, DOC_ORANGE)
    };
  }

  function quoteNumber(crmId, isoDate, docId) {
    var d = String(isoDate || '').replace(/-/g, '').slice(2, 8);
    var tail = String(docId || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
    return (crmId ? crmId + '-' : '') + 'Q' + (d || '') + (tail ? '-' + tail : '');
  }

  /**
   * The whole quote in printable form. Every customer-facing string is here,
   * so the PDF, the email and the forbidden-word check read the same thing.
   */
  function buildModel(input) {
    var q = input || {};
    var totals = computeTotals(q);
    var dates = defaultDates(q.now);
    var quoteDate = /^\d{4}-\d{2}-\d{2}$/.test(q.quoteDate || '') ? q.quoteDate : dates.quoteDate;
    var validThrough = /^\d{4}-\d{2}-\d{2}$/.test(q.validThrough || '') ? q.validThrough : dates.validThrough;
    var ky = q.kyInsurance === true, ins = ky || q.insurance === true;
    var feeCap = feeCapOn(q);
    var customer = q.customer || customerFromLead(q.lead);
    var where = q.lead || {};
    var job = { totalCents: totals.baseTotalCents, kyInsurance: ky, insurance: ins, hasOption: totals.options.length > 0,
      withOptionCents: totals.totalWithOptionCents, address: customer.address, zip: where.zip || where.zipCode, state: where.state,
      depositConfig: q.depositConfig, taxToConfirm: totals.taxPct > 0 && q.taxToConfirm === true };
    var terms = defaultTerms(job);
    var unclear = _overProblem(job, totals.baseTotalCents, totals.totalWithOptionCents);
    var taxProblem = totals.taxPct > 0 && unclear;
    var taxHeld = taxProblem || job.taxToConfirm;
    ky = terms.kind === 'ky';
    // Its terms stay ($0 at signing), but nothing is signed on it either (Joe, 2026-12-31).
    if (ky && unclear && !taxHeld) terms.warning = (unclear === 'none' ? NO_STATE : MIXED_ADDRESS).replace('the quote prints no payment terms', 'nothing can be signed yet');
    var termsText = _note(q.termsText) || terms.text;
    // An insurance job keeps its own wording whatever was typed: the statute's
    // in Kentucky, the agreement's schedule anywhere else. So does an Ohio job
    // over $25,000, which may ask for no more than 10% before work begins.
    if (ins || terms.locked) termsText = terms.text;
    var photos = (Array.isArray(q.photos) ? q.photos : []).slice(0, MAX_PHOTOS).map(function (p) {
      return { src: String((p && p.src) || ''), caption: _text(p && p.caption, 160) };
    }).filter(function (p) { return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.src) || /^https:\/\//.test(p.src); });
    return {
      company: q.company || Object.assign({}, NBD_COMPANY),
      customer: customer,
      number: _text(q.number, 60),
      title: _text(q.title, 120) || 'Proposal',
      quoteDate: quoteDate,
      validThrough: validThrough,
      // What every paper prints above the lines: the note, then the color and
      // the scope typed in their own boxes (J-135 A7).
      intro: [_note(q.intro), _text(q.color) ? 'Color: ' + _text(q.color) : '', _note(q.scope) ? 'Scope: ' + _note(q.scope) : ''].filter(Boolean).join('\n'),
      note: _note(q.intro), color: _text(q.color), scope: _note(q.scope),
      totals: taxHeld ? _withoutTax(totals) : totals,   // what a customer reads
      signLater: terms.kind === 'unclear' || taxHeld || unclear ? SIGN_LATER : '',
      typedTotals: totals,                              // what is saved, with the typed tax
      paper: paperFor(q, totals),
      brand: q.brand || brandFor(''),
      terms: { kind: terms.kind, depositCents: terms.depositCents, text: termsText, isDefault: termsText === terms.text, warning: (terms.warning || '') + (!taxHeld ? '' : !taxProblem ? (terms.warning ? '' : SAVE_AGAIN) : terms.warning ? ' Sales tax prints as to be confirmed until then.' : _taxWarning(taxProblem)), saveAgain: terms.saveAgain || '', locked: ins || terms.locked === true, linkLimit: terms.linkLimit || null },
      kyInsurance: ky,
      insurance: ins,
      feeCap: feeCap,
      cardFeeNote: (ky || q.cardFee === false) ? '' : feeCap ? 'Credit card payments include a card processing fee: ' + FEE_CAP_RULE + '. Debit and prepaid cards, check, cash, bank transfer (ACH) and Zelle carry no fee.'
        : 'Credit card payments include a ' + CARD_FEE_PCT + '% card processing fee. Debit cards, check, cash or Zelle carry no fee.',
      photos: photos
    };
  }

  /** Every customer-facing string in the model, for the forbidden-word check. */
  function customerText(model) {
    var m = model || {};
    var parts = [m.title, m.intro, m.terms && m.terms.text];
    if (m.paper) {
      parts.push(m.paper.warranty, m.paper.note);
      m.paper.jobs.forEach(function (x) { parts.push(x.name, x.text); });
    }
    ((m.totals && m.totals.lines) || []).forEach(function (l) { parts.push(l.text); });
    ((m.totals && m.totals.options) || []).forEach(function (l) { parts.push(l.text); });
    (m.photos || []).forEach(function (p) { parts.push(p.caption); });
    return parts.filter(Boolean).join('\n');
  }

  // ── HTML (the PDF and the on-screen preview render the same page) ──────
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function _para(text) {
    return esc(text).split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  // NBD Document Standard palette (document-generator-templates.js, locked 2026-09-07).
  var CSS = [
    '@page{size:Letter;margin:16mm 16mm 18mm 16mm}',
    '*{box-sizing:border-box}',
    'body{margin:0;color:#14181F;font-family:Lato,"Segoe UI",Helvetica,Arial,sans-serif;font-size:10.5pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'h1,h2,h3,.co-name{font-family:Montserrat,"Segoe UI",Helvetica,Arial,sans-serif}',
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #BD5728;padding-bottom:10px;margin-bottom:14px}',
    '.co-name{font-size:17pt;font-weight:800;color:#1A3057;letter-spacing:.2px}',
    '.co-line{color:#4C4C4D;font-size:9.5pt}',
    '.doc-meta{text-align:right;font-size:9.5pt;color:#4C4C4D}',
    '.doc-meta .doc-title{font-family:Montserrat,"Segoe UI",Helvetica,Arial,sans-serif;font-size:15pt;font-weight:800;color:' + DOC_ORANGE + ';text-transform:uppercase;letter-spacing:1px}',
    '.cust{background:#F6F7F8;border:1px solid #DFE2E7;border-radius:6px;padding:10px 12px;margin-bottom:14px;display:flex;justify-content:space-between;gap:16px}',
    '.cust .lbl{font-size:8pt;text-transform:uppercase;letter-spacing:.8px;color:#4C4C4D}',
    '.cust .nm{font-weight:700;color:#1A3057;font-size:11.5pt}',
    '.intro{margin:0 0 12px}',
    'table{width:100%;border-collapse:collapse;margin:0 0 6px}',
    'th{text-align:left;font-size:8.5pt;text-transform:uppercase;letter-spacing:.8px;color:#fff;background:#1A3057;padding:6px 8px}',
    'th.amt,td.amt{text-align:right;white-space:nowrap;width:120px}',
    'th.qty,td.qty{text-align:right;white-space:nowrap;width:100px}',
    'td{padding:7px 8px;border-bottom:1px solid #DFE2E7;vertical-align:top}',
    'tr.sum td{border-bottom:none;font-weight:700}',
    'tr.grand td{border-top:2px solid #1A3057;font-size:12pt;color:#1A3057;font-weight:800}',
    'h2{font-size:11.5pt;color:#1A3057;margin:16px 0 6px;text-transform:uppercase;letter-spacing:.8px}',
    '.opt th{background:#4C4C4D}',
    '.optnote{font-size:9pt;color:#4C4C4D;margin:2px 0 8px}',
    '.withopt{background:#F6F7F8;border-left:4px solid #BD5728;padding:8px 10px;font-weight:700;color:#1A3057;margin:4px 0 10px}',
    '.terms p{margin:0 0 6px}',
    '.small{font-size:8.5pt;color:#4C4C4D}',
    '.accept{border:1px solid #DFE2E7;border-radius:6px;padding:12px;margin-top:16px;page-break-inside:avoid}',
    '.chk{display:flex;gap:8px;align-items:flex-start;margin:6px 0}',
    '.box{display:inline-block;width:13px;height:13px;border:1.5px solid #1A3057;border-radius:2px;flex:0 0 auto;margin-top:2px}',
    '.sig{display:flex;gap:24px;margin-top:22px}',
    '.sig div{flex:1;border-top:1px solid #14181F;padding-top:3px;font-size:8.5pt;color:#4C4C4D}',
    '.signoff{margin-top:16px}',
    '.signoff .who{font-weight:700;color:#1A3057}',
    '.photos{page-break-before:always}',
    '.pgrid{display:flex;flex-wrap:wrap;gap:10px}',
    '.ph{width:calc(50% - 5px);page-break-inside:avoid}',
    '.ph img{width:100%;height:220px;object-fit:cover;border-radius:4px;border:1px solid #DFE2E7;display:block}',
    '.ph .cap{font-size:9pt;color:#4C4C4D;margin-top:3px}'
  ].join('\n');

  // The job template paper, as job-templates-ui.js draws it (.jt-prop), at
  // letter size and on a phone. Print keeps the wide layout.
  var PAPER_CSS = [
    '@page{size:Letter;margin:14mm 15mm 18mm 15mm}',
    '*{box-sizing:border-box}',
    'body{margin:0;background:#fff;color:#1a202c;font-family:Lato,"Helvetica Neue",Arial,sans-serif;font-size:13px;line-height:1.5;-webkit-text-size-adjust:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'h2,h3,.kind,.co,.for b,.tots .g{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif}',
    '.head{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:14px;align-items:start}',
    '.logo{display:block;max-height:72px;max-width:min(240px,100%);width:auto;height:auto;object-fit:contain}',
    '.co{grid-column:1/-1;font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;margin-top:10px;line-height:1.2}',
    '.co.big{font-size:22px;margin-top:0;overflow-wrap:anywhere;grid-column:1}',
    '.coline{grid-column:1/-1;font-size:11px;color:#4b5a6e;margin-top:3px}',
    '.kind{grid-column:1/-1;font-size:11px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;margin-top:6px}',
    '.meta{grid-column:2;grid-row:1;font-size:12px;line-height:1.5;color:#4b5a6e;text-align:right;white-space:nowrap}',
    'hr{border:none;border-top:2px solid #1a202c;margin:16px 0 18px}',
    '.for{margin:0 0 14px;color:#14181F}.for b{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:#4C4C4D}',
    '.scope{margin:0;padding:12px 0;border-bottom:1px solid #e2e8f0;page-break-inside:avoid}.scope h3{display:flex;justify-content:space-between;gap:16px;margin:0 0 4px;font-size:17px;line-height:1.25;font-weight:800;color:#12223D}.scope h3 span:last-child{white-space:nowrap}.scope p{margin:0 0 4px;color:#3b4a5e;line-height:1.6}',
    'table{width:100%;border-collapse:collapse;margin-top:14px}',
    'tr{page-break-inside:avoid}',
    'td{padding:9px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top;line-height:1.35}',
    '.num{text-align:right;white-space:nowrap}',
    '.tots{margin:16px 0 0 auto;max-width:320px;font-size:14px;page-break-inside:avoid}',
    '.tots div{display:flex;justify-content:space-between;padding:5px 0;color:#334155}',
    '.tots .g{border-top:2px solid #1a202c;margin-top:6px;padding-top:10px;font-size:18px;font-weight:800;color:#12223D}',
    'h2{font-size:12px;font-weight:800;color:#12223D;margin:20px 0 4px;text-transform:uppercase;letter-spacing:.08em}',
    '.sec{page-break-inside:avoid;color:#334155}.sec p{margin:0 0 6px}.war{margin-top:16px}',
    '.pics{page-break-before:always}.pic{page-break-inside:avoid;margin:0 0 12px}.pic img{max-width:100%;max-height:320px}',
    '.small{font-size:11px;color:#5b6b80;line-height:1.5}',
    '.accept{border:1px solid #DFE2E7;border-radius:6px;padding:12px 14px;margin-top:18px;page-break-inside:avoid}.accept h2{margin-top:0}',
    '.chk{display:flex;gap:8px;align-items:flex-start;margin:6px 0}',
    '.box{display:inline-block;width:13px;height:13px;border:1.5px solid #1A3057;border-radius:2px;flex:0 0 auto;margin-top:3px}',
    '.sig{display:flex;gap:20px;margin-top:26px}.sig div{flex:1;border-top:1px solid #14181F;padding-top:3px;font-size:11px;color:#4C4C4D}.sig .d{flex:0 0 110px}',
    '@media screen{body{max-width:820px;margin:0 auto;padding:28px 34px 40px}}',
    '@media screen and (max-width:640px){body{padding:18px 14px 32px}.co.big{grid-column:1/-1;grid-row:2}}'
  ].join('\n');

  function renderPaper(m, opts) {
    var c = m.company || {}, cu = m.customer || {}, t = m.totals, p = m.paper, b = m.brand || brandFor('');
    var h = [];
    h.push('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(m.title + (m.number ? ' ' + m.number : '')) + '</title>');
    if (opts.fonts !== false) h.push('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap">');
    h.push('<style>' + PAPER_CSS + '\n.co{color:' + b.primary + '}.kind{color:' + b.accent + '}</style></head><body>');
    h.push('<div class="head">' + (b.logo ? '<img class="logo brand-mark" alt="" src="' + esc(b.logo) + '">' : '')
      + '<div class="co' + (b.logo ? '' : ' big') + '">' + esc(c.name) + '</div>'
      + '<div class="coline">' + [c.phone, c.email].filter(Boolean).map(esc).join(' &middot; ') + '</div>'
      + '<div class="kind">Project Proposal</div>'
      + '<div class="meta">' + esc(longDate(m.quoteDate)) + (m.number ? '<br>No. ' + esc(m.number) : '') + (p.tier ? '<br>' + esc(p.tier) + ' tier' : '') + '</div></div><hr>');
    if (cu.name || cu.address) h.push('<div class="for"><b>Prepared for</b> ' + esc(cu.name) + (cu.address ? '<br>' + esc(cu.address) : '') + '</div>');
    p.jobs.forEach(function (x) {
      h.push('<div class="scope"><h3><span>' + esc(x.name) + '</span><span>' + fmtCents(x.cents) + '</span></h3>' + (x.text ? _para(x.text) : '') + '</div>');
    });
    if (p.note) h.push('<p class="small">' + esc(p.note) + '</p>');
    h.push('<div class="tots">');
    if (t.baseTaxCents > 0) h.push('<div><span>Subtotal</span><span>' + fmtCents(t.baseSubtotalCents) + '</span></div>');
    if (t.baseTaxCents > 0) h.push('<div><span>Tax</span><span>' + fmtCents(t.baseTaxCents) + '</span></div>');
    if (t.taxNote) h.push('<div><span>' + t.taxNote + '</span></div>');
    h.push('<div class="g"><span>Total' + _beforeTax(t) + '</span><span>' + fmtCents(t.baseTotalCents) + '</span></div></div>');
    if (t.options.length) {
      h.push('<h2>Optional add-ons</h2><p class="small">Not included in the total above.</p><table><tbody>');
      t.options.forEach(function (l) { h.push('<tr><td>' + esc(lineWords(l)) + '</td><td class="num">' + fmtCents(l.cents) + '</td></tr>'); });
      h.push('</tbody></table><div class="tots"><div class="g"><span>With options' + _beforeTax(t) + '</span><span>' + fmtCents(t.totalWithOptionCents) + '</span></div></div>');
    }
    if (p.warranty) h.push('<div class="sec war"><b>Workmanship warranty:</b> ' + esc(p.warranty) + '</div>');
    if (m.terms && m.terms.text) h.push('<div class="sec"><h2>Payment terms</h2>' + _para(m.terms && m.terms.text) + (m.cardFeeNote ? '<p class="small">' + esc(m.cardFeeNote) + '</p>' : '') + '</div>');
    h.push('<p class="small">Pricing reflects the selected scope and is valid through ' + esc(longDate(m.validThrough)) + '. Final invoice follows the signed agreement.</p>');
    if (m.signLater) h.push('<div class="accept"><p class="small">' + m.signLater + '</p></div>');
    else {
    h.push('<div class="accept"><h2>Acceptance</h2><div class="chk"><span class="box"></span><span>I accept the work above for ' + fmtCents(t.baseTotalCents) + _beforeTax(t) + '.</span></div>');
    if (t.options.length) h.push('<div class="chk"><span class="box"></span><span>Add the options for ' + fmtCents(t.optionTotalCents) + ' more (total ' + fmtCents(t.totalWithOptionCents) + _beforeTax(t) + ').</span></div>');
    h.push('<p class="small">' + FINAL_CONTRACT + '</p>');
    h.push('<div class="sig"><div>Customer signature</div><div class="d">Date</div></div>');
    h.push('<div class="sig"><div>' + esc(c.signer ? 'by ' + c.signer + ', ' + c.name : c.name) + '</div><div class="d">Date</div></div></div>');
    }
    if (m.photos && m.photos.length) {
      h.push('<div class="pics"><h2>Photos</h2>');
      m.photos.forEach(function (x) { h.push('<div class="pic"><img alt="' + esc(x.caption || 'Photo') + '" src="' + esc(x.src) + '">' + (x.caption ? '<div class="small">' + esc(x.caption) + '</div>' : '') + '</div>'); });
      h.push('</div>');
    }
    h.push('</body></html>');
    return h.join('');
  }

  function renderHtml(model, opts) {
    var m = model || {}, c = m.company || {}, cu = m.customer || {}, t = m.totals || computeTotals({});
    opts = opts || {};
    if (m.paper) return renderPaper(m, opts);
    var coLines = [c.email, c.phone, c.website].filter(Boolean).map(esc).join(' &middot; ');
    var h = [];
    h.push('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc(m.title + (m.number ? ' ' + m.number : '')) + '</title>');
    if (opts.fonts !== false) h.push('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800&family=Lato:wght@400;700&display=swap">');
    h.push('<style>' + CSS + '</style></head><body>');
    h.push('<div class="hdr"><div><div class="co-name">' + esc(c.name) + '</div><div class="co-line">' + coLines + '</div></div>');
    h.push('<div class="doc-meta"><div class="doc-title">' + esc(m.title) + '</div>'
      + (m.number ? '<div>No. ' + esc(m.number) + '</div>' : '')
      + '<div>Date: ' + esc(longDate(m.quoteDate)) + '</div>'
      + '<div>Valid through: ' + esc(longDate(m.validThrough)) + '</div></div></div>');
    h.push('<div class="cust"><div><div class="lbl">Prepared for</div><div class="nm">' + esc(cu.name) + '</div><div>' + esc(cu.address) + '</div></div>'
      + '<div style="text-align:right"><div>' + esc(cu.email) + '</div><div>' + esc(cu.phone) + '</div>'
      + (cu.crmId ? '<div class="small">Customer ID ' + esc(cu.crmId) + '</div>' : '') + '</div></div>');
    if (m.intro) h.push('<div class="intro">' + _para(m.intro) + '</div>');
    var lq = hasQty(t.lines), oq = hasQty(t.options);
    var cell = function (on, v) { return on ? '<td class="qty">' + esc(v) + '</td>' : ''; };
    h.push('<table><thead><tr><th>Work</th>' + (lq ? '<th class="qty">Quantity</th>' : '') + '<th class="amt">Price</th></tr></thead><tbody>');
    t.lines.forEach(function (l) { h.push('<tr><td>' + esc(l.text) + '</td>' + cell(lq, qtyCell(l)) + '<td class="amt">' + fmtCents(l.cents) + '</td></tr>'); });
    if (t.baseTaxCents > 0) {
      h.push('<tr class="sum"><td>Subtotal</td>' + cell(lq, '') + '<td class="amt">' + fmtCents(t.baseSubtotalCents) + '</td></tr>');
      h.push('<tr><td>Sales tax (' + esc(String(t.taxPct)) + '%)</td>' + cell(lq, '') + '<td class="amt">' + fmtCents(t.baseTaxCents) + '</td></tr>');
    }
    if (t.taxNote) h.push('<tr><td>' + t.taxNote + '</td>' + cell(lq, '') + '<td class="amt"></td></tr>');
    h.push('<tr class="grand"><td>Total' + _beforeTax(t) + '</td>' + cell(lq, '') + '<td class="amt">' + fmtCents(t.baseTotalCents) + '</td></tr></tbody></table>');
    if (t.options.length) {
      h.push('<h2>Optional add-on' + (t.options.length > 1 ? 's' : '') + '</h2>');
      h.push('<p class="optnote">Not included in the total above.' + (m.signLater ? '' : ' Tick the box below to add ' + (t.options.length > 1 ? 'them' : 'it') + '.') + '</p>');
      h.push('<table class="opt"><thead><tr><th>Option</th>' + (oq ? '<th class="qty">Quantity</th>' : '') + '<th class="amt">Price</th></tr></thead><tbody>');
      t.options.forEach(function (l) { h.push('<tr><td>' + esc(l.text) + '</td>' + cell(oq, qtyCell(l)) + '<td class="amt">' + fmtCents(l.cents) + '</td></tr>'); });
      if (t.optionTaxCents > 0) h.push('<tr><td>Sales tax (' + esc(String(t.taxPct)) + '%)</td>' + cell(oq, '') + '<td class="amt">' + fmtCents(t.optionTaxCents) + '</td></tr>');
      h.push('</tbody></table>');
      h.push('<div class="withopt">Total with option' + (t.options.length > 1 ? 's' : '') + _beforeTax(t) + ': ' + fmtCents(t.totalWithOptionCents) + '</div>');
    }
    if (m.terms && m.terms.text) {
      h.push('<h2>Payment terms</h2><div class="terms">' + _para(m.terms.text));
      if (m.cardFeeNote) h.push('<p class="small">' + esc(m.cardFeeNote) + '</p>');
      h.push('</div>');
    }
    h.push('<div class="signoff"><div>Thank you for the chance to earn your business.</div><div class="who">' + esc(c.signer) + '</div><div class="small">' + esc(c.name) + '</div></div>');
    if (m.signLater) h.push('<div class="accept"><div class="small">' + m.signLater + '</div></div>');
    else {
    h.push('<div class="accept"><h3 style="margin:0 0 6px;font-size:11pt;color:#1A3057">Acceptance</h3>');
    h.push('<div class="chk"><span class="box"></span><span>I accept the work above for ' + fmtCents(t.baseTotalCents) + _beforeTax(t) + '.</span></div>');
    if (t.options.length) h.push('<div class="chk"><span class="box"></span><span>Add the option' + (t.options.length > 1 ? 's' : '') + ' for ' + fmtCents(t.optionTotalCents) + ' more (total ' + fmtCents(t.totalWithOptionCents) + _beforeTax(t) + ').</span></div>');
    h.push('<div class="small">' + FINAL_CONTRACT + '</div>');
    h.push('<div class="sig"><div>Customer signature</div><div style="flex:0 0 140px">Date</div></div>');
    h.push('<div class="sig"><div>' + esc(c.signer ? 'by ' + c.signer + ', ' + c.name : c.name) + '</div><div style="flex:0 0 140px">Date</div></div></div>');
    }
    if (m.photos && m.photos.length) {
      h.push('<div class="photos"><h2>Photos</h2><div class="pgrid">');
      m.photos.forEach(function (p) {
        h.push('<div class="ph"><img src="' + esc(p.src) + '" alt="' + esc(p.caption || 'Photo') + '">' + (p.caption ? '<div class="cap">' + esc(p.caption) + '</div>' : '') + '</div>');
      });
      h.push('</div></div>');
    }
    h.push('</body></html>');
    return h.join('');
  }

  /** The covering email. -> { subject, text, html } */
  function buildEmail(model, link) {
    var m = model || {}, c = m.company || {}, cu = m.customer || {}, t = m.totals || computeTotals({});
    var first = String(cu.name || '').split(' ')[0] || 'there';
    var lines = [];
    lines.push('Hi ' + first + ',');
    lines.push('');
    lines.push('Your ' + (m.title || 'proposal').toLowerCase() + ' from ' + (c.name || 'us') + ' is attached. The total' + _beforeTax(t) + ' is ' + fmtCents(t.baseTotalCents)
      + (t.options.length ? ', or ' + fmtCents(t.totalWithOptionCents) + ' with the option' : '') + '.' + (t.taxNote ? ' Sales tax is to be confirmed once the address is fixed.' : '') + ' It is good through ' + longDate(m.validThrough) + '.');
    lines.push('');
    lines.push(m.terms && m.terms.text ? m.terms.text : '');
    if (link && link.url) {
      lines.push('');
      lines.push('To pay ' + fmtCents(link.amountCents) + ' by card, use this link: ' + link.url);
      lines.push(DEBIT_NOTE + (m.feeCap ? ' A credit card adds a card processing fee of ' + fmtCents(link.feeCents) + ' (' + FEE_CAP_RULE + ').'
        : ' A credit card adds a ' + CARD_FEE_PCT + '% card processing fee of ' + fmtCents(link.feeCents) + '.'));
    }
    lines.push('');
    lines.push(m.signLater ? m.signLater + ' Reply to this email with any questions.' : 'To accept, sign the acceptance section and send it back, or reply to this email with any questions.');
    lines.push('');
    lines.push(c.signoff || '');
    lines.push(c.name || '');
    lines.push([c.phone, c.email].filter(Boolean).join(' | '));
    var text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    var html = '<div style="font-family:Lato,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#14181F">'
      + text.split('\n\n').map(function (p) {
        var e = esc(p).replace(/\n/g, '<br>');
        if (link && link.url) e = e.replace(esc(link.url), '<a href="' + esc(link.url) + '" style="color:' + DOC_ORANGE + ';font-weight:700">Pay by card</a>');
        return '<p style="margin:0 0 12px">' + e + '</p>';
      }).join('') + '</div>';
    var subject = (m.title || 'Proposal') + ' from ' + (c.name || 'us') + (m.number ? ' (' + m.number + ')' : '');
    return { subject: subject, text: text, html: html };
  }

  /**
   * The Firestore record saved on the customer (collection `estimates`).
   * lineItems/subtotal/taxAmount/grandTotal are in DOLLARS on purpose: the rest
   * of the CRM (customer-estimate-rows.js, doc pre-flight, the estimate list)
   * reads estimates that way. quickQuote.* carries the cents. Each line there is
   * one flat price: a quantity is in its words and its unit price is not there,
   * so a contract, an invoice or a customer page made from them shows no per-foot price.
   */
  function toEstimateRecord(model, extra) {
    var m = model || {}, t = m.typedTotals || m.totals || computeTotals({});
    var x = extra || {};
    // Tax held: the saved price is before tax, as the paper says, and is marked. The
    // typed rate and the figures with it stay in quickQuote.
    var held = !!(m.totals && m.totals.taxNote), top = held ? m.totals : t;
    return {
      type: 'quick_quote',
      source: 'quick_quote',
      title: (m.title || 'Proposal') + (m.number ? ' ' + m.number : ''),
      lineItems: t.lines.map(function (l) {
        return { description: lineWords(l), qty: 1, quantity: 1, unit: 'ea', rate: l.cents / 100, unitPrice: l.cents / 100, total: l.cents / 100, amount: l.cents / 100 };
      }),
      subtotal: t.baseSubtotalCents / 100,
      taxAmount: top.baseTaxCents / 100,
      taxRate: t.taxPct && !held ? t.taxPct / 100 : 0,
      grandTotal: top.baseTotalCents / 100,
      amount: top.baseTotalCents / 100,
      taxToConfirm: held,
      status: x.status || 'Draft',
      validUntil: m.validThrough,
      validThrough: m.validThrough, // the name the estimate link and the proposal read
      quickQuote: {
        v: 1,
        number: m.number,
        quoteDate: m.quoteDate,
        validThrough: m.validThrough,
        intro: m.note,
        color: m.color || '',
        scope: m.scope || '',
        termsText: m.terms.text,
        termsKind: m.terms.kind,
        depositCents: m.terms.depositCents,
        termsDefault: m.terms.isDefault === true,
        kyInsurance: m.kyInsurance === true,
        insurance: m.insurance === true,
        taxOn: t.taxPct > 0,
        taxPct: t.taxPct,
        lines: t.lines,
        options: t.options,
        baseTotalCents: t.baseTotalCents,
        optionTotalCents: t.optionTotalCents,
        totalWithOptionCents: t.totalWithOptionCents,
        paper: x.paper || null,
        breakdown: x.breakdown || null, // the priced lines behind it, for the company only: no paper, email or portal reads this
        photoIds: Array.isArray(x.photoIds) ? x.photoIds.slice(0, MAX_PHOTOS) : [],
        photoCaptions: Array.isArray(x.photoCaptions) ? x.photoCaptions.slice(0, MAX_PHOTOS).map(function (s) { return _text(s, 160); }) : []
      }
    };
  }

  /** What a card link was made for: the figures it could charge. */
  function moneyKey(rec) {
    var qq = (rec && rec.quickQuote) || {};
    return [qq.baseTotalCents, qq.optionTotalCents, qq.termsKind, /^(deposit|schedule)$/.test(qq.termsKind) ? qq.depositCents : '', qq.kyInsurance === true].join('|');
  }

  /**
   * The update for a quote saved before. Only what the editor owns is
   * written, field by field: the status, the payment and the send record
   * belong to the server (functions/quick-quote.js, quick-quote-paid.js), and
   * a payment can arrive while the quote is open here. The card link goes
   * only when the figures it was made for changed.
   */
  function updatePatch(rec, savedMoney) {
    var out = {};
    Object.keys(rec).forEach(function (k) { if (k !== 'status' && k !== 'quickQuote') out[k] = rec[k]; });
    Object.keys(rec.quickQuote || {}).forEach(function (k) { if ((k !== 'paper' && k !== 'breakdown') || rec.quickQuote[k]) out['quickQuote.' + k] = rec.quickQuote[k]; });
    if (moneyKey(rec) !== savedMoney) out['quickQuote.paymentLink'] = null;
    return out;
  }

  /** The saved record back into buildModel input (server send path). */
  function inputFromRecord(rec) {
    var qq = (rec && rec.quickQuote) || {};
    return {
      lines: qq.lines || [],
      options: qq.options || [],
      taxOn: qq.taxOn === true,
      taxPct: qq.taxPct,
      quoteDate: qq.quoteDate,
      validThrough: qq.validThrough,
      intro: qq.intro,
      color: qq.color,
      scope: qq.scope,
      termsText: qq.termsDefault !== true && termsEdited(qq.termsText) ? qq.termsText : '',
      kyInsurance: qq.kyInsurance === true,
      insurance: qq.insurance === true,
      number: qq.number,
      paper: qq.paper,
      taxToConfirm: !!rec && rec.taxToConfirm === true
    };
  }

  return {
    NBD_OWNER_UID: NBD_OWNER_UID,
    NBD_COMPANY: NBD_COMPANY,
    DEPOSIT_THRESHOLD_CENTS: DEPOSIT_THRESHOLD_CENTS,
    CARD_FEE_PCT: CARD_FEE_PCT,
    DEBIT_NOTE: DEBIT_NOTE,
    FEE_CAP_FLAG: FEE_CAP_FLAG,
    FEE_CAP_RULE: FEE_CAP_RULE,
    MAX_PHOTOS: MAX_PHOTOS,
    FORBIDDEN_IDS: FORBIDDEN.map(function (f) { return f[0]; }),
    scanForbidden: scanForbidden,
    parseMoneyToCents: parseMoneyToCents,
    fmtCents: fmtCents,
    normalizeLines: normalizeLines,
    parseQty: parseQty,
    qtyText: qtyText,
    qtyCell: qtyCell,
    hasQty: hasQty,
    lineWords: lineWords,
    validate: validate,
    taxPct: taxPct,
    computeTotals: computeTotals,
    defaultDates: defaultDates,
    lastDayMax: lastDayMax,
    longDate: longDate,
    defaultTerms: defaultTerms,
    termsEdited: termsEdited,
    cardFeeCents: cardFeeCents,
    paymentLinkPlan: paymentLinkPlan,
    companyFor: companyFor,
    customerFromLead: customerFromLead,
    customerKind: customerKind,
    readJobs: readJobs,
    quoteNumber: quoteNumber,
    paperKey: paperKey,
    brandFor: brandFor,
    buildModel: buildModel,
    customerText: customerText,
    renderHtml: renderHtml,
    buildEmail: buildEmail,
    toEstimateRecord: toEstimateRecord,
    inputFromRecord: inputFromRecord,
    moneyKey: moneyKey,
    updatePatch: updatePatch,
    esc: esc
  };
});

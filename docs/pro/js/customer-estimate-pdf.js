/**
 * customer-estimate-pdf.js — the estimate PDF a rep exports from the customer
 * page (2026-12-26, J-074). Loaded on first use by window.exportCustomerEstimate
 * (customer-bootstrap.module.js), which picks the estimate, names the file and
 * saves it. This file only draws.
 *
 *   NBDCustomerEstimatePdf.draw(pdf, est, { lead, brand, rows, lineView, tenantRules, now })
 *   NBDCustomerEstimatePdf.lines(est, rows)   -> [{ desc, qty, rate, cents }]
 *   NBDCustomerEstimatePdf.titleOf(est, lead) -> the heading
 *   NBDCustomerEstimatePdf.numberOf(est)      -> the number, as printed
 *   NBDCustomerEstimatePdf.checked(pdf, est, opts) -> draws, then the estimate check (J-104): false = do not save it
 *
 * Why it was rewritten: a logged estimate saves each line's price as `amount`,
 * and the old drawing read only `total` / `lineTotal`, so every line printed
 * $0.00 over a correct grand total. It also cut each description at 40
 * characters, printed "Good Estimate" as the heading and left off the number,
 * the company's contact and any place to accept.
 *
 * The lines come from customer-estimate-rows.js, the one reader every other
 * homeowner surface uses. Without it a builder estimate prints no lines (its
 * rows can hold the cost basis); logged and classic lines still print.
 *
 * A Quick Quote keeps its note, payment terms, add-ons and dates in
 * est.quickQuote, which this paper never read: the PDF button dropped them all
 * (J-135 A1, 2026-12-30). They come from quick-quote-logic.js buildModel, the
 * words the quote's own preview, email and customer page already print. Without
 * that file a Quick Quote is not drawn at all, never drawn without its terms.
 * opts.jobs, the customer's jobs, is read by checked(): an insurance job on any
 * of them sets the terms, and jobs that cannot be read stop the drawing.
 */
(function (root) {
  'use strict';

  var NAVY = [26, 48, 87];     // #1A3057
  var ORANGE = [189, 87, 40];  // #BD5728
  var INK = [30, 30, 30];
  var GREY = [100, 100, 100];
  var LEFT = 14, TOP = 20, BOTTOM = 258, LINE_H = 4.4;

  function num(v) {
    if (typeof v === 'number') return v;
    var m = String(v == null ? '' : v).match(/-?\d[\d,]*\.?\d*/);
    return m ? parseFloat(m[0].replace(/,/g, '')) : NaN;
  }
  function centsOf(v) { var n = num(v); return isFinite(n) ? Math.round(n * 100) : 0; }
  /** 92550 -> "$925.50"; a credit prints -$25.00. */
  function money(cents) {
    var n = Math.round(Number(cents) || 0), a = Math.abs(n);
    var d = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + '$' + d + '.' + String(a % 100).padStart(2, '0');
  }
  /** "1.00ea" -> "1 ea", "20.50SQ" -> "20.5 SQ". */
  function qtyText(q) {
    var s = String(q == null ? '' : q).trim();
    var m = /^(-?[\d,]*\.?\d+)\s*(.*)$/.exec(s);
    if (!m) return s;
    var n = parseFloat(m[1].replace(/,/g, ''));
    return (Math.round(n * 100) / 100).toLocaleString('en-US') + (m[2] ? ' ' + m[2] : '');
  }

  // A logged / classic line's own total, whichever key its writer used.
  function ownTotal(it, qty) {
    var keys = ['total', 'lineTotal', 'amount'];
    for (var i = 0; i < keys.length; i++) {
      var n = it[keys[i]] == null ? NaN : num(it[keys[i]]);
      if (isFinite(n)) return Math.round(n * 100);
    }
    return Math.round(centsOf(it.unitPrice != null ? it.unitPrice : it.price) * qty);
  }

  function lines(est, rows) {
    var e = est || {};
    var hasRows = Array.isArray(e.rows) && e.rows.length > 0;
    var v2 = isFinite(Number(e.materialMarkupPct)) && e.materialMarkupPct != null || e.priceMode === 'per-sq' || e.prices != null;
    var display = rows && typeof rows.buildDisplayRows === 'function' ? rows.buildDisplayRows(e) : (v2 || e.builder === 'v2' ? [] : (e.rows || []));
    if (display.length) {
      return display.map(function (r) {
        return { desc: String(r.desc || r.description || '—'), qty: qtyText(r.qty), rate: r.rate == null ? '' : String(r.rate), cents: centsOf(r.total), free: r.total === 0 && /^SVC CUSTOM-/.test(r.code) };
      });
    }
    if (hasRows && !(Array.isArray(e.lineItems) && e.lineItems.length)) return [];
    var perSq = e.priceMode === 'per-sq' || e.prices != null;
    if (!hasRows && !perSq && rows && typeof rows.buildDocLineItems === 'function') {
      return rows.buildDocLineItems(e).map(function (l) {
        var foot = l.code === 'TAX' || l.code === 'ADJ';
        return { desc: l.description, qty: foot ? '' : qtyText(l.qty), rate: foot ? '' : money(centsOf(l.rate)), cents: centsOf(l.total) };
      });
    }
    return (Array.isArray(e.lineItems) ? e.lineItems : []).map(function (it) {
      var q = num(it.qty != null ? it.qty : it.quantity);
      if (!isFinite(q) || q === 0) q = 1;
      return { desc: String(it.description || it.name || '—'), qty: qtyText(q),
        rate: money(centsOf(it.unitPrice != null ? it.unitPrice : it.price)), cents: ownTotal(it, q) };
    });
  }

  // "Good Estimate" is the label Log Estimate used to write by itself. It names
  // an internal package key, not the job, so it is never a heading.
  function titleOf(est, lead) {
    var e = est || {};
    var t = String(e.title || e.name || '').trim();
    if (t && !/^((good|better|best) )?estimate$/i.test(t)) return t;
    var addr = String((lead && lead.address) || e.addr || '').trim();
    return addr ? 'Estimate for ' + addr : 'Estimate';
  }

  /**
   * The number on the paper and in the file's name. A Quick Quote has its own,
   * the one in its heading, its email and the customer's page; this paper used
   * to print a piece of the record's id instead (J-135 A11, 2026-12-30).
   */
  function numberOf(est) {
    var e = est || {};
    return String((e.type === 'quick_quote' && e.quickQuote && e.quickQuote.number) || e.estimateNumber || e.number || '').trim() || String(e.id || '').slice(0, 8).toUpperCase();
  }

  // The rep's own name for an option, or "Option 2" (estimate-v2-ui.js quoteOptions).
  function optionLabel(o) { return o.label || 'Option ' + o.n; }

  function dayOf(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    var d = v && typeof v.toDate === 'function' ? v.toDate() : (v instanceof Date ? v : null);
    return d && !isNaN(d.getTime()) ? d : null;
  }
  function hex(h) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(h || ''));
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
  }

  /** Who the paper is from. Another company never gets NBD's name, colors or contact. */
  function party(brand) {
    var b = brand || {};
    var nbd = (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    var c = b.contact || {}, col = b.colors || {};
    var name = nbd ? 'No Big Deal Home Solutions' : String(b.legalName || b.displayName || '');
    return {
      nbd: nbd, name: name,
      primary: (!nbd && hex(col.primary)) || NAVY,
      accent: (!nbd && hex(col.accent)) || ORANGE,
      // The business that stands behind the price, then how to reach it.
      footer: [b.entityName || name, c.phone, c.email, c.website].filter(Boolean).join('  ·  ')
    };
  }

  function packageLabel(est, rows, tr) {
    if (rows && typeof rows.tierApplies === 'function' && rows.tierApplies(est) === false) return '';
    var key = String(est.tier || est.tierName || '').trim().toLowerCase();
    if (!key) return '';
    var own = tr && typeof tr.labelOverride === 'function' ? tr.labelOverride(key) : '';
    return own || ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[key] || String(est.tier || est.tierName);
  }

  // NBD's written labor years by package (estimate-config.js TIER_LABOR_YEARS, which this page
  // does not load; tests/estimate-warranty-own-words-2026-12-31.test.js pins the two together).
  var LABOR_YEARS = { economy: 1, good: 5, better: 10, best: 20, beyond: 20 };
  function warrantyLine(est, rows, tr) {
    var w = rows && rows.estimateWarranty ? rows.estimateWarranty(est) : null;
    if (w && typeof w.text === 'string') return w.text || (w.picked ? 'No workmanship warranty.' : '');
    var years = LABOR_YEARS[String(est.tier || '').toLowerCase()], priced = est.priceMode === 'per-sq' || (w && w.kind === 'roof' && est.tierApplies === true);
    if (!rows || !years || !priced || !tr || typeof tr.isPlatformTenant !== 'function' || tr.isPlatformTenant() !== true) return '';
    return years + '-year workmanship warranty (' + packageLabel(est, rows, tr) + ' package).';
  }

  /**
   * A Quick Quote in its own printable form (buildModel), or null for any other
   * estimate. Terms the rep typed print as typed; the default ones are worked
   * out for this total, as in the editor and the email. An insurance job keeps
   * its own terms whatever was typed.
   */
  function quoteOf(est, o) {
    if (!est || est.type !== 'quick_quote' || !est.quickQuote) return null;
    // Two options and no pick: this paper has one total to print, and there is none yet.
    var two = est.quickQuote.twoOptions;
    if (two && !two.picked) throw new Error('this quote has two options. Open it and use Preview PDF.');
    var w = root || {}, QQ = o.quickQuote || w.NBDQuickQuote, law = o.jurisdiction || w.NBDJurisdiction, tr = o.tenantRules, lead = o.lead || {};
    if (!QQ) throw new Error('the quote\u2019s note and payment terms did not load. Try again.');
    var N = o.jobsStore || w.NBDJobs, kind = QQ.customerKind(lead, o.jobs, law, N && N.isOpen);
    if (kind.unread) throw new Error('this customer\u2019s jobs could not be checked for insurance. Try again.');
    var input = Object.assign(QQ.inputFromRecord(est), { lead: lead, kyInsurance: kind.ky, insurance: kind.insurance });
    // Another company's own deposit rule (none set = no deposit), and no NBD card fee line.
    if (!party(o.brand).nbd) Object.assign(input, { cardFee: false, depositConfig: (tr && typeof tr.depositConfig === 'function' && tr.depositConfig()) || { CASH_DEPOSIT_PCT: 0 } });
    return QQ.buildModel(input);
  }
  // A quote has one price for each line, so it prints once: no "1" under QTY
  // and the same amount under PRICE and TOTAL. A quantity the rep typed gets
  // the QTY column (J-135 A7); its price for each foot is never printed.
  function anyQty(lines) { return lines.some(function (l) { return l.qty > 0; }); }
  function qtyCell(l) { return l.qty > 0 ? qtyText(l.qty) + (l.unit ? ' ' + l.unit : '') : '1 lot'; }
  function quoteLines(m) {
    var t = m.totals, jobs = m.paper ? m.paper.jobs : [], qty = anyQty(t.lines);
    var list = t.lines.map(function (l, i) {
      return { desc: l.text + (jobs[i] && jobs[i].text ? '\n' + jobs[i].text : ''), qty: qty ? qtyCell(l) : '', rate: '', cents: l.cents };
    });
    return { list: list.concat(taxLine(t.taxPct, t.baseTaxCents)), show: { qty: qty, rate: false, total: true } };
  }
  function taxLine(pct, cents) { return cents > 0 ? [{ desc: 'Sales tax (' + pct + '%)', qty: '', rate: '', cents: cents }] : []; }

  // What the rep chose to show on each line (estimate-line-view.js, 2026-12-29).
  // An estimate with picks and no reader for them prints no lines at all.
  function printedLines(est, o) {
    var quote = quoteOf(est, o);
    if (quote) return quoteLines(quote);
    var LV = o.lineView, picked = LV ? LV.customerLines(est) : null;
    var list = picked ? picked.rows.map(function (r) {
      return { desc: r.desc, qty: r.qty || '', rate: r.rate || '', cents: r.cents == null ? null : r.cents, bold: r.k !== 'line' };
    }) : (est.lineView && !LV) ? [] : lines(est, o.rows);
    return { list: list, show: picked ? { qty: picked.show.qty, rate: picked.show.unit, total: picked.amounts } : { qty: true, rate: true, total: true } };
  }

  function draw(pdf, est, opts) {
    var o = opts || {}, lead = o.lead || {}, R = o.rows || null;
    var quote = quoteOf(est, o);
    var P = party(o.brand);
    var pw = pdf.internal.pageSize.getWidth(), right = pw - LEFT, wide = pw - LEFT * 2;
    var y = 38;

    function color(c) { pdf.setTextColor(c[0], c[1], c[2]); }
    function type(size, c, bold) { pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); color(c); }
    function room(h, again) { if (y + h > BOTTOM) { pdf.addPage(); y = TOP; if (again) again(); } }
    function para(text, size, c, width, step) {
      type(size, c);
      pdf.splitTextToSize(String(text), width || wide).forEach(function (ln) {
        if (y + step > BOTTOM) { pdf.addPage(); y = TOP; type(size, c); }
        pdf.text(ln, LEFT, y); y += step;
      });
    }

    // Header band
    var number = numberOf(est);
    var made = dayOf(quote ? quote.quoteDate : est.estimateDate) || dayOf(est.createdAt) || o.now || new Date();
    pdf.setFillColor(P.primary[0], P.primary[1], P.primary[2]);
    pdf.rect(0, 0, pw, 28, 'F');
    type(18, [255, 255, 255], true);
    pdf.text(P.name, LEFT, 14);
    type(9, [255, 255, 255]);
    pdf.text('ESTIMATE', LEFT, 22);
    pdf.text(made.toLocaleDateString('en-US'), right, 14, { align: 'right' });
    if (number) pdf.text('Estimate #' + number, right, 22, { align: 'right' });

    // Who and where
    type(11, INK);
    var who = ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim();
    if (who) { pdf.text('Customer: ' + who, LEFT, y); y += 6; }
    if (lead.address) { pdf.text('Address: ' + lead.address, LEFT, y); y += 6; }
    if (lead.phone) { pdf.text('Phone: ' + lead.phone, LEFT, y); y += 6; }
    y += 4;

    // What it is
    type(13, P.accent, true);
    pdf.splitTextToSize(titleOf(est, lead), wide).forEach(function (ln) { pdf.text(ln, LEFT, y); y += 6; });
    var pack = packageLabel(est, R, o.tenantRules);
    var thru = dayOf(est.validThrough);
    var sub = [pack ? 'Package: ' + pack : '', thru ? 'Valid through ' + thru.toLocaleDateString('en-US') : ''].filter(Boolean).join('  ·  ');
    if (sub) { type(9, GREY); pdf.text(sub, LEFT, y); y += 5; }
    y += 3;
    if (quote && quote.intro && !quote.paper) { para(quote.intro, 10, INK, wide, 4.8); y += 4; }

    // The lines, each description in full
    var printed = printedLines(est, o), list = printed.list, show = printed.show;
    // The picked option's words are printed under Your Options, once.
    var opts0 = Array.isArray(est.quoteOptions) && est.quoteOptions.length > 1 ? est.quoteOptions.filter(function (c) { return c && c.picked; })[0] : null;
    if (opts0) list = list.map(function (r) { return r.desc === optionLabel(opts0) + ': ' + opts0.name ? Object.assign({}, r, { desc: optionLabel(opts0) + ' (described under Your Options)' }) : r; });
    function table(list, show) {
      var COL = { qty: show.rate || !quote ? 139 : 165, rate: 168, desc: show.rate || (show.qty && !quote) ? 104 : show.qty ? 126 : 150 };
      var head = function () {
        type(9, GREY);
        pdf.text('DESCRIPTION', LEFT, y);
        if (show.qty) pdf.text('QTY', COL.qty, y, { align: 'right' });
        if (show.rate) pdf.text('PRICE', COL.rate, y, { align: 'right' });
        if (show.total) pdf.text('TOTAL', right, y, { align: 'right' });
        y += 2;
        pdf.setDrawColor(200, 200, 200);
        pdf.line(LEFT, y, right, y);
        y += 5;
        type(9, INK);
      };
      head();
      list.forEach(function (r) {
        type(9, INK, r.bold);
        var text = pdf.splitTextToSize(r.desc, COL.desc);
        // Keep a line whole when it fits on one page; a longer one runs on.
        room(Math.min(text.length * LINE_H, BOTTOM - TOP - 10), head);
        if (show.qty && r.qty) pdf.text(r.qty, COL.qty, y, { align: 'right' });
        if (show.rate && !r.free) pdf.text(r.rate, COL.rate, y, { align: 'right' });
        if (r.cents != null) pdf.text(r.free ? 'Included' : money(r.cents), right, y, { align: 'right' });
        text.forEach(function (ln) { room(LINE_H, head); pdf.text(ln, LEFT, y); y += LINE_H; });
        y += 2.6;
      });
      pdf.line(LEFT, y, right, y);
      y += 7;
    }
    if (list.length) table(list, show);

    // Total
    room(8);
    type(12, P.primary, true);
    var total = R && typeof R.estimateValue === 'function' ? R.estimateValue(est)
      : num(est.grandTotal != null ? est.grandTotal : est.total != null ? est.total : est.amount);
    // A Quick Quote's total is the sum of the lines printed above, as on its other papers.
    pdf.text('Total: ' + money(quote ? quote.totals.baseTotalCents : centsOf(total)), right, y, { align: 'right' });
    y += 8;
    // Billed at the company's minimum squares: said here only when no line above says it.
    var minNote = R && typeof R.minRoofNote === 'function' ? R.minRoofNote(est) : '';
    if (minNote) { para(minNote, 9, [60, 60, 60], wide, LINE_H); y += 2; }

    // "Option 1 or Option 2" (2026-12-26): each with the whole total it makes.
    var choices = Array.isArray(est.quoteOptions) ? est.quoteOptions : [];
    var on = choices.filter(function (c) { return c && c.picked; })[0];
    if (on && choices.length > 1) {
      y += 2; room(12);
      type(11, P.primary, true); pdf.text('Your Options', LEFT, y); y += 6;
      choices.forEach(function (c) {
        type(9, INK, c.picked);
        var name = pdf.splitTextToSize(optionLabel(c) + ': ' + c.name + (c.picked ? ' (in this estimate)' : ''), 140);
        room(Math.min(name.length * LINE_H, BOTTOM - TOP - 10));
        type(9, INK, c.picked);
        pdf.text('Total ' + money(c.totalCents), right, y, { align: 'right' });
        name.forEach(function (ln) { room(LINE_H); type(9, INK, c.picked); pdf.text(ln, LEFT, y); y += LINE_H; });
        if (c.terms) para(c.terms, 9, [60, 60, 60], 140, LINE_H);
        if (c.warranty) para('Warranty: ' + c.warranty, 9, [60, 60, 60], 140, LINE_H);
        y += 1.6;
      });
      para('This estimate is priced with ' + optionLabel(on) + '. If you want another option, tell us before you sign and we will send an updated estimate.', 9, [60, 60, 60], wide, LINE_H);
      y += 2;
    }

    // The workmanship warranty its quote prints (2026-12-31): the rep's own, the job's, or the package's.
    var warranty = quote ? '' : warrantyLine(est, R, o.tenantRules);
    if (warranty) { para('Workmanship warranty: ' + warranty, 9, [60, 60, 60], wide, LINE_H); y += 2; }

    // The rest of a Quick Quote: add-ons, the job template's own note and
    // warranty line, and how it is paid.
    if (quote) {
      var qt = quote.totals;
      if (qt.options.length) {
        y += 2; room(24);
        type(11, P.primary, true); pdf.text('Optional add-ons', LEFT, y); y += 5;
        para('Not included in the total above.', 9, GREY, wide, LINE_H); y += 2;
        var optQty = anyQty(qt.options);
        table(qt.options.map(function (l) { return { desc: l.text, qty: optQty ? qtyCell(l) : '', cents: l.cents }; }).concat(taxLine(qt.taxPct, qt.optionTaxCents)), { qty: optQty, total: true });
        room(8);
        type(11, P.primary, true); pdf.text('Total with option' + (qt.options.length > 1 ? 's' : '') + ': ' + money(qt.totalWithOptionCents), right, y, { align: 'right' });
        y += 8;
      }
      if (quote.paper && quote.paper.note) { para(quote.paper.note, 9, [60, 60, 60], wide, LINE_H); y += 2; }
      if (quote.paper && quote.paper.warranty) { para('Workmanship warranty: ' + quote.paper.warranty, 9, [60, 60, 60], wide, LINE_H); y += 2; }
      // None while the address and the state don't agree on a job over $25,000 (quick-quote-logic.js).
      if (quote.terms.text) {
        y += 2; room(16);
        type(11, P.primary, true); pdf.text('Payment terms', LEFT, y); y += 6;
        para(quote.terms.text, 10, INK, wide, 4.8);
        if (quote.cardFeeNote) { y += 1; para(quote.cardFeeNote, 8.5, GREY, wide, 4.2); }
        y += 2;
      }
    }

    if (est.notes) {
      y += 2; room(12);
      type(9, GREY, true); pdf.text('Notes', LEFT, y); y += 5;
      para(est.notes, 9, [60, 60, 60], wide, LINE_H);
    }

    // Acceptance: the same sentence the builder's own estimate PDF prints
    // (functions/print/templates/estimate.hbs), so the two papers agree.
    y += 6;
    type(9, [60, 60, 60]);
    var accept = pdf.splitTextToSize('By signing below, the homeowner accepts the scope, materials, and pricing described in this estimate. Final contract will be issued upon acceptance. Work will begin only after the homeowner and the contractor sign the final contract.', wide);
    room(8 + accept.length * LINE_H + 20);
    type(11, P.primary, true); pdf.text('Acceptance', LEFT, y); y += 6;
    type(9, [60, 60, 60]);
    accept.forEach(function (ln) { pdf.text(ln, LEFT, y); y += LINE_H; });
    y += 12;
    pdf.setDrawColor(120, 120, 120);
    pdf.line(LEFT, y, 124, y);
    pdf.line(134, y, right, y);
    y += 4;
    type(8, GREY);
    pdf.text('Homeowner signature' + (who ? ' (' + who + ')' : ''), LEFT, y);
    pdf.text('Date', 134, y);

    // Footer on every page
    var pages = pdf.getNumberOfPages();
    for (var p = 1; p <= pages; p++) {
      pdf.setPage(p);
      type(8, GREY);
      if (P.footer) pdf.text(P.footer, LEFT, 270);
      if (pages > 1) pdf.text('Page ' + p + ' of ' + pages, right, 270, { align: 'right' });
    }
    return pdf;
  }

  // Draw it, then let the estimate check (estimate-check.js) read what was drawn. A jsPDF drawing has no text to
  // read back, so each string is kept as it is written.
  async function checked(pdf, est, opts) {
    var w = root || {}, said = [], write = pdf.text;
    // The same file the quote's own editor loads.
    if (est && est.type === 'quick_quote' && !w.NBDQuickQuote && w.ScriptLoader) await w.ScriptLoader.load('/pro/js/quick-quote-logic.js?v=10');
    if (est && est.type === 'quick_quote' && w.NBDQuickQuote) opts = Object.assign({}, opts, { jobs: await w.NBDQuickQuote.readJobs(w, est.leadId) });
    pdf.text = function (t) { said.push(Array.isArray(t) ? t.join(' ') : String(t)); return write.apply(pdf, arguments); };
    draw(pdf, est, opts);
    if (!w.NBDEstimateCheck && w.ScriptLoader) try { await w.ScriptLoader.load('/pro/js/estimate-check.js?v=1'); } catch (e) {}   // said below
    if (w.NBDEstimateCheck) return w.NBDEstimateCheck.clear({ paper: 'customer', text: said.join(' '), estimate: est, rows: checkRows(est, opts || {}) });
    if (typeof w.showToast === 'function') w.showToast('This estimate was not checked. Read it through before it goes out.', 'warning');
    return true;
  }
  // The printed lines in the shape the estimate check reads (doc-send-checks.js estimateFindings). A number the
  // rep switched off is not on the paper, so it is not read; section names and subtotals are not lines.
  function checkRows(est, o) {
    return printedLines(est, o).list.filter(function (r) { return !r.bold; }).map(function (r) {
      var q = num(r.qty);
      return { desc: r.desc, qty: isFinite(q) ? q : null, total: r.free ? 'Included' : r.cents == null ? '' : money(r.cents), cells: 4 };
    });
  }

  var api = { draw: draw, lines: lines, checked: checked, titleOf: titleOf, numberOf: numberOf, money: money, party: party };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCustomerEstimatePdf = api;
})(typeof window !== 'undefined' ? window : null);

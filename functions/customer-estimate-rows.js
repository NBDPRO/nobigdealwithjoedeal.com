/**
 * customer-estimate-rows.js — customer-facing display rows for a SAVED estimate.
 *
 * The customer-portal estimate export (exportCustomerEstimate in
 * customer-bootstrap.module.js) used to print est.rows verbatim. Post-sweep V2
 * saves persist the RETAIL price in rows[].rate/total (+ rows[].retailTotal),
 * but V2/insurance docs saved BEFORE the 2026-07-18 money-math sweep wrote the
 * raw COST basis (material+labor, no markup, no O&P) there — so the portal PDF
 * showed the contractor's cost under a retail total and exposed the margin to
 * the homeowner/adjuster.
 *
 * buildDisplayRows(est) mirrors InvoicePipeline.buildRowItems (which customer
 * pages don't load) with the same ladder, per row:
 *   1. rows[].retailTotal when present            → post-sweep saves, exact
 *   2. materialTotal×(1+markup) + laborTotal      → older V2 docs w/ cost split
 *      (rows whose split is all-zero — SVC pass-through fees — stay at face)
 *   3. rows[].total verbatim                      → classic rows: already the
 *      all-in customer price; rate keeps its display string ('$595/SQ')
 * plus the same two structural rules:
 *   - per-SQ docs return NO rows: their rows are the internal cost basis and
 *     can never foot to the selected-tier grandTotal (the invoice bills these
 *     as one summary line; the server quote suppresses lines the same way).
 *     One exception (2026-12-29): with add-ons the homeowner accepted online,
 *     the package, each add-on and the add-ons' tax come back (packageAddOns)
 *   - V2 docs with an O&P ladder have the Overhead & Profit amount SPREAD into
 *     the line prices (in proportion, to the cent), so the printed lines foot
 *     to the subtotal with no O&P row. Joe 2026-12-14: O&P is internal only;
 *     it never prints on anything a customer sees. (It used to be appended as
 *     an 'Overhead & Profit (N%)' row.)
 *   - flat rate, never hourly (Joe 2026-12-14): a line saved in hours
 *     ('2.00HR') prints as '1 JOB' at its total.
 *   - then the sales tax row and the Rounding / Minimum job charge
 *     adjustment row (footingRows, 2026-10-06), so the lines foot to the
 *     PRICE — the e-sign contract and the estimate link print no other tax.
 *
 * Pure + dependency-free: unit-tested in tests/customer-estimate-rows.test.js.
 */
(function () {
  'use strict';

  // First numeric token out of a value — qty/rate/total may be display strings
  // ('20.00 SQ', '$595/SQ'); a bare parseFloat would NaN on the '$' forms.
  function numFrom(v) {
    if (typeof v === 'number') return v;
    const m = String(v == null ? '' : v).match(/-?\d[\d,]*\.?\d*/);
    return m ? parseFloat(m[0].replace(/,/g, '')) : NaN;
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  // ── Customer-output rules (Joe, 2026-12-14) ─────────────────────────
  // Flat rate, never hourly: a unit that means hours prints as one JOB.
  const HOURLY_UNIT_RE = /^(hr|hrs|hour|hours|man ?hours?|labou?r ?hours?)$/i;
  function unitOfQty(q) { return String(q == null ? '' : q).replace(/^[\s\d.,-]+/, '').trim(); }
  function isHourlyUnit(u) { return HOURLY_UNIT_RE.test(String(u == null ? '' : u).trim().replace(/\.$/, '')); }
  function isFaceValueRow(row) {
    return !!row && (row.upgrade === true || row.source === 'passthru' || /^SVC /.test(String(row.code || '')));
  }
  // Spread addCents over the lines in proportion to their (positive) cents;
  // largest remainder, so the result sums to Σbase + addCents exactly. A
  // discount (negative) line takes none. All whole cents.
  function spreadCents(baseCents, addCents) {
    const base = (baseCents || []).map(function (c) { return Math.round(Number(c) || 0); });
    const add = Math.round(Number(addCents) || 0);
    if (!base.length || !add) return base.slice();
    let w = base.map(function (c) { return c > 0 ? c : 0; });
    let wSum = w.reduce(function (a, b) { return a + b; }, 0);
    if (!(wSum > 0)) { w = base.map(function () { return 1; }); wSum = base.length; }
    const exact = w.map(function (x) { return x * add / wSum; });
    const fl = exact.map(function (x) { return Math.floor(x); });
    let left = add - fl.reduce(function (a, b) { return a + b; }, 0);
    const order = exact.map(function (x, i) { return { i: i, f: x - Math.floor(x) }; })
      .filter(function (o) { return w[o.i] > 0; })
      .sort(function (a, b) { return (b.f - a.f) || (a.i - b.i); });
    for (let k = 0; left > 0 && order.length; k++, left--) fl[order[k % order.length].i] += 1;
    return base.map(function (c, i) { return c + fl[i]; });
  }

  // ONE money reader for a stored dollar field (lead.jobValue first of all;
  // review R2, 2026-10-06). jobValue is a number on every current writer, but
  // legacy / imported docs can hold text, and the surfaces parsed it three
  // ways: parseFloat('45,000') is 45, parseFloat('$45,000') and Number('45,000')
  // are NaN → 0. This reads '$45,000', '45,000' and '45000.50' alike; anything
  // without a number ('', null, 'TBD') is 0, never NaN.
  function moneyValue(v) {
    const n = numFrom(v);
    return Number.isFinite(n) ? n : 0;
  }

  // Customer-facing label, not the raw internal good/better/best key
  // (GBB audit 2026-09-09 §9 — this line was still printing "Better
  // tier" on invoices/receipts after every other surface moved to
  // Standard/Preferred/Elite). No shared-config import: this file ships
  // as a byte-identical mirror to BOTH docs/pro/js/ (browser, has
  // estimate-config.js) and functions/ (server, no window/DOM, no
  // estimate-config.js) — a 3-entry literal map is the simplest thing
  // that stays correct in both runtimes. Unknown/future tier keys fall
  // back to the old capitalize-first-letter behavior rather than
  // printing blank.
  const TIER_LABELS = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
  function packageName(est) {
    const rawTier = String(est.selectedTier || est.tier || '');
    const tier = TIER_LABELS[rawTier] || rawTier.replace(/^./, function (c) { return c.toUpperCase(); });
    return 'Roofing system' + (tier ? ' — ' + tier + ' tier' : '');
  }

  /**
   * The add-ons a homeowner accepted on the deal page, on a PER-SQUARE package
   * (functions/deal-choices.js fold; 2026-12-29). Its other rows are internal
   * cost lines, so only a row carrying both `upgrade` and `pickedOnline` is a
   * customer line. The price is the package's own, tax inside it, plus the
   * add-ons, plus the tax on the add-ons (rounded once on all of them, as the
   * builder does), so whole cents foot to the total:
   *   packageCents + cents + taxCents === total
   * Reads a saved estimate (rows, grandTotal) and the builder's live one
   * (lines, total). null = no such add-on: the paper is the one line it was.
   */
  function packageAddOns(est) {
    if (!est || est.priceMode !== 'per-sq') return null;
    const list = Array.isArray(est.rows) ? est.rows : (Array.isArray(est.lines) ? est.lines : []);
    const items = list.filter(function (r) { return r && r.upgrade === true && r.pickedOnline === true; }).map(function (r) {
      const c = Number.isSafeInteger(r.upgradeCents) && r.upgradeCents >= 0 ? r.upgradeCents
        : Math.round((Number(r.retailTotal != null ? r.retailTotal : r.total) || 0) * 100);
      const q = Number(r.quantity) > 0 ? Number(r.quantity) : 1;
      return { code: String(r.code || ''), desc: String(r.desc || r.name || 'Upgrade'), quantity: q, unit: String(r.unit || 'EA'),
        qty: q.toFixed(2) + String(r.unit || 'EA'), unitPrice: round2(c / 100 / q), cents: c };
    });
    if (!items.length) return null;
    const rate = Number(est.taxRate);
    const taxed = est.taxRate != null && est.taxRate !== '' && rate > 0 && rate < 1;
    const cents = items.reduce(function (s, i) { return s + i.cents; }, 0);
    const taxCents = taxed ? Math.floor((cents * Math.round(rate * 1e6) + 500000) / 1e6) : 0;
    const packageCents = Math.round(estimateValue(est) * 100) - cents - taxCents;
    if (!(packageCents > 0)) return null;
    return {
      name: packageName(est), taxed: taxed, items: items, packageCents: packageCents, cents: cents, taxCents: taxCents,
      taxName: 'Sales tax on upgrades' + (taxed ? ' (' + String(Math.round(rate * 100000) / 1000) + '%)' : '')
    };
  }
  /** packageAddOns as printed rows: the package, each add-on, their tax. [] for null. */
  function packageRows(p) {
    if (!p) return [];
    const plain = function (code, desc, cents) { return { code: code, desc: desc, qty: '', rate: '', total: cents / 100 }; };
    // Its price has always had the tax inside; beside a tax line, it says so.
    return [plain('', p.name + (p.taxed ? ' (sales tax included)' : ''), p.packageCents)]
      .concat(p.items.map(function (i) { return { code: i.code, desc: i.desc, qty: i.qty, rate: '$' + i.unitPrice.toFixed(2), total: i.cents / 100 }; }))
      // Not 'TAX': that is the whole job's tax, which readers strip and bill apart.
      .concat(p.taxCents ? [plain('UPGTAX', p.taxName, p.taxCents)] : []);
  }

  /**
   * @param {object} est saved estimate doc (classic or V2 shape)
   * @returns {Array<{code:string,desc:string,qty:string,rate:string,total:number}>}
   */
  function buildDisplayRows(est) {
    if (!est) return [];
    // Per-SQ: rows are internal cost lines; the tier price is the only
    // customer number. Same detection as InvoicePipeline.createInvoiceFromEstimate.
    if (est.priceMode === 'per-sq' || est.prices != null) return packageRows(packageAddOns(est));

    const markup = Number(est.materialMarkupPct);
    const hasV2Pricing = Number.isFinite(markup);

    // A full gutter job is one priced line (gutter-sub-plus.js, J-133): its parts sit under it at no price.
    const gutterJob = (est.rows || []).some(function (r) { return r && /^JT GUTTER-JOB/.test(String(r.code || '')); });
    let rows = (est.rows || []).map(function (row) {
      const explicitRetail = (row.retailTotal != null && Number.isFinite(Number(row.retailTotal)))
        ? Number(row.retailTotal) : null;
      const hasSplit = hasV2Pricing && (row.materialTotal != null || row.laborTotal != null);
      let total;
      if (explicitRetail != null) {
        total = explicitRetail;
      } else if (hasSplit) {
        const mat = Number(row.materialTotal) || 0;
        const lab = Number(row.laborTotal) || 0;
        total = (mat === 0 && lab === 0) ? numFrom(row.total) : mat * (1 + markup) + lab;
      } else {
        total = numFrom(row.total);
      }
      total = Number.isFinite(total) ? round2(total) : 0;

      let rate;
      if (explicitRetail != null || hasSplit) {
        // Retail-priced row: derive the unit rate from the retail total — the
        // saved rate string on pre-sweep docs is the COST rate, never print it.
        const qty = numFrom(row.qty);
        const unit = (Number.isFinite(qty) && qty !== 0) ? total / qty : total;
        rate = '$' + round2(unit).toFixed(2);
      } else {
        rate = row.rate == null ? '' : String(row.rate);
      }

      const qtyStr = row.qty == null ? '' : String(row.qty);
      return {
        // The whole-job repair line this row is a part of (repair-prices.js).
        _job: row.inRepair || null,
        _whole: /^JT .*-9001$/.test(String(row.code || '')) && numFrom(row.qty) === 1 && row.fixedRetail > 0 ? round2(Number(row.fixedRetail)) : null,
        code: row.code == null ? '' : String(row.code),
        desc: String(row.desc || row.description || ''),
        qty: qtyStr,
        rate: rate,
        total: total,
        _retail: explicitRetail != null || hasSplit,
        _hourly: isHourlyUnit(row.unit) || isHourlyUnit(unitOfQty(qtyStr)),
        // A picked upgrade (appended at its quoted face value after O&P was
        // worked out, job-templates.js applyUpgrades) and a pass-through
        // (SVC fee, aerial report: added outside the O&P base) carry no
        // O&P, so none is spread onto them; they print exactly as quoted.
        _face: isFaceValueRow(row),
        // A gutter job's price and its small-job minimum were set as whole prices: they print to the cent.
        _set: /^JT GUTTER-(JOB|MIN)/.test(String(row.code || '')) && row.fixedRetail != null && numFrom(row.qty) === 1 ? Number(row.fixedRetail) : null,
        // A scope row a job template's roof package covers (2026-12-19): a cost, a price of 0.
        _in: explicitRetail === 0 && (row.materialTotal > 0 || row.laborTotal > 0 || (gutterJob && row.fixedRetail === 0))
      };
    });
    // With a package row on the estimate, the homeowner's paper never lists a covered row at $0.00.
    if (gutterJob || rows.some(function (r) { return /^JT PKG-/.test(r.code); })) rows = rows.filter(function (r) { return !r._in; });

    // A line saved at quantity 0 with no price is not work included: it used to
    // print as "1 EA $0.00" on the contract, proposal and invoice (2026-12-22).
    // Same rule as EstimateFinalization.isZeroLine and the e-sign contract.
    rows = rows.filter(function (r) { return !(numFrom(r.qty) === 0 && r.total === 0); });
    // A repair sold at one price for the whole job (repair-prices.js, line 9001) prints that line, never its own parts at
    // $0.00. Another job's $0.00 rows stay: that is work the customer is told is included.
    rows = rows.filter(function (r) { return !(r._job && r.total === 0 && rows.some(function (x) { return x.code === r._job; })); });

    // O&P is internal (Joe 2026-12-14): spread it into the line prices so the
    // lines still foot to the subtotal, and print no O&P row.
    const ohp = (Number(est.overhead) || 0) + (Number(est.profit) || 0);
    if (hasV2Pricing && ohp > 0 && rows.length) {
      let left = Math.round(ohp * 100);
      const set = rows.filter(function (r) { return r._set != null; });
      set.forEach(function (r) {
        left -= Math.round(r._set * 100) - Math.round(r.total * 100);
        r.total = round2(r._set);
        r.rate = '$' + r.total.toFixed(2);
      });
      let take = rows.filter(function (r) { return !r._face && r._set == null; });
      if (!take.length && !set.length) take = rows;
      const spread = spreadCents(take.map(function (r) { return Math.round(r.total * 100); }), left);
      take.forEach(function (r, i) {
        r.total = spread[i] / 100;
        if (r._retail) {
          const q = numFrom(r.qty);
          r.rate = '$' + round2((Number.isFinite(q) && q !== 0) ? r.total / q : r.total).toFixed(2);
        }
      });
    }
    // The spread can leave a whole-job price a cent or two off. It prints as saved, and the cents go on another line.
    rows.forEach(function (r) {
      const off = r._whole == null ? 0 : round2(r.total - r._whole);
      if (!off || Math.abs(off) > 0.05) return;
      const to = rows.find(function (x) { return x._whole == null && !x._face && x.total > 1; });
      [[r, r._whole], to ? [to, round2(to.total + off)] : null].forEach(function (p) {
        if (!p) return;
        const q = numFrom(p[0].qty);
        p[0].total = p[1];
        p[0].rate = '$' + round2((Number.isFinite(q) && q !== 0) ? p[1] / q : p[1]).toFixed(2);
      });
    });
    rows.forEach(function (r) { delete r._job; delete r._whole; });
    rows.forEach(function (r) {
      // Flat rate, never hourly: one JOB at the line's price.
      if (r._hourly) { r.qty = '1 JOB'; r.rate = '$' + round2(r.total).toFixed(2); }
      delete r._retail; delete r._hourly; delete r._face; delete r._in; delete r._set;
    });
    if (rows.length) footingRows(est, rows).forEach(function (r) { rows.push(r); });
    return rows;
  }

  /**
   * The rows that take a saved estimate's lines from its subtotal to its
   * price (review R2-2-2, 2026-10-06): a "Sales tax (r%)" row, then the
   * difference the quote bakes in — nearest-$25 rounding or the job-minimum
   * lift — as "Rounding" / "Minimum job charge adjustment". Same rule, same
   * cents and same label as the invoice's adjustment line
   * (invoiceTotalsFromEstimate, #2200) and the estimate preview, so the
   * contract and the estimate link foot to the price they print.
   *
   * Only when the estimate saved a subtotal and a price: without a saved
   * subtotal there is no way to tell what the lines already include, so
   * nothing is added (the old behaviour).
   *
   * The adjustment is measured from the PRINTED lines when they sit within
   * $1 of the saved subtotal (the engine rounds each row, which leaves a cent
   * or two), so what is printed adds up to the price to the cent. Further
   * apart (an old doc whose lines never footed) it is measured from the
   * subtotal, so a real gap is never relabelled "Rounding".
   *
   * THE ROUNDING RULE (one rule, every homeowner surface; 2026-10-07): all in
   * whole cents — tax = the saved tax rounded to the cent; base = the printed
   * lines' cents when within 100¢ of the saved subtotal, else the subtotal's;
   * adjustment = price − base − tax. The estimate link, the e-sign contract,
   * the invoice (InvoicePipeline.invoiceTotalsFromEstimate and the server
   * copy in functions/invoice-from-estimate.js) and the invoice email / PDF
   * (invoiceDisplayRows) all call THIS function, so the estimate link's
   * "Rounding −$4.96" is the invoice's "Rounding −$4.96" — they used to
   * measure from the lines and from the subtotal and differ by a cent
   * (ho-money audit H5). Pinned by tests/invoice-adds-up-2026-10-07.test.js.
   */
  function footingRows(est, printed) {
    const grand = estimateValue(est);
    const sub = Number(est && est.subtotal);
    if (!(Number.isFinite(grand) && grand > 0) || est.subtotal == null || !Number.isFinite(sub)) return [];
    const taxRaw = Number(est.taxAmount != null ? est.taxAmount : est.tax);
    const taxCents = Number.isFinite(taxRaw) ? Math.round(taxRaw * 100) : 0;
    const out = [];
    if (taxCents !== 0) {
      const rate = Number(est.taxRate);
      const pct = (Number.isFinite(rate) && rate > 0) ? String(Math.round(rate * 100000) / 1000) + '%' : '';
      out.push({ code: 'TAX', desc: 'Sales tax' + (pct ? ' (' + pct + ')' : ''), qty: '', rate: '', total: taxCents / 100 });
    }
    const subCents = Math.round(sub * 100);
    const linesCents = (printed || []).reduce(function (s, r) { return s + Math.round((Number(r.total) || 0) * 100); }, 0);
    const baseCents = Math.abs(linesCents - subCents) <= 100 ? linesCents : subCents;
    const adjCents = Math.round(grand * 100) - baseCents - taxCents;
    if (adjCents !== 0) {
      out.push({
        code: 'ADJ',
        desc: (est.minJobApplied && adjCents > 0) ? 'Minimum job charge adjustment' : 'Rounding',
        qty: '',
        rate: '',
        total: adjCents / 100
      });
    }
    return out;
  }

  /**
   * Doc-generator line items for a saved estimate, in EITHER shape.
   *
   * WHY THIS EXISTS. The document generator and its pre-flight read
   * `est.lineItems`. V2 — the builder every estimate goes through now — writes
   * `est.rows` and the string `lineItems` does not appear in estimate-v2-ui.js
   * even once. So the scope came back empty for every V2 estimate, and two
   * things followed:
   *   1. `lineItems` is required:true on proposal, contract, supplement_request
   *      and invoice, so every one of those documents started with an empty
   *      REQUIRED field and had to be typed by hand.
   *   2. The same empty array reached resolveDocManufacturer, which finds no
   *      shingle line and falls back to its hardcoded default — so warranty
   *      certificates and proposals claimed "GAF Timberline" on TAMKO jobs.
   *
   * It lives HERE, next to buildDisplayRows and its test, because the answer
   * is the retail ladder — and a fourth private copy of that math is exactly
   * what leaked the cost basis to homeowners in the first place.
   *
   * Three shapes in, one shape out:
   *   - classic `lineItems`  → mapped straight across
   *   - per-SQ V2            → ONE summary line at the locked tier total,
   *                            mirroring InvoicePipeline.createInvoiceFromEstimate.
   *                            buildDisplayRows deliberately returns [] here
   *                            (the rows are internal cost lines that cannot
   *                            foot to the tier price) — but a CONTRACT with no
   *                            scope is the bug being fixed, so summarise
   *                            rather than emit nothing. With add-ons accepted
   *                            online: that line at the package's own price, each
   *                            add-on, and the add-ons' tax (packageAddOns).
   *   - row-based V2/classic → buildDisplayRows, i.e. the retail ladder + O&P
   *
   * Emits both naming conventions on purpose: `description`/`qty`/`rate` for
   * the doc templates, and `code`/`name` for resolveDocManufacturer, which
   * inspects `li.code || li.name` and would otherwise never see the shingle.
   */
  function buildDocLineItems(est) {
    if (!est) return [];

    function shape(o) {
      const qty = Number.isFinite(o.qty) ? o.qty : 1;
      const total = round2(Number(o.total) || 0);
      const rate = Number.isFinite(o.rate) ? round2(o.rate) : (qty ? round2(total / qty) : total);
      return {
        code: o.code || '',
        name: o.desc || '',
        description: o.desc || 'Line item',
        qty: qty,
        quantity: qty,
        unit: o.unit || 'ea',
        rate: rate,
        unitPrice: rate,
        total: total,
        amount: total,
      };
    }
    function footShape(r) {
      return shape({ code: r.code, desc: r.desc, unit: 'ea', qty: 1, rate: r.total, total: r.total });
    }

    // Classic estimates already carry the customer-facing ladder. A doc that
    // ALSO has rows is a builder estimate whose lineItems were written by doc
    // pre-flight's old "Save to estimate" (review R6-2-1, 2026-10-07): the
    // contract, estimate link, invoice and portal all print its rows, so the
    // document line items do too — one set of lines on every surface.
    const hasRows = Array.isArray(est.rows) && est.rows.length > 0;
    if (!hasRows && Array.isArray(est.lineItems) && est.lineItems.length) {
      const lines = est.lineItems.map(function (it) {
        if (it && (it.code === 'TAX' || it.code === 'ADJ')) return null; // a footing row saved back from pre-flight
        const qty = numFrom(it.quantity != null ? it.quantity : it.qty);
        const amt = numFrom(it.amount != null ? it.amount : it.total);
        const rate = numFrom(it.unitPrice != null ? it.unitPrice : it.rate);
        const q = Number.isFinite(qty) && qty !== 0 ? qty : 1;
        if (qty === 0 && !(Number.isFinite(amt) && amt !== 0)) return null; // quantity 0, no price: not included work
        const t = Number.isFinite(amt) ? amt : (Number.isFinite(rate) ? rate * q : 0);
        return shape({
          code: it.code, desc: it.description || it.name, unit: it.unit,
          qty: q, rate: Number.isFinite(rate) ? rate : null, total: t,
        });
      }).filter(Boolean);
      return lines.length ? lines.concat(footingRows(est, lines).map(footShape)) : lines;
    }

    // Per-SQ: the customer price is the locked selected-tier total.
    const isPerSq = (est.priceMode === 'per-sq') || (est.prices != null);
    if (isPerSq) {
      const grand = estimateValue(est);
      if (!grand) return [];
      const note = minRoofNote(est) ? '. ' + minRoofNote(est) : '';
      const priced = packageAddOns(est);
      if (priced) {
        return packageRows(priced).map(function (r, i) {
          const item = priced.items[i - 1];
          if (item) return shape({ code: item.code, desc: item.desc, unit: item.unit, qty: item.quantity, rate: item.unitPrice, total: r.total });
          return footShape(i === 0 ? Object.assign({}, r, { desc: r.desc + note }) : r);
        });
      }
      return [shape({
        code: '', desc: packageName(est) + note,
        unit: 'ea', qty: 1, rate: grand, total: grand,
      })];
    }

    return buildDisplayRows(est).map(function (r) {
      const qty = numFrom(r.qty);
      // qty arrives as a display string ('20.00 SQ') — split the unit back off.
      const unit = String(r.qty == null ? '' : r.qty).replace(/^[\s\d.,-]+/, '').trim();
      const q = Number.isFinite(qty) && qty !== 0 ? qty : 1;
      return shape({
        code: r.code, desc: r.desc, unit: unit || 'ea',
        qty: q, rate: numFrom(r.rate), total: r.total,
      });
    });
  }

  /**
   * What a homeowner reads when a per-square roof was billed at the company's
   * minimum squares (Lincoln, 2026-12-27): the billed squares and the roof's own
   * size. '' when no minimum applied. est.roofMin is saved with the estimate and
   * locks at signing, so a later settings change cannot alter it.
   */
  function minRoofNote(est) {
    return [_minSquaresNote(est), _deckingNote(est)].filter(Boolean).join(' ');
  }
  // A package price that carries new decking says so (2026-12-28): the paper
  // prints one price, so the decking inside it would otherwise go unnamed.
  // est.deckIn is saved with the estimate and locks at signing, like roofMin.
  function _deckingNote(est) {
    const d = est && est.deckIn;
    if (!d) return '';
    const sf = Math.round(Number(d.sf));
    return sf > 0 ? 'This price includes ' + sf.toLocaleString('en-US') + (sf === 1 ? ' square foot' : ' square feet') + ' of new roof decking.'
      : 'This price includes the extra decking, framing or related roof work in your scope.';
  }
  function _minSquaresNote(est) {
    const m = est && est.roofMin, sq = m ? Number(m.sq) : NaN, sqft = m ? Number(m.sqft) : NaN;
    if (!(sq > 0) || !(sqft > 0) || !isFinite(sq) || !isFinite(sqft)) return '';
    const n = round2(sq);
    return 'Minimum pricing applies: priced at ' + n + (n === 1 ? ' roofing square' : ' roofing squares') +
      '. Roof size used for this estimate: ' + Math.round(sqft).toLocaleString('en-US') + ' square feet before waste. One roofing square = 100 square feet.';
  }

  // ── Two-shape estimate readers ──────────────────────────────────────
  // Estimates exist in TWO shapes and every reader used to invent its own
  // guess at which key holds the money and the label:
  //   V2      → name  / grandTotal / rows
  //   Classic → title / amount|total / lineItems
  // That drift is not cosmetic. setPrimaryEstimate read `grandTotal` ONLY, so
  // making a visible $14,500 Classic estimate primary wrote `jobValue: 0` over
  // the lead and blanked the header, the profit panel and every pipeline
  // number. These two helpers are the single source of truth — any surface
  // that needs "what is this estimate worth / what is it called" calls them.
  //
  // Order matters: grandTotal first (V2's authoritative total), then total,
  // then amount (Classic's two spellings). Falsy-but-present 0 is preserved via
  // the != null checks — a genuine $0 draft must not fall through to a stale key.
  function estimateValue(est) {
    if (!est) return 0;
    const v = est.grandTotal != null ? est.grandTotal
      : est.total != null ? est.total
      : est.amount != null ? est.amount : 0;
    const n = numFrom(v);
    return isFinite(n) ? n : 0;
  }

  /** Cents as dollars: "$1,200", "$1,200.50", "-$40". */
  const usd = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

  /**
   * A quote with two options (two-option-logic.js, which holds the rules; J-135, 2026-12-30), for the lists.
   * Not picked yet it has no price of its own, so a list says "$9,000 or $1,200" where the total goes.
   * -> { open, prices } or { open, prices: '', name } once picked; null for every other estimate.
   */
  function pickState(est) {
    const t = est?.type === 'quick_quote' && est.quickQuote?.twoOptions;
    if (!Array.isArray(t?.options) || t.options.length !== 2) return null;
    const p = t.picked;
    if (p?.id === 'a' || p?.id === 'b') return { open: false, prices: '', name: p.name };
    return { open: true, prices: t.options.map((o) => usd(o?.cents || 0)).join(' or ') };
  }

  /** "$9,000 or $1,200" while a quote waits for a pick; '' for every other estimate. */
  const openPrices = (est) => (pickState(est) || {}).prices || '';

  function estimateName(est) {
    if (!est) return 'Estimate';
    return est.title || est.name || est.addr || 'Estimate';
  }

  // ── Junk entries in an estimates LIST (2026-12-14, J-021) ───────────
  // Test runs left rows like "GOOD ESTIMATE $1" and "… (COPY)" in the lists.
  // Nothing is ever deleted: the lists HIDE these by default behind a
  // "Show N hidden" toggle. Junk is any of:
  //   - a stored total of $1 or less (grandTotal / total / amount present
  //     and ≤ 1 — a record with no total at all is a draft, not junk)
  //   - "(COPY)" in its name (an untouched Duplicate). One made in the last
  //     week, or saved again since, stays: Duplicate used to hide its own copy
  //   - the word TEST in its name
  // and never: the lead's primary estimate, one out for or through e-sign,
  // one shared with the homeowner, or a quick quote that was sent.
  const JUNK_RULE_TEXT = 'a total of $1 or less, an old untouched "(COPY)", or the word TEST in the name';
  function stampMs(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  function isJunkEstimate(est, opts) {
    if (!est || typeof est !== 'object') return false;
    const o = opts || {};
    if (o.primaryId && String(est.id) === String(o.primaryId)) return false;
    const sig = String(est.signatureStatus || '');
    if (sig === 'signed' || sig === 'sent' || sig === 'viewed') return false;
    if (est.sharedWithHomeowner === true) return false;
    if (est.type === 'quick_quote' && est.status && String(est.status).toLowerCase() !== 'draft') return false;
    const label = [est.title, est.name].filter(function (s) { return typeof s === 'string'; }).join(' ');
    if (/\(\s*copy\s*\)/i.test(label)) {
      const made = stampMs(est.createdAt);
      if (!(made && ((o.now || Date.now()) - made < 7 * 86400000 || stampMs(est.updatedAt) > made))) return true;
    }
    if (/\btest\b/i.test(label)) return true;
    const hasTotal = est.grandTotal != null || est.total != null || est.amount != null;
    return hasTotal && estimateValue(est) <= 1;
  }
  // { shown, hidden } in the list's own order.
  function partitionEstimates(list, opts) {
    const shown = [], hidden = [];
    (Array.isArray(list) ? list : []).forEach(function (e) { (isJunkEstimate(e, opts) ? hidden : shown).push(e); });
    return { shown: shown, hidden: hidden };
  }

  // ── Tier + workmanship warranty of a SAVED estimate (2026-09-25) ────
  // Job Templates showed a Good/Better/Best row that priced nothing: all 107
  // templates resolve to identical totals at every tier. The saved tier was a
  // silent default ('better'), and the paperwork turned it into "Preferred"
  // plus a LIFETIME workmanship warranty on gutter jobs, repairs and
  // inspections. Template estimates now save `tierApplies: false` and a
  // job-type `warrantyKind` (job-templates.js buildEstimatePayload), and every
  // customer-facing reader asks these two helpers instead of printing est.tier.
  // documentation/projects/UPGRADES-ADDONS-DESIGN-2026-09-25.md
  //
  // They live here because this file already reaches all three runtimes that
  // print an estimate: dashboard.html, customer.html and functions/ (the
  // portal). customer.html does NOT load estimate-config.js, so the kind→years
  // table below is a copy of NBD_ESTIMATE_CONFIG.WORKMANSHIP_WARRANTY, used
  // only when that global is absent; tests/job-template-honest-paperwork.test.js
  // fails if the two ever differ.
  const WORKMANSHIP_WARRANTY_FALLBACK = {
    gutter_system:   { years: 5 },
    guard_only:      { years: 2 },
    install_default: { years: 2 },
    repair:          { years: 1, optIn: true },
    none:            { years: 0 },
    roof:            { tierWording: true },
    low_slope:       { years: 5 },
    siding:          { byPackage: {
      standard:  { label: 'Standard', years: 5, transferable: false, transferWindowDays: 0 },
      preferred: { label: 'Preferred', years: 10, transferable: true, transferWindowDays: 30 },
      elite:     { label: 'Elite', years: 20, transferable: true, transferWindowDays: 0, inspection: true },
    } },
  };

  // Siding replacement packages (Jo, 2026-10-15). A siding estimate saves
  // `warrantyPackage`; one without it (or with an unknown value) reads as
  // Standard, the smallest promise. Same transfer and inspection phrases as
  // roofing's tierWarrantyText (estimate-config.js), so the two never
  // disagree: Elite siding includes the annual courtesy inspection, the same
  // as roof Elite. The package locks at signing (PRICED_FIELDS below).
  const WARRANTY_PACKAGES = ['standard', 'preferred', 'elite'];
  function warrantyPackageOf(est) {
    const p = String((est && est.warrantyPackage) || '').toLowerCase();
    return WARRANTY_PACKAGES.indexOf(p) !== -1 ? p : 'standard';
  }
  function transferPhrase(t) {
    if (!t.transferable) return 'does not transfer on sale of property';
    if (t.transferWindowDays) return 'transferable to one subsequent owner within ' + t.transferWindowDays + ' days of sale';
    return 'fully transferable — follows the property through all subsequent owners';
  }
  // A package's terms after the years: transfer, then the inspection perk.
  function packageTerms(t) {
    return transferPhrase(t) + (t.inspection ? '; annual courtesy inspection included' : '');
  }

  // ESTIMATES SAVED BEFORE 2026-09-25 carry no tierApplies/warrantyKind, only
  // the silent tier and `sourceTemplates`. The rule for them: a Job Template
  // estimate whose sources include no ROOFING template gets no tier, and the
  // workmanship warranty of its job type (LEGACY_WARRANTY_BY_ID below), never
  // the tier's lifetime claim. Provable because (a) tiers priced nothing on any
  // Job Template, so the saved tier never recorded a choice the homeowner paid
  // for, and (b) the ids below are exactly the default templates whose
  // warrantyKind is 'roof' — the test pins this pattern against
  // job-templates-data.js both ways. Roofing keeps its tier and wording
  // untouched, which is Jo's call for roofing. A template the rep made with
  // Duplicate (jt_custom_*) cannot be classified from its id and falls on the
  // no-claim side: printing nothing is honest for a roof, printing "lifetime"
  // is not for a gutter.
  const ROOFING_TEMPLATE_ID_RE = /^jt_fr_|^jt_sp_(standing_seam_full|exposed_fastener_metal|designer_shingle_full|cedar_shake_replacement|tpo_flat_full|modbit_lowslope)$/;

  // The default templates whose job type carries a workmanship warranty with
  // no rep choice involved: [warrantyKind, name], copied from
  // job-templates-data.js (this file cannot load it — customer.html and the
  // portal don't). Review 2026-09-25: without it, an in-flight K5 gutter job
  // quoted before the change got NO warranty on its contract and a refused
  // certificate, where Jo's term for a new gutter system is 5 years. Repairs
  // are absent on purpose: an old estimate never had the 1-year box ticked, so
  // it prints none (the rep re-creates the estimate to add it). Inspections,
  // cleaning and Duplicates (jt_custom_*) are absent too and print none.
  // tests/job-template-honest-paperwork.test.js pins this table to the data
  // both ways (every gutter_system / guard_only / install_default default is
  // here with its kind and name, and nothing else is).
  // Siding replacement (2026-10-15) became kind 'siding' (5/10/20 by package)
  // for NEW estimates only. An estimate saved before then printed 2 years, so
  // its row here stays 'install_default' on purpose: a customer's existing
  // paperwork is never changed retroactively. (Estimates saved 2026-09-25 to
  // 2026-10-15 carry warrantyKind 'install_default' themselves and keep it.)
  const LEGACY_WARRANTY_BY_ID = {
    jt_lf_chimney_cricket: ['install_default', 'Chimney Cricket / Saddle Install'],
    jt_lf_skylight_replace_curb: ['install_default', 'Skylight Replacement (Curb-Mount)'],
    jt_lf_kickout_install: ['install_default', 'Kickout Flashing Install + Siding Patch'],
    jt_gr_downspout_ext_4ea: ['install_default', 'Downspout Extension Install (4 EA)'],
    jt_gr_guard_install_50lf: ['guard_only', 'Gutter Guard Install (50 LF)'],
    jt_gi_k5_seamless_full: ['gutter_system', 'Seamless K5 Gutter System (Full Wrap)'],
    jt_gi_k6_oversize: ['gutter_system', 'Seamless K6 Oversize Gutter System'],
    jt_gi_half_round: ['gutter_system', 'Half-Round Gutter System'],
    jt_gi_gutters_guards_package: ['gutter_system', 'Gutters + Guards Complete Package'],
    jt_gi_downspout_only: ['install_default', 'Downspout-Only Package (Whole House)'],
    jt_gi_partial_run_60: ['gutter_system', 'Partial Gutter Run (One Elevation)'],
    jt_gi_copper_accent: ['gutter_system', 'Copper Accent Run (Front Elevation)'],
    jt_gi_new_construction: ['gutter_system', 'New Construction Gutter Package'],
    jt_sf_fascia_replacement_wrap: ['install_default', 'Fascia Replacement (60 LF) + Aluminum Wrap'],
    jt_sf_soffit_replacement_vented: ['install_default', 'Soffit Replacement — Vented (~80 SF)'],
    jt_sf_alum_fascia_wrap: ['install_default', 'Aluminum Fascia Wrap Only (80 LF)'],
    jt_sf_rake_board_replacement: ['install_default', 'Rake Board Replacement (30 LF)'],
    jt_vt_ridge_vent_retrofit: ['install_default', 'Ridge Vent Retrofit (Cut-In, ~40 LF)'],
    jt_vt_turbine_vent_install: ['install_default', 'Turbine Vent Install'],
    jt_vt_power_attic_fan: ['install_default', 'Power Attic Fan Install (Electric)'],
    jt_vt_solar_attic_fan: ['install_default', 'Solar Attic Fan Install'],
    jt_vt_bath_fan_termination: ['install_default', 'Bath Fan Roof Termination'],
    jt_vt_soffit_intake_retrofit: ['install_default', 'Intake / Soffit Vent Retrofit'],
    jt_vt_balance_package: ['install_default', 'Ventilation Balance Package (Intake + Exhaust)'],
    jt_sp_porch_metal_accent: ['install_default', 'Porch / Accent Standing Seam Metal Roof'],
    jt_sp_flat_roof_coating: ['install_default', 'Flat Roof Coating / Restoration'],
    jt_ex_siding_replace_elevation: ['install_default', 'Siding Replacement — One Elevation'],
    jt_ex_window_replace_1: ['install_default', 'Window Replacement (1 EA)'],
    jt_ex_entry_door_replace: ['install_default', 'Entry Door Replacement'],
    jt_ex_deck_rebuild_100sf: ['install_default', 'Small Deck Rebuild (~100 SF)'],
  };

  // warrantyParts for an estimate saved before 2026-09-25, from its sources.
  function legacyWarrantyParts(est) {
    return (Array.isArray(est.sourceTemplates) ? est.sourceTemplates : []).map(function (id) {
      const hit = Object.prototype.hasOwnProperty.call(LEGACY_WARRANTY_BY_ID, String(id))
        ? LEGACY_WARRANTY_BY_ID[String(id)] : null;
      return hit ? { kind: hit[0], name: hit[1] } : { kind: null, name: '' };
    });
  }

  function warrantyTable() {
    const cfg = (typeof window !== 'undefined') && window.NBD_ESTIMATE_CONFIG;
    return (cfg && cfg.WORKMANSHIP_WARRANTY) || WORKMANSHIP_WARRANTY_FALLBACK;
  }

  // Per-SQ is the one pricing model where Good/Better/Best changes the price
  // (V2's 545/595/660 per SQ). A template estimate re-saved from V2 in per-SQ
  // mode is a roofing quote with a real tier, whatever it started as.
  function isPerSqEstimate(est) {
    return !!est && (est.priceMode === 'per-sq' || est.prices != null);
  }

  function isJobTemplateEstimate(est) {
    return !!est && (est.builder === 'template'
      || (Array.isArray(est.sourceTemplates) && est.sourceTemplates.length > 0));
  }

  function hasRoofingSource(est) {
    return Array.isArray(est.sourceTemplates)
      && est.sourceTemplates.some(function (id) { return ROOFING_TEMPLATE_ID_RE.test(String(id)); });
  }

  /**
   * A builder estimate made only of flat-price lines (codes 'SVC …': the rep's
   * own words, one price each). Nothing in it says roof, and its tier is the
   * builder's silent default, so it gets no package name and no roofing
   * warranty sentence. Until 2026-12-26 such an estimate could not be saved.
   * Reads a saved doc (builder 'v2', rows) and the live builder estimate (lines).
   */
  function isFlatPriceOnly(est) {
    if (!est || isPerSqEstimate(est) || isJobTemplateEstimate(est)) return false;
    const saved = Array.isArray(est.rows);
    if (saved && est.builder !== 'v2') return false;
    const list = saved ? est.rows : est.lines;
    return Array.isArray(list) && list.length > 0
      && list.every(function (l) { return /^SVC /.test(String((l && l.code) || '')); });
  }

  /**
   * Does a Good/Better/Best tier apply to this saved estimate?
   * false → print nothing tier-related (no "Preferred", no "Better tier").
   * true for anything that is not a Job Template estimate, so every other
   * builder's output is untouched; true for null (nothing to suppress).
   */
  function tierApplies(est) {
    if (!est) return true;
    if (isPerSqEstimate(est)) return true;
    if (est.tierApplies === true) return true;
    if (est.tierApplies === false) return false;
    if (isJobTemplateEstimate(est)) return hasRoofingSource(est);
    return !isFlatPriceOnly(est);
  }

  function warrantyYears(kind, repairWarranty) {
    const entry = warrantyTable()[kind];
    if (!entry || entry.tierWording || entry.byPackage) return 0;
    if (entry.optIn && repairWarranty !== true) return 0;
    const y = Number(entry.years);
    return Number.isFinite(y) && y > 0 ? y : 0;
  }

  // One part's terms: { years, qual, terms }. qual/terms are '' for every
  // kind but a by-package one (siding): qual names the package, terms is the
  // transfer phrase. 0 years = this part carries no workmanship warranty.
  function warrantyTerms(kind, est) {
    const entry = warrantyTable()[kind];
    if (entry && entry.byPackage) {
      const t = entry.byPackage[warrantyPackageOf(est)];
      const y = t ? Number(t.years) : 0;
      if (!(Number.isFinite(y) && y > 0)) return { years: 0, qual: '', terms: '' };
      return { years: y, qual: ' (' + t.label + ' package)', terms: packageTerms(t) };
    }
    return { years: warrantyYears(kind, est.repairWarranty), qual: '', terms: '' };
  }

  // Another company's paper (2026-12-22): the years in the table are NBD's own
  // terms, and no setting lets another company enter its own by job type yet.
  // Its paper prints this sentence (tenant-rules.js uses the same one for
  // roofs) instead of a length NBD chose. The ticked repair box stays: the rep
  // who ticks it reads "1-year" on it.
  const COMPANY_TERMS_TEXT = 'Workmanship warranty terms are as stated in your written agreement.';
  function isOtherCompany() {
    return typeof window !== 'undefined' && window.NBDTenantRules?.isPlatformTenant() === false;
  }

  // NBD's Economy contracts and certificates wait on their wording (Joe, 2026-12-30): none is made for a quote on the
  // contractor's choice of shingle, or on no shingle maker at all. The estimate itself still goes out. A quote that
  // names its maker, a repair and another company's papers are untouched. → the reason, or ''.
  const ECONOMY_HOLD_TEXT = 'Economy contracts and certificates are on hold until their wording is approved. The estimate can still go out.';
  // Only a catalog code names the maker. Words don't: "protect the house for the duration" read as Owens Corning,
  // "remove existing GAF shingles" as GAF (Lincoln, 2026-12-31).
  const MAKER_SHINGLE = /^RFG (240|ARM|CAM2|GS|SL|BK|PRES|GM)-(GAF|TAMKO|OC|CT|ATL|MAL|IKO)\b/;
  const ANY_SHINGLE = /^RFG\s*(240|ARM|3T|CAM|GS\b|SL\b|BK\b|PRES|GM\b)/;
  const ROOF_LINE = /^(RFG|LAB|DSP|PRM|EMR|EQP|CUP|SPC|WAR) \S/;   // these speak of shingles and roofs as a matter of course
  const TRADE_LINE = /^(GTR|FSC|SFT|MAT|INT|LND|JT) \S|^SVC MEASURE-RPT$/;   // these don't: a roof written into one is a roof
  function economyPaperHold(est) {
    if (!est || isOtherCompany()) return '';
    const lines = [].concat(est.rows || [], est.lineItems || []).filter(Boolean).map((l) => [String(l.code || '').trim().toUpperCase(), [l.desc, l.name, l.description].join(' ')]);
    if (lines.some(([code, words]) => code === 'RFG 240-ARCH' || /shingles selected by the contractor/i.test(words))) return ECONOMY_HOLD_TEXT;
    // A Quick Quote made from a template keeps its package on its paper.
    // A gutter, siding or metal job from a template saves no package, so it is never held.
    if (!/^\s*economy\b/i.test(est.tier || est.selectedTier || est.tierName || est.quickQuote?.paper?.tier || '') || estimateWarranty(est)?.kind === 'repair') return '';
    // Economy goes out with every shingle named by its maker's code: no unnamed shingle, no line somebody typed.
    return lines.some(([code]) => MAKER_SHINGLE.test(code)) && lines.every(([code, words]) => MAKER_SHINGLE.test(code)
      || (!ANY_SHINGLE.test(code) && (ROOF_LINE.test(code) || (TRADE_LINE.test(code) && !/shingle|\bre-?roof|\broof\b/i.test(words))))) ? '' : ECONOMY_HOLD_TEXT;
  }

  function joinNames(names) {
    if (names.length <= 1) return names[0] || '';
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  /**
   * The workmanship warranty a saved estimate carries.
   *
   *   null — not a Job Template estimate (or per-SQ, or a pre-2026-09-25
   *          roofing one). The caller keeps its existing tier wording.
   *          Exception: a non-template REPAIR (workKind 'repair') gets
   *          { kind:'repair', years, text } like a repair template job, and
   *          one with only flat-price lines gets { kind:'custom', text:'' }.
   *   { kind:'roof', wordingTier, text:null } — roofing: print the caller's
   *          existing tier wording for `wordingTier`. A new roofing template
   *          estimate has no tier, so this is 'better', the value that flow
   *          always saved; the printed sentence is unchanged.
   *   { kind, wordingTier:'', years, text } — any other job type. `text` is
   *          the plain-text sentence to print ('' = no workmanship warranty:
   *          an unticked repair, an inspection). `years` is set when one
   *          duration covers the whole job, else null. Plain text: HTML
   *          renderers escape it.
   *   …plus `legacy: true` for a non-roofing template estimate saved before
   *          2026-09-25: its kinds come from LEGACY_WARRANTY_BY_ID, so a gutter
   *          system still gets its 5 years and a repair gets none (the box
   *          did not exist). Screens use the flag to say why there is none.
   *   Siding replacement (kind 'siding', 2026-10-15): years and transfer
   *          terms from est.warrantyPackage (standard 5 / preferred 10 /
   *          elite 20; missing or unknown = standard), e.g. "10-year
   *          workmanship warranty (Preferred package); transferable to one
   *          subsequent owner within 30 days of sale." Elite adds "; annual
   *          courtesy inspection included" (the same as roof Elite).
   *   Another company: COMPANY_TERMS_TEXT and years null for every kind but a
   *          ticked repair, never NBD's years.
   */
  function estimateWarranty(est) {
    if (!est || isPerSqEstimate(est)) return null;
    if (!isJobTemplateEstimate(est)) {
      // A REPAIR built outside Job Templates (2026-10-07, audit H4): the V2
      // repair presets, the V3 "Repair" choice and the rep's "This is repair
      // work" button save workKind 'repair' with no sourceTemplates, so this
      // returned null and every reader printed ROOFING's tier sentence — a
      // $500 shingle patch promised a "10-year … transferable … GAF System
      // Plus" warranty in the deal room. A repair carries the repair warranty:
      // 1 year only when the rep ticked it (repairWarranty === true), else
      // none. Any other non-template estimate keeps the caller's wording.
      if (est.workKind !== 'repair') {
        return isFlatPriceOnly(est) ? { kind: 'custom', wordingTier: '', years: null, text: '' } : null;
      }
      const ry = warrantyYears('repair', est.repairWarranty);
      return { kind: 'repair', wordingTier: '', years: ry || null, text: ry ? ry + '-year workmanship warranty.' : '' };
    }
    let kind = est.warrantyKind || null;
    let parts = est.warrantyParts;
    let legacy = false;
    if (!kind) {
      if (est.tierApplies !== undefined) return { kind: null, wordingTier: '', years: null, text: '' };
      if (hasRoofingSource(est)) return null;
      legacy = true;
      parts = legacyWarrantyParts(est);
      kind = (parts.length && parts.every(function (p) { return p.kind === parts[0].kind; }))
        ? parts[0].kind : (parts.length ? 'mixed' : null);
    }
    // One return shape; `legacy` only rides on the pre-2026-09-25 results.
    const result = function (years, text) {
      const r = { kind: kind, wordingTier: '', years: years, text: text };
      if (legacy) r.legacy = true;
      return r;
    };
    if (kind === 'roof') {
      const t = tierApplies(est) ? String(est.tier || est.selectedTier || '').toLowerCase() : '';
      return { kind: 'roof', wordingTier: t || 'better', years: null, text: null };
    }
    if (!(Array.isArray(parts) && parts.length)) parts = [{ name: '', kind: kind }];
    // Siding replacement prints its package's years and transfer terms
    // (2026-10-15); every other kind has empty qual/terms, so its sentence is
    // byte-for-byte what it was.
    const covered = [];
    const otherCo = isOtherCompany();
    let companyTerms = false;
    parts.forEach(function (p) {
      const t = warrantyTerms(p && p.kind, est);
      if (t.years > 0 && otherCo && p.kind !== 'repair') companyTerms = true;
      else if (t.years > 0) {
        covered.push({ name: String((p && p.name) || '').trim(), years: t.years, qual: t.qual, terms: t.terms,
          key: t.years + '|' + t.qual + '|' + t.terms });
      }
    });
    if (!covered.length) return result(null, companyTerms ? COMPANY_TERMS_TEXT : '');
    const tail = function (c) { return c.terms ? '; ' + c.terms + '.' : '.'; };
    const uniform = covered.every(function (c) { return c.key === covered[0].key; });
    if (uniform && covered.length === parts.length) {
      const c0 = covered[0];
      return result(c0.years, c0.years + '-year workmanship warranty' + c0.qual + tail(c0));
    }
    // Part of the job is warranted and part is not, or terms differ: name
    // each warranted part, so the sentence cannot be read as covering the rest.
    const byKey = {};
    const order = [];
    covered.forEach(function (c) {
      if (!byKey[c.key]) { byKey[c.key] = { c: c, names: [] }; order.push(c.key); }
      if (c.name) byKey[c.key].names.push(c.name);
    });
    const text = order.map(function (k) {
      const g = byKey[k];
      return g.c.years + '-year workmanship warranty' + g.c.qual + (g.names.length ? ' on ' + joinNames(g.names) : '') + tail(g.c);
    }).join(' ');
    return result(null, companyTerms ? text + ' ' + COMPANY_TERMS_TEXT : text);
  }

  // ── Signed price (review R6-2-2 / R6-2-5; Jo's rules, 2026-10-07) ────────
  // A signed estimate stays editable, but the SIGNED price is what every bill
  // charges (deposit + final drafts, invoices, the portal's amount, Stripe)
  // until the homeowner re-signs. When a signature lands, the server stamps
  // estimates/{id}.signedPrice (functions/signed-price.js; the field is
  // server-only in firestore.rules):
  //   { fields: <the priced fields below, as signed>, fingerprint, totalCents,
  //     source, sourceId, at }
  // Billing readers read signedView(est): the estimate with its priced fields
  // put back to what was signed. Everything else (the builder, the estimate
  // link, the contract for a re-sign) keeps reading the estimate as saved.
  // pricedFingerprint is the version of an estimate's price: a signed
  // estimate whose fingerprint moved has changes the homeowner never signed,
  // and a deal-room link carries the fingerprint it was issued at.
  // warrantyPackage (siding replacement, Jo 2026-10-15) prices nothing, but it
  // is a signed term like the roof tier: it locks at signing the same way
  // (signed copy, versioned, so a package changed after signing shows as an
  // unsigned change and the warranty certificate prints the signed package).
  // repairWarranty (the 1-year repair box) locks at signing the same way (Jo,
  // 2026-10-15: "lock at signing"). The snapshot always records it as a
  // boolean, so every stamp made from now on carries the key; only a ticked
  // box (true) is part of the version, so an unticked estimate keeps the
  // fingerprint it always had. A stamp WITHOUT the key was made before this
  // lock: that estimate is compared and viewed as it always was
  // (LEGACY_UNLOCKED below), so old signed paperwork does not change.
  const PRICED_FIELDS = [
    'grandTotal', 'total', 'amount', 'subtotal', 'tax', 'taxAmount', 'taxRate',
    'rows', 'lineItems', 'prices', 'priceMode', 'tier', 'selectedTier', 'tierName',
    'tierApplies', 'builder', 'sourceTemplates', 'materialMarkupPct', 'overhead',
    'profit', 'overheadPct', 'profitPct', 'minJobApplied', 'mode', 'jobMode',
    'claim', 'deposit', 'depositPlan', 'depositPctOverride', 'depositOverridePct',
    'warrantyPackage', 'repairWarranty', 'roofMin', 'deckIn', 'roofDetails', 'lineView',
  ];
  // Carried with the signed price, but not part of its version: the deposit
  // stamp is derived from the price (and carries display text), and the roof
  // details (valleys, pipe boot and drip edge color) price nothing: the crew
  // sheet and the material order read the ones that were signed. So does what
  // each line shows (lineView, estimate-line-view.js): a signed paper keeps it.
  const UNVERSIONED = { deposit: true, depositPlan: true, roofDetails: true, lineView: true };
  // Locked fields that a stamp made before their lock does not carry: for such
  // a stamp they stay as saved (signedView) and out of the comparison.
  const LEGACY_UNLOCKED = ['repairWarranty'];

  // Only the claim's money inputs are priced (the deposit rule's deductible +
  // ACV); its carrier / claim number are not, and stay as saved.
  function _claimMoney(c) {
    if (!c || typeof c !== 'object') return null;
    const n = function (v) { const x = Number(v); return (v == null || v === '' || !isFinite(x)) ? null : x; };
    return { deductible: n(c.deductible), acv: n(c.acv) };
  }

  // Canonical JSON: keys sorted, timestamps as millis, undefined dropped, so
  // the browser and the admin SDK hash the same document identically.
  function _canon(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v !== 'object') return v;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (Array.isArray(v)) return v.map(_canon);
    const out = {};
    Object.keys(v).sort().forEach(function (k) {
      if (v[k] !== undefined) out[k] = _canon(v[k]);
    });
    return out;
  }

  // cyrb53 — a small, dependency-free 53-bit string hash (browser + Node alike).
  function _hash53(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  /** The priced fields of an estimate, as they would be signed (present keys only). */
  function signedPriceSnapshot(est) {
    const out = {};
    if (!est || typeof est !== 'object') return out;
    PRICED_FIELDS.forEach(function (k) {
      if (est[k] === undefined) return;
      // No package (null: every non-siding estimate) is the same as none at
      // all, so an estimate signed before warrantyPackage existed and re-saved
      // since keeps its fingerprint and does not show an unsigned change. The same goes
      // for roofMin, deckIn, roofDetails and lineView.
      if (est[k] == null && /^(warranty|roof|deckIn$|lineV)/.test(k)) return;
      if (k === 'repairWarranty') return; // always recorded, below
      out[k] = (k === 'claim') ? _claimMoney(est[k]) : est[k];
    });
    out.repairWarranty = est.repairWarranty === true;
    return out;
  }

  /**
   * The version of an estimate's price — changes when any priced field does.
   * `omit` (internal): fields left out, for a stamp made before their lock.
   */
  function pricedFingerprint(est, omit) {
    const snap = signedPriceSnapshot(est);
    const versioned = {};
    Object.keys(snap).forEach(function (k) {
      if (UNVERSIONED[k] || (omit && omit.indexOf(k) !== -1)) return;
      // An unticked repair box is the same version as no box at all.
      if (k === 'repairWarranty' && snap[k] !== true) return;
      versioned[k] = snap[k];
    });
    return 'p1-' + _hash53(JSON.stringify(_canon(versioned)));
  }

  // The locked fields a signed copy does not carry (it predates their lock).
  function _legacyOmit(fields) {
    return LEGACY_UNLOCKED.filter(function (k) {
      return !(fields && Object.prototype.hasOwnProperty.call(fields, k));
    });
  }

  function _signed(est) {
    const sp = est && est.signedPrice;
    return (sp && typeof sp === 'object' && sp.fields && typeof sp.fields === 'object') ? sp : null;
  }

  /** Has this estimate been signed (a server-stamped signed price)? */
  function hasSignedPrice(est) { return !!_signed(est); }

  /**
   * The estimate as SIGNED: every priced field put back to the signed copy
   * (a field the signed copy did not have is removed, so a line list added
   * after signing cannot leak into a bill). No signed price → est unchanged.
   */
  function signedView(est) {
    const sp = _signed(est);
    if (!sp) return est;
    const out = Object.assign({}, est);
    PRICED_FIELDS.forEach(function (k) {
      if (k === 'claim') {
        if (sp.fields.claim && typeof sp.fields.claim === 'object') {
          // Only the figures the signed copy had. One still to come from the
          // insurer was null on it, and a null here put the figure entered since
          // back to blank: the invoice waited on it for good (2026-12-31).
          const was = sp.fields.claim, c = out.claim = Object.assign({}, (est.claim && typeof est.claim === 'object') ? est.claim : {});
          Object.keys(was).forEach(function (f) { if (was[f] != null) c[f] = was[f]; });
        }
        return;
      }
      if (Object.prototype.hasOwnProperty.call(sp.fields, k)) out[k] = sp.fields[k];
      else if (LEGACY_UNLOCKED.indexOf(k) !== -1) return; // signed before its lock: as saved
      else delete out[k];
    });
    return out;
  }

  /**
   * Signed, then re-priced: the saved estimate is not what the homeowner signed.
   * An insurer figure that was still to come when it was signed is left out: the
   * deductible or ACV arriving later is what the contract said would happen, not
   * a new price. One that was signed and is then changed still counts.
   */
  function hasUnsignedChanges(est) {
    const sp = _signed(est);
    if (!sp) return false;
    const omit = _legacyOmit(sp.fields);
    const was = _claimMoney(sp.fields.claim), now = _claimMoney(est.claim);
    if (was && now) Object.keys(was).forEach(function (k) { if (was[k] == null) now[k] = null; });
    return pricedFingerprint(now || !was ? Object.assign({}, est, { claim: was ? now : sp.fields.claim }) : est, omit) !== (sp.fingerprint || pricedFingerprint(sp.fields, omit));
  }

  /** The signed total in cents, or null when the estimate has no signed price. */
  function signedTotalCents(est) {
    const sp = _signed(est);
    if (!sp) return null;
    if (Number.isFinite(Number(sp.totalCents)) && Number(sp.totalCents) > 0) return Math.round(Number(sp.totalCents));
    const v = estimateValue(signedView(est));
    return v > 0 ? Math.round(v * 100) : null;
  }
  // ── end signed price ──

  // ── change orders on the bill (Joe, 2026-12-28) ──
  // A change order logged on the customer (leads.changeOrders, Catch up screen)
  // raised the job's value and showed on the statement, but no invoice billed
  // it. ONE rule for the invoice makers, the statement and the job packet.
  /**
   * Which logged change orders the job is billed for.
   *   lead = { changeOrders: [{ label, cents, at, signed? }], originalJobValue? }
   *   o    = { jobs, est?, takenCents? }
   *     jobs       = leads/{id}/jobs; anything but a list = could not be read
   *     est        = the estimate being billed (its signed view)
   *     takenCents = amounts already on this job's bills another way (insurance
   *                  supplements, a paid invoice the job's credits do not see)
   * → { bill: [{ label, cents }], cents, left: [{ label, cents, why }] }
   * Left off, never guessed:
   *   'unsigned' - not marked approved in writing (signed by both, or the customer's
   *                email or text, contract CO-1): it is not in effect yet;
   *   'jobs'     - change orders sit on the customer, so with two jobs (or the
   *                jobs unread) there is no telling whose it is;
   *   'price'    - the estimate's price already moved by that much since the
   *                job was sold (a price signed before the change order cannot
   *                hold it). $12.50 slack: a quote rounds to the nearest $25;
   *   'taken'    - the same amount is already billed on this job.
   */
  function changeOrderPlan(lead, o) {
    const l = lead || {};
    o = o || {};
    const out = { bill: [], cents: 0, left: [] };
    const list = (Array.isArray(l.changeOrders) ? l.changeOrders : []).filter(function (c) { return c && Math.round(Number(c.cents)); });
    if (!list.length) return out;
    const live = Array.isArray(o.jobs) ? o.jobs.filter(function (j) { return j && j.deleted !== true; }).length : 2;
    const est = o.est || null;
    const signedMs = est && hasSignedPrice(est) ? _ms((est.signedPrice && est.signedPrice.at) || est.signedAt) : 0;
    const orig = l.originalJobValue == null || l.originalJobValue === '' ? NaN : moneyValue(l.originalJobValue);
    const price = est ? Number(estimateValue(est)) : NaN;
    let moved = orig > 0 && price > 0 ? Math.round(price * 100) - Math.round(orig * 100) : 0;
    const taken = (Array.isArray(o.takenCents) ? o.takenCents : []).map(function (c) { return Math.round(Number(c) || 0); });
    list.forEach(function (c) {
      const cents = Math.round(Number(c.cents));
      const row = { label: String(c.label || 'Change').trim().slice(0, 80), cents: cents };
      const leave = function (why) { out.left.push(Object.assign(row, { why: why })); };
      if (c.signed !== true) return leave('unsigned');
      if (live > 1) return leave('jobs');
      const after = signedMs > 0 && _ms(c.at) > signedMs;
      if (!after && (moved < 0) === (cents < 0) && moved !== 0 && Math.abs(cents) <= Math.abs(moved) + 1250) {
        moved = Math.abs(cents) >= Math.abs(moved) ? 0 : moved - cents;
        return leave('price');
      }
      const i = taken.indexOf(cents);
      if (i !== -1) { taken.splice(i, 1); return leave('taken'); }
      out.bill.push(row);
      out.cents += cents;
    });
    return out;
  }
  function _ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : 0;
  }
  const CHANGE_ORDER_LEFT = {
    unsigned: 'it is not marked approved in writing',
    jobs: 'this customer has more than one job, so add it to the right one by hand',
    price: 'the estimate price already went up or down by that much',
    taken: 'the same amount is already billed on this job',
  };
  /** What the rep reads about the change orders on a bill ('' = none logged). Never printed for the customer. */
  function changeOrderNote(plan, o) {
    const p = plan || {};
    const out = (p.left || []).map(function (c) { return 'Change order "' + c.label + '" (' + usd(c.cents) + ') is not included: ' + CHANGE_ORDER_LEFT[c.why] + '.'; });
    if (o && o.taxed && (p.bill || []).length) out.push('Change orders are billed at the amount you typed, with no sales tax added.');
    return out.join(' ');
  }
  // ── end change orders ──

  const _api = {
    changeOrderPlan: changeOrderPlan,
    changeOrderNote: changeOrderNote,
    buildDocLineItems: buildDocLineItems,
    minRoofNote: minRoofNote,
    buildDisplayRows: buildDisplayRows,
    packageAddOns: packageAddOns,
    packageRows: packageRows,
    footingRows: footingRows,
    spreadCents: spreadCents,
    isFaceValueRow: isFaceValueRow,
    isHourlyUnit: isHourlyUnit,
    unitOfQty: unitOfQty,
    numFrom: numFrom,
    moneyValue: moneyValue,
    estimateValue: estimateValue,
    estimateName: estimateName,
    pickState, openPrices,
    isJunkEstimate: isJunkEstimate,
    partitionEstimates: partitionEstimates,
    JUNK_RULE_TEXT: JUNK_RULE_TEXT,
    tierApplies: tierApplies,
    estimateWarranty: estimateWarranty,
    economyPaperHold,
    WORKMANSHIP_WARRANTY_FALLBACK: WORKMANSHIP_WARRANTY_FALLBACK,
    WARRANTY_PACKAGES: WARRANTY_PACKAGES,
    warrantyPackageOf: warrantyPackageOf,
    ROOFING_TEMPLATE_ID_RE: ROOFING_TEMPLATE_ID_RE,
    LEGACY_WARRANTY_BY_ID: LEGACY_WARRANTY_BY_ID,
    PRICED_FIELDS: PRICED_FIELDS,
    signedPriceSnapshot: signedPriceSnapshot,
    pricedFingerprint: pricedFingerprint,
    hasSignedPrice: hasSignedPrice,
    signedView: signedView,
    hasUnsignedChanges: hasUnsignedChanges,
    signedTotalCents: signedTotalCents,
  };
  if (typeof window !== 'undefined') {
    window.NBDCustomerEstimateRows = _api;
  }
  // Node (unit tests) require() this file; expose the same API via CommonJS.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = _api;
  }
})();

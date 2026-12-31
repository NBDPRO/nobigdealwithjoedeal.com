/**
 * plain-scope.js: the plain-name insurance scope (J-092, 2026-12-28).
 *
 * The same estimate, written for the insurer: every line under the name the
 * building code and the trade use ("Roof underlayment", "Ice barrier at eaves",
 * "Valley lining"), its quantity, and one total. No product names, catalog codes
 * or line prices. The exact products stay on the estimate in NBD Pro.
 *
 * Rules it keeps:
 *  - Nothing is dropped. A line with no plain name prints the name it has.
 *  - A plain name never says less than the truth: impact-rated shingles say so,
 *    3-tab is never called laminated, real felt keeps its name.
 *  - The names never change a quantity or a price. An ice and water line is split
 *    into its eave and valley parts only when the two parts add up to that line.
 *  - Upgrades and a per-square package price are refused, as on the claim version.
 *
 * Fetched only where flag plainInsuranceScope is on (estimate-v2-ui.js), so a
 * switched-off feature adds nothing to the scripts every page boots with.
 * Exposes window.NBDPlainScope. functions/plain-scope.js is a byte-identical copy (the crew sheet PDF); there
 * `window` is the module's own exports, and functions/crew-sheet-pdf.js puts what this file reads on it.
 */
(function (window) {
  'use strict';

  // Shingles go by their kind, not their code, so a new shingle in the catalog is covered.
  const SHINGLES = {
    'shingles-arch':     'Laminated shingles',
    'shingles-impact':   'Laminated shingles, impact rated',
    'shingles-cool':     'Laminated shingles, reflective',
    'shingles-designer': 'Designer shingles',
  };
  const names = (name, codes) => codes.map((c) => [c, name]);
  const NAMES = new Map([].concat(
    names('Roof underlayment', ['RFG SYN', 'RFG SYN-P', 'RFG SYN-GAF-FB', 'RFG SYN-GAF-TP', 'RFG SYN-GAF-DA', 'RFG SYN-TAMKO', 'RFG SYN-TAMKO-PLUS']),
    names('Roof underlayment, high temperature', ['RFG SYN-HT']),
    names('Asphalt felt underlayment, 15 lb', ['RFG 15F']),
    names('Asphalt felt underlayment, 30 lb', ['RFG 30F']),
    names('Self-adhered underlayment, full deck', ['RFG IWS-FC', 'RFG IWS-TAMKO-FC']),
    names('Ice barrier at eaves', ['CUP IWS-E']),
    names('Starter course', ['RFG STRT', 'RFG STRT-PS', 'RFG STRT-GAF', 'RFG STRT-TAMKO']),
    names('Hip cap', ['RFG HIPC', 'RFG HIPC-PRE']),
    names('Drip edge', ['RFG DRPE-AL', 'RFG DRPE-ST', 'CUP DRPE']),
    names('Pipe jack flashing', ['RFG PIPE-STD']),
    names('Pipe jack flashing, lead', ['RFG PIPE-LD']),
    names('Kickout flashing', ['RFG KICK', 'CUP KICK']),
    names('Step flashing', ['RFG STPF-AL']),
    names('Step flashing, copper', ['RFG STPF-CU']),
    names('Counter flashing', ['RFG CNTR']),
    names('Chimney flashing', ['RFG CHIM-STD']),
    names('Headwall flashing', ['RFG HDWL']),
    names('Sidewall flashing', ['RFG SDWL']),
    names('Valley lining, metal', ['RFG VLY-W', 'RFG VLY-OPN']),
    names('Ridge vent', ['RFG RIDG-VNT', 'RFG RIDG-VNT-PL', 'RFG RIDG-VNT-PR']),
    names('Roof vent', ['RFG BOX-STD', 'RFG BOX-PRE', 'RFG VNT-FLOW']),
    names('Turbine vent', ['RFG VNT-ROTO', 'RFG TURB', 'RFG TURB14']),
    names('Intake vent, under the shingles', ['RFG SMT']),
    names('Roof decking, 7/16 in. OSB', ['RFG OSB716']),
    names('Roof decking, 1/2 in. OSB', ['RFG OSB12']),
    names('Roof decking, 5/8 in. OSB', ['RFG OSB58']),
    names('Roof decking, 1/2 in. plywood', ['RFG PLY12']),
    names('Roof decking, 5/8 in. plywood', ['RFG PLY58']),
    names('Roof decking, 3/4 in. plywood', ['RFG PLY34']),
    names('Roofing nails', ['RFG NAIL-C']),
    names('Roofing nails, ring shank', ['RFG NAIL-R', 'RFG NAIL-LUMA']),
    names('Cap nails for underlayment', ['RFG NAIL-CAP']),
    names('Plastic caps for ice barrier', ['RFG CAP-P']),
    names('Remove shingles and underlayment, 1 layer', ['LAB TO1']),
    names('Remove shingles and underlayment, 2 layers', ['LAB TO2']),
    names('Remove shingles and underlayment, 3 layers', ['LAB TO3']),
    names('Install ice barrier, labor', ['LAB INST-IWS']),
    names('Two-story charge', ['LAB ADR-2S']),
    names('Steep roof charge, 8/12 and up', ['LAB ADR-SS']),
    names('Steep roof charge, 12/12 and up', ['LAB ADR-VS']),
    names('Debris haul off', ['DSP 10YD', 'DSP 20YD', 'DSP 30YD', 'DSP 40YD', 'DSP HAUL'])
  ));
  // One line in the catalog, two places on the roof.
  const ICE_WATER = /^RFG (IWS|IWS-HT|IWS-GAF-WW|IWS-GAF-SG|IWS-TAMKO|RNB-MEM)$/;
  const OPENINGS = 'Ice barrier around pipes, chimneys and skylights';
  const RIDGE_CAP = /^RFG RIDG(-(ARC|PRE|IMP|GAF|GAF-TT|TAMKO|TAMKO-PL))?$/;

  // Printed under the total. Says nothing about the contract: not every contract lists products and colors
  // (fact and compliance check, 2026-12-28).
  const PRODUCTS_LINE = 'The exact product names and colors are available on request.';

  function _sub(line) {
    if (line.subcategory) return line.subcategory;
    const cat = window.NBD_XACT_CATALOG, item = cat && cat.byCode && cat.byCode[line.code];   // a reopened line carries only its code
    return (item && item.sub) || '';
  }

  function plainName(line) {
    const code = String((line && line.code) || '');
    return NAMES.get(code) || (/^RFG /.test(code) && SHINGLES[_sub(line)]) || String((line && line.name) || code || 'Item');
  }

  function _context(measurements) {
    const EL = window.EstimateLogic;
    return (EL && typeof EL.buildContext === 'function' && measurements) ? EL.buildContext(measurements) : null;
  }

  // The parts of an ice and water line, counted the way estimate-logic-engine.js
  // counts it: the eave rows and the openings (or a tenth of the roof for both,
  // when that is more) plus 3 ft up every valley. A typed
  // quantity, an estimate on the older count, or a roof not measured has no such
  // parts: one row, with no claim about where on the roof it goes.
  function _iceRows(line, ctx, tier) {
    const whole = [{ name: 'Ice barrier', quantity: line.quantity, unit: line.unit }];
    const qty = Number(line.quantity);
    if (!ctx || line.unit !== 'SQ' || line.qtyOverridden || ctx.qtyRules === 1 || !(ctx.eaveLf > 0)) return whole;
    const rows = ctx.eaveLf * 3 * ctx.iceCourses / 100, floor = ctx.sq * 0.10, valley = ctx.valleyLf * 3 / 100;
    const open = tier === 'economy' ? 0 : (ctx.iceOpenSf || 0) / 100, both = rows + open;
    if (Math.abs(Math.max(both, floor) + valley - qty) > 0.005) return whole;
    const out = [floor > both ? { name: 'Ice barrier at eaves and openings', quantity: floor * 100, unit: 'SF' } : { name: 'Ice barrier at eaves', quantity: rows * 100, unit: 'SF' }];
    if (open > 0 && both >= floor) out.push({ name: OPENINGS, quantity: open * 100, unit: 'SF' });
    if (ctx.valleyLf > 0) out.push({ name: 'Valley lining', quantity: ctx.valleyLf, unit: 'LF' });
    return out;
  }

  // Every line of the estimate as the insurer reads it, in the estimate's order.
  // `line` and `code` tie each row back to its line; neither is printed (build-scope.js reads them).
  function plainRows(estimate, measurements, state) {
    const EF = window.EstimateFinalization;
    const ctx = _context(measurements);
    const lines = ((estimate && estimate.lines) || []).filter((l) => l && !(EF && EF.isZeroLine && EF.isZeroLine(l)));
    const ownHipCap = lines.some((l) => /^RFG HIPC/.test(l.code || ''));
    const out = [];
    lines.forEach((line) => {
      const code = String(line.code || '');
      let rows;
      if (ICE_WATER.test(code)) rows = _iceRows(line, ctx, estimate.tier);
      else if (RIDGE_CAP.test(code)) {
        // The count takes in the hips unless they have a line of their own (or it is an older count).
        const hips = !!ctx && ctx.hipLf > 0 && ctx.qtyRules !== 1 && !ownHipCap;
        rows = [{ name: hips ? 'Hip and ridge cap' : 'Ridge cap', quantity: line.quantity, unit: line.unit }];
      } else rows = [{ name: plainName(line), quantity: line.quantity, unit: line.unit }];
      // Only the house's own state's code, and only on the part the section is about: the eaves.
      const r = line.codeRefs || {};
      const ref = EF && EF.fmtCodeRefs ? EF.fmtCodeRefs({ oh: r.oh, ky: r.ky }, state) : '';
      rows.forEach((row, i) => out.push(Object.assign(row, {
        category: line.category || 'other', line: line, code: code, codeRef: i === 0 ? ref : '', note: i === 0 ? (line.repNote || '') : '',
      })));
    });
    return out;
  }

  function format(estimate, meta) {
    meta = meta || {};
    const EF = window.EstimateFinalization, P = EF && EF.docParts;
    if (!P) throw new Error('The document engine is still loading. Try again in a moment.');
    if (!estimate || estimate.priceMode === 'per-sq') throw new Error('The plain scope lists the work by line, not a per-square package price. Price it by line item.');
    if ((estimate.lines || []).some((l) => l && l.upgrade === true)) throw new Error('The plain scope leaves upgrades out. Build it without them.');
    const total = Number(estimate.total);
    if (!(total > 0)) throw new Error('This estimate has no total yet.');

    const esc = EF.escapeHtml, b = P.resolveBrand(), acc = b.accent;
    const customer = meta.customer || {}, claim = meta.claim || {}, est = meta.estimate || {};
    const insurance = P.isInsuranceJob(estimate, meta);
    const J = window.NBDJurisdiction, S = window.NBDEstimateScope;
    const state = (J && J.stateFromAddress && J.stateFromAddress(customer.address)) || '';
    // The insurer's words for the rot repair items; the crew's sheet (build-scope.js) keeps its own.
    const rows = plainRows(EF.claimText ? EF.claimText(estimate, meta, true) : estimate, meta.measurements, state);
    const preparedBy = est.preparedBy || (b.isNbd ? 'Joe Deal — NBD' : b.seal);
    const field = (label, v) => `<div class="field"><label>${esc(label)}</label><div class="v">${esc(v || '—')}</div></div>`;
    const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? EF.fmtDate(d) : d);
    const qtyNote = S && S.itemizedQuantityNote ? S.itemizedQuantityNote({ squares: S.squaresFromMeasurements(meta.measurements),
      measured: S.isReportMeasured(meta.measurements), laborMeasured: insurance && S.laborOnMeasured(estimate.lines, meta.measurements), waste: (estimate.context && estimate.context.waste) || (meta.measurements && meta.measurements.waste) }) : '';
    const email = b.isNbd ? 'info@nobigdealwithjoedeal.com' : b.email, phone = b.isNbd ? '(859) 420-7382' : b.phone;

    const tables = P.categorySections(EF.groupByCategory(rows)).map((sec) => `
      <div class="cat-hdr">${esc(sec.label)}</div>
      <table>
        <thead><tr><th>Item</th><th class="num">Quantity</th></tr></thead>
        <tbody>${sec.lines.map((r) => `
          <tr>
            <td><strong>${esc(r.name)}</strong>${r.codeRef ? `<div class="code-refs">${esc(r.codeRef)}</div>` : ''}${r.note ? `<div class="reason">${esc(r.note)}</div>` : ''}</td>
            <td class="num">${EF.fmtQty(r.quantity, r.unit)} ${esc(r.unit || '')}</td>
          </tr>`).join('')}
        </tbody>
      </table>`).join('');

    const html = `<!DOCTYPE html>
<html class="nbd-est-doc"><head><meta charset="UTF-8">
<title>Scope of Work — ${esc(customer.name || b.seal)} — ${EF.fmtDate(est.date)}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${P.buildBaseCss(acc)}
    th.num { text-align:right; }
    .cat-hdr, tr { break-inside:avoid; }
    .cat-hdr { break-after:avoid; }
    .scope-note { font-size:12px; color:#4C4C4D; }
</style>
</head><body>
<div class="hdr">
  <div>
    <div class="brand">${P.brandHeaderHtml(b)}</div>
    <div class="sub">${esc(b.isNbd ? 'Roofing · Siding · Storm Restoration' : (b.tagline || 'Roofing · Siding · Storm Restoration'))}</div>
  </div>
  <div class="doc-hdr">
    <div class="doc-title">Scope of Work</div>
    <div class="doc-date">${EF.fmtDate(est.date)}</div>
    <div class="doc-date">Estimate #${esc(est.number || '')}</div>
  </div>
</div>
<h2>${insurance ? 'Claim Information' : 'Property &amp; Customer'}</h2>
<div class="field-grid">
  ${field(insurance ? 'Insured' : 'Customer', customer.name)}
  ${field('Property Address', customer.address)}
  ${insurance ? field('Carrier', claim.carrier) + field('Claim Number', claim.number) + field('Adjuster', claim.adjuster) + field('Date of Loss', day(claim.dateOfLoss)) : ''}
  ${field('Prepared By', preparedBy)}
</div>
<h2>Work and Quantities</h2>${qtyNote ? `
<p class="scope-note">${esc(qtyNote)}</p>` : ''}
${tables}
<table><tbody><tr class="grand-row"><td><strong>Total</strong></td><td class="num"><strong>${EF.fmtMoneyBig(total)}</strong></td></tr></tbody></table>
<p class="scope-note">${esc(PRODUCTS_LINE)}</p>
<div class="terms">This scope is dated ${EF.fmtDate(est.date)} and is ${P.validityText(est, 'valid for 30 days')}.</div>
${P.photoBlock(meta.photos, acc)}
<div class="footer">${esc([b.name, phone, email].filter(Boolean).join(' · '))}</div>
</body></html>`;

    return { format: 'plain-scope', title: 'Scope of Work', html: html, rows: rows, lineCount: rows.length, total: estimate.total };
  }

  window.NBDPlainScope = { plainName: plainName, plainRows: plainRows, format: format, PRODUCTS_LINE: PRODUCTS_LINE };
})(typeof window !== 'undefined' ? window : module.exports);

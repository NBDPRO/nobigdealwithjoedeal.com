/**
 * estimate-check.js: reads every estimate PDF before the rep sees it (J-104, 2026-12-29).
 *
 *   await NBDEstimateCheck.clear({ paper, html | text, rows, server, estimate, lines, rates, permitNeeded, pledge })
 *     -> true   open the PDF (nothing found, or the rep chose to open it anyway)
 *     -> false  the rep went back to fix it
 *
 * The rules are estimateFindings() in doc-send-checks.js, the module that already checks contracts. This file only
 * gathers the facts (which paper it is, whose company, that company's own saved rates, the estimate's lines) and
 * asks. It is a WARNING: it changes no price and no wording, and the rep can always go on.
 *
 * Callers: estimate-v2-ui.js finalize(), estimates.js exportEstimate(), document-generator.js generate() for the
 * proposal, customer-estimate-pdf.js checked() (the customer page's Export PDF). The company's own copies (Internal View, build
 * scope) are not checked: cost belongs on them.
 */
(function () {
  'use strict';

  // What each paper must carry, and what its own template cannot print yet. A `known` gap is the same on every
  // estimate and nothing a rep can fix, so it is said once in a small note and never asked about.
  // tests/estimate-pdf-check-2026-12-29.test.js prints each paper for real and fails when a gap is closed but
  // still listed here.
  const ALL = ['pledge', 'finalContract', 'entity', 'email'];
  const PAPERS = {
    // The PDF the server makes for the Customer Total copy and the Single Quote. Its legal name is in the
    // footer of every page (render-pdf.js), which is not in the page text read here, so it is not looked for.
    server:    { needs: ['pledge', 'finalContract', 'email'], known: ['permitWording'] },
    // The same two copies drawn in the browser when the server cannot make the PDF.
    quote:     { needs: ALL, known: ['finalContract', 'entity', 'permitWording'] },
    // The Itemized copy (an insurance scope on an insurance job). It carries no package warranty line.
    itemized:  { needs: ['finalContract', 'entity', 'email'], known: ['finalContract', 'entity', 'permitWording', 'roofSize'] },
    // The claim version and the plain scope: nothing to sign.
    scope:     { needs: ['entity', 'email'], known: ['entity', 'permitWording', 'roofSize'] },
    // Export PDF on the customer page.
    customer:  { needs: ALL, known: ['pledge'] },
    // The classic builder's Export PDF. Its footer names the legal entity.
    classic:   { needs: ALL, known: ['pledge', 'finalContract', 'email'] },
    // The Proposal document. Signing it is the contract, so "sign the final contract" does not belong on it.
    proposal:  { needs: ['pledge', 'entity', 'email'], known: [] },
  };
  const NOTE = { pledge: 'the warranty sentence', finalContract: 'the final contract sentence', entity: 'the company legal name',
    email: 'the company email', permitWording: 'a permit sentence that follows the permit answer', roofSize: 'the roof size behind the minimum price' };
  const TIER = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
  const MOST = 8;           // more than this is one problem repeated; say how many more
  const noted = {};         // known gaps already said on this page load, by paper

  const toast = (msg, kind) => { if (typeof window.showToast === 'function') window.showToast(msg, kind); };
  const cents = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));

  function linesOf(est) {
    const e = est || {};
    const src = [].concat(e.lines || [], e.rows || [], e.lineItems || []).filter(Boolean);
    const mk = Number(e.materialMarkupPct);
    return src.map((l) => {
      const mat = Number(l.materialTotal) || 0, lab = Number(l.laborTotal) || 0, cost = mat + lab;
      const price = l.retailTotal != null ? l.retailTotal
        : (cost > 0 ? (Number.isFinite(mk) ? mat * (1 + mk) + lab : null) : (l.total != null ? l.total : l.lineTotal));
      return { name: String(l.name || l.desc || l.description || ''), costCents: cost > 0 ? cents(cost) : null, priceCents: cents(price) };
    }).filter((l) => l.name);
  }

  // The rate each package was priced at against the rate this company saved. Never a number from the code.
  // `used` = { good: 500, ... }; `add` = a raise the rep put on this one estimate on purpose (the price floor).
  function ratesOf(used, add) {
    if (!used) return null;
    const p = window._companyProfile, saved = (p && p.pricing && p.pricing.tierRates) || {};
    const TR = window.NBDTenantRules;
    return {
      loaded: window._companyProfileLoaded === true,
      rows: Object.keys(used).map((t) => ({
        label: (TR && typeof TR.labelOverride === 'function' && TR.labelOverride(t)) || TIER[t] || t,
        used: used[t] == null ? null : Number(used[t]) - (Number(add && add[t]) || 0),
        saved: saved[t],
      })),
    };
  }

  function factsOf(o) {
    // The server's PDF is not the on-screen copy. When an older server sends back no text, read the on-screen
    // copy for its lines and words, and do not judge it for sentences only the PDF prints.
    const srv = o.paper === 'server' ? (o.server && typeof o.server.text === 'string' ? o.server : null) : null;
    const blind = o.paper === 'server' && !srv;
    const P = PAPERS[o.paper] || { needs: [], known: [] };
    const est = o.estimate || {};
    const brand = (typeof window._brand === 'function' && window._brand()) || {};
    const nbd = typeof window._isNbdPlatformTenant === 'function' && window._isNbdPlatformTenant() === true;
    const R = window.NBDCustomerEstimateRows;
    // The warranty sentence is NBD's, for a roof package. A repair or a gutter job prints its own, or none.
    const job = R && typeof R.estimateWarranty === 'function' ? R.estimateWarranty(est) : null;
    const pledge = nbd && (o.pledge != null ? o.pledge : !(job && typeof job.text === 'string'));
    const wants = (k) => !blind && P.needs.indexOf(k) !== -1;
    const rateMap = o.rates || (est.priceMode === 'per-sq' && est.perSqTiers
      ? Object.keys(est.perSqTiers).reduce((m, t) => { const r = est.perSqTiers[t]; if (r && r.rate != null) m[t] = r.rate; return m; }, {}) : null);
    return {
      html: srv ? null : o.html, text: srv ? srv.text : o.text, rows: srv ? srv.rows : o.rows,
      lines: o.lines || linesOf(est),
      needs: {
        pledge: wants('pledge') && pledge,
        finalContract: wants('finalContract'),
        entity: wants('entity') ? String(brand.entityName || '') : '',
        email: wants('email') ? String((brand.contact && brand.contact.email) || '') : '',
      },
      rates: ratesOf(rateMap, o.rateAdd),
      permitNeeded: typeof o.permitNeeded === 'boolean' ? o.permitNeeded : (typeof est.permitNeeded === 'boolean' ? est.permitNeeded : null),
      roofMin: est.roofMin || null,
      known: P.known,
    };
  }

  function question(list) {
    const shown = list.slice(0, MOST).map((f, i) => (i + 1) + '. ' + f.message);
    if (list.length > MOST) shown.push('And ' + (list.length - MOST) + ' more.');
    return (list.length === 1 ? 'One thing to check on this estimate:' : list.length + ' things to check on this estimate:')
      + '\n\n' + shown.join('\n\n');
  }

  async function clear(o) {
    let found;
    try {
      if (!(window.NBDDocSendChecks && window.NBDDocSendChecks.estimateFindings) && window.ScriptLoader) {
        await window.ScriptLoader.load('/pro/js/doc-send-checks.js?v=11');
      }
      found = window.NBDDocSendChecks.estimateFindings(factsOf(o));
    } catch (e) {
      // A check that cannot run never stops a quote, and never passes for a clean one.
      console.warn('[estimate-check] did not run:', e && e.message);
      toast('This estimate was not checked. Read it through before it goes out.', 'warning');
      return true;
    }
    const notes = found.filter((f) => f.note), ask = found.filter((f) => !f.note);
    const fresh = notes.filter((n) => !noted[o.paper + n.code]);
    if (fresh.length) {
      fresh.forEach((n) => { noted[o.paper + n.code] = true; });
      toast('This type of PDF does not have ' + fresh.map((n) => NOTE[n.code]).join(', ') + ' yet.', 'info');
    }
    if (!ask.length) return true;
    // Without the app's own dialog there is only the browser's OK and Cancel, so say what each one does.
    const put = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m + '\n\nOK opens it anyway. Cancel goes back so you can fix it.')));
    return !!(await put(question(ask), { confirmText: 'Open it anyway', cancelText: 'Go back and fix it' }));
  }

  window.NBDEstimateCheck = { clear, factsOf, PAPERS };
})();

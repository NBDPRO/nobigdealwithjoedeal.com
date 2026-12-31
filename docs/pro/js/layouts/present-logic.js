/**
 * layouts/present-logic.js — what a homeowner may see on the Kitchen-Table
 * Presentation layout (L17, J-078; spec §6.9 of the all-layouts audit).
 *
 * THE ONE RULE: the homeowner's screen is drawn from homeownerView() and from
 * nothing else. That object is built field by field from a short list, never by
 * copying an estimate, a customer or a photo and taking things off. A saved
 * estimate carries what the job costs, the markup, the margin and the rep's
 * notes; none of them has a way in, and a field added to an estimate next year
 * has no way in either. tests/layout-present-2026-12-27.test.js fills every
 * other field with a marker and looks for it in the view and in the page.
 *
 * Prices, packages, warranty sentences, deposits and line names come from the
 * places the homeowner's own estimate page reads (close-board.js
 * homeownerCards, accepted-tier-chip.js, deposit-rule.js,
 * customer-estimate-rows.js), so this screen and that page say the same thing.
 * No monthly payment is ever shown (Reg Z; Joe, 2026-12-02).
 *
 * Pure: every dependency is passed in. window.NBDPresentLogic; require()-able.
 */
(function (root) {
  'use strict';

  var MAX_SCOPE = 15, MAX_PHOTOS = 6, MAX_ADDONS = 4;
  // The parts a package swaps (shingle, underlayment, ice and water, starter, ridge cap).
  var PART = /^RFG (240|SYN|IWS|STRT|RIDG)\b/;
  // Added by the paperwork to make the lines add up. Not work.
  var FOOTING = { TAX: 1, ADJ: 1 };
  // A line name that talks about money or our side of the job is left off.
  var INSIDE = /\$|\b(cost|costs|margin|markup|mark-up|profit|overhead|o&p|commission|wholesale|internal)\b/i;

  function str(v, n) { var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; }
  function cents(v) { var n = Math.round(Number(v) * 100); return n > 0 && isFinite(n) ? n : 0; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(c) { return '$' + (c / 100).toLocaleString('en-US', c % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }); }
  function tierOf(est) { return String((est && (est.selectedTier || est.tier)) || '').toLowerCase(); }
  function isInsurance(est) { return est.mode === 'insurance' || est.jobMode === 'insurance'; }
  // Work with one price: a repair, or a template with no packages.
  function onePrice(est) { return est.workKind === 'repair' || est.tierApplies === false; }

  /** Why this estimate can't be presented: 'deleted' | 'signed' | 'no-price', or '' when it can. d.CER: NBDCustomerEstimateRows. */
  function blocked(est, d) {
    if (!est || !est.id || est.deleted === true) return 'deleted';
    var CER = d && d.CER, st = String(est.status || '').toLowerCase(), sg = String(est.signatureStatus || '').toLowerCase();
    if (est.acceptedTier || est.signedAt || st === 'signed' || st === 'accepted' || st === 'approved' || sg === 'signed' || sg === 'completed' || (CER && CER.hasSignedPrice && CER.hasSignedPrice(est))) return 'signed';
    return Object.keys(prices(est, d)).length ? '' : 'no-price';
  }

  /** { tier: dollars }: the packages the homeowner's link would offer. d.AT: NBDAcceptedTier. */
  function prices(est, d) {
    var out = {}, own = tierOf(est) || 'good', total = Number(est.grandTotal != null ? est.grandTotal : est.total);
    function mine() { var o = {}; if (total > 0) o[own] = total; return o; }
    if (isInsurance(est) || onePrice(est)) return mine();
    if (est.prices && typeof est.prices === 'object') {
      Object.keys(est.prices).forEach(function (t) { if (Number(est.prices[t]) > 0) out[t] = Number(est.prices[t]); });
      return Object.keys(out).length ? out : mine();
    }
    var AT = d && d.AT, o = AT && AT.offerableTierPrices ? AT.offerableTierPrices(est) : null;
    if (!o || !Object.keys(o).length) return mine();
    // Packages that all cost the same are not a choice.
    var seen = {}; Object.keys(o).forEach(function (t) { seen[cents(o[t])] = 1; });
    return Object.keys(o).length > 1 && Object.keys(seen).length === 1 ? mine() : o;
  }

  /** Whose shingle the job's own rows hold ('gaf' | 'tamko' | 'other' | null = no shingle). d.RS: NBDRoofSystems. */
  function roofMaker(est, d) {
    var RS = d && d.RS, rows = est.rows || [];
    if (!RS || !RS.shingleOf) return 'other';        // not known: no maker's warranty is named
    var own = RS.shingleOf(rows), t = tierOf(est);
    if (!own) return null;
    var other = t === 'economy' ? (est.roofBrand || 'gaf') : t === 'beyond' ? (est.roofBrand || 'tamko') : null;
    return other || (RS.makerOf && RS.makerOf(own)) || 'other';
  }

  /** Line NAMES for one package: no quantity, no rate, no price. */
  function scopeFor(est, tier, d) {
    var CER = d && d.CER, AT = d && d.AT, own = tierOf(est), rows, swap = false;
    if (est.prices || est.priceMode === 'per-sq') { rows = est.rows; swap = !!tier && tier !== own; }
    else {
      var b = tier && tier !== own && AT && AT.tierBuild ? AT.tierBuild(est, tier) : null;
      var src = b ? Object.assign({}, est, { rows: b.rows }) : est;
      rows = CER && CER.buildDisplayRows && Array.isArray(src.rows) ? CER.buildDisplayRows(src) : src.rows;
      if (!Array.isArray(rows) || !rows.length) rows = src.lineItems;
    }
    var out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || FOOTING[r.code] || (swap && PART.test(String(r.code || '')))) return;
      var n = str(r.desc || r.description || r.name, 80);
      if (n && !INSIDE.test(n) && out.indexOf(n) === -1 && out.length < MAX_SCOPE) out.push(n);
    });
    return out;
  }

  /** An address the browser may load a picture from. */
  function picture(p) {
    var u = String((p && ((p.urls && (p.urls.med || p.urls.full)) || p.url)) || '');
    return /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/|blob:|\/(?!\/))/.test(u) && !/["'<>\s]/.test(u) ? u : '';
  }
  /** This customer's own photos, the ones the rep left on. Never a caption, a note or a file name. */
  function photosFor(list, leadId, off, d) {
    var DP = d && d.DP, mine = (Array.isArray(list) ? list : []).filter(function (p) { return p && p.id && leadId && String(p.leadId) === String(leadId) && p.deleted !== true && p.internal !== true && picture(p); });
    var pick = DP && DP.candidates ? DP.candidates(mine, { max: MAX_PHOTOS }) : mine.slice(0, MAX_PHOTOS);
    return pick.map(function (p) {
      var ph = String(p.phase || '').toLowerCase();
      return { id: String(p.id), src: picture(p), label: ph === 'before' ? 'Before' : ph === 'after' ? 'After' : '', on: !(off && off[p.id]) };
    });
  }

  /**
   * The signing page already made for this estimate: { state: 'ready' | 'none' | 'old', url }.
   * This screen never makes one: the estimate's own Send step does, after its
   * price checks. 'old' = its packages or prices are not the ones on this screen, or it ran out.
   */
  function signing(deal, pr, now) {
    if (!deal || !deal.acceptUrl) return { state: 'none', url: '' };
    var ok = /^https:\/\/[a-z0-9.-]+\/deal\/[A-Za-z0-9_-]{8,}$/i.test(String(deal.acceptUrl));
    var until = Date.parse(deal.expiresAt || ''), same = Object.keys(pr).every(function (t) { return cents(deal.tiers && deal.tiers[t] && deal.tiers[t].price) === cents(pr[t]); }) &&
      Object.keys(deal.tiers || {}).every(function (t) { return !(deal.tiers[t] && Number(deal.tiers[t].price) > 0) || Object.prototype.hasOwnProperty.call(pr, t); });
    return ok && same && !(until && until < now) ? { state: 'ready', url: String(deal.acceptUrl) } : { state: 'old', url: '' };
  }

  /**
   * The add-ons frozen on this signing page when its link was made (close-board.js
   * getDealAcceptLink), never the ones picked since: the page would not have those.
   */
  function linkedAddOns(deal) {
    var l = deal && deal.linkedAddOns;
    return l && l.acceptUrl && l.acceptUrl === deal.acceptUrl && Array.isArray(l.items) ? l.items : null;
  }
  /** An insurance job, whichever record says so. Its page offers no add-ons. */
  function insured(est, lead, deal) {
    return isInsurance(est) || est.insurance === true || !!(deal && deal.insuranceClaim === true) ||
      String(lead.jobType || '').toLowerCase() === 'insurance' || !!(lead.claimNumber || lead.insCarrier || lead.insuranceCarrier);
  }
  /** Lincoln's wording for this screen (2026-12-27). The signing page and contracts keep theirs. */
  function plain(t) {
    return String(t || '').replace(/GAF System Plus warranty included(?! when)/, '$& when the job meets GAF\'s requirements')
      .replace(/TAMKO Shield enhanced system warranty included(?! when)/, '$& when the job meets TAMKO\'s requirements')
      .replace(/\bannual courtesy inspection\b/gi, 'annual courtesy Roof Check')
      .replace('the only shingle with a manufacturer hail warranty.', 'TAMKO describes it as the only asphalt shingle system backed by a hail warranty.');
  }

  /** White or near-black words on a colour, whichever reads better. */
  function inkOn(hex) {
    var v = [1, 3, 5].map(function (i) { var n = parseInt(hex.slice(i, i + 2), 16) / 255; return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4); });
    return 1.05 / (0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] + 0.05) >= 4.5 ? '#ffffff' : '#1a1612';
  }
  // The brand's own logo has white letters, for a dark page. This page is light, so it takes the navy one.
  var DARK_LOGO = /^(https:\/\/nobigdealwithjoedeal\.com\/assets\/images\/nbd-logo)\.png(?:\?.*)?$/;
  function company(b, phone) {
    var x = b || {}, c = x.colors || {}, nm = str(x.legalName || x.displayName, 80), ac = /^#[0-9a-f]{6}$/i.test(c.accent || '') ? c.accent : '#BD5728';
    return { name: nm, logo: /^https:\/\/[^"'<>\s]+$/.test(String(x.logoUrl || '')) ? String(x.logoUrl).replace(DARK_LOGO, '$1-light-bg.png') : '', accent: ac, ink: inkOn(ac), phone: str(phone, 24) };
  }

  /**
   * Everything the homeowner's screen may show. Built, never copied.
   * x: { est, lead, photos, off, deal, brand, phone, rep, now }
   * d: { CB, AT, CER, DR, RS, DP } — CB.homeownerCards is required (null without it).
   */
  function homeownerView(x, d) {
    var est = x.est, lead = x.lead || {}, CB = d && d.CB;
    if (!est || blocked(est, d) || !CB || !CB.homeownerCards) return null;
    var pr = prices(est, d), jt = {};
    ['builder', 'workKind', 'priceMode', 'sourceTemplates', 'tierApplies', 'warrantyKind', 'warrantyParts', 'repairWarranty', 'warrantyPackage', 'workmanshipYears', 'workmanshipText'].forEach(function (k) { if (est[k] != null) jt[k] = est[k]; });
    var cards = CB.homeownerCards({ prices: pr, jobType: jt, roofMaker: roofMaker(est, d) }), single = cards.length === 1 && onePrice(est);
    if (!cards.length) return null;
    var place = str(est.addr || est.address || lead.address, 120);
    cards = cards.map(function (c) {
      var total = cents(c.price), p = null;
      if (d.DR && d.DR.fromEstimate) { try { p = d.DR.fromEstimate(est, { totalCents: total, lead: lead, address: place }); } catch (e) { p = null; } }
      var next = p && p.ohio && p.ohio.reduced && p.ohio.milestoneCents > 0 ? 'Then ' + d.DR.fmtCents(p.ohio.milestoneCents) + ' when your materials are delivered or work begins' : '';
      return {
        id: String(c.tier), label: single ? 'Your Project' : str(c.label, 40), cents: total,
        text: single ? 'Full scope as reviewed with your estimator.' : str(plain(c.text), 240), warranty: str(plain(c.warranty), 600), scope: scopeFor(est, c.tier, d),
        pay: p ? { label: str(p.label, 80), value: str(p.valueText, 160), next: str(next, 160), terms: str(p.terms, 400) } : null,
      };
    });
    var own = tierOf(est), who = str([lead.firstName, lead.lastName].filter(Boolean).join(' ') || est.owner, 80), add = linkedAddOns(x.deal), sg = signing(x.deal, pr, x.now || Date.now());
    return {
      company: company(x.brand, x.phone), rep: /@/.test(String(x.rep || '')) ? '' : str(x.rep, 60), who: who, place: place,
      cards: cards, pick: cards.some(function (c) { return c.id === own; }) ? own : cards[0].id,
      photos: photosFor(x.photos, est.leadId, x.off, d).filter(function (p) { return p.on; }).map(function (p) { return { id: p.id, src: p.src, label: p.label }; }),
      addOns: sg.state === 'ready' && !insured(est, lead, x.deal) && add ? add.slice(0, MAX_ADDONS).map(function (a) { return { name: str(a && a.name, 80), cents: Math.round(Number(a && a.cents)) || 0 }; }).filter(function (a) { return a.name && a.cents > 0 && !INSIDE.test(a.name); }) : [],
      sign: sg.url,
    };
  }

  /** Estimates that match what the rep typed, newest first. Nothing at all until two letters are in. */
  function search(q, estimates, leads, d) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean), by = {};
    if (words.join('').length < 2) return [];
    (leads || []).forEach(function (l) { if (l && l.id) by[l.id] = l; });
    return (estimates || []).filter(function (e) {
      if (blocked(e, d)) return false;
      var l = by[e.leadId] || {}, hay = [l.firstName, l.lastName, l.address, e.owner, e.addr, e.address].join(' ').toLowerCase();
      return l.deleted !== true && words.every(function (w) { return hay.indexOf(w) !== -1; });
    }).slice(0, 8);
  }

  // ── the homeowner's page, from the view and nothing else ─────────────
  function cardHtml(c, on, many) {
    var inner = '<span class="pz-tier">' + esc(c.label) + '</span><span class="pz-price">' + money(c.cents) + '</span>' + (c.text ? '<span class="pz-text">' + esc(c.text) + '</span>' : '') +
      (c.warranty ? '<span class="pz-war">' + esc(c.warranty) + '</span>' : '') + (many ? '<span class="pz-pick" aria-hidden="true">' + (on ? '✓ Selected' : 'Tap to select') + '</span>' : '');
    return many ? '<button type="button" class="pz-card' + (on ? ' is-on' : '') + '" role="radio" aria-checked="' + on + '" data-pz="pick" data-id="' + esc(c.id) + '">' + inner + '</button>' : '<div class="pz-card is-on">' + inner + '</div>';
  }
  function brandHtml(co) { return '<div class="pz-brand">' + (co.logo ? '<img src="' + esc(co.logo) + '" alt="' + esc(co.name) + '">' : esc(co.name)) + '</div>'; }
  function exitHtml() { return '<button type="button" class="pz-exit" data-pz="exit" aria-describedby="pzHold">Exit</button><span class="pz-hold" id="pzHold">Press and hold to exit</span>'; }
  /** v: homeownerView(). ui: { pick, ask, big (a photo id) } */
  function showHtml(v, ui) {
    var u = ui || {}, many = v.cards.length > 1, c = v.cards.filter(function (x) { return x.id === u.pick; })[0] || v.cards.filter(function (x) { return x.id === v.pick; })[0], big = u.big && v.photos.filter(function (p) { return p.id === u.big; })[0];
    function sec(id, title, body) { return body ? '<div class="pz-sec pz-' + id + '" role="region" aria-label="' + esc(title) + '"><h2 class="pz-h">' + esc(title) + '</h2>' + body + '</div>' : ''; }
    var asks = v.rep || v.company.name;
    return '<div class="pz-show"><div class="pz-top">' + brandHtml(v.company) + '<div class="pz-out">' + exitHtml() + '</div></div>' +
      '<h1 class="pz-who">' + esc(v.who || 'Your estimate') + '</h1>' + (v.place ? '<p class="pz-place">' + esc(v.place) + '</p>' : '') +
      sec('photos', 'Your home', v.photos.length ? '<div class="pz-strip">' + v.photos.map(function (p, i) { return '<button type="button" class="pz-photo" data-pz="big" data-id="' + esc(p.id) + '" aria-label="Photo ' + (i + 1) + ', make it bigger"><img src="' + esc(p.src) + '" alt="">' + (p.label ? '<span>' + esc(p.label) + '</span>' : '') + '</button>'; }).join('') + '</div>' : '') +
      sec('cards', many ? 'Choose your package' : 'Your price', '<div class="pz-deck"' + (many ? ' role="radiogroup" aria-label="Packages"' : '') + ' data-n="' + v.cards.length + '">' + v.cards.map(function (x) { return cardHtml(x, x === c, many); }).join('') + '</div>') +
      '<div class="pz-two">' + sec('scope', 'What\'s included', c.scope.length ? '<ul class="pz-list">' + c.scope.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="pz-side">' + sec('add', 'Optional add-ons', v.addOns.length ? '<ul class="pz-adds">' + v.addOns.map(function (a) { return '<li><span>' + esc(a.name) + '</span><b>+' + money(a.cents) + '</b></li>'; }).join('') + '</ul><p class="pz-fine">Choose any available add-ons on the signing page before you sign. Add-on prices are before sales tax and are not in the total below. The signing page shows which add-ons are available for your package, what they exclude, and your final total.</p>' : '') +
      sec('pay', 'Payment', c.pay ? '<p class="pz-due"><span>' + esc(c.pay.label) + '</span><b>' + esc(c.pay.value) + '</b></p>' + (c.pay.next ? '<p class="pz-fine">' + esc(c.pay.next) + '</p>' : '') + (c.pay.terms ? '<p class="pz-fine">' + esc(c.pay.terms) + '</p>' : '') : '') + '</div></div>' +
      (u.ask ? '<div class="pz-ask" role="status"><p>' + (v.company.phone ? 'Questions? Ask now, or call or text ' + esc(asks || 'us') + ': <b>' + esc(v.company.phone) + '</b>' : 'Questions? Ask now.') + '</p><button type="button" class="pz-btn" data-pz="ask">Close</button></div>' : '') +
      '<div class="pz-bar"><p class="pz-sum" role="status"><span>' + esc(c.label) + '</span><b>' + money(c.cents) + '</b></p><div class="pz-acts"><button type="button" class="pz-btn" data-pz="ask" aria-expanded="' + !!u.ask + '">Ask a question</button>' +
      (v.sign ? '<a class="pz-btn pz-go" data-pz-sign href="' + esc(v.sign) + '" target="_blank" rel="noopener noreferrer">Review and sign</a>' : '') + '</div></div>' +
      (big ? '<div class="pz-big" role="dialog" aria-modal="true" aria-label="Photo"><img src="' + esc(big.src) + '" alt=""><button type="button" class="pz-btn" data-pz="small">Close photo</button></div>' : '') + '</div>';
  }
  /** What shows while the page loads, and when it can't: the same calm screen, naming nobody. */
  function waitHtml(co, stuck) {
    return '<div class="pz-show pz-wait"><div class="pz-top">' + brandHtml(co || { name: '', logo: '' }) + '<div class="pz-out">' + exitHtml() + '</div></div><p class="pz-moment" role="status">' + (stuck ? 'This page hasn\'t loaded yet. We\'ll be right with you.' : 'One moment…') + '</p></div>';
  }

  var api = { blocked: blocked, prices: prices, roofMaker: roofMaker, scopeFor: scopeFor, photosFor: photosFor, signing: signing, company: company, homeownerView: homeownerView, search: search, showHtml: showHtml, waitHtml: waitHtml, brandHtml: brandHtml, money: money, esc: esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDPresentLogic = api;
})(typeof window !== 'undefined' ? window : null);

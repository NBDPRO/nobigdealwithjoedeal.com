/**
 * quick-proposal.js — Quick Proposal: from "what's wrong" to the real job
 * template proposal on the phone, then in the customer's email (2026-12-26, J-075).
 * documentation/projects/QUICK-PROPOSAL-2026-12-26.md
 *
 * Three screens: pick the jobs (quick-proposal-logic.js finds them), the
 * customer, the proposal. It owns no price, no document and no email:
 *   prices and paper rows  JobTemplatesUI.quickPaper (job-templates-ui.js)
 *   the document           NBDQuickQuote.renderHtml with quickQuote.paper, the
 *                          same page the server turns into the PDF
 *   save, PDF, email       estimates/{id} type quick_quote + POST /quickQuote
 *   new customer           window._saveLead (its duplicate check included)
 *
 * Nothing is sent until "Email to ..." is pressed, and the server sends only to
 * the address on the customer's own record. Ships dark behind the
 * `quickProposal` flag (dark-features.js): off = no button, and this file is
 * never fetched. CSP: external file, one delegated listener, every value escaped.
 */
(function () {
  'use strict';
  if (window.openQuickProposal) return;

  var L = window.NBDQuickProposal, QQ = null;
  var FLAG = 'quickProposal';
  var FUNCTIONS_BASE = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname || '')
    ? 'http://127.0.0.1:5001/nobigdeal-pro/us-central1'
    : 'https://us-central1-nobigdeal-pro.cloudfunctions.net';
  var S = null, root = null, timer = null, prices = {};

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(cents) { return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }); }
  function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
  function okEmail(v) { return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/.test(String(v || '').trim()); }
  function digits(v) { return String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); }
  function tenantKey() { var c = window._userClaims || {}, u = window._user; return c.companyId || (u && u.uid) || ''; }
  function tpl(id) { return window.JobTemplates.get(id); }

  var PERMIT_ASK = 'Does this job\'s town need a permit?';
  function blank() {
    return { step: 'jobs', text: '', filter: -1, hand: false, on: [], answers: {}, permit: null, pay: 'cash', biz: false, scroll: 0,
      cust: { id: '', name: '', phone: '', email: '', address: '' }, err: '', quote: null, html: '', saved: null, key: '', estId: '', sent: null,
      at: Date.now(), shownAt: 0, taps: 0 };
  }

  // ── jobs and prices ─────────────────────────────────────────────────────
  function shopSettings() { try { return window.EstimateBuilderV2.loadSettings() || {}; } catch (e) { return {}; } }
  // The company's own per-foot gutter price, only when Settings has one. The
  // engine's built-in fallback is not the company's price.
  function gutterPerFoot(key) {
    var p = window._companyProfile && window._companyProfile.pricing && window._companyProfile.pricing.addonPrices;
    var v = Number((p && p[key]) || (shopSettings().addonPrices || {})[key]);
    return v > 0 ? v : 0;
  }
  // The company's own micromesh guard price, a foot (Settings, Upgrade prices).
  function guardPerFoot() {
    var p = window._companyProfile && window._companyProfile.pricing && window._companyProfile.pricing.upgradePrices;
    var c = p && p.leafblaster_pro_micromesh;
    return c && Number(c.cents) > 0 ? Number(c.cents) / 100 : 0;
  }
  // The all-in gutter prices, while their switch is on and this is not an insurance job.
  function subPlus() { var G = window.NBDGutterSubPlus; return G && G.on() && S && S.pay !== 'insurance' ? G : null; }
  L.useSubPlus(subPlus);
  function paperFor(ids) {
    var sel = L.selection({ on: ids, answers: S.answers, template: tpl, gutterPerFoot: gutterPerFoot('guttersLf'), gutterTwoStoryPerFoot: gutterPerFoot('guttersTwoStoryLf'),
      downspoutEach: gutterPerFoot('downspoutEach'), guardPerFoot: guardPerFoot() });
    if (!sel.picks.length) return null;
    var work = L.workOf(sel.picks.map(function (p) { return tpl(p.id); }));
    var G = subPlus(), price = function (o) { return G && sel.gutters ? G.withPicks(sel.gutters, function () { return window.JobTemplatesUI.quickPaper(o); }) : window.JobTemplatesUI.quickPaper(o); };
    var p = price({ picks: sel.picks, measurements: sel.measurements, tier: sel.tier, brand: sel.brand,
      jobMode: S.pay === 'insurance' ? 'insurance' : 'cash', leadId: S.cust.id || null, address: S.cust.address, permit: S.permit,
      minJobCharge: work.repairOnly ? Number(shopSettings().minRepairCharge) || 0 : 0 });
    return p ? { paper: p, sel: sel, work: work } : null;
  }
  function open(id) { return L.openQuestions(id, S.answers[id], id === L.ROOF ? null : tpl(id)); }
  function priceOf(id) {
    if (open(id).length) return { ask: true };
    // A garage ticked with its house costs its own squares, not a job by itself.
    var house = id === L.GARAGE && S.on.indexOf(id) !== -1 ? L.garageBeside(S.on, tpl) : '';
    if (house && !open(house).length) {
      var two = null;
      try { two = paperFor([house, id]); } catch (e) { console.warn('[quick-proposal] price failed', id, e); }
      if (two && two.paper.garage) return { cents: two.paper.garage.cents };
    }
    var k = id + JSON.stringify(S.answers[id] || {}) + S.pay + S.cust.id + S.permit;
    if (!prices[k]) {
      var r = null;
      try { r = paperFor([id]); } catch (e) { console.warn('[quick-proposal] price failed', id, e); }
      prices[k] = !r || r.paper.rows.some(function (x) { return x.unset; }) || !(r.paper.totalCents > 0) ? { unset: true } : { cents: r.paper.totalCents };
    }
    return prices[k];
  }
  // Name and words as the proposal will print them for the size picked.
  function wordsOf(id) {
    var s = L.selection({ on: [id], answers: S.answers, template: tpl, gutterPerFoot: 0 });
    return (s.picks[0] && s.words[s.picks[0].id]) || {};
  }
  function nameOf(id) { return id === L.ROOF ? 'New roof' : wordsOf(id).name || (tpl(id) || {}).name || ''; }
  function descOf(id) { return id === L.ROOF ? 'Full tear-off and replacement. Pick the package and the size.' : wordsOf(id).text || (tpl(id) || {}).description || ''; }

  function listIds() {
    if (S.text.trim().length > 2) {
      var more = [];
      try { more = window.JobTemplates.search(S.text).slice(0, 6).map(function (t) { return t.id; }); } catch (e) { /* the known jobs still show */ }
      var m = L.match(S.text, more);
      if (!S.hand) {
        S.on = m.ticked;
        var h = L.heard(S.text, S.on);
        Object.keys(h).forEach(function (id) { S.answers[id] = Object.assign({}, S.answers[id], h[id]); });
        S.pay = L.payHeard(S.text) || S.pay;
      }
      return m.list.map(function (x) { return x.id; });
    }
    if (!S.hand) S.on = [];
    return S.filter >= 0 ? L.FILTERS[S.filter][1] : [];
  }
  function shown() {
    var ids = listIds();
    return S.on.concat(ids.filter(function (id) { return S.on.indexOf(id) === -1; })).filter(function (id) { return id === L.ROOF || tpl(id); });
  }

  // ── screens ─────────────────────────────────────────────────────────────
  function chips(act, options, value) {
    return '<div class="qp-chips">' + options.map(function (o) {
      return '<button type="button" class="qp-chip" data-qp="' + act + '" data-v="' + esc(o[0]) + '" aria-pressed="' + (String(o[0]) === String(value)) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div>';
  }
  function questionsHtml(id) {
    var t = id === L.ROOF ? null : tpl(id), a = L.answersFor(id, S.answers[id], t);
    var qs = L.questionsFor(id, t, a);
    if (!qs.length) return '';
    return '<div class="qp-qs">' + qs.map(function (q) {
      return '<div class="qp-q"><span>' + esc(q.label) + '</span>' + chips('ans|' + esc(id) + '|' + q.k, q.options, a.typed && q.unit ? '' : a[q.k]) +
        (q.unit ? '<label class="qp-note">Or type it <input class="qp-in" inputmode="numeric" data-qp-num="' + esc(id) + '|' + q.k + '" value="' + (a.typed ? esc(a[q.k]) : '') + '" aria-label="' + esc(q.label) + ', ' + (q.typedAs || q.unit) + '"> ' + (q.typedAs || q.unit) + '</label>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function rowHtml(id) {
    var on = S.on.indexOf(id) !== -1, p = priceOf(id);
    return '<div class="qp-row' + (on ? ' on' : '') + '"><button type="button" class="qp-pick" role="checkbox" aria-checked="' + on + '" data-qp="pick" data-v="' + esc(id) + '">' +
      '<span class="qp-box" aria-hidden="true">' + (on ? '&#10003;' : '') + '</span>' +
      '<span class="qp-name">' + esc(nameOf(id)) + '</span>' +
      '<span class="qp-price' + (p.cents ? '' : ' soft') + '">' + (p.cents ? usd(p.cents) : p.ask ? 'Pick a size' : 'No price set') + '</span><span class="qp-desc">' + esc(descOf(id)) + '</span></button>' +
      (on ? questionsHtml(id) : '') + '</div>';
  }
  function twoRoofs() { return L.hold(S.on, tpl, null, S.permit) === 'roofs'; }
  function total() {
    if (!S.on.length || twoRoofs() || S.on.some(function (id) { return !priceOf(id).cents; })) return null;
    return paperFor(S.on);
  }
  // Under the company's margin floor: one quiet line on Joe's side of the phone,
  // for someone who may see costs, never a box and never on the proposal (Joe,
  // 2026-12-27). It shows with the jobs; the customer step repeats it only when
  // that step changed the price. flip() still refuses anyone who may not go under.
  function floorLine(t) {
    var s = (t && t.paper.belowFloor && t.paper.floorNote) || '';
    if (S.step === 'jobs') S.floorSeen = s;
    else if (S.step !== 'customer' || s === S.floorSeen) return '';
    return s ? '<p class="qp-floor">' + esc(s) + '</p>' : '';
  }
  // Not every town needs a permit, so it is asked and charged only on Yes (Joe, 2026-12-26).
  function permitOpen(t) { return !!t && L.hold(S.on, tpl, t.paper, S.permit) === 'permit'; }
  function paintJobs() {
    var list = root.querySelector('#qpList'), ids = shown();
    var keep = root.querySelector('.qp-body').scrollTop;
    list.innerHTML = ids.map(rowHtml).join('');
    root.querySelector('#qpNone').hidden = !(S.text.trim().length > 2 && !ids.length);
    root.querySelector('.qp-body').scrollTop = keep;
    var t = total(), wait = permitOpen(t), n = S.on.length, foot = root.querySelector('#qpFoot'), lines = root.querySelector('#qpLines');
    lines.hidden = !t;
    if (t) {
      lines.querySelector('div').innerHTML = L.breakdownOf(t.paper, t.sel.words).map(function (r) {
        return '<p><span>' + esc(r.name) + '</span><span>' + (r.included ? 'Included' : (r.cents < 0 ? '-' : '') + usd(Math.abs(r.cents))) + '</span></p>';
      }).join('');
    }
    var unset = S.on.filter(function (id) { return priceOf(id).unset; });
    var two = twoRoofs();
    foot.innerHTML = (two ? '<p class="qp-err qp-warn">One roof to a proposal. Untick ' + esc(L.roofsOf(S.on, tpl).slice(1).map(nameOf).join(', ')) + ' and send it on its own.</p>' : '') + (unset.length ? '<p class="qp-err qp-warn">No price is set for ' + esc(unset.map(nameOf).join(', ')) + '. Set it in Job Templates, or untick it.</p>' : '') + floorLine(t) +
      // Asked right where the thumb already is, in place of the button it holds up.
      (wait ? '<div class="qp-q" id="qpPermit" role="group" aria-label="' + PERMIT_ASK + '"><span>' + PERMIT_ASK + '</span>' + chips('permit', [['yes', 'Yes, charge it'], ['no', 'No permit']], '') + '</div>' :
        (t && t.paper.permitAsk ? '<button type="button" class="qp-link" data-qp="permit" data-v="">Permit: ' + (S.permit ? 'charged' : 'none') + '. Change</button>' : '') +
      '<button type="button" class="qp-go" data-qp="customer"' + (t ? '' : ' disabled') + '>' +
      (!n ? 'Tick a job' : t ? 'Next: ' + n + (n === 1 ? ' job, ' : ' jobs, ') + usd(t.paper.totalCents) : two ? 'Pick one roof' : unset.length ? 'Needs a price' : 'Pick a size first') + '</button>');
  }
  function matches() {
    var q = S.cust.name.trim().toLowerCase(), d = digits(S.cust.phone);
    if (S.cust.id || (q.length < 2 && d.length < 4)) return [];
    return (window._leads || []).filter(function (l) {
      if (!l || !l.id || l.deleted || l.isProspect) return false;
      var n = ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || '';
      return (q.length > 1 && (n.toLowerCase().indexOf(q) !== -1 || String(l.address || '').toLowerCase().indexOf(q) === 0)) || (d.length > 3 && digits(l.phone).indexOf(d) !== -1);
    }).slice(0, 4);
  }
  function leadName(l) { return ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || ''; }
  function paintMatches() {
    root.querySelector('#qpMatches').innerHTML = matches().map(function (l) {
      return '<div class="qp-row"><button type="button" class="qp-pick" data-qp="lead" data-v="' + esc(l.id) + '"><span></span><span><span class="qp-name">' + esc(leadName(l)) + '</span><span class="qp-desc">' + esc(l.address || l.phone || '') + '</span></span><span class="qp-price soft">Use</span></button></div>';
    }).join('');
  }
  function paintCustomerFoot() {
    var t = total();
    root.querySelector('#qpFoot').innerHTML = (S.err ? '<p class="qp-err qp-warn" role="alert">' + esc(S.err) + '</p>' : '') + floorLine(t) +
      '<button type="button" class="qp-go" data-qp="show"' + (S.cust.name.trim() && t ? '' : ' disabled') + '>' + (S.cust.name.trim() ? 'Show the proposal, ' + (t ? usd(t.paper.totalCents) : '') : 'Type a name') + '</button>';
  }
  // Ready to type, straight from the tap that opened this step (iPhones open the keyboard only then).
  function focusName() { if (S.step === 'customer' && !S.cust.name.trim()) root.querySelector('#qp_name').focus(); }
  function field(k, label, type, mode, ac) {
    return '<div class="qp-fld"><label class="qp-label" for="qp_' + k + '">' + label + '</label><input class="qp-in" id="qp_' + k + '" data-qp-cust="' + k + '" type="' + type + '" inputmode="' + mode +
      '" autocomplete="off" autocapitalize="' + ac + '" enterkeyhint="next" value="' + esc(S.cust[k]) + '"></div>';
  }
  function head(title, back) {
    return '<div class="qp-head">' + (back ? '<button type="button" class="qp-icon" data-qp="back">Back</button>' : '') +
      '<div class="qp-title" id="qpTitle">' + title + '</div><button type="button" class="qp-icon" data-qp="close" aria-label="Close Quick Proposal">Close</button></div>';
  }
  var FOOT = '<div class="qp-foot"><div class="qp-col" id="qpFoot"></div></div>';
  function paint() {
    if (S.step === 'jobs') {
      var mic = window.NBDWhisper && typeof window.NBDWhisper.dictateInto === 'function' && window.MediaRecorder;
      root.innerHTML = head('Quick Proposal') + '<div class="qp-body"><div class="qp-col"><label class="qp-label" for="qpSay">What do they need?</label>' +
        '<div class="qp-say"><textarea class="qp-in" id="qpSay" rows="2" enterkeyhint="search" placeholder="Pipe boot is cracked and the gutters are sagging">' + esc(S.text) + '</textarea>' +
        (mic ? '<button type="button" class="qp-mic" data-qp="mic">Talk</button>' : '') + '</div>' +
        chips('filter', L.FILTERS.map(function (f, i) { return [i, f[0]]; }), S.filter) +
        '<p class="qp-note" id="qpNone" hidden>No template has those words. Try fewer words, or tap a button above.</p>' +
        '<div class="qp-list" id="qpList"></div>' +
        '<details class="qp-lines" id="qpLines" hidden><summary>Line prices, only you see these</summary><div></div></details></div></div>' + FOOT;
      paintJobs();
    } else if (S.step === 'customer') {
      root.innerHTML = head('Customer', true) + '<div class="qp-body"><div class="qp-col">' +
        (S.cust.id ? '<p class="qp-note qp-known">Already a customer. <button type="button" class="qp-link" data-qp="notthem">Someone else</button></p>' : '') +
        field('name', 'Name', 'text', 'text', 'words') + '<div class="qp-list" id="qpMatches"></div>' +
        field('phone', 'Phone', 'tel', 'tel', 'off') + field('email', 'Email', 'email', 'email', 'off') + field('address', 'Address', 'text', 'text', 'words') +
        '<div class="qp-fld"><span class="qp-label">How are they paying?</span>' + chips('pay', [['cash', 'Themselves'], ['insurance', 'Insurance'], ['finance', 'Financing']], S.pay) + '</div>' +
        '<div class="qp-fld"><span class="qp-label">What is it?</span>' + chips('biz', [['', 'A home'], ['1', 'A business']], S.biz ? '1' : '') + '</div></div></div>' + FOOT;
      paintMatches(); paintCustomerFoot();
    } else if (S.step === 'paper') {
      root.innerHTML = '<iframe class="qp-paper" id="qpPaper" title="Proposal" sandbox=""></iframe>' + FOOT;
      root.querySelector('#qpPaper').srcdoc = S.html;
      paintPaperFoot();
    } else {
      var sent = S.sent, secs = Math.round((S.shownAt - S.at) / 1000);
      root.innerHTML = head('Quick Proposal') + '<div class="qp-body"><div class="qp-col"><div class="qp-done">' + (sent.canary ? 'Sent to the test address' : 'Sent') + '</div>' +
        '<p class="qp-sent">' + (sent.canary ? 'Test sending is on, so this went to ' + esc(sent.to) + ' and not to the customer.' : 'The proposal went to ' + esc(sent.to) + (sent.portal ? ', with a link to their own page.' : '. Their portal link could not be made, so it is not in the email.')) + '</p>' +
        '<p class="qp-note">' + Math.floor(secs / 60) + ':' + ('0' + secs % 60).slice(-2) + ' from start to proposal, ' + S.taps + ' taps.</p>' +
        '<div class="qp-fld qp-when"><label class="qp-label" for="qpDate">Put it on the schedule</label><input class="qp-in" type="date" id="qpDate"></div>' +
        '<button type="button" class="qp-chip" data-qp="schedule">Save the date</button><p class="qp-note" id="qpDateNote" role="status"></p></div></div>' +
        '<div class="qp-foot"><div class="qp-col"><button type="button" class="qp-go" data-qp="openlead">Open the customer</button><button type="button" class="qp-link" data-qp="again">New proposal</button></div></div>';
    }
  }
  function paintPaperFoot(busy) {
    var foot = root && root.querySelector('#qpFoot');
    if (!foot || S.step !== 'paper') return;
    foot.innerHTML = (S.err ? '<p class="qp-err qp-warn" role="alert">' + esc(S.err) + '</p>' : '') + '<button type="button" class="qp-link" data-qp="back">Back</button>' +
      (okEmail(S.cust.email) ? '<button type="button" class="qp-go" data-qp="send"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Sending…' : 'Email to ' + esc(S.cust.email.trim())) + '</button>'
        : '<input class="qp-in qp-late" type="email" inputmode="email" autocapitalize="off" autocomplete="off" data-qp-cust="email" aria-label="Customer email" placeholder="Their email" value="' + esc(S.cust.email) + '"><button type="button" class="qp-chip" data-qp="addemail">Next</button>');
  }

  // ── the document ────────────────────────────────────────────────────────
  function payFields(s) {
    var funding = { cash: 'retail', insurance: 'insurance_claim', finance: 'financed' }[s.pay], work = s.quote.work;
    var JC = window.NBDJobClass, type = { cash: 'cash', insurance: 'insurance', finance: 'finance' }[s.pay];
    if (JC && typeof JC.deriveTrack === 'function') type = JC.deriveTrack(funding, work.workType, '');
    return { jobType: type, fundingType: funding, workType: work.workType, trades: work.trades, propertyClass: s.biz ? 'commercial' : 'residential' };
  }
  function leadNow() {
    var l = (window._leads || []).filter(function (x) { return x && x.id === S.cust.id; })[0] || {};
    return Object.assign({}, l, { name: S.cust.name, firstName: '', lastName: '', address: S.cust.address, email: S.cust.email, phone: S.cust.phone }, S.pay === 'insurance' ? { jobType: 'insurance' } : {});
  }
  function buildModel() {
    // Their other jobs count too. With no signal the answer to "How are they paying?"
    // decides, and the server reads the jobs again before anything is emailed.
    var N = window.NBDJobs, key = tenantKey(), lead = leadNow(), kind = QQ.customerKind(lead, S.jobs || [], window.NBDJurisdiction, N && N.isOpen);
    var profile = window._companyProfile || null;
    if (profile && typeof window._brand === 'function') profile = Object.assign({}, profile, { brand: window._brand() });
    var brand = QQ.brandFor(key, profile), nbd = !key || key === QQ.NBD_OWNER_UID;
    if (nbd && window.NBD_LOGO_DATA_URI) brand.logo = window.NBD_LOGO_DATA_URI;
    var o = { lines: S.quote.q.lines, intro: S.quote.q.intro, paper: S.quote.q.paper, lead: lead, kyInsurance: kind.ky, insurance: kind.insurance, brand: brand,
      company: QQ.companyFor(key, profile), number: QQ.quoteNumber('', QQ.defaultDates().quoteDate, S.estId) };
    if (!nbd) {
      var TR = window.NBDTenantRules;
      o.depositConfig = (TR && typeof TR.depositConfig === 'function' && TR.depositConfig()) || { CASH_DEPOSIT_PCT: 0 };
      o.cardFee = false;
    }
    return QQ.buildModel(o);
  }

  function newCustomer(c) {
    var parts = c.name.trim().split(/\s+/);
    return { firstName: parts[0], lastName: parts.slice(1).join(' '), phone: c.phone.trim(), email: c.email.trim(), address: c.address.trim() };
  }
  /**
   * The app's own duplicate check, asked while the phone still faces Joe: its
   * box names other customers. Someone he already has → their record is used.
   * false = he backed out.
   */
  async function knownOrNew() {
    if (S.cust.id || !window.LeadDedup) return true;
    var who = newCustomer(S.cust), key = JSON.stringify(who), typed = S.cust;
    if (S.checked === key) return true;
    var r = await window.LeadDedup.checkAndPrompt(who, window._leads || []);
    if (r.proceed) { S.checked = key; S.duplicateOf = r.duplicateOf || ''; return true; }
    var l = r.openLeadId && (window._leads || []).filter(function (x) { return x && x.id === r.openLeadId; })[0];
    if (!l) {
      if (r.openLeadId) { S.err = 'That customer is on another list. Open them in the CRM first.'; paintCustomerFoot(); }
      return false;
    }
    useLead(l);
    // What the customer just said wins for reaching them; their address on file stays.
    ['phone', 'email'].forEach(function (k) { if (typed[k].trim()) S.cust[k] = typed[k]; });
    if (!S.cust.address) S.cust.address = typed.address;
    return true;
  }

  async function show() {
    if (window.NBDRole && !window.NBDRole.guard()) return;
    if (S.showing) return;
    S.err = ''; S.showing = true;
    var s = S;
    try { if (await knownOrNew() && S === s) await flip(); }
    catch (e) { console.warn('[quick-proposal] show failed', e); if (S === s) { S.err = 'The proposal could not be drawn. Try again.'; paintCustomerFoot(); } }
    finally { s.showing = false; }
  }
  async function flip() {
    var t = total(), alone = {};
    if (t) t.sel.picks.forEach(function (p) { alone[p.id] = priceOf(p.from).cents; });
    var q = t && L.quoteFrom(t.paper, t.sel.words, QQ, t.sel.estimated, alone);
    if (permitOpen(t)) { S.step = 'jobs'; paint(); return; }
    if (!q) { S.err = 'This one could not be priced. Check the jobs you ticked.'; paintCustomerFoot(); return; }
    if (t.paper.ratesOff) { if (window._ensureCompanyProfile) window._ensureCompanyProfile(); S.err = t.paper.ratesOff; paintCustomerFoot(); return; }
    if (S.cust.email.trim() && !okEmail(S.cust.email)) { S.err = 'Check the email address.'; paintCustomerFoot(); return; }
    // Under the company's crew-cost floor: only an owner or admin may go on. They saw it in floorLine.
    if (t.paper.belowFloor) {
      var MF = window.NBDMarginFloor, may = !!(MF && typeof MF.canFinalizeUnder === 'function' && MF.canFinalizeUnder(MF.callerRole()));
      if (!may) { S.err = 'This price is under your company\'s floor. Ask an owner or admin.'; paintCustomerFoot(); return; }
    }
    if (!S.estId) S.estId = window.doc(window.collection(window.db, 'estimates')).id;
    S.quote = { q: q, work: t.work, ids: t.sel.picks.map(function (p) { return p.id; }) };
    var s = S;
    s.jobs = s.cust.id ? await Promise.race([QQ.readJobs(window, s.cust.id), new Promise(function (r) { setTimeout(r, 4000, null); })]) : [];
    if (S !== s) return;
    S.model = buildModel();
    var hits = QQ.scanForbidden(QQ.customerText(S.model));
    if (hits.length || !S.model.paper) {
      S.err = hits.length ? 'A template says "' + hits[0].word + '", which a customer paper can\'t. Change it in Job Templates.' : 'The proposal could not be drawn. Try again.';
      paintCustomerFoot(); return;
    }
    S.html = QQ.renderHtml(S.model);
    S.step = 'paper';
    // The customer reads this screen, so not the rep's own line, which stays in Quick Quote (Lincoln, 2026-12-31).
    if (S.model.terms.kind === 'unclear') S.err = 'Payment terms will be added once we confirm the property address.';
    if (!S.shownAt) S.shownAt = Date.now();
    paint();
    prepare();
  }

  // ── save, warm the PDF and the portal link while the customer reads ─────
  async function settle(p) {
    var O = window.NBDOfflineSync;
    if (O && typeof O.settle === 'function') return O.settle(p);
    await p; return 'synced';
  }
  async function saveCustomer(s) {
    var c = s.cust, pay = payFields(s);
    if (!c.id) {
      var who = newCustomer(c);
      if (s.duplicateOf) who.duplicateOf = s.duplicateOf;
      var id = await window._saveLead(Object.assign(who, { stage: 'new', source: '', notes: s.text.trim(), dedupDone: true }, pay));
      if (!id) throw new Error('The customer was not saved, so nothing can be sent yet.');
      c.id = id;
      return;
    }
    var l = (window._leads || []).filter(function (x) { return x && x.id === c.id; })[0] || {}, patch = {};
    ['phone', 'email', 'address'].forEach(function (k) { if (c[k].trim() && c[k].trim() !== String(l[k] || '').trim()) patch[k] = c[k].trim(); });
    if (patch.phone) patch.phoneDigits = digits(patch.phone).slice(-10);
    // A job type someone set stays; insurance is always recorded (Kentucky's payment hold reads it).
    if (!l.jobType || (s.pay === 'insurance' && l.jobType !== 'insurance')) Object.assign(patch, { jobType: pay.jobType, fundingType: pay.fundingType });
    if (!l.workType) patch.workType = pay.workType;
    if (s.biz && !l.propertyClass) patch.propertyClass = 'commercial';
    if (!Object.keys(patch).length) return;
    patch.updatedAt = window.serverTimestamp();
    await settle(window.updateDoc(window.doc(window.db, 'leads', c.id), patch));
    Object.assign(l, patch);
  }
  async function saveQuote(s) {
    var rec = QQ.toEstimateRecord(s.model, { paper: s.quote.q.paper, breakdown: s.quote.q.breakdown });
    rec.leadId = s.cust.id;
    rec.source = 'quick_proposal';
    rec.updatedAt = window.serverTimestamp();
    var ref = window.doc(window.db, 'estimates', s.estId), how;
    if (s.saved) how = await settle(window.updateDoc(ref, QQ.updatePatch(rec, s.saved)));
    else {
      rec.userId = window._user.uid;
      var cid = (window._userClaims || {}).companyId;
      if (cid) rec.companyId = cid;
      rec.createdAt = window.serverTimestamp();
      how = await settle(window.setDoc(ref, rec));
    }
    if (window.NBDEstimateRecord && !s.saved) window.NBDEstimateRecord.afterSave({ id: s.estId, prev: null, next: rec });
    s.saved = QQ.moneyKey(rec);
    if (how === 'queued') throw new Error('No signal. The proposal is saved on this phone and can be emailed once you are back online.');
    try { s.quote.ids.forEach(function (id) { window.JobTemplates.markUsed(id); }); } catch (e) { /* only orders the library */ }
  }
  async function call(body) {
    var u = window.auth && window.auth.currentUser;
    if (!u) throw new Error('Sign in again. Nothing was sent.');
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 100000), res;
    try {
      res = await fetch(FUNCTIONS_BASE + '/quickQuote', { method: 'POST', signal: ctl.signal, body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await u.getIdToken()) } });
    } catch (e) {
      throw new Error(body.action === 'send' ? 'The connection dropped. Check the customer\'s estimates before sending again.' : 'No connection. Nothing was sent.');
    } finally { clearTimeout(t); }
    var data = (await res.json().catch(function () { return null; })) || {};
    if (!res.ok) throw new Error(data.error || 'Nothing was sent (' + res.status + ').');
    return data;
  }
  /** One run per version of the proposal; a second call waits on the first. */
  function prepare() {
    var s = S, key = s.html + '|' + s.cust.email + '|' + s.cust.phone;
    if (s.prep && s.key === key) return s.prep;
    var before = s.prep ? s.prep.catch(function () {}) : Promise.resolve();
    s.key = key;
    s.prep = before.then(async function () {
      await saveCustomer(s);
      if (!s.portal && typeof window._mintPortalUrl === 'function') {
        s.portal = window._mintPortalUrl(s.cust.id).catch(function (e) { console.warn('[quick-proposal] portal link', e && e.message); s.portal = null; return ''; });
      }
      await saveQuote(s);
      return okEmail(s.cust.email) ? call({ action: 'preview', quoteId: s.estId }) : null;
    });
    s.prep.catch(function (e) { if (s.key === key) s.key = ''; if (S === s) { s.err = (e && e.message) || 'Could not save it.'; paintPaperFoot(); } });
    return s.prep;
  }

  async function send() {
    var s = S;
    if (s.busy || s.sent) return;
    if (window.NBDRole && !window.NBDRole.guard()) return;
    s.busy = true; s.err = ''; paintPaperFoot(true);
    try {
      var p = await prepare();
      if (!p) p = await call({ action: 'preview', quoteId: s.estId });
      if (!p.to || !p.from) throw new Error(p.to ? 'No sending address is set up. Nothing was sent.' : 'This customer has no email saved. Nothing was sent.');
      if (p.to.toLowerCase() !== s.cust.email.trim().toLowerCase()) throw new Error('The email on the customer\'s record is different. Nothing was sent.');
      var link = await Promise.race([s.portal || '', new Promise(function (r) { setTimeout(r, 6000, ''); })]);
      var text = link ? p.text.replace('\n\nTo accept,', '\n\nYour own page, with this proposal on it: ' + link + '\n\nTo accept,') : p.text;
      var r = await call({ action: 'send', quoteId: s.estId, from: p.from, to: p.to, subject: p.subject, message: text, includeLink: false });
      s.sent = { to: r.to, canary: r.canary === true, portal: !!link && text !== p.text };
      s.step = 'done';
      if (S === s) paint();
      if (typeof window.loadEstimates === 'function') { try { window.loadEstimates(); } catch (e) { /* the list refreshes later */ } }
    } catch (e) {
      s.err = (e && e.message) || 'Nothing was sent.';
      if (S === s) paintPaperFoot();
    } finally { s.busy = false; }
  }
  async function schedule() {
    var P = window.NBDSchedulePlanner, note = root.querySelector('#qpDateNote'), d = root.querySelector('#qpDate').value;
    if (!d) { note.textContent = 'Pick a day first.'; return; }
    var lead = (window._leads || []).filter(function (x) { return x && x.id === S.cust.id; })[0] || {};
    var f = P.fieldsFor({ date: d, days: 1 }, lead);
    if (!f.ok) { note.textContent = f.message; return; }
    var id = S.cust.id;
    try {
      // The sub on the job has to be insured to its last day (production.js dateRefusal). No check, no save.
      var no = lead.subId ? await window.NBDProduction.dateRefusal(lead, f.fields) : '';
      if (no) { note.textContent = no; return; }
      await settle(window.updateDoc(window.doc(window.db, 'leads', id), Object.assign({}, f.fields, { updatedAt: window.serverTimestamp() })));
      Object.assign(lead, f.fields);
      note.textContent = 'On the schedule for ' + QQ.longDate(d) + '.';
    } catch (e) { note.textContent = 'The date was not saved. Try again.'; }
  }

  // ── events ──────────────────────────────────────────────────────────────
  async function close() {
    var typed = S && !S.sent && (S.on.length || S.cust.name);
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    if (typed && S.step !== 'paper' && !(await ask('Close this proposal? What you picked is not kept.'))) return;
    if (root) root.remove();
    root = null; S = null; document.body.style.overflow = '';
  }
  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-qp]');
    if (!b || !S) return;
    var a = b.getAttribute('data-qp').split('|'), v = b.getAttribute('data-v');
    if (!S.shownAt) S.taps++;
    switch (a[0]) {
      case 'close': close(); return;
      case 'mic': window.NBDWhisper.dictateInto(root.querySelector('#qpSay')); return;
      case 'filter':
        S.filter = S.filter === Number(v) ? -1 : Number(v); S.text = ''; paint(); return;
      case 'pick': {
        var i = S.on.indexOf(v); S.hand = true;
        if (i === -1) S.on.push(v); else S.on.splice(i, 1);
        paintJobs(); return;
      }
      case 'ans': {
        var o = {}; o[a[2]] = isNaN(Number(v)) || v === '' ? v : Number(v);
        if (/^(sq|ft)$/.test(a[2])) o.typed = false;
        S.answers[a[1]] = Object.assign({}, S.answers[a[1]], o); S.hand = true; paintJobs(); return;
      }
      case 'permit': S.permit = v ? v === 'yes' : null; paintJobs(); return;
      case 'customer': S.step = 'customer'; S.err = ''; paint(); focusName(); return;
      case 'back': S.step = S.step === 'paper' ? 'customer' : 'jobs'; S.hand = true; S.err = ''; paint(); return;
      case 'lead': {
        var l = (window._leads || []).filter(function (x) { return x && x.id === v; })[0];
        if (l) useLead(l);
        paint(); return;
      }
      case 'notthem': S.cust = blank().cust; S.checked = ''; S.saved = null; S.estId = ''; S.prep = null; S.portal = null; paint(); focusName(); return;
      case 'pay': S.pay = v; paint(); return;
      case 'biz': S.biz = v === '1'; paint(); return;
      case 'show': show(); return;
      case 'addemail':
        if (!okEmail(S.cust.email)) { S.err = 'Check the email address.'; paintPaperFoot(); return; }
        S.err = ''; paintPaperFoot(); prepare(); return;
      case 'send': send(); return;
      case 'schedule': schedule(); return;
      case 'openlead': location.href = '/pro/customer.html?id=' + encodeURIComponent(S.cust.id); return;
      case 'again': S = blank(); prices = {}; paint(); return;
    }
  }
  function onInput(e) {
    if (!S) return;
    var t = e.target;
    if (t.id === 'qpSay') {
      S.text = t.value; if (!t.value.trim()) S.hand = false;
      S.filter = -1; clearTimeout(timer);
      timer = setTimeout(function () { if (S && S.step === 'jobs') paintJobs(); }, 150);
    } else if (t.hasAttribute('data-qp-cust')) {
      S.cust[t.getAttribute('data-qp-cust')] = t.value;
      if (S.step === 'customer') { S.err = ''; paintMatches(); paintCustomerFoot(); }
    } else if (t.hasAttribute('data-qp-num')) {
      var p = t.getAttribute('data-qp-num').split('|'), n = parseFloat(t.value), o = {};
      o[p[1]] = n > 0 && n <= 5000 ? n : ''; o.typed = n > 0;
      S.answers[p[0]] = Object.assign({}, S.answers[p[0]], o); S.hand = true;
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (!S || S.step !== 'jobs') return;
        paintJobs();
        var again = root.querySelector('[data-qp-num="' + p.join('|') + '"]');
        if (again) { again.focus(); try { again.setSelectionRange(99, 99); } catch (x) { /* number fields */ } }
      }, 500);
    }
  }
  function useLead(l) {
    S.cust = { id: l.id, name: leadName(l), phone: l.phone || '', email: l.email || '', address: l.address || '' };
    if (l.jobType === 'insurance' || l.jobType === 'finance') S.pay = l.jobType;
    S.biz = l.propertyClass === 'commercial';
  }

  async function openQuickProposal(opts) {
    if (root) return;
    if (window.NBDRole && !window.NBDRole.guard()) return;
    S = blank(); prices = {};
    var lead = opts && opts.leadId && (window._leads || []).filter(function (x) { return x && x.id === opts.leadId; })[0];
    if (lead) useLead(lead);
    root = document.createElement('div');
    root.className = 'qp'; root.id = 'quickProposal';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Quick Proposal');
    root.innerHTML = head('Quick Proposal') + '<div class="qp-body"><p class="qp-note">Loading your templates…</p></div>';
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    document.body.appendChild(root);
    document.body.style.overflow = 'hidden';
    try {
      await Promise.all([window.ScriptLoader.loadBundle('estimates'), window.ScriptLoader.load('js/quick-quote-logic.js?v=10')]);
      QQ = window.NBDQuickQuote;
      if (!QQ || !window.JobTemplatesUI || typeof window.JobTemplatesUI.quickPaper !== 'function') throw new Error('not loaded');
    } catch (e) {
      if (root) root.querySelector('.qp-body').innerHTML = '<p class="qp-warn">Your templates did not load. Check the signal and open this again.</p>';
      return;
    }
    if (root) { paint(); root.querySelector('#qpSay').focus(); }
  }
  window.openQuickProposal = openQuickProposal;

  // ── the one button: beside New Estimate on Home and on the pipeline ─────
  function syncButton() {
    var on = !!(window.NBDFlags && window.NBDFlags.enabled(FLAG)) && !(window.NBDRole && window.NBDRole.isViewer());
    document.querySelectorAll('[data-qp-open]').forEach(function (b) { if (!on) b.remove(); });
    if (!on) return;
    document.querySelectorAll('button[data-action="newEstimate"]').forEach(function (b) {
      if (b.nextElementSibling && b.nextElementSibling.hasAttribute('data-qp-open')) return;
      var n = document.createElement('button');
      n.type = 'button'; n.className = 'btn btn-ghost'; n.setAttribute('data-qp-open', '1'); n.textContent = 'Quick Proposal';
      n.addEventListener('click', function () { openQuickProposal(); });
      b.insertAdjacentElement('afterend', n);
    });
  }
  window.addEventListener('nbd:flags-loaded', syncButton);
  // Home and the pipeline are drawn from templates on first visit.
  new MutationObserver(function () { clearTimeout(syncButton._t); syncButton._t = setTimeout(syncButton, 200); })
    .observe(document.querySelector('main') || document.body, { childList: true, subtree: true });
  syncButton();
})();

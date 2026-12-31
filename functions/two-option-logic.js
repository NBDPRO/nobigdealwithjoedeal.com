/**
 * two-option-logic.js: a Quick Quote with two whole choices, pure (J-135 Part B, 2026-12-30).
 * documentation/projects/TWO-OPTION-QUOTES-2026-12-30.md
 *
 * Joe, 2026-12-30: "Build it". A quote can offer two standalone options (a full
 * roof or a repair). The customer picks one. Behind quickQuoteTwoOptions, off.
 *
 * THE RULE THIS FILE KEEPS: until one is picked, the quote has NO price. Its
 * total is empty and it has no lines, so nothing that reads an estimate (the job
 * value, a contract, an invoice, a card link) can take one of the two prices, or
 * both added up, by mistake. The pick turns it into an ordinary one-price Quick
 * Quote for that option (pickedRecord). A pick is a choice, never a signature
 * and never a payment, and every page and paper that shows the options says so.
 *
 * These are not the quote's "optional add-ons" (quickQuote.options), which sit
 * on top of a base price. The two never mix: quickQuote.twoOptions is its own.
 *
 * ONE MODULE, TWO COPIES, like quick-quote-logic.js: docs/pro/js/ (window.NBDTwoOptions)
 * and functions/. tests/two-option-quotes-2026-12-30.test.js pins them the same.
 * Money is integer cents. Nothing here touches the network.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDTwoOptions = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  var FLAG = 'quickQuoteTwoOptions';
  var IDS = ['a', 'b'];
  var MAX_NAME = 80, MAX_ITEMS = 12, MAX_ITEM = 160, MAX_CENTS = 100000000;

  function QQ() {
    if (root && root.NBDQuickQuote) return root.NBDQuickQuote;
    return typeof require === 'function' ? require('./quick-quote-logic') : null;
  }

  // The words a customer reads about what a pick is. Lincoln checks these.
  var FINAL_CONTRACT = 'Work will begin only after the homeowner and the contractor sign the final contract.';
  /** who: the person or company they are telling. "Joe" on NBD's own quotes. */
  function pickMeans(who) { return 'This tells ' + (who || 'us') + ' your choice. You aren\u2019t signing or paying anything yet.'; }

  // What the CRM says when something needs one price and there are still two.
  var NOT_PICKED = 'This quote still has two options, and no one has picked. Record the pick on the quote first, so the contract carries the right price.';
  var INSURANCE = 'Two options are for cash jobs. This customer has insurance claim details on file, so use one price.';
  var OFF = 'Two-option quotes are switched off.';

  // ── reading ────────────────────────────────────────────────────────────
  function _line(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }
  /** "one per line" text or a list, as a clean list. A leading dash or bullet is dropped. */
  function itemsOf(v) {
    return (Array.isArray(v) ? v : String(v == null ? '' : v).split(/\r?\n/))
      .map(function (x) { return _line(x, MAX_ITEM + 8).replace(/^[-*\u2022]\s*/, '').slice(0, MAX_ITEM); })
      .filter(Boolean).slice(0, MAX_ITEMS);
  }
  function _cents(o) {
    var c = typeof o.cents === 'number' ? o.cents : QQ().parseMoneyToCents(o.price);
    return typeof c === 'number' && isFinite(c) && Math.floor(c) === c && c >= 0 && c <= MAX_CENTS ? c : null;
  }
  /** As typed or as saved -> { options: [{ id, name, cents, items }] x2, recommended: 'a'|'b'|null }. */
  function normalize(raw) {
    var r = raw || {}, list = Array.isArray(r.options) ? r.options : [];
    return {
      options: IDS.map(function (id, i) {
        var o = list[i] || {};
        return { id: id, name: _line(o.name, MAX_NAME), cents: _cents(o), items: itemsOf(o.items) };
      }),
      recommended: IDS.indexOf(r.recommended) !== -1 ? r.recommended : null
    };
  }
  function _saved(est) {
    var t = est && est.type === 'quick_quote' && est.quickQuote && est.quickQuote.twoOptions;
    return t && Array.isArray(t.options) && t.options.length === 2 ? t : null;
  }
  /** The saved two options of an estimate, with the pick on them, or null for any other estimate. */
  function read(est) {
    var t = _saved(est);
    if (!t) return null;
    var out = normalize(t), p = t.picked;
    out.picked = p && IDS.indexOf(p.id) !== -1 ? p : null;
    return out;
  }
  /** Two options and no pick yet: the quote has no price of its own. */
  function isOpen(est) { var t = read(est); return !!t && !t.picked; }
  function isPicked(est) { var t = read(est); return !!t && !!t.picked; }

  // The customer's link is made for 90 days at most (portal-link-life.js), and the quote can't outlast the page they pick on.
  var MAX_DAYS = 80;
  function _lastDay(now) {
    var d = new Date((now || new Date()).valueOf() + MAX_DAYS * 86400000);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  /** Problems that stop it from being saved or sent, in the CRM's words. -> [string] */
  function validate(raw, o) {
    var t = normalize(raw), errs = [], max = _lastDay((o || {}).now);
    t.options.forEach(function (x, i) {
      if (!x.name) errs.push('Option ' + (i + 1) + ' needs a name.');
      if (!(x.cents > 0)) errs.push('Option ' + (i + 1) + ' needs a price above zero.');
      if (!x.items.length) errs.push('Option ' + (i + 1) + ' needs at least one line on what\u2019s included.');
    });
    var a = t.options[0].name.toLowerCase(), b = t.options[1].name.toLowerCase();
    if (a && a === b) errs.push('The two options need different names.');
    var vt = o && o.validThrough;
    if (/^\d{4}-\d{2}-\d{2}$/.test(vt || '') && vt > max) errs.push('Pick a valid through date within ' + MAX_DAYS + ' days. The customer\u2019s link works that long.');
    return errs;
  }

  /**
   * Any sign of an insurance claim, on the customer or on one of their open jobs. law = ky-insurance-law.js.
   * jobs: their jobs (quick-quote-logic.js customerKind); null = could not be read. Not being able to check
   * is a yes, so nothing slips by. Left out, only the customer's own record is asked.
   */
  function insuranceJob(lead, law, jobs, isOpenJob) {
    try {
      if (jobs !== undefined) { var k = QQ().customerKind(lead || {}, jobs, law, isOpenJob); if (k.insurance || k.unread) return true; }
      var mode = law.claimPanelMode(lead || {});
      return mode === 'full' || mode === 'summary' || law.classifyLead(lead || {}, {}).insurance === true;
    } catch (_) { return true; }
  }

  // ── the quote, ready to print ──────────────────────────────────────────
  function _whole(cents) { var s = QQ().fmtCents(cents); return s.slice(-3) === '.00' ? s.slice(0, -3) : s; }
  function priceWords(t) { return t.options.map(function (o) { return _whole(o.cents); }).join(' or '); }

  /**
   * input: what buildModel of quick-quote-logic.js takes (lead, company, brand, dates, intro, photos,
   * depositConfig, cardFee, feeCap, number) plus { two, who }. Each option goes through that same
   * buildModel on its own, so its payment terms are the ones the one-price quote and the contract print.
   */
  function buildModel(input) {
    var q = input || {}, t = normalize(q.two), L = QQ();
    var each = t.options.map(function (o) {
      return L.buildModel(Object.assign({}, q, { lines: [{ text: o.name, cents: o.cents }], options: [], taxOn: false, termsText: '', color: '', scope: '', paper: null, kyInsurance: false }));
    });
    var m = each[0], who = _line(q.who, 60);
    return {
      twoOptions: true,
      company: m.company, customer: m.customer, number: m.number, title: m.title, brand: m.brand,
      quoteDate: m.quoteDate, validThrough: m.validThrough, intro: m.note, photos: m.photos,
      feeCap: m.feeCap, cardFeeNote: m.cardFeeNote, kyInsurance: false, who: who,
      recommendLabel: who ? who + ' recommends' : 'Recommended',
      recommended: t.recommended,
      options: t.options.map(function (o, i) {
        return { id: o.id, name: o.name, cents: o.cents, items: o.items, recommended: t.recommended === o.id,
          terms: each[i].terms.text, depositCents: each[i].terms.depositCents, warning: each[i].terms.warning };
      })
    };
  }
  /** Who a pick tells: Joe on NBD's own quotes, the company by name on another's. */
  function whoFor(tenantKey, company) { return !tenantKey || tenantKey === QQ().NBD_OWNER_UID ? 'Joe' : _line(company && company.name, 60); }

  /** Everything the customer reads that someone typed, for the wording check. */
  function customerText(m) {
    var parts = [m.title, m.intro];
    m.options.forEach(function (o) { parts.push(o.name, o.terms); parts = parts.concat(o.items); });
    (m.photos || []).forEach(function (p) { parts.push(p.caption); });
    return parts.filter(Boolean).join('\n');
  }

  /**
   * A short mark of what the customer was looking at: the names, prices, what is included, the terms,
   * the note and the last day. A pick carries it back, and one made on an older page is refused.
   */
  function version(m) {
    var s = JSON.stringify([m.validThrough, m.intro, m.recommended, m.options.map(function (o) { return [o.id, o.name, o.cents, o.items, o.terms]; })]);
    var h = 5381, g = 52711;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h = ((h * 33) ^ c) >>> 0; g = ((g * 31) + c) >>> 0; }
    return h.toString(36) + '.' + g.toString(36) + '.' + s.length;
  }

  // ── the record ─────────────────────────────────────────────────────────
  /** What is saved while no one has picked. No total, no lines: see the top of this file. */
  function toEstimateRecord(m, extra) {
    var rec = QQ().toEstimateRecord({
      title: m.title, number: m.number, quoteDate: m.quoteDate, validThrough: m.validThrough, note: m.intro, color: '', scope: '',
      kyInsurance: false, terms: { text: '', kind: null, depositCents: 0, isDefault: true }, totals: QQ().computeTotals({})
    }, extra);
    ['subtotal', 'taxAmount', 'grandTotal', 'amount'].forEach(function (k) { rec[k] = null; });
    ['baseTotalCents', 'totalWithOptionCents'].forEach(function (k) { rec.quickQuote[k] = null; });
    rec.quickQuote.twoOptions = {
      v: 1, recommended: m.recommended, picked: null,
      options: m.options.map(function (o) { return { id: o.id, name: o.name, cents: o.cents, items: o.items }; })
    };
    return rec;
  }
  /** The update that saves it over an earlier version. A card link was made for one price, so it goes. */
  function updatePatch(rec) {
    var out = QQ().updatePatch(rec, null);
    out['quickQuote.paper'] = null; out['quickQuote.breakdown'] = null; out['quickQuote.paymentLink'] = null;
    return out;
  }

  /**
   * Duplicate on the estimates list (dashboard-bootstrap.module.js, which fetches this file only for such a quote):
   * a copy, given without its id, keeps both options and has no pick, no price, and was never sent.
   */
  function asCopy(rec) {
    var q = rec.quickQuote, t = q.twoOptions, qq = Object.assign({}, q, {
      twoOptions: { v: t.v, recommended: t.recommended, options: t.options, picked: null },
      paymentLink: null, lines: [], baseTotalCents: null, totalWithOptionCents: null, depositCents: 0
    });
    ['paid', 'sentFrom', 'sentTo', 'sentAtMs', 'sentWithLink', 'emailId', 'number'].forEach(function (k) { delete qq[k]; });
    ['sentAt', 'sharedWithHomeowner', 'sharedAt', 'customerHidden', 'viewedAt'].forEach(function (k) { delete rec[k]; });
    return Object.assign(rec, { status: 'Draft', grandTotal: null, amount: null, subtotal: null, taxAmount: null, lineItems: [], quickQuote: qq });
  }

  /**
   * What is included, on the priced line itself: a contract and an invoice read the line and never
   * the quote's scope box. A one-line quote with a scope says "Roof repair: ...; ...".
   */
  function scopeOnLine(rec) {
    var scope = itemsOf(rec && rec.quickQuote && rec.quickQuote.scope), l = rec && rec.lineItems;
    if (scope.length && Array.isArray(l) && l.length === 1 && l[0].description.indexOf(scope[0]) === -1) {
      l[0].description += ': ' + scope.join('; ');
    }
    return rec;
  }

  /**
   * The quote as an ordinary one-price Quick Quote for the option that was picked.
   * est: the saved estimate. input: buildModel input for the job (lead, depositConfig...). by: goes on
   * the record: { atMs, by: 'customer'|'staff', uid }.
   * -> { record, option } with the whole price in every total. Never the two added, never the deposit.
   */
  function pickedRecord(est, id, input, by) {
    var t = read(est), i = IDS.indexOf(id), o = t && t.options[i];
    if (!o || !(o.cents > 0)) return null;
    var L = QQ(), saved = est.quickQuote;
    var m = L.buildModel(Object.assign({}, input, {
      lines: [{ text: o.name, cents: o.cents }], options: [], taxOn: false, termsText: '', color: '', scope: o.items.join('\n'), paper: null,
      quoteDate: saved.quoteDate, validThrough: saved.validThrough, intro: saved.intro, number: saved.number, kyInsurance: false
    }));
    var rec = scopeOnLine(L.toEstimateRecord(m, { photoIds: saved.photoIds, photoCaptions: saved.photoCaptions }));
    rec.quickQuote.twoOptions = {
      v: 1, recommended: t.recommended, options: t.options,
      picked: Object.assign({ id: o.id, name: o.name, cents: o.cents }, by || {})
    };
    return { record: rec, option: o };
  }

  // ── paper ──────────────────────────────────────────────────────────────
  var CSS = [
    '@page{size:Letter;margin:16mm 16mm 18mm 16mm}',
    '*{box-sizing:border-box}',
    'body{margin:0;color:#14181F;font-family:Lato,"Segoe UI",Helvetica,Arial,sans-serif;font-size:10.5pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'h1,h2,.co-name,.price{font-family:Montserrat,"Segoe UI",Helvetica,Arial,sans-serif}',
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:3px solid var(--ac);padding-bottom:10px;margin-bottom:14px}',
    '.co-name{font-size:17pt;font-weight:800;color:var(--pr)}',
    '.co-line,.meta,.small{color:#4C4C4D;font-size:9.5pt}.small{font-size:9pt}',
    '.meta{text-align:right}.meta b{display:block;font-size:15pt;color:var(--ac);text-transform:uppercase;letter-spacing:1px}',
    '.cust{background:#F6F7F8;border:1px solid #DFE2E7;border-radius:6px;padding:10px 12px;margin-bottom:14px;display:flex;justify-content:space-between;gap:16px}',
    '.cust .r{text-align:right}.nm{font-weight:700;color:var(--pr);font-size:11.5pt}',
    '.lead{font-weight:700;color:var(--pr);margin:0 0 10px}p{margin:0 0 6px}',
    '.two{display:flex;gap:14px;align-items:stretch}',
    '.card{flex:1 1 0;min-width:0;border:1px solid #C9CED6;border-radius:6px;padding:12px 14px;overflow-wrap:anywhere;page-break-inside:avoid}',
    '.card.rec{border:2px solid var(--ac)}',
    '.tag{display:inline-block;font-size:8.5pt;font-weight:700;color:#fff;background:var(--ac);border-radius:3px;padding:2px 8px;margin-bottom:6px}',
    '.card h2{font-size:12.5pt;color:var(--pr);margin:0 0 4px;line-height:1.25}.price{font-size:19pt;font-weight:800;color:var(--pr);margin-bottom:6px}',
    'ul{margin:0 0 10px;padding-left:18px}li{margin:0 0 3px}',
    '.pay{border-top:1px solid #DFE2E7;padding-top:8px;font-size:9.5pt}',
    '.next{background:#F6F7F8;border-left:4px solid var(--ac);padding:10px 12px;margin:14px 0 8px;page-break-inside:avoid}.next h2,.pics h2{font-size:11.5pt;color:var(--pr);margin:0 0 6px}',
    '.pics{page-break-before:always}.grid{display:flex;flex-wrap:wrap;gap:10px}.ph{width:calc(50% - 5px);page-break-inside:avoid}.ph img{width:100%;height:220px;object-fit:cover;border:1px solid #DFE2E7;border-radius:4px;display:block}'
  ].join('\n');

  /** One paper with both options, side by side. No total, no "I accept" box and no signature line. */
  function renderHtml(m, opts) {
    var L = QQ(), e = L.esc, c = m.company || {}, cu = m.customer || {}, b = m.brand || L.brandFor(''), h = [];
    var hex = function (v, d) { return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : d; };
    var para = function (t) { return e(t).split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join(''); };
    h.push('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + e(m.title + (m.number ? ' ' + m.number : '')) + '</title>');
    if (!opts || opts.fonts !== false) h.push('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800&family=Lato:wght@400;700&display=swap">');
    h.push('<style>:root{--pr:' + hex(b.primary, '#1A3057') + ';--ac:' + hex(b.accent, '#BD5728') + '}\n' + CSS + '</style></head><body>');
    h.push('<div class="hdr"><div><div class="co-name">' + e(c.name) + '</div><div class="co-line">' + [c.email, c.phone, c.website].filter(Boolean).map(e).join(' &middot; ') + '</div></div>'
      + '<div class="meta"><b>' + e(m.title) + '</b>' + (m.number ? 'No. ' + e(m.number) + '<br>' : '') + 'Date: ' + e(L.longDate(m.quoteDate)) + '<br>Valid through: ' + e(L.longDate(m.validThrough)) + '</div></div>');
    h.push('<div class="cust"><div><div class="small">Prepared for</div><div class="nm">' + e(cu.name) + '</div>' + e(cu.address) + '</div><div class="r">' + [cu.email, cu.phone].filter(Boolean).map(e).join('<br>') + '</div></div>');
    if (m.intro) h.push(para(m.intro));
    h.push('<p class="lead">This quote has two options. Pick the one you want.</p><div class="two">');
    m.options.forEach(function (o) {
      h.push('<div class="card' + (o.recommended ? ' rec' : '') + '">' + (o.recommended ? '<div class="tag">' + e(m.recommendLabel) + '</div>' : '')
        + '<h2>' + e(o.name) + '</h2><div class="price">' + L.fmtCents(o.cents) + '</div><ul>'
        + o.items.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul>' + (o.terms ? '<div class="pay"><b>Payment terms</b>' + para(o.terms) + '</div>' : '') + '</div>');
    });
    h.push('</div><div class="next"><h2>How to pick</h2><p>Use the link in our email, or call ' + e(m.who || 'us') + (c.phone ? ' at ' + e(c.phone) : '') + '. ' + e(pickMeans(m.who)) + '</p><p>' + FINAL_CONTRACT + '</p></div>');
    if (m.cardFeeNote) h.push('<p class="small">' + e(m.cardFeeNote) + '</p>');
    if (m.photos && m.photos.length) {
      h.push('<div class="pics"><h2>Photos</h2><div class="grid">' + m.photos.map(function (p) {
        return '<div class="ph"><img src="' + e(p.src) + '" alt="' + e(p.caption || 'Photo') + '">' + (p.caption ? '<div class="small">' + e(p.caption) + '</div>' : '') + '</div>';
      }).join('') + '</div></div>');
    }
    h.push('</body></html>');
    return h.join('');
  }

  // ── email ──────────────────────────────────────────────────────────────
  var ASK = 'Reply to this email with any questions.';
  /** -> { subject, text }. The link is not in the words: the server adds it when the email goes out (withLink). */
  function buildEmail(m) {
    var L = QQ(), c = m.company || {}, first = String((m.customer || {}).name || '').split(' ')[0] || 'there';
    var text = ['Hi ' + first + ',',
      'Your quote from ' + (c.name || 'us') + ' is ready. It has two options, and you pick the one you want:',
      m.options.map(function (o, i) { return (i + 1) + '. ' + o.name + ': ' + L.fmtCents(o.cents) + (o.recommended ? ' (' + m.recommendLabel + ')' : ''); }).join('\n'),
      'Both are on the attached PDF, with what each one includes. The prices are good through ' + L.longDate(m.validThrough) + '.',
      'Picking one tells ' + (m.who || 'us') + ' your choice. It isn\u2019t a signature or a payment. ' + FINAL_CONTRACT,
      ASK,
      [String(c.signoff || '').replace(/,\s*Owner$/, ''), c.mailName || c.name, [c.phone, c.email].filter(Boolean).join(' | ')].filter(Boolean).join('\n')
    ].join('\n\n');
    return { subject: m.title + ' from ' + (c.name || 'us') + ': two options' + (m.number ? ' (' + m.number + ')' : ''), text: text };
  }
  /** An email's words for the wording check: that check keeps the everyday name off papers, and the closing line may carry it. */
  function mailWords(text, m) {
    var n = ((m || {}).company || {}).mailName;
    return n ? String(text || '').split('\n').filter(function (l) { return l.trim() !== n; }).join('\n') : String(text || '');
  }
  /** The email with the customer's own page on it, above the closing line (at the end when that line was edited out). */
  function withLink(text, url) {
    var t = String(text || ''), add = 'See both options and make your pick: ' + url, i = t.lastIndexOf(ASK);
    if (t.indexOf(url) !== -1) return t;
    return i === -1 ? t.replace(/\s+$/, '') + '\n\n' + add : t.slice(0, i) + add + '\n\n' + t.slice(i);
  }

  return {
    FLAG: FLAG, IDS: IDS, MAX_NAME: MAX_NAME, MAX_ITEMS: MAX_ITEMS,
    FINAL_CONTRACT: FINAL_CONTRACT, NOT_PICKED: NOT_PICKED, INSURANCE: INSURANCE, OFF: OFF, pickMeans: pickMeans,
    itemsOf: itemsOf, normalize: normalize, read: read, isOpen: isOpen, isPicked: isPicked, validate: validate, insuranceJob: insuranceJob,
    priceWords: priceWords, whoFor: whoFor, buildModel: buildModel, customerText: customerText, version: version,
    toEstimateRecord: toEstimateRecord, updatePatch: updatePatch, asCopy: asCopy, scopeOnLine: scopeOnLine, pickedRecord: pickedRecord,
    renderHtml: renderHtml, buildEmail: buildEmail, withLink: withLink, mailWords: mailWords
  };
});

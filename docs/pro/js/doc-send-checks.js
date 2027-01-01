/**
 * doc-send-checks.js — the fail-closed check a CONTRACT-class document passes
 * before it may be sent or signed (Jo, 2026-11-18, template/liability overhaul,
 * phase 1; design principle 3, "silence never prints as a default promise").
 *
 * A contract with a blank price, property address, homeowner name, contractor
 * mailing address, start or completion, no legal entity name, or a leftover
 * [Bracket Placeholder] / {{unresolved}} token is REFUSED, with a plain list of
 * what is missing. It adds no wording to any document; it only stops a document
 * with a hole from going out.
 *
 * Pure: facts in, a list out. The caller (the doc pre-flight modal and
 * NBDDocGen.generate on the client, sendEstimateEnvelope and the PDF builder on
 * the server) reads the facts from its own source; the rules live here once.
 * Only active behind the feature flag docEvidenceFoundation (default OFF) — the
 * callers decide that, this file never reads a flag.
 *
 * ONE MODULE, TWO COPIES, like ky-insurance-law.js: docs/pro/js/doc-send-checks.js
 * (window.NBDDocSendChecks) and functions/doc-send-checks.js, pinned
 * byte-identical after EOL normalisation by tests/clause-evidence-foundation-2026-11-18.test.js.
 * Edit this one, then copy it over.
 *
 * The estimate check at the end (J-104) reads a finished ESTIMATE instead of a contract, and only lists
 * what it finds.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDDocSendChecks = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // The document types that bind the homeowner: the contract, a proposal signed
  // as the contract, the work authorization, and the server e-sign estimate PDF
  // (type 'estimate_esign': priced, no start/completion line).
  var CONTRACT_CLASS = ['contract', 'proposal', 'work_authorization', 'estimate_esign'];
  // Of those, the ones that print a contract price.
  var PRICED = ['contract', 'proposal', 'estimate_esign'];

  // Phase 5 (flag docClauseSetV1): the forms that carry a name, an address and a signature, and go through the same
  // fail-closed check (no price: none of them is priced; the decking authorization checks its per-sheet price below).
  var P5_CLASS = ['property_condition', 'decking_authorization', 'emergency_services_request', 'final_walkthrough', 'ohio_insurance_ack'];
  function isP5(type) { return P5_CLASS.indexOf(String(type || '')) !== -1; }
  function isContractClass(type) { return CONTRACT_CLASS.indexOf(String(type || '')) !== -1 || isP5(type); }
  function carriesPrice(type) { return PRICED.indexOf(String(type || '')) !== -1; }

  function _blank(v) { return v == null || String(v).replace(/[\s\u00a0]+/g, '') === ''; }

  // A document longer than this is refused, not scanned (review 2026-11-18): the check is
  // linear now, but an unbounded body on the send path is still a cost nobody asked for.
  // Embedded data: URLs (a signed copy carries its signature PNGs inline) do not count toward it and
  // are not scanned (review 2, item 5): a legitimate signed contract with a few signatures can pass
  // 2 MB of base64 and must not be refused for that. Everything else is still bounded.
  var MAX_TEXT = 2 * 1024 * 1024;
  var DATA_URL_END = '"' + "'" + '() <>' + String.fromCharCode(9, 13, 10);
  // One linear pass: from each "data:" that does not continue a word ("metadata:"), skip to the
  // character that ends a URL (quote, paren, space, angle bracket).
  function stripDataUrls(s) {
    var out = [], i = 0, n = s.length;
    while (i < n) {
      var k = s.indexOf('data:', i);
      if (k < 0) { out.push(s.slice(i)); break; }
      out.push(s.slice(i, k + 5));
      if (k > 0 && /[A-Za-z0-9]/.test(s.charAt(k - 1))) { i = k + 5; continue; }
      var j = k + 5;
      while (j < n && DATA_URL_END.indexOf(s.charAt(j)) < 0) j++;
      i = j;
    }
    return out.join('');
  }
  // The text the bound and the scan apply to: unchanged when already within the bound.
  function measured(html) {
    var s = String(html == null ? '' : html);
    return s.length > MAX_TEXT ? stripDataUrls(s) : s;
  }
  function tooLarge(html) { return measured(html).length > MAX_TEXT; }

  var ENT = [[/&nbsp;/g, ' '], [/&amp;/g, '&'], [/&#39;/g, "'"], [/&quot;/g, '"']];

  // The text of a rendered document with the markup, <script>/<style> bodies and comments
  // removed, in ONE linear pass (review 2026-11-18). A '<' only opens a tag when a tag
  // follows (letter, '/', '!' or '?') AND a '>' closes it; a stray '<' ("a < b") is text, so
  // it can no longer swallow a later [Placeholder]. keepTags leaves the tags in (a raw scan
  // that still skips script/style/comments).
  function strip(html, keepTags) {
    var src = String(html == null ? '' : html);
    // ASCII-only lowercase: it never changes the string's length, so offsets into `low` are offsets into
    // `src` (toLowerCase() maps 'İ' to two code units and shifted every later index; review 2, item 6).
    var low = src.replace(/[A-Z]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 32); });
    var out = [];
    var i = 0, n = src.length;
    var gtGone = false;            // no '>' left anywhere ahead: every later '<' is text
    var noClose = { script: false, style: false };
    while (i < n) {
      var lt = src.indexOf('<', i);
      if (lt < 0) { out.push(src.slice(i)); break; }
      if (lt > i) out.push(src.slice(i, lt));
      var c = src.charAt(lt + 1);
      if (src.substr(lt, 4) === '<!--') {
        var ce = src.indexOf('-->', lt + 4);
        out.push(' ');
        if (ce < 0) { i = n; } else { i = ce + 3; }
        continue;
      }
      var isTagStart = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '/' || c === '!' || c === '?';
      if (!isTagStart || gtGone) { out.push('<'); i = lt + 1; continue; }
      var gt = src.indexOf('>', lt + 1);
      if (gt < 0) { gtGone = true; out.push('<'); i = lt + 1; continue; }
      var block = '';
      if (low.substr(lt, 7) === '<script' && /[\s>\/]/.test(low.charAt(lt + 7))) block = 'script';
      else if (low.substr(lt, 6) === '<style' && /[\s>\/]/.test(low.charAt(lt + 6))) block = 'style';
      if (block && !noClose[block]) {
        var close = low.indexOf('</' + block, gt + 1);
        if (close >= 0) {
          var cgt = src.indexOf('>', close);
          out.push(' ');
          i = cgt < 0 ? n : cgt + 1;
          continue;
        }
        noClose[block] = true;   // no closer ahead: later ones have none either (keeps this linear)
      }
      out.push(keepTags ? src.slice(lt, gt + 1) : ' ');
      i = gt + 1;
    }
    return out.join('');
  }

  // Visible text of a rendered document: no <script>/<style>, no tags.
  function visibleText(html) {
    var t = strip(html, false);
    for (var k = 0; k < ENT.length; k++) t = t.replace(ENT[k][0], ENT[k][1]);
    return t.replace(/\s+/g, ' ');
  }

  // {{token}} and [Capitalised Words] (a template's "fill me in" marker). "[ ]" and
  // "[x]" checkboxes and lowercase brackets are not placeholders.
  var BRACE_RE = /\{\{[^{}]{1,60}\}\}/g;
  var BRACKET_RE = /\[[A-Z][A-Za-z0-9 #\/.'&-]{1,40}\]/g;

  /**
   * The distinct placeholder tokens left in rendered text or HTML: in the visible text, and
   * in the raw markup with only script/style/comments removed (so a token in an attribute is
   * not missed). Over MAX_TEXT it returns [] and contractGaps reports the size instead.
   */
  function placeholdersIn(htmlOrText) {
    var body = measured(htmlOrText);
    if (body.length > MAX_TEXT) return [];
    var found = [];
    [visibleText(body), strip(body, true)].forEach(function (t) {
      (t.match(BRACE_RE) || []).concat(t.match(BRACKET_RE) || []).forEach(function (m) {
        if (found.indexOf(m) === -1) found.push(m);
      });
    });
    return found;
  }

  /**
   * The gaps that stop a contract-class document.
   * f = {
   *   type            document type ('contract' | 'proposal' | 'work_authorization')
   *   priceCents      integer cents, or null/undefined when blank   (priced types only)
   *   address         property address
   *   homeownerName
   *   mailingAddress  the contractor's mailing address
   *   needsMailingAddress  true when this document prints the cancellation notice/forms
   *   entityName      the contractor's legal entity name
   *   startDate, estimatedCompletion   (type 'contract' only)
   *   text            the rendered document (HTML or text), scanned for placeholders
   *   clauseConfigMissing  Company Profile payment-term fields the printed clauses need and lack (clause set v1)
   * }
   * -> [{ code, message }]  ([] = clear to send)
   */
  function contractGaps(f) {
    var x = f || {};
    var out = [];
    function gap(code, message) { out.push({ code: code, message: message }); }
    var cents = x.priceCents;
    if (carriesPrice(x.type) && !(typeof cents === 'number' && isFinite(cents) && cents > 0)) {
      gap('price', 'The contract price is blank or $0.00.');
    }
    if (_blank(x.address)) gap('address', 'The property address is blank.');
    if (_blank(x.homeownerName)) gap('homeownerName', 'The homeowner name is blank.');
    if (x.needsMailingAddress && _blank(x.mailingAddress)) {
      gap('mailingAddress', 'The company mailing address is not set (Company Profile, Mailing Address).');
    }
    if (_blank(x.entityName)) gap('entityName', 'The company legal entity name is not set (Company Profile).');
    // Co-owners (flag docClauseSetV1, Jo's decision Q52): the caller passes secondOwnerName only when the flag is on and the
    // lead lists a second owner, and signerRoles when it knows who signs. Every owner on record signs.
    if (!_blank(x.secondOwnerName) && Array.isArray(x.signerRoles) && x.signerRoles.indexOf('homeowner2') === -1) {
      gap('coOwner', 'The lead lists a second owner (' + String(x.secondOwnerName).trim().slice(0, 80) + ') but only one homeowner signs. Add the co-owner as a signer so every owner on record signs.');
    }
    // Phase 5: the Ohio insurance acknowledgment is for Ohio only (Kentucky insurance jobs use the Kentucky notices and forms). An unreadable state fails closed.
    if (String(x.type || '') === 'ohio_insurance_ack' && String(x.state || '').toUpperCase() !== 'OH') {
      gap('ohioOnly', 'This acknowledgment is for Ohio properties only. Kentucky insurance jobs use the Kentucky notices and forms in the contract and the Notice of Right to Cancel.');
    }
    if (String(x.type || '') === 'contract') {
      if (_blank(x.startDate)) gap('startDate', 'The start date is blank.');
      if (_blank(x.estimatedCompletion)) gap('estimatedCompletion', 'The estimated completion is blank.');
    }
    // Clause set v1 (flag docClauseSetV1): a printed clause needs a Company Profile number that is not set.
    (Array.isArray(x.clauseConfigMissing) ? x.clauseConfigMissing : []).forEach(function (field) {
      gap('clauseConfig', 'Set ' + field + ' in Company Profile.');
    });
    if (tooLarge(x.text)) gap('tooLarge', 'The document is too large to check (over 2 MB). Shorten it or remove embedded images, then try again.');
    var cfgMissing = Array.isArray(x.clauseConfigMissing) ? x.clauseConfigMissing : [];
    placeholdersIn(x.text).forEach(function (tok) {
      // an unset clause number is already reported by name above
      if (cfgMissing.indexOf(tok.slice(2, -2)) !== -1) return;
      gap('placeholder', 'The document still has a placeholder: ' + tok);
    });
    return out;
  }

  /** One rep-facing sentence for a list of gaps ('' when there are none). */
  function describeGaps(gaps) {
    if (!gaps || !gaps.length) return '';
    return 'This document cannot be sent or signed yet. ' + gaps.map(function (g) { return g.message; }).join(' ');
  }

  // ═══ The estimate check (J-104, 2026-12-29) ═══
  // What an ESTIMATE document is read for before the rep opens it: the printed rows and words of the finished
  // paper, held against the facts the caller passes. Same shape as contractGaps (facts in, a list out), but it
  // never refuses anything: docs/pro/js/estimate-check.js shows the list and the rep decides. No rate or price
  // lives here: the company's own saved rates arrive with the facts. Not behind the contract flags.

  // The two locked sentences, exactly as the wording reference has them. Not read from estimate-config.js on
  // purpose: an edit there that changes the sentence is one of the things this looks for.
  var LOCKED = {
    pledge: 'Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly in your estimate.',
    finalContract: 'Work will begin only after the homeowner and the contractor sign the final contract.'
  };

  // Visible text with every numeric entity read too (Handlebars writes ' as &#x27;).
  function printedText(html) {
    return visibleText(measured(html)).replace(/&#(x[0-9a-f]+|\d+);/gi, function (m, code) {
      var n = /^x/i.test(code) ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return n > 0 && n <= 0xffff ? String.fromCharCode(n) : m;
    }).replace(/&mdash;/g, '\u2014').replace(/&ndash;/g, '\u2013').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/[\s\u00a0]+/g, ' ').trim();
  }

  // "$1,234.50" -> 123450, "\u2212$25.00" -> -2500; null when the cell is not an amount.
  function amountCents(s) {
    var m = /^([\u2212-]?)\s*\$\s*([\d,]+(?:\.\d{1,2})?)$/.exec(String(s == null ? '' : s).trim());
    return m ? (m[1] ? -1 : 1) * Math.round(parseFloat(m[2].replace(/,/g, '')) * 100) : null;
  }

  /** The table rows of a printed document -> [{ desc, qty, total, cells }]. qty null = no quantity printed. */
  function printedRows(html) {
    var body = measured(html);
    if (body.length > MAX_TEXT) return [];
    return strip(body, true).split(/<tr\b/i).slice(1).map(function (tr) {
      var cells = tr.split(/<\/tr>/i)[0].split(/<td\b/i).slice(1).map(function (td) {
        var inner = td.slice(td.indexOf('>') + 1).split(/<\/td>/i)[0];
        // A line's name is the bold text at the head of its cell; reasons, notes and flags follow it.
        var bold = /^\s*<strong>([\s\S]*?)<\/strong>/i.exec(inner);
        return { text: printedText(inner), name: printedText(bold ? bold[1] : inner) };
      });
      var at = -1;
      cells.forEach(function (c, i) {
        if (amountCents(c.text) != null || !/[a-z]/i.test(c.name)) return;
        if (at < 0 || c.name.length > cells[at].name.length) at = i;
      });
      if (at < 0) return null;
      var after = cells.slice(at + 1), qm = after.length ? /^-?[\d,]*\.?\d+/.exec(after[0].text) : null;
      return { desc: cells[at].name, qty: qm ? parseFloat(qm[0].replace(/,/g, '')) : null,
        total: after.length ? after[after.length - 1].text : '', cells: cells.length };
    }).filter(Boolean);
  }

  // Left at $0 on purpose: the row says so, or it is a size the job does not use ("0 EA").
  var FREE_RE = /\b(?:included|optional|no charge|no cost|free(?!-?standing))\b/i;
  function zeroRow(r) {
    var cents = amountCents(r.total);
    // The Itemized copy prints a zero price as a dash. A shorter row (a subtotal, a label) is not a line.
    if (cents !== 0 && !(cents == null && r.total === '\u2014' && r.cells >= 5 && r.qty > 0)) return false;
    return r.qty !== 0 && !FREE_RE.test(r.desc) && !FREE_RE.test(r.total);
  }

  var DANGLING = /(?:[,\/&:;\u2014\u2013-]|\b(?:and|or|with|the|of|to|for|a|an|at|by|from|per|including|includes))$/i;
  // The end of a description is missing: a saved name goes on past it, or it stops mid-thought.
  function cutOff(desc, names) {
    var d = String(desc || '').replace(/\s+/g, ' ').trim();
    if (!d) return false;
    if (/(?:\u2026|\.\.\.)$/.test(d)) return true;
    if ((d.match(/\(/g) || []).length > (d.match(/\)/g) || []).length) return true;
    if (DANGLING.test(d)) return true;
    var all = (names || []).map(function (n) { return String(n || '').replace(/\s+/g, ' ').trim(); });
    if (all.indexOf(d) !== -1) return false;
    // A bracketed catalog note ("(Class 4, ...)") is dropped on purpose, so that is not a cut.
    return all.some(function (n) { return n.length > d.length && n.indexOf(d) === 0 && !/^\s*[(\[]/.test(n.slice(d.length)); });
  }

  // Words that only belong on the company's own copies. "Unit price", the Itemized copy's Labor column,
  // "Overhead", "Profit" and "Replacement Cost Value" are printed for customers on purpose and are not here.
  var COST_RE = new RegExp('\\b(?:(?:our|my|crew|labou?r|materials?|unit|buy|hard|sub|subcontractor|contractor) costs?'
    + '|cost (?:basis|to us|price)|(?:supplier|dealer|distributor|wholesale|contractor)(?:\'s)? (?:costs?|prices?|pricing|rates?)'
    + '|(?:crew|sub|subcontractor) (?:pay|rate)|gross (?:profit|margin)|mark-?ups?|(?:profit|net|our|job) margin|margin (?:floor|percent|%))(?![a-z])', 'i');

  // The words around a hit, cut at whole words.
  function around(text, m) {
    var s = m.index > 30 ? text.indexOf(' ', m.index - 30) + 1 : 0, end = m.index + m[0].length;
    var e = end + 30 < text.length ? Math.max(end, text.lastIndexOf(' ', end + 30)) : text.length;
    return (s ? '\u2026 ' : '') + text.slice(Math.min(s, m.index), e).trim() + (e < text.length ? ' \u2026' : '');
  }
  function perSq(n) { return '$' + (Math.round(Number(n) * 100) / 100).toLocaleString('en-US'); }
  function short(s) { s = String(s); return s.length > 60 ? s.slice(0, 57).trim() + '...' : s; }
  function has(text, sentence) { return text.toLowerCase().indexOf(String(sentence).replace(/\s+/g, ' ').trim().toLowerCase()) !== -1; }

  /**
   * What to look at on one estimate document. f = {
   *   html | text        the finished paper; rows = its lines when it has no HTML table (the jsPDF export)
   *   lines              [{ name, costCents, priceCents }] the estimate's own lines
   *   needs              { pledge, finalContract, entity, email }: what this paper must carry (the last two are the
   *                      company's own name and address to look for); a blank or missing one is not looked for
   *   rates              { loaded, rows: [{ label, used, saved }] } per-square rates; null = not a per-square price
   *   permitNeeded       true | false | null (not answered)
   *   roofMin            { sq, sqft } when the job was billed at the company's minimum
   *   known              codes this paper's own template cannot pass yet (nothing the rep can fix)
   * } -> [{ code, message, note }]   note = tell, don't ask
   */
  function estimateFindings(f) {
    var x = f || {}, out = [], known = x.known || [], needs = x.needs || {};
    function add(code, message) { out.push({ code: code, message: message, note: known.indexOf(code) !== -1 }); }
    var source = x.text != null ? x.text : x.html;
    if (tooLarge(source)) { add('tooLarge', 'This estimate is too large to check. Read it through before it goes out.'); return out; }
    var text = printedText(source), rows = x.rows || printedRows(x.html);
    var lines = Array.isArray(x.lines) ? x.lines : [];
    var names = lines.map(function (l) { return l.name; });

    // 1. a line at $0.00
    rows.filter(zeroRow).forEach(function (r) {
      add('zeroLine', '"' + short(r.desc) + '" shows $0.00. Add its price, or put "Included" or "Optional" in its name if that is right.');
    });
    // 2. a description with its end missing
    rows.filter(function (r) { return cutOff(r.desc, names); }).forEach(function (r) {
      add('cutOff', '"' + short(r.desc) + '" looks cut off. Check the full description.');
    });
    // 3. the two locked sentences
    if (needs.pledge && !has(text, LOCKED.pledge)) add('pledge', 'The warranty sentence is missing or changed. It should read: "' + LOCKED.pledge + '"');
    if (needs.finalContract && !has(text, LOCKED.finalContract)) add('finalContract', 'The final contract sentence is missing or changed. It should read: "' + LOCKED.finalContract + '"');
    // 4. the word "matching"
    var mm = /\bmatching\b/i.exec(text);
    if (mm) add('matching', 'The word "matching" is on this estimate: "' + around(text, mm) + '" Take it out.');
    // 5. the price per square against the company's own saved rates
    if (x.rates) {
      if (!x.rates.loaded) add('ratesNotLoaded', 'Your saved prices have not loaded, so the price per square could not be checked. Reload the page and open the estimate again.');
      else (x.rates.rows || []).forEach(function (r) {
        var used = Number(r.used), saved = Number(r.saved);
        if (r.used == null || r.saved == null || r.saved === '' || !isFinite(used) || !isFinite(saved)) return;
        if (Math.round(used * 100) !== Math.round(saved * 100)) {
          add('tierRate', r.label + ' is priced at ' + perSq(used) + ' a square. Your saved price is ' + perSq(saved) + '. Nothing was changed.');
        }
      });
    }
    // 6. a permit on a job marked "no permit"
    if (x.permitNeeded === false) {
      // Once: the Itemized copy lists the same permit again with its subtotal and its reason.
      var permit = rows.filter(function (r) { return /\bpermits?\b/i.test(r.desc) && r.qty !== 0; })[0];
      if (permit) add('permitLine', '"' + short(permit.desc) + '" is on this estimate, but the job is marked as needing no permit. Take the line off, or change the permit answer.');
      if (/\bwe pull the roofing permit\b|\bpermits included where required\b/i.test(text)) {
        add('permitWording', 'The standard permit sentence prints, but the job is marked as needing no permit.');
      }
    }
    // 7. who the estimate is from
    if (needs.entity && !has(text, needs.entity)) add('entity', 'The company legal name (' + needs.entity + ') is not on this estimate.');
    if (needs.email && !has(text, needs.email)) add('email', 'The company email (' + needs.email + ') is not on this estimate.');
    // 8. our cost: the words for it, or a line printed at it
    var cm = COST_RE.exec(text);
    if (cm) add('costWord', 'This may show a cost or margin the customer should not see: "' + around(text, cm) + '"');
    rows.forEach(function (r) {
      var cents = amountCents(r.total);
      if (!(cents > 0)) return;
      var same = lines.filter(function (l) { return String(l.name || '').trim() === r.desc; });
      if (same.length && same.some(function (l) { return l.costCents === cents && l.priceCents !== cents; })
        && !same.some(function (l) { return l.priceCents === cents; })) {
        add('costShown', '"' + short(r.desc) + '" is printed at our cost, not at its price.');
      }
    });
    // 9. the minimum, with the roof size it stands on
    if ((x.roofMin && x.roofMin.sq) || /\bminimum pricing applies\b/i.test(text)) {
      if (!/\broof size used for this estimate: [\d,.]+ square feet\b/i.test(text)) {
        add('roofSize', 'Minimum pricing applies, but the roof size used is not on the estimate.');
      }
    }
    return out;
  }

  // ── what a paper to sign was made from (Lincoln, 2026-12-31 and 2027-01-01) ──
  // One stamp, taken when the paper is made and carried by its signing link. While anything in it has changed since, the
  // paper is not sent, opened or signed on any route (functions/signed-work.js; document-generator.js storedDocHooks on
  // the rep's phone). It holds versions, not the words themselves.
  var STAMPED = ['contract', 'proposal', 'payment_agreement', 'work_authorization'];
  function _mod(global, file) { return typeof window !== 'undefined' ? window[global] : require(file); }
  function _rows() { return _mod('NBDCustomerEstimateRows', './customer-estimate-rows'); }
  function _law() { return _mod('NBDJurisdiction', './ky-insurance-law'); }

  var STATES = { ohio: 'oh', kentucky: 'ky', indiana: 'in' };
  // Capitals, punctuation, a country at the end and a ZIP+4 are only how an address is written. Anything else is the address.
  function _addrKey(v) {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/ (usa|us|united states( of america)?)$/, '')
      .replace(/( \d{5}) \d{4}$/, '$1').replace(/ (ohio|kentucky|indiana)(?= \d{5}$|$)/, function (m, w) { return ' ' + STATES[w]; });
  }
  /** The estimate's address and the customer's; a city, state or ZIP kept in its own box counts as part of the customer's. */
  function _addresses(est, lead) {
    var l = lead || {}, e = est || {}, full = _addrKey(l.address || l.propertyAddress);
    [l.city, l.state, l.zip || l.zipCode].forEach(function (p) {
      var k = _addrKey(p).replace(/^(\d{5}) \d{4}$/, '$1');
      k = STATES[k] || k;
      if (k && (' ' + full + ' ').indexOf(' ' + k + ' ') === -1) full = (full + ' ' + k).trim();
    });
    return { est: _addrKey(e.addr || e.address).slice(0, 300), lead: full.slice(0, 300) };
  }
  // Nothing to go by: no address, a stand-in for one, or a state and a ZIP code that don't belong together.
  function _addrUnclear(now, lead, est) {
    var a = now.lead || now.est;
    return a.split(' ').length < 2 || /^(tbd|unknown|pending|none|to be)\b/.test(a) || _law().classifyLead(lead, est).conflict === true;
  }
  // customer-estimate-rows.js writes and compares a version of any value; `rows` is one of the fields it reads.
  function _version(v) { return _rows().pricedFingerprint({ rows: v }); }
  function _text(v) { return String(v || '').replace(/\s+/g, ' ').trim(); }
  function _price(est) { return _rows().pricedFingerprint(Object.assign({}, est, { claim: null })); }
  function _claim(est) { return _rows().signedPriceSnapshot({ claim: (est && est.claim) || {} }).claim; }
  function _pay(est) {
    var p = (est && est.depositPlan) || null;
    return p ? _version([p.rule, p.mode, p.depositCents, p.balanceCents, p.override || null]) : null;
  }
  function _terms(est) { var e = est || {}; return _version([e.workKind || null, e.warrantyKind || null, e.warrantyParts || null, _text(e.exclusions)]); }
  // What the scope line prints: the customer's own, or the estimate's description when there is none.
  function _scope(est, lead) { return _version(_text((lead && lead.scopeOfWork) || (est && est.description))); }
  function _ins(est, lead) { var c = _law().classifyLead(lead, est); return { state: c.state, insurance: c.insurance === true, ky: c.kyInsurance === true }; }

  /**
   * The stamp of a paper made from `est` (null = no estimate) for `lead`. id: the estimate's, when est does not carry it.
   * `stands` is the version of what was signed, on an estimate signed before this paper was made: a payment agreement or a
   * work authorization stands on that.
   */
  function paperStamp(est, lead, id) {
    var R = _rows(), e = est || null, signed = e && R.hasSignedPrice(e) ? R.signedView(e) : null;
    return {
      v: 1, estimateId: e ? (id || e.id || null) : null,
      price: e ? _price(e) : null, stands: signed ? _price(signed) : null, claim: e ? _claim(e) : null, pay: _pay(e), paySigned: signed ? _pay(signed) : null,
      terms: _terms(e), scope: _scope(e, lead), addr: _addresses(e, lead), ins: _ins(e, lead)
    };
  }

  /**
   * Pure. Why a paper with this stamp may not be signed on the estimate and the customer as they are now, or ''.
   *   'unstamped' made before stamps | 'gone' its estimate was deleted | 'address' | 'price' | 'terms' | 'scope' | 'insurance'
   *   'unclear' the address is the one it was made for, but there is nothing to go by in it: blank, or a state and a ZIP code
   *   that don't agree (the package page can be read then, and has its own rule: deal-terms-hold.js)
   *   'other' it was made from a different estimate than o.bills, the one this signature is billed on
   * o.terms: a payment agreement or work authorization, which stands on the signed price once there is one.
   * o.price === false: the route checks its own price (the package page, deal-acceptance.js).
   * An insurer's figure that came in after the paper is not a change to it: the paper says those numbers are still to come.
   */
  function paperMoved(stamp, est, lead, o) {
    var s = stamp, opt = o || {};
    if (!s || typeof s !== 'object' || s.v !== 1 || !s.addr || !s.ins) return 'unstamped';
    var e = est && est.deleted !== true ? est : null;
    if (s.estimateId && !e) return 'gone';
    if (opt.bills && opt.bills !== s.estimateId) return 'other';
    var now = _addresses(e, lead), other = { est: 'lead', lead: 'est' };
    // A blank filled in with the address the paper already had is the same address.
    if (['est', 'lead'].some(function (k) { return now[k] !== s.addr[k] && !(!s.addr[k] && now[k] && now[k] === s.addr[other[k]]); })) return 'address';
    if (opt.price !== false && _addrUnclear(now, lead, e)) return 'unclear';
    var ins = _ins(e, lead);
    if (ins.insurance !== s.ins.insurance || ins.ky !== s.ins.ky || ins.state !== s.ins.state) return 'insurance';
    if (_scope(e, lead) !== s.scope) return 'scope';
    if (!e) return '';
    if (_terms(e) !== s.terms) return 'terms';
    if (opt.price === false) return '';
    var R = _rows(), signed = opt.terms && R.hasSignedPrice(e), on = signed ? R.signedView(e) : e;
    if (_price(on) !== (signed && s.stands ? s.stands : s.price)) return 'price';
    var was = s.claim || {}, c = _claim(on) || {}, late = false;
    var moved = ['deductible', 'acv'].some(function (k) { if (was[k] == null) { late = late || c[k] != null; return false; } return c[k] !== was[k]; });
    if (moved) return 'price';
    var pay = signed && s.stands ? s.paySigned : s.pay;   // none = saved before plans were kept with an estimate
    return !late && pay && _pay(on) !== pay ? 'terms' : '';
  }

  // What the rep reads when a paper can't be sent, signed in person or filed.
  var PAPER_WHY = {
    unstamped: 'This was made before NBD Pro kept what a paper was made from, so it can’t be checked. Make it again.',
    gone: 'The estimate this was made from was deleted. Make a new one from the estimate you want signed.',
    address: 'The address changed after this was made. Make it again.',
    unclear: 'The address on this customer is missing, or its state and ZIP code don’t match. Correct it, then make this again.',
    price: 'The price on the estimate changed after this was made. Make it again.',
    terms: 'The work, warranty or payment terms on the estimate changed after this was made. Make it again.',
    scope: 'The scope of work changed after this was made. Make it again.',
    insurance: 'The state or the insurance claim on this customer changed after this was made. Make it again.',
    other: 'This was made from a different estimate than the one this customer is billed on. Make it again from that estimate.'
  };
  function paperWhy(code) { return PAPER_WHY[code] || ''; }

  var OUT_OF_DATE = 'OUT OF DATE — DO NOT SIGN';
  /**
   * An out-of-date paper still opens to read. Every page, on screen and printed, says so, and there is nothing to sign on
   * it. Text in, text out: the same on the server (portal.js) and in the browser (customer-doc-open.js).
   */
  function markOutOfDate(html) {
    var ink = 'color:#8B1A1A;-webkit-print-color-adjust:exact;print-color-adjust:exact;text-align:center;font:700 ';
    var css = '<style data-nbd-outdated>.nbd-outdated-bar{' + ink + '18px/1.35 Arial,sans-serif;border:2px solid #8B1A1A;padding:10px;margin:0 0 14px}'
      // A fixed element prints again on every page.
      + '.nbd-outdated-mark{' + ink + '44px/1.2 Arial,sans-serif;position:fixed;left:0;right:0;top:42%;transform:rotate(-24deg);opacity:.28;pointer-events:none;z-index:2147483000}'
      + '[data-nbd-sig],.signature-block,.signature-line,.sig-line,.sig-field,.sig-underline{display:none!important}</style>';
    var add = css + '<div class="nbd-outdated-bar" role="note">' + OUT_OF_DATE + '</div><div class="nbd-outdated-mark" aria-hidden="true">' + OUT_OF_DATE + '</div>';
    var s = String(html || '').replace(/<script\b[^>]*signature-widget\.js[^>]*>\s*<\/script>/gi, '');
    var body = /<body\b[^>]*>/i.exec(s), at = body ? body.index + body[0].length : 0;
    return s.slice(0, at) + add + s.slice(at);
  }

  return {
    CONTRACT_CLASS: CONTRACT_CLASS.slice(),
    isContractClass: isContractClass,
    isP5: isP5,
    P5_CLASS: P5_CLASS.slice(),
    carriesPrice: carriesPrice,
    tooLarge: tooLarge,
    MAX_TEXT: MAX_TEXT,
    visibleText: visibleText,
    placeholdersIn: placeholdersIn,
    contractGaps: contractGaps,
    describeGaps: describeGaps,
    LOCKED: LOCKED,
    printedText: printedText,
    printedRows: printedRows,
    cutOff: cutOff,
    estimateFindings: estimateFindings,
    STAMPED: STAMPED.slice(),
    paperStamp: paperStamp,
    paperMoved: paperMoved,
    paperWhy: paperWhy,
    markOutOfDate: markOutOfDate,
    OUT_OF_DATE: OUT_OF_DATE
  };
});

/**
 * estimate-customer-link.js — an estimate and its customer (2026-12-10).
 *
 * Loaded on demand with the `estimates` bundle (script-loader.js), never at
 * start-up. Called only at event time by estimate-v2-ui.js and
 * estimate-entry.js, so its place in the bundle is not load-bearing.
 *
 *   ask(opts)          one small dialog above the estimate builder
 *   openCardLeadId()   the customer whose card is OPEN right now, else null
 *   unsavedLabel(d)    who an unsaved estimate is for, in words
 *   findMatches / contactPlan / leadPatch …   the rules, pure (no page)
 *   resolveCustomer(id)   one customer: memory, the list once it loads, one read
 *   suggest(ctx)          "Who is this estimate for?": pick, search or create
 *   syncContact(ctx)      a typed email / phone onto the customer (asks first
 *                         when the record has a different one)
 *   assign(estimateId, customerId|null, opts)   Assign / Unassign for every
 *                         list: lock check, the customer's email and phone onto
 *                         the estimate, the old customer's job value, the deal
 *   pickAndAssign(estimateId, est)   the card above, then assign
 *
 * Every piece of text is placed with textContent: a typed name never becomes
 * markup. Nothing here logs. Writes: applyContact (one updateDoc on
 * leads/{id} with a few contact keys); assign (the dashboard's own assign, one
 * small updateDoc on estimates/{id}, and one on the OLD customer's leads doc
 * with primaryEstimateId / jobValue only).
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDEstimateCustomerLink = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  function str(v) { return typeof v === 'string' ? v.trim() : ''; }

  // The name on an unsaved estimate, else its address, else ''.
  function unsavedLabel(draft) {
    var c = (draft && draft.customer) || {};
    return str(c.name) || str(c.address);
  }

  // ── matching (D1): pure, no page ──────────────────────────────────

  // Last ten digits, or '' when there are fewer: for comparing only.
  function normPhone(s) {
    var d = String(s == null ? '' : s).replace(/\D+/g, '');
    return d.length < 10 ? '' : d.slice(-10);
  }
  // The match key the customer form stamps (_saveLead): for writing only.
  function phoneDigits(s) {
    return String(s || '').replace(/\D/g, '').replace(/^1/, '').slice(-10);
  }
  function normEmail(s) {
    var e = str(s).toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
  }
  // Same answer as LeadDedup._normAddress (lead-dedup.js is not on the customer
  // page, so this is its own copy; the logic suite compares the two).
  var STREET = { st: 'street', rd: 'road', ave: 'avenue', av: 'avenue', blvd: 'boulevard', dr: 'drive', ln: 'lane', ct: 'court',
    cir: 'circle', pl: 'place', pkwy: 'parkway', hwy: 'highway', ter: 'terrace', sq: 'square', tr: 'trail', trl: 'trail' };
  function normAddress(a) {
    if (!a) return '';
    var s = String(a).toLowerCase().trim();
    var head = (s.split(',')[0] || '').trim();
    if (!(/\d/.test(head) && /[a-z]/.test(head))) return '';   // a town alone is nobody's address
    if (s.indexOf(',') > -1) s = head;
    s = s.replace(/\s+(apt|apartment|unit|suite|ste|#)\.?\s*[\w-]+$/i, '');
    return s.split(/\s+/).map(function (w) {
      var bare = w.replace(/\.+$/, '');
      return Object.prototype.hasOwnProperty.call(STREET, bare) ? STREET[bare] : bare;
    }).join(' ').trim().replace(/\s+/g, ' ');
  }

  function displayName(c) {
    c = c || {};
    return (str(c.firstName) + ' ' + str(c.lastName)).trim()
      || str(c.name) || str(c.customerName) || str(c.businessName) || str(c.company);
  }
  function displayAddress(c) {
    c = c || {};
    if (str(c.address)) return str(c.address);
    if (str(c.propertyAddress)) return str(c.propertyAddress);   // the order the builder's _savedAddressOf reads
    return [str(c.street), str(c.city), (str(c.state) + ' ' + str(c.zip)).trim()].filter(Boolean).join(', ');
  }
  function splitName(full) {
    var w = str(full).split(/\s+/).filter(Boolean);
    return { firstName: w[0] || '', lastName: w.slice(1).join(' ') };
  }

  var PHONE_KEYS = ['phoneDigits', 'phone', 'phone2', 'altPhone', 'mobilePhone', 'secondaryPhone'];
  function phonesOf(c) {
    return PHONE_KEYS.map(function (k) { return normPhone(c[k]); }).filter(Boolean);
  }
  // The number to show for a customer: the main one, else the first kept under
  // another key (second, alternate, mobile, secondary), else the one that exists
  // only as the match key (phoneDigits; formatted here, for display). Text only.
  function phoneOf(c) {
    c = c || {};
    for (var i = 1; i < PHONE_KEYS.length; i++) { if (str(c[PHONE_KEYS[i]])) return str(c[PHONE_KEYS[i]]); }
    var k = normPhone(c.phoneDigits);
    return k ? '(' + k.slice(0, 3) + ') ' + k.slice(3, 6) + '-' + k.slice(6) : '';
  }
  // Is this number (10 digits) kept as text under a key other than phoneDigits and phone?
  function heldUnderOther(c, digits) {
    return PHONE_KEYS.slice(2).some(function (k) { return normPhone(c[k]) === digits; });
  }
  // The number that must find a place when the main one is replaced: the main
  // phone, else a number that exists only as the match key. '' when nothing
  // needs one (no number, or every number is already kept under its own key).
  function numberToKeep(c) {
    if (str(c.phone)) return str(c.phone);
    var k = normPhone(c.phoneDigits);
    return k && !heldUnderOther(c, k) ? phoneOf({ phoneDigits: k }) : '';
  }
  function emailsOf(c) {
    return [c.email].concat(Array.isArray(c.altEmails) ? c.altEmails : []).map(normEmail).filter(Boolean);
  }
  // The email to show for a customer: the first one that is an email, the main one
  // before the second ones. Where none is, the main one's text (so the rep can see
  // what is on record and fix it or clear it). Text only.
  function emailOn(c) {
    if (normEmail(c.email)) return str(c.email);
    var alts = Array.isArray(c.altEmails) ? c.altEmails : [];
    for (var i = 0; i < alts.length; i++) { if (normEmail(alts[i])) return str(alts[i]); }
    return str(c.email);
  }

  // A unit written after the street with no number ("Apt B", "Suite C", "Rear"):
  // the FIRST word is a unit word, as a whole word, and it stands alone or has a
  // label of one or two letters; or the part is one letter ("B", "#C"). A town
  // that merely starts like one (Lot Springs, Upper Arlington, Floral Park) is not
  // a unit: skipping a real town would leave that side with none, and a street
  // with no town matches every town.
  var UNIT_WORDS = ['apt', 'apartment', 'unit', 'suite', 'ste', 'bldg', 'building', 'fl', 'floor', 'lot', 'rear', 'upper', 'lower', 'basement'];
  function isUnitPart(w) {
    if (w.length === 1 && w[0].length === 1) return true;
    return w.length > 0 && w.length <= 2 && UNIT_WORDS.indexOf(w[0]) !== -1 && (w.length === 1 || w[1].length <= 2);
  }
  // The town of an address, to tell one street in two towns apart: { zip, city },
  // each '' when the address names none. Read from the parts after the street
  // ("street, city, ST 12345"); a part with a digit left in it, or a unit with
  // none (see isUnitPart), is not a city.
  function townOf(a) {
    var out = { zip: '', city: '' };
    String(a == null ? '' : a).toLowerCase().split(',').slice(1).forEach(function (part) {
      var z = part.match(/\b(\d{5})(?:-\d{4})?\b/);
      if (z && !out.zip) out.zip = z[1];
      var w = part.replace(/\b\d{5}(?:-\d{4})?\b/g, ' ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
      if (isUnitPart(w)) return;
      if (w.length > 1 && /^[a-z]{2}$/.test(w[w.length - 1])) w.pop();   // the state
      if (!out.city && w.length && !(w.length === 1 && /^[a-z]{2}$/.test(w[0])) && !/\d/.test(w.join(' '))) out.city = w.join(' ');
    });
    return out;
  }
  // Same street, same place? Only when BOTH sides carry a town does it count: the
  // same ZIP is the same place, and so is the same city. A side with no town (a
  // street typed alone) keeps the street-only match.
  function sameTown(typedAddress, customer) {
    var t = townOf(typedAddress), k = townOf(displayAddress(customer));
    if (!k.zip) k.zip = (String(customer.zip == null ? '' : customer.zip).match(/\d{5}/) || [''])[0];
    if (!k.city) k.city = townOf(', ' + str(customer.city)).city;   // the customer's own city field
    var zip = t.zip && k.zip ? t.zip === k.zip : null;
    var city = t.city && k.city ? t.city === k.city : null;
    if (zip === true) return true;
    if (city !== null) return city;
    return zip !== false;
  }

  // typed = { phone, email, address }. Exact matches only, at most five.
  function findMatches(typed, customers) {
    typed = typed || {};
    var p = normPhone(typed.phone), e = normEmail(typed.email), a = normAddress(typed.address);
    var out = [];
    if (!(p || e || a) || !Array.isArray(customers)) return out;
    customers.forEach(function (c, i) {
      if (!c || !c.id || c.deleted === true) return;
      var reasons = [];
      if (p && phonesOf(c).indexOf(p) !== -1) reasons.push('phone');
      if (e && emailsOf(c).indexOf(e) !== -1) reasons.push('email');
      if (a && normAddress(displayAddress(c)) === a && sameTown(typed.address, c)) reasons.push('address');
      if (reasons.length) out.push({ id: String(c.id), customer: c, reasons: reasons, archived: c.archived === true, _i: i });
    });
    out.sort(function (x, y) {
      return (y.reasons.length - x.reasons.length) || ((x.archived ? 1 : 0) - (y.archived ? 1 : 0)) || (x._i - y._i);
    });
    return out.slice(0, 5).map(function (m) { return { id: m.id, customer: m.customer, reasons: m.reasons, archived: m.archived }; });
  }

  // Part of a name, an address, an email, or the digits of a phone.
  function searchCustomers(q, customers, limit) {
    var needle = str(q).toLowerCase();
    var digits = needle.replace(/\D/g, '');
    var hits = (Array.isArray(customers) ? customers : []).filter(function (c) {
      if (!c || !c.id || c.deleted === true) return false;
      if (!needle) return true;
      var hay = (displayName(c) + '\n' + displayAddress(c) + '\n' + str(c.email)).toLowerCase();
      if (hay.indexOf(needle) !== -1) return true;
      return digits.length >= 3 && PHONE_KEYS.some(function (k) { return String(c[k] || '').replace(/\D/g, '').indexOf(digits) !== -1; });
    });
    return { rows: hits.slice(0, limit > 0 ? limit : 100), total: hits.length };
  }

  // ── contact write-back (D2): pure ─────────────────────────────────

  // Where a replaced phone number can be kept: 'altPhone', 'phone2', '' when
  // the record already holds it, or null when both places hold other numbers.
  function phoneSlot(c, old) {
    var o = normPhone(old);
    if (!str(c.altPhone)) return 'altPhone';
    if (o && normPhone(c.altPhone) === o) return '';
    if (!str(c.phone2)) return 'phone2';
    if (o && normPhone(c.phone2) === o) return '';
    return null;
  }

  // typed = { email, phone, address } as the estimate has them; touched says
  // which of email / phone were typed in this builder session.
  //   take        the estimate field becomes the customer's value (no write)
  //   fill        saved on the customer without a question (it has none, under any key)
  //   askFill     "Save on the customer?" first (it has none, under any key)
  //   askReplace  "Update the customer to this one?" first (it has one, under any key)
  //   blocked     cannot be replaced without dropping a saved number
  function contactPlan(typed, customer, touched) {
    var plan = { take: {}, fill: {}, askFill: {}, askReplace: {}, blocked: {} };
    if (!customer) return plan;
    typed = typed || {}; touched = touched || {};
    var c = customer;

    // D2: a customer who has an email or a number, under the main key or a second one, has one.
    var tE = str(typed.email), nE = normEmail(tE), oE = emailOn(c);
    // The box is not filled from text that is not an email: the rep who clears it keeps it clear.
    if (!tE) { if (normEmail(oE)) plan.take.email = oE; }
    else if (!nE || emailsOf(c).indexOf(nE) !== -1) { /* not an email, or already on the record */ }
    else if (!oE) (touched.email ? plan.fill : plan.askFill).email = tE;
    else plan.askReplace.email = { from: oE, to: tE };

    var tP = str(typed.phone), nP = normPhone(tP), oP = phoneOf(c), keep = numberToKeep(c);
    if (!tP) { if (oP) plan.take.phone = oP; }
    else if (!nP || phonesOf(c).indexOf(nP) !== -1) { /* not a full number, or already on the record */ }
    else if (!oP) (touched.phone ? plan.fill : plan.askFill).phone = tP;
    else if (keep && phoneSlot(c, keep) === null) plan.blocked.phone = { from: keep, to: tP };   // no main number and every number under its own key: the old one stays where it is
    else plan.askReplace.phone = { from: oP, to: tP };

    var tA = str(typed.address);
    if (tA && !displayAddress(c)) plan.fill.address = tA;
    return plan;
  }

  // decisions = { email, phone, address, coEmail }: what goes on the customer.
  // set never holds a key outside email, phone, phoneDigits, altPhone, phone2,
  // address. A replaced email or number is kept, never dropped.
  function leadPatch(decisions, customer) {
    var d = decisions || {}, c = customer || {};
    var set = {}, add = [], blocked = [];
    var have = emailsOf(c);
    function keep(email) {
      var n = normEmail(email);
      if (!n || have.indexOf(n) !== -1) return;
      have.push(n); add.push(str(email));
    }
    // The old main email that a new one replaces is kept whatever it is, even
    // text that fails the email check; an empty or a repeated one is not added.
    function keepOld(email) {
      var o = str(email);
      if (!o) return;
      if (normEmail(o)) return keep(o);
      var low = o.toLowerCase();
      function same(x) { return str(x).toLowerCase() === low; }
      if ((Array.isArray(c.altEmails) ? c.altEmails : []).some(same) || add.some(same)) return;
      add.push(o);
    }

    var e = str(d.email), nE = normEmail(e), cE = str(c.email);
    if (nE && nE !== normEmail(cE)) {
      set.email = e;
      // The old main email stops being "on record" as the main one: keep it.
      have = (Array.isArray(c.altEmails) ? c.altEmails : []).map(normEmail).filter(Boolean);
      keepOld(cE);
      have.push(nE);
    }
    if (d.coEmail) keep(d.coEmail);

    var p = str(d.phone), nP = normPhone(p), cP = str(c.phone);
    if (nP && nP !== normPhone(cP)) {
      var toKeep = numberToKeep(c);
      var slot = toKeep ? phoneSlot(c, toKeep) : '';
      if (slot === null) blocked.push('phone');
      else {
        // phoneDigits is the main number's match key and follows it (inbound texts
        // and calls find the customer by it), so a customer with no main number
        // gets the key of the new one and the old number, which the key alone may
        // have held, is kept as a second number just below. The one exception: a
        // customer who HAS a main number and whose key is that of ANOTHER number
        // that stays on the record under its own key keeps the key.
        var kd = normPhone(c.phoneDigits);
        var oldKey = !!kd && !!cP && kd !== normPhone(cP) && heldUnderOther(c, kd);
        set.phone = p;
        if (!oldKey) set.phoneDigits = phoneDigits(p);
        // The replaced number is never written as a second number when it IS the
        // new main number (typed again, as the key or written another way).
        if (slot && normPhone(toKeep) !== nP) set[slot] = toKeep;
      }
    }

    var a = str(d.address);
    if (a && !displayAddress(c)) set.address = a;

    var all = (Array.isArray(c.altEmails) ? c.altEmails.slice() : []).concat(add);
    return { set: set, altEmailsAdd: add, altEmailsAll: all, blocked: blocked };
  }

  // What _saveLead is given for a customer made from an estimate: the same
  // keys Quick Add sends (tools.js), so every default and hook applies.
  function createPayload(typed) {
    typed = typed || {};
    var n = splitName(typed.name);
    return {
      // Text that is not an email never goes onto a new customer (createFromTyped says it was left off).
      firstName: n.firstName, lastName: n.lastName, address: str(typed.address), phone: str(typed.phone), email: normEmail(typed.email) ? str(typed.email) : '',
      damageType: '', source: '', stage: 'new', notes: '', followUp: '', insCarrier: '', jobType: '', jobValue: 0,
      claimStatus: 'No Claim', _createdVia: 'estimate'
    };
  }

  // window._cardDetailLeadId outlives the card it was set for (the phone job
  // sheet and the inspection sheet close without clearing it), so it counts
  // only while one of those is really open: the same test the dashboard's own
  // "call" action uses.
  var CARD_IDS = ['mJobDetail', 'cardDetailModal', 'mInspection'];
  function openCardLeadId() {
    var id = root && root._cardDetailLeadId;
    var doc = root && root.document;
    if (!id || !doc || typeof doc.getElementById !== 'function') return null;
    for (var i = 0; i < CARD_IDS.length; i++) {
      var el = doc.getElementById(CARD_IDS[i]);
      if (el && el.classList && el.classList.contains('open') && !el.hidden) return String(id);
    }
    return null;
  }

  var _open = [];   // dialogs on screen, the top one last
  var _seq = 0;
  var TAP_GUARD_MS = 500;   // see tooSoon() in ask()

  function el(doc, tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null && text !== '') n.textContent = String(text);
    return n;
  }

  /**
   * opts = {
   *   title, body (a string, or an array of lines), note,
   *   rows:    [{ id, title, sub, tag, acts: [{ id, label, aria }] }, { label }],
   *   search:  { placeholder, onQuery(q) -> rows (or a promise of rows) },
   *   buttons: [{ id, label, primary }],
   *   escId
   * }
   * Resolves the id that was tapped: a button's, a row's, or one of a row's
   * own buttons (acts; a row that has them is not itself a button). A row that
   * is only { label } is a line of words between rows, not a button. Esc and a
   * tap on the backdrop resolve escId (null when not given).
   */
  function ask(opts) {
    opts = opts || {};
    var doc = root && root.document;
    var escId = opts.escId === undefined ? null : opts.escId;
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return Promise.resolve(escId);

    return new Promise(function (resolve) {
      var opener = doc.activeElement || null;
      var back = el(doc, 'div', 'dlg-back ecl-back');
      back.setAttribute('role', 'dialog');
      back.setAttribute('aria-modal', 'true');
      back.setAttribute('tabindex', '-1');   // the card itself takes the focus when it opens (see the end of this function)
      var box = el(doc, 'div', 'dlg ecl-dlg');
      back.appendChild(box);
      var me = { back: back };
      var done = false;
      // A reflex double tap on Save lands where a row has just appeared. For
      // the first half second a finger's tap only looks; a click made by code
      // (isTrusted false) is not held back.
      var shownAt = 0;
      function tooSoon(ev) { return !!ev && ev.isTrusted === true && Date.now() - shownAt < TAP_GUARD_MS; }

      // The second tap of a double tap lands on what the card uncovered. For half
      // a second after a finger closes it, a finger's click goes nowhere; a click
      // made by code is not held back.
      function holdGhost(ev) {
        if (!ev || ev.isTrusted !== true) return;
        function stop(e) {
          if (!e || e.isTrusted !== true) return;
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
        }
        doc.addEventListener('click', stop, true);
        setTimeout(function () { doc.removeEventListener('click', stop, true); }, TAP_GUARD_MS);
      }

      function finish(id) {
        if (done) return;
        done = true;
        doc.removeEventListener('keydown', onKey, true);
        var i = _open.indexOf(me);
        if (i !== -1) _open.splice(i, 1);
        if (back.parentNode) back.parentNode.removeChild(back);
        try { if (opener && typeof opener.focus === 'function') opener.focus(); } catch (_) { /* the opener is gone */ }
        resolve(id);
      }
      function onKey(ev) {
        if (_open[_open.length - 1] !== me) return;   // a dialog above this one owns the key
        if (!ev) return;
        // Tab stays inside the dialog.
        if (ev.key === 'Tab' && typeof back.querySelectorAll === 'function') {
          var f = back.querySelectorAll('button, input');
          var at = doc.activeElement;
          var to = !f.length ? null
            : !back.contains(at) ? f[0]
            : at === back ? (ev.shiftKey ? f[f.length - 1] : f[0])   // the card holds the focus first: Tab goes in, Shift+Tab wraps
            : (ev.shiftKey && at === f[0]) ? f[f.length - 1]
            : (!ev.shiftKey && at === f[f.length - 1]) ? f[0]
            : null;
          if (to) { ev.preventDefault(); to.focus(); }
          return;
        }
        if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
        // The builder underneath closes on Esc too: this press is ours only.
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        finish(escId);
      }
      function button(cls, label, id) {
        var b = el(doc, 'button', cls, label);
        b.setAttribute('type', 'button');
        b.addEventListener('click', function (ev) { if (!tooSoon(ev)) { finish(id); holdGhost(ev); } });
        return b;
      }

      if (opts.title) {
        var h = el(doc, 'h3', 'dlg-h', opts.title);
        var hid = 'eclTitle' + (++_seq);
        h.setAttribute('id', hid);
        back.setAttribute('aria-labelledby', hid);
        box.appendChild(h);
      }
      // The body is what the dialog is about (for Unassign: what will be cleared):
      // aria-describedby, so a screen reader reads it before the buttons. The ids
      // are unique per open card (two cards can be open at once).
      var bodyIds = [];
      [].concat(opts.body == null ? [] : opts.body).forEach(function (line) {
        if (line == null || line === '') return;
        var para = el(doc, 'p', 'ecl-body', line);
        var pid = 'eclBody' + (++_seq);
        para.setAttribute('id', pid);
        bodyIds.push(pid);
        box.appendChild(para);
      });
      if (bodyIds.length) back.setAttribute('aria-describedby', bodyIds.join(' '));

      var list = null;
      function paintRows(rows) {
        while (list.children.length) list.removeChild(list.children[0]);
        (Array.isArray(rows) ? rows : []).forEach(function (r) {
          if (!r) return;
          if (r.label) { list.appendChild(el(doc, 'div', 'ecl-label', r.label)); return; }
          var acts = Array.isArray(r.acts) && r.acts.length ? r.acts : null;
          var row = acts ? el(doc, 'div', 'ecl-row ecl-row-acts') : button('ecl-row', '', r.id);
          var txt = el(doc, 'span', 'ecl-row-txt');
          txt.appendChild(el(doc, 'span', 'ecl-row-t', r.title));
          if (r.sub) txt.appendChild(el(doc, 'span', 'ecl-row-s', r.sub));
          row.appendChild(txt);
          if (r.tag) row.appendChild(el(doc, 'span', 'ecl-tag', r.tag));
          if (acts) {
            var bar = el(doc, 'span', 'ecl-acts');
            // a.aria (optional): what a screen reader says for this button, e.g. which draft "Open" is for. An attribute, so the DOM escapes it.
            acts.forEach(function (a) {
              if (!a) return;
              var b = button('btn btn-ghost ecl-act', a.label, a.id);
              if (a.aria) b.setAttribute('aria-label', String(a.aria));
              bar.appendChild(b);
            });
            row.appendChild(bar);
          }
          list.appendChild(row);
        });
      }
      if (opts.search && typeof opts.search.onQuery === 'function') {
        var input = el(doc, 'input', 'dlg-in ecl-search');
        input.setAttribute('type', 'search');
        input.setAttribute('autocomplete', 'off');
        if (opts.search.placeholder) {
          input.setAttribute('placeholder', opts.search.placeholder);
          input.setAttribute('aria-label', opts.search.placeholder);
        }
        var turn = 0;
        input.addEventListener('input', function () {
          var mine = ++turn;
          Promise.resolve(opts.search.onQuery(String(input.value || ''))).then(function (rows) {
            if (mine === turn && !done && list) paintRows(rows);
          }, function () { /* keep the rows that are showing */ });
        });
        box.appendChild(input);
      }
      if (Array.isArray(opts.rows) || opts.search) {
        list = el(doc, 'div', 'ecl-rows');
        box.appendChild(list);
        paintRows(opts.rows);
      }
      if (opts.note) box.appendChild(el(doc, 'p', 'dlg-note', opts.note));
      if (Array.isArray(opts.buttons) && opts.buttons.length) {
        var bar = el(doc, 'div', 'dlg-row ecl-btns');
        opts.buttons.forEach(function (b) {
          if (!b) return;
          var n = button('btn ' + (b.primary ? 'btn-orange' : 'btn-ghost'), b.label, b.id);
          bar.appendChild(n);
        });
        box.appendChild(bar);
      }

      back.addEventListener('click', function (ev) { if (ev && ev.target === back && !tooSoon(ev)) { finish(escId); holdGhost(ev); } });
      doc.addEventListener('keydown', onKey, true);
      _open.push(me);
      shownAt = Date.now();
      doc.body.appendChild(back);
      // Focus goes to the card itself (a dialog with a name, tabindex -1), not to a
      // button: the first button is at the foot of a long list, off screen, and Enter
      // would press it unseen ("Create without a customer"). Not the search box either:
      // that would raise a phone's keyboard over the list. Tab goes in to the search
      // box first. A browser scrolls to a focused control, so preventScroll keeps the
      // card at its top (title, search box and suggestions in view); a browser that
      // ignores the option is put back at the top.
      try { if (typeof back.focus === 'function') back.focus({ preventScroll: true }); } catch (_) { /* focus is a nicety */ }
      try { box.scrollTop = 0; } catch (_) { /* a page without scrolling */ }
    });
  }

  // ── the customers this page holds ─────────────────────────────────

  function listOf(key) { return (root && Array.isArray(root[key])) ? root[key] : []; }
  function book() { return listOf('_leads').concat(listOf('_archivedLeads')); }
  function statusOf(c) { return c.deleted === true ? 'deleted' : (c.archived === true ? 'archived' : 'live'); }
  var NOT_KNOWN = { status: 'unknown', customer: null };

  // Memory only. → { status, customer } or null.
  function peekCustomer(id) {
    id = String(id || '');
    if (!id || !root) return null;
    var d = root._leadDoc;   // the customer page's own record
    if (d && String(d.id) === id) return { status: statusOf(d), customer: d };
    var all = book();
    for (var i = 0; i < all.length; i++) {
      if (all[i] && String(all[i].id) === id) return { status: statusOf(all[i]), customer: all[i] };
    }
    return null;
  }

  // p, or fallback when p has not answered in ms (or fails).
  function timed(p, ms, fallback) {
    return new Promise(function (resolve) {
      var t = setTimeout(function () { resolve(fallback); }, ms);
      Promise.resolve(p).then(function (v) { clearTimeout(t); resolve(v); }, function () { clearTimeout(t); resolve(fallback); });
    });
  }
  // The customer list has not answered yet (the first seconds of a page).
  function listPending() { return !!root && root._leadsLoaded === false && root._leadsFromCache !== true; }
  function waitForList(ms, done) {
    var until = Date.now() + ms;
    return new Promise(function (resolve) {
      (function step() {
        if (!listPending() || (done && done()) || Date.now() >= until) return resolve();
        setTimeout(step, 150);
      })();
    });
  }
  function readCustomer(id) {
    if (!root || !root.db || typeof root.getDoc !== 'function' || typeof root.doc !== 'function') return Promise.resolve(NOT_KNOWN);
    var read;
    try { read = root.getDoc(root.doc(root.db, 'leads', id)); } catch (_) { return Promise.resolve(NOT_KNOWN); }
    return timed(Promise.resolve(read).then(function (snap) {
      if (!snap || !snap.exists()) return { status: 'missing', customer: null };
      var c = snap.data() || {};
      c.id = id;
      return { status: statusOf(c), customer: c };
    }), 10000, NOT_KNOWN);
  }

  // → { status, customer }. status: live | archived | deleted | missing (no
  // such record) | unknown (could not be read). The list first, waiting up to
  // 10 s for it on a page that is still loading; then ONE read.
  function resolveCustomer(id) {
    id = String(id || '');
    if (!id) return Promise.resolve({ status: 'missing', customer: null });
    var hit = peekCustomer(id);
    if (hit) return Promise.resolve(hit);
    return waitForList(10000, function () { return !!peekCustomer(id); }).then(function () {
      return peekCustomer(id) || readCustomer(id);
    });
  }

  // ── D1: "Who is this estimate for?" ───────────────────────────────

  var REASON = { phone: 'Same phone number', email: 'Same email', address: 'Same address' };

  // A new customer from what was typed, through the app's own create
  // (window._saveLead: plan limits, the duplicate prompt, every default).
  // → { id, customer, droppedEmail? } or null (refused, cancelled, or not on this page).
  // droppedEmail: what was typed in the email field but is not an email, so the
  // customer was made without it.
  function createFromTyped(typed) {
    if (!root || typeof root._saveLead !== 'function') return Promise.resolve(null);
    var payload = createPayload(typed);
    return Promise.resolve().then(function () { return root._saveLead(payload); }).then(function (id) {
      if (!id) return null;
      id = String(id);
      var hit = peekCustomer(id);
      var made = { id: id, customer: hit ? hit.customer : Object.assign({ id: id }, payload) };
      var dropped = str(typed && typed.email);
      if (dropped && !payload.email) made.droppedEmail = dropped;
      return made;
    }, function () { return null; });
  }

  // ctx = { typed: { name, address, phone, email }, hintId, allowSkip,
  //         skipLabel, title, body, beforeCreate,
  //         unassign (a first row "Unassign"), noNew (no new-customer row),
  //         browse (N: with nothing typed, list up to N customers) }
  // → { action: 'attach' | 'create' | 'skip' | 'unassign' | 'cancel', id, customer }.
  // Nothing is attached here, and nothing is created before the tap.
  function suggest(ctx) {
    ctx = ctx || {};
    var typed = ctx.typed || {};
    var shown = {};
    function customerRow(c, reasons) {
      shown[String(c.id)] = c;
      var name = displayName(c), addr = displayAddress(c);
      var why = (reasons || []).map(function (r) { return REASON[r]; }).join(', ');
      return { id: 'c:' + c.id, title: name || addr || 'No name', sub: [name ? addr : '', why].filter(Boolean).join(' · '), tag: c.archived === true ? 'Archived' : '' };
    }
    function newRows() {
      if (ctx.noNew || !root || typeof root._saveLead !== 'function') return [];
      var name = str(typed.name), addr = str(typed.address);
      if (!name && !addr) return [{ label: 'Type a name or an address in the estimate to make a new customer.' }];
      return [{ id: 'new', title: name ? 'New customer: ' + name : 'New customer at ' + addr,
        sub: [name ? addr : '', str(typed.phone), str(typed.email)].filter(Boolean).join(' · ') }];
    }
    // Everyone not shown yet, up to ctx.browse of them (Assign on a list).
    function browseRows() {
      var n = ctx.browse > 0 ? ctx.browse : 0;
      if (!n) return [];
      var all = searchCustomers('', book(), 1e9).rows;
      if (!all.length) return [{ label: 'No customers yet.' }];
      var rest = all.filter(function (c) { return !shown[String(c.id)]; });
      var rows = rest.slice(0, n).map(function (c) { return customerRow(c, []); });
      if (!rows.length) return [];
      return [{ label: 'Your customers' }].concat(rows, rest.length > rows.length ? [{ label: 'Showing ' + rows.length + ' of ' + rest.length + '. Type to narrow it down.' }] : []);
    }
    function firstRows(hint) {
      var rows = ctx.unassign ? [{ id: 'unassign', title: '\u2715 Unassign (leave without customer)' }] : [];
      if (hint) rows.push(customerRow(hint, []));
      var m = findMatches(typed, book()).filter(function (x) { return !hint || String(hint.id) !== x.id; });
      if (m.length) rows.push({ label: 'Looks like a customer you already have' });
      m.forEach(function (x) { rows.push(customerRow(x.customer, x.reasons)); });
      return rows.concat(newRows(), browseRows());
    }
    function searchRows(q, first) {
      if (!str(q)) return first;
      var r = searchCustomers(q, book(), ctx.browse > 0 ? ctx.browse : 20);
      var rows = r.rows.map(function (c) { return customerRow(c, []); });
      if (!rows.length) rows.push({ label: 'No customer matches that.' });
      else if (r.total > rows.length) rows.push({ label: 'Showing ' + rows.length + ' of ' + r.total + '. Type to narrow it down.' });
      return rows.concat(newRows());
    }

    var hintId = String(ctx.hintId || '');
    // A page still loading its customers: give the list a moment, so "no
    // match" is not just "not loaded yet".
    return waitForList(3000).then(function () {
      return hintId ? (peekCustomer(hintId) || readCustomer(hintId)) : null;
    }).then(function (h) {
      var hint = h && h.customer && (h.status === 'live' || h.status === 'archived') ? h.customer : null;
      var first = firstRows(hint);
      var buttons = [];
      if (ctx.allowSkip) buttons.push({ id: 'skip', label: ctx.skipLabel || 'Save without a customer' });
      buttons.push({ id: 'cancel', label: 'Cancel' });
      return api.ask({
        kind: 'customer', title: ctx.title || 'Who is this estimate for?', body: ctx.body, rows: first,
        search: { placeholder: 'Search your customers', onQuery: function (q) { return searchRows(q, first); } },
        note: 'Nothing is attached until you choose.', buttons: buttons, escId: 'cancel'
      });
    }).then(function (id) {
      id = String(id || '');
      if (id === 'skip' && ctx.allowSkip) return { action: 'skip' };
      if (id === 'unassign' && ctx.unassign) return { action: 'unassign' };
      if (id === 'new') {
        try { if (typeof ctx.beforeCreate === 'function') ctx.beforeCreate(); } catch (_) { /* the create still runs */ }
        return createFromTyped(typed).then(function (made) {
          if (!made) return { action: 'cancel', createFailed: true };
          var done = { action: 'create', id: made.id, customer: made.customer };
          if (made.droppedEmail) done.droppedEmail = made.droppedEmail;
          return done;
        });
      }
      if (id.indexOf('c:') === 0 && shown[id.slice(2)]) return { action: 'attach', id: id.slice(2), customer: shown[id.slice(2)] };
      return { action: 'cancel' };
    });
  }

  // ── D2: a typed email / phone onto the customer ───────────────────

  var CONTACT_KEYS = ['email', 'phone', 'phoneDigits', 'altPhone', 'phone2', 'address'];

  // ONE small write: leads/{id} ← patch.set (+ altEmails union) + updatedAt.
  // → true when it landed. false on an error or after 8 s with no answer
  // (offline a write never settles; the queued write may still land later).
  function applyContact(id, patch) {
    id = String(id || '');
    patch = patch || {};
    var set = patch.set || {}, add = Array.isArray(patch.altEmailsAdd) ? patch.altEmailsAdd : [];
    var data = {};
    CONTACT_KEYS.forEach(function (k) { if (typeof set[k] === 'string') data[k] = set[k]; });
    if (add.length) data.altEmails = (root && typeof root.arrayUnion === 'function') ? root.arrayUnion.apply(null, add) : (patch.altEmailsAll || add).slice();
    if (!Object.keys(data).length) return Promise.resolve(true);
    if (!id || !root || !root.db || typeof root.updateDoc !== 'function' || typeof root.doc !== 'function') return Promise.resolve(false);
    var mem = {};
    Object.keys(data).forEach(function (k) { mem[k] = data[k]; });
    if (add.length) mem.altEmails = (patch.altEmailsAll || add).slice();
    if (typeof root.serverTimestamp === 'function') data.updatedAt = root.serverTimestamp();
    var write;
    try { write = root.updateDoc(root.doc(root.db, 'leads', id), data); } catch (_) { return Promise.resolve(false); }
    return timed(Promise.resolve(write).then(function () { return true; }), 8000, false).then(function (ok) {
      if (!ok) return false;
      // The records this page already holds say the same.
      var seen = [];
      [peekCustomer(id) && peekCustomer(id).customer, root._leadDoc, root._currentLead].forEach(function (c) {
        if (c && String(c.id) === id && seen.indexOf(c) === -1) { seen.push(c); Object.assign(c, mem); }
      });
      return true;
    });
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  // ctx = { leadId, typed: { email, phone, address }, touched: { email, phone },
  //         coEmail, must }
  // → { ok, email, phone, wrote, failed, declined, customer, notes: [{ text, kind }] }
  // email / phone: what the estimate carries afterwards. must (a signature
  // request): ok is false unless every signer email is on the customer record.
  function syncContact(ctx) {
    ctx = ctx || {};
    var typed = ctx.typed || {};
    var out = { ok: true, email: str(typed.email), phone: str(typed.phone), wrote: false, failed: false, declined: false, notes: [] };
    var id = String(ctx.leadId || '');
    if (!id) return Promise.resolve(out);
    var co = normEmail(ctx.coEmail) ? str(ctx.coEmail) : '';

    function needsWrite(c) {
      var p = contactPlan(typed, c, ctx.touched);
      return Object.keys(p.fill).length + Object.keys(p.askFill).length + Object.keys(p.askReplace).length > 0
        || (!!co && emailsOf(c).indexOf(normEmail(co)) === -1);
    }
    function onRecord(c, email) { var n = normEmail(email); return !n || emailsOf(c).indexOf(n) !== -1; }

    return resolveCustomer(id).then(function (r) {
      if (!r.customer || (r.status !== 'live' && r.status !== 'archived')) return out;   // nothing to compare with
      // Something may be written: compare with the record as it is NOW.
      var fresh = needsWrite(r.customer) ? readCustomer(id).then(function (f) { return f.customer && f.status !== 'deleted' ? f.customer : r.customer; }) : Promise.resolve(r.customer);
      return fresh.then(function (c) {
        var who = displayName(c) || 'this customer';
        var plan = contactPlan(typed, c, ctx.touched);
        var dec = {};
        if (plan.take.email) out.email = plan.take.email;
        if (plan.take.phone) out.phone = plan.take.phone;
        if (plan.fill.email) dec.email = plan.fill.email;
        if (plan.fill.phone) dec.phone = plan.fill.phone;
        if (plan.fill.address) dec.address = plan.fill.address;
        if (plan.blocked.phone) out.notes.push({ text: cap(who) + ' already has two other phone numbers saved. Open the customer to change them.', kind: 'warning' });

        var asks = [];
        ['email', 'phone'].forEach(function (k) {
          var word = k === 'email' ? 'email' : 'phone number';
          if (plan.askFill[k]) {
            asks.push(function () {
              return api.ask({
                kind: 'contact', title: 'Save on the customer?',
                body: cap(who) + '\'s record has no ' + word + '. Save ' + plan.askFill[k] + ' on it?',
                buttons: [{ id: 'yes', label: 'Save on customer', primary: true }, { id: 'no', label: 'Not now' }], escId: 'no'
              }).then(function (a) {
                if (a === 'yes') dec[k] = plan.askFill[k];
                else if (k === 'email') out.declined = true;
              });
            });
          }
          if (plan.askReplace[k]) {
            asks.push(function () {
              return api.ask({
                kind: 'contact', title: 'Update the customer?',
                body: [cap(who) + '\'s record has a different ' + word + '.', 'On record: ' + plan.askReplace[k].from, 'Typed here: ' + plan.askReplace[k].to,
                  'Update the customer to this one? The old one is kept as a second ' + (k === 'email' ? 'email.' : 'number.')],
                buttons: [{ id: 'yes', label: 'Update customer', primary: true }, { id: 'no', label: 'Keep the one on record' }], escId: 'esc'
              }).then(function (a) {
                if (a === 'yes') dec[k] = plan.askReplace[k].to;
                else if (a === 'no') out[k] = plan.askReplace[k].from;   // the estimate takes the record's
                else if (k === 'email') out.declined = true;             // Esc: nothing changes
              });
            });
          }
        });
        var chain = asks.reduce(function (p, next) { return p.then(next); }, Promise.resolve());

        return chain.then(function () {
          if (co) dec.coEmail = co;
          var patch = leadPatch(dec, c);
          var has = Object.keys(patch.set).length > 0 || patch.altEmailsAdd.length > 0;
          return (has ? applyContact(id, patch) : Promise.resolve(true)).then(function (landed) {
            var after = c;
            if (has && landed) {
              out.wrote = true;
              after = Object.assign({}, c, patch.set, { altEmails: patch.altEmailsAll });
              var e = !!patch.set.email, p = !!patch.set.phone;
              if (e || p) {
                var what = e && p ? 'email and phone number' : (e ? 'email' : 'phone number');
                out.notes.push({ text: 'Saved this ' + what + ' on ' + who + '\'s customer record.', kind: 'success', part: 'contact', what: what });
              }
              if (patch.set.address) out.notes.push({ text: 'Saved this address on ' + who + '\'s customer record.', kind: 'success' });
              if (co && patch.altEmailsAdd.some(function (x) { return normEmail(x) === normEmail(co); })) {
                out.notes.push({ text: 'Saved the co-owner\'s email on ' + who + '\'s customer record.', kind: 'success' });
              }
            } else if (has) {
              out.failed = true;
            }
            if (ctx.must && !(onRecord(after, out.email) && onRecord(after, co))) out.ok = false;
            out.customer = after;   // the record as it now stands
            return out;
          });
        });
      });
    });
  }

  // ── Assign / Unassign: one way for every list ─────────────────────

  var MSG_NO_ASSIGN = 'Assign not available on this page \u2014 use the Dashboard estimates list';
  var LOCKED = {
    signed: 'This estimate is signed, so it stays with its customer.',
    out: 'This estimate is out for signature, so it stays with its customer for now.'
  };

  // The email and phone an estimate should carry once it belongs to customer.
  // The customer's own win. Where the customer has none, what is typed on an
  // estimate that had no customer (or had this one) is kept; an estimate moved
  // from ANOTHER customer is cleared, so the first customer's never ride along.
  function carryContact(est, customer) {
    est = est || {}; customer = customer || {};
    var keep = !est.leadId || (customer.id != null && String(est.leadId) === String(customer.id));
    function pick(mine, typed) { return str(mine) || (keep ? str(typed) : ''); }
    return { customerEmail: pick(emailOn(customer), est.customerEmail), customerPhone: pick(phoneOf(customer), est.customerPhone) };
  }

  // The estimate's name just repeats its customer: the builder names an
  // estimate by the address, or "<name> estimate".
  function squash(v) { return str(v).toLowerCase().replace(/\s+/g, ' '); }
  function nameIsTheirs(est) {
    est = est || {};
    var n = squash(est.name);
    if (!n) return false;
    var street = squash(String(est.addr || '').split(',')[0]);
    return [squash(est.owner), squash(est.addr), street].some(function (v) { return v.length >= 3 && n.indexOf(v) !== -1; });
  }
  // What a copy, or an estimate that has left its customer, keeps of them:
  // nothing. Their claim details and photos are theirs too, and a name that
  // only repeats them is dropped (the next save names it for the new customer).
  function blankDetails(est) {
    var out = { owner: '', addr: '', customerEmail: '', customerPhone: '', claim: null, photos: [] };
    if (nameIsTheirs(est)) out.name = '';
    return out;
  }
  // What the estimate should hold once it belongs to customer (null = nobody).
  // The customer's own name, address, email and phone win; where they have
  // none, what was typed on an estimate that had no customer stays, and an
  // estimate moved from ANOTHER customer keeps nothing of the first.
  function carryDetails(est, customer) {
    est = est || {};
    var moved = !!est.leadId && !(customer && customer.id != null && String(est.leadId) === String(customer.id));
    if (moved && !customer) return blankDetails(est);
    var c = carryContact(est, customer);
    var out = {
      customerEmail: c.customerEmail, customerPhone: c.customerPhone,
      owner: displayName(customer) || (moved ? '' : str(est.owner)),
      addr: displayAddress(customer) || (moved ? '' : str(est.addr)),
      claim: moved ? null : (est.claim || null),
      photos: moved ? [] : (Array.isArray(est.photos) ? est.photos : [])
    };
    if (moved && nameIsTheirs(est)) out.name = '';
    return out;
  }

  function readDoc(coll, id) {
    if (!root || !root.db || typeof root.getDoc !== 'function' || typeof root.doc !== 'function') return Promise.resolve(null);
    var read;
    try { read = root.getDoc(root.doc(root.db, coll, id)); } catch (_) { return Promise.resolve(null); }
    return timed(Promise.resolve(read).then(function (snap) {
      return snap && snap.exists() ? Object.assign({ id: id }, snap.data() || {}) : { id: id, _missing: true };
    }), 8000, null);
  }
  // updateDoc that gives up after 8 s (offline a write never settles). → true when it landed.
  function writeDoc(coll, id, data) {
    if (!root || !root.db || typeof root.updateDoc !== 'function' || typeof root.doc !== 'function') return Promise.resolve(false);
    var w;
    try { w = root.updateDoc(root.doc(root.db, coll, id), data); } catch (_) { return Promise.resolve(false); }
    return timed(Promise.resolve(w).then(function () { return true; }), 8000, false);
  }
  // The same file the dashboard's own start-up imports, so there is one copy of it.
  function leadSync() { return import('/pro/js/estimate-lead-sync.js'); }

  function patchMemory(list, id, patch) {
    (Array.isArray(list) ? list : []).forEach(function (e) { if (e && String(e.id) === id) Object.assign(e, patch); });
  }

  // A homeowner link that was already shared (the open deal has a sentAt) belongs
  // to the customer it was made for: moving the estimate does not move it. Ask
  // before moving or unassigning. → a promise of true (go on) or false.
  var MSG_LINK_SENT = 'A homeowner link for this estimate was already sent. If you move the estimate, that link stays with the first customer. Move it anyway?';
  function openDeal(estimateId) {
    var CB = root && root.CloseBoard;
    try { return CB && typeof CB.findOpenDealForEstimate === 'function' ? CB.findOpenDealForEstimate(estimateId) : null; } catch (_) { return null; }
  }
  function linkIsShared(estimateId, leadId) {
    var d = openDeal(estimateId);
    return !!(d && d.sentAt && String(d.leadId || '') !== (leadId || ''));
  }
  function sharedLinkOk(estimateId, leadId) {
    if (!linkIsShared(estimateId, leadId)) return Promise.resolve(true);
    return Promise.resolve((root.nbdConfirm || function (m) { return root.confirm(m); })(MSG_LINK_SENT));
  }

  // Unassign, and a move to a DIFFERENT customer, clear the claim details and
  // photos with the rest. Those may exist nowhere else (the rep typed them for
  // this job, and a rep fixing "Smyth" to "Smith" would lose them), and one tap
  // has no undo: when there is any, ask first and name exactly what goes. A
  // copy clears them the same way and asks nothing (it is a new estimate, and
  // the first customer's must not stay).
  function claimHasData(c) {
    if (!c || typeof c !== 'object') return false;
    return ['carrier', 'number', 'adjuster', 'dateOfLoss', 'policyNumber'].some(function (k) { return !!str(c[k]); })
      || ['deductible', 'acv', 'recoverableDepreciation'].some(function (k) { return c[k] != null && c[k] !== '' && !(typeof c[k] === 'number' && !isFinite(c[k])); });
  }
  function atRisk(est) {
    est = est || {};
    // An estimate with no customer has nothing to clear: carryDetails blanks the
    // claim and photos only when it leaves a customer (a list row can show a
    // customer the fresh read no longer has).
    if (!est.leadId) return { claim: false, photos: 0 };
    return { claim: claimHasData(est.claim), photos: Array.isArray(est.photos) ? est.photos.length : 0 };
  }
  // to = the customer the estimate is moving to (omitted for Unassign). It is
  // named in full: two customers can share a first name ("Glen Smyth", "Glen Smith").
  function clearOk(est, risk, to) {
    var peek = peekCustomer(est.leadId), c = peek && peek.customer;
    var who = str(c && c.firstName) || displayName(c) || str(est.owner) || 'this customer';
    var parts = [];
    if (risk.claim) parts.push('the insurance claim details');
    if (risk.photos) parts.push(risk.photos + (risk.photos === 1 ? ' photo' : ' photos'));
    var verb = to ? 'Assign' : 'Unassign';
    return api.ask({
      kind: to ? 'move' : 'unassign',
      title: to ? 'Assign to ' + (displayName(to) || displayAddress(to) || 'this customer') + '?' : 'Unassign ' + who + '?',
      body: 'This also clears ' + parts.join(' and ') + ' from the estimate.',
      buttons: [{ id: 'yes', label: verb, primary: true }, { id: 'no', label: 'Cancel' }], escId: 'no'
    }).then(function (a) { return a === 'yes'; });
  }
  // The question stayed open as long as the rep took. Read the estimate again and
  // stop, writing nothing, if it was signed or sent for signature meanwhile, or
  // if what he agreed to is no longer what would happen.
  // → { est } (the estimate as it is now) or { no: message }.
  function stillSo(estimateId, est, named) {
    return readDoc('estimates', estimateId).then(function (f) {
      if (!f) return { est: est };   // no answer: the same fallback the first read takes
      if (f._missing) return { no: 'Could not load that estimate. Try again.' };
      var V2 = root.EstimateV2UI, lock = V2 && typeof V2.lockOf === 'function' ? V2.lockOf(f) : null;
      if (lock) return { no: LOCKED[lock] };
      var now = atRisk(f);
      if (String(f.leadId || '') !== String(est.leadId || '') || (named && ((now.claim && !named.claim) || now.photos > named.photos))) {
        return { no: 'This estimate changed while you were deciding, so nothing was changed. Try again.' };
      }
      return { est: f };
    });
  }

  // → { ok, message, kind, customer?, leadId? }. leadId null = Unassign.
  // null when he was asked about a link already sent and said no.
  // opts = { customer }: the record the card showed (a customer just made from
  // the estimate may not be in the list yet).
  function assign(estimateId, leadId, opts) {
    estimateId = String(estimateId || '');
    leadId = leadId ? String(leadId) : null;
    opts = opts || {};
    var verb = leadId ? 'assign' : 'unassign';
    function no(message) { return { ok: false, message: message, kind: 'error' }; }
    var reg = root && root.__NBD_CALL_REGISTRY;
    if (!reg || typeof reg._assignEstimateToLead !== 'function') return Promise.resolve(no(MSG_NO_ASSIGN));
    if (!estimateId) return Promise.resolve(no('Failed to ' + verb));

    return readDoc('estimates', estimateId).then(function (fresh) {
      var mem = listOf('_estimates').filter(function (e) { return e && String(e.id) === estimateId; })[0] || null;
      var est = fresh && !fresh._missing ? fresh : (fresh ? null : mem);
      if (!est) return no('Could not load that estimate. Try again.');
      var V2 = root.EstimateV2UI;
      if (!V2 || typeof V2.lockOf !== 'function') return no('Reload the page and try again.');
      var lock = V2.lockOf(est);
      if (lock) return no(LOCKED[lock]);

      var asked = linkIsShared(estimateId, leadId);   // a question will be on screen: read the estimate again afterwards
      var named = null;                               // what Unassign (or a move) said it would clear
      var target = sharedLinkOk(estimateId, leadId).then(function (go) {
        if (!go) return null;
        if (leadId) {
          var found = opts.customer && String(opts.customer.id) === leadId ? { status: statusOf(opts.customer), customer: opts.customer } : resolveCustomer(leadId);
          return Promise.resolve(found).then(function (t) {
            // A move to a DIFFERENT customer clears the claim and photos like Unassign does: ask the same way, and only when
            // there is any (atRisk is empty for an estimate with no customer: attaching a walk-in estimate asks nothing). A
            // customer that is not there is refused below with its own sentence, never asked about first.
            if (String(est.leadId) === leadId || (t.status !== 'live' && t.status !== 'archived')) return t;
            var risk = atRisk(est);
            if (!risk.claim && !risk.photos) return t;
            asked = true; named = risk;
            return clearOk(est, risk, t.customer).then(function (yes) { return yes ? t : null; });
          });
        }
        var risk = atRisk(est);
        if (!risk.claim && !risk.photos) return { status: 'live', customer: null };
        asked = true; named = risk;
        return clearOk(est, risk).then(function (yes) { return yes ? { status: 'live', customer: null } : null; });
      }).then(function (t) {
        if (!t || !asked) return t;
        return stillSo(estimateId, est, named).then(function (s) {
          if (s.no) return { refused: s.no };
          est = s.est;
          if (!leadId) return t;
          // The customer too: it can be deleted while the question is open. Only a record that says it is deleted counts: one that
          // cannot be read (no signal, or a permanent delete the rules answer with a refusal) or that the page holds but the
          // server has not caught up on is not "gone", and a customer the card just made may not be readable yet.
          return readCustomer(leadId).then(function (again) {
            return again.status === 'deleted' ? { refused: 'Could not find that customer.' } : t;
          });
        });
      });
      return target.then(function (t) {
        if (!t) return null;
        if (t.refused) return no(t.refused);
        if (leadId && (t.status === 'deleted' || t.status === 'missing')) return no('Could not find that customer.');
        if (leadId && t.status === 'unknown') return no('Could not load that customer. Try again.');
        var customer = t.customer;
        var prev = est.leadId && String(est.leadId) !== leadId ? String(est.leadId) : null;
        // The customer the estimate is leaving, as it is NOW: the dashboard's assign
        // clears that customer's main-estimate pointer, and the rule below needs it.
        return (prev ? readDoc('leads', prev) : Promise.resolve(null)).then(function (before) {
          var done;
          try { done = Promise.resolve(reg._assignEstimateToLead(estimateId, leadId)); } catch (_) { done = Promise.resolve(false); }
          return done.catch(function () { return false; }).then(function (landed) {
            if (landed !== true) return no('Failed to ' + verb);
            var out = { ok: true, kind: 'success', customer: customer, leadId: leadId };

            // The customer's own details ride with the estimate (a send goes to them),
            // and nothing of the customer it left stays. Compared with the estimate as
            // the dashboard's assign left it (it already wrote a listed customer's name
            // and address).
            var want = carryDetails(est, leadId ? customer : null);
            var cur = listOf('_estimates').filter(function (e) { return e && String(e.id) === estimateId; })[0] || est;
            function held(k) { return k === 'claim' ? (cur.claim || null) : (k === 'photos' ? (Array.isArray(cur.photos) ? cur.photos : []) : str(cur[k])); }
            var data = {};
            Object.keys(want).forEach(function (k) { if (JSON.stringify(want[k]) !== JSON.stringify(held(k))) data[k] = want[k]; });
            var copied = Object.keys(data).length ? (function () {
              var mem2 = {}; Object.keys(data).forEach(function (k) { mem2[k] = data[k]; });
              if (typeof root.serverTimestamp === 'function') data.updatedAt = root.serverTimestamp();
              return writeDoc('estimates', estimateId, data).then(function (w) { if (w) patchMemory(root._estimates, estimateId, mem2); return w; });
            })() : Promise.resolve(true);

            return copied.then(function (copyOk) {
              // The open deal follows the estimate: the customer it was made for, or none.
              var CB = root.CloseBoard;
              if (CB && typeof CB.updateDeal === 'function') {
                try {
                  var d = openDeal(estimateId);
                  if (d && leadId && d.leadId !== leadId) CB.updateDeal(d.id, { leadId: leadId });
                  else if (d && !leadId && d.leadId) CB.updateDeal(d.id, { leadId: null, customerEmail: '', customerPhone: '' });
                } catch (_) { /* the deal is refreshed the next time the estimate is sent */ }
              }
              return clearOldCustomer(prev, before, est).then(function () {
                if (leadId) {
                  out.message = copyOk
                    ? '\u2713 Assigned to ' + (str(customer && customer.firstName) || displayName(customer) || displayAddress(customer) || 'customer')
                    : 'Assigned, but the customer\'s email and phone were not copied to the estimate. Open the estimate and save it.';
                } else {
                  out.message = copyOk ? '\u2713 Estimate unassigned'
                    : 'Unassigned, but the old customer\'s email and phone are still on the estimate. Open the estimate and clear them.';
                }
                if (!copyOk) out.kind = 'error';
                return out;
              });
            });
          });
        });
      });
    });
  }

  // The customer an estimate left: its main estimate moves on, and a job value
  // that came from this estimate goes with it (a number the rep typed stays).
  // Best effort: the estimate has already moved.
  function clearOldCustomer(prev, before, est) {
    if (!prev || !before || before._missing) return Promise.resolve();
    var rows = root && root.NBDCustomerEstimateRows;
    var value = rows && rows.estimateValue;
    if (typeof value !== 'function') return Promise.resolve();
    var sync = api.leadSync;
    return Promise.resolve().then(function () { return typeof sync === 'function' ? sync() : null; }).then(function (mod) {
      if (!mod || typeof mod.planLeadAfterEstimateRemoval !== 'function') return;
      var plan = mod.planLeadAfterEstimateRemoval({ lead: before, leadId: prev, removedEstimate: est, estimates: listOf('_estimates'), estValue: value });
      if (!plan) return;
      var patch = Object.assign({}, plan.patch);
      // The installed app has nbdConfirm; a browser tab asks with the native box.
      var ask = plan.confirm ? Promise.resolve((root.nbdConfirm || function (m) { return root.confirm(m); })(plan.confirm.message)) : Promise.resolve(false);
      return ask.then(function (yes) {
        if (plan.confirm && yes) patch.jobValue = plan.confirm.newVal;
        return writeDoc('leads', prev, patch).then(function (w) {
          if (!w) return;
          var seen = [];
          [peekCustomer(prev) && peekCustomer(prev).customer, root._leadDoc].forEach(function (c) {
            if (c && String(c.id) === prev && seen.indexOf(c) === -1) { seen.push(c); Object.assign(c, patch); }
          });
        });
      });
    }).catch(function () { /* a stale pointer on the old customer is display-only */ });
  }

  // The card, then assign. → the assign result, or null when he cancelled or skipped.
  function pickAndAssign(estimateId, est, more) {
    est = est || {};
    var reg = root && root.__NBD_CALL_REGISTRY;
    // The customer page cannot assign: say so before a card that leads nowhere.
    if (!reg || typeof reg._assignEstimateToLead !== 'function') return Promise.resolve({ ok: false, message: MSG_NO_ASSIGN, kind: 'error' });
    // A signed estimate on the list: no card to pick from (assign checks again on a fresh read).
    var V2 = root.EstimateV2UI, lock = V2 && typeof V2.lockOf === 'function' ? V2.lockOf(est) : null;
    if (lock) return Promise.resolve({ ok: false, message: LOCKED[lock], kind: 'error' });
    var typed = est.leadId ? {} : { name: str(est.owner), address: str(est.addr), phone: str(est.customerPhone), email: str(est.customerEmail) };
    // Nothing typed on the estimate: nothing to make a customer from, so no such row.
    var ctx = Object.assign({ typed: typed, browse: 100, unassign: !!est.leadId, noNew: !!est.leadId || !(typed.name || typed.address) }, more || {});
    return api.suggest(ctx).then(function (pick) {
      if (pick && pick.createFailed) return { ok: false, message: 'The customer was not added, so the estimate is not attached yet.', kind: 'error' };
      if (!pick || pick.action === 'cancel' || pick.action === 'skip') return null;
      if (pick.action === 'unassign') return api.assign(estimateId, null);
      return api.assign(estimateId, pick.id, { customer: pick.customer });
    });
  }

  // One object, so a caller (and a test) that swaps api.ask swaps it for the
  // cards above too.
  var api = {
    ask: ask, openCardLeadId: openCardLeadId, unsavedLabel: unsavedLabel,
    normPhone: normPhone, phoneDigits: phoneDigits, normEmail: normEmail, normAddress: normAddress,
    displayName: displayName, displayAddress: displayAddress, splitName: splitName,
    findMatches: findMatches, searchCustomers: searchCustomers,
    contactPlan: contactPlan, leadPatch: leadPatch, createPayload: createPayload,
    peekCustomer: peekCustomer, resolveCustomer: resolveCustomer,
    suggest: suggest, createFromTyped: createFromTyped, syncContact: syncContact, applyContact: applyContact,
    carryContact: carryContact, phoneOf: phoneOf, emailOn: emailOn, nameIsTheirs: nameIsTheirs, blankDetails: blankDetails, carryDetails: carryDetails, assign: assign, pickAndAssign: pickAndAssign, leadSync: leadSync
  };
  return api;
});

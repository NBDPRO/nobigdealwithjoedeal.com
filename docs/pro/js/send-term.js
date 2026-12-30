/**
 * send-term.js — "Good through": the last day of what is being sent for signature
 * (Joe, 2026-12-28). The rep types any number of days or picks a date, 30 days unless
 * they change it, and the signing link ends that same day. With a quote behind it that
 * day is also the date the quote prints; the server writes it there when it makes the
 * link (functions/esign-logic.js linkEnd, esign-io.js setQuoteDay).
 *
 * window.NBDSendTerm:
 *   field({ lastDay?, days?, quote? }) -> { el, value(), ok() }   the two boxes, for a page
 *   ask({ lastDay?, days?, quote?, send? })                       the same in a window
 *   askForEstimate(estimateId, { days?, send? })                  reads the quote's date first
 *   askForDocument({ leadId, type })                              a contract follows the customer's quote
 * An ask resolves to null when the rep backs out, else { validThrough }: 'YYYY-MM-DD',
 * or '' when they left the day as it was. No inline handlers, no innerHTML.
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;

  var DAY = 86400000, MAX_DAYS = 365, QUOTE_DAYS = 30;
  var QUICK = [7, 14, 30, 60, 90];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymdOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function utc(ymd) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    var t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
    return m && new Date(t).toISOString().slice(0, 10) === m[0] ? t : NaN;
  }
  function plus(ymd, days) { return new Date(utc(ymd) + days * DAY).toISOString().slice(0, 10); }
  function today() { return ymdOf(new Date()); }
  function daysTo(ymd) { return Math.round((utc(ymd) - utc(today())) / DAY); }
  function label(ymd) {
    return new Date(utc(ymd)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }
  function toDate(v) {
    if (v == null || v === '') return null;
    if (typeof v.toDate === 'function') return v.toDate();
    var d = typeof v.seconds === 'number' ? new Date(v.seconds * 1000) : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  /** The last day a quote prints, the same rule as the server's; '' when none counts (signed, or no date). */
  function quoteDay(est) {
    if (!est || est.signatureStatus === 'signed' || (est.signedPrice && est.signedPrice.fields)) return '';
    if (!isNaN(utc(est.validThrough))) return est.validThrough;
    var made = toDate(est.createdAt);
    return made ? plus(ymdOf(made), QUOTE_DAYS) : '';
  }

  function styles() {
    var d = root.document;
    if (d.getElementById('nbd-send-term-styles')) return;
    var st = d.createElement('style');
    st.id = 'nbd-send-term-styles';
    st.textContent = [
      '.stm-win{margin:auto;width:min(420px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;box-sizing:border-box;padding:20px;border:1px solid var(--br,#2a2f35);border-radius:var(--r-lg,14px);background:var(--s2,#181c22);color:var(--t,#e8eaf0);font-family:inherit}',
      '.stm-win::backdrop{background:rgba(11,13,16,.72)}',
      '.stm-title{margin:0 0 12px;font-size:18px;font-weight:700;line-height:1.25}',
      '.stm-field{display:flex;flex-direction:column;gap:10px;min-width:0;margin:0;padding:0;border:0}',
      '.stm-boxes{display:flex;flex-wrap:wrap;gap:10px}',
      '.stm-boxes label{display:flex;flex-direction:column;gap:4px;flex:1 1 130px;font-size:14px;font-weight:700}',
      '.stm-boxes input{box-sizing:border-box;width:100%;min-height:44px;padding:0 12px;font:inherit;font-size:16px;font-weight:400;color:inherit;background:var(--s,#111418);border:1px solid var(--br,#2a2f35);border-radius:var(--r-md,8px)}',
      '.stm-quick{display:flex;flex-wrap:wrap;gap:8px}',
      '.stm-btn{box-sizing:border-box;min-height:44px;padding:0 14px;font:inherit;font-size:14px;font-weight:700;cursor:pointer;color:inherit;background:transparent;border:1px solid var(--br,#2a2f35);border-radius:var(--r-md,8px)}',
      '.stm-btn[aria-pressed="true"]{border-color:var(--orange,#BD5728)}',
      '.stm-btn:disabled{opacity:.5;cursor:not-allowed}',
      '.stm-btn:focus-visible,.stm-boxes input:focus-visible{outline:2px solid var(--orange,#BD5728);outline-offset:2px}',
      '.stm-go{background:var(--orange,#BD5728);border-color:var(--orange,#BD5728);color:var(--accent-fg,#fff)}',
      '.stm-line{margin:0;font-size:14px;line-height:1.4}',
      '.stm-bad{color:var(--red,#dc2626)}',
      '.stm-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}'
    ].join('\n');
    (d.head || d.body).appendChild(st);
  }
  function mk(tag, cls, text) {
    var e = root.document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, text) { var b = mk('button', cls, text); b.type = 'button'; return b; }

  function field(o, onChange) {
    o = o || {};
    styles();
    var printed = isNaN(utc(o.lastDay)) ? '' : o.lastDay;
    var over = !!printed && daysTo(printed) < 0;
    var far = !!printed && daysTo(printed) > MAX_DAYS;   // saved before the one-year cap (Joe, 2026-12-29)
    var start = printed && !over && !far ? printed : plus(today(), o.days > 0 ? o.days : QUOTE_DAYS);
    var day = start;

    var el = mk('div', 'stm-field');
    if (over) el.appendChild(mk('p', 'stm-line', 'This quote was good through ' + label(printed) + '. Send an updated quote, or pick a new last day for this one.'));
    if (far) el.appendChild(mk('p', 'stm-line', 'This quote says it is good through ' + label(printed) + '. Pick a last day no more than a year from now.'));
    var boxes = mk('div', 'stm-boxes');
    var daysBox = mk('input'), dateBox = mk('input');
    daysBox.type = 'number'; daysBox.min = '1'; daysBox.max = String(MAX_DAYS); daysBox.step = '1'; daysBox.inputMode = 'numeric';
    dateBox.type = 'date'; dateBox.min = plus(today(), 1); dateBox.max = plus(today(), MAX_DAYS);
    [['Days', daysBox], ['Last day', dateBox]].forEach(function (p) {
      var l = mk('label', '', p[0]); l.appendChild(p[1]); boxes.appendChild(l);
    });
    var quick = mk('div', 'stm-quick');
    var picks = QUICK.map(function (n) {
      var b = button('stm-btn', n + ' days');
      b.addEventListener('click', function () { set(plus(today(), n)); });
      quick.appendChild(b);
      return b;
    });
    var line = mk('p', 'stm-line');
    line.setAttribute('role', 'status');
    [boxes, quick, line].forEach(function (n) { el.appendChild(n); });

    // Today is good only as the day the quote already prints; a new pick starts tomorrow.
    function ok() { var n = daysTo(day); return n <= MAX_DAYS && (n >= 1 || day === start); }
    function set(next, from) {
      day = next;
      var n = daysTo(day);
      if (from !== daysBox) daysBox.value = isNaN(n) ? '' : String(n);
      if (from !== dateBox) dateBox.value = isNaN(n) ? '' : day;
      picks.forEach(function (b, i) { b.setAttribute('aria-pressed', String(QUICK[i] === n)); });
      line.className = 'stm-line' + (ok() ? '' : ' stm-bad');
      line.textContent = !ok() ? 'Pick a last day from tomorrow up to a year from now.'
        : (o.quote ? 'The quote and its signing link both end ' : 'The signing link ends ') + label(day) + '.'
          + (printed && day !== printed ? ' The date on the quote changes to match.' : '');
      if (onChange) onChange();
    }
    daysBox.addEventListener('input', function () {
      set(/^\d{1,4}$/.test(daysBox.value) ? plus(today(), +daysBox.value) : '', daysBox);
    });
    dateBox.addEventListener('input', function () { set(dateBox.value, dateBox); });
    set(start);
    return { el: el, ok: ok, value: function () { return day === start && !over && !far ? '' : day; } };
  }

  function ask(o) {
    o = o || {};
    return new Promise(function (done) {
      var win = mk('dialog', 'stm-win');
      var title = mk('h2', 'stm-title', o.quote ? 'How long is this quote good for?' : 'How long should the link last?');
      title.id = 'stm-title';
      win.setAttribute('aria-labelledby', 'stm-title');
      var go = button('stm-btn stm-go', o.send || 'Send');
      var back = button('stm-btn', 'Cancel');
      var f = field(o, function () { if (f) go.disabled = !f.ok(); });
      var out = null;
      go.addEventListener('click', function () { if (f.ok()) { out = { validThrough: f.value() }; win.close(); } });
      back.addEventListener('click', function () { win.close(); });
      win.addEventListener('close', function () { win.remove(); done(out); });   // Esc closes it too
      var foot = mk('div', 'stm-foot');
      foot.appendChild(back); foot.appendChild(go);
      [title, f.el, foot].forEach(function (n) { win.appendChild(n); });
      root.document.body.appendChild(win);
      win.showModal();
      go.focus();
    });
  }

  async function readDoc(col, id) {
    var s = await root.getDoc(root.doc(root.db, col, id));
    return s && s.exists() ? s.data() : null;
  }
  async function askForEstimate(estimateId, o) {
    var lastDay = estimateId ? quoteDay(await readDoc('estimates', estimateId)) : '';
    return ask(Object.assign({}, o, { lastDay: lastDay, quote: !!lastDay }));
  }
  async function askForDocument(o) {
    if (o.type === 'proposal') return { validThrough: '' };   // it prints its own last day; the link ends then
    var lead = o.type === 'contract' && o.leadId ? await readDoc('leads', o.leadId) : null;
    return askForEstimate(lead && lead.primaryEstimateId);
  }

  /**
   * Send for signature. When the server says this customer already signed for this kind of work
   * (functions/signed-work.js), ask whether this one is separate: Yes sends it and the estimate is
   * remembered as separate work; No sends nothing and the caller shows the server's own words.
   */
  async function sending(fn, payload) {
    try { return await fn(payload); } catch (e) {
      if (!(e && e.details && e.details.overlap === true)) throw e;
      var yesNo = typeof root.nbdConfirm === 'function' ? root.nbdConfirm : function (m) { return Promise.resolve(root.confirm(m)); };
      if (await yesNo('This customer already signed for this kind of work. Is this separate work, to be done and paid for as well? If it replaces what they signed, press Cancel, change the signed estimate and send that one again.') !== true) throw e;
      return fn(Object.assign({}, payload, { separateWork: true }));
    }
  }

  root.NBDSendTerm = { sending: sending, field: field, ask: ask, askForEstimate: askForEstimate, askForDocument: askForDocument, quoteDay: quoteDay };
})(typeof window !== 'undefined' ? window : null);

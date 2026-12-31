/**
 * two-option-page.js: the customer's side of a quote with two options (J-135
 * Part B, 2026-12-30). documentation/projects/TWO-OPTION-QUOTES-2026-12-30.md
 *
 * estimate-view.js owns the page (link, header, footer, questions) and gives
 * this file a box to fill. The two options come from getEstimateForView
 * (functions/two-option-pick.js pageView), which also says whether a pick can be
 * made right now. A pick goes to sendPortalMessage with kind 'pick_option'; the
 * server checks everything again and records it once, however often it is sent.
 *
 * A tap on "Pick this one" records nothing. It asks, says plainly that this is
 * not signing or paying, and only "Yes, this is my pick" sends it.
 */
(function () {
  'use strict';
  const SEND_TIMEOUT_MS = 20000;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(text, cls, fn) { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function add(box, kids) { kids.forEach(function (k) { if (k) box.appendChild(k); }); return box; }
  function money(cents) {
    return '$' + (cents / 100).toLocaleString('en-US', cents % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
  }
  function list(items) { return add(el('ul', 'ev-opt-items'), (items || []).map(function (t) { return el('li', '', t); })); }
  function paras(text) { return String(text || '').split(/\n+/).filter(Boolean).map(function (t) { return el('p', 'ev-pay-terms', t); }); }

  /** "call Joe at (555) 555-0100", with the number a link. */
  function callLine(o, before, after) {
    const p = el('p', '', before + ' ' + (o.two.who || 'us'));
    if (o.phone) {
      const a = el('a', '', o.phone); a.href = 'tel:' + String(o.phone).replace(/[^\d+]/g, '');
      p.appendChild(document.createTextNode(' at ')); p.appendChild(a);
    }
    p.appendChild(document.createTextNode(after || '.'));
    return p;
  }

  async function send(o, id) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(function () { ctl.abort(); }, SEND_TIMEOUT_MS) : null;
    try {
      const r = await fetch(o.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl ? ctl.signal : undefined,
        body: JSON.stringify(Object.assign({ kind: 'pick_option', token: o.token, estimateId: o.estimateId, optionId: id, version: o.two.version }, o.viewer || {})) });
      if (r.status >= 500) return null;
      return { ok: r.ok, body: (await r.json().catch(function () { return {}; })) || {} };
    } catch (e) { return null; } finally { if (timer) clearTimeout(timer); }
  }

  /** What they picked and what comes next. fresh = they just tapped it. */
  function pickedBox(o, picked, fresh) {
    const two = o.two, who = two.who || 'We';
    const box = el('section', 'ev-two-done'), h = el('h2', '', fresh ? 'Got it' + (two.firstName ? ', ' + two.firstName : '') + '. You picked ' + picked.name + '.' : 'You picked ' + picked.name + '.');
    h.tabIndex = -1;
    const next = el('ol', 'ev-opt-items');
    [(two.who ? who + ' sees' : 'We see') + ' your pick and ' + (two.who ? 'calls' : 'call') + ' you to go over the details.', 'You get the final contract for this option to read and sign.', picked.terms || ''].filter(Boolean)
      .forEach(function (t) { next.appendChild(el('li', '', t)); });
    add(box, [h, el('div', 'ev-tier-total', money(picked.cents)), fresh ? list(picked.items) : null, el('strong', '', 'What happens next'), next,
      el('p', '', (fresh ? 'You haven\u2019t signed or paid anything. ' : 'You haven\u2019t signed anything yet. ') + two.contractLine), callLine(o, 'Changed your mind? Call', ' any time before you sign.')]);
    return { box: box, heading: h };
  }

  /**
   * o = { box, two, phone, url, token, estimateId, viewer, validThrough, reload }
   * Fills o.box. two.open false = already picked: the page prints the quote itself under this.
   */
  function mount(o) {
    const two = o.two;
    o.box.textContent = '';
    if (!two.open) { o.box.appendChild(pickedBox(o, two.picked, false).box); return; }
    const can = !two.why;
    add(o.box, [el('h2', 'ev-section-title', 'Your two options')].concat(paras(two.intro), [
      can ? el('p', '', 'Pick the one you want. You can ask a question first, below.') : null]));
    if (!can) {
      const note = el('div', 'ev-next');
      if (two.why === 'expired') add(note, [el('strong', '', 'These prices have run out'), callLine(o, 'For an updated quote, call')]);
      else add(note, [el('strong', '', 'Pick by phone'), callLine(o, 'To tell us which one you want, call')]);
      o.box.appendChild(note);
    }
    const cards = el('div', 'ev-two'), ask = el('div', ''), buttons = [];
    let busy = false;

    two.options.forEach(function (x) {
      const c = el('section', 'ev-opt' + (x.recommended ? ' featured' : ''));
      c.setAttribute('aria-label', x.name);
      add(c, [x.recommended ? el('div', 'ev-opt-tag', two.recommendLabel) : null, el('h3', 'ev-tier-name', x.name), el('div', 'ev-tier-total', money(x.cents)), list(x.items),
        el('p', 'ev-pay-terms', x.terms)]);
      if (can) { const b = button('Pick this one', 'ev-opt-btn', function () { if (!busy) askFirst(x, b); }); b.setAttribute('aria-pressed', 'false'); buttons.push(b); c.appendChild(b); }
      cards.appendChild(c);
    });
    add(o.box, [cards, ask]);
    if (two.cardFeeNote) o.box.appendChild(el('p', 'ev-pay-terms', two.cardFeeNote));

    function mark(b) {
      buttons.forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); x.textContent = x === b ? 'Confirm below' : 'Pick this one'; });
    }
    function askFirst(x, b) {
      mark(b);
      ask.textContent = '';
      const box = el('div', 'ev-two-ask'), h = el('h2', '', x.name + ', ' + money(x.cents)), msg = el('p', ''), row = el('div', 'ev-cta-row');
      h.tabIndex = -1; msg.setAttribute('role', 'alert');
      const yes = button('Yes, this is my pick', '', async function () {
        if (busy) return;
        if (two.preview) { msg.textContent = 'This is a preview, so nothing was saved.'; return; }
        busy = true; yes.disabled = true; yes.textContent = 'Saving your pick\u2026'; msg.textContent = '';
        const r = await send(o, x.id);
        busy = false; yes.disabled = false; yes.textContent = 'Yes, this is my pick';
        if (r && r.ok && r.body.ok) {
          const done = pickedBox(o, Object.assign({ terms: x.terms }, r.body.picked), true);
          o.box.textContent = ''; o.box.appendChild(done.box);
          done.heading.focus(); done.box.scrollIntoView({ block: 'start' });
          return;
        }
        // No answer says nothing about whether it was saved. Sending it again is safe: it is recorded once.
        msg.textContent = r ? (r.body.error || 'Your pick was not saved.') : 'We couldn\u2019t tell if that went through. Check your connection and tap it again.';
        if (r && r.body.code === 'changed') row.appendChild(button('Show the current quote', 'ghost', o.reload));
      });
      const back = button('Go back', 'ghost', function () { if (busy) return; ask.textContent = ''; mark(null); b.focus(); });
      add(row, [yes, back]);
      add(box, [h, el('p', '', 'Is this the one you want? ' + two.pickMeans), el('p', '', two.contractLine), row, msg]);
      ask.appendChild(box);
      h.focus(); box.scrollIntoView({ block: 'center' });
    }
  }

  window.NBDTwoOptionPage = { mount: mount };
})();

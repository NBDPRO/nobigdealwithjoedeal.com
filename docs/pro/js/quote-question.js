/**
 * quote-question.js — "Ask a question" / "Request a change" on a page that
 * shows a quote (2026-12-22): the shared quote page (/deal/<token>, where
 * getDealRoom adds this file and the nbd-quote-question meta) and the
 * estimate page (estimate-view.js calls NBDQuoteQuestion.mount).
 *
 * One short form for both choices. It posts to sendPortalMessage
 * (functions/quote-question.js), which adds a message to the customer's own
 * thread and changes nothing on the quote. A dropped connection says nothing
 * about whether the message arrived, so the page asks again with the same
 * request id (recorded once) before it says anything.
 */
(function () {
  'use strict';

  const SEND_TIMEOUT_MS = 20000;
  const RECHECK_MS = 2000;
  const LABEL = { question: 'Your question', change_request: 'What would you like changed?' };
  const BTN = 'min-height:44px;padding:10px 16px;border-radius:10px;border:2px solid currentColor;background:transparent;color:inherit;font:inherit;font-size:15px;font-weight:700;cursor:pointer;flex:1 1 130px;';

  function newId() {
    const a = new Uint8Array(16);
    window.crypto.getRandomValues(a);
    return Array.from(a, (n) => n.toString(16).padStart(2, '0')).join('');
  }

  /** → { status, body } or null when there is no answer to go by. */
  async function post(url, body) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), SEND_TIMEOUT_MS) : null;
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, signal: ctl ? ctl.signal : undefined });
      if (r.status >= 500) return null;
      return { status: r.status, body: (await r.json().catch(() => ({}))) || {} };
    } catch (e) {
      return null;
    } finally { if (timer) clearTimeout(timer); }
  }

  /**
   * o = { url, link: { dealToken } | { token, estimateId }, note, className?,
   *       rowClass?, ghostClass? } — the classes are the page's own buttons;
   * without them the form brings plain ones that take the page's text color.
   * → the box to put on the page.
   */
  function build(o) {
    const make = (tag, props, css) => {
      const n = Object.assign(document.createElement(tag), props || {});
      if (css) n.style.cssText = css;
      return n;
    };
    const button = (text, cls, css) => make('button', { type: 'button', textContent: text, className: cls || '' }, o.rowClass ? '' : BTN + (css || ''));
    const row = () => make('div', { className: o.rowClass || '' }, o.rowClass ? '' : 'display:flex;flex-wrap:wrap;gap:10px;');

    const box = make('div', { className: o.className || '' }, o.className ? '' : 'max-width:520px;margin:20px auto 0;text-align:left;');
    const openers = row();
    const ask = { question: button('Ask a question', o.ghostClass), change_request: button('Request a change', o.ghostClass) };
    const form = make('div', { id: 'qqForm', hidden: true });
    const label = make('label', { htmlFor: 'qqText' }, 'display:block;font-size:15px;font-weight:700;margin:14px 0 6px;');
    const text = make('textarea', { id: 'qqText', rows: 4, maxLength: 2000 },
      'display:block;width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #6b7280;background:#fff;color:#14181F;font:inherit;font-size:16px;line-height:1.45;resize:vertical;');
    const note = make('p', { id: 'qqNote', textContent: o.note }, 'font-size:14px;line-height:1.5;margin:8px 0 12px;');
    const actions = row();
    const send = button('Send', '', 'background:#fff;color:#14181F;border-color:#fff;');
    const cancel = button('Cancel', o.ghostClass);
    const msg = make('p', { id: 'qqMsg', tabIndex: -1 }, 'font-size:15px;line-height:1.5;margin:12px 0 0;overflow-wrap:anywhere;outline:none;');
    text.setAttribute('aria-describedby', 'qqNote');
    openers.append(ask.question, ask.change_request);
    actions.append(send, cancel);
    form.append(label, text, note, actions);
    box.append(openers, form, msg);

    let kind = '';
    let busy = false;
    let unconfirmed = null;   // the request whose answer never came

    function say(words, problem) {
      msg.setAttribute('role', problem ? 'alert' : 'status');
      msg.textContent = words || '';
    }
    function show(k) {
      kind = k;
      form.hidden = !k;
      Object.keys(ask).forEach((x) => {
        ask[x].setAttribute('aria-expanded', x === k ? 'true' : 'false');
        ask[x].setAttribute('aria-controls', 'qqForm');
      });
      if (k) label.textContent = LABEL[k];
    }
    // New words or the other choice is a new message, never a check of the old one.
    function changed() {
      if (!unconfirmed) return;
      unconfirmed = null;
      send.textContent = 'Send';
      say('');
    }
    function open(k) {
      if (busy) return;
      if (k !== kind) { changed(); say(''); }
      show(k);
      text.focus();
    }

    async function submit() {
      if (busy) return;
      const words = text.value.trim();
      if (!words) { say('Write your message first.', true); text.focus(); return; }
      busy = true;
      const body = unconfirmed || JSON.stringify(Object.assign({ kind: kind, text: words, requestId: newId() }, o.link));
      send.disabled = true; text.readOnly = true;
      send.textContent = unconfirmed ? 'Checking...' : 'Sending...';
      say('');
      let res = await post(o.url, body);
      if (!res) {
        send.textContent = 'Checking...';
        await new Promise((done) => setTimeout(done, RECHECK_MS));
        res = await post(o.url, body);
      }
      busy = false;
      send.disabled = false; text.readOnly = false;
      if (!res) {
        unconfirmed = body;
        send.textContent = 'Check again';
        send.focus({ preventScroll: true });   // it lost focus while it was off
        say('We could not confirm that this was sent. Check your connection, then tap Check again. It will not be sent twice.', true);
        return;
      }
      unconfirmed = null;
      send.textContent = 'Send';
      if (res.status !== 200 || res.body.ok !== true) {
        send.focus({ preventScroll: true });
        const slow = res.status === 429 && !res.body.code;   // the per-minute limit, which clears by itself
        say(slow ? 'Too many tries right now. Wait a minute, then tap Send again.' : (res.body.error || 'Could not send. Please try again.'), true);
        return;
      }
      text.value = '';
      show('');
      say('Sent. ' + (res.body.company || 'Your contractor') + ' will get back to you.'
        + (res.body.projectPage ? ' Your message is also on your project page.' : ''));
      msg.focus({ preventScroll: true });
    }

    show('');
    text.addEventListener('input', changed);
    ask.question.addEventListener('click', () => open('question'));
    ask.change_request.addEventListener('click', () => open('change_request'));
    send.addEventListener('click', submit);
    cancel.addEventListener('click', () => {
      if (busy) return;
      const back = ask[kind];
      show(''); changed(); say('');
      if (back) back.focus();
    });
    return box;
  }

  window.NBDQuoteQuestion = { build: build };

  // The shared quote page: under the Accept button, on the customer's own link only.
  const meta = (n) => (document.querySelector('meta[name="' + n + '"]') || {}).content || '';
  const accept = document.getElementById('submitBtn');
  if (accept && meta('nbd-quote-question') && meta('nbd-deal-token')) {
    accept.insertAdjacentElement('afterend', build({
      url: meta('nbd-quote-question'), link: { dealToken: meta('nbd-deal-token') },
      note: 'This does not change your quote, and you can still accept it.',
    }));
  }
})();

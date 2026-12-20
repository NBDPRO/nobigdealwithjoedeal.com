/**
 * card-pay.js — the homeowner card page (docs/pro/card-pay.html; server functions/card-pay.js, J-034).
 *
 * 1. cardPayStart: what is due now, the PaymentIntent id (never its client secret), Stripe's
 *    publishable key, the fee sentence and the payment terms.
 * 2. The homeowner types a card into Stripe's Payment Element (cards only). "Show the card total"
 *    makes a PaymentMethod and asks cardPayQuote, which reads the card's funding type on the server:
 *    a credit card gets the fee as its own line, debit and prepaid cards get none.
 * 3. Only after the line is on screen (and the terms box is ticked) does Pay appear, showing the
 *    exact total. cardPayConfirm charges that card for that total, nothing else. Changing the card
 *    hides Pay until the new card is checked.
 * Nothing here works out a fee; the server does, every time.
 */
(function () {
  'use strict';
  const FUNCTIONS_BASE = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
    ? 'http://127.0.0.1:5001/nobigdeal-pro/us-central1'
    : 'https://us-central1-nobigdeal-pro.cloudfunctions.net';
  const $ = (sel) => document.querySelector(sel);
  const money = (c) => (Math.round(Number(c) || 0) / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' });

  function token() {
    let t = '';
    try { t = new URLSearchParams(location.search).get('token') || ''; } catch (_) { t = ''; }
    try {
      if (t) sessionStorage.setItem('nbdCardPayToken', t);
      else t = sessionStorage.getItem('nbdCardPayToken') || '';
    } catch (_) { /* private mode: the query string still works */ }
    return t.trim();
  }
  const TOKEN = token();

  function say(text, isError) {
    const m = $('[data-cp-msg]');
    if (!m) return;
    m.textContent = text || '';
    m.classList.toggle('msg-error', !!isError);
  }
  function backLink() {
    const a = $('[data-cp-back]');
    if (a && TOKEN) a.href = '/pro/portal.html?token=' + encodeURIComponent(TOKEN);
  }

  async function post(name, body) {
    const res = await fetch(FUNCTIONS_BASE + '/' + name, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ token: TOKEN }, body || {})),
    });
    let data = {};
    try { data = await res.json(); } catch (_) { data = {}; }
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Nothing was charged.'); e.code = data.code; throw e; }
    return data;
  }

  let stripe = null, elements = null, start = null, quote = null, pmId = '';

  function resetQuote() {
    quote = null; pmId = '';
    const q = $('[data-cp-quote]'), pay = $('[data-cp-pay]'), row = $('[data-cp-terms-row]');
    if (q) { q.hidden = true; q.textContent = ''; }
    if (row) row.hidden = true;
    if (pay) { pay.hidden = true; pay.disabled = true; }
  }

  function payEnabled() {
    const pay = $('[data-cp-pay]'), box = $('[data-cp-terms]');
    if (pay) pay.disabled = !(quote && box && box.checked);
  }

  async function checkCard() {
    resetQuote();
    say('Checking your card…');
    const sub = await elements.submit();
    if (sub.error) { say(sub.error.message, true); return; }
    const made = await stripe.createPaymentMethod({ elements });
    if (made.error) { say(made.error.message, true); return; }
    const q = await post('cardPayQuote', { paymentIntentId: start.paymentIntentId, paymentMethodId: made.paymentMethod.id });
    quote = q; pmId = made.paymentMethod.id;
    const line = $('[data-cp-quote]'); line.textContent = q.line; line.hidden = false;
    $('[data-cp-terms-row]').hidden = false;
    const pay = $('[data-cp-pay]'); pay.textContent = 'Pay ' + money(q.totalCents); pay.hidden = false;
    payEnabled();
    say('');
  }

  async function payNow() {
    if (!quote || !pmId) return;
    const pay = $('[data-cp-pay]'); pay.disabled = true;
    say('Processing…');
    const out = await post('cardPayConfirm', { paymentIntentId: start.paymentIntentId, paymentMethodId: pmId,
      agreedTotalCents: quote.totalCents, agreeTerms: $('[data-cp-terms]').checked === true });
    let status = out.status;
    if (status === 'requires_action' && out.clientSecret) {
      const r = await stripe.handleNextAction({ clientSecret: out.clientSecret });
      if (r.error) { say(r.error.message + ' Nothing more was charged.', true); resetQuote(); return; }
      status = r.paymentIntent && r.paymentIntent.status;
    }
    if (status === 'succeeded' || status === 'processing') return done();
    say('The card was not charged. Please try again or use another card.', true);
    resetQuote();
  }

  function done() {
    $('[data-cp-form]').hidden = true;
    say('Thank you. Your payment went through. Your project page updates on its own and shows the payment.');
  }

  async function init() {
    backLink();
    if (/(^|[?&])paid=1(&|$)/.test(location.search)) { done(); return; }
    if (!TOKEN) { say('This link is missing its code. Open the payment link from your project page again.', true); return; }
    try { start = await post('cardPayStart'); }
    catch (e) { say(e.message, true); return; }
    $('[data-cp-invoice]').textContent = start.invoiceNumber ? 'Invoice ' + start.invoiceNumber : '';
    $('[data-cp-base]').textContent = money(start.baseCents) + (start.kind === 'deposit' ? ' deposit due' : ' due');
    $('[data-cp-disclosure]').textContent = start.disclosure || 'Pay free by Zelle, check, ACH or wire (and cash).';
    $('[data-cp-terms-text]').textContent = String((start.terms && start.terms.text) || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1 (nobigdealwithjoedeal.com/terms)');
    if (typeof window.Stripe !== 'function') { say('The card form did not load. Please reload the page.', true); return; }
    stripe = window.Stripe(start.publishableKey);
    elements = stripe.elements({ mode: 'payment', amount: start.baseCents, currency: 'usd',
      paymentMethodCreation: 'manual', paymentMethodTypes: ['card'] });
    const el = elements.create('payment', { layout: 'tabs' });
    el.mount('[data-cp-element]');
    el.on('change', resetQuote);
    $('[data-cp-form]').hidden = false;
    $('[data-cp-check]').addEventListener('click', () => { checkCard().catch((e) => { say(e.message, true); resetQuote(); }); });
    $('[data-cp-terms]').addEventListener('change', payEnabled);
    $('[data-cp-pay]').addEventListener('click', () => { payNow().catch((e) => { say(e.message, true); resetQuote(); }); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

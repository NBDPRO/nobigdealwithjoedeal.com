/**
 * quick-quote-pay.js — the page a Quick Quote's card link opens (2026-12-29,
 * Joe: "Draft no debit fee").
 *
 *   GET  /pay/quote/<quoteId>/<token>   Two choices with their exact totals:
 *        debit or prepaid card (no fee), credit card (3% fee, held to what the card
 *        costs once quickQuoteFeeCap is on: quick-quote.js feeCapFor). Read only, so a
 *        mail scanner that opens the link changes nothing.
 *   POST the same URL, card=debit|credit   Makes a one-hour Stripe Checkout
 *        page for that choice and sends the customer to it.
 *
 * WHY A PAGE: a Stripe Payment Link is one fixed price and cannot tell a debit
 * card from a credit card, so its fee landed on both. A Checkout Session can
 * refuse a card by its funding type (payment_method_options.card.restrictions
 * .funding_types_blocked, Stripe API 2026-08-26), so:
 *   credit page  amount + fee, refuses debit and prepaid cards
 *   debit page   amount only, refuses credit cards
 * Stripe's own Link wallet skips that restriction, so it is hidden on both.
 *
 * The saved link, the quote and the customer are read again on every request
 * and the figures are worked out here; nothing the browser sends sets an
 * amount. Same switch as the links themselves (quick-quote.js linkModeFor):
 * with a live key and QUICK_QUOTE_LIVE_LINKS unset, no payment can start.
 *
 * The core (`handlePay`) takes its dependencies as arguments so the test
 * drives it with fakes.
 */
'use strict';

const crypto = require('crypto');
const QQ = require('./quick-quote-logic');
const Quote = require('./quick-quote');
const { secretOr } = require('./integrations/_shared');

// Older versions do not know funding_types_blocked and answer with an error,
// so a wrong pin stops the payment instead of charging a fee on a debit card.
const CHECKOUT_API_VERSION = '2026-08-26.dahlia';
const BLOCKED = { debit: ['credit'], credit: ['debit', 'prepaid'] };
const SESSION_SECONDS = 60 * 60;
const OTHER_WAYS = 'You can also pay by check, bank transfer (ACH) or Zelle with no fee.';

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function page(title, bodyHtml, headExtra) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex,nofollow">' + (headExtra || '') + '<title>' + esc(title) + '</title>'
    + '<style>body{margin:0;background:#f4f2ee;font-family:Lato,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#14181f;line-height:1.5}'
    + 'main{max-width:480px;margin:0 auto;padding:32px 16px}h1{font-size:22px;margin:0 0 8px;color:#1a3057}h2{font-size:17px;margin:0 0 4px;color:#1a3057}'
    + 'p{margin:0 0 12px;font-size:16px}.card{background:#fff;border:1px solid #d9d4ca;border-radius:10px;padding:18px;margin:16px 0}.small{font-size:14px;color:#4b5563}'
    + 'button,.btn{display:block;box-sizing:border-box;width:100%;min-height:48px;padding:12px 16px;border:0;border-radius:8px;background:#1a3057;color:#fff;font:inherit;font-weight:700;text-align:center;text-decoration:none;cursor:pointer}'
    + 'button:focus-visible,.btn:focus-visible{outline:3px solid #bd5728;outline-offset:2px}a{color:#1a3057}</style></head><body><main>' + bodyHtml + '</main></body></html>';
}

function contactLine(c) {
  return '<p class="small">Questions? Call <a href="tel:' + esc(String(c.phone || '').replace(/[^\d+]/g, '')) + '">' + esc(c.phone) + '</a> or email <a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>.</p>';
}

const COMPANY = QQ.companyFor(QQ.NBD_OWNER_UID, null);
const out = (status, title, html, head) => ({ status, html: page(title, html, head) });
const message = (status, title, text) => out(status, title, '<h1>' + esc(title) + '</h1><p>' + esc(text) + '</p>' + contactLine(COMPANY));

const invalid = () => message(404, 'This payment link isn’t working', 'It may have been replaced by a newer one. Ask us for a new link. ' + OTHER_WAYS);
const paidPage = () => message(200, 'Payment received', 'Thank you. There is nothing more to pay on this link.');
const changed = () => message(409, 'This quote has changed', 'The amount is not the same as when this link was made. Ask us for a new link.');
// Ohio's 10% limit, or a state that isn't clear. Never "pay another way": the limit is on every payment before work begins.
const refusedPage = (r) => message(409, 'This link can’t take a payment', (r.reason === 'OHIO_LIMIT' ? r.text : 'We need to check this quote before it can take a payment.') + ' Nothing was charged. Ask us about your payment.');
const unavailable = () => message(503, 'Card payment isn’t available right now', 'Open your link again in a few minutes. ' + OTHER_WAYS);

function choicePage(link, model, note) {
  const f = QQ.fmtCents;
  const plan = QQ.paymentLinkPlan(model.totals, model.terms, link.choice, false);
  const form = (card, label) => '<form method="post"><input type="hidden" name="card" value="' + card + '"><button type="submit">' + esc(label) + '</button></form>';
  return out(note ? 400 : 200, 'Choose your card',
    '<h1>Choose your card</h1><p>' + esc(plan.label) + (model.number ? ', ' + esc(model.number) : '') + ': <strong>' + f(link.amountCents) + '</strong></p>'
    + (note ? '<p role="alert"><strong>' + esc(note) + '</strong></p>' : '')
    + '<div class="card"><h2>Debit or prepaid card</h2><p>No card fee. You pay ' + f(link.amountCents) + '.</p>' + form('debit', 'Pay ' + f(link.amountCents) + ' by debit card') + '</div>'
    + '<div class="card"><h2>Credit card</h2><p>' + f(link.amountCents) + (model.feeCap ? ' plus a credit card fee of ' + f(link.feeCents) + '. The fee is ' + QQ.FEE_CAP_RULE
      : ' plus a ' + QQ.CARD_FEE_PCT + '% credit card fee of ' + f(link.feeCents)) + '. You pay ' + f(link.totalCents) + '.</p>'
    + form('credit', 'Pay ' + f(link.totalCents) + ' by credit card') + '</div>'
    + '<p>' + esc(OTHER_WAYS) + '</p>'
    + '<p class="small">You enter your card on Stripe’s secure page. It checks the card type, so if it doesn’t take your card, come back here and pick the other choice.</p>'
    + contactLine(COMPANY));
}

function parsePath(p) {
  const m = /\/pay\/quote\/([A-Za-z0-9_-]{1,128})\/([a-f0-9]{32})\/?$/.exec(String(p || ''));
  return m ? { quoteId: m[1], token: m[2] } : null;
}

function sameToken(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === 32 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** The link was already used: the payment on record is this link's own. */
function linkPaid(qq, link) { return !!(qq.paid && qq.paid.linkId && qq.paid.linkId === link.id); }

/** -> { page } to answer with, or { quote, link, model, mode }. */
async function load(deps, at) {
  const snap = at ? await deps.db.doc(`estimates/${at.quoteId}`).get() : null;
  const quote = snap && snap.exists ? snap.data() : null;
  const qq = (quote && quote.quickQuote) || {};
  const link = qq.paymentLink || null;
  if (!quote || quote.type !== 'quick_quote' || quote.deleted === true || !link || link.v !== 2 || !sameToken(link.token, at.token)) return { page: invalid() };
  if ((quote.companyId || quote.userId) !== QQ.NBD_OWNER_UID || !/^[A-Za-z0-9_-]{1,128}$/.test(String(quote.leadId || ''))) return { page: invalid() };
  if (linkPaid(qq, link)) return { page: paidPage() };
  const leadSnap = await deps.db.doc(`leads/${quote.leadId}`).get();
  const lead = leadSnap.exists ? leadSnap.data() : null;
  if (!lead) return { page: invalid() };
  const payer = await Quote.payerOf(deps, quote.leadId, lead);
  const feeCap = await Quote.feeCapFor(deps.db);
  const model = Quote.modelFor({ quote, lead, tenantKey: QQ.NBD_OWNER_UID, profile: null, feeCap, ...payer }, []);
  const refused = Quote.limitText(Quote.linkPlan(model, link.choice, payer.kyInsurance, feeCap));
  if (refused) return { page: refusedPage(refused) };
  if (!Quote.linkMatches(link, model, payer.kyInsurance, feeCap)) return { page: changed() };
  const mode = Quote.linkModeFor(deps.stripeKey(), deps.env, feeCap);
  if (!mode.allowed || mode.livemode !== (link.livemode === true)) return { page: unavailable() };
  return { quote, link, model };
}

/** What Stripe is asked for. Pure. */
function sessionParams(o) {
  const { link, card, quoteId, leadId, userId, label, number, nowMs, feeCap } = o;
  const fee = card === 'credit' ? link.feeCents : 0;
  const meta = {
    nbdProduct: 'quick_quote', quoteId, leadId: leadId || '', userId: userId || '', companyId: QQ.NBD_OWNER_UID,
    choice: link.choice, linkId: link.id, payWith: card, amountCents: String(link.amountCents), feeCents: String(fee),
  };
  const line = (name, cents) => ({ price_data: { currency: 'usd', product_data: { name }, unit_amount: cents }, quantity: 1 });
  return {
    mode: 'payment',
    line_items: [line(label + (number ? ' (' + number + ')' : ''), link.amountCents)].concat(fee > 0 ? [line(feeCap ? 'Credit card fee' : 'Credit card fee (' + QQ.CARD_FEE_PCT + '%)', fee)] : []),
    // Cards only: the fee is a card fee, so a bank payment must never carry it.
    allowed_payment_method_types: ['card'],
    payment_method_options: { card: { restrictions: { funding_types_blocked: BLOCKED[card] } } },
    wallet_options: { link: { display: 'never' } },
    custom_text: { submit: { message: card === 'credit' ? 'This page takes credit cards only. Debit and prepaid cards pay no fee: go back and choose debit.' : 'This page takes debit and prepaid cards only. No card fee is added.' } },
    expires_at: Math.floor(nowMs / 1000) + SESSION_SECONDS,
    success_url: link.url + '?done=1',
    cancel_url: link.url,
    metadata: meta,
    payment_intent_data: { metadata: meta },
  };
}

const API = { apiVersion: CHECKOUT_API_VERSION };

function goTo(url) {
  // A redirect after a form post is refused by the site's form-action 'self',
  // so the answer is a page that moves on by itself, with a button as well.
  return out(200, 'Opening the secure payment page', '<h1>Opening the secure payment page</h1><p><a class="btn" href="' + esc(url) + '">Continue to payment</a></p>',
    '<meta http-equiv="refresh" content="0;url=' + esc(url) + '">');
}
function stripeUrl(u) { try { const x = new URL(u); return x.protocol === 'https:' && x.host === 'checkout.stripe.com'; } catch (_) { return false; } }

async function start(deps, at, ctx, card) {
  const { link, quote, model } = ctx;
  const stripe = deps.stripe();
  const prior = link.session || null;
  if (prior && prior.id) {
    const s = await stripe.checkout.sessions.retrieve(prior.id, {}, API);
    if (s.status === 'complete') return paidPage();
    if (s.status === 'open') {
      if (prior.card === card && stripeUrl(s.url)) return goTo(s.url);
      // One open page per link, so a customer who changes their mind can't pay twice.
      await stripe.checkout.sessions.expire(prior.id, {}, API);
    }
  }
  const plan = QQ.paymentLinkPlan(model.totals, model.terms, link.choice, false);
  const made = await stripe.checkout.sessions.create(sessionParams({
    link, card, quoteId: at.quoteId, leadId: quote.leadId, userId: quote.userId, label: plan.label, number: model.number, nowMs: deps.now(), feeCap: model.feeCap,
  }), API);
  if (!made || !stripeUrl(made.url) || (made.livemode === true) !== (link.livemode === true)) throw new Error('unexpected_session');
  const ref = deps.db.doc(`estimates/${at.quoteId}`);
  const kept = await deps.db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    const l = (cur.exists && ((cur.data() || {}).quickQuote || {}).paymentLink) || null;
    if (!l || l.id !== link.id) return false;
    const now = (l.session && l.session.id) || null;
    if (now !== ((prior && prior.id) || null) && now !== made.id) return false;
    tx.set(ref, { quickQuote: { paymentLink: { session: { id: made.id, card } } } }, { merge: true });
    return true;
  });
  if (!kept) {
    // The link was replaced, or another tab started first: this page must not stay payable.
    await stripe.checkout.sessions.expire(made.id, {}, API);
    return message(409, 'Please try again', 'Another payment page was opened for this quote. Open your link again.');
  }
  deps.logger.info('quickQuotePay session', { quoteId: at.quoteId, card, livemode: made.livemode === true });
  return goTo(made.url);
}

async function handlePay(deps, req) {
  const at = parsePath(req.path);
  const ctx = await load(deps, at);
  if (ctx.page) return ctx.page;
  if (req.method === 'POST') {
    const card = req.body && req.body.card;
    if (card !== 'debit' && card !== 'credit') return choicePage(ctx.link, ctx.model, 'Pick debit or credit to go on.');
    try { return await start(deps, at, ctx, card); } catch (e) {
      deps.logger.error('quickQuotePay start_failed', { quoteId: at.quoteId, card, err: e && e.message });
      return unavailable();
    }
  }
  if (req.query && req.query.done === '1' && ctx.link.session) {
    // Back from Stripe, maybe before its webhook: ask Stripe, never the URL.
    try {
      const s = await deps.stripe().checkout.sessions.retrieve(ctx.link.session.id, {}, API);
      if (s.status === 'complete') return paidPage();
    } catch (e) { deps.logger.warn('quickQuotePay done_check_failed', { quoteId: at.quoteId, err: e && e.message }); }
  }
  return choicePage(ctx.link, ctx.model);
}

Object.assign(module.exports, { handlePay, parsePath, sessionParams, BLOCKED, CHECKOUT_API_VERSION });

// ── Cloud Function wiring (plain stubs when functions/node_modules is absent, as quick-quote.js). ──
let _sdk = null;
try {
  require.resolve('firebase-functions/v2/https');
  _sdk = { https: require('firebase-functions/v2/https'), params: require('firebase-functions/params'), v2: require('firebase-functions/v2') };
} catch (_) { _sdk = null; }
const onRequest = _sdk ? _sdk.https.onRequest : (_opts, fn) => fn;
const STRIPE_SECRET_KEY = _sdk ? _sdk.params.defineSecret('STRIPE_SECRET_KEY') : { value: () => '' };
const logger = _sdk ? _sdk.v2.logger : console;

exports.quickQuotePay = onRequest(
  { region: 'us-central1', invoker: 'public', maxInstances: 5, concurrency: 20, timeoutSeconds: 30, memory: '256MiB', secrets: [STRIPE_SECRET_KEY] },
  async (req, res) => {
    const send = (r) => {
      res.status(r.status)
        .set('Content-Type', 'text/html; charset=utf-8').set('Cache-Control', 'private, no-store')
        .set('X-Robots-Tag', 'noindex, nofollow').set('Referrer-Policy', 'no-referrer')
        .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
      res.send(req.method === 'HEAD' ? '' : r.html);
    };
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.status(405).send('Method not allowed'); return; }
    if (!(await require('./integrations/upstash-ratelimit').httpRateLimit(req, res, 'quickQuotePay:ip', 30, 60_000))) return;
    const key = secretOr(STRIPE_SECRET_KEY, '');
    let stripe = null;
    try {
      send(await handlePay({
        db: require('firebase-admin/firestore').getFirestore(), env: process.env, logger, now: () => Date.now(),
        KyLaw: require('./ky-insurance-law'), stripeKey: () => key,
        stripe: () => { if (!stripe) { const Stripe = require('stripe'); stripe = new Stripe(key, { apiVersion: '2023-10-16', maxNetworkRetries: 2, timeout: 20000 }); } return stripe; },
      }, { method: req.method, path: req.path, query: req.query, body: req.body }));
    } catch (e) {
      logger.error('quickQuotePay failed', { err: e && e.message });
      send(unavailable());
    }
  }
);

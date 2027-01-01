/**
 * quick-quote.js — the Quick Quote server endpoint (2026-12-14, J-021).
 * documentation/projects/QUICK-QUOTE-2026-12-14.md
 *
 * POST /quickQuote  { action, quoteId, ... }  (Firebase ID token in Authorization)
 *
 *   preview  Renders the quote PDF and returns what the send screen shows:
 *            From, To, subject, message, the PDF link, the payment-link choices.
 *            Sends nothing and charges nothing.
 *   link     Creates a Stripe card payment link for the deposit or the total,
 *            with the card fee as its own line (3%, never more than the card costs
 *            once quickQuoteFeeCap is on). TEST MODE ONLY unless the
 *            owner sets QUICK_QUOTE_LIVE_LINKS=on: with a live key and the flag
 *            unset, nothing is created and the call says why.
 *   send     Emails the quote, PDF attached, from the address the preview
 *            showed, to the email on the customer's own record only. Marks the
 *            quote Sent with who it went to and from.
 *
 * Every gate the generic sendEmail applies runs here too: role, verified
 * email, record access, do-not-contact, the owner's kill switch / canary, and
 * a daily cap. Customer text is checked against Joe's wording rules
 * (quick-quote-logic.js scanForbidden) before any PDF or email is made.
 *
 * The core (`handle`) takes its dependencies as arguments so the test drives
 * it with fakes; `exports.quickQuote` wires the real ones.
 */
'use strict';

const crypto = require('crypto');
const QQ = require('./quick-quote-logic');
const TO = require('./two-option-logic');
const { lapsed } = require('./two-option-gate');
const RepEmail = require('./rep-email-html');
const TenantOps = require('./tenant-ops-logic');
const JOBS = require('./jobs-logic');
const { flagForUid } = require('./doc-evidence');
const { costCapCents } = require('./card-cost');

const PAY_URL = 'https://nobigdealwithjoedeal.com/pay/quote/';
const NBD_FROM = 'Joe Deal <jd@nobigdealwithjoedeal.com>';
const NBD_REPLY_TO = 'info@nobigdealwithjoedeal.com';
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

class QuoteError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status; this.code = code; this.extra = extra || null;
  }
}

function tenantKeyOf(decoded) { return (decoded && (decoded.companyId || decoded.uid)) || null; }

function canAccess(decoded, rec) {
  if (!decoded || !rec) return false;
  if (rec.userId && rec.userId === decoded.uid) return true;
  if (decoded.role === 'admin') return true;
  const role = decoded.role || '';
  return (role === 'company_admin' || role === 'manager')
    && !!decoded.companyId && !!rec.companyId && rec.companyId === decoded.companyId;
}

/** A Stripe secret key that can only ever create test-mode objects. */
// The secret's text, trimmed; an unset secret reads as '' (never a stub).
function secretText(secret) { const v = secret.value(); return typeof v === 'string' ? v.trim() : ''; }

function isTestKey(key) { return /^(sk|rk)_test_/.test(String(key || '').trim()); }

/**
 * The card fee cap (Joe, 2026-11-18 and 2026-12-30): the fee is never more than the card costs.
 * null while quickQuoteFeeCap is off, else the private setting cardFeeConfig/{NBD}
 * { costPctBps, costFixedCents }: the lowest rate Stripe charges NBD for a credit card (the same
 * setting the invoice card page reads, draft #3546). It is never in this repo.
 * Stripe reports a payment's exact cost only after it is taken, and the customer sees the total
 * before that, so the cap comes from the rate. The lowest rate keeps it at or under every card's cost.
 * Throws when the switch can't be read: an unread switch must not turn back into a flat 3%.
 */
async function feeCapFor(db) {
  if (!(await flagForUid(db, QQ.NBD_OWNER_UID, { strict: true, flag: QQ.FEE_CAP_FLAG }))) return null;
  const s = await db.doc(`cardFeeConfig/${QQ.NBD_OWNER_UID}`).get();
  const c = (s.exists && s.data()) || {};
  return { costPctBps: c.costPctBps, costFixedCents: c.costFixedCents };
}

/** What a card link would charge: QQ.paymentLinkPlan with the credit fee held to the card's cost. */
function linkPlan(model, choice, kyInsurance, feeCap) {
  const plan = QQ.paymentLinkPlan(model.totals, model.terms, choice, kyInsurance);
  if (!plan.ok || !feeCap) return plan;
  const cost = costCapCents(plan.amountCents, feeCap);
  // Rounded down, so the fee is never a cent over the 3% either ($100.50 is $3.01, not $3.02).
  const feeCents = cost === null ? 0 : Math.min(plan.feeCents, Math.floor(plan.amountCents * QQ.CARD_FEE_PCT / 100), cost);
  return { ...plan, feeCents, totalCents: plan.amountCents + feeCents };
}

/** Why a link is refused for its size (Lincoln, 2026-12-30), or null when that is not the reason. */
function limitText(plan) {
  if (!plan || plan.ok || !/^(OHIO_LIMIT|STATE_UNKNOWN)$/.test(plan.reason)) return null;
  const job = (plan.byOption ? 'With the option, this ' : 'This ') + (plan.reason === 'OHIO_LIMIT' ? 'Ohio job' : 'job') + ' is over $25,000';
  return { reason: plan.reason, text: job + (plan.reason === 'OHIO_LIMIT'
    ? '. A payment link before work begins can be no more than 10%.'
    : ' and the property’s state isn’t clear, so it gets no payment link. Check the property address, state and ZIP.') };
}

const LINK_REFUSAL = {
  stripe_not_configured: 'Stripe is not set up, so no link was made.',
  live_links_off: 'Stripe is on a live key and live Quick Quote links are off, so no link was made. They stay off until the owner turns them on.',
  fee_cap_off: 'The credit card fee is not held to what the card costs yet, so no live link was made.',
  fee_cost_unset: 'What Stripe charges for a credit card is not saved yet, so the fee can’t be worked out and no link was made.',
};

/** -> { allowed, livemode, reason }. feeCap: feeCapFor's answer. Live links need the cap. */
function linkModeFor(key, env, feeCap) {
  if (!String(key || '').trim()) return { allowed: false, livemode: false, reason: 'stripe_not_configured' };
  const livemode = !isTestKey(key);
  const reason = livemode && !(env && env.QUICK_QUOTE_LIVE_LINKS === 'on') ? 'live_links_off'
    : livemode && !feeCap ? 'fee_cap_off'
      : feeCap && costCapCents(100, feeCap) === null ? 'fee_cost_unset' : null;
  return { allowed: !reason, livemode, reason };
}

function senderFor(tenantKey, fallbackSender) {
  if (!tenantKey || tenantKey === QQ.NBD_OWNER_UID) return { from: NBD_FROM, replyTo: NBD_REPLY_TO };
  return fallbackSender || { from: null, replyTo: null };
}

function extOf(path) {
  const m = /\.([a-z0-9]+)$/i.exec(String(path || ''));
  const e = m ? m[1].toLowerCase() : '';
  if (e === 'png') return 'image/png';
  if (e === 'webp') return 'image/webp';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  return null;
}

async function loadContext(deps, decoded, quoteId) {
  if (!ID_RE.test(String(quoteId || ''))) throw new QuoteError(400, 'bad_quote', 'Quote not found.');
  const qSnap = await deps.db.doc(`estimates/${quoteId}`).get();
  const quote = qSnap.exists ? qSnap.data() : null;
  if (!quote || quote.type !== 'quick_quote' || quote.deleted === true) throw new QuoteError(404, 'not_found', 'Quote not found.');
  if (!canAccess(decoded, quote)) throw new QuoteError(403, 'forbidden', 'You cannot open this quote.');
  if (!ID_RE.test(String(quote.leadId || ''))) throw new QuoteError(422, 'no_customer', 'This quote is not tied to a customer.');
  const lSnap = await deps.db.doc(`leads/${quote.leadId}`).get();
  const lead = lSnap.exists ? lSnap.data() : null;
  if (!lead) throw new QuoteError(422, 'no_customer', 'The customer on this quote was not found.');
  if (!deps.SendGuard.callerCanAccessLead(decoded, lead)) throw new QuoteError(403, 'forbidden', 'You cannot open this customer.');
  const tenantKey = tenantKeyOf(decoded);
  let profile = null;
  if (tenantKey && tenantKey !== QQ.NBD_OWNER_UID) {
    try { const p = await deps.db.doc(`companyProfile/${tenantKey}`).get(); profile = p.exists ? p.data() : null; } catch (_) { profile = null; }
  }
  const feeCap = !tenantKey || tenantKey === QQ.NBD_OWNER_UID ? await feeCapFor(deps.db) : null;
  return { quote, lead, tenantKey, profile, feeCap, ...(await payerOf(deps, quote.leadId, lead)) };
}

/**
 * Insurance is read on the server from the customer's record and their jobs,
 * never from what the browser saved. Jobs that cannot be read stop the quote:
 * no cash terms go out on a guess.
 */
async function payerOf(deps, leadId, lead) {
  let jobs = null;
  try { jobs = (await deps.db.collection(`leads/${leadId}/jobs`).get()).docs.map((d) => ({ id: d.id, ...d.data() })); } catch (e) {
    deps.logger.warn('quickQuote jobs_unread', { err: e && e.message });
  }
  const kind = QQ.customerKind(lead, jobs, deps.KyLaw, JOBS.isOpen);
  if (kind.unread) throw new QuoteError(503, 'jobs_unread', 'This customer\u2019s jobs could not be checked for insurance, so nothing was made. Try again.');
  return { kyInsurance: kind.ky, insurance: kind.insurance };
}

async function loadPhotos(deps, ctx) {
  const ids = ((ctx.quote.quickQuote && ctx.quote.quickQuote.photoIds) || []).filter((id) => ID_RE.test(String(id))).slice(0, QQ.MAX_PHOTOS);
  const caps = (ctx.quote.quickQuote && ctx.quote.quickQuote.photoCaptions) || [];
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    try {
      const snap = await deps.db.doc(`photos/${ids[i]}`).get();
      const p = snap.exists ? snap.data() : null;
      if (!p || p.leadId !== ctx.quote.leadId || p.deleted === true) continue;
      if (p.companyId && ctx.quote.companyId && p.companyId !== ctx.quote.companyId) continue;
      const type = extOf(p.storagePath);
      if (!type || !deps.bucket) continue;
      const [buf] = await deps.bucket.file(p.storagePath).download();
      if (!buf || buf.length > MAX_PHOTO_BYTES) continue;
      out.push({ src: `data:${type};base64,${buf.toString('base64')}`, caption: caps[i] || '' });
    } catch (e) {
      deps.logger.warn('quickQuote photo_skipped', { err: e && e.message });
    }
  }
  return out;
}

function modelFor(ctx, photos) {
  const input = QQ.inputFromRecord(ctx.quote);
  input.kyInsurance = ctx.kyInsurance;
  input.insurance = ctx.insurance;
  input.company = QQ.companyFor(ctx.tenantKey, ctx.profile);
  input.brand = QQ.brandFor(ctx.tenantKey, ctx.profile);
  input.customer = QQ.customerFromLead(ctx.lead);
  input.lead = ctx.lead;
  // Another company's own deposit rule, and no NBD card fee line.
  input.depositConfig = TenantOps.depositConfigFor(ctx.tenantKey, ctx.profile);
  input.cardFee = !input.depositConfig;
  input.feeCap = !!ctx.feeCap;
  input.photos = photos || [];
  // Two whole choices and no pick yet: its own paper and email (two-option-logic.js).
  if (TO.isOpen(ctx.quote)) return TO.buildModel({ ...input, two: ctx.quote.quickQuote.twoOptions, who: TO.whoFor(ctx.tenantKey, input.company) });
  return QQ.buildModel(input);
}
const wordsOf = (model) => (model.twoOptions ? TO : QQ).customerText(model);

/**
 * May this two-option quote be shown to anyone? The browser checks the same things; this is the check
 * that counts. Only a quote with two options and no pick is looked at.
 */
async function checkTwoOptions(deps, decoded, ctx) {
  if (!TO.isOpen(ctx.quote)) return;
  // On for the person sending it and for whoever the customer belongs to: the customer's page goes by the second one.
  for (const uid of new Set([decoded.uid, ctx.lead.userId].filter(Boolean))) {
    let on = false;
    try { on = await flagForUid(deps.db, uid, { strict: true, flag: TO.FLAG }); } catch (_) {
      throw new QuoteError(503, 'switch_unread', 'Could not check the two-option switch just now. Nothing was sent. Try again in a moment.');
    }
    if (!on) throw new QuoteError(409, 'two_options_off', TO.OFF);
  }
  if (ctx.insurance || TO.insuranceJob(ctx.lead, deps.KyLaw)) throw new QuoteError(422, 'insurance_job', TO.INSURANCE);
  const errs = TO.validate(ctx.quote.quickQuote.twoOptions, { validThrough: ctx.quote.quickQuote.validThrough });
  if (errs.length) throw new QuoteError(422, 'two_options_incomplete', errs.join(' '));
  if (lapsed(ctx.quote, ctx.profile, deps.now())) throw new QuoteError(422, 'two_options_expired', 'The valid through date has passed, so the customer could not pick. Set a new one and save. Nothing was sent.');
}

function checkWording(text) {
  const hits = QQ.scanForbidden(text);
  if (hits.length) {
    throw new QuoteError(422, 'wording', 'Change these words before this goes to a customer: '
      + hits.map((h) => '"' + h.word + '" (' + h.hint + ')').join(', ') + '.', { hits });
  }
}

async function renderAndStore(deps, decoded, model) {
  const html = (model.twoOptions ? TO : QQ).renderHtml(model);
  // page.pdf() answers a Uint8Array, and its toString('base64') is "37,80,68,...",
  // so the PDF on the email would not open. A Buffer encodes it properly.
  const pdf = Buffer.from(await deps.renderPdf(html, model));
  let url = null;
  if (deps.bucket) {
    const safe = String(model.number || 'quote').replace(/[^A-Za-z0-9-]/g, '').slice(0, 60) || 'quote';
    const file = deps.bucket.file(`pdf-renders/${decoded.uid}/${deps.now()}-${safe}.pdf`);
    await file.save(pdf, { metadata: { contentType: 'application/pdf', cacheControl: 'private, max-age=604800' }, resumable: false });
    try {
      const [signed] = await file.getSignedUrl({ action: 'read', expires: deps.now() + 7 * 24 * 60 * 60 * 1000 });
      url = signed;
    } catch (e) {
      deps.logger.warn('quickQuote sign_failed', { err: e && e.message });
    }
  }
  return { pdf, url, html };
}

function pdfName(model) {
  return (String(model.title || 'Proposal') + (model.number ? '-' + model.number : '')).replace(/[^A-Za-z0-9-]+/g, '-') + '.pdf';
}

async function actionPreview(deps, decoded, body) {
  const ctx = await loadContext(deps, decoded, body.quoteId);
  await checkTwoOptions(deps, decoded, ctx);
  const photos = await loadPhotos(deps, ctx);
  const model = modelFor(ctx, photos);
  checkWording(wordsOf(model));
  const rendered = await renderAndStore(deps, decoded, model);
  if (model.twoOptions) return previewTwo(deps, ctx, model, rendered);
  const saved = (ctx.quote.quickQuote && ctx.quote.quickQuote.paymentLink) || null;
  const link = saved && linkMatches(saved, model, ctx.kyInsurance, ctx.feeCap) ? saved : null;
  const email = QQ.buildEmail(model, link);
  const sender = senderFor(ctx.tenantKey, deps.tenantSender ? await deps.tenantSender(ctx.tenantKey) : null);
  const plans = ['deposit', 'base', 'withOption'].map((c) => linkPlan(model, c, ctx.kyInsurance, ctx.feeCap));
  const choices = plans.filter((p) => p.ok), limit = plans.map(limitText).find(Boolean);
  const mode = linkModeFor(deps.stripeKey(), deps.env, ctx.feeCap);
  return {
    ok: true,
    from: sender.from,
    replyTo: sender.replyTo,
    to: model.customer.email || null,
    subject: email.subject,
    text: email.text,
    pdfUrl: rendered.url,
    pdfName: pdfName(model),
    pdfBytes: rendered.pdf.length,
    totals: model.totals,
    terms: model.terms,
    kyInsurance: ctx.kyInsurance,
    insurance: ctx.insurance,
    linkChoices: choices,
    linkLimit: limit ? model.terms.saveAgain || limit.text : null,
    linkMode: { allowed: mode.allowed, livemode: mode.livemode, reason: mode.reason, message: LINK_REFUSAL[mode.reason] || null },
    paymentLink: link,
    linkStale: !!(saved && !link),
  };
}

/** The send screen for two options: no total and no card link, because nothing has one price yet. */
async function previewTwo(deps, ctx, model, rendered) {
  const email = TO.buildEmail(model);
  const sender = senderFor(ctx.tenantKey, deps.tenantSender ? await deps.tenantSender(ctx.tenantKey) : null);
  return {
    ok: true, from: sender.from, replyTo: sender.replyTo, to: model.customer.email || null,
    subject: email.subject, text: email.text,
    pdfUrl: rendered.url, pdfName: pdfName(model), pdfBytes: rendered.pdf.length,
    twoOptions: { options: model.options.map((o) => ({ id: o.id, name: o.name, cents: o.cents, terms: o.terms })) },
    linkChoices: [], linkMode: { allowed: false, livemode: false, reason: 'not_picked', message: null }, paymentLink: null, linkStale: false,
  };
}

async function actionLink(deps, decoded, body) {
  const ctx = await loadContext(deps, decoded, body.quoteId);
  if (TO.isOpen(ctx.quote)) throw new QuoteError(409, 'not_picked', 'There is no price to pay until the customer picks an option. No link was made.');
  if (!deps.isPlatformTenant(decoded)) throw new QuoteError(403, 'platform_only', 'Card links from Quick Quote are only set up for the NBD account so far.');
  const mode = linkModeFor(deps.stripeKey(), deps.env, ctx.feeCap);
  if (!mode.allowed) throw new QuoteError(409, mode.reason, LINK_REFUSAL[mode.reason]);
  const model = modelFor(ctx, []);
  checkWording(QQ.customerText(model));
  const plan = linkPlan(model, body.choice, ctx.kyInsurance, ctx.feeCap);
  const limit = limitText(plan);
  if (limit) throw new QuoteError(422, 'link_limit', model.terms.saveAgain || limit.text);
  if (!plan.ok) throw new QuoteError(422, 'bad_choice', 'That payment amount does not apply to this quote.');
  const quoteId = body.quoteId;
  // The link is our own page, not a Stripe Payment Link: a Payment Link has one
  // price for every card, and a debit card pays no fee (Joe, 2026-12-29).
  // quick-quote-pay.js asks for the card type and makes the Stripe page then.
  const token = crypto.randomBytes(16).toString('hex');
  const saved = {
    v: 2, url: PAY_URL + quoteId + '/' + token, id: 'qql_' + crypto.randomBytes(8).toString('hex'), token, livemode: mode.livemode,
    choice: plan.choice, amountCents: plan.amountCents, feeCents: plan.feeCents, totalCents: plan.totalCents,
    session: null, createdAtMs: deps.now(), createdBy: decoded.uid,
  };
  // The old link stops working here. Close its open Stripe page too, so the old amount can't be paid.
  const old = (ctx.quote.quickQuote && ctx.quote.quickQuote.paymentLink) || null;
  if (old && old.session && old.session.id) {
    try { await deps.stripe().checkout.sessions.expire(old.session.id); } catch (e) {
      deps.logger.warn('quickQuote old_session_not_closed', { quoteId, err: e && e.message });
    }
  }
  await deps.db.doc(`estimates/${quoteId}`).set({ quickQuote: { paymentLink: saved } }, { merge: true });
  deps.logger.info('quickQuote link_created', { quoteId, livemode: saved.livemode, amountCents: plan.amountCents, feeCents: plan.feeCents });
  return { ok: true, paymentLink: saved };
}

/**
 * A saved link still fits the quote: a Stripe-hosted https page, and the same
 * amount and fee the current quote gives for that choice. The browser can
 * write the estimate, so the server never trusts the saved link blindly.
 */
function linkMatches(link, model, kyInsurance, feeCap) {
  if (!link || typeof link.url !== 'string') return false;
  // Payment Links saved before 2026-12-29 (no v) charged the fee on debit cards too: a new link replaces them.
  if (link.v !== 2 || !/^[a-f0-9]{32}$/.test(String(link.token || ''))) return false;
  if (!link.url.startsWith(PAY_URL) || !link.url.endsWith('/' + link.token)) return false;
  const plan = linkPlan(model, link.choice, kyInsurance, feeCap);
  return plan.ok && plan.amountCents === link.amountCents && plan.feeCents === link.feeCents;
}

async function actionSend(deps, decoded, body) {
  const role = decoded.role || '';
  if (role === 'viewer' || role === 'member') throw new QuoteError(403, 'role', 'Your account role cannot send email.');
  if (decoded.email_verified !== true) throw new QuoteError(403, 'email_unverified', 'Verify your email address before sending email from NBD Pro.');
  const ctx = await loadContext(deps, decoded, body.quoteId);
  await checkTwoOptions(deps, decoded, ctx);
  if (deps.SendGuard.leadIsDoNotContact(ctx.lead)) throw new QuoteError(403, 'do_not_contact', 'This customer is on your do-not-contact list. Nothing was sent.');
  const photos = await loadPhotos(deps, ctx);
  const model = modelFor(ctx, photos);
  const to = model.customer.email;
  if (!to || !deps.isValidEmail(to)) throw new QuoteError(422, 'no_email', 'Add an email to the customer record first. Nothing was sent.');
  // The browser shows To; the server sends only to the record's own address.
  if (body.to && String(body.to).trim().toLowerCase() !== to.toLowerCase()) {
    throw new QuoteError(409, 'recipient_changed', 'The customer email changed since the send screen opened. Open it again. Nothing was sent.');
  }
  const two = model.twoOptions === true;
  const link = body.includeLink === true && !two ? ((ctx.quote.quickQuote && ctx.quote.quickQuote.paymentLink) || null) : null;
  if (body.includeLink === true && !link && !two) throw new QuoteError(422, 'no_link', 'Make the payment link first, or untick it. Nothing was sent.');
  const limit = link && limitText(linkPlan(model, link.choice, ctx.kyInsurance, ctx.feeCap));
  if (limit) throw new QuoteError(409, 'link_limit', limit.text + ' Nothing was sent.');
  if (link && !linkMatches(link, model, ctx.kyInsurance, ctx.feeCap)) {
    throw new QuoteError(409, 'link_stale', 'The quote changed after the payment link was made. Make a new link. Nothing was sent.');
  }
  const email = two ? TO.buildEmail(model) : QQ.buildEmail(model, link);
  let text = typeof body.message === 'string' && body.message.trim() ? body.message.replace(/\r\n?/g, '\n').slice(0, 5000) : email.text;
  if (link && link.url && text.indexOf(link.url) === -1) {
    text += '\n\nPay by card (no fee on a debit card, ' + (model.feeCap ? 'a card processing fee of ' + QQ.fmtCents(link.feeCents) : QQ.CARD_FEE_PCT + '% card processing fee') + ' on a credit card): ' + link.url;
  }
  checkWording(wordsOf(model) + '\n' + (two ? TO.mailWords(text, model) : text) + '\n' + email.subject);
  const subject = typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim().slice(0, 200) : email.subject;
  checkWording(subject);
  const sender = senderFor(ctx.tenantKey, deps.tenantSender ? await deps.tenantSender(ctx.tenantKey) : null);
  if (!sender.from) throw new QuoteError(503, 'no_sender', 'No sending address is set up. Nothing was sent.');
  if (body.from && body.from !== sender.from) {
    throw new QuoteError(409, 'sender_changed', 'The From address changed since the send screen opened. Open it again. Nothing was sent.');
  }
  await deps.rateLimit(decoded.uid);
  // The customer's own page, where they pick. It is their one project link (portal-link-life.js), good at least to the quote's last day.
  if (two) {
    const page = await deps.customerPage({ leadId: ctx.quote.leadId, lead: ctx.lead, estimateId: body.quoteId, uid: decoded.uid, validThrough: model.validThrough });
    if (!page) throw new QuoteError(503, 'no_page', 'Could not make the customer\u2019s link just now. Nothing was sent. Try again in a moment.');
    text = TO.withLink(text, page);
  }
  const rendered = await renderAndStore(deps, decoded, model);
  const message = {
    from: sender.from,
    to,
    subject,
    html: RepEmail.render(text, await RepEmail.brandFor(deps.db, ctx.tenantKey)),
    text,
    attachments: [{ filename: pdfName(model), content: rendered.pdf.toString('base64') }],
  };
  if (sender.replyTo) message.reply_to = sender.replyTo;
  const gated = await deps.MessagingControls.guardEmail(deps.db, message);
  if (!gated.send) {
    await deps.logEmail(to, subject, decoded.uid, 'blocked_paused', ctx.quote.leadId, ctx.tenantKey);
    throw new QuoteError(403, 'messaging_paused', deps.MessagingControls.REFUSAL[gated.reason] || 'Customer messaging is paused. Nothing was sent.');
  }
  const resp = await deps.resend().emails.send(gated.msg);
  if (deps.resendRejected(resp)) {
    deps.logger.error('quickQuote resend_rejected', { err: deps.resendErrorMessage(resp) });
    await deps.logEmail(to, subject, decoded.uid, 'failed', ctx.quote.leadId, ctx.tenantKey);
    throw new QuoteError(502, 'send_failed', 'The email service refused the message. Nothing was sent.');
  }
  const sentTo = Array.isArray(gated.msg.to) ? gated.msg.to.join(', ') : String(gated.msg.to);
  await deps.db.doc(`estimates/${body.quoteId}`).set({
    status: 'Sent',
    sentAt: deps.serverTimestamp(),
    ...(two ? { sharedWithHomeowner: true, customerHidden: false, sharedAt: deps.serverTimestamp() } : {}),
    quickQuote: { sentFrom: sender.from, sentTo, sentAtMs: deps.now(), sentWithLink: !!link, emailId: (resp && resp.data && resp.data.id) || null },
  }, { merge: true });
  await deps.logEmail(to, subject, decoded.uid, 'sent', ctx.quote.leadId, ctx.tenantKey);
  return { ok: true, from: sender.from, to: sentTo, canary: sentTo.toLowerCase() !== to.toLowerCase() };
}

/**
 * The customer said which option they want, by phone or in person, or changed it before signing. The
 * price on the button comes along, so a quote someone changed meanwhile is refused. Nothing is sent.
 */
async function actionPick(deps, decoded, body) {
  const ctx = await loadContext(deps, decoded, body.quoteId);
  if (!TO.read(ctx.quote) || TO.IDS.indexOf(body.optionId) === -1 || !Number.isInteger(body.cents)) throw new QuoteError(400, 'bad_request', 'That option is not on this quote. Close it and open it again.');
  let on = false;
  try { on = await flagForUid(deps.db, decoded.uid, { strict: true, flag: TO.FLAG }); } catch (_) {
    throw new QuoteError(503, 'switch_unread', 'Could not check the two-option switch just now. Nothing was saved. Try again in a moment.');
  }
  if (!on) throw new QuoteError(409, 'two_options_off', TO.OFF);
  try {
    const r = await deps.staffPick(deps.db, { estimateId: body.quoteId, leadId: ctx.quote.leadId, optionId: body.optionId, cents: body.cents, uid: decoded.uid, profile: ctx.profile, nowMs: deps.now() });
    // A card page opened from the old price's link can't be paid after this (actionLink does the same).
    const old = r.oldLink && r.oldLink.session && r.oldLink.session.id;
    if (old) { try { await deps.stripe().checkout.sessions.expire(old); } catch (e) { deps.logger.warn('quickQuote old_session_not_closed', { quoteId: body.quoteId, err: e && e.message }); } }
    return { ok: true, picked: { id: body.optionId, name: r.option.name, cents: r.option.cents }, jobValueSet: r.jobValueSet === true, held: r.held || '', repeat: r.repeat === true };
  } catch (e) {
    if (e && e.answer) throw new QuoteError(e.answer.status, e.answer.body.code, e.answer.body.error);
    throw e;
  }
}

async function handle(deps, decoded, body) {
  if (!decoded) throw new QuoteError(401, 'unauthorized', 'Sign in again.');
  // A view-only account changes nothing here: preview stores a PDF, link
  // makes a Stripe link and saves it, send emails (viewer-callables decision B).
  const role = decoded.role || '';
  if (role === 'viewer' || role === 'member') throw new QuoteError(403, 'role', 'Your role is view-only. Nothing was changed.');
  const crew = require('./crew-guard').crewRefusal(decoded); // a crew login only opens its own jobs
  if (crew) throw new QuoteError(crew.status, crew.body.code, crew.body.error);
  const b = body || {};
  if (b.action === 'preview') return actionPreview(deps, decoded, b);
  if (b.action === 'link') return actionLink(deps, decoded, b);
  if (b.action === 'send') return actionSend(deps, decoded, b);
  if (b.action === 'pick') return actionPick(deps, decoded, b);
  throw new QuoteError(400, 'bad_action', 'Unknown action.');
}

Object.assign(module.exports, { handle, QuoteError, linkMatches, linkModeFor, linkPlan, limitText, feeCapFor, modelFor, payerOf, isTestKey, senderFor, canAccess, NBD_FROM, NBD_REPLY_TO });

// ── Cloud Function wiring. The pure test requires this file without
// functions/node_modules, so the SDK calls fall back to plain stubs there.
// The export stays at the start of its line: the deploy workflow's --only
// list greps for `exports.<name> = onRequest(`. ──
let _sdk = null;
try {
  require.resolve('firebase-functions/v2/https');
  _sdk = { https: require('firebase-functions/v2/https'), params: require('firebase-functions/params'), v2: require('firebase-functions/v2') };
} catch (_) { _sdk = null; }
const onRequest = _sdk ? _sdk.https.onRequest : (_opts, fn) => fn;
const defineSecret = _sdk ? _sdk.params.defineSecret : (name) => ({ name, value: () => '' });
const logger = _sdk ? _sdk.v2.logger : console;
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];

exports.quickQuote = onRequest({
  invoker: 'public', cors: CORS_ORIGINS, secrets: [RESEND_API_KEY, STRIPE_SECRET_KEY],
  memory: '2GiB', timeoutSeconds: 120, maxInstances: 5, concurrency: 1,
}, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const { getAuth } = require('firebase-admin/auth');
  const { getStorage } = require('firebase-admin/storage');
  const db = getFirestore();
  let decoded = null;
  try {
    const h = req.headers.authorization || '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (tok) {
      decoded = await getAuth().verifyIdToken(tok);
      if (await require('./tenant-guard').isGhost(decoded.uid, decoded, db)) decoded = null;
    }
  } catch (e) { decoded = null; }
  const { enforceRateLimit } = require('./rate-limit');
  const { resendRejected, resendErrorMessage } = require('./resend-guard');
  const NBD_OWNER = QQ.NBD_OWNER_UID;
  let _stripe = null;
  const deps = {
    db,
    bucket: getStorage().bucket(),
    env: process.env,
    logger,
    now: () => Date.now(),
    serverTimestamp: () => FieldValue.serverTimestamp(),
    SendGuard: require('./email-send-guard'),
    MessagingControls: require('./messaging-controls'),
    KyLaw: require('./ky-insurance-law'),
    isValidEmail: (e) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[A-Za-z]{2,}$/.test(String(e || '')),
    isPlatformTenant: (d) => !!d && (d.uid === NBD_OWNER || d.companyId === NBD_OWNER),
    stripeKey: () => secretText(STRIPE_SECRET_KEY),
    stripe: () => { if (!_stripe) { const Stripe = require('stripe'); _stripe = new Stripe(secretText(STRIPE_SECRET_KEY), { apiVersion: '2023-10-16', maxNetworkRetries: 2, timeout: 20000 }); } return _stripe; },
    resend: () => { const { Resend } = require('resend'); return new Resend(RESEND_API_KEY.value()); },
    resendRejected, resendErrorMessage,
    rateLimit: async (uid) => {
      try { await enforceRateLimit('sendEmail:uid', uid, 200, 86_400_000); } catch (e) {
        if (e && e.rateLimited) throw new QuoteError(429, 'rate_limited', 'Daily email limit reached. Nothing was sent.');
        throw e;
      }
    },
    // Another tenant sends as its brand on the platform address (tenant-ops-logic.js).
    tenantSender: async (tenantKey) => {
      if (!tenantKey || tenantKey === NBD_OWNER) return null;
      const base = process.env.EMAIL_FROM || 'noreply@nobigdealwithjoedeal.com';
      try { const s = await db.doc(`companyProfile/${tenantKey}`).get(); return TenantOps.senderFor(tenantKey, s.exists ? s.data() : null, base); } catch (_) { return { from: base, replyTo: null }; }
    },
    staffPick: (...a) => require('./two-option-pick').staffPick(...a),
    customerPage: async ({ leadId, lead, estimateId, uid, validThrough }) => {
      try {
        const days = Math.ceil((Date.parse(validThrough + 'T12:00:00Z') - Date.now()) / 86400000) + 7;
        const t = await require('./portal-link-life').linkFor(db, leadId, lead, uid, Math.max(30, days || 30));
        return t && t.token ? `https://nobigdealwithjoedeal.com/pro/estimate-view.html?token=${encodeURIComponent(t.token)}&estimateId=${encodeURIComponent(estimateId)}` : null;
      } catch (e) { logger.warn('quickQuote customer_page_failed', { err: e && e.message }); return null; }
    },
    renderPdf: async (html, model) => {
      const R = require('./render-pdf');
      return R.htmlToPdf(html, { footerName: model.company.name, phone: model.company.phone }, { docType: model.title }, model.number, { stage: 'launch' });
    },
    logEmail: async (to, subject, uid, status, leadId, companyId) => {
      try {
        const ts = FieldValue.serverTimestamp();
        await db.collection('email_log').add({ to, subject, uid, leadId: leadId || null, date: ts, sentAt: ts, status, kind: 'estimate', category: 'transactional', ...(companyId ? { companyId } : {}) });
      } catch (e) { logger.warn('quickQuote email_log_failed', { err: e && e.message }); }
    },
  };
  try {
    const out = await handle(deps, decoded, req.body);
    res.json(out);
  } catch (e) {
    if (e instanceof QuoteError) { res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra || {}) }); return; }
    logger.error('quickQuote failed', { err: e && e.message, stack: e && e.stack });
    res.status(500).json({ error: 'Quick Quote failed. Nothing was sent.', code: 'internal' });
  }
});

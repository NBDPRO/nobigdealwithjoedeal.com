/* ══════════════════════════════════════════════════════════════════════
   post-job-drafts-logic.js — review-ask and referral-ask DRAFTS (2026-10-23).
   PURE: no DOM, no clock, no network, no sends.

   Draft-only. Nothing here sends; the finished-job card (job-closeout.js)
   shows the text and the rep pastes it into the CRM composer, whose sender
   checks consent / STOP / unsubscribe and adds the footer.

   Rules baked in:
   - Moments: both asks wait for PAID IN FULL (the shared rule; the caller
     passes paidInFull). The review ask is offered until a review was asked.
     The referral ask is a SEPARATE message, offered once the customer has
     been asked for a review or the warranty certificate is filed.
   - FTC (16 CFR 465): the review ask goes to everyone — no rating first, no
     "if you were happy", nothing offered for it, and no referral in it. The
     referral ask never mentions a review.
   - Referral amount (Joe 2026-12-16): no amount is built in. It is the
     tenant's own setting, companyProfile.referrals.rewardUsd, blank by
     default; blank = the draft names no amount at all. When a company sets
     one (whole dollars, 1 to 100), the draft states that flat amount once,
     on the same terms for every job. Kentucky KRS 367.628(2) allows nothing
     over $100 to an insured, so a stored value over $100 is not stated.
     The draft never ties it to a deductible, a claim or an insurer, and
     reads the same on an insurance job. Nothing here credits, pays or
     promises a reward on its own; the rep reads and sends the draft.
   - Channels: a text draft only with stored texting consent and no
     opt-out / do-not-contact flag; the text carries "Reply STOP to opt
     out." The rep is told to send 8am-9pm the customer's time.
   - Crews are independent subcontractors: no "our crew", "in-house", "W2".
   ══════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  // Kentucky KRS 367.628(2): nothing over $100 of value to an insured.
  var KY_MAX_REWARD_USD = 100;
  var truthy = function (v) { return v === true || v === 'true' || v === 1 || v === '1'; };
  var str = function (v) { return v == null ? '' : String(v).trim(); };

  function firstName(lead) { return str(lead && (lead.firstName || lead.fname)).split(/\s+/)[0].slice(0, 30); }

  function optedOut(lead) {
    lead = lead || {};
    return truthy(lead.doNotContact) || truthy(lead.dnc) || truthy(lead.doNotText) || truthy(lead.smsOptOut) || truthy(lead.smsOptedOut);
  }
  function canText(lead) {
    lead = lead || {};
    var digits = str(lead.phone || lead.phoneDigits).replace(/\D/g, '');
    return digits.length >= 10 && !optedOut(lead) && str(lead.tcpaConsentText) !== '';
  }
  function canEmail(lead) {
    lead = lead || {};
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(lead.email)) && !truthy(lead.doNotContact) && !truthy(lead.dnc);
  }

  /** Which asks are on offer right now. ctx: { paidInFull: boolean } */
  function moments(lead, ctx) {
    lead = lead || {};
    var paid = !!(ctx && ctx.paidInFull === true);
    var reviewAsked = lead.reviewRequested === true || !!lead.reviewRequestedAt;
    var warrantyFiled = !!lead.warrantyCertFiledAt;
    // A job marked finished after the fact gets no ask (Jo's rule, postJob()).
    var quiet = lead.completedBackfill === true;
    return {
      review: paid && !reviewAsked && !quiet && !optedOut(lead),
      referral: paid && (reviewAsked || warrantyFiled) && !quiet && !optedOut(lead)
    };
  }

  function sign(co) { return co ? ' \u2014 ' + co : ''; }

  /**
   * The referral thank-you the company set, in whole dollars, or null.
   * profile: the companyProfile (window._companyProfile). Blank, missing,
   * zero, not a whole number or over the Kentucky $100 cap = null.
   */
  function rewardUsd(profile) {
    var r = profile && profile.referrals;
    var v = r && typeof r === 'object' ? r.rewardUsd : null;
    if ((typeof v !== 'number' && typeof v !== 'string') || str(v) === '') return null;
    var n = Number(str(v).replace(/^\$/, ''));
    if (!isFinite(n) || n < 1 || n > KY_MAX_REWARD_USD || Math.floor(n) !== n) return null;
    return n;
  }

  /**
   * kind: 'review' | 'referral'; opts: { company, link, rewardUsd } (link =
   * review URL or the customer's own referral link; rewardUsd = the value
   * rewardUsd(profile) returned, or nothing). Returns null without a link.
   */
  function build(kind, lead, opts) {
    opts = opts || {};
    var link = str(opts.link);
    if (!link || (kind !== 'review' && kind !== 'referral')) return null;
    var co = str(opts.company).slice(0, 60);
    var first = firstName(lead);
    var hi = first ? 'Hi ' + first + ',' : 'Hi,';
    var usd = kind === 'referral' ? rewardUsd({ referrals: { rewardUsd: opts.rewardUsd } }) : null;
    var out = { kind: kind, email: null, text: null, notes: [] };
    if (kind === 'review') {
      var body = 'thank you for choosing ' + (co || 'us') + ' for your project. Would you take a minute to leave us a Google review? Honest feedback, whatever it is, helps your neighbors pick a contractor: ' + link;
      if (canEmail(lead)) out.email = { subject: 'Would you leave ' + (co || 'us') + ' a quick Google review?', body: hi + '\n\n' + body[0].toUpperCase() + body.slice(1) + '\n\nThank you,' + (co ? '\n' + co : '') };
      if (canText(lead)) out.text = hi + ' ' + body + sign(co) + ' Reply STOP to opt out.';
    } else {
      var ask = 'if a friend or neighbor ever needs roofing, siding or gutter work, you can send them our way with your own link: ' + link + '.';
      // Only when the company set an amount (blank by default: no amount at all).
      if (usd) ask = ask.slice(0, -1) + ' When their job is completed and paid in full, we send you a $' + usd + ' thank-you.';
      if (canEmail(lead)) out.email = { subject: 'Know a neighbor who needs work done?', body: hi + '\n\n' + ask[0].toUpperCase() + ask.slice(1) + '\n\nThank you,' + (co ? '\n' + co : '') };
      if (canText(lead)) out.text = hi + ' ' + ask + sign(co) + ' Reply STOP to opt out.';
    }
    if (kind === 'referral' && usd) out.notes.push('The $' + usd + ' thank-you is the amount set in Settings. Nothing is credited or paid from this draft.');
    if (out.text) out.notes.push('Send texts between 8am and 9pm the customer\u2019s time.');
    if (!out.text && !out.email) out.notes.push('No usable channel: the customer has no email, no texting consent, or opted out. Ask in person instead.');
    out.notes.push('Paste it into the CRM message composer so opt-outs are honored and the footer is added. Nothing is sent from here.');
    return out;
  }

  var api = { KY_MAX_REWARD_USD: KY_MAX_REWARD_USD, rewardUsd: rewardUsd, moments: moments, build: build, canText: canText, canEmail: canEmail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PostJobDrafts = api;
})(typeof window !== 'undefined' ? window : null);

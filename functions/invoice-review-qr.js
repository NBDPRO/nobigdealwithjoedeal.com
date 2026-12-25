'use strict';
/**
 * invoice-review-qr.js — the Google review code on the invoice PDF (2026-12-16). PURE.
 *
 * invoice.hbs prints a small "leave us a Google review" block with a QR code of
 * the company's own Google review page. render-pdf.js buildDocHtml calls
 * reviewBlockFor() for the invoice template only, so the filed NBD-500 invoice
 * (money-paper.js) and the on-demand renderPdf invoice print the same block.
 *
 * FTC 16 CFR 465 and Google's review policy: the link is the COMPANY's, so every
 * customer gets the same code and the same words. No rating question, no "if
 * you were happy", nothing offered for it, and nothing is sent by printing it.
 *
 * WHICH LINK (same rule as the review-ask email, review-ask-auto-logic.js
 * reviewUrlFor, R12): NBD always gets NBD's own link. Another company gets its
 * own brand link (companyProfile brand.integrations.reviewUrl) only when it is a
 * Google review / Maps page (google-review-url.js). Anything else, or none, is
 * '' and the invoice prints no block: never a broken code, never NBD's link.
 */

const { cleanReviewUrl } = require('./google-review-url');
const { NBD_REVIEW_URL } = require('./review-ask-auto-logic');

// What a QR image may be: a PNG data URI and nothing else (it lands in an <img src>).
const PNG_DATA_URI = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

/** The company's Google review link, or ''. company: render-pdf.js resolveDocCompany() shape. */
function reviewUrlForCompany(company) {
  const c = company || {};
  if (c.isNbd === true) return NBD_REVIEW_URL;
  return cleanReviewUrl(c.reviewUrl);
}

/**
 * { url, qr } for invoice.hbs, or null (no link, no QR maker, or the QR failed).
 * qr: async (url) => 'data:image/png;base64,…'. Best-effort: a failure never
 * stops the invoice, it only leaves the block off.
 */
async function reviewBlockFor(company, qr) {
  const url = reviewUrlForCompany(company);
  if (!url || typeof qr !== 'function') return null;
  let img = null;
  try { img = await qr(url); } catch (_) { img = null; }
  if (typeof img !== 'string' || !PNG_DATA_URI.test(img)) return null;
  return { url, qr: img };
}

module.exports = { reviewUrlForCompany, reviewBlockFor, PNG_DATA_URI };

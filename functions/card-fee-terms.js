/**
 * functions/card-fee-terms.js — the record that a signed contract carried the credit card fee
 * paragraph, and at what percent (2026-12-20, J-034 follow-up).
 * documentation/projects/CARD-PAY-LIVE-2026-12-19.md
 *
 * The card page (card-pay.js) may add the fee only on a job whose signed contract carried the
 * clause set's credit card fee paragraph (PAY-7, its "cardfee" parts). The clause refs a document
 * stamps (PAY-7_V1) do not say that: PAY-7 "Ways to pay" prints on every contract, the fee part
 * only when paymentTerms.cardFeePct is above 0 and the job is not a Kentucky insurance job. So the
 * documents stamp this instead, on the e-sign envelope, when they are built:
 *
 *   cardFeeTerms: { version: 1, pct, source: 'clause_set' | 'addendum', clauseSetVersion }
 *
 *   fromClauseSet(cs, profile, tenantKey)  the built-in e-sign contract (esign-envelope.js): read
 *                                          off the rendered clause set itself, so it is true only
 *                                          when the fee paragraph really printed.
 *   addendumPct(...) / appendAddendum(...) an uploaded PDF template (pdf-templates.js, PR #3540):
 *                                          one extra page with the SAME paragraph, word for word
 *                                          from clause-set-text.js, and a box for the homeowner's
 *                                          initials. Only the one-line lead-in is new wording.
 *   signedPct(envelopes, tenantKey)        what the card page reads: the percent the signed
 *                                          contract allows (0 = no fee).
 *
 * WORDING: the paragraph is the clause set's own (draft for attorney review, packet PAY-7). The
 * lead-in sentence below is the only new text and is marked for Lincoln and the attorney.
 */
'use strict';

const ClauseSet = require('./clause-set');
const ClauseText = require('./clause-set-text');

const VERSION = 1;
const CLAUSE_ID = 'PAY-7';
// The one new sentence: it names the parties the paragraph calls "NBD" and "you", because an
// uploaded agreement may define them differently. FOR LINCOLN AND THE ATTORNEY.
const ADDENDUM_LEAD_IN = 'This page is part of the agreement you are signing with No Big Deal Solutions LLC, doing business as No Big Deal Home Solutions ("NBD").';
const ADDENDUM_TITLE = 'Credit card fee';
const INITIALS_LABEL = 'Homeowner initials';

/** The "cardfee" parts of PAY-7, as written in clause-set-text.js (tokens unfilled). */
function cardFeeParts() {
  const c = ClauseText.CLAUSES[CLAUSE_ID];
  return (c && Array.isArray(c.parts) ? c.parts : []).filter((p) => p.only === 'cardfee').map((p) => p.text);
}
const _lead = (t) => String(t).split('{{')[0];

function _pct(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3) : 0;
}

/** The fee percent the clause set prints for this tenant (paymentTermsFor, same as the contract). */
function termsPct(profile, tenantKey, isNbdTenant) {
  const terms = ClauseSet.paymentTermsFor(((profile || {}).paymentTerms) || {}, !!isNbdTenant(tenantKey));
  return _pct(terms.cardFeePct);
}

/**
 * The stamp for a contract built from a rendered clause set, or null when its PAY-7 item did not
 * print the credit card fee paragraph. cs = ClauseSet.renderV1 result.
 */
function fromClauseSet(cs, pct) {
  if (!cs || !Array.isArray(cs.sections)) return null;
  const prefixes = cardFeeParts().map(_lead).filter(Boolean);
  if (!prefixes.length) return null;
  let item = null;
  cs.sections.forEach((s) => (s.items || []).forEach((x) => { if (x && x.id === CLAUSE_ID && !x.byRef) item = x; }));
  if (!item || !Array.isArray(item.paragraphs)) return null;
  const printed = item.paragraphs.some((p) => typeof p === 'string' && p.indexOf(prefixes[0]) === 0);
  const p = _pct(pct);
  if (!printed || !p) return null;
  return { version: VERSION, pct: p, source: 'clause_set', clauseSetVersion: cs.clauseSetVersion || null };
}

/**
 * The percent an uploaded template's addendum prints, or 0 when it gets none: NBD's own account
 * only, a fee set above 0, and a job the clause set reads as NOT Kentucky insurance (an unreadable
 * state or payment source reads as Kentucky insurance, so it gets none — fail closed).
 * ctx = { state, paymentSource } from doc-evidence.js clauseContextFor.
 */
function addendumPct(profile, tenantKey, ctx, isNbdTenant) {
  if (!tenantKey || !isNbdTenant(tenantKey)) return 0;
  const p = termsPct(profile, tenantKey, isNbdTenant);
  if (!p) return 0;
  const c = ctx || {};
  const parts = ClauseSet.textV1(CLAUSE_ID, { state: c.state, paymentSource: c.paymentSource, terms: { cardFeePct: p } });
  const prefixes = cardFeeParts().map(_lead).filter(Boolean);
  return parts.some((t) => prefixes.some((x) => t.indexOf(x) === 0)) ? p : 0;
}

/** The addendum's paragraphs: the lead-in, then the clause's own fee parts with the percent filled, bold marks dropped. */
function addendumParagraphs(pct, ctx) {
  const c = ctx || {};
  const parts = ClauseSet.textV1(CLAUSE_ID, { state: c.state, paymentSource: c.paymentSource, terms: { cardFeePct: _pct(pct) } });
  const prefixes = cardFeeParts().map(_lead).filter(Boolean);
  const fee = parts.filter((t) => prefixes.some((x) => t.indexOf(x) === 0)).map((t) => t.replace(/\*\*/g, ''));
  return fee.length ? [ADDENDUM_LEAD_IN].concat(fee) : [];
}

/**
 * Add the addendum page to a filled template PDF. -> { bytes, field, cardFeeTerms }
 * field: the homeowner's initials box (required) on the new page, in the e-sign field shape.
 * Uses pdf-lib (functions dependency) and Helvetica, WinAnsi-safe text only.
 */
async function appendAddendum(pdfBytes, pct, ctx, winAnsiSafe) {
  const paras = addendumParagraphs(pct, ctx);
  if (!paras.length) throw new Error('no card fee paragraph to add');
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const pdf = await PDFDocument.load(pdfBytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 54, size = 10.5, lead = size * 1.4;
  const page = pdf.addPage([W, H]);
  const safe = typeof winAnsiSafe === 'function' ? winAnsiSafe : (s) => String(s);
  let y = H - M - 16;
  page.drawText(safe(ADDENDUM_TITLE), { x: M, y, size: 15, font: bold, color: rgb(0.10, 0.19, 0.34) });
  y -= 28;
  const wrap = (text) => {
    const words = safe(text).split(/\s+/);
    const lines = [];
    let line = '';
    words.forEach((w) => {
      const next = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(next, size) > W - 2 * M && line) { lines.push(line); line = w; } else line = next;
    });
    if (line) lines.push(line);
    return lines;
  };
  paras.forEach((p) => {
    wrap(p).forEach((l) => { page.drawText(l, { x: M, y, size, font, color: rgb(0.08, 0.09, 0.12) }); y -= lead; });
    y -= lead * 0.6;
  });
  const boxY = Math.max(M + 20, y - 60);
  page.drawText(safe(INITIALS_LABEL), { x: M, y: boxY + 44, size: 9, font: bold, color: rgb(0.30, 0.30, 0.30) });
  const index = pdf.getPageCount() - 1;
  const bytes = Buffer.from(await pdf.save());
  return {
    bytes,
    field: { id: 'card_fee_initials', type: 'initials', page: index, x: M, y: boxY, w: 120, h: 38, required: true, label: INITIALS_LABEL },
    cardFeeTerms: { version: VERSION, pct: _pct(pct), source: 'addendum', clauseSetVersion: ClauseSet.CLAUSE_SET_VERSION || null },
  };
}

/**
 * The percent a job's signed contract allows: the highest cardFeeTerms.pct on a COMPLETED e-sign
 * envelope of this tenant. 0 when none (no fee). envelopes = plain objects.
 */
function signedPct(envelopes, tenantKey) {
  let best = 0;
  (envelopes || []).forEach((e) => {
    if (!e || e.status !== 'completed') return;
    const mine = e.companyId ? String(e.companyId) === String(tenantKey) : String(e.ownerUid || '') === String(tenantKey);
    if (!mine) return;
    const t = e.cardFeeTerms;
    if (!t || t.version !== VERSION) return;
    const p = _pct(t.pct);
    if (p > best) best = p;
  });
  return best;
}

module.exports = {
  VERSION, CLAUSE_ID, ADDENDUM_LEAD_IN, ADDENDUM_TITLE, INITIALS_LABEL,
  cardFeeParts, termsPct, fromClauseSet, addendumPct, addendumParagraphs, appendAddendum, signedPct,
};

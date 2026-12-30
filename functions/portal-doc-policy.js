/**
 * functions/portal-doc-policy.js — which leads/{id}/documents rows the
 * homeowner portal may show (2026-12-22).
 *
 * Two conditions, both checked on the server for the list
 * (getHomeownerPortalView) and again when one document is opened
 * (getPortalDocumentHtml):
 *   1. the rep turned on "Share with homeowner" for that row
 *      (sharedWithHomeowner === true). Nothing is shown by itself.
 *   2. the row is a kind of document a homeowner may be given. A document the
 *      CRM generated must be on SHAREABLE_DOC_TYPES; a kind that is not
 *      listed (carrier, lien, marketing or internal paper, or a type added
 *      later) stays private whatever the row's share flag says. A filed PDF
 *      (pdfPath) must be an invoice or a receipt. A file the rep uploaded
 *      themselves has no kind to check, so the rep's own share is the gate.
 *
 * docs/pro/js/customer-documents.js decides which rows get a Share button by the
 * same rule; tests/portal-customer-view-2026-12-22.test.js fails when the two
 * disagree about a document type. This file is the authority.
 */
'use strict';

const SHAREABLE_DOC_TYPES = Object.freeze([
  'proposal', 'proposal_options', 'contract', 'scope_of_work', 'work_authorization', 'change_order',
  'payment_agreement', 'invoice', 'financing_options', 'material_selection', 'material_delivery',
  'right_to_cancel', 'certificate_of_completion', 'warranty_certificate', 'final_walkthrough',
  'inspectionHomeowner', 'inspection_report', 'customer_report', 'before_after_report',
  'attic_acknowledgment', 'attic_not_inspected', 'property_condition', 'decking_authorization',
  'emergency_services_request', 'ohio_insurance_ack', 'insurance_next_steps', 'claim_guide',
  'storm_checklist', 'company_intro', 'thank_you', 'referral_card',
]);
// inspection-report-engine.js files every report as type 'inspection_report';
// this template is written to the carrier.
const PRIVATE_REPORT_TEMPLATES = Object.freeze(['supplement']);
const FILED_PDF_SOURCES = Object.freeze(['nbd_invoice', 'nbd_receipt']);

/** May a homeowner be given this kind of document at all? */
function isShareableKind(d) {
  if (!d) return false;
  const type = typeof d.type === 'string' ? d.type : '';
  const generatedType = type && type.indexOf('/') === -1 ? type : '';
  if (generatedType || d.htmlPath) {
    return SHAREABLE_DOC_TYPES.indexOf(generatedType) !== -1
      && PRIVATE_REPORT_TEMPLATES.indexOf(d.templateId) === -1;
  }
  if (d.pdfPath) return FILED_PDF_SOURCES.indexOf(d.source) !== -1;
  return true;
}

/** Is this row on the homeowner's documents list? */
function isDocVisibleToHomeowner(d) {
  return !!d && d.deleted !== true && d.sharedWithHomeowner === true && isShareableKind(d);
}

/**
 * What the row is called on the customer's list. A generated document's file
 * name is only the customer and the day, so two made on one day read the same:
 * its type name ("Warranty Certificate") says what it is.
 */
function docTitle(d) {
  const generated = typeof d.type === 'string' && d.type && d.type.indexOf('/') === -1;
  return (generated && d.typeName) || d.name || d.filename || d.typeName || 'Document';
}

/**
 * What a signed e-sign document is called on the customer's list (J-128 C5,
 * 2026-12-30). An uploaded contract's title is often its file name
 * ("smith_roof_agreement_v3 FINAL.pdf"): the customer reads what it is
 * instead. A title a person wrote stays.
 */
function signedTitle(env) {
  const raw = String((env && env.title) || '').replace(/\s+/g, ' ').trim();
  const fileLike = !raw || /\.(pdf|docx?|png|jpe?g|heic|html?)\b/i.test(raw) || raw.indexOf('_') !== -1
    || (raw.indexOf(' ') === -1 && (/\d/.test(raw) || raw.indexOf('-') !== -1)) || /\b(v\d+|final|copy|scan(?:ned)?|draft)\b/i.test(raw);
  if (!fileLike) return raw.slice(0, 160);
  const t = raw.replace(/[_-]+/g, ' ');
  if (/change ?order/i.test(t)) return 'Signed change order';
  if (/completion/i.test(t)) return 'Signed completion certificate';
  // Only a name that says it plainly: "Warranty claim form" is not the warranty, and "Lien notice" waives nothing.
  const bare = t.replace(/\.(pdf|docx?|png|jpe?g|heic|html?)\b.*$/i, '').replace(/\s+/g, ' ').trim();
  if (/^(signed )?((limited|workmanship|roof) )*warranty( certificate)?( v?\d+)?$/i.test(bare)) return 'Signed warranty';
  if (/^(signed )?(lien )?waiver( v?\d+)?$/i.test(bare)) return 'Signed waiver';
  if (/warranty|\blien\b|waiver|notice/i.test(t)) return 'Signed document';
  if (/contract|agreement|proposal|estimate/i.test(t)) return 'Signed agreement';
  return 'Signed document';
}

module.exports = { SHAREABLE_DOC_TYPES, PRIVATE_REPORT_TEMPLATES, FILED_PDF_SOURCES, isShareableKind, isDocVisibleToHomeowner, docTitle, signedTitle };

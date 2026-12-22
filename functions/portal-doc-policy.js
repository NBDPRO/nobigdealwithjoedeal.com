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

module.exports = { SHAREABLE_DOC_TYPES, PRIVATE_REPORT_TEMPLATES, FILED_PDF_SOURCES, isShareableKind, isDocVisibleToHomeowner, docTitle };

/**
 * form-numbers.js — the NBD form-number registry (2026-12-09, Joe's decision).
 *
 * One numbered list of every customer document type, NBD-201 upward, assigned
 * in sequence and never reused or renumbered. A new document type takes the
 * next free number at the bottom: add one line, nothing else moves.
 *
 * Only No Big Deal's own documents print a number (the registry is NBD's; another
 * tenant's documents print none). NOTHING PRINTS ONE YET: Jo has not confirmed the
 * NBD-201 to NBD-238 order below, and a number on a customer's copy cannot be taken
 * back. Printing is behind ORDER_CONFIRMED (off). The two stamps that are wired, the
 * estimate (proposal) and the estimate scope page, ask stampFor(), so they print
 * nothing until that switch is on. The rest are stamped in a later PR, after the
 * attorney review of the lien waiver, change order and cancellation notice.
 *
 *   NBDFormNumbers.numberFor('proposal')        -> 'NBD-201'
 *   NBDFormNumbers.labelFor('estimate_scope')   -> 'Form NBD-202'
 *   NBDFormNumbers.stampFor('proposal')         -> '' today; 'Form NBD-201' once confirmed
 *   NBDFormNumbers.list()                       -> [{ type, number, name }]
 */
(function (root) {
  'use strict';
  // THE ONE SWITCH for printing a form number on a document. Off until Jo confirms the number order
  // (owner decision, 2026-12-10). Turn it on only in the PR that records his confirmation.
  var ORDER_CONFIRMED = false;
  // type key (document-generator DOCUMENT_TYPES key) -> [number, plain name]. Append only.
  var FORMS = {
    proposal: [201, 'Proposal / Estimate'],
    estimate_scope: [202, 'Estimate scope and change-order page'],
    contract: [203, 'Roofing Contract'],
    invoice: [204, 'Invoice'],
    scope_of_work: [205, 'Scope of Work'],
    change_order: [206, 'Change Order'],
    work_authorization: [207, 'Work Authorization'],
    payment_agreement: [208, 'Payment Agreement'],
    certificate_of_completion: [209, 'Certificate of Completion'],
    warranty_certificate: [210, 'Warranty Certificate'],
    lien_waiver: [211, 'Lien Waiver'],
    right_to_cancel: [212, 'Notice of Right to Cancel'],
    material_selection: [213, 'Material and Color Selection'],
    proposal_options: [214, 'Good-Better-Best Options'],
    insurance_next_steps: [215, 'Insurance Job: Scope and Next Steps'],
    supplement_request: [216, 'Supplement Request'],
    inspectionHomeowner: [217, 'Roof Condition Report (Homeowner)'],
    inspectionInsurance: [218, 'Roof Damage Report (Insurance)'],
    customer_report: [219, 'Customer Report'],
    before_after_report: [220, 'Before and After Report'],
    material_delivery: [221, 'Material Delivery Receipt'],
    permit: [222, 'Permit Application'],
    thank_you: [223, 'Thank You Letter'],
    company_intro: [224, 'Company Introduction'],
    financing_options: [225, 'Financing Options'],
    storm_checklist: [226, 'Storm Damage Checklist'],
    claim_guide: [227, 'Insurance Claim Guide'],
    referral_card: [228, 'Referral Card'],
    door_hanger: [229, 'Door Hanger'],
    neighborhood_mailer: [230, 'Neighborhood Mailer'],
    testimonial_sheet: [231, 'Testimonial Sheet'],
    attic_acknowledgment: [232, 'Attic Acknowledgment'],
    attic_not_inspected: [233, 'Attic Not Inspected Notice'],
    property_condition: [234, 'Property Condition Report'],
    decking_authorization: [235, 'Decking Authorization'],
    emergency_services_request: [236, 'Emergency Services Request'],
    final_walkthrough: [237, 'Final Walkthrough'],
    ohio_insurance_ack: [238, 'Ohio Insurance Acknowledgment']
  };
  function numberFor(type) { return Object.prototype.hasOwnProperty.call(FORMS, type) ? 'NBD-' + FORMS[type][0] : ''; }
  function labelFor(type) { var n = numberFor(type); return n ? 'Form ' + n : ''; }
  // What a document prints: the label once the order is confirmed, nothing before.
  function stampFor(type) { return ORDER_CONFIRMED ? labelFor(type) : ''; }
  function list() {
    return Object.keys(FORMS).map(function (k) { return { type: k, number: 'NBD-' + FORMS[k][0], name: FORMS[k][1] }; });
  }
  var api = { numberFor: numberFor, labelFor: labelFor, stampFor: stampFor, list: list, orderConfirmed: ORDER_CONFIRMED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDFormNumbers = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

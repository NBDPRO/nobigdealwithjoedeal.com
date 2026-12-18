/**
 * tests/lib/crm-g7-render.js — renders the customer documents that the
 * CRM-048..069 fixes (group 7, 2026-12-14) touch, with FAKE data only, from a
 * given repo root. Shared by tests/crm-g7-documents-wording-2026-12-14.test.js
 * (renders the working tree) and scripts/render-crm-g7-docs.js (renders the
 * working tree and origin/main side by side into
 * documentation/qa/crm-master-fix-2026-12-14/rendered/).
 *
 * No network, no Firestore: the generators are loaded into a vm sandbox the
 * way the CRM page loads them. Photo URLs are inline SVG data URIs.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DOCGEN_FILES = ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js',
  'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js'];

const PHOTO = (label) => 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#DFE2E7"/>' +
  '<text x="80" y="64" font-size="14" text-anchor="middle" fill="#4C4C4D">' + label + '</text></svg>');
const T_TAKEN = Date.UTC(2026, 9, 4, 15, 0);
const T_UPLOAD = Date.UTC(2026, 9, 6, 15, 0);

// Fake photo records: one with a capture time, one with only an upload time.
function photos(prefix) {
  return [
    { id: prefix + '1', url: PHOTO(prefix + ' 1'), homeownerCaption: prefix + ' slope, creased shingles', exif: { takenAt: T_TAKEN } },
    { id: prefix + '2', url: PHOTO(prefix + ' 2'), description: prefix + ' ridge cap', createdAt: { toMillis: () => T_UPLOAD } },
  ];
}

function sandbox(brand) {
  const win = { _brand: () => brand };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sb = {
    window: win,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: noop, head: noop(), body: noop() },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date, Math, JSON, Intl,
  };
  vm.createContext(sb);
  return { sb, win };
}

function loadDocGen(jsDir, brand) {
  const { sb, win } = sandbox(brand);
  for (const f of DOCGEN_FILES) vm.runInContext(fs.readFileSync(path.join(jsDir, f), 'utf8'), sb, { filename: f });
  return win.NBDDocGen;
}

function loadEngine(jsDir) {
  const w = {
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Promise, JSON, Math, Date, Object, Array, Set, Map, Error,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: () => null, createElement: () => ({ style: {} }), head: { appendChild() {} }, body: { appendChild() {} }, querySelector: () => null },
    _user: { uid: 'u1', email: 'rep@example.test' }, _userClaims: {},
    _leads: [{ id: 'L1', firstName: 'Test', lastName: 'Homeowner', address: '1 Test St, Testville, OH 45000' }],
    showToast: () => {}, addEventListener() {},
  };
  w.window = w;
  vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(jsDir, 'inspection-report-engine.js'), 'utf8'), w, { filename: 'inspection-report-engine.js' });
  return w.InspectionReportEngine;
}

const NBD_BRAND = { legalName: 'No Big Deal Home Solutions', colors: {}, contact: { mailingAddress: '4400 Test Pike, Cincinnati, OH 45202' } };

/**
 * -> { name: html } for every document. opts.entityName sets brand.entityName
 * (the Company Profile entity name) for the legal-name renders.
 */
function renderAll(rootDir, opts) {
  opts = opts || {};
  const jsDir = path.join(rootDir, 'docs/pro/js');
  const out = {};
  const base = { homeownerName: 'Test Homeowner', address: '1 Test St, Testville, OH 45000' };
  const brandPlain = Object.assign({}, NBD_BRAND);
  const brandLegal = Object.assign({}, NBD_BRAND, { entityName: opts.entityName || 'No Big Deal Solutions LLC' });
  const DG = loadDocGen(jsDir, brandPlain);
  const DGL = loadDocGen(jsDir, brandLegal);
  const html = (dg, type, data) => { try { return dg.getHTML(type, Object.assign({}, base, data || {})) || ''; } catch (e) { return 'RENDER_ERROR ' + e.message; } };

  out['supplement-request'] = html(DG, 'supplement_request', {
    claimNumber: 'CLM-0001', insuranceCompany: 'Example Mutual', dateOfLoss: '2026-09-30', originalApproved: '12000',
    justification: 'Drip edge is required by code at the eaves.', photos: photos('Supplement'),
    justCompatibility: 'Replacement shingles are not compatible with the existing product line.',
    homeownerStatement: 'The leak started after the September storm.',
  });
  out['supplement-request-no-photos'] = html(DG, 'supplement_request', { claimNumber: 'CLM-0002' });
  out['supplement-request-legal-name'] = html(DGL, 'supplement_request', { claimNumber: 'CLM-0003' });
  out['before-after-report'] = html(DG, 'before_after_report', { beforePhotos: photos('Before'), afterPhotos: photos('After') });
  out['before-after-report-empty'] = html(DG, 'before_after_report', {});
  out['inspection-homeowner'] = html(DG, 'inspectionHomeowner', { overallDescription: 'Granule loss on the south slope.', photos: photos('Roof') });
  out['inspection-insurance'] = html(DG, 'inspectionInsurance', {
    claimNumber: 'CLM-0004', damageNotes: 'Creased shingles on the west slope.', photos: photos('Damage'),
    justAvailability: 'The existing shingle line is discontinued.',
  });
  out['inspection-insurance-legal-name'] = html(DGL, 'inspectionInsurance', { claimNumber: 'CLM-0005', damageNotes: 'Wind damage.' });
  out['roof-assessment'] = html(DG, 'roof_assessment', { inspectorName: 'Test Rep', reportNumber: 'RA-1' });
  out['invoice'] = html(DG, 'invoice', { invoiceNumber: 'INV-1' });
  out['invoice-legal-name'] = html(DGL, 'invoice', { invoiceNumber: 'INV-2' });
  out['company-intro'] = html(DG, 'company_intro', {});
  out['door-hanger'] = html(DG, 'door_hanger', {});
  out['neighborhood-mailer'] = html(DG, 'neighborhood_mailer', { neighborhoodName: 'Testville' });
  out['referral-card'] = html(DG, 'referral_card', {});
  out['storm-checklist'] = html(DG, 'storm_checklist', {});
  out['claim-guide'] = html(DG, 'claim_guide', {});
  out['certificate-of-completion'] = html(DG, 'certificate_of_completion', {});

  const Eng = loadEngine(jsDir);
  const eng = (tpl, data) => { try { return Eng.generateReport('L1', tpl, Object.assign({ leadName: 'Test Homeowner', address: base.address }, data)) || ''; } catch (e) { return 'RENDER_ERROR ' + e.message; } };
  out['engine-full-report'] = eng('full-inspection', {
    inspectorName: 'Test Rep', inspectionDate: '2026-10-04', roofType: 'Architectural shingle',
    estimatedWork: [{ description: 'Replace ridge cap', quantity: 30, unit: 'LF', code: 'RFG RIDG', cost: 450 }],
  });
  out['engine-storm-report'] = eng('storm-damage', { inspectorName: 'Test Rep', inspectionDate: '2026-10-04' });
  out['engine-supplement'] = eng('supplement', { inspectorName: 'Test Rep', supplementalItems: [{ description: 'Drip edge', quantity: 180, unit: 'LF', xactCode: 'RFG DRIP', unitCost: 3, reason: 'Code required' }] });
  return out;
}

/** Visible text of a rendered document: style/script blocks and tags removed. */
function visibleText(h) {
  return String(h)
    .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&middot;/g, '·')
    .replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ');
}

/** The docgen sandbox window (NBDDocGen, DocPreflight, …) loaded from rootDir, NBD brand. */
function docGenWindow(rootDir) {
  const { sb, win } = sandbox(Object.assign({}, NBD_BRAND));
  for (const f of DOCGEN_FILES) vm.runInContext(fs.readFileSync(path.join(rootDir, 'docs/pro/js', f), 'utf8'), sb, { filename: f });
  return win;
}

module.exports = { renderAll, visibleText, photos, PHOTO, docGenWindow };

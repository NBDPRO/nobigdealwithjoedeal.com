/**
 * tests/lib/estimate-world.js — the CRM's estimate files in one vm window.
 *
 * world(true) is NBD, world(false) another company. The window comes back with
 * the real templates, builder and quote code on it, plus click(action, id) and
 * input(target) for the template screen. Used by roof-systems-2026-12-22 and
 * roof-brand-real-pdf-2026-12-22.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function world(platform) {
  const listeners = {}, byId = {};
  const el = (id) => ({
    id: id || '', tagName: 'DIV', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, disabled: false, checked: false,
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { return c; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {}, setSelectionRange() {},
  });
  const document = {
    head: el(), body: el(), createElement: () => el(),
    getElementById: (id) => (/^jt/.test(id) ? (byId[id] = byId[id] || el(id)) : null),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {},
  };
  const store = {};
  const storage = { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const win = {
    document, localStorage: storage, sessionStorage: storage, location: { origin: 'https://example.test', hostname: 'example.test', href: '' },
    showToast() {}, addEventListener() {}, _estimates: [], _leads: [],
  };
  win.window = win;
  if (platform === false) {
    win._userClaims = { companyId: 'someOtherCompany' };
    win._companyProfile = { brand: { legalName: 'Oak Roofing LLC' } };
  }
  const box = vm.createContext({
    window: win, document, localStorage: storage, sessionStorage: storage, location: win.location, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    Date, Math, JSON, Promise, Intl, CSS: { escape: String },
  });
  ['tenant-rules.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
    'roof-systems.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'customer-estimate-rows.js', 'deposit-rule.js',
    'estimate-scope-standard.js', 'estimate-finalization.js', 'estimate-v2-ui.js', 'gutter-sub-plus.js', 'job-templates-data.js', 'job-templates-shared.js', 'job-templates.js', 'job-templates-ui.js',
    'materials-list.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), box, { filename: f }));
  if (platform === false) win.NBDTenantRules.isPlatformTenant = () => false;
  win.click = (action, id) => (listeners.click || []).forEach((f) => f({ target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id } }) }, preventDefault() {}, stopPropagation() {} }));
  win.fire = (type, ev) => (listeners[type] || []).forEach((f) => f(ev));
  win.input = (target) => (listeners.input || []).forEach((f) => f({ target }));
  return win;
}

module.exports = world;

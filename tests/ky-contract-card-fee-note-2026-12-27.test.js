/**
 * ky-contract-card-fee-note-2026-12-27.test.js
 *
 * A company's saved Payment Methods note can quote a card fee. NBD Pro's own rule charges none on a Kentucky
 * insurance job (card-fee.js isKyInsurance), so that contract must not print one. Every other contract prints the
 * saved note as written. Also: the cash deposit labels in Settings, which follow NBD's schedule for NBD only.
 *
 * Runs the real renderContract and the real Settings panel.
 */
'use strict';

const vm = require('vm');
const H = require('./helpers/clause-v1-harness');
const { read } = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

const NOTE = 'Payment by cash, check, Zelle, ACH transfer, or credit card (card payments carry a 3% processing fee). Material delays may extend timeline.';
const NOTE_KY = 'Payment by cash, check, Zelle, ACH transfer, or credit card. Material delays may extend timeline.';

function contract(variant, note) {
  const env = H.docs({ flags: { docClauseSetV1: false } });
  const cp = Object.assign(H.profileFor(env.win, H.BIZ_ADDR), note == null ? {} : { paymentMethodsNoCash: note });
  return H.render(env, 'renderContract', H.VARIANTS[variant], { companyProfile: cp });
}

console.log('\n1. the contract');
['ky_insurance', 'unknown_insurance'].forEach((v) => {
  const h = contract(v, NOTE);
  ok(v + ': no card fee, the rest of the note stays', h.includes(NOTE_KY) && !/processing fee/i.test(h));
});
['ky_cash', 'oh_cash', 'oh_insurance', 'oh_financed'].forEach((v) => {
  ok(v + ': the saved note prints as written', contract(v, NOTE).includes(NOTE));
});
ok('a fee in its own sentence is dropped whole, decimals included',
  contract('ky_insurance', 'Checks welcome. Credit cards add a 3.5% surcharge; debit cards do not. Material delays may extend timeline.')
    .includes('Checks welcome. Material delays may extend timeline.'));
ok('a note with no card fee is untouched, parentheses and all',
  contract('ky_insurance', 'Pay by check (made out to the company) or credit card. A 1.5% monthly finance charge applies to late payments.')
    .includes('Pay by check (made out to the company) or credit card. A 1.5% monthly finance charge applies to late payments.'));
ok('the built-in note is untouched', contract('ky_insurance').includes('Payment may be made by check, ACH transfer, credit card, Zelle, or cash. Material delays may extend timeline.'));

console.log('\n2. the Settings labels');
function panel(uid) {
  const attrs = {};
  const host = {
    innerHTML: '',
    setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, getAttribute(k) { return attrs[k]; },
    querySelectorAll() { return []; }, querySelector() { return null; },
  };
  const win = { _user: { uid }, _userClaims: {}, _companyProfileLoaded: true, _companyProfile: null, addEventListener() {} };
  win.window = win;
  const sb = { window: win, document: { getElementById: (id) => (id === 'tenantRulesPanel' ? host : null), addEventListener() {} }, setTimeout() {}, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sb);
  ['estimate-config.js', 'tenant-rules.js', 'tenant-rules-settings.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sb, { filename: f }));
  win.NBDTenantRulesSettings.render();
  return host.innerHTML;
}
const nbd = panel('1phDvAVXHSg82wDLegAbQFq14Ci1');
const other = panel('some-other-company');
ok('NBD: "Deposit before work begins (%)"', nbd.includes('<span>Deposit before work begins (%)</span>') && !nbd.includes('Deposit at signing'));
ok('NBD: Ohio insurance follows this rule, Kentucky insurance owes nothing at signing',
  /Ohio insurance jobs follow this same rule\. Kentucky insurance jobs: nothing is due at signing;/.test(nbd) && !/as always/.test(nbd));
ok('another company keeps its own labels', other.includes('<span>Deposit at signing (%)</span>') &&
  other.includes('Insurance jobs: the homeowner’s deductible plus the insurance ACV payment, as always.') && !other.includes('before work begins'));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

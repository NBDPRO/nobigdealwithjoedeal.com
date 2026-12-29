/**
 * tests/edit-lead-keeps-stored-values-2026-12-21.test.js — CRM sweep J-052.
 *
 * The dashboard's Edit Lead sets each <select> to the stored value. A value
 * the select has no option for reads back as '' and Save (crm-leads.js
 * saveLead) wrote that back: damage type became '', claim status "No Claim",
 * and claimFiledBy / supplementStatus / loanStatus went blank, on any save,
 * even one that only fixed the phone number. Real values that hit it: D2D
 * convert ('Storm Damage', 'Has Claim', 'Needs Filing'), the customer page's
 * free-text damage type, the claim editor's "Type of Loss", Call Brief and
 * CSV import. Only lSource kept its stored value (PL-F02, 2026-11-06).
 *
 * Runs the real editLead in a small fake DOM.
 *
 * Zero deps. Run: node tests/edit-lead-keeps-stored-values-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

// The dashboard's real option values for these selects.
const html = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'dashboard.html'), 'utf8');
function optionsOf(id) {
  const m = html.match(new RegExp('<select id="' + id + '"[^>]*>([\\s\\S]*?)</select>'));
  return m ? (m[1].match(/<option[^>]*>[\s\S]*?<\/option>/g) || []).map((o) => {
    const v = o.match(/value="([^"]*)"/); return v ? v[1] : o.replace(/<[^>]+>/g, '').trim();
  }) : [];
}
const SELECTS = ['lSource', 'lDamageType', 'lClaimStatus', 'lClaimFiledBy', 'lSupplementStatus', 'lLoanStatus'];

function makeSelect(id) {
  const options = optionsOf(id).map((v) => ({ value: v, setAttribute(k) { this[k] = true; } }));
  const sel = {
    id, options, _v: options.length ? options[0].value : '',
    get value() { return this._v; },
    // A real <select> takes a value only when an option has it; else it reads ''.
    set value(v) { this._v = options.some((o) => o.value === String(v)) ? String(v) : ''; },
    appendChild(o) { options.push(o); return o; },
    querySelectorAll() { return []; },
  };
  return sel;
}

function boot(timers) {
  const els = {};
  SELECTS.forEach((id) => { els[id] = makeSelect(id); });
  const plain = () => ({ value: '', checked: false, dataset: {}, style: {}, classList: { add() {}, remove() {} }, textContent: '', setAttribute() {} });
  const document = {
    getElementById(id) { return els[id] || (els[id] = plain()); },
    createElement() { return { setAttribute(k, v) { this[k] = v; } }; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, body: { appendChild() {} },
  };
  const win = { document, _leads: [], __NBD_CALL_REGISTRY: {}, addEventListener() {}, NBDStore: null };
  win.window = win;
  const sb = { openLeadModal() {}, window: win, document, console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout: timers ? (fn) => { timers.push(fn); return timers.length; } : setTimeout, clearTimeout, Date, Math, JSON, Promise };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'crm-portal-bridge.js'), 'utf8'), sb, { filename: 'crm-portal-bridge.js' });
  return { win, els, sb };
}

ok('control: the dashboard selects were found', SELECTS.every((id) => optionsOf(id).length > 1), SELECTS.map((id) => optionsOf(id).length));

const { win, els } = boot();
ok('control: editLead loaded', typeof win.editLead === 'function');
const lead = { id: 'L1', firstName: 'Ann', source: 'Phone call', damageType: 'Storm Damage', claimStatus: 'Has Claim',
  claimFiledBy: 'Neighbor', supplementStatus: 'Waiting on adjuster', loanStatus: 'Docs out' };
SELECTS.forEach((id) => ok('control: ' + id + ' has no option for the stored value', optionsOf(id).indexOf(lead[id[1].toLowerCase() + id.slice(2)]) === -1));
win._leads = [lead];
try { win.editLead('L1'); } catch (e) { ok('editLead ran', false, e.message); }
ok('damage type keeps "Storm Damage"', els.lDamageType.value === 'Storm Damage', els.lDamageType.value);
ok('claim status keeps "Has Claim" (not No Claim)', els.lClaimStatus.value === 'Has Claim', els.lClaimStatus.value);
ok('claim filed by keeps its value', els.lClaimFiledBy.value === 'Neighbor', els.lClaimFiledBy.value);
ok('supplement status keeps its value', els.lSupplementStatus.value === 'Waiting on adjuster', els.lSupplementStatus.value);
ok('loan status keeps its value', els.lLoanStatus.value === 'Docs out', els.lLoanStatus.value);
ok('source still keeps "Phone call"', els.lSource.value === 'Phone call', els.lSource.value);
ok('each kept value is marked, so the modal reset removes it', SELECTS.every((id) => els[id].options.filter((o) => o['data-nbd-stored'] === '1').length === 1));

// A lead whose values are real options adds nothing.
const b = boot();
const known = optionsOf('lDamageType')[1];
b.win._leads = [{ id: 'L2', damageType: known, claimStatus: optionsOf('lClaimStatus')[1] }];
b.win.editLead('L2');
ok('a value the select has is just selected (no extra option)', b.els.lDamageType.value === known && !b.els.lDamageType.options.some((o) => o['data-nbd-stored']));

// J-078: the dashboard shows the device's saved copy first. Save writes every
// field, so the form must open on the server's copy, never the saved one.
{
  const timers = [], toasts = [];
  const s = boot(timers);
  s.sb.showToast = (m, kind) => toasts.push(kind);
  s.win._leads = [{ id: 'L3', phone: 'old' }];
  s.win._savedCopyUp = true;
  s.win.editLead('L3'); s.win.editLead('L3');
  ok('saved copy showing: the form stays shut and says it is getting the latest', s.els.lEditId === undefined && toasts[0] === 'info', toasts);
  ok('...a second tap does not start a second wait', timers.length === 1, timers.length);
  timers.shift()();
  ok('...still waiting while the server is silent', s.els.lEditId === undefined && timers.length === 1);
  s.win._leads = [{ id: 'L3', phone: 'new' }]; s.win._savedCopyUp = false;
  timers.shift()();
  ok('the server answers: the form opens by itself, on the new value', s.els.lEditId && s.els.lEditId.value === 'L3' && s.els.lPhone.value === 'new', s.els.lPhone && s.els.lPhone.value);

  const t2 = [], said = [];
  const n = boot(t2);
  n.sb.showToast = (m, kind) => said.push(kind);
  n.win._leads = [{ id: 'L3', phone: 'old' }]; n.win._savedCopyUp = true;
  n.win.editLead('L3');
  for (let i = 0; i < 500 && t2.length; i++) t2.shift()();
  ok('the server never answers: it gives up, says so, and never opens the saved copy', n.els.lEditId === undefined && said.join() === 'info,error', said);
}

const leads = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'crm-leads.js'), 'utf8');
ok('the modal reset removes every kept option', /querySelectorAll\('option\[data-nbd-stored\]'\)\.forEach\(o=>o\.remove\(\)\)/.test(leads));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);

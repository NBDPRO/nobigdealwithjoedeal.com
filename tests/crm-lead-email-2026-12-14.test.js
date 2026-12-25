/**
 * tests/crm-lead-email-2026-12-14.test.js — Bug 1 (J-021, P2).
 *
 * NBD-9417 live test (Dec 14): a Thumbtack lead arrived with an email, but
 * Edit Info showed the Email field blank. Pins:
 *   1. functions/integrations/thumbtack-logic.js normalizeLead finds the email
 *      wherever the payload carries it (named paths, any email key in the
 *      customer block, or one address the customer wrote in the request).
 *   2. functions/customer-match-logic.js attachPatch fills a blank email
 *      (the repeat-request attach moved there from lead-bridge-logic, #3484)
 *      on the existing card when a repeat request brings one (it never
 *      overwrites an email that is already there).
 *   3. docs/pro/js/customer-edit-modal.js fills Edit Info from the lead's other
 *      email fields when lead.email is blank (read-time fallback).
 *   4. scripts/backfill-thumbtack-lead-email.js is a dry run by default.
 *
 * Zero deps. Run: node tests/crm-lead-email-2026-12-14.test.js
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

const T = require(path.join(ROOT, 'functions/integrations/thumbtack-logic.js'));
const L = require(path.join(ROOT, 'functions/lead-bridge-logic.js'));
const CML = require(path.join(ROOT, 'functions/customer-match-logic.js'));

console.log('THUMBTACK — the email lands on the lead');
ok('data.customer.email still read', T.normalizeLead({ data: { customer: { email: 'a@example.com' } } }).email === 'a@example.com');
ok('data.customer.emailAddress read', T.normalizeLead({ data: { customer: { emailAddress: 'b@example.com' } } }).email === 'b@example.com');
ok('nested contact block read', T.normalizeLead({ data: { customer: { contact: { email: 'c@example.com' } } } }).email === 'c@example.com');
ok('any email-named key in the customer block', T.normalizeLead({ data: { customer: { primaryEmailAddr: 'd@example.com' } } }).email === 'd@example.com');
ok('an email key that is not an address is ignored', T.normalizeLead({ data: { customer: { emailOptIn: 'true' } } }).email === '');
ok('one address the customer wrote in the request',
  T.normalizeLead({ data: { request: { description: 'Garage roof leaks. Email me at owner.one@example.com please' } } }).email === 'owner.one@example.com');
ok('an address in a questionnaire answer',
  T.normalizeLead({ data: { request: { details: [{ question: 'Best email', answer: 'qa@example.com' }] } } }).email === 'qa@example.com');
ok('two different addresses in the text: no guess',
  T.normalizeLead({ data: { request: { description: 'a1@example.com or a2@example.com' } } }).email === '');
ok('the business email is never taken for the customer',
  T.normalizeLead({ data: { business: { email: 'pro@example.com' }, customer: { phone: '5135550120' } } }).email === '');
{
  const n = T.normalizeLead({ data: { customer: { firstName: 'Pat', emailAddress: 'p@example.com' } } });
  ok('no "Thumbtack does not provide" caveat when an email was found', !/does not provide/i.test(T.leadNotes(n)));
}
ok('no email still says so on the card', /does not provide customer email/i.test(T.leadNotes(T.normalizeLead({ customerName: 'X Y' }))));

console.log('\nLEAD BRIDGE — a repeat request fills a blank email');
{
  const p = CML.attachPatch({ notes: '', email: '' }, { source: 'Thumbtack', notes: 'again', email: 'new@mail.test' }, { sourceId: 'tt2', nowIso: '2026-12-14T10:00:00Z' });
  ok('blank email on the card is filled from the repeat request', p && p.email === 'new@mail.test', p);
  const q = CML.attachPatch({ notes: '', email: 'kept@mail.test' }, { source: 'Thumbtack', email: 'new@mail.test' }, { sourceId: 'tt3', nowIso: '2026-12-14T10:00:00Z' });
  ok('an email already on the card is never overwritten', q && !('email' in q), q);
  const r = CML.attachPatch({ notes: '' }, { source: 'Thumbtack', email: 'not-an-email' }, { sourceId: 'tt4', nowIso: '2026-12-14T10:00:00Z' });
  ok('a malformed email is not written', r && !('email' in r), r);
  const m = L.mapPublicLeadToLead({ collection: 'thumbtack_leads', sourceId: 's1', data: T.normalizeLead({ data: { customer: { firstName: 'A', emailAddress: 'e@example.com' } } }), ownerUid: 'u', companyId: 'c' });
  ok('the bridged CRM lead carries the email', m.email === 'e@example.com', m.email);
}

console.log('\nEDIT INFO — read-time fallback');
{
  const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/customer-edit-modal.js'), 'utf8');
  const fields = {};
  const fakeEl = (id) => (fields[id] = fields[id] || { id, value: '', textContent: '', style: {}, focus() {}, select() {} });
  const toasts = [];
  const ctx = {
    console,
    document: { getElementById: fakeEl, querySelectorAll: () => [], createElement: () => ({ style: {} }), addEventListener() {} },
    nbdModal: { open() {}, close() {} },
    showToast: (m) => toasts.push(m),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const FB = ctx.NBDLeadEmailFallback;
  ok('fallback helper is exposed', !!FB && typeof FB.resolve === 'function');
  if (FB) {
    ok('lead.email wins', FB.resolve({ email: 'x@example.com', customerEmail: 'y@example.com' }).email === 'x@example.com');
    ok('lead.email is not marked as a fallback', FB.resolve({ email: 'x@example.com' }).from === '');
    ok('customerEmail used when email is blank', FB.resolve({ email: '', customerEmail: 'y@example.com' }).email === 'y@example.com');
    ok('nested contact email used', FB.resolve({ contact: { email: 'z@example.com' } }).email === 'z@example.com');
    ok('Thumbtack lead: the one address in the notes',
      FB.resolve({ source: 'Thumbtack', notes: 'Thumbtack — Roof Repair\nLeak in garage, email t@example.com' }).email === 't@example.com');
    ok('non-Thumbtack lead: notes are not mined', FB.resolve({ source: 'Referral', notes: 'met r@example.com' }).email === '');
    ok('Thumbtack lead with two addresses in the notes: no guess',
      FB.resolve({ source: 'Thumbtack', notes: 'a@example.com b@example.com' }).email === '');
    ok('nothing anywhere: blank', FB.resolve({}).email === '');
  }
  ctx._currentLead = { id: 'L1', firstName: 'A', source: 'Thumbtack', email: '', notes: 'Thumbtack — Gutter\nemail me: fill@example.com' };
  ctx.openEditCustomerModal();
  ok('Edit Info opens with the email filled in', fields.editEmail.value === 'fill@example.com', fields.editEmail.value);
  ok('the rep is told where it came from', toasts.some((m) => /check it, then Save/i.test(m)), toasts);
  toasts.length = 0;
  ctx._currentLead = { id: 'L2', firstName: 'B', email: 'own@example.com' };
  ctx.openEditCustomerModal();
  ok('a lead with its own email opens unchanged, no note', fields.editEmail.value === 'own@example.com' && toasts.length === 0);
}

console.log('\nBACKFILL SCRIPT — dry run by default');
{
  const p = path.join(ROOT, 'scripts/backfill-thumbtack-lead-email.js');
  const src = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  ok('script exists', !!src);
  ok('writes only with --apply AND --yes', /APPLY\s*=\s*args\.includes\('--apply'\)/.test(src) && /APPLY && !YES/.test(src));
  ok('fills a gap only (skips a lead that already has an email)', /already has an email|alreadyOk/.test(src));
  ok('reads the email with the same normalizeLead the webhook uses', /normalizeLead\(/.test(src));
  ok('never prints the address itself', !/console\.log\([^)]*\.email\b/.test(src));
}

console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

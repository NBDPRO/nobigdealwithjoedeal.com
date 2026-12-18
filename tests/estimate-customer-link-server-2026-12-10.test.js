#!/usr/bin/env node
/**
 * tests/estimate-customer-link-server-2026-12-10.test.js — the estimate's
 * customer write-back, checked against the server it has to satisfy.
 *
 * sendEstimateEnvelope only sends a signing link to an email that is on the
 * customer's record (their email, or an alternate one). That rule stays. An
 * email typed in the estimate used to live on the estimate only, so the
 * request was refused. Now the builder puts it on the customer first (owner
 * decision D2, 2026-12-10: fill a blank, ask before replacing, keep the old
 * one as an alternate; a co-owner's email is saved as an alternate).
 *
 * Behaviour, no source pins: the REAL client module
 * (docs/pro/js/estimate-customer-link.js, on a small fake page) and the REAL
 * sendEstimateEnvelope (functions/esign-envelope.js, through the shared kit's
 * fakes) share ONE in-memory store. Each case runs the builder's order:
 * syncContact with must:true, nothing sent when it says no, else the request
 * with the signers the builder sends. Where nothing is sent, the control
 * sends the same request anyway and the server refuses it.
 * Every name, number and address here is invented.
 *
 * Run: node tests/estimate-customer-link-server-2026-12-10.test.js   (needs functions/node_modules)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const kit = require('./lib/doc-evidence-kit');

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else {
    console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''));
    failed++; fails.push(label);
  }
}
async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { ok(title + ' — ran', false, e && e.stack); }
}
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

// ── the documents ─────────────────────────────────────────────────
const UID = 'UID_OWNER';
const ON_FILE = 'wendy@example.test';
const TYPED = 'wendy.new@example.test';
const CO = { name: 'Walt Walkin', email: 'walt@example.test' };
const NAME = 'Wendy Walkin';
const LEAD = { userId: UID, companyId: UID, firstName: 'Wendy', lastName: 'Walkin', address: '1 Elm St, Dayton, OH 45402', phone: '(513) 555-0101', phoneDigits: '5135550101', email: ON_FILE, jobType: 'retail', stage: 'contacted' };
const ESTIMATE = {
  userId: UID, companyId: UID, leadId: 'LEAD1', mode: 'cash', grandTotal: 12345.67, total: 12345.67, number: 'E-1001',
  addr: '1 Elm St, Dayton, OH 45402', tier: 'better', owner: NAME,
  rows: [
    { code: 'RFG-SHG', desc: 'Architectural shingles, installed', qty: '20.00 SQ', rate: '$450/SQ', total: 9000, retailTotal: 9000 },
    { code: 'RFG-DRIP', desc: 'Drip edge, aluminum', qty: '180 LF', rate: '$18.58/LF', total: 3345.67, retailTotal: 3345.67 },
  ],
  depositPlan: { totalCents: 1234567, depositCents: 617284, balanceCents: 617283, label: 'Due at signing', valueText: '$6,172.84', summary: 'Half at signing, the balance when the roof is done.', rows: [] },
};
const PROFILE = { brand: { legalName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } }, timezone: 'America/New_York' };

// ── the page the client module runs on: its Firestore calls land in the store the server reads ──
const W = { db: null, failWrites: false, clientWrites: [] };
const page = {
  db: {},
  doc: (_db, coll, id) => ({ path: coll + '/' + id }),
  getDoc: async (ref) => { const d = W.db._get(ref.path); return { exists: () => d !== undefined, data: () => clone(d) }; },
  updateDoc: async (ref, data) => {
    if (W.failWrites) throw new Error('unavailable');
    W.clientWrites.push(ref.path + ' {' + Object.keys(data).join(',') + '}');
    return W.db.doc(ref.path).update(data);
  },
  arrayUnion: (...items) => ({ __fv: 'arrayUnion', items }),
  serverTimestamp: () => ({ __fv: 'serverTimestamp' }),
  _leadsLoaded: true, _leads: [], _archivedLeads: [],
};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-customer-link.js'), 'utf8'),
  { window: page, setTimeout, clearTimeout }, { filename: 'estimate-customer-link.js' });
const LINK = page.NBDEstimateCustomerLink;

// ── the real server handler over the same store ───────────────────
function server(db) {
  const mails = [];
  const logger = { info: (m, d) => { if (/email NOT sent \(emulator stub\)/.test(m)) mails.push(d && d.to); }, warn() {}, error() {} };
  const real = (f) => require(path.join(FN, f));
  const stubs = {
    'firebase-functions/v2': { logger },
    './esign-stamp': real('esign-stamp.js'), './esign-logic': real('esign-logic.js'), './doc-evidence': real('doc-evidence.js'),
    './estimate-esign-pdf': real('estimate-esign-pdf.js'), './ky-insurance-law': real('ky-insurance-law.js'),
    './customer-estimate-rows': real('customer-estimate-rows.js'), './deposit-plan-view': real('deposit-plan-view.js'),
    './cancel-window': real('cancel-window.js'), './cancel-notice-pdf': real('cancel-notice-pdf.js'),
    './integrations/heartbeat': { onSchedule: (o, h) => h },
  };
  const st = kit.makeStorage();
  const io = kit.loadHandler('esign-io.js', db, st, stubs, []).fns;
  const L = kit.loadHandler('esign-envelope.js', db, st, Object.assign({ './esign-io': io }, stubs), ['crypto']);
  return { send: L.fns.sendEstimateEnvelope, mails };
}

// One case, in the builder's order (sendForSignature in estimate-v2-ui.js).
//   c = { lead, typed, touched, answers, co, inPerson, failWrites }
async function scene(c) {
  const db = kit.makeDb({ 'leads/LEAD1': Object.assign(clone(LEAD), c.lead || {}), 'estimates/EST1': clone(ESTIMATE), ['companyProfile/' + UID]: clone(PROFILE) });
  W.db = db; W.failWrites = !!c.failWrites; W.clientWrites = [];
  page._leads = [Object.assign({ id: 'LEAD1' }, clone(db._get('leads/LEAD1')))];   // the list as the page loaded it
  const asked = [];
  const answers = (c.answers || []).slice();
  LINK.ask = async (o) => { asked.push({ title: o.title, body: [].concat(o.body).join(' ') }); return answers.length ? answers.shift() : o.escId; };

  const typed = c.typed || {};
  const sc = await LINK.syncContact({ leadId: 'LEAD1', typed, touched: c.touched || {}, coEmail: c.co ? c.co.email : '', must: true });
  const writes = W.clientWrites.slice();
  // The builder sends when sc.ok; when it does not, the control sends the typed email anyway.
  const signers = [{ name: NAME, email: String(sc.ok ? sc.email : (typed.email || '')).trim().toLowerCase() }];
  if (c.co) signers.push({ name: c.co.name, email: c.co.email });
  const S = server(db);
  let value = null, error = null;
  try { value = await S.send({ auth: { uid: UID, token: { role: 'owner' } }, data: { estimateId: 'EST1', signers, sendEmail: !c.inPerson } }); } catch (e) { error = e; }
  return { sc, asked, writes, lead: db._get('leads/LEAD1'), est: db._get('estimates/EST1'), value, error, mails: S.mails };
}
const sent = (r) => !!r.value && !!r.value.link && r.est.signatureStatus === 'sent';
const refused = (r) => !!r.error && r.error.code === 'failed-precondition' && /isn't on this customer's record/.test(r.error.message) && !r.est.signatureStatus;
const alts = (r) => [].concat(r.lead.altEmails || []);

async function main() {
  console.log('estimate-customer-link (server): the customer write-back against the real sendEstimateEnvelope');

  await section('0. the harness: the real module and the real handler', async () => {
    ok('the client module loaded with its write-back', !!LINK && typeof LINK.syncContact === 'function' && typeof LINK.applyContact === 'function');
    const r = await scene({ typed: { email: ON_FILE } });
    ok('an email already on the record: no question, no write, sent', r.asked.length === 0 && r.writes.length === 0 && sent(r) && r.mails.join() === ON_FILE, r.error && r.error.message);
  });

  await section('1. The customer has no email; the rep typed one (D2: fill the blank)', async () => {
    const r = await scene({ lead: { email: '' }, typed: { email: TYPED, phone: LEAD.phone }, touched: { email: true } });
    ok('not asked: a blank is filled', r.asked.length === 0, r.asked);
    ok('ONE small customer write: the email and the time', r.writes.length === 1 && r.writes[0] === 'leads/LEAD1 {email,updatedAt}', r.writes);
    ok('the typed email is the customer\'s email', r.sc.ok && r.sc.wrote && r.lead.email === TYPED);
    ok('the server sends the link to it', sent(r) && r.mails.join() === TYPED, r.error && r.error.message);
  });

  await section('2. An email that came with the estimate, not typed now: asked first', async () => {
    let r = await scene({ lead: { email: '' }, typed: { email: TYPED }, answers: ['yes'] });
    ok('asked once, naming the email', r.asked.length === 1 && r.asked[0].title === 'Save on the customer?' && r.asked[0].body.indexOf(TYPED) !== -1, r.asked);
    ok('yes: saved on the customer, and the server sends', r.lead.email === TYPED && sent(r), r.error && r.error.message);
    r = await scene({ lead: { email: '' }, typed: { email: TYPED }, answers: ['no'] });
    ok('no: nothing written, the builder sends nothing', !r.sc.ok && r.sc.declined && r.writes.length === 0 && !r.lead.email);
    ok('control: that request sent anyway is refused by the server', refused(r), r.error ? r.error.message : 'it was accepted');
  });

  await section('3. The customer has a different email (D2: ask, keep the old one)', async () => {
    let r = await scene({ typed: { email: TYPED }, touched: { email: true }, answers: ['yes'] });
    ok('asked once, showing both emails', r.asked.length === 1 && r.asked[0].title === 'Update the customer?' && r.asked[0].body.indexOf(ON_FILE) !== -1 && r.asked[0].body.indexOf(TYPED) !== -1, r.asked);
    ok('yes: ONE write; the new email is the main one, the old one is an alternate', r.writes.length === 1 && r.writes[0] === 'leads/LEAD1 {email,altEmails,updatedAt}' && r.lead.email === TYPED && alts(r).join() === ON_FILE, { w: r.writes, alt: alts(r) });
    ok('the server sends to the new email', sent(r) && r.mails.join() === TYPED, r.error && r.error.message);

    r = await scene({ lead: { email: TYPED, altEmails: [ON_FILE] }, typed: { email: ON_FILE }, touched: { email: true } });
    ok('afterwards the old email still works: no question, no write, sent', r.asked.length === 0 && r.writes.length === 0 && sent(r) && r.mails.join() === ON_FILE, r.error && r.error.message);

    r = await scene({ typed: { email: TYPED }, touched: { email: true }, answers: ['no'] });
    ok('"Keep the one on record": no write, the estimate takes the email on record', r.sc.ok && r.sc.email === ON_FILE && r.writes.length === 0 && r.lead.email === ON_FILE);
    ok('the server sends to the email on record', sent(r) && r.mails.join() === ON_FILE, r.error && r.error.message);

    r = await scene({ typed: { email: TYPED }, touched: { email: true }, answers: ['esc'] });
    ok('question closed: nothing changes, the builder sends nothing', !r.sc.ok && r.sc.declined && r.writes.length === 0 && r.lead.email === ON_FILE && alts(r).length === 0);
    ok('control: that request sent anyway is refused by the server', refused(r), r.error ? r.error.message : 'it was accepted');
  });

  await section('4. A co-owner signing too: their email is saved as an alternate first', async () => {
    let r = await scene({ typed: { email: ON_FILE }, co: CO });
    ok('not asked; ONE write that adds the alternate only', r.asked.length === 0 && r.writes.length === 1 && r.writes[0] === 'leads/LEAD1 {altEmails,updatedAt}' && r.lead.email === ON_FILE && alts(r).join() === CO.email, { w: r.writes, alt: alts(r) });
    ok('the server accepts both signers', sent(r), r.error && r.error.message);

    r = await scene({ lead: { email: '' }, typed: { email: TYPED }, touched: { email: true }, co: CO });
    ok('a new email and a co-owner go in ONE write', r.writes.length === 1 && r.writes[0] === 'leads/LEAD1 {email,altEmails,updatedAt}' && r.lead.email === TYPED && alts(r).join() === CO.email, r.writes);
    ok('the server accepts both signers', sent(r), r.error && r.error.message);

    // Without the write, the server refuses the co-owner (the rule the client must satisfy).
    r = await scene({ typed: { email: ON_FILE }, co: CO, failWrites: true });
    ok('the write did not land: the builder is told, and sends nothing', !r.sc.ok && r.sc.failed && alts(r).length === 0);
    ok('control: that request sent anyway is refused by the server', refused(r), r.error ? r.error.message : 'it was accepted');
  });

  await section('5. Signing in person (no email is sent)', async () => {
    let r = await scene({ lead: { email: '' }, typed: { email: TYPED }, touched: { email: true }, inPerson: true });
    ok('a typed email is saved on the customer first', r.sc.ok && r.lead.email === TYPED && r.writes.length === 1);
    ok('the server makes the signing link and emails nobody', sent(r) && r.mails.length === 0, r.error && r.error.message);
    r = await scene({ lead: { email: '' }, typed: { email: '' }, inPerson: true });
    ok('no email anywhere: no write, the signing link is made', r.sc.ok && r.writes.length === 0 && sent(r) && r.mails.length === 0, r.error && r.error.message);
  });

  await section('6. The customer write does not land', async () => {
    const r = await scene({ lead: { email: '' }, typed: { email: TYPED }, touched: { email: true }, failWrites: true });
    ok('the builder is told it failed, and sends nothing', !r.sc.ok && r.sc.failed && !r.sc.wrote && !r.lead.email);
    ok('control: that request sent anyway is refused by the server', refused(r), r.error ? r.error.message : 'it was accepted');
  });

  await section('7. Typed with capitals and spaces; a customer made from what was typed (D1)', async () => {
    let r = await scene({ typed: { email: '  Wendy@Example.TEST ' }, touched: { email: true } });
    ok('the same email in another case is already on record: no question, no write, sent', r.asked.length === 0 && r.writes.length === 0 && sent(r), r.error && r.error.message);
    const made = LINK.createPayload({ name: 'Mara Ellison', address: '12 Ridge Ct, Mason, OH 45040', phone: '(513) 555-0142', email: 'mara@example.test' });
    r = await scene({ lead: Object.assign({ userId: UID, companyId: UID }, made), typed: { email: 'mara@example.test', phone: '(513) 555-0142' }, touched: { email: true, phone: true } });
    ok('the new customer already holds what was typed: no question, no write', r.asked.length === 0 && r.writes.length === 0, { asked: r.asked, w: r.writes });
    ok('the server sends to the new customer', sent(r) && r.mails.join() === 'mara@example.test', r.error && r.error.message);
  });

  console.log('\n══════════════════════════════════════════════════');
  console.log('ESTIMATE CUSTOMER LINK (server): ' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });

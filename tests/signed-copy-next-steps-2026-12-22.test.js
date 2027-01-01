/**
 * tests/signed-copy-next-steps-2026-12-22.test.js
 *
 * Right after a customer signs:
 *   1. the page says what happens next, from what this job's record shows: a
 *      deposit only when the deposit rule asks for one at signing, a date still
 *      to set only when there is none, a project page link only for the person
 *      the link was emailed to. Never a date, an amount or a claim.
 *   2. with the switch signedCopyEmail ON (default OFF, for every company) the
 *      signed copy becomes ONE draft per signer in "Docs to review". Nothing is
 *      emailed until the rep presses Send, and Send runs the usual checks.
 *
 * The REAL handlers, job spine, deposit rule, messaging switches and draft send
 * run on an in-memory Firestore + Storage. No network, no email provider.
 * Run: node tests/signed-copy-next-steps-2026-12-22.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const FN = path.join(__dirname, '..', 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const kit = require('./lib/doc-evidence-kit');
const fnMod = (id) => require(path.join(FN, id));
{ const lg = require('firebase-functions/v2').logger; ['info', 'warn', 'error'].forEach((k) => { lg[k] = () => {}; }); }
const MC = fnMod('messaging-controls.js');
const SC = fnMod('signed-copy-draft.js');
const AS = fnMod('after-signing.js');
const Send = fnMod('doc-draft-send.js');
const NBD = fnMod('zelle-contact.js').NBD_OWNER_UID || process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const j = (v) => JSON.stringify(v);
const DAY = 86_400_000;
const at = (ms) => ({ toMillis: () => ms });

const PNG = (() => {
  const W = 24, H = 24; const idat = zlib.deflateSync(Buffer.alloc((W * 3 + 1) * H));
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
})();

/** The kit's Firestore plus create-only writes (a second create fails, as it does live). */
function makeDb(seed) {
  const db = kit.makeDb(seed);
  const more = (r) => Object.assign(r, {
    create: async (d) => { if (db._store.has(r.path)) throw Object.assign(new Error('6 ALREADY_EXISTS'), { code: 6 }); await r.set(d); },
    collection: (c) => db.collection(r.path + '/' + c),
  });
  const doc = db.doc, coll = db.collection, tx = db.runTransaction;
  db.doc = (p) => more(doc(p));
  db.collection = (c) => { const q = coll(c); const d = q.doc; return Object.assign(q, { doc: (id) => more(d(id)) }); };
  db.runTransaction = (fn) => tx(async (t) => { const late = []; const out = await fn(Object.assign(t, { create: (r, d) => late.push(() => r.create(d)) })); for (const w of late) await w(); return out; });
  return db;
}

const LEAD = { userId: NBD, companyId: NBD, firstName: 'Pat', lastName: 'Smith', name: 'Pat Smith', email: 'pat@example.test', altEmails: ['sam@example.test'],
  address: '5 Vine St, Cincinnati, OH 45202', phone: '513-555-0101', stage: 'estimate_sent_cash', _stageKey: 'estimate_sent_cash', primaryEstimateId: 'EST1' };
const est = (dollars, over) => Object.assign({ userId: NBD, companyId: NBD, leadId: 'LEAD1', mode: 'cash', grandTotal: dollars, total: dollars, subtotal: dollars, number: 'E-1', tier: 'better',
  addr: LEAD.address, rows: [{ code: 'A', desc: 'Roof work', qty: '1 EA', total: dollars, retailTotal: dollars }] }, over || {});
const HTML_PATH = 'documents/' + NBD + '/LEAD1/d1.html';
const pad = (role) => '<div data-nbd-sig="' + role + '" data-required="true"><canvas width="300" height="100"></canvas></div>';
const PORTAL = 'PORTALTOKENAAAABBBBCCCCD';
const SWITCH_ON = { 'messaging_controls/automations': { signedCopyEmail: true }, 'messaging_controls/global': { customerSendsEnabled: true, emailEnabled: true, smsEnabled: false, canary: false } };
const PROFILE = { brand: { displayName: 'No Big Deal Home Solutions', legalName: 'No Big Deal Home Solutions', contact: { phone: '513-555-0100', mailingAddress: '1 Main St, Cincinnati, OH 45202' } } };

/** One world. o: { on, lead, est, doc, token, pads, seed, sendMail } */
function world(o) {
  o = o || {};
  MC._resetCache();
  const html = '<!DOCTYPE html><html><body><h1>Roofing Contract</h1>' + (o.pads || ['homeowner']).map(pad).join('') + '</body></html>';
  const db = makeDb(Object.assign({
    'leads/LEAD1': Object.assign({}, LEAD, o.lead || {}),
    'estimates/EST1': o.est || est(12000),
    'leads/LEAD1/documents/d1': Object.assign({ type: 'contract', typeName: 'Roofing Contract', generated: true, htmlPath: HTML_PATH, userId: NBD, status: 'sent' }, o.doc || {}),
    'doc_sign_tokens/SIGNLINK00001': Object.assign({ leadId: 'LEAD1', docId: 'd1', ownerUid: (o.lead && o.lead.userId) || NBD, htmlPath: HTML_PATH, docType: (o.doc && o.doc.type) || 'contract', docTypeName: 'Roofing Contract',
      status: 'pending', consentAsked: false, signerName: 'Pat Smith', signerEmail: 'pat@example.test', expiresAt: at(Date.now() + DAY) }, o.token || {}),
    ['companyProfile/' + NBD]: PROFILE,
    ['portal_tokens/' + PORTAL]: { leadId: 'LEAD1', ownerUid: (o.lead && o.lead.userId) || NBD, expiresAt: at(Date.now() + 20 * DAY), uses: 0, maxUses: 100 },
  }, o.on ? SWITCH_ON : {}, o.seed || {}));
  const st = kit.makeStorage({ [HTML_PATH]: html });
  const mails = [];
  const extra = { './job-spine': fnMod('job-spine.js'), './messaging-controls': MC, resend: { Resend: class { constructor() { this.emails = { send: async (m) => { mails.push(m); return { data: { id: 'm' } }; } }; } } } };
  const REAL = ['./esign-stamp', './esign-logic', './doc-evidence', './estimate-esign-pdf', './ky-insurance-law', './customer-estimate-rows', './deposit-plan-view', './cancel-window', './cancel-notice-pdf',
    './job-spine-logic', './lead-artifact-paths', './await-briefly', './signed-price', './after-signing', './signed-copy-draft', './portal-after-signing'];
  const io = kit.loadHandler('esign-io.js', db, st, extra, REAL);
  if (o.sendMail) io.fns.sendMail = o.sendMail;
  extra['./esign-io'] = io.fns;
  const env = kit.loadHandler('esign-envelope.js', db, st, extra, REAL);
  const remote = kit.loadHandler('remote-signing.js', db, st, extra, REAL);
  const http = async (fn, body) => { const c = kit.reqRes(body); await fn(c.req, c.res); return c.res; };
  const signed = html.replace(/<div data-nbd-sig="(homeowner2?)"([^>]*)>\s*<canvas[^>]*><\/canvas>/g, (m, r, a) => '<div data-nbd-sig="' + r + '"' + a + ' data-nbd-sig-finalized="1"><img src="' + PNG + '" class="nbd-sig-img">');
  return {
    db, mails, logs: () => remote.logs.concat(env.logs, io.logs),
    sign: () => http(remote.fns.submitSignature, { token: 'SIGNLINK00001', signedHtml: signed }),
    drafts: () => [...db._store.entries()].filter(([p]) => p.startsWith('leads/LEAD1/doc_drafts/signedcopy_')).map(([p, d]) => Object.assign({ _path: p, _id: p.split('/').pop() }, d)),
    bell: () => db._all('notifications').filter((n) => n.title === 'Document signed').map((n) => n.message).join('|'),
    async envelope(signers) {
      const auth = { uid: NBD, token: { role: 'company_admin', companyId: NBD } };
      const r = await env.fns.sendEstimateEnvelope({ auth, data: { estimateId: 'EST1', signers } });
      const id = r.envelopeId;
      if (o.linkEmailed) db._store.get('esign_envelopes/' + id).lastLinkEmailed = true;
      let last = null;
      for (let i = 0; i < signers.length; i++) {
        const t = db._all('esign_tokens').filter((x) => x.envelopeId === id && x.status === 'pending')[0];
        const values = {};
        db._get('esign_envelopes/' + id).fields.filter((f) => !f.role || f.role === t.signerId).forEach((f) => { values[f.id] = f.type === 'date' ? { text: '12/22/2026' } : (f.type === 'checkbox' ? { checked: true } : { png: PNG }); });
        last = await http(env.fns.submitEsignEnvelope, { token: t._id, consent: true, signerName: signers[i].name, values });
      }
      return last;
    },
  };
}
const next = (r) => (r.body.next || []).join();

(async () => {
  console.log('\n1. what happens next, from this job\'s own record');
  {
    const w = world({ pads: ['homeowner', 'contractor'] });
    const r = await w.sign();
    ok('a contract with a deposit and no date: contractor, deposit, date', r.statusCode === 200 && next(r) === 'contractor_signs,deposit,schedule', r.statusCode + ' ' + j(r.body) + j(w.logs()));
    ok('... and the deposit draft it speaks of is really there', w.db._all('invoices').length === 1 && w.db._all('invoices')[0].status === 'draft');
    ok('no date, amount or claim word crosses to the page', !/\d{4}-|\$|deductible|claim|carrier|amount/i.test(j(r.body.next)));
    ok('the live project page link comes with it', r.body.portalUrl === 'https://nobigdealwithjoedeal.com/pro/portal.html?token=' + PORTAL);
  }
  {
    const r = await world({ est: est(1500) }).sign();
    ok('a small cash job with no company box: no deposit step', next(r) === 'contractor_reviews,schedule', j(r.body));
  }
  {
    const r = await world({ lead: { address: '9 Main St, Covington, KY 41011', state: 'KY', zip: '41011', jobType: 'insurance', claimNumber: 'C-1', insuranceCarrier: 'Carrier' }, est: est(12000, { addr: '9 Main St, Covington, KY 41011' }) }).sign();
    ok('a Kentucky insurance job: nothing is asked for at signing, so no deposit step', r.statusCode === 200 && next(r) === 'contractor_reviews,schedule', j(r.body));
  }
  {
    const r = await world({ lead: { scheduledDate: '2027-01-20' } }).sign();
    ok('a job with a date already: nothing about setting one', next(r) === 'contractor_reviews,deposit', j(r.body));
    ok('a job already being built: the same', AS.stepsFor({ isContract: true, lead: { stage: 'install_in_progress' } }).join() === 'contractor_reviews');
    ok('a stage this server does not know: the date step is left out', AS.stepsFor({ isContract: true, lead: { stage: 'my_own_stage' } }).join() === 'contractor_reviews');
  }
  {
    const r = await world({ doc: { type: 'certificate_of_completion' } }).sign();
    ok('a completion certificate promises nothing', r.statusCode === 200 && r.body.next === undefined, j(r.body));
  }
  {
    const link = async (o) => (await world(o).sign()).body.portalUrl;
    ok('a link handed over without an email gets no project page link', (await link({ token: { signerEmail: '' } })) === undefined);
    ok('a link emailed to somebody else on the record gets none', (await link({ token: { signerEmail: 'sam@example.test' } })) === undefined);
    ok('an expired link is not offered, and none is made', (await link({ seed: { ['portal_tokens/' + PORTAL]: { leadId: 'LEAD1', ownerUid: NBD, expiresAt: at(Date.now() - 1), uses: 0, maxUses: 100 } } })) === undefined);
    ok('the rep\'s own preview link is never offered', (await link({ seed: { ['portal_tokens/' + PORTAL]: { leadId: 'LEAD1', ownerUid: NBD, purpose: 'preview', expiresAt: at(Date.now() + DAY), uses: 0, maxUses: 100 } } })) === undefined);
  }

  console.log('\n2. the switch is OFF by default: nothing at all');
  {
    const w = world();
    await w.sign();
    ok('no draft, no bell text, no email', w.drafts().length === 0 && !/signed copy email/i.test(w.bell()) && w.bell() !== '' && w.mails.length === 0, w.bell());
    const other = (over) => world({ seed: Object.assign({}, SWITCH_ON, over) });
    const paused = other({ 'messaging_controls/global': { customerSendsEnabled: false, emailEnabled: true } }); await paused.sign();
    ok('on, but customer messages are paused: no draft', paused.drafts().length === 0);
    const yes = other({ 'messaging_controls/automations': { signedCopyEmail: 'true' } }); await yes.sign();
    ok('only the boolean true turns it on', yes.drafts().length === 0);
  }
  {
    const co = { lead: { userId: 'u-b', companyId: 'co-b' }, est: est(12000, { userId: 'u-b', companyId: 'co-b' }), on: true };
    const run = async (profile) => {
      const w = world(Object.assign({}, co, { seed: { 'companyProfile/co-b': profile } }));
      const r = await SC.draftSignedCopy(w.db, { leadId: 'LEAD1', sourceId: 'doc-d1', docId: 'd1', title: 'Roofing Contract', signers: [{ name: 'Pat Smith', email: 'pat@example.test' }] });
      return { w, r };
    };
    ok('NBD\'s switch does not turn it on for another company', (await run({ brand: { displayName: 'Acme' } })).r.on === false);
    const on = await run({ signedCopyDrafts: true, brand: { displayName: 'Acme Roofing', contact: { phone: '513-555-0199' } } });
    const d = on.w.drafts()[0] || {};
    ok('that company\'s own setting does, in its own name', on.r.drafted === 1 && /Acme Roofing\n513-555-0199$/.test(d.body) && !/No Big Deal/.test(d.body), d.body);
    const bare = (await run({ signedCopyDrafts: true })).w.drafts()[0] || {};
    ok('a company with no name or phone on file gets blanks, which block Send', /\[\[company name\]\]/.test(bare.body) && /\[\[company phone\]\]/.test(bare.body), bare.body);
  }

  console.log('\n3. ON: one draft per signer, never an email');
  {
    const w = world({ on: true });
    await w.sign();
    const d = w.drafts();
    ok('a contract link signed: exactly one draft, nothing emailed', d.length === 1 && w.mails.length === 0, j(w.logs()));
    ok('to the signer, in Docs to review, with their project page link', d.length === 1 && d[0].status === 'draft' && d[0].channel === 'email' && d[0].to === 'pat@example.test' && d[0].leadId === 'LEAD1' && d[0].body.indexOf('token=' + PORTAL) > 0, j(d));
    ok('the message reads as a person would send it', d.length === 1 && d[0].subject === 'Your signed copy: Roofing Contract' && /^Hi Pat,\n\nThank you for signing\./.test(d[0].body) && !/—|\[\[|undefined/.test(d[0].subject + d[0].body), d[0] && d[0].body);
    ok('the bell says where it is and that nothing was sent', /A signed copy email is waiting in Docs to review\. Nothing was sent\./i.test(w.bell()), w.bell());
    w.db._store.get(d[0]._path).status = 'dismissed';
    const again = await SC.draftSignedCopy(w.db, { leadId: 'LEAD1', sourceId: 'doc-d1', docId: 'd1', title: 'Roofing Contract', signers: [{ name: 'Pat Smith', email: 'PAT@example.test' }] });
    ok('the same signature again: no second draft, and a dismissed one stays dismissed', again.drafted === 0 && w.drafts().length === 1 && w.drafts()[0].status === 'dismissed');
    const both = await Promise.all([1, 2].map(() => SC.draftSignedCopy(w.db, { leadId: 'LEAD1', sourceId: 'doc-d9', title: 'X', signers: [{ email: 'pat@example.test' }] })));
    ok('two at once: one draft', both[0].drafted + both[1].drafted === 1 && w.drafts().length === 2);
  }
  {
    const w = world({ on: true, seed: { ['portal_tokens/' + PORTAL]: { leadId: 'LEAD1', ownerUid: NBD, expiresAt: at(Date.now() + 2 * DAY), uses: 0, maxUses: 100 } } });
    await w.sign();
    const made = w.db._all('portal_tokens').filter((t) => t._id !== PORTAL);
    ok('a link about to run out is not put in the email: a 30-day one is made', made.length === 1 && (w.drafts()[0] || {}).body.indexOf('token=' + made[0]._id) > 0);
  }
  {
    const w = world({ on: true, pads: ['homeowner', 'homeowner2'] });
    await w.sign();
    ok('two owners on one link: one draft, and the bell says the other has no email here', w.drafts().length === 1 && /for one signer: no email for them/.test(w.bell()), w.bell());
    const h = world({ on: true, token: { signerEmail: '' } }); await h.sign();
    ok('a link handed over by phone: the customer\'s own address', (h.drafts()[0] || {}).to === 'pat@example.test');
  }
  for (const [name, o, bell] of [
    ['no email on file', { token: { signerEmail: '' }, lead: { email: '' } }, /No signed copy email was drafted/],
    ['an address that is not an email', { token: { signerEmail: '' }, lead: { email: 'pat at home' } }, /No signed copy email was drafted/],
    ['an address no longer on the customer', { token: { signerEmail: 'old@example.test' } }, /No signed copy email was drafted/],
    ['do not contact', { lead: { doNotContact: true } }, null],
    ['an archived customer', { lead: { archived: true } }, null],
    ['a paper the project page never shows', { doc: { type: 'lien_waiver' } }, null],
  ]) {
    const w = world(Object.assign({ on: true }, o)); const r = await w.sign();
    ok(name + ': no draft, the signature stands', r.statusCode === 200 && w.drafts().length === 0 && (bell ? bell.test(w.bell()) : !/signed copy email/i.test(w.bell())), r.statusCode + ' ' + w.bell());
  }

  console.log('\n4. e-sign envelopes: the PDF they already email is not sent twice');
  const PAIR = [{ name: 'Pat Smith', email: 'pat@example.test' }, { name: 'Sam Smith', email: 'sam@example.test' }];
  {
    const w = world({ on: true, linkEmailed: true, sendMail: async () => ({ emailed: true, stubbed: false }) });
    const r = await w.envelope(PAIR.slice(0, 1));
    ok('signed and the copy went out: no draft', r.statusCode === 200 && r.body.copyEmailed === true && w.drafts().length === 0, j(r.body) + j(w.logs()));
    ok('the page gets its next steps and link here too', next(r) === 'contractor_reviews,deposit,schedule' && /portal\.html\?token=/.test(r.body.portalUrl || ''), j(r.body));
  }
  {
    const w = world({ on: true, sendMail: async (m) => { if (m.to === 'sam@example.test') throw new Error('mailbox full'); return { emailed: true, stubbed: false }; } });
    const r = await w.envelope(PAIR);
    const d = w.drafts();
    ok('two owners, one copy failed: a draft for that owner only', r.body.complete === true && d.length === 1 && d[0].to === 'sam@example.test' && /^Hi Sam,/.test(d[0].body) && !d[0].shareDocId, j(d));
  }
  {
    const w = world({ on: true, sendMail: async () => { throw new Error('provider down'); } });
    await w.envelope(PAIR);
    ok('both copies failed: one draft each', w.drafts().map((d) => d.to).sort().join() === 'pat@example.test,sam@example.test', j(w.drafts().map((d) => d.to)));
    const off = world({ sendMail: async () => { throw new Error('provider down'); } }); await off.envelope(PAIR);
    ok('the same with the switch off: no draft', off.drafts().length === 0 && off.bell() !== '');
  }

  console.log('\n5. only the rep\'s Send sends it, through the usual checks');
  {
    const FV = { serverTimestamp: () => ({ __fv: 'serverTimestamp' }), delete: () => ({ __fv: 'delete' }) };
    const deps = (w) => ({ db: w.db, Suppression: fnMod('email-suppression.js'), SendGuard: fnMod('email-send-guard.js'), FieldValue: FV, logger: { info() {}, warn() {}, error() {} } });
    const rep = { uid: NBD, companyId: NBD, role: 'company_admin' };
    const go = async (w, id, build) => {
      const prep = await Send.prepareDraftSend({ decoded: rep, leadId: 'LEAD1', draftId: id }, deps(w));
      if (prep.refusal) return { code: prep.refusal.json.code, sent: [] };
      const sent = []; let sharedFirst = null;
      const r = await Send.executeDraftSend(prep.plan, Object.assign(deps(w), {
        buildMessage: build || (async (p) => ({ to: p.to, subject: p.subject })),
        send: async (m) => { sharedFirst = w.db._get('leads/LEAD1/documents/d1').sharedWithHomeowner === true; sent.push(m); return { data: { id: 're_1' } }; },
      }));
      return { code: r.json.code || 'sent', sent, sharedFirst };
    };
    let w = world({ on: true }); await w.sign();
    const id = w.drafts()[0]._id;
    ok('before Send the document is not shared by this', w.db._get('leads/LEAD1/documents/d1').sharedWithHomeowner !== true);
    const paused = await go(w, id, async () => { throw new Error('messaging_paused:email_off'); });
    ok('kill switch at Send: nothing sent, nothing shared, still a draft', paused.code === 'build_failed' && paused.sent.length === 0 && w.drafts()[0].status === 'draft' && w.db._get('leads/LEAD1/documents/d1').sharedWithHomeowner !== true, j(paused));
    const good = await go(w, id);
    ok('Send: the document is on the project page before the email goes, once', good.code === 'sent' && good.sent.length === 1 && good.sharedFirst === true && w.drafts()[0].status === 'sent', j(good));
    ok('a second press sends nothing', (await go(w, id)).code === 'already_sent');

    for (const how of ['erased', 'removed']) {
      w = world({ on: true }); await w.sign();
      if (how === 'erased') w.db._store.delete('leads/LEAD1/documents/d1'); else w.db._store.get('leads/LEAD1/documents/d1').deleted = true;
      const gone = await go(w, w.drafts()[0]._id);
      ok('the document was ' + how + ' since: nothing is sent', gone.sent.length === 0 && w.drafts()[0].status === 'draft', j(gone));
    }
    w = world({ on: true }); await w.sign(); w.db._store.get('leads/LEAD1').doNotContact = true;
    ok('marked do not contact since: refused', (await go(w, w.drafts()[0]._id)).code === 'do_not_contact');

    w = world({ on: true, sendMail: async () => { throw new Error('down'); } }); await w.envelope(PAIR);
    const sam = w.drafts().find((d) => d.to === 'sam@example.test');
    ok('a co-owner\'s saved address is accepted for the signed copy', (await go(w, sam._id)).code === 'sent');
    w.db._store.set('leads/LEAD1/doc_drafts/other', Object.assign({}, sam, { kind: 'warranty', status: 'draft' }));
    ok('... and for no other kind of draft', (await go(w, 'other')).code === 'recipient_not_on_record');
  }

  console.log('\n6. the block on the page (docs/pro/js/after-signing.js)');
  {
    class El {
      constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.on = {}; this.textContent = ''; this.className = ''; this.hidden = false; this.classList = { add: (c) => { this.className += ' ' + c; } }; }
      appendChild(c) { this.children.push(c); return c; }
      setAttribute(k, v) { this.attrs[k] = v; } hasAttribute(k) { return k in this.attrs; }
      addEventListener(t, f) { this.on[t] = f; } focus() { El.focused = this; }
      all() { return this.children.reduce((a, c) => a.concat(c, c.all()), []); }
    }
    const page = (data) => {
      const body = new El('body'); const win = {}; const calls = [];
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/after-signing.js'), 'utf8'), { window: win, document: { createElement: (t) => new El(t), body } });
      const o = { panel: new El('div'), card: new El('div'), title: new El('h2'), onView: () => calls.push('view'), onBack: () => calls.push('back') };
      win.NBDAfterSigning.show(Object.assign(o, data));
      const els = o.card.all();
      return { els, body, calls, title: o.title, text: els.map((e) => e.textContent).filter(Boolean), links: els.filter((e) => e.tagName === 'A').map((e) => e.href), btn: (t) => els.concat(body.all()).find((e) => e.textContent === t) };
    };
    const URL_OK = 'https://nobigdealwithjoedeal.com/pro/portal.html?token=' + PORTAL;
    const p = page({ next: ['contractor_signs', 'deposit', 'schedule'], portalUrl: URL_OK });
    ok('three plain steps, the link and the document', p.els.filter((e) => e.tagName === 'LI').length === 3 && p.text[0] === 'What happens next' && p.links.join() === URL_OK && !!p.btn('See what you signed'), j(p.text));
    ok('the heading takes the focus, so it is read out', El.focused === p.title);
    ok('no date, amount, claim word or dash in any step', !/\$|\d|claim|carrier|deductible|—/i.test(p.text.join(' ')), j(p.text));
    p.btn('See what you signed').on.click(); const bar = p.body.children[0]; const open = bar.hidden === false && El.focused === p.btn('Back');
    p.btn('Back').on.click();
    ok('See what you signed opens it, Back returns, and the focus follows', open && bar.hidden === true && p.calls.join() === 'view,back' && El.focused === p.btn('See what you signed'));
    const bare = page({ next: undefined });
    ok('an answer without steps (an older server) shows none', bare.els.every((e) => e.tagName !== 'LI' && e.tagName !== 'H3') && bare.links.length === 0);
    ok('an unknown step or an address that is not the project page is dropped', page({ next: ['x', 'toString'], portalUrl: 'https://example.test/pro/portal.html?token=' + PORTAL }).els.every((e) => e.tagName !== 'LI' && e.tagName !== 'A'));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

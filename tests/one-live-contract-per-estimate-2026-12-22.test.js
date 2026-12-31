/**
 * tests/one-live-contract-per-estimate-2026-12-22.test.js
 *
 * One estimate can go out for signature two ways: a generated contract link
 * (remote-signing.js, doc_sign_tokens) and an e-sign envelope
 * (esign-envelope.js, esign_envelopes / esign_tokens). It can also be accepted
 * on a deal page (deal-acceptance.js). What is true now:
 *
 *   1. the newest offer's price is the signed price, whichever route it used;
 *   2. sending one route retires the older contract of the same estimate that
 *      went out the other way;
 *   3. a signature on any route retires the other open contracts of the same
 *      lead AND estimate, and their reminders stop;
 *   4. nothing else is touched: another estimate, another customer, a change
 *      order, a completion certificate, an uploaded PDF, a later revision;
 *   5. a contract one of two owners has already signed is not cancelled by a
 *      signature elsewhere (its reminders stop and the rep is told);
 *   6. retiring never overwrites, fails or undoes a signature;
 *   7. a retired link says why, never "already signed".
 *
 * The REAL handlers run on an in-memory Firestore + Storage. No network.
 * Run: node tests/one-live-contract-per-estimate-2026-12-22.test.js
 */
'use strict';

const path = require('path');
const zlib = require('zlib');

const FN = path.join(__dirname, '..', 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const kit = require('./lib/doc-evidence-kit');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

const SP = require(path.join(FN, 'signed-price.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js'));

const U = 'U1', CO = 'co-a';
const MIN = 60_000, NOW = Date.now();
const FV = { serverTimestamp: () => ({ __fv: 'serverTimestamp' }), arrayUnion: (...items) => ({ __fv: 'arrayUnion', items }), delete: () => ({ __fv: 'delete' }) };
const quiet = { info() {}, warn() {}, error() {} };
const clone = (o) => JSON.parse(JSON.stringify(o));
const nap = () => new Promise((r) => setTimeout(r, 4));

const LEAD = { userId: U, companyId: CO, firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', phone: '513-555-0101', email: 'pat@example.test', altEmails: ['sam@example.test'], jobType: 'retail', primaryEstimateId: 'EST1' };
const estAt = (dollars) => ({
  userId: U, companyId: CO, leadId: 'LEAD1', mode: 'cash', grandTotal: dollars, total: dollars, subtotal: dollars, number: 'E-1', tier: 'better',
  addr: LEAD.address, rows: [{ code: 'A', desc: 'Roof work', qty: '1 EA', total: dollars, retailTotal: dollars }],
});
const snapAt = (dollars) => CER.signedPriceSnapshot(estAt(dollars));
const HTML_PATH = `documents/${U}/LEAD1/d1.html`;
const CONTRACT = '<!DOCTYPE html><html><body><h1>Roofing Contract</h1>'
  + '<!--nbd-cancel-packet:start--><section data-nbd-cancel-by="2026-12-28"><h2>Notice of Right to Cancel</h2>'
  + '<div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF December 28, 2026</p></div>'
  + '<div data-nbd-noc="ftc"><p>NOTICE OF CANCELLATION. NOT LATER THAN MIDNIGHT OF December 28, 2026</p></div>'
  + '</section><!--nbd-cancel-packet:end-->'
  + '<div data-nbd-sig="homeowner" data-nbd-sig-required="1"><canvas width="300" height="100"></canvas></div></body></html>';
const PNG = (() => {
  const W = 24, H = 24; const idat = zlib.deflateSync(Buffer.alloc((W * 3 + 1) * H));
  const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
})();

const REAL = ['./path-owner', './esign-stamp', './esign-logic', './doc-evidence', './estimate-esign-pdf', './ky-insurance-law', './customer-estimate-rows', './deposit-plan-view',
  './cancel-window', './cancel-notice-pdf', './job-spine-logic', './lead-artifact-paths', './await-briefly', './signed-price', './deal-packet-logic', './portal-after-signing'];

/** One world: the four handler files on one database, the spine's price stamp real. */
function world(seed, est) {
  const db = kit.makeDb(Object.assign({
    'leads/LEAD1': clone(LEAD),
    'leads/LEAD1/documents/d1': { type: 'contract', typeName: 'Roofing Contract', htmlPath: HTML_PATH, userId: U },
    'estimates/EST1': est || estAt(10000),
    ['companyProfile/' + CO]: { brand: { legalName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } }, timezone: 'America/New_York' },
  }, seed || {}));
  const st = kit.makeStorage({ [HTML_PATH]: CONTRACT, 'deal_rooms/U1/DEAL01.html': '<html><head></head><body><p>Deal</p></body></html>' });
  const stamp = (leadId, event, sourceId, meta) => SP.stampSignedPrice(db, { leadId, event, sourceId, meta }, { FieldValue: FV, logger: quiet });
  const mails = [];
  const extra = {
    './job-spine': {
      spineAfterEsign: async (_d, env, id) => (env.kind === 'estimate' ? { spine: { signedPrice: await stamp(env.leadId, 'contract_signed', 'env_' + id, { envelopeId: id }) } } : {}),
      spineAfterRemoteSign: async (_d, i) => (i.docType === 'contract' ? { spine: { signedPrice: await stamp(i.leadId, 'contract_signed', 'doc_' + i.docId, i.priceSnapshot ? { signRequestPrice: i.priceSnapshot } : {}) } } : {}),
      spineAfterDealAccept: async (_d, i) => stamp(i.leadId, 'deal_accepted', 'deal_' + i.dealId, { dealId: i.dealId }),
    },
    './deal-install-date': { fillLeadInstallDate: async () => null },
    './deal-view-logic': { isPreviewBot: () => false },
    './estimate-send-logic': {}, './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_SCRIPT_PATH: '/x.js' },
    './deal-accepted-tier': Object.assign({}, require(path.join(FN, 'deal-accepted-tier.js')), { applyAcceptedTier: async () => {} }),
    './integrations/heartbeat': { onSchedule: (o, h) => h },
    './send-window': { readCompanyZone: async () => null, check: () => ({ ok: true }) },
  };
  for (const id of REAL) extra[id] = require(path.join(FN, id.slice(2) + '.js'));
  const io = kit.loadHandler('esign-io.js', db, st, extra, []);
  const realEmailLink = io.fns.emailLink;
  io.fns.emailLink = async (env, signer, link, o) => { mails.push({ link, reminder: !!(o && o.reminder) }); return realEmailLink(env, signer, link, o); };
  extra['./esign-io'] = io.fns;
  const env = kit.loadHandler('esign-envelope.js', db, st, extra, []);
  const remote = kit.loadHandler('remote-signing.js', db, st, extra, []);
  const deal = kit.loadHandler('deal-acceptance.js', db, st, extra, []);
  const rem = kit.loadHandler('esign-reminders.js', db, st, extra, []);
  const auth = { uid: U, token: { role: 'sales_rep', companyId: CO } };
  const http = async (fn, body) => { const c = kit.reqRes(body); await fn(c.req, c.res); return c.res; };
  const w = {
    db, st, mails, logs: () => io.logs.concat(env.logs, remote.logs, deal.logs),
    est: () => db._get('estimates/EST1'),
    env: (id) => db._get('esign_envelopes/' + id),
    link: (id) => db._get('doc_sign_tokens/' + id),
    price: (dollars) => db._store.set('estimates/EST1', Object.assign({}, db._get('estimates/EST1'), estAt(dollars))),
    async sendEnvelope(signers) {
      const r = await env.fns.sendEstimateEnvelope({ auth, data: { estimateId: 'EST1', signers: signers || [{ name: 'Pat Smith', email: 'pat@example.test' }] } });
      return { id: r.envelopeId, token: r.token };
    },
    sendLink: async () => (await remote.fns.createSignRequest({ auth, data: { leadId: 'LEAD1', docId: 'd1', signerEmail: 'pat@example.test' } })).token,
    resend: (id) => env.fns.sendEsignEnvelope({ auth, data: { envelopeId: id, sendEmail: false } }),
    openEnvelope: (token) => http(env.fns.getEsignEnvelope, { token }),
    async signEnvelope(token) {
      const t = db._get('esign_tokens/' + token);
      const values = {};
      const fields = (db._get('esign_envelopes/' + t.envelopeId) || {}).fields || [];
      fields.filter((f) => !f.role || f.role === t.signerId).forEach((f) => { values[f.id] = f.type === 'date' ? { text: '12/22/2026' } : { png: PNG }; });
      if (!fields.length) values.sig_signer = { png: PNG }; // a seeded envelope has no page behind it
      return http(env.fns.submitEsignEnvelope, { token, consent: true, signerName: 'Pat Smith', values });
    },
    openLink: (token) => http(remote.fns.getSignDocument, { token }),
    signLink: (token) => http(remote.fns.submitSignature, { token, signedHtml: CONTRACT
      .replace(/<canvas\b[^>]*>\s*<\/canvas>/, '<img src="' + PNG + '" class="nbd-sig-img">').replace('data-nbd-sig="homeowner"', 'data-nbd-sig="homeowner" data-nbd-sig-finalized="1"') }),
    accept: () => http(deal.fns.submitDealAcceptance, { token: 'TOKDEAL00001', tier: 'better', signature: 'data:image/png;base64,' + 'A'.repeat(400), financing: -1, consent: true }),
    sweep: (at) => rem.fns._runSweep(db, at),
    // An open contract that is already out, put there directly (sent before the other route knew about it).
    seedEnvelope(id, dollars, sentAtMs, over) {
      db._store.set('esign_envelopes/' + id, Object.assign({ ownerUid: U, companyId: CO, leadId: 'LEAD1', estimateId: 'EST1', kind: 'estimate', title: 'Roofing Contract', status: 'sent',
        sentAtMs, pricedSnapshot: snapAt(dollars), signers: [{ id: 'signer', name: 'Pat Smith', email: 'pat@example.test', order: 0, status: 'pending' }],
        reminders: { enabled: true, count: 0 }, remindNextAt: NOW + MIN, linkExpiresAt: NOW + 9 * 86_400_000 }, over || {}));
      db._store.set('esign_tokens/' + id.replace(/[^A-Za-z0-9]/g, '') + 'TOKEN00', { envelopeId: id, leadId: 'LEAD1', ownerUid: U, signerId: 'signer', status: 'pending', expiresAt: { toMillis: () => NOW + 9 * 86_400_000 } });
      return id.replace(/[^A-Za-z0-9]/g, '') + 'TOKEN00';
    },
    seedLink(id, dollars, mintedAtMs, over) {
      db._store.set('doc_sign_tokens/' + id, Object.assign({ leadId: 'LEAD1', docId: 'd1', ownerUid: U, htmlPath: HTML_PATH, docType: 'contract', status: 'pending', consentAsked: false, signerName: 'Pat Smith',
        priceSnapshot: { estimateId: 'EST1', fields: snapAt(dollars), totalCents: dollars * 100, mintedAtMs }, expiresAt: { toMillis: () => NOW + 9 * 86_400_000 } }, over || {}));
      return id;
    },
  };
  return w;
}
const cents = (w) => ((w.est() || {}).signedPrice || {}).totalCents;
const liveTokens = (w, envId) => w.db._all('esign_tokens').filter((t) => t.envelopeId === envId && t.status === 'pending').length;

(async () => {
  console.log('\n1. the newest offer\'s price wins, envelopes included (planSignedStamp)');
  {
    const lead = clone(LEAD);
    const prev = { fields: snapAt(12000), totalCents: 1200000, source: 'contract_signed', sourceId: 'doc_d2', from: 'sign_request', mintedAtMs: NOW - 10 * MIN, at: NOW - 5 * MIN };
    const plan = (env, signedPrice) => SP.planSignedStamp({ leadId: 'LEAD1', lead, est: Object.assign(estAt(12000), signedPrice ? { signedPrice } : {}), estimateId: 'EST1', event: 'contract_signed', sourceId: 'env_E',
      envelope: Object.assign({ kind: 'estimate', estimateId: 'EST1', pricedSnapshot: snapAt(10000) }, env), nowMs: NOW });
    const older = plan({ sentAtMs: NOW - 60 * MIN }, prev);
    ok('an envelope sent before the current signed offer does not overwrite it', older.action === 'skip' && older.reason === 'older_than_current', JSON.stringify(older.reason || older.action));
    const noTime = plan({}, prev);
    ok('an envelope with no time on record cannot prove it is newer', noTime.action === 'skip' && noTime.reason === 'older_than_current');
    const byCreated = plan({ createdAt: { toMillis: () => NOW - 60 * MIN } }, prev);
    ok('createdAt counts when that is the only time', byCreated.action === 'skip' && byCreated.reason === 'older_than_current');
    const revised = plan({ sentAtMs: NOW - MIN }, prev);
    ok('a revised envelope sent AFTER the first signing still wins', revised.action === 'stamp' && revised.signedPrice.totalCents === 1000000);
    ok('... and the stamp records when it was offered', revised.action === 'stamp' && revised.signedPrice.mintedAtMs === NOW - MIN);
    ok('pricedAtMs (when the price was read) is used before the send time', plan({ pricedAtMs: NOW - 60 * MIN, sentAtMs: NOW }, prev).action === 'skip');
    ok('a first signature stamps, with or without a time', plan({}, null).action === 'stamp' && plan({ sentAtMs: NOW - MIN }, null).signedPrice.mintedAtMs === NOW - MIN);
  }

  console.log('\n2. sending one route retires the older contract that went out the other way');
  {
    const w = world();
    const link = await w.sendLink(); await nap(); w.price(12000);
    const e = await w.sendEnvelope();
    ok('contract link, then an e-sign envelope: the link is retired', w.link(link).status === 'superseded', w.link(link).status);
    const seen = await w.openLink(link);
    ok('... the homeowner is told it was replaced, with a reason the page can use', seen.statusCode === 410 && /replaced by a newer/.test(seen.body.error) && seen.body.reason === 'superseded', JSON.stringify(seen.body));
    const s = await w.signLink(link);
    ok('... and signing the old link is refused the same way', s.statusCode === 410 && /replaced by a newer/.test(s.body.error) && s.body.reason === 'superseded', JSON.stringify(s.body));
    const done = await w.signEnvelope(e.token);
    ok('... the envelope signs at its own price', done.statusCode === 200 && cents(w) === 1200000, done.statusCode + ' ' + cents(w));
  }
  {
    const w = world();
    const e = await w.sendEnvelope(); await nap(); w.price(12000);
    const link = await w.sendLink();
    ok('envelope, then a contract link: the envelope is voided and has no live link', w.env(e.id).status === 'voided' && liveTokens(w, e.id) === 0, w.env(e.id).status);
    ok('... the estimate no longer reads "sent"', w.est().signatureStatus === 'voided', w.est().signatureStatus);
    const seen = await w.openEnvelope(e.token);
    ok('... its homeowner is told it was replaced', seen.statusCode === 410 && seen.body.reason === 'revoked' && /replaced by a newer/.test(seen.body.error), JSON.stringify(seen.body));
    const late = await w.signEnvelope(e.token);
    ok('... a submit from a page already open says the same', late.statusCode === 409 && /replaced by a newer/.test(late.body.error), JSON.stringify(late.body));
    w.mails.length = 0;
    await w.sweep(Date.now() + 5 * 86_400_000);
    ok('... and no reminder goes out for it', w.mails.length === 0);
    const done = await w.signLink(link);
    ok('... the new link signs at its own price', done.statusCode === 200 && cents(w) === 1200000, done.statusCode + ' ' + cents(w));
  }
  {
    const w = world();
    const a = await w.sendEnvelope(); await nap();
    const b = await w.sendEnvelope();
    const seen = await w.openEnvelope(a.token);
    ok('a re-sent envelope still voids the earlier one, which now says it was replaced', w.env(a.id).status === 'voided' && w.env(b.id).status === 'sent' && /replaced by a newer/.test(seen.body.error), JSON.stringify(seen.body));
  }
  {
    const w = world();
    const two = await w.sendEnvelope([{ name: 'Pat Smith', email: 'pat@example.test' }, { name: 'Sam Smith', email: 'sam@example.test' }]);
    await w.signEnvelope(two.token); await nap();
    await w.sendLink();
    ok('a new contract sent by the rep replaces one that only the first of two owners signed (as a re-sent envelope does)', w.env(two.id).status === 'voided', w.env(two.id).status);
    ok('... the first owner\'s signature stays on record', w.env(two.id).signers[0].status === 'signed' && !!w.env(two.id).signers[0].signedAt);
  }

  console.log('\n3. a signature retires the same estimate\'s other open contracts');
  {
    const w = world(null, estAt(12000));
    const oldTok = w.seedEnvelope('ENVOLD01', 10000, NOW - 90 * MIN);
    w.db._store.set('estimates/EST1', Object.assign(estAt(12000), { signatureEnvelopeId: 'ENVOLD01', signatureStatus: 'sent' }));
    w.seedLink('LINKNEW00001', 12000, NOW - 30 * MIN);
    const r = await w.signLink('LINKNEW00001');
    ok('contract link signed: the older envelope is voided', r.statusCode === 200 && w.env('ENVOLD01').status === 'voided' && liveTokens(w, 'ENVOLD01') === 0, r.statusCode + ' ' + w.env('ENVOLD01').status);
    ok('... with an audit line saying which signature did it', (w.env('ENVOLD01').audit || []).some((a) => a.event === 'voided' && /document d1/.test(a.reason || '')));
    w.mails.length = 0;
    await w.sweep(NOW + 5 * 86_400_000);
    ok('... and its reminders stop', w.mails.length === 0, String(w.mails.length));
    const seen = await w.openEnvelope(oldTok);
    ok('... the old email\'s link says another contract was signed, not "already signed"', seen.statusCode === 410 && /has since been signed/.test(seen.body.error) && !/already/.test(seen.body.error), JSON.stringify(seen.body));
    const late = await w.signEnvelope(oldTok);
    ok('... signing it is refused and the signed price stands', late.statusCode === 409 && cents(w) === 1200000, late.statusCode + ' ' + cents(w));
  }
  {
    const w = world(null, estAt(12000));
    w.seedLink('LINKOLD00001', 10000, NOW - 90 * MIN);
    // the e-sign contract went out through the real send, then the older link is put back as still open
    const e = await w.sendEnvelope();
    w.seedLink('LINKOLD00001', 10000, NOW - 90 * MIN);
    const r = await w.signEnvelope(e.token);
    ok('envelope signed: the older contract link is retired', r.statusCode === 200 && w.link('LINKOLD00001').status === 'superseded', r.statusCode + ' ' + w.link('LINKOLD00001').status);
    const late = await w.signLink('LINKOLD00001');
    ok('... signing it is refused and the signed price stands', late.statusCode === 410 && cents(w) === 1200000, late.statusCode + ' ' + cents(w));
    ok('... with the honest reason', /has since been signed/.test(late.body.error), JSON.stringify(late.body));
  }
  {
    const w = world({
      'deal_accept_tokens/TOKDEAL00001': { status: 'pending', dealId: 'DEAL01', ownerUid: U, companyId: CO, leadId: 'LEAD1', estimateId: 'EST1', tierPrices: { better: 12000 }, customerName: 'Pat Smith' },
      'deal_rooms/DEAL01': { status: 'sent', userId: U, leadId: 'LEAD1', estimateId: 'EST1' },
    }, estAt(12000));
    w.seedEnvelope('ENVOLD01', 10000, NOW - 90 * MIN);
    w.seedLink('LINKOLD00001', 10000, NOW - 80 * MIN);
    const r = await w.accept();
    ok('deal page accepted: the open envelope and contract link are both retired', r.statusCode === 200 && w.env('ENVOLD01').status === 'voided' && w.link('LINKOLD00001').status === 'superseded', JSON.stringify(r.body) + ' ' + w.env('ENVOLD01').status + ' ' + w.link('LINKOLD00001').status);
  }

  console.log('\n4. nothing else is touched');
  {
    const mk = () => {
      const w = world(null, estAt(12000));
      w.seedEnvelope('ENVOTHERJOB', 5000, NOW - 90 * MIN, { estimateId: 'EST2' });
      w.seedEnvelope('ENVOTHERLEAD', 5000, NOW - 90 * MIN, { leadId: 'LEAD2' });
      w.seedEnvelope('ENVUPLOAD1', 5000, NOW - 90 * MIN, { kind: undefined, estimateId: undefined, pricedSnapshot: undefined, title: 'Insurance scope contract' });
      w.seedEnvelope('ENVREVISED', 13000, Date.now() + 5 * MIN);
      w.seedLink('CHANGEORDER1', 1, NOW - 90 * MIN, { docType: 'change_order', docId: 'co1', priceSnapshot: null });
      w.seedLink('COMPLETION01', 1, NOW - 90 * MIN, { docType: 'certificate_of_completion', docId: 'coc1', priceSnapshot: null });
      w.seedLink('OTHERLEAD001', 5000, NOW - 90 * MIN, { leadId: 'LEAD2' });
      return w;
    };
    const untouched = (w, label) => {
      for (const [id, what] of [['ENVOTHERJOB', 'an envelope for another estimate (a second job, an add-on)'], ['ENVOTHERLEAD', 'another customer\'s envelope'], ['ENVUPLOAD1', 'an uploaded PDF'], ['ENVREVISED', 'a revision sent after this signature']]) {
        ok(label + ': ' + what + ' stays open', w.env(id).status === 'sent' && liveTokens(w, id) === 1 && w.env(id).remindNextAt > 0, w.env(id).status);
      }
      for (const [id, what] of [['CHANGEORDER1', 'a change order'], ['COMPLETION01', 'a completion certificate'], ['OTHERLEAD001', 'another customer\'s contract link']]) {
        ok(label + ': ' + what + ' stays open', w.link(id).status === 'pending', w.link(id).status);
      }
    };
    const a = mk(); a.seedLink('LINKNEW00001', 12000, NOW - 30 * MIN);
    a.seedEnvelope('ENVOLD01', 10000, NOW - 90 * MIN);
    const ra = await a.signLink('LINKNEW00001');
    ok('(control) the same estimate\'s older envelope IS retired', ra.statusCode === 200 && a.env('ENVOLD01').status === 'voided', a.env('ENVOLD01').status);
    untouched(a, 'contract link signed');
    const b = mk(); b.seedLink('OTHERJOBLINK', 5000, NOW - 90 * MIN, { priceSnapshot: { estimateId: 'EST2', fields: snapAt(5000), totalCents: 500000, mintedAtMs: NOW - 90 * MIN } });
    const e = await b.sendEnvelope();
    const rb = await b.signEnvelope(e.token);
    ok('(the envelope signs)', rb.statusCode === 200, JSON.stringify(rb.body));
    untouched(b, 'envelope sent and signed');
    ok('envelope sent and signed: a contract link for another estimate stays open', b.link('OTHERJOBLINK').status === 'pending', b.link('OTHERJOBLINK').status);
  }

  console.log('\n5. a contract one of two owners already signed is not cancelled by a signature elsewhere');
  {
    const w = world(null, estAt(10000));
    const two = await w.sendEnvelope([{ name: 'Pat Smith', email: 'pat@example.test' }, { name: 'Sam Smith', email: 'sam@example.test' }]);
    await w.signEnvelope(two.token);
    const second = w.db._all('esign_tokens').find((t) => t.envelopeId === two.id && t.status === 'pending');
    await nap();
    w.price(12000); w.seedLink('LINKNEW00001', 12000, Date.now()); await nap();
    const r = await w.signLink('LINKNEW00001');
    ok('it stays open for the second owner', r.statusCode === 200 && w.env(two.id).status !== 'voided' && liveTokens(w, two.id) === 1, w.env(two.id).status);
    w.mails.length = 0;
    await w.sweep(NOW + 5 * 86_400_000);
    ok('its reminders stop', w.mails.length === 0 && w.env(two.id).remindNextAt === undefined, String(w.mails.length));
    ok('the rep is told to void it or let it finish', w.db._all('notifications').some((n) => n.userId === U && /still open with 1 of 2 signatures/.test(n.message || '')));
    const s2 = await w.signEnvelope(second._id);
    ok('the second owner can’t sign the old price any more, and the newer signed price stands', s2.statusCode === 409 && s2.body.reason === 'changed' && cents(w) === 1200000, s2.statusCode + ' ' + cents(w));
  }

  console.log('\n5b. the estimate changed while the e-sign contract was out (2026-12-31)');
  {
    const w = world(), told = (re) => w.db._all('notifications').filter((n) => n.userId === U && re.test(n.message || '')).length;
    const e = await w.sendEnvelope(); await nap(); w.price(10100);
    const seen = await w.openEnvelope(e.token);
    ok('the page does not show the old price: it says the copy is out of date', seen.statusCode === 409 && seen.body.reason === 'changed' && /out of date/.test(seen.body.error) && !seen.body.pdf, JSON.stringify(seen.body).slice(0, 200));
    const s = await w.signEnvelope(e.token);
    ok('... and a page that was already open can’t sign it', s.statusCode === 409 && s.body.reason === 'changed' && !cents(w) && w.env(e.id).status !== 'completed' && liveTokens(w, e.id) === 1, JSON.stringify(s.body));
    ok('... the rep hears it once', told(/Send a new one/) === 1, String(told(/Send a new one/)));
    let again = ''; try { await w.resend(e.id); } catch (x) { again = x.message; }
    ok('... sending the same contract again is refused, with what to do', /out of date/.test(again) && /Nothing was sent/.test(again), again);
    w.mails.length = 0;
    w.db._store.set('esign_envelopes/' + e.id, Object.assign({}, w.env(e.id), { reminders: { enabled: true, count: 0 }, remindNextAt: Date.now() }));
    await w.sweep(Date.now() + MIN); await w.sweep(Date.now() + 5 * MIN);
    ok('... and no reminder asks for a signature on it; the rep is told', w.mails.length === 0 && told(/reminders have stopped/) === 1, w.mails.length + ' ' + told(/reminders have stopped/));
    w.price(10000);
    const back = await w.openEnvelope(e.token);
    ok('put back to what was sent, it opens again', back.statusCode === 200, JSON.stringify(back.body).slice(0, 200));
  }

  console.log('\n6. retiring never overwrites, fails or undoes a signature');
  {
    // Every signer has signed and the PDF is still being built: leave it.
    const w = world(null, estAt(12000));
    w.seedEnvelope('ENVBUSY1', 10000, NOW - 90 * MIN, { signers: [{ id: 'signer', name: 'Pat Smith', email: 'pat@example.test', order: 0, status: 'signed', signedAt: NOW }] });
    w.seedLink('LINKNEW00001', 12000, NOW - 30 * MIN);
    await w.signLink('LINKNEW00001');
    ok('an envelope that is fully signed but not finished is left alone', w.env('ENVBUSY1').status === 'sent', w.env('ENVBUSY1').status);
  }
  {
    // The homeowner's submit commits between our read of the open links and our write.
    const w = world(null, estAt(12000));
    const e = await w.sendEnvelope();
    w.seedLink('LINKRACE0001', 10000, NOW - 90 * MIN);
    const tx = w.db.runTransaction; let hit = false;
    w.db.runTransaction = (fn) => tx((t) => fn(Object.assign({}, t, { get: (r) => {
      if (r.path === 'doc_sign_tokens/LINKRACE0001') { hit = true; w.db._store.set(r.path, Object.assign({}, w.db._get(r.path), { status: 'signed' })); }
      return t.get(r);
    } })));
    const r = await w.signEnvelope(e.token);
    ok('a link signed in the meantime keeps its signature', r.statusCode === 200 && hit && w.link('LINKRACE0001').status === 'signed', 'hit=' + hit + ' ' + w.link('LINKRACE0001').status);
  }
  {
    const w = world(null, estAt(12000));
    w.seedEnvelope('ENVOLD01', 10000, NOW - 90 * MIN);
    w.seedLink('LINKNEW00001', 12000, NOW - 30 * MIN);
    const col = w.db.collection;
    let reads = 0;   // the signature itself reads them first (signed-work.js, 2026-12-30); the retire comes after
    w.db.collection = (c) => { if (c === 'esign_envelopes' && ++reads > 1) throw new Error('unavailable'); return col(c); };
    const r = await w.signLink('LINKNEW00001');
    ok('a failure to retire does not fail the signature', r.statusCode === 200 && r.body.ok === true && w.link('LINKNEW00001').status === 'signed' && cents(w) === 1200000, JSON.stringify(r.body));
    ok('... and it is logged', w.logs().some((l) => l[0] === 'warn' && /could not retire an older envelope/.test(l[1])));
  }

  console.log('\n7. a contract link revoked by the rep says so');
  {
    const w = world();
    w.seedLink('LINKREVOKED1', 10000, NOW - MIN, { status: 'revoked' });
    const seen = await w.openLink('LINKREVOKED1');
    ok('on load', seen.statusCode === 410 && seen.body.reason === 'revoked' && /cancelled by your rep/.test(seen.body.error), JSON.stringify(seen.body));
    const s = await w.signLink('LINKREVOKED1');
    ok('on submit', s.statusCode === 410 && s.body.reason === 'revoked' && /cancelled by your rep/.test(s.body.error), JSON.stringify(s.body));
  }

  console.log(`\n  ${passed} passed, ${failed} failed`);
  if (failed) { console.log('\n  failures:'); fails.forEach((f) => console.log('    - ' + f)); process.exit(1); }
})().catch((e) => { console.error('\nFATAL', (e && e.stack) || e); process.exit(1); });

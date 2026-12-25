/**
 * tests/repeat-request-attach-alias-2026-12-16.test.js
 *
 * Repo sweep 2026-12-16, lead-intake INV-1. Since #3484 (2026-12-15) the
 * bridge attaches a repeat customer's web request (same phone, email or
 * address plus name as a card already in the CRM) to that card and makes no
 * card of its own. Everything that follows a web request keyed on the card
 * the bridge would have made, leads/<collection>__<publicId>, so for an
 * attached request it wrote against a card that never exists:
 *
 *   - the thank-you answers (updatePublicLeadIntake) told the homeowner
 *     "Saved" but stayed on the public doc (crmIntakePending),
 *   - uploaded photos got a leadId no rep's gallery ever queries,
 *   - the estimate finish never reached the card (the "has not finished it
 *     yet, no message was sent" note stayed for good) and the
 *     leadBridgeEstimateUpdate trigger threw "no CRM card yet" on every event,
 *   - the new-lead push opened ?leadId=<a card that does not exist>.
 *
 * Fix: the bridge records where the request went (attachedLeadId on the
 * public doc) and each of those consumers resolves its target card through
 * it (functions/lead-bridge-alias.js), falling back to the bridge id.
 *
 *   A. the bridge: an attach records the alias; a new card does not; a
 *      redelivery changes nothing; a photo that beat the bridge is left as it
 *      is (its leadId still agrees with its Storage path); a failed alias write
 *      retries the trigger instead of making a second card
 *   A3. a request that already has its own card is never attached to another
 *      customer on a redelivery (that would orphan the own card)
 *   B. thank-you answers land on the matched card (also when the bridge is
 *      still working on the first read); on an attached card they are notes
 *      only, never its scheduling choice, email or referral code
 *   B2. the notes are appended in a transaction: a rep's edit made between the
 *      read and the write is kept (the fake aborts and re-runs a transaction
 *      whose read doc was written to meanwhile, as Firestore does)
 *   C. photo upload: the photo points at the matched card, and its leadId
 *      agrees with its Storage path (photoObjectUid, the provenance guard)
 *   C2. a photo that beats the bridge waits for it and follows the alias
 *   D. estimate finish: syncCardFromUpdate and the update trigger land the
 *      finish on the matched card; the trigger stops throwing
 *   D3. several open estimates on one card finish one at a time (each
 *      attached request's started line carries its request id)
 *   D2. a repeat customer's step-1 edits on the website do not rewrite the
 *      customer's card (name, address, phone, location, consent, last name):
 *      the finish and the fill-only email still land
 *   D4. the matched customer's card is deleted (no retry loop) or merged into
 *      another (the writers follow it one hop)
 *   D5. a merge pointer is followed only into the same company: `mergedInto` is
 *      writable by the card's own rep, so a pointer at another company's card
 *      (or at no card) must not aim the public writers there
 *   D6. ...and only when the keeper lists the card in `mergedLeadIds`, which a
 *      real merge writes (customer-merge.js) and a rep cannot write on a
 *      colleague's card: a same-company forged pointer is no merge
 *   E. the new-lead push deep link opens the matched card; E2. it waits for
 *      the bridge when it gets there first
 *   F. controls: a request that got its own card behaves exactly as before
 *   G. the resolver: junk aliases and failed reads fall back to the bridge id;
 *      G2. the settled resolver waits only while the bridge is still racing
 *
 * OPEN OWNER DECISION, pinned here so it is not lost (details in
 * functions/lead-bridge-alias.js): anyone who knows a customer's phone or
 * email can submit a web request that is attached to that customer's card, and
 * with its photo grant add up to 10 photos per request to that customer's
 * gallery, plus appended notes. The attach itself (attachPatch, on main since
 * #3484) also fills a blank email, phone, alternate phone and address on the
 * card from the request. After the attach, the tests above pin what a visitor
 * can NOT do through the alias paths (change the name, address, phone, map
 * point or consent, set a last name, the scheduling choice or a referral
 * code); they do not pin the photo and note appends, which await Jo's call
 * (accept, hold the photos as unreviewed, or cap per customer). The photo is
 * filed under the tenant owner's userId, so a sales_rep who owns the matched
 * card does not see it in their own gallery (owner, admin and manager do); that
 * is part of the same open question and is not pinned either.
 *
 * Drives the real modules with firebase stubbed at the module loader and an
 * in-memory Firestore. Synthetic data only (555-01xx, example.test).
 *
 * Needs functions/node_modules. Run: node tests/repeat-request-attach-alias-2026-12-16.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const F = (rel) => path.join(ROOT, 'functions', rel);

const OWNER = 'owner-uid-test';
process.env.NBD_OWNER_UID = OWNER;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

// ── in-memory Firestore with the sentinels the code uses ────────────────
const TS = { __ts: true };
const DEL = { __del: true };
const FieldValue = {
  serverTimestamp: () => TS,
  delete: () => DEL,
  increment: (n) => ({ __inc: n }),
  arrayUnion: (...xs) => ({ __au: xs }),
};
function makeDb() {
  const store = new Map();
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const apply = (prev, patch) => {
    const out = Object.assign({}, prev || {});
    for (const [k, v] of Object.entries(patch || {})) {
      if (v === DEL) delete out[k];
      else if (v === TS) out[k] = { atMs: Date.now() };
      else if (v && typeof v === 'object' && v.__inc !== undefined) out[k] = (Number(out[k]) || 0) + v.__inc;
      else if (v && typeof v === 'object' && v.__au) out[k] = (Array.isArray(out[k]) ? out[k] : []).concat(v.__au);
      else out[k] = v;
    }
    return clone(out);
  };
  let seq = 0;
  // Per-path write counter: what a transaction compares at commit, the way Firestore
  // aborts and re-runs a transaction whose reads were written to meanwhile.
  const versions = new Map();
  const bump = (p) => versions.set(p, (versions.get(p) || 0) + 1);
  function ref(p) {
    return {
      path: p, id: p.split('/').pop(),
      async get() {
        const d = store.get(p);
        const snap = { exists: d !== undefined, id: p.split('/').pop(), data: () => clone(d), ref: ref(p), _v: versions.get(p) || 0 };
        // Test hook: a write that lands after the read, before whatever the caller does next.
        if (db.afterGet) await db.afterGet(p);
        return snap;
      },
      async set(d, o) { store.set(p, o && o.merge ? apply(store.get(p), d) : apply({}, d)); bump(p); },
      async update(d) { if (!store.has(p)) { const e = new Error('NOT_FOUND ' + p); e.code = 5; throw e; } store.set(p, apply(store.get(p), d)); bump(p); },
      async create(d) { if (store.has(p)) { const e = new Error('already exists'); e.code = 6; throw e; } store.set(p, apply({}, d)); bump(p); },
      collection: (c) => col(p + '/' + c),
    };
  }
  function query(c, filters, lim) {
    const q = {
      where(f, op, v) { return query(c, filters.concat([[f, v]]), lim); },
      select() { return q; },
      limit(n) { return query(c, filters, n); },
      async get() {
        const docs = [];
        for (const [k, v] of store) {
          if (!k.startsWith(c + '/') || k.split('/').length !== c.split('/').length + 1) continue;
          if (filters.every(([f, val]) => v[f] === val)) docs.push({ id: k.split('/').pop(), data: () => clone(v), ref: ref(k) });
        }
        const out = lim ? docs.slice(0, lim) : docs;
        return { docs: out, empty: !out.length, size: out.length };
      },
    };
    return q;
  }
  function col(c) {
    return Object.assign(query(c, [], 0), {
      doc: (id) => ref(c + '/' + id),
      async add(d) { const id = 'auto' + (++seq); store.set(c + '/' + id, apply({}, d)); return { id }; },
    });
  }
  const db = {
    store, collection: col,
    batch() {
      const ops = [];
      return { set: (r, d, o) => { ops.push(() => r.set(d, o)); }, update: (r, d) => { ops.push(() => r.update(d)); }, async commit() { for (const f of ops) await f(); } };
    },
    // Optimistic like Firestore: writes are held until the function returns, and when a doc it
    // read was written to since (a rep's edit), they are dropped and the function runs again.
    async runTransaction(fn) {
      for (let attempt = 1; attempt <= 5; attempt++) {
        const reads = new Map();
        const writes = [];
        const out = await fn({
          get: async (r) => { const snap = await r.get(); if (r.path !== undefined) reads.set(r.path, snap._v); return snap; },
          update: (r, d) => { writes.push(() => r.update(d)); },
          set: (r, d, o) => { writes.push(() => r.set(d, o)); },
          create: (r, d) => { writes.push(() => r.create(d)); },
        });
        if ([...reads].some(([path, v]) => (versions.get(path) || 0) !== v)) continue;
        for (const w of writes) await w();
        return out;
      }
      throw new Error('ABORTED: too much contention');
    },
  };
  return db;
}

// ── module loader stubs ───────────────────────────────────────────────────
let _db = null;
const logs = [];
const logger = { info: (m, x) => logs.push(['info', m, x]), warn: (m, x) => logs.push(['warn', m, x]), error: (m, x) => logs.push(['error', m, x]), debug() {} };
const pushes = [];
const saved = [];
const stubs = {
  'firebase-functions/v2/firestore': { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn },
  'firebase-functions/v2/https': { onRequest: (o, fn) => fn, onCall: (o, fn) => fn, HttpsError: class extends Error {} },
  'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => 'test-' + name }) },
  'firebase-functions/v2': { logger },
  'firebase-admin/firestore': { getFirestore: () => _db, FieldValue },
  'firebase-admin/storage': {
    getStorage: () => ({ bucket: () => ({ file: (p) => ({ async save() { saved.push(p); }, async getSignedUrl() { return ['https://files.example.test/' + p]; } }) }) }),
  },
  './integrations/upstash-ratelimit': { enforceRateLimit: async () => ({}), clientIp: () => '198.51.100.7' },
  './rate-limit': { enforceRateLimit: async () => ({}), rateLimitIpKey: (x) => x },
  './photo-reencode': { reencodePhoto: async (b) => b },
  './messaging-controls': require('./lib/messaging-controls-stub'),
  './sms-send-window': Object.assign({}, require(F('sms-send-window.js')), { withinRecipientWindow: () => true }),
  './push-functions': { sendCustomNotification: async (uid, title, body, data) => { pushes.push({ uid, title, body, data }); return { sent: 1 }; } },
  resend: { Resend: function () { this.emails = { send: async () => ({ data: { id: 're_1' }, error: null }) }; } },
  twilio: () => ({ messages: { create: async () => ({ sid: 'SM1' }) } }),
};
const realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return realLoad.apply(this, arguments);
};

const BR = require(F('lead-bridge.js'));
const L = require(F('lead-bridge-logic.js'));
const PLP = require(F('public-lead-photos.js'));
const EF = require(F('estimate-funnel.js'));
const TRIG = require(F('estimate-funnel-triggers.js'));
const LA = require(F('lead-alert.js'));
const ALIAS = require(F('lead-bridge-alias.js'));
const { photoObjectUid } = require(F('lead-artifact-paths.js'));

const bridgeId = (coll, id) => L.bridgeDocId(coll, id);
const noWait = async () => {};
// A public doc as Firestore stores its creation stamp (a Timestamp is {seconds, nanoseconds}).
const justNow = () => ({ seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 });

// A customer already in the CRM (invented), and requests that match or miss her.
const EXISTING = {
  companyId: OWNER, userId: OWNER, firstName: 'Pat', lastName: 'Doe',
  phone: '5135550101', phoneDigits: '5135550101', address: '123 Russell St, Mason, OH 45040',
  stage: 'new', notes: 'Called about gutters', source: 'Phone call',
};
const REPEAT = { firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101', address: '123 Russell St, Mason, OH 45040', source: '/estimate', estimateStage: 'started', service: 'Roof Replacement', wantsFollowUp: true };
const STRANGER = { firstName: 'Lee', phone: '(513) 555-0177', address: '9 Elm Ct, Mason, OH 45040', source: '/estimate', estimateStage: 'started', service: 'Roof Repair', wantsFollowUp: true };

function world() {
  const db = makeDb();
  _db = db;
  db.store.set('leads/existing1', JSON.parse(JSON.stringify(EXISTING)));
  return db;
}
// The homeowner's browser creates the public doc; the create trigger runs the bridge.
async function submit(db, collection, id, data) {
  db.store.set(collection + '/' + id, JSON.parse(JSON.stringify(data)));
  const pub = () => db.store.get(collection + '/' + id);
  const trigger = { estimate_leads: BR.leadBridgeEstimate, inspect_leads: BR.leadBridgeInspect, contact_leads: BR.leadBridgeContact }[collection];
  await trigger({ data: { data: () => pub(), ref: { get: async () => ({ exists: true, data: () => pub() }) } }, params: { leadId: id } });
}
const mint = (db, collection, id) => PLP._internal.mintPhotoGrant(db, { collection, publicId: id, companyId: null });
const existing = (db) => db.store.get('leads/existing1');
const pubDoc = (db, collection, id) => db.store.get(collection + '/' + id);

function photoReq(token) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } };
  return { req: { method: 'POST', headers: {}, body: { token, dataUrl: 'data:image/jpeg;base64,AAAA', caption: 'Front slope' } }, res };
}
const photos = (db) => [...db.store.entries()].filter(([k]) => k.startsWith('photos/')).map(([, v]) => v);

(async () => {
  // ════════════════════════════════════════════════════════════════════
  console.log('\nA. the bridge records where an attached request went');
  {
    const db = world();
    // A photo that beat the bridge by a moment: written against the bridge id,
    // under the bridge id's Storage folder (what uploadPublicLeadPhoto does).
    const earlyPath = 'homeowner-uploads/' + OWNER + '/' + bridgeId('estimate_leads', 'est1') + '/web-1-1.jpg';
    db.store.set('photos/early', { leadId: bridgeId('estimate_leads', 'est1'), userId: OWNER, companyId: OWNER, source: 'web_form', path: earlyPath });
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    ok('control: no card is made for the attached request', !db.store.has('leads/' + bridgeId('estimate_leads', 'est1')));
    ok('control: the request is added to the existing customer', /Repeat Website — Instant Estimate request/.test(existing(db).notes) && existing(db).notes.indexOf(L.STARTED_ESTIMATE_NOTE) !== -1, existing(db).notes);
    ok('the public doc records the card it was attached to', pubDoc(db, 'estimate_leads', 'est1').attachedLeadId === 'existing1', pubDoc(db, 'estimate_leads', 'est1'));
    // Not re-pointed: leadId alone would no longer match the path segment that
    // photoObjectUid requires (the 2026-10-06 provenance guard), and social
    // studio, reel studio, invoice plates and the export signer would refuse it.
    const early = db.store.get('photos/early');
    ok('a photo that beat the bridge keeps its leadId, so it still agrees with its Storage path', early.leadId === bridgeId('estimate_leads', 'est1') && photoObjectUid(early.path, early) === OWNER, { early, uid: photoObjectUid(early.path, early) });
    const notesBefore = existing(db).notes;
    await submit(db, 'estimate_leads', 'est1', pubDoc(db, 'estimate_leads', 'est1'));
    ok('a redelivered trigger changes nothing (no second note, same alias)', existing(db).notes === notesBefore && pubDoc(db, 'estimate_leads', 'est1').attachedLeadId === 'existing1');

    await submit(db, 'estimate_leads', 'est2', STRANGER);
    ok('control: a request that matches nobody still gets its own card', db.store.has('leads/' + bridgeId('estimate_leads', 'est2')));
    ok('…and no alias is written for it', pubDoc(db, 'estimate_leads', 'est2').attachedLeadId === undefined, pubDoc(db, 'estimate_leads', 'est2'));
  }

  console.log('\nA2. a failed alias write retries the trigger; nothing else breaks it');
  {
    const db = world();
    const realCollection = db.collection;
    let failAlias = true;
    db.collection = (c) => {
      const col = realCollection(c);
      if (c !== 'estimate_leads') return col;
      const realDoc = col.doc;
      col.doc = (id) => {
        const r = realDoc(id);
        const realUpdate = r.update;
        r.update = async (d) => {
          if (failAlias && 'attachedLeadId' in d) { const e = new Error('unavailable'); e.code = 14; throw e; }
          return realUpdate(d);
        };
        return r;
      };
      return col;
    };
    let threw = null;
    try { await submit(db, 'estimate_leads', 'est1', REPEAT); } catch (e) { threw = e; }
    ok('a failed alias write makes the trigger throw, so it is redelivered', !!threw && /unavailable/.test(threw.message), threw && threw.message);
    ok('…and the attach is not undone by a second card', !db.store.has('leads/' + bridgeId('estimate_leads', 'est1')));
    failAlias = false;
    await submit(db, 'estimate_leads', 'est1', pubDoc(db, 'estimate_leads', 'est1'));
    ok('the redelivery records the alias without repeating the note', pubDoc(db, 'estimate_leads', 'est1').attachedLeadId === 'existing1' && existing(db).notes.split('Repeat Website').length === 2, existing(db).notes);
  }
  {
    // The public doc was deleted before the bridge got to it: nothing to record, nothing to retry.
    const db = world();
    const gone = JSON.parse(JSON.stringify(REPEAT));
    let threw = null;
    try { await BR.leadBridgeEstimate({ data: { data: () => gone, ref: { get: async () => ({ exists: false }) } }, params: { leadId: 'gone1' } }); } catch (e) { threw = e; }
    ok('a request deleted before the bridge ran does not throw, and no public doc is invented', threw === null && !db.store.has('estimate_leads/gone1'), threw && threw.message);
  }

  console.log('\nA3. a request that already has its own card is not attached to another customer on a redelivery');
  {
    // The first delivery made the request's own card (create(), then say the create event is
    // delivered again, e.g. a timeout after the create). A rep has typed a customer with the same
    // phone in since: attaching now would leave the own card orphaned (the thank-you answers, photos
    // and the finish would follow the alias to the other customer).
    const db = world();
    await submit(db, 'estimate_leads', 'est2', STRANGER);
    const cid = bridgeId('estimate_leads', 'est2');
    db.store.set('leads/existing2', { companyId: OWNER, userId: OWNER, firstName: 'Lee', phone: '5135550177', phoneDigits: '5135550177', address: '9 Elm Ct, Mason, OH 45040', stage: 'new', notes: 'Typed in by a rep', source: 'Phone call' });
    const own0 = JSON.stringify(db.store.get('leads/' + cid));
    let threw = null;
    try { await submit(db, 'estimate_leads', 'est2', pubDoc(db, 'estimate_leads', 'est2')); } catch (e) { threw = e; }
    ok('the redelivery does not throw', threw === null, threw && threw.message);
    ok('no alias is recorded: the request keeps its own card', pubDoc(db, 'estimate_leads', 'est2').attachedLeadId === undefined, pubDoc(db, 'estimate_leads', 'est2'));
    ok('the other customer is not touched', db.store.get('leads/existing2').notes === 'Typed in by a rep' && db.store.get('leads/existing2').externalLeadIds === undefined, db.store.get('leads/existing2'));
    ok('the request\'s own card is as it was', JSON.stringify(db.store.get('leads/' + cid)) === own0);
    const token = await mint(db, 'estimate_leads', 'est2');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('the thank-you answers still go to the own card', out.json.crm === true && /Evening/.test(db.store.get('leads/' + cid).notes) && db.store.get('leads/existing2').notes === 'Typed in by a rep', out);
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nB. thank-you answers (updatePublicLeadIntake) land on the matched card');
  {
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const token = await mint(db, 'estimate_leads', 'est1');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening', insuranceClaim: 'yes', howHeard: 'Neighbor' }, { wait: noWait });
    ok('the homeowner is told it reached the CRM', out.status === 200 && out.json.crm === true, out);
    ok('the answers are on the existing customer\'s card', /Added on the thank-you screen/.test(existing(db).notes) && /Evening/.test(existing(db).notes), existing(db).notes);
    ok('the earlier notes are kept', /Called about gutters/.test(existing(db).notes) && /Repeat Website — Instant Estimate request/.test(existing(db).notes));
    ok('nothing is parked as "pending" on the public doc', pubDoc(db, 'estimate_leads', 'est1').crmIntakePending === undefined, pubDoc(db, 'estimate_leads', 'est1'));
    ok('no phantom card is made', !db.store.has('leads/' + bridgeId('estimate_leads', 'est1')));
    ok('the public doc still carries the answers', pubDoc(db, 'estimate_leads', 'est1').bestTime === 'Evening');
  }
  {
    // The homeowner reaches the thank-you screen before the bridge has run:
    // the first read finds nothing, the bridge lands during the wait.
    const db = world();
    db.store.set('estimate_leads/est1', JSON.parse(JSON.stringify(REPEAT)));
    const token = await mint(db, 'estimate_leads', 'est1');
    let waits = 0;
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Morning' }, {
      wait: async () => { waits++; await submit(db, 'estimate_leads', 'est1', pubDoc(db, 'estimate_leads', 'est1')); },
    });
    ok('the bridge landing mid-wait is picked up on the next read', out.json.crm === true && waits === 1 && /Morning/.test(existing(db).notes), { out, waits });
  }
  {
    // Fill-only fields on the matched card are never overwritten.
    const db = world();
    db.store.get('leads/existing1').email = 'pat@example.test';
    db.store.get('leads/existing1').redeemReferralCode = 'KEEP-1';
    await submit(db, 'inspect_leads', 'ins1', Object.assign({}, REPEAT, { source: '/inspect', estimateStage: undefined }));
    const token = await mint(db, 'inspect_leads', 'ins1');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, story: 'Leak over the porch', email: 'other@example.test', referralCode: 'NEW-2' }, { wait: noWait });
    ok('an inspect request attached to the card takes the story and keeps the email and code already there', out.json.crm === true && /Leak over the porch/.test(existing(db).notes) && existing(db).email === 'pat@example.test' && existing(db).redeemReferralCode === 'KEEP-1', { out, card: existing(db) });
  }
  {
    // The attach itself carries no scheduling choice, email or referral code, so an anonymous
    // visitor (anyone who knows the customer's phone) must not add them to the customer's card:
    // a code on the card would pay its owner a bonus on every job the customer closes.
    // The answers still reach the card, in its notes, for a rep to apply by hand.
    const db = world();
    Object.assign(db.store.get('leads/existing1'), { schedulingPreference: 'calendar' });
    await submit(db, 'inspect_leads', 'ins1', Object.assign({}, REPEAT, { source: '/inspect', estimateStage: undefined }));
    const token = await mint(db, 'inspect_leads', 'ins1');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, scheduling: 'contact_me', story: 'Leak over the porch', email: 'visitor@example.test', referralCode: 'FRIEND-123' }, { wait: noWait });
    const card = existing(db);
    ok('an attached request with a blank card: the thank-you answers reach the card', out.json.crm === true && /Added on the thank-you screen/.test(card.notes) && /Leak over the porch/.test(card.notes), { out, notes: card.notes });
    ok('…as notes only: the email and referral code typed there are listed for a rep, not applied', /Email: visitor@example\.test/.test(card.notes) && /Referral code: FRIEND-123/.test(card.notes) && card.email === undefined && card.redeemReferralCode === undefined, card);
    ok('…and the customer\'s scheduling choice is not overwritten', card.schedulingPreference === 'calendar' && /asked to be contacted/.test(card.notes), card);
    ok('…while the public doc keeps all of it', pubDoc(db, 'inspect_leads', 'ins1').referralCode === 'FRIEND-123' && pubDoc(db, 'inspect_leads', 'ins1').scheduling === 'contact_me', pubDoc(db, 'inspect_leads', 'ins1'));
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nB2. a rep\'s edit between the read and the write of the thank-you notes is kept');
  {
    // The target is a live customer card a rep may be editing: the notes are read, a block is
    // appended and the whole string written back, so the write has to be a transaction (as
    // estimate-funnel.js patchCard) or an edit made in between is overwritten. The fake aborts
    // and re-runs a transaction whose read doc was written to meanwhile, as Firestore does.
    const REP_EDIT = 'Rep added: roof is 22 years old, gate code 4455';
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const token = await mint(db, 'estimate_leads', 'est1');
    // The card is read twice before anything is written: once when the alias is resolved (the merge
    // check), once by the intake handler. The rep's edit lands right after the second read.
    let reads = 0, fired = false;
    db.afterGet = async (path) => {
      if (path !== 'leads/existing1' || fired) return;
      if (++reads === 2) { fired = true; await db.collection('leads').doc('existing1').update({ notes: existing(db).notes + '\n' + REP_EDIT }); }
    };
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    db.afterGet = null;
    ok('control: the rep\'s edit really did land between the handler\'s read and its write', fired === true, { reads });
    ok('the answers still reach the card', out.status === 200 && out.json.crm === true && /Added on the thank-you screen/.test(existing(db).notes) && /Evening/.test(existing(db).notes), { out, notes: existing(db).notes });
    ok('the rep\'s edit is not overwritten', existing(db).notes.indexOf(REP_EDIT) !== -1, existing(db).notes);
    ok('…nor is anything that was there before, and the answers are added once', existing(db).notes.indexOf('Called about gutters') === 0 && existing(db).notes.split('Added on the thank-you screen').length === 2, existing(db).notes);
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nC. photo upload points at the matched card');
  {
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const token = await mint(db, 'estimate_leads', 'est1');
    const { req, res } = photoReq(token);
    saved.length = 0;
    await PLP.uploadPublicLeadPhoto(req, res);
    const ps = photos(db);
    ok('the upload is accepted', res.code === 200 && res.body && res.body.success === true, { code: res.code, body: res.body });
    ok('the photos doc carries the matched card\'s id, so the rep\'s gallery shows it', ps.length === 1 && ps[0].leadId === 'existing1', ps);
    ok('the file is stored under the matched card', saved.length === 1 && saved[0].indexOf('homeowner-uploads/' + OWNER + '/existing1/') === 0, saved);
    // The provenance guard every server reader of a photo runs (social studio, invoice plates, the export signer).
    ok('the photo\'s leadId agrees with its Storage path, so those readers accept it', ps.length === 1 && photoObjectUid(saved[0], ps[0]) === OWNER, { path: saved[0], leadId: ps[0] && ps[0].leadId });
  }

  console.log('\nC2. a photo that beats the bridge waits for it, then follows the alias');
  {
    // The bridge has not run when the first photo arrives (no card, no alias): a photo filed under the
    // bridge id now would belong to a card that never exists if the bridge then attaches the request.
    // Real timers: the photo waits CRM_LEAD_WAIT_MS (2.5 s) once, the bridge lands 0.3 s in.
    const db = world();
    db.store.set('estimate_leads/est1', Object.assign(JSON.parse(JSON.stringify(REPEAT)), { createdAt: justNow() }));
    const token = await mint(db, 'estimate_leads', 'est1');
    const { req, res } = photoReq(token);
    saved.length = 0;
    const bridgeLands = new Promise((r) => setTimeout(() => submit(db, 'estimate_leads', 'est1', pubDoc(db, 'estimate_leads', 'est1')).then(r, r), 300));
    await PLP.uploadPublicLeadPhoto(req, res);
    await bridgeLands;
    const ps = photos(db);
    ok('the early photo is accepted', res.code === 200 && res.body && res.body.success === true, { code: res.code, body: res.body });
    ok('…and filed on the customer\'s card the bridge attached the request to', ps.length === 1 && ps[0].leadId === 'existing1' && saved[0].indexOf('homeowner-uploads/' + OWNER + '/existing1/') === 0, { ps, saved });
    ok('…with a leadId that agrees with its Storage path', ps.length === 1 && photoObjectUid(saved[0], ps[0]) === OWNER, { path: saved[0], leadId: ps[0] && ps[0].leadId });
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nD. estimate finish reaches the matched card; the update trigger stops throwing');
  const finishAfter = (b) => Object.assign({}, b, { estimateStage: 'completed', ballparkMin: 12000, ballparkMax: 18000, timeline: 'asap' });
  {
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    const r = await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    ok('syncCardFromUpdate finds the card', r === 'synced', r);
    const n = existing(db).notes;
    ok('the "has not finished it yet" note is gone', n.indexOf(L.STARTED_ESTIMATE_NOTE) === -1, n);
    ok('the finished-estimate lines are on the card', /Finished the estimate on the website\./.test(n) && /Instant Estimate — Roof Replacement · timeline: asap/.test(n), n);
    ok('the card is marked completed', existing(db).estimateStage === 'completed');
    ok('the earlier notes are kept', /Called about gutters/.test(n));
    const n1 = existing(db).notes;
    const again = await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    ok('running it again (inline write, then the trigger) changes nothing', again === 'synced' && existing(db).notes === n1);
  }
  {
    // The finish event is handled before the bridge has attached the request:
    // the first read finds neither card nor alias, the bridge lands during the wait.
    const db = world();
    db.store.set('estimate_leads/est1', JSON.parse(JSON.stringify(REPEAT)));
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    let waits = 0;
    const r = await EF.syncCardFromUpdate(db, 'est1', before, after, {
      FieldValue,
      wait: async () => { waits++; await submit(db, 'estimate_leads', 'est1', before); },
    });
    ok('an alias that lands during the retry wait is picked up', r === 'synced' && waits === 1 && /Finished the estimate on the website\./.test(existing(db).notes), { r, waits });
  }
  {
    // The trigger itself, driven the way Firestore does.
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    const snap = (d) => ({ data: () => d });
    let threw = null;
    try { await TRIG.leadBridgeEstimateUpdate({ params: { leadId: 'est1' }, data: { before: snap(before), after: snap(after) } }); } catch (e) { threw = e; }
    ok('leadBridgeEstimateUpdate does not throw "no CRM card yet" for an attached request', threw === null, threw && threw.message);
    ok('…and the finish is on the matched card', /Finished the estimate on the website\./.test(existing(db).notes));
  }
  {
    // The matched customer already finished an estimate of her own once.
    const db = world();
    Object.assign(db.store.get('leads/existing1'), { estimateStage: 'completed', notes: 'Finished the estimate on the website.\nInstant Estimate — Gutters' });
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    const n = existing(db).notes;
    ok('a card that finished an earlier estimate still gets this request\'s finish and loses its started note', n.indexOf(L.STARTED_ESTIMATE_NOTE) === -1 && /Instant Estimate — Roof Replacement/.test(n) && /Instant Estimate — Gutters/.test(n), n);
  }
  {
    // Control: with no card and no alias the trigger still retries (throws).
    const db = world();
    db.store.set('estimate_leads/lost1', JSON.parse(JSON.stringify(STRANGER)));
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'lost1'));
    const after = finishAfter(before);
    let threw = null;
    try { await TRIG.leadBridgeEstimateUpdate({ params: { leadId: 'lost1' }, data: { before: { data: () => before }, after: { data: () => after } } }); } catch (e) { threw = e; }
    ok('control: a request with no card and no alias still throws so the event is redelivered', !!threw && /no CRM card yet/.test(threw.message), threw && threw.message);
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nD3. several open estimates on one card are finished one at a time');
  // Every started request writes the same "has not finished it yet" line, so the test for "this
  // request is still open" and the clean-up on finish used to see all of them at once: finishing
  // one closed the others and their finish data was dropped. An attached request's line carries
  // its request id.
  const finish = async (db, id) => {
    // Always the started doc as `before`, so a second call is the update trigger running after the inline write.
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', id), { estimateStage: 'started' });
    const after = finishAfter(before);
    db.store.set('estimate_leads/' + id, after);
    return EF.syncCardFromUpdate(db, id, before, after, { FieldValue, wait: noWait });
  };
  const startedLines = (card) => card.notes.split('\n').filter((l) => l.indexOf(L.STARTED_ESTIMATE_NOTE) === 0);
  const finishBlocks = (card) => card.notes.split('Finished the estimate on the website.').length - 1;
  {
    const db = world();
    await submit(db, 'estimate_leads', 'estA', REPEAT);
    await submit(db, 'estimate_leads', 'estB', Object.assign({}, REPEAT, { service: 'Gutters' }));
    ok('control: both requests are attached to the customer', pubDoc(db, 'estimate_leads', 'estA').attachedLeadId === 'existing1' && pubDoc(db, 'estimate_leads', 'estB').attachedLeadId === 'existing1');
    ok('each open request has a started line of its own', startedLines(existing(db)).length === 2 && startedLines(existing(db))[0] !== startedLines(existing(db))[1], existing(db).notes);
    await finish(db, 'estA');
    ok('finishing the first removes only its own line: the second still reads as unfinished', startedLines(existing(db)).length === 1 && /estB/.test(startedLines(existing(db))[0]) && finishBlocks(existing(db)) === 1, existing(db).notes);
    const r = await finish(db, 'estB');
    ok('the second one\'s finish still lands, with its own lines', r === 'synced' && finishBlocks(existing(db)) === 2 && startedLines(existing(db)).length === 0 && /Instant Estimate — Gutters/.test(existing(db).notes), existing(db).notes);
    const n = existing(db).notes;
    await finish(db, 'estB');
    ok('running a finish again adds nothing', existing(db).notes === n);
  }
  {
    // The customer's card is another request's own card, still unfinished: a repeat request attached to it
    // neither closes it nor takes its place.
    const db = world();
    await submit(db, 'estimate_leads', 'estA', STRANGER);
    const cidA = bridgeId('estimate_leads', 'estA');
    await submit(db, 'estimate_leads', 'estB', Object.assign({}, STRANGER, { service: 'Gutters' }));
    const own = () => db.store.get('leads/' + cidA);
    ok('control: the second request is attached to the first one\'s own card, which is waiting for its finish', pubDoc(db, 'estimate_leads', 'estB').attachedLeadId === cidA && own().estimateStage === 'started', { alias: pubDoc(db, 'estimate_leads', 'estB').attachedLeadId, stage: own().estimateStage });
    await finish(db, 'estB');
    ok('finishing the attached one keeps the card\'s own unfinished line', startedLines(own()).some((l) => l === L.STARTED_ESTIMATE_NOTE) && !startedLines(own()).some((l) => /estB/.test(l)) && finishBlocks(own()) === 1, own().notes);
    await finish(db, 'estA');
    ok('the card\'s own request then still finishes, as before', own().estimateStage === 'completed' && startedLines(own()).length === 0 && finishBlocks(own()) === 2 && /Instant Estimate — Roof Repair · timeline: asap/.test(own().notes), own().notes);
    const n = own().notes;
    await finish(db, 'estA');
    ok('…once: a second run (the inline write, then the update trigger) adds nothing', own().notes === n, own().notes);
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nD2. a repeat customer\'s website edits do not rewrite the customer\'s card');
  // The visitor is anonymous: whoever types a customer's name and address into
  // /estimate is matched to that customer's card, then edits step 1. The card
  // keeps what the CRM knows (attachPatch's rule: fill blanks only, never
  // overwrite what the owner typed); the public doc keeps what was typed.
  const EDIT = { firstName: 'Patricia', address: '9 New Rd, Lebanon, OH 45036', phone: '(513) 555-0188', lat: 39.43, lon: -84.2, tcpaConsent: true };
  const CONSENT_KEYS = ['tcpaConsent', 'tcpaConsentAt', 'tcpaConsentText', 'tcpaConsentSource', 'tcpaConsentRenewedAt', 'tcpaConsentWithdrawnAt', 'tcpaConsentHistory'];
  function repeatWorld() {
    const db = world();
    // The public doc equals the card, as it does when the repeat customer typed the same autocomplete string.
    Object.assign(db.store.get('leads/existing1'), { tcpaConsent: false, lat: 39.36, lng: -84.31 });
    return db;
  }
  const REPEAT_GEO = Object.assign({}, REPEAT, { tcpaConsent: false, lat: 39.36, lon: -84.31 });
  {
    const db = repeatWorld();
    await submit(db, 'estimate_leads', 'est1', REPEAT_GEO);
    const token = await mint(db, 'estimate_leads', 'est1');
    const card0 = JSON.stringify(existing(db));
    const out = await EF.applyEstimateUpdate(db, { token, stage: 'started', data: EDIT, FieldValue, wait: noWait, now: () => Date.now() });
    const c = existing(db);
    ok('the step-1 edit is accepted and the public doc keeps what the homeowner typed', out.ok === true && pubDoc(db, 'estimate_leads', 'est1').address === EDIT.address && pubDoc(db, 'estimate_leads', 'est1').firstName === 'Patricia', out);
    ok('the customer\'s name, address and phone on the card are unchanged', c.firstName === 'Pat' && c.address === EXISTING.address && c.phone === EXISTING.phone && c.phoneDigits === EXISTING.phoneDigits, c);
    ok('the customer\'s map point is unchanged and no roof measurement is voided', c.lat === 39.36 && c.lng === -84.31 && c.publicMeasurementVoid === undefined, c);
    ok('the consent on the card is untouched (no tick, no stamps)', c.tcpaConsent === false && CONSENT_KEYS.slice(1).every((k) => c[k] === undefined), c);
    ok('no "address changed" note is added to a card whose address did not change', c.notes.indexOf(EF.LOCATION_CHANGED_NOTE) === -1, c.notes);
    ok('the card is exactly what it was before the edit', JSON.stringify(c) === card0, c);

    // The finish, with the address still different on the public doc.
    const fin = await EF.applyEstimateUpdate(db, { token, stage: 'completed', data: { ballparkMin: 12000, ballparkMax: 18000, timeline: 'asap', address: '12 Other Ln, Lebanon, OH 45036' }, FieldValue, wait: noWait, now: () => Date.now() });
    const f = existing(db);
    ok('the finish still lands on the matched card', fin.ok === true && fin.crm === true && f.estimateStage === 'completed' && /Finished the estimate on the website\./.test(f.notes) && f.notes.indexOf(L.STARTED_ESTIMATE_NOTE) === -1, { fin, notes: f.notes });
    ok('…without touching the customer\'s name, address, phone or consent', f.firstName === 'Pat' && f.address === EXISTING.address && f.phone === EXISTING.phone && f.tcpaConsent === false && f.notes.indexOf(EF.LOCATION_CHANGED_NOTE) === -1, f);
  }
  {
    // The update trigger rebuilds the same patch from the stored before/after.
    const db = repeatWorld();
    await submit(db, 'estimate_leads', 'est1', REPEAT_GEO);
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = Object.assign({}, before, EDIT, { tcpaConsentAt: { atMs: 5 }, tcpaConsentText: 'I agree to be texted', tcpaConsentSource: 'estimate' });
    db.store.set('estimate_leads/est1', after);
    const card0 = JSON.stringify(existing(db));
    const r = await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    ok('the update trigger finds the card and leaves the customer\'s record as it was', r === 'synced' && JSON.stringify(existing(db)) === card0, { r, card: existing(db) });
  }
  {
    // The phone is the one field the cases above cannot pin: the card holds "5135550101" and the request
    // typed "(513) 555-0101", so the "card still shows what the public lead said" test is false whether or
    // not the request is attached, and the attached-request gate on the phone is never what holds it. Here
    // the card's phone is the same string the visitor typed at step 1 (a rep who copied it from the
    // request, or a card made from an earlier form), so only the gate keeps the edit off the customer.
    const SAME = '(513) 555-0101';
    const PHONE_EDIT = '(513) 555-0188';
    const sameWorld = async () => {
      const db = repeatWorld();
      Object.assign(existing(db), { phone: SAME });
      await submit(db, 'estimate_leads', 'est1', REPEAT_GEO);
      return db;
    };
    const db = await sameWorld();
    const token = await mint(db, 'estimate_leads', 'est1');
    const card0 = JSON.stringify(existing(db));
    ok('setup: the card\'s phone is byte-equal to the public lead\'s phone', existing(db).phone === pubDoc(db, 'estimate_leads', 'est1').phone && existing(db).phone === SAME, { card: existing(db).phone, pub: pubDoc(db, 'estimate_leads', 'est1').phone });
    const out = await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { phone: PHONE_EDIT }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('the phone edit is accepted and the public lead keeps what the visitor typed', out.ok === true && pubDoc(db, 'estimate_leads', 'est1').phone === PHONE_EDIT, out);
    ok('the customer\'s phone and phoneDigits are unchanged although the card showed the typed string', existing(db).phone === SAME && existing(db).phoneDigits === EXISTING.phoneDigits, existing(db));
    ok('the card is exactly what it was before the phone edit', JSON.stringify(existing(db)) === card0, existing(db));

    // The update trigger rebuilds the same patch from the stored before/after.
    const dbT = await sameWorld();
    const before = Object.assign({}, pubDoc(dbT, 'estimate_leads', 'est1'));
    const after = Object.assign({}, before, { phone: PHONE_EDIT });
    dbT.store.set('estimate_leads/est1', after);
    const cardT = JSON.stringify(existing(dbT));
    const r = await EF.syncCardFromUpdate(dbT, 'est1', before, after, { FieldValue, wait: noWait });
    ok('the update trigger leaves the customer\'s phone as it was', r === 'synced' && existing(dbT).phone === SAME && JSON.stringify(existing(dbT)) === cardT, { r, card: existing(dbT) });

    // Mirror: a request that got its own card is the homeowner's, so the same phone edit still follows.
    const dbO = world();
    await submit(dbO, 'estimate_leads', 'est2', STRANGER);
    const cidO = bridgeId('estimate_leads', 'est2');
    const tokenO = await mint(dbO, 'estimate_leads', 'est2');
    const own0 = dbO.store.get('leads/' + cidO);
    ok('setup: the own card\'s phone is byte-equal to the public lead\'s phone', own0.phone === pubDoc(dbO, 'estimate_leads', 'est2').phone && own0.phone === STRANGER.phone, { card: own0.phone, pub: pubDoc(dbO, 'estimate_leads', 'est2').phone });
    await EF.applyEstimateUpdate(dbO, { token: tokenO, stage: 'started', data: { phone: PHONE_EDIT }, FieldValue, wait: noWait, now: () => Date.now() });
    const own = dbO.store.get('leads/' + cidO);
    ok('its own card follows the same phone edit (phone and phoneDigits)', own.phone === PHONE_EDIT && own.phoneDigits === '5135550188', own);
    ok('…and the existing customer is untouched', existing(dbO).phone === EXISTING.phone && existing(dbO).notes === 'Called about gutters', existing(dbO));
  }
  {
    // The email is fill-only (attachPatch's own rule, so it adds no capability). The last name is
    // NOT filled: a request matches a customer on phone or email alone, whatever name it carries,
    // so a household member or a stranger who knows the phone could otherwise set a blank surname
    // on the customer's card, and name + ZIP matching and customer-addressed documents read it.
    const db = repeatWorld();
    await submit(db, 'estimate_leads', 'est1', REPEAT_GEO);
    delete existing(db).email;
    existing(db).lastName = '';
    const token = await mint(db, 'estimate_leads', 'est1');
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { email: 'pat@example.test', lastName: 'Doe-Smith' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('a blank email on the card is filled from the request', existing(db).email === 'pat@example.test', existing(db));
    ok('…but a blank last name on the card is not set by the visitor', existing(db).lastName === '', existing(db));
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { email: 'other@example.test', lastName: 'Intruder' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('…and a later edit overwrites neither', existing(db).email === 'pat@example.test' && existing(db).lastName === '', existing(db));
    // The update trigger rebuilds the same patch from the stored before/after.
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    const after = Object.assign({}, before, { lastName: 'Intruder-2' });
    db.store.set('estimate_leads/est1', after);
    await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    ok('the update trigger does not set it either', existing(db).lastName === '', existing(db));
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nD4. the customer card is deleted or merged after the request was attached');
  {
    // Deleted for good (a hard delete, within the grant window). The alias is only recorded after the
    // attach read a card that existed, so retrying cannot bring it back: the update trigger must not
    // throw "no CRM card yet" until Firebase gives up, and the thank-you answers must not wait for it.
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    await submit(db, 'estimate_leads', 'est3', REPEAT);
    const token3 = await mint(db, 'estimate_leads', 'est3');
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'));
    db.store.delete('leads/existing1');
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    logs.length = 0;
    let waits = 0;
    const r = await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: async () => { waits++; }, log: logger });
    ok('the sync answers "skipped", not "no_card", and does not wait for a card that is gone', r === 'skipped' && waits === 0, { r, waits });
    ok('…and says so in the log', logs.some((l) => l[0] === 'warn' && /gone/.test(l[1])), logs);
    let threw = null;
    logs.length = 0;
    try { await TRIG.leadBridgeEstimateUpdate({ params: { leadId: 'est1' }, data: { before: { data: () => before }, after: { data: () => after } } }); } catch (e) { threw = e; }
    ok('the update trigger does not throw, so it is not redelivered for days', threw === null, threw && threw.message);
    ok('…and the trigger hands its logger to the sync, so the "gone" warning is not lost in production', logs.some((l) => l[0] === 'warn' && /gone/.test(l[1])), logs);
    const fin = await EF.applyEstimateUpdate(db, { token: token3, stage: 'completed', data: { ballparkMin: 12000, ballparkMax: 18000, timeline: 'asap' }, FieldValue, wait: noWait, now: () => Date.now(), log: logger });
    ok('the inline finish still lands on the public lead and reports crm:false', fin.ok === true && fin.crm === false && pubDoc(db, 'estimate_leads', 'est3').estimateStage === 'completed', fin);
    ok('…and logs that the card is gone, not that the trigger will retry', logs.some((l) => l[0] === 'warn' && /gone/.test(l[1])) && !logs.some((l) => /trigger retries/.test(l[1])), logs);
    let intakeWaits = 0;
    const out = await PLP._internal.saveIntakeUpdate(db, { token: token3, bestTime: 'Evening' }, { wait: async () => { intakeWaits++; } });
    ok('the thank-you answers say they are on the public lead only, without waiting for a gone card', out.json.crm === false && intakeWaits === 0 && pubDoc(db, 'estimate_leads', 'est3').crmIntakePending === true, { out, intakeWaits });
    ok('control: a request with no alias and no card still throws so the event is redelivered', await (async () => {
      db.store.set('estimate_leads/lost2', JSON.parse(JSON.stringify(STRANGER)));
      const b2 = Object.assign({}, pubDoc(db, 'estimate_leads', 'lost2'));
      try { await TRIG.leadBridgeEstimateUpdate({ params: { leadId: 'lost2' }, data: { before: { data: () => b2 }, after: { data: () => finishAfter(b2) } } }); return false; } catch (e) { return /no CRM card yet/.test(e.message); }
    })());
  }
  {
    // Merged into another customer (customer-merge.js trashes the duplicate: deleted + mergedInto).
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    // The merge moves sub-collections and linked docs and fills blank contact fields; it does not copy the
    // duplicate's notes text, so the keeper has no started line for this request.
    // customer-merge.js writes mergedLeadIds on the keeper in the same transaction as mergedInto on the duplicate.
    db.store.set('leads/keeper1', { companyId: OWNER, userId: OWNER, firstName: 'Patricia', lastName: 'Doe', phone: '5135550199', phoneDigits: '5135550199', stage: 'new', notes: 'Kept customer', source: 'Phone call', mergedLeadIds: ['existing1'] });
    Object.assign(existing(db), { deleted: true, mergedInto: 'keeper1' });
    const keeper = () => db.store.get('leads/keeper1');
    ok('the resolver follows a merge one hop', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')) === JSON.stringify({ id: 'keeper1', attached: true }));
    const token = await mint(db, 'estimate_leads', 'est1');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('the thank-you answers reach the keeper, not the trashed copy', out.json.crm === true && /Evening/.test(keeper().notes) && keeper().notes.indexOf('Kept customer') === 0 && !/Evening/.test(existing(db).notes), { out, keeper: keeper().notes, trashed: existing(db).notes });
    const { req, res } = photoReq(token);
    saved.length = 0;
    await PLP.uploadPublicLeadPhoto(req, res);
    ok('a photo is filed on the keeper', res.code === 200 && photos(db).length === 1 && photos(db)[0].leadId === 'keeper1' && saved[0].indexOf('homeowner-uploads/' + OWNER + '/keeper1/') === 0, { ps: photos(db), saved });
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est1'), { estimateStage: 'started' });
    const after = finishAfter(before);
    db.store.set('estimate_leads/est1', after);
    const r = await EF.syncCardFromUpdate(db, 'est1', before, after, { FieldValue, wait: noWait });
    // Known limit, left as is: "this request's finish is still to come" is read from its started line in the
    // card's notes, which the merge did not carry over, so the finish block is not added on the keeper.
    ok('a finish with no started line on the keeper adds nothing there (the answers and photos above are what reach it)', r === 'synced' && !/Finished the estimate/.test(keeper().notes), { r, notes: keeper().notes });
    ok('…and nothing is written to the trashed copy', existing(db).deleted === true && !/Finished the estimate/.test(existing(db).notes) && !/Evening/.test(existing(db).notes), existing(db));
    // Only one hop: a keeper that was merged again is where the alias leads, and the writers stop there.
    db.store.set('leads/keeper1', Object.assign({}, keeper(), { mergedInto: 'keeper2' }));
    ok('…and only one hop (the keeper, even if it was merged again)', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'keeper1');
    // A junk mergedInto is ignored.
    existing(db).mergedInto = 'leads/other';
    ok('a mergedInto that is not an id is ignored', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'existing1');
    existing(db).mergedInto = 42;
    ok('…and so is a number', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'existing1');
    // A trashed card with no mergedInto (deleted only) stays the target: the rep may restore it.
    delete existing(db).mergedInto;
    ok('a card that was only trashed stays the target', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'existing1');
  }

  console.log('\nD5. a merge pointer is followed only inside the customer\'s own company');
  {
    // firestore.rules does not freeze `mergedInto`, so a lead's own rep can write any id there from the
    // browser, and the public writers (admin SDK, no rules) would then write to that card. Cross-company
    // probe 2026-12-16: a co-a lead's mergedInto set to a co-b lead's id (and to 'calcom__123456') was
    // allowed, and the thank-you notes, the blank-email fill, the photo and the push link all followed it.
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    const VICTIM = { companyId: 'other-co', userId: 'other-uid', firstName: 'Vic', lastName: 'Tim', phone: '5135550133', phoneDigits: '5135550133', address: '9 Elm Ct, Mason, OH 45040', stage: 'new', notes: 'Victim notes', source: 'Phone call' };
    db.store.set('leads/victim1', JSON.parse(JSON.stringify(VICTIM)));
    existing(db).mergedInto = 'victim1'; // what the owner writes: the pointer only, no merge
    const victim0 = JSON.stringify(db.store.get('leads/victim1'));
    const token = await mint(db, 'estimate_leads', 'est1');
    ok('the resolver does not follow a pointer into another company', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')) === JSON.stringify({ id: 'existing1', attached: true }), await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1'));
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('the thank-you answers stay on the customer\'s own card', out.json.crm === true && /Evening/.test(existing(db).notes), { out, notes: existing(db).notes });
    const { req, res } = photoReq(token);
    saved.length = 0;
    await PLP.uploadPublicLeadPhoto(req, res);
    ok('a photo is filed on the customer\'s own card', res.code === 200 && photos(db).length === 1 && photos(db)[0].leadId === 'existing1' && saved[0].indexOf('homeowner-uploads/' + OWNER + '/existing1/') === 0, { ps: photos(db), saved });
    delete existing(db).email;
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { email: 'attacker@example.test' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('the blank-email fill stays on the customer\'s own card', existing(db).email === 'attacker@example.test', existing(db));
    pushes.length = 0;
    await LA._internal.alertJoe('estimate_leads', Object.assign({}, REPEAT), 'est1', { ack: false });
    ok('the push link opens the customer\'s own card', pushes[0] && pushes[0].data.leadId === 'existing1', pushes[0] && pushes[0].data);
    ok('nothing at all was written to the other company\'s card', JSON.stringify(db.store.get('leads/victim1')) === victim0, db.store.get('leads/victim1'));
    ok('…and no photo carries its id', photos(db).every((p) => p.leadId !== 'victim1'), photos(db));

    // A pointer at an id that is no card at all (a calendar-booking id, a made-up id) is not followed either.
    existing(db).mergedInto = 'calcom__123456';
    const out2 = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Morning' }, { wait: noWait });
    ok('a pointer at a card that does not exist is not followed, and no card is made there', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'existing1' && out2.json.crm === true && /Morning/.test(existing(db).notes) && !db.store.has('leads/calcom__123456'), { out2, notes: existing(db).notes });

    // The tenant is the card's companyId, or its owner's uid when it has none (a solo owner's legacy card).
    const merged = (keep) => { db.store.set('leads/keeper2', Object.assign({ mergedLeadIds: ['existing1'] }, keep)); Object.assign(existing(db), { deleted: true, mergedInto: 'keeper2' }); return ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1'); };
    ok('control: a keeper with the same companyId is followed', (await merged({ companyId: OWNER, userId: 'rep-uid', notes: 'k' })).id === 'keeper2');
    ok('control: a keeper that has only the same owner uid (no companyId) is followed', (await merged({ userId: OWNER, notes: 'k' })).id === 'keeper2');
    ok('a keeper with no company and no owner is not followed', (await merged({ notes: 'k' })).id === 'existing1');
    ok('a keeper owned by someone else, with no companyId, is not followed', (await merged({ userId: 'other-uid', notes: 'k' })).id === 'existing1');
    const soloAlias = { companyId: 'co-a', userId: 'rep-a', deleted: true, mergedInto: 'keeper2' };
    db.store.set('leads/existing1', soloAlias);
    ok('control: two reps of one company (different owner uids) is the same company', (await merged({ companyId: 'co-a', userId: 'rep-b', notes: 'k' })).id === 'keeper2');
    db.store.set('leads/existing1', { deleted: true, mergedInto: 'keeper2' });
    ok('a customer card with no company and no owner is not followed anywhere', (await merged({ companyId: OWNER, userId: OWNER, notes: 'k' })).id === 'existing1');
    ok('…and two docs that both have no company and no owner are not "the same company" either, back-link or not', (await merged({ notes: 'k' })).id === 'existing1');
    // A failed read of the keeper answers the alias, like every other failed read here.
    db.store.set('leads/existing1', { companyId: OWNER, userId: OWNER, deleted: true, mergedInto: 'keeper2' });
    const realCol = db.collection;
    db.collection = (c) => {
      const col = realCol(c);
      if (c !== 'leads') return col;
      const realDoc = col.doc;
      col.doc = (id) => { const r = realDoc(id); if (id === 'keeper2') r.get = async () => { throw new Error('unavailable'); }; return r; };
      return col;
    };
    ok('a failed read of the keeper answers the card the request was attached to', (await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1')).id === 'existing1');
    db.collection = realCol;
  }

  console.log('\nD6. a merge pointer is followed only when the keeper records the merge');
  {
    // The company check (D5) leaves a hole inside one company: a sales_rep who owns the matched card can
    // write `mergedInto` (firestore.rules does not freeze it) naming a COLLEAGUE's card, and the writers use
    // the admin SDK. A real merge also writes `mergedLeadIds` on the keeper in the same transaction
    // (customer-merge.js), and a rep cannot write that on a card they do not own, so the keeper has to name
    // the card the pointer comes from. Without that back-link the pointer is no merge and is not followed.
    const COLLEAGUE = { companyId: OWNER, userId: 'rep-b', firstName: 'Colin', lastName: 'Rep', phone: '5135550144', phoneDigits: '5135550144', address: '4 Oak Ln, Mason, OH 45040', stage: 'new', notes: 'Colleague notes', source: 'Phone call' };
    const forged = async (keeper) => {
      const db = world();
      await submit(db, 'estimate_leads', 'est1', REPEAT);
      db.store.set('leads/colleague1', Object.assign(JSON.parse(JSON.stringify(COLLEAGUE)), keeper));
      Object.assign(existing(db), { mergedInto: 'colleague1' }); // what the rep writes: the pointer only
      return db;
    };
    const target = async (db) => JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'est1'));
    const OWN = JSON.stringify({ id: 'existing1', attached: true });

    const db = await forged({});
    const colleague0 = JSON.stringify(db.store.get('leads/colleague1'));
    const token = await mint(db, 'estimate_leads', 'est1');
    ok('a same-company pointer whose keeper does not list this card is not followed', await target(db) === OWN, await target(db));
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('the thank-you answers stay on the customer\'s own card', out.json.crm === true && /Evening/.test(existing(db).notes), { out, notes: existing(db).notes });
    const { req, res } = photoReq(token);
    saved.length = 0;
    await PLP.uploadPublicLeadPhoto(req, res);
    ok('a photo is filed on the customer\'s own card', res.code === 200 && photos(db).length === 1 && photos(db)[0].leadId === 'existing1' && saved[0].indexOf('homeowner-uploads/' + OWNER + '/existing1/') === 0, { ps: photos(db), saved });
    delete existing(db).email;
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { email: 'forged@example.test' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('the blank-email fill stays on the customer\'s own card', existing(db).email === 'forged@example.test' && db.store.get('leads/colleague1').email === undefined, { own: existing(db).email, colleague: db.store.get('leads/colleague1') });
    pushes.length = 0;
    await LA._internal.alertJoe('estimate_leads', Object.assign({}, REPEAT), 'est1', { ack: false });
    ok('the push link opens the customer\'s own card', pushes[0] && pushes[0].data.leadId === 'existing1', pushes[0] && pushes[0].data);
    ok('nothing at all was written to the colleague\'s card', JSON.stringify(db.store.get('leads/colleague1')) === colleague0, db.store.get('leads/colleague1'));
    ok('…and no photo carries its id', photos(db).every((p) => p.leadId !== 'colleague1'), photos(db));

    // Keepers that name something else, or name it in the wrong shape, are no merge either.
    ok('a keeper that lists other cards, not this one, is not followed', await target(await forged({ mergedLeadIds: ['someone-else'] })) === OWN);
    ok('a keeper with an empty list is not followed', await target(await forged({ mergedLeadIds: [] })) === OWN);
    ok('a back-link that is a string, not a list, is not followed', await target(await forged({ mergedLeadIds: 'existing1' })) === OWN);
    ok('a back-link that is a map, not a list, is not followed', await target(await forged({ mergedLeadIds: { existing1: true } })) === OWN);
    ok('control: a keeper that lists this card among others is followed', await target(await forged({ mergedLeadIds: ['someone-else', 'existing1'] })) === JSON.stringify({ id: 'colleague1', attached: true }));

    // A real merge: drive customer-merge.js itself and let the resolver follow what it wrote.
    const dbm = world();
    await submit(dbm, 'estimate_leads', 'est1', REPEAT);
    dbm.store.set('companies/' + OWNER, { ownerId: OWNER });
    dbm.store.set('leads/keeper1', { companyId: OWNER, userId: OWNER, firstName: 'Patricia', lastName: 'Doe', phone: '5135550199', phoneDigits: '5135550199', stage: 'new', notes: 'Kept customer', source: 'Phone call' });
    const CMG = require(F('customer-merge.js'));
    const merge = await CMG.handleMergeCustomers({ auth: { uid: OWNER, token: {} }, data: { keepId: 'keeper1', dupId: 'existing1', dryRun: false } }, { db: dbm, FieldValue });
    ok('control: the real merge ran', merge.ok === true && merge.dryRun === false && dbm.store.get('leads/existing1').mergedInto === 'keeper1', merge);
    ok('a real merge lists the merged card on the keeper', Array.isArray(dbm.store.get('leads/keeper1').mergedLeadIds) && dbm.store.get('leads/keeper1').mergedLeadIds.indexOf('existing1') !== -1, dbm.store.get('leads/keeper1'));
    ok('…so the resolver follows what the real merge wrote', await target(dbm) === JSON.stringify({ id: 'keeper1', attached: true }), await target(dbm));
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nE. the new-lead push opens the matched card');
  {
    const db = world();
    await submit(db, 'estimate_leads', 'est1', REPEAT);
    pushes.length = 0;
    await LA._internal.alertJoe('estimate_leads', Object.assign({}, REPEAT), 'est1', { ack: false });
    const p = pushes[0];
    ok('a push went out', !!p, pushes.length);
    ok('its deep link opens the card that exists', p && p.data.leadId === 'existing1' && /leadId=existing1$/.test(p.data.clickUrl), p && p.data);
    ok('its notification id stays per request (a second repeat request does not replace this one)', p && p.data.notificationId === 'lead-alert-' + bridgeId('estimate_leads', 'est1'), p && p.data.notificationId);
  }

  console.log('\nE2. the push waits for the bridge when it gets there first');
  {
    // leadAlert* and leadBridge* fire on the same create event. When the push is built first there is
    // no alias and no card yet, and a link to the bridge id would open a card that never exists.
    // Real timers: the push waits 1.5 s once, the bridge lands 0.3 s in.
    const db = world();
    db.store.set('estimate_leads/est1', Object.assign(JSON.parse(JSON.stringify(REPEAT)), { createdAt: justNow() }));
    pushes.length = 0;
    const bridgeLands = new Promise((r) => setTimeout(() => submit(db, 'estimate_leads', 'est1', pubDoc(db, 'estimate_leads', 'est1')).then(r, r), 300));
    await LA._internal.alertJoe('estimate_leads', Object.assign({}, REPEAT), 'est1', { ack: false });
    await bridgeLands;
    const p = pushes[0];
    ok('its deep link opens the card the request was attached to', p && p.data.leadId === 'existing1' && /leadId=existing1$/.test(p.data.clickUrl), p && p.data);
    ok('…and the notification id is still the request\'s', p && p.data.notificationId === 'lead-alert-' + bridgeId('estimate_leads', 'est1'), p && p.data.notificationId);
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nF. controls: a request that got its own card behaves exactly as before');
  {
    const db = world();
    await submit(db, 'estimate_leads', 'est2', STRANGER);
    const cid = bridgeId('estimate_leads', 'est2');
    const token = await mint(db, 'estimate_leads', 'est2');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('thank-you answers go to the request\'s own card', out.json.crm === true && /Evening/.test(db.store.get('leads/' + cid).notes), out);
    ok('…and the existing customer is untouched', existing(db).notes === 'Called about gutters');
    const { req, res } = photoReq(token);
    await PLP.uploadPublicLeadPhoto(req, res);
    ok('a photo is filed under the request\'s own card id', res.code === 200 && photos(db).length === 1 && photos(db)[0].leadId === cid, photos(db));
    const before = Object.assign({}, pubDoc(db, 'estimate_leads', 'est2'));
    const after = finishAfter(before);
    db.store.set('estimate_leads/est2', after);
    const r = await EF.syncCardFromUpdate(db, 'est2', before, after, { FieldValue, wait: noWait });
    const card = db.store.get('leads/' + cid);
    ok('the finish lands on the request\'s own card', r === 'synced' && card.estimateStage === 'completed' && card.notes.indexOf(L.STARTED_ESTIMATE_NOTE) === -1 && /Finished the estimate on the website\./.test(card.notes), card);
    pushes.length = 0;
    await LA._internal.alertJoe('estimate_leads', Object.assign({}, STRANGER), 'est2', { ack: false });
    ok('the push opens the request\'s own card', pushes[0] && pushes[0].data.leadId === cid && pushes[0].data.notificationId === 'lead-alert-' + cid, pushes[0] && pushes[0].data);
  }
  {
    // The thank-you answers on a request's own card still set its scheduling choice and fill a blank email and code.
    const db = world();
    await submit(db, 'inspect_leads', 'ins2', Object.assign({}, STRANGER, { source: '/inspect', estimateStage: undefined }));
    const cid = bridgeId('inspect_leads', 'ins2');
    const token = await mint(db, 'inspect_leads', 'ins2');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, scheduling: 'contact_me', story: 'Leak over the porch', email: 'lee@example.test', referralCode: 'FRIEND-123' }, { wait: noWait });
    const card = db.store.get('leads/' + cid);
    ok('an own-card /inspect request: the thank-you answers still set the scheduling choice, fill the email and the referral code', out.json.crm === true && card.schedulingPreference === 'contact_me' && card.email === 'lee@example.test' && card.redeemReferralCode === 'FRIEND-123', { out, card });
  }
  {
    // A request that got its own card still follows the homeowner's step-1 edits (the card is theirs).
    const db = world();
    await submit(db, 'estimate_leads', 'est2', Object.assign({}, STRANGER, { tcpaConsent: false, lat: 39.36, lon: -84.31 }));
    const cid = bridgeId('estimate_leads', 'est2');
    const token = await mint(db, 'estimate_leads', 'est2');
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { firstName: 'Leigh', address: '9 New Rd, Lebanon, OH 45036', phone: '(513) 555-0188', lat: 39.43, lon: -84.2, tcpaConsent: true }, FieldValue, wait: noWait, now: () => Date.now() });
    const own = db.store.get('leads/' + cid);
    ok('its own card follows the edited name, address, phone and map point', own.firstName === 'Leigh' && own.address === '9 New Rd, Lebanon, OH 45036' && own.phone === '(513) 555-0188' && own.lat === 39.43 && own.lng === -84.2, own);
    ok('…takes the consent tick with its stamps and the roof-check note', own.tcpaConsent === true && own.tcpaConsentAt !== undefined && own.tcpaConsentSource === '/estimate' && own.notes.indexOf(EF.LOCATION_CHANGED_NOTE) !== -1, own);
    ok('…and the existing customer is untouched', existing(db).notes === 'Called about gutters' && existing(db).address === EXISTING.address);
  }
  {
    // A request's own card (the homeowner's) still fills a blank last name, and never overwrites one.
    const db = world();
    await submit(db, 'estimate_leads', 'est2', STRANGER);
    const cid = bridgeId('estimate_leads', 'est2');
    const token = await mint(db, 'estimate_leads', 'est2');
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { lastName: 'Okafor' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('its own card takes the last name typed later on the website', db.store.get('leads/' + cid).lastName === 'Okafor', db.store.get('leads/' + cid));
    await EF.applyEstimateUpdate(db, { token, stage: 'started', data: { lastName: 'Other' }, FieldValue, wait: noWait, now: () => Date.now() });
    ok('…and a later change does not overwrite what is there', db.store.get('leads/' + cid).lastName === 'Okafor', db.store.get('leads/' + cid));
  }
  {
    // A request with no card at all (bridge never ran): the old fallback stays.
    const db = world();
    db.store.set('contact_leads/c9', JSON.parse(JSON.stringify(STRANGER)));
    const token = await mint(db, 'contact_leads', 'c9');
    const out = await PLP._internal.saveIntakeUpdate(db, { token, bestTime: 'Evening' }, { wait: noWait });
    ok('control: no card and no alias still reports crm:false and parks the answers on the public doc', out.json.crm === false && pubDoc(db, 'contact_leads', 'c9').crmIntakePending === true, { out, pub: pubDoc(db, 'contact_leads', 'c9') });
  }

  // ════════════════════════════════════════════════════════════════════
  console.log('\nG. the resolver falls back to the bridge id');
  {
    const db = world();
    const fb = (c, id) => ({ id: bridgeId(c, id), attached: false });
    db.store.set('estimate_leads/ok1', { attachedLeadId: ' existing1 ' });
    db.store.set('estimate_leads/slash', { attachedLeadId: 'leads/other' });
    db.store.set('estimate_leads/num', { attachedLeadId: 42 });
    db.store.set('estimate_leads/blank', { attachedLeadId: '  ' });
    db.store.set('estimate_leads/none', { firstName: 'Lee' });
    ok('a stored alias is used, trimmed', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'ok1')) === JSON.stringify({ id: 'existing1', attached: true }));
    ok('an alias with a slash is ignored (never a path)', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'slash')) === JSON.stringify(fb('estimate_leads', 'slash')));
    ok('a non-string or blank alias is ignored', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'num')) === JSON.stringify(fb('estimate_leads', 'num')) && JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'blank')) === JSON.stringify(fb('estimate_leads', 'blank')));
    ok('no alias, or no public doc, is the bridge id', JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'none')) === JSON.stringify(fb('estimate_leads', 'none')) && JSON.stringify(await ALIAS.resolveCrmLead(db, 'estimate_leads', 'missing')) === JSON.stringify(fb('estimate_leads', 'missing')));
    const broken = { collection() { throw new Error('offline'); } };
    ok('a failed read is the bridge id, never a throw', JSON.stringify(await ALIAS.resolveCrmLead(broken, 'estimate_leads', 'ok1')) === JSON.stringify(fb('estimate_leads', 'ok1')));
  }

  console.log('\nG2. resolveCrmLeadSettled waits only while the bridge is still racing the caller');
  {
    const db = world();
    const bid = (id) => bridgeId('estimate_leads', id);
    const pub = (extra) => Object.assign({ firstName: 'Lee', createdAt: justNow() }, extra);
    const settled = (id, landing) => {
      let waits = 0;
      return ALIAS.resolveCrmLeadSettled(db, 'estimate_leads', id, { tries: 3, waitMs: 1, wait: async () => { waits++; if (landing && landing[waits]) await landing[waits](); } })
        .then((r) => ({ r, waits }));
    };
    db.store.set('estimate_leads/a1', pub({ attachedLeadId: 'existing1' }));
    let o = await settled('a1');
    ok('an alias is answered at once, no wait', o.r.id === 'existing1' && o.r.attached === true && o.waits === 0, o);
    db.store.set('leads/' + bid('own1'), { firstName: 'Lee' });
    db.store.set('estimate_leads/own1', pub());
    o = await settled('own1');
    ok('a request whose own card exists is answered at once, no wait', o.r.id === bid('own1') && o.r.attached === false && o.waits === 0, o);
    db.store.set('estimate_leads/e1', pub());
    o = await settled('e1', { 1: async () => { db.store.set('estimate_leads/e1', pub({ attachedLeadId: 'existing1' })); } });
    ok('an alias that lands during the wait is picked up', o.r.id === 'existing1' && o.r.attached === true && o.waits === 1, o);
    db.store.set('estimate_leads/e2', pub());
    o = await settled('e2', { 1: async () => {}, 2: async () => { db.store.set('leads/' + bid('e2'), { firstName: 'Lee' }); } });
    ok('an own card that lands on the second wait is picked up (the bridge id)', o.r.id === bid('e2') && o.r.attached === false && o.waits === 2, o);
    db.store.set('estimate_leads/e3', pub());
    o = await settled('e3');
    ok('with neither after the last try it answers the bridge id, having waited tries-1 times', o.r.id === bid('e3') && o.r.attached === false && o.waits === 2, o);

    // The bridge has had its time (or nothing says it is racing): no wait, the bridge id as before.
    db.store.set('estimate_leads/old1', pub({ createdAt: { seconds: Math.floor(Date.now() / 1000) - 600, nanoseconds: 0 } }));
    o = await settled('old1');
    ok('a request made ten minutes ago is not waited on', o.r.id === bid('old1') && o.r.attached === false && o.waits === 0, o);
    db.store.set('estimate_leads/nostamp', { firstName: 'Lee' });
    o = await settled('nostamp');
    ok('a public doc with no creation stamp is not waited on', o.r.id === bid('nostamp') && o.waits === 0, o);
    o = await settled('no-public-doc');
    ok('a request with no public doc is not waited on', o.r.id === bid('no-public-doc') && o.r.attached === false && o.waits === 0, o);
    ok('creation stamps are read from a Timestamp, {seconds}, {_seconds} or a number', ALIAS.createdMsOf({ createdAt: { toMillis: () => 5000 } }) === 5000 && ALIAS.createdMsOf({ createdAt: { seconds: 5 } }) === 5000 && ALIAS.createdMsOf({ createdAt: { _seconds: 5 } }) === 5000 && ALIAS.createdMsOf({ createdAt: 5000 }) === 5000 && ALIAS.createdMsOf({}) === null && ALIAS.createdMsOf({ createdAt: 'soon' }) === null && ALIAS.createdMsOf(null) === null);

    // A failed alias read is tried again, not answered as the bridge id on the first miss.
    db.store.set('estimate_leads/f1', pub({ attachedLeadId: 'existing1' }));
    const realCollection = db.collection;
    let failFirst = true;
    db.collection = (c) => { if (c === 'estimate_leads' && failFirst) { failFirst = false; throw new Error('offline'); } return realCollection(c); };
    o = await settled('f1');
    db.collection = realCollection;
    ok('a failed alias read is retried instead of silently answering the bridge id', o.r.id === 'existing1' && o.r.attached === true && o.waits === 1, o);
    // …and when every try fails it still answers the bridge id, never throws.
    const dead = { collection() { throw new Error('offline'); } };
    let w = 0;
    const r3 = await ALIAS.resolveCrmLeadSettled(dead, 'estimate_leads', 'f1', { tries: 3, waitMs: 1, wait: async () => { w++; } });
    ok('a read that keeps failing answers the bridge id without throwing', r3.id === bid('f1') && r3.attached === false && w === 2, { r3, w });
    // A failed read of the card itself: nothing is known, so no more waiting.
    const broken = { collection: (c) => (c === 'estimate_leads' ? realCollection(c) : { doc: () => ({ get: async () => { throw new Error('offline'); } }) }) };
    w = 0;
    const r2 = await ALIAS.resolveCrmLeadSettled(broken, 'estimate_leads', 'e3', { tries: 3, waitMs: 1, wait: async () => { w++; } });
    ok('when the card read itself fails it answers the bridge id without waiting', r2.id === bid('e3') && r2.attached === false && w === 0, { r2, w });
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

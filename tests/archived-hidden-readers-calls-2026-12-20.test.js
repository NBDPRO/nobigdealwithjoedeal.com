/**
 * tests/archived-hidden-readers-calls-2026-12-20.test.js
 *
 * Joe, 2026-12-20: "Yes, skip hidden cards everywhere." A returning customer
 * whose old card is archived and who now has a fresh live card on the same
 * phone must have their CALLS and RECORDINGS reach the live card. These
 * readers used to skip only deleted cards, so the archived card competed:
 *
 *   A. Thursday: matchLeads (two strong matches became "possible", no task
 *      made), the live greeting lookup (buildLookupResponse: two cards on a
 *      phone read as "unknown"), and the production lead query, which must
 *      SELECT `archived` or the whole rule is a no-op in production.
 *   B. Call Center ingest: buildPhoneIndex / matchLead (the archived card
 *      could win on recency, and counted toward the 3-cards-on-a-phone proxy
 *      rule), proxyNumbers, runIngest (the real ingest pass), refileNumber,
 *      suggestLeadForCall ("Looks like X": two same-named cards gave no
 *      suggestion) and gatherSweep (its own lead loader must carry `archived`).
 *
 * Invariants proved alongside: a phone with ONLY an archived card falls to the
 * existing no-match path and loses nothing (the recording is still stored,
 * the call is still routed to a new card / the inbox), and non-archived cards
 * behave exactly as before (two live cards: the same winner, still "possible",
 * three live cards: still a proxy).
 *
 * Names and numbers are invented (555 exchange). Real handlers over in-memory
 * stores; no network.
 * Run: node tests/archived-hidden-readers-calls-2026-12-20.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

// ── Thursday needs the Firestore handle at module level: stub it with an
// in-memory leads collection that HONOURS select() (as production does), so a
// field missing from the production select list is missing here too.
const { FieldValue: RealFieldValue } = require(require.resolve('firebase-admin/firestore', { paths: [path.join(ROOT, 'functions')] }));
const leadStore = new Map();      // id -> data
const miscDocs = new Map();       // path -> data (thursday_config etc.)
function leadQuery(filters, sel, lim) {
  return {
    where: (f, _op, v) => leadQuery(filters.concat([[f, v]]), sel, lim),
    select: (...fields) => leadQuery(filters, fields, lim),
    limit: (n) => leadQuery(filters, sel, n),
    orderBy: () => leadQuery(filters, sel, lim),
    async get() {
      let rows = [...leadStore.entries()].filter(([, d]) => filters.every(([f, v]) => d[f] === v));
      if (lim) rows = rows.slice(0, lim);
      const docs = rows.map(([id, d]) => ({
        id,
        data: () => {
          if (!sel) return Object.assign({}, d);
          const out = {}; sel.forEach((k) => { if (k in d) out[k] = d[k]; }); return out;
        },
      }));
      return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
    },
  };
}
const mkDoc = (p) => ({
  id: p.split('/').pop(), path: p,
  get: async () => ({ id: p.split('/').pop(), exists: miscDocs.has(p), data: () => miscDocs.get(p) }),
  set: async (v) => { miscDocs.set(p, v); },
});
const DB = {
  doc: mkDoc,
  collection: (name) => (name === 'leads' ? Object.assign(leadQuery([], null, 0), { doc: (id) => mkDoc('leads/' + id) }) : Object.assign(leadQuery([], null, 0), { doc: (id) => mkDoc(name + '/' + id), get: async () => ({ docs: [], empty: true }) })),
};
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'firebase-admin/firestore') return { getFirestore: () => DB, FieldValue: RealFieldValue };
  if (request === 'firebase-admin/storage') return { getStorage: () => ({ bucket: () => ({ file: () => ({ save: async () => {} }) }) }) };
  if (request === './killswitch') return { getFlags: async () => ({}) };
  if (request === './upstash-ratelimit') return { enforceRateLimit: async () => ({ count: 1 }), clientIp: () => '203.0.113.9' };
  return origLoad.apply(this, arguments);
};
process.env.BLAND_WEBHOOK_SECRET = 'whsec_' + 'test_archived_readers';
process.env.ANTHROPIC_API_KEY = 'sk-' + 'ant-test-archived-readers';
process.env.THURSDAY_LOOKUP_TOKEN = 'tlt_' + 'test_archived_readers';
const T = require(path.join(ROOT, 'functions/integrations/thursday-logic.js'));
const THU = require(path.join(ROOT, 'functions/integrations/thursday.js'));
const L = require(path.join(ROOT, 'functions/call-center-logic.js'));
const CC = require(path.join(ROOT, 'functions/call-center.js'));
const { runIngest, setClient, OWNER, COLLECTION, refileNumber, gatherSweep } = CC._test;

(async () => {
  // ═══ A. Thursday ═══════════════════════════════════════════════════════
  console.log('A. Thursday: a call reaches the live card, not the hidden one');
  const NBD = T.NBD_OWNER_UID;
  const PHONE = '5135550123';
  const lead = (over) => Object.assign({
    companyId: NBD, firstName: 'Dana', lastName: 'Marsh', phone: '(513) 555-0123', phoneDigits: PHONE,
    address: '9 Elm St, Mason, OH 45040', stage: 'new',
  }, over);
  const call = { from: '+1' + PHONE };
  const ex = { caller_type: 'existing_customer', caller_name: 'Dana Marsh', address: '9 Elm St', town: 'Mason', zip: '45040' };

  leadStore.clear();
  leadStore.set('old-archived', lead({ firstName: 'Dan', archived: true, stage: 'closed' }));
  leadStore.set('fresh-live', lead({ firstName: 'Dana' }));
  const loaded = await THU._test.loadCompanyLeads(NBD);
  ok('the production lead query SELECTS archived (without it every rule below is a no-op in production)',
    loaded.find((l) => l.id === 'old-archived').archived === true, JSON.stringify(loaded.map((l) => [l.id, l.archived])));
  let m = T.matchLeads({ companyId: NBD, extraction: ex, call, leads: loaded });
  ok('archived card + live card on one phone: ONE strong match, the live card (was: two strong → "possible")',
    m.confidence === 'strong' && m.lead.leadId === 'fresh-live', JSON.stringify({ c: m.confidence, id: m.lead && m.lead.leadId }));
  let route = T.decideRoute(ex, m);
  ok('...so the call attaches to the live card and makes its task there',
    route.action === 'attach' && route.leadId === 'fresh-live' && route.createTask === true, JSON.stringify(route));

  leadStore.clear();
  leadStore.set('old-archived', lead({ archived: true, stage: 'closed' }));
  m = T.matchLeads({ companyId: NBD, extraction: ex, call, leads: await THU._test.loadCompanyLeads(NBD) });
  route = T.decideRoute(ex, m);
  ok('ONLY an archived card: no match, so the existing no-match path runs (a new card is created for the call, nothing dropped)',
    m.confidence === 'none' && route.action === 'create_lead' && route.createTask === true && route.leadId === null, JSON.stringify({ c: m.confidence, route }));
  const adj = T.decideRoute(Object.assign({}, ex, { caller_type: 'adjuster' }), m);
  ok('...an adjuster from an archived-only phone goes to the inbox, still alerted (never lost)', adj.action === 'inbox' && adj.notifyPush === true, JSON.stringify(adj));

  leadStore.clear();
  leadStore.set('live-1', lead({ firstName: 'Dana' }));
  leadStore.set('live-2', lead({ firstName: 'Dana', phone: '(513) 555-0123' }));
  m = T.matchLeads({ companyId: NBD, extraction: ex, call, leads: await THU._test.loadCompanyLeads(NBD) });
  ok('control: two LIVE cards on one phone are still "possible" (nothing guessed, as before)', m.confidence === 'possible' && m.possible.length === 2, JSON.stringify({ c: m.confidence, n: m.possible.length }));
  leadStore.clear();
  leadStore.set('live-1', lead({ firstName: 'Dana' }));
  m = T.matchLeads({ companyId: NBD, extraction: ex, call, leads: await THU._test.loadCompanyLeads(NBD) });
  ok('control: one live card is still the strong match', m.confidence === 'strong' && m.lead.leadId === 'live-1');
  leadStore.clear();
  leadStore.set('gone', lead({ deleted: true }));
  m = T.matchLeads({ companyId: NBD, extraction: ex, call, leads: await THU._test.loadCompanyLeads(NBD) });
  ok('control: a deleted card is still skipped', m.confidence === 'none');

  // The live greeting ("Hi Dana"): the real lookup endpoint.
  const lookup = async () => {
    const req = { method: 'POST', body: { from: '+1' + PHONE }, headers: { authorization: 'Bearer ' + process.env.THURSDAY_LOOKUP_TOKEN }, get(h) { return this.headers[String(h).toLowerCase()]; }, header(h) { return this.get(h); } };
    const res = { code: 200, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
    await THU.thursdayCallerLookup(req, res);
    return res;
  };
  miscDocs.set('thursday_config/' + NBD, { enabled: true });
  leadStore.clear();
  leadStore.set('old-archived', lead({ firstName: 'Dan', archived: true, stage: 'closed' }));
  leadStore.set('fresh-live', lead({ firstName: 'Dana' }));
  let lk = await lookup();
  ok('live greeting: archived + live on one phone greets the LIVE card by name (was: "unknown", two cards)',
    lk.code === 200 && lk.body && lk.body.known === true && lk.body.first_name === 'Dana', JSON.stringify(lk.body));
  leadStore.clear();
  leadStore.set('old-archived', lead({ firstName: 'Dan', archived: true, stage: 'closed' }));
  lk = await lookup();
  ok('live greeting: ONLY an archived card reads as an unknown caller (the plain greeting, the call is still taken)',
    lk.code === 200 && lk.body && lk.body.known === false && !lk.body.first_name, JSON.stringify(lk.body));
  leadStore.clear();
  leadStore.set('live-1', lead({ firstName: 'Dana' }));
  lk = await lookup();
  ok('control: one live card is greeted as before', lk.body && lk.body.known === true && lk.body.first_name === 'Dana');

  // ═══ B. Call Center ═════════════════════════════════════════════════════
  console.log('\nB. Call Center: a recording reaches the live card, not the hidden one');
  const P = '5135550101';
  const card = (id, over) => Object.assign({ id, phoneDigits: P, firstName: 'Pat', lastName: 'Example' }, over);
  const archivedNewest = card('A', { archived: true, updatedAt: 2000 });   // touched last: it used to win on recency
  const liveOlder = card('B', { updatedAt: 1000 });
  let idx = L.buildPhoneIndex([archivedNewest, liveOlder]);
  let mt = L.matchLead(P, idx);
  ok('buildPhoneIndex + matchLead: the live card wins even when the archived card was touched later', mt.leadId === 'B' && mt.alternates.length === 0, JSON.stringify(mt));
  idx = L.buildPhoneIndex([card('A1', { archived: true }), card('A2', { archived: true }), card('B')]);
  ok('two archived + one live on a phone: NOT a proxy any more, the recording matches the live card', L.matchLead(P, idx).leadId === 'B', JSON.stringify(L.matchLead(P, idx)));
  ok('ONLY an archived card: the phone is not indexed (no customer match; the existing "unknown / contact" bucket)', L.matchLead(P, L.buildPhoneIndex([archivedNewest])).leadId === null);
  ok('control: two live cards: the newest-touched wins, the other rides along as an alternate',
    JSON.stringify(L.matchLead(P, L.buildPhoneIndex([card('X', { updatedAt: 5 }), card('Y', { updatedAt: 9 })]))) === JSON.stringify({ leadId: 'Y', alternates: ['X'] }));
  ok('control: three live cards are still a proxy that identifies nobody', L.matchLead(P, L.buildPhoneIndex([card('X'), card('Y'), card('Z')])).leadId === null);
  ok('control: a deleted card is still skipped', L.matchLead(P, L.buildPhoneIndex([card('D', { deleted: true })])).leadId === null);
  ok('proxyNumbers: an archived card no longer counts toward the 3 (2 live + 1 archived is not a proxy)',
    !L.proxyNumbers([card('X'), card('Y'), card('Z', { archived: true })]).has(P) && L.proxyNumbers([card('X'), card('Y'), card('Z')]).has(P));

  // runIngest: the real ingest pass against a stubbed Drive.
  const FOLDER = 'application/vnd.google-apps.folder';
  const REC = '2026-09-28 10-00-00 (phone) Pat Example NBD Customer (+1 513-555-0101) ↗.m4a';
  const drive = () => ({
    request: async (o) => {
      if (o.params && o.params.alt === 'media') return { data: new Uint8Array([1, 2, 3]).buffer };
      const q = o.params.q;
      if (/^name = 'Cube ACR'/.test(q)) return { data: { files: [{ id: 'root', name: 'Cube ACR' }] } };
      const parent = /^'([^']+)' in parents/.exec(q)[1];
      const tree = { root: [{ id: 'd28', name: '2026-09-28', mimeType: FOLDER }], d28: [{ id: 'f1', name: REC, size: '1000', mimeType: 'audio/mpeg' }] };
      return { data: { files: (tree[parent] || []).filter((f) => !/mimeType = /.test(q) || f.mimeType === FOLDER) } };
    },
  });
  const ingestDb = (leads) => {
    const docs = new Map();
    const mk = (p) => ({ id: p.split('/').pop(), path: p, async get() { return { exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }; }, async set(v, opt) { docs.set(p, opt && opt.merge ? Object.assign({}, docs.get(p) || {}, v) : v); } });
    return {
      docs, doc: (p) => mk(p),
      collection: (name) => ({
        doc: (id) => mk(name + '/' + id),
        where: (field, _op, val) => ({ get: async () => { const rows = name === 'leads' ? leads.filter((l) => l[field] === val) : []; return { forEach: (fn) => rows.forEach((l) => fn({ id: l.id, data: () => l })) }; } }),
      }),
      getAll: async (...refs) => Promise.all(refs.map((r) => r.get())),
    };
  };
  const NOW = Date.parse('2026-10-01T12:00:00Z');
  const own = { companyId: OWNER, userId: OWNER, phone: '(513) 555-0101', phoneDigits: P };
  async function ingest(leads) {
    setClient(drive());
    const db = ingestDb(leads);
    const saved = new Map();
    const bucket = { file: (p) => ({ save: async (b) => { saved.set(p, b.length); } }) };
    const r = await runIngest({ db, bucket, live: true, nowMs: NOW });
    return { r, call: db.docs.get(COLLECTION + '/cube_f1'), saved };
  }
  let g = await ingest([Object.assign({ id: 'old-archived', archived: true, updatedAt: 9e12 }, own), Object.assign({ id: 'fresh-live', updatedAt: 1000 }, own)]);
  ok('ingest: archived + live on one phone: the recording is filed on the LIVE card as a customer call',
    g.call && g.call.leadId === 'fresh-live' && g.call.bucket === 'customer' && !g.call.alternateLeadIds.includes('old-archived'), JSON.stringify(g.call && [g.call.leadId, g.call.bucket, g.call.alternateLeadIds]));
  g = await ingest([Object.assign({ id: 'a1', archived: true }, own), Object.assign({ id: 'a2', archived: true }, own), Object.assign({ id: 'fresh-live' }, own)]);
  ok('ingest: two archived + one live (3 cards on the phone): still matched to the live card, not skipped as a proxy', g.call && g.call.leadId === 'fresh-live', JSON.stringify(g.call && g.call.leadId));
  g = await ingest([Object.assign({ id: 'old-archived', archived: true }, own)]);
  ok('ingest: ONLY an archived card: the recording is STILL stored (audio kept, a call row written), on no customer, in the existing unmatched bucket',
    g.r.stored === 1 && g.saved.size === 1 && g.call && g.call.leadId === null && g.call.bucket !== 'customer' && g.call.status === 'stored', JSON.stringify({ r: g.r, call: g.call && [g.call.leadId, g.call.bucket, g.call.status] }));
  g = await ingest([Object.assign({ id: 'live-1' }, own), Object.assign({ id: 'live-2' }, own)]);
  ok('ingest control: two live cards behave as before (one wins, the other is an alternate)', g.call && g.call.bucket === 'customer' && g.call.alternateLeadIds.length === 1);

  // refileNumber: the proxy check before a number-wide re-file.
  function refileDb(leads, unfiledCalls) {
    const docs = new Map(Object.entries(unfiledCalls || {}));
    const mk = (p) => ({ id: p.split('/').pop(), path: p, async get() { return { exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }; }, async set(v, o) { docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : v); } });
    const query = (name, filters) => ({
      where: (f, _o, v) => query(name, filters.concat([[f, v]])),
      get: async () => {
        const rows = name === 'leads'
          ? leads.filter((l) => filters.every(([f, v]) => l[f] === v)).map((l) => [l.id, l])
          : [...docs.entries()].filter(([k, v]) => k.startsWith(name + '/') && filters.every(([f, val]) => v[f] === val)).map(([k, v]) => [k.split('/')[1], v]);
        const ds = rows.map(([id, v]) => ({ id, data: () => v, ref: mk(name + '/' + id) }));
        return { docs: ds, forEach: (fn) => ds.forEach(fn) };
      },
    });
    return { docs, doc: mk, collection: (n) => Object.assign(query(n, []), { doc: (id) => mk(n + '/' + id) }), batch: () => ({ set() {}, commit: async () => {} }) };
  }
  const rcall = { id: 'c1', userId: OWNER, phoneDigits: P, status: 'stored' };
  const earlier = { [COLLECTION + '/c0']: { userId: OWNER, phoneDigits: P, leadId: null, status: 'stored' } };
  const lead4 = (extra) => Object.assign({ userId: OWNER, phoneDigits: P }, extra);
  let rf = await refileNumber({ db: refileDb([lead4({ id: 'live' }), lead4({ id: 'a1', archived: true }), lead4({ id: 'a2', archived: true })], earlier), call: rcall, leadId: 'live', uid: OWNER, nowMs: NOW });
  ok('refileNumber: one live + two archived on the phone is NOT a proxy, the earlier unfiled call is swept onto the customer', !rf.proxy && rf.calls === 1, JSON.stringify(rf));
  rf = await refileNumber({ db: refileDb([lead4({ id: 'l1' }), lead4({ id: 'l2' }), lead4({ id: 'l3' })], earlier), call: rcall, leadId: 'l1', uid: OWNER, nowMs: NOW });
  ok('refileNumber control: three live cards are still a proxy, nothing is swept', rf.proxy === true && rf.calls === 0, JSON.stringify(rf));

  // suggestLeadForCall ("Looks like X").
  const named = (id, over) => Object.assign({ id, firstName: 'Pat', lastName: 'Example', address: '412 Oak Hill Dr, Florence, KY' }, over);
  const byContact = { contactName: 'Pat Example', leadId: null };
  let s = L.suggestLeadForCall(byContact, [named('A', { archived: true }), named('B')]);
  ok('suggestion by phone-contact name: the live card is suggested (was: two same-named cards, no suggestion)', s && s.leadId === 'B', JSON.stringify(s));
  ok('suggestion: ONLY an archived card suggests nothing (the call stays "no customer on file")', L.suggestLeadForCall(byContact, [named('A', { archived: true })]) === null);
  ok('suggestion control: two live same-named cards still suggest nothing', L.suggestLeadForCall(byContact, [named('X'), named('Y')]) === null);
  const byFacts = { leadId: null, contactName: '', callerFacts: { name: 'Pat Example', street: '412 Oak Hill Dr', town: 'Florence' } };
  s = L.suggestLeadForCall(byFacts, [named('A', { archived: true }), named('B')]);
  ok('suggestion by caller facts (name + street + town): the live card is suggested', s && s.leadId === 'B', JSON.stringify(s));
  ok('suggestion by caller facts: ONLY an archived card suggests nothing', L.suggestLeadForCall(byFacts, [named('A', { archived: true })]) === null);

  // gatherSweep loads its own (narrow) lead rows for the suggestion: they must carry `archived`.
  function sweepDb(leads) {
    const docs = new Map();
    docs.set('users/' + OWNER, { email: 'owner@nbd.test' });
    docs.set(COLLECTION + '/d', { userId: OWNER, status: 'noted', startedAtMs: NOW - 48 * 3600e3, contactName: 'Pat Example', summary: 'Talked gutters.', promises: [{ who: 'jo', text: 'Email the photos', due: null }], urgent: false, leadId: null });
    leads.forEach((l) => docs.set('leads/' + l.id, Object.assign({ userId: OWNER, firstName: 'Pat', lastName: 'Example', address: '412 Oak Hill Dr, Florence, KY' }, l.data)));
    const mk = (p) => ({ id: p.split('/').pop(), get: async () => ({ exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }) });
    const query = (name, filters, lim) => ({
      where: (f, _o, v) => query(name, filters.concat([[f, v]]), lim),
      orderBy: () => query(name, filters, lim),
      limit: (n) => query(name, filters, n),
      get: async () => {
        const rows = [...docs.entries()].filter(([k, v]) => k.startsWith(name + '/') && k.split('/').length === 2 && filters.every(([f, val]) => v[f] === val)).slice(0, lim || 1e9);
        return { forEach: (fn) => rows.forEach(([k, v]) => fn({ id: k.split('/')[1], data: () => v })) };
      },
    });
    return { doc: mk, collection: (n) => Object.assign(query(n, [], null), { doc: (id) => mk(n + '/' + id) }), collectionGroup: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }), getAll: async (...r) => Promise.all(r.map((x) => x.get())) };
  }
  const SWEEP_NOW = Date.parse('2026-10-05T11:15:00Z');
  let sw = await gatherSweep({ db: sweepDb([{ id: 'LA', data: { archived: true } }, { id: 'LB', data: {} }]), nowMs: SWEEP_NOW });
  let item = sw.items.find((i) => i.callId === 'd');
  ok('sweep: the "no customer on file" suggestion names the LIVE card when an archived twin exists', item && item.suggest && item.suggest.leadId === 'LB', JSON.stringify(item && item.suggest));
  sw = await gatherSweep({ db: sweepDb([{ id: 'LA', data: { archived: true } }]), nowMs: SWEEP_NOW });
  item = sw.items.find((i) => i.callId === 'd');
  ok('sweep: ONLY an archived card: the call is still listed (not lost), with no suggestion', !!item && !item.suggest, JSON.stringify(item && item.suggest));
  sw = await gatherSweep({ db: sweepDb([{ id: 'LB', data: {} }]), nowMs: SWEEP_NOW });
  ok('sweep control: one live card is still suggested', (sw.items.find((i) => i.callId === 'd') || {}).suggest.leadId === 'LB');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

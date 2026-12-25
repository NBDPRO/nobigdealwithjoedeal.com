/**
 * customer-merge-deal-link-2026-12-25.test.js
 *
 * Joe (2026-12-25, round 7d): a customer merge also moves the deal link's own row (deal_accept_tokens), so what a homeowner does on
 * a Close Board link after the merge lands on the KEPT customer and reaches the kept customer's rep. Before this the link kept naming
 * the trashed duplicate: the "Deal accepted" bell went to the old rep, the install date, the accepted package and the stage move were
 * refused on a deleted card, the "Check my rate" tap was filed in Trash, and (the live bug of section 3) an estimate that was ALREADY
 * signed took a second signature, because the merge had moved the estimate and not the link.
 *
 * Real handlers over an in-memory Firestore and Storage: handleMergeCustomers, createDealAcceptToken, estimate-send's fresh link,
 * getDealRoom, submitDealAcceptance, recordPrequalStarted, onLeadDeleted. Every link is written by the real mint. Invented data only.
 * "An older merge" is the state a merge made before this shipped left behind: everything moved, the link row still naming the duplicate.
 *
 *   1  what the merge moves, and what it never moves
 *   2  acceptance on a moved link: bell, install date, cancel-by, package, stage, estimate, room (same rep, cross rep, chain)
 *   3  an estimate that is already signed is refused on a merged customer (moved and older links)
 *   4  the stale price, the package check and the portal link on the refusal
 *   5  the "Check my rate" tap and the view alert
 *   6  older merges: the un-moved link, resolved by the server's trail
 *   7  forged and unproven: mergedInto, room.leadId, another company, a re-created lead id, an unreadable users record, a failed trail
 *   8  a deal with no estimate of its own uses the estimate of the customer it was made for
 *   9  links minted after the merge on a deal room the merge moved
 *  10  lead clean-up in both orders
 *  11  the control: a customer nobody merged has exactly the reads and writes it had
 *
 * Run: node tests/customer-merge-deal-link-2026-12-25.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');
const FN = path.join(__dirname, '..', 'functions');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '\n      ' + extra : '')); }
}
const J = (v) => JSON.stringify(v);

// ── in-memory Firestore + Storage ───────────────────────────────────────────
class TS { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } toDate() { return new Date(this.ms); } }
const clone = (v) => {
  if (v === null || typeof v !== 'object' || v instanceof TS) return v;
  if (v instanceof Date) return new TS(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  const out = {}; Object.keys(v).forEach((k) => { if (v[k] !== undefined) out[k] = clone(v[k]); }); return out;
};
const store = new Map(), objects = new Map();
let reads = [], writes = [];
const failReads = new Set();    // a document path, or a collection name for its queries
const put = (p, d) => store.set(p, clone(d));
const get = (p) => (store.has(p) ? clone(store.get(p)) : undefined);
const under = (prefix) => [...store.keys()].filter((k) => k.startsWith(prefix));
const FV = { serverTimestamp: () => ({ __op: 'ts' }), increment: (n) => ({ __op: 'inc', n }), arrayUnion: (...x) => ({ __op: 'union', x }), delete: () => ({ __op: 'del' }) };
function apply(cur, d) {
  const out = clone(cur);
  Object.keys(d).forEach((key) => {
    const segs = key.split('.'); let at = out;
    while (segs.length > 1) { const s = segs.shift(); at[s] = at[s] && typeof at[s] === 'object' ? at[s] : {}; at = at[s]; }
    const k = segs[0], v = d[key];
    if (v && v.__op === 'ts') at[k] = 'TS';
    else if (v && v.__op === 'inc') at[k] = (Number(at[k]) || 0) + v.n;
    else if (v && v.__op === 'union') { const have = Array.isArray(at[k]) ? at[k] : []; at[k] = have.concat(v.x.filter((x) => !have.includes(x))); }
    else if (v && v.__op === 'del') delete at[k];
    else at[k] = clone(v === undefined ? null : v);
  });
  return out;
}
const OLD = { seconds: 1, nanoseconds: 0 };
class Snap {
  constructor(ref, d) { this.ref = ref; this.id = ref.id; this.exists = d !== undefined; this._d = d === undefined ? undefined : clone(d); this.createTime = OLD; this.updateTime = OLD; }
  data() { return this._d === undefined ? undefined : clone(this._d); }
}
const kids = (prefix) => [...new Set(under(prefix + '/').map((p) => p.slice(prefix.length + 1).split('/')[0]))];
let autoN = 0;
class Ref {
  constructor(p) { this.path = p; this.id = p.split('/').pop(); }
  collection(n) { return new Col(this.path + '/' + n); }
  async get() { reads.push(this.path); if (failReads.has(this.path)) throw new Error('unreadable ' + this.path); return new Snap(this, store.get(this.path)); }
  async set(d, o) { writes.push([this.path, Object.keys(d).sort().join()]); store.set(this.path, apply(o && o.merge ? store.get(this.path) || {} : {}, d)); }
  async update(d) { if (!store.has(this.path)) throw new Error('nodoc ' + this.path); writes.push([this.path, Object.keys(d).sort().join()]); store.set(this.path, apply(store.get(this.path), d)); }
  async create(d) { if (store.has(this.path)) throw Object.assign(new Error('already exists'), { code: 6 }); return this.set(d); }
  async delete() { store.delete(this.path); }
  async listCollections() { return kids(this.path).map((n) => new Col(this.path + '/' + n)); }
}
class Q {
  constructor(p, filters, lim, after) { this.path = p; this.filters = filters || []; this.lim = lim || 0; this.after = after || null; }
  where(f, op, v) { return new Q(this.path, this.filters.concat([[f, v]]), this.lim, this.after); }
  limit(n) { return new Q(this.path, this.filters, n, this.after); }
  orderBy() { return this; }
  select() { return this; }
  startAfter(s) { return new Q(this.path, this.filters, this.lim, s && s.ref ? s.ref.path : null); }
  async get() {
    reads.push(this.path + '?'); if (failReads.has(this.path)) throw new Error('unreadable ' + this.path);
    let past = !this.after; const docs = [];
    for (const [p, d] of store) {
      if (!p.startsWith(this.path + '/') || p.slice(this.path.length + 1).includes('/')) continue;
      if (!past) { if (p === this.after) past = true; continue; }
      if (this.filters.every(([f, v]) => d[f] === v)) docs.push(new Snap(new Ref(p), d));
    }
    const out = docs.slice(0, this.lim || 1e9);
    return { docs: out, size: out.length, empty: !out.length, forEach: (f) => out.forEach(f) };
  }
}
class Col extends Q {
  constructor(p) { super(p); this.id = p.split('/').pop(); }
  doc(id) { return new Ref(this.path + '/' + (id || 'auto' + (++autoN))); }
  async add(d) { const r = this.doc(); await r.set(d); return r; }
  async listDocuments() { return kids(this.path).map((n) => new Ref(this.path + '/' + n)); }
}
const staged = () => { const ops = []; const w = { update: (r, d) => { ops.push(() => r.update(d)); return w; }, set: (r, d, o) => { ops.push(() => r.set(d, o)); return w; }, create: (r, d) => { ops.push(() => r.create(d)); return w; }, delete: (r) => { ops.push(() => r.delete()); return w; } }; return { w, run: async () => { for (const f of ops) await f(); } }; };
const db = {
  collection: (n) => new Col(n), doc: (p) => new Ref(p), collectionGroup: () => new Q('__none__'),
  batch() { const s = staged(); return Object.assign(s.w, { commit: s.run }); },
  async runTransaction(fn) { const s = staged(); const out = await fn(Object.assign(s.w, { get: (r) => r.get() })); await s.run(); return out; },
};
const storage = { bucket: () => ({
  getFiles: async (o) => [[...objects.keys()].filter((p) => p.startsWith((o && o.prefix) || '')).map((p) => ({ name: p, metadata: {}, delete: async () => { objects.delete(p); } }))],
  file: (p) => ({
    download: async () => { if (!objects.has(p)) throw Object.assign(new Error('No such object'), { code: 404 }); return [Buffer.from(objects.get(p))]; },
    save: async (b) => { objects.set(p, Buffer.from(b)); }, exists: async () => [objects.has(p)], delete: async () => { objects.delete(p); },
  }),
}) };
const pushes = [];
const RATE = path.join(FN, 'integrations', 'upstash-ratelimit.js'), PUSH = path.join(FN, 'push-functions.js');
const realLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV, Timestamp: { now: () => new TS(Date.now()), fromMillis: (m) => new TS(m), fromDate: (d) => new TS(d.getTime()) } };
  if (req === 'firebase-admin/storage') return { getStorage: () => storage };
  if (req === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async () => { throw new Error('no such user'); } }) };
  if (req === 'firebase-admin/app') return { initializeApp: () => ({}), getApps: () => [{}] };
  let file = ''; try { file = Module._resolveFilename(req, parent, isMain); } catch (_) { /* a stubbed package */ }
  if (file === RATE) return { httpRateLimit: async () => true, enforceRateLimit: async () => {}, clientIp: () => '203.0.113.9' };
  if (file === PUSH) return { sendCustomNotification: async (uid) => { pushes.push(uid); } };
  return realLoad.apply(this, arguments);
};
const { logger } = require(require.resolve('firebase-functions/v2', { paths: [FN] }));
['debug', 'log', 'info', 'warn', 'error', 'write'].forEach((k) => { logger[k] = () => {}; });
require(path.join(FN, 'shared.js')).callableRateLimit = async () => {};
const MG = require(path.join(FN, 'customer-merge.js'));
const DEAL = require(path.join(FN, 'deal-acceptance.js'));
const PQ = require(path.join(FN, 'deal-prequal.js'))._test;
const ESEND = require(path.join(FN, 'estimate-send.js'));
const LAC = require(path.join(FN, 'lead-artifact-cleanup.js'));
const CER = require(path.join(FN, 'customer-estimate-rows.js'));

// ── the world: one company of three reps, and a stranger's company ───────────
const CO = 'companyCo1', OWNER = 'ownerUid1', REPB = 'repBUid7', REPC = 'repCUid8', OTHER = 'otherUid9';
const ROOM = 'DEALROOM01', SIG = 'data:image/png;base64,' + 'A'.repeat(400), DATE = '2027-03-15';
const lead = (uid, extra) => Object.assign({ userId: uid, companyId: CO, firstName: 'Pat', lastName: 'Doe', phone: '5135550101', email: 'pat@example.test', address: '12 Elm St, Cincinnati, OH 45202', state: 'OH', stage: 'estimate_sent_cash', jobType: 'cash' }, extra || {});
const estimate = (uid, leadId, extra) => Object.assign({ userId: uid, companyId: CO, leadId, priceMode: 'per-sq', prices: { good: 11500, better: 12000, best: 16000 }, tier: 'better', selectedTier: 'better', grandTotal: 12000, subtotal: 12000, tax: 0, taxRate: 0, mode: 'cash', createdAt: 1 }, extra || {});
const auth = (uid) => ({ uid, token: { companyId: CO } });
const merge = (keepId, dupId, dryRun) => MG.handleMergeCustomers({ auth: auth(OWNER), data: { keepId, dupId, dryRun: dryRun === true } }, { db, FieldValue: FV });
const caught = async (p) => { try { return { v: await p }; } catch (e) { return { e }; } };

/** Rep B's customer dupL with an estimate, a deal room and a real link; keepL belongs to `keeper`. */
async function world(o) {
  const w = Object.assign({ keeper: OWNER, room: {}, est: {}, noEstimate: false, mint: 'rep' }, o || {});
  store.clear(); objects.clear(); failReads.clear(); pushes.length = 0; autoN = 0;
  put('companies/' + CO, { ownerId: OWNER }); put('companies/' + OTHER, { ownerId: OTHER });
  put('companyProfile/' + CO, { businessRules: { deposit: { depositPct: 30, noDepositUnderCents: 0, roundToCents: 100 } } });
  [OWNER, REPB, REPC].forEach((u) => put('users/' + u, { companyId: CO }));
  put('users/' + OTHER, { companyId: OTHER });
  put('leads/keepL', lead(w.keeper, w.keepLead)); put('leads/dupL', lead(REPB, w.dupLead)); put('leads/lastL', lead(REPC));
  put('estimates/E1', estimate(REPB, 'dupL', w.est));
  put('deal_rooms/' + ROOM, Object.assign({ userId: REPB, companyId: CO, leadId: 'dupL', customerName: 'Pat Doe', status: 'sent', createdAt: '2026-12-01T00:00:00.000Z', packet: 'full',
    tiers: { good: { price: 11500 }, better: { price: 12000 }, best: { price: 16000 } } }, w.noEstimate ? {} : { estimateId: 'E1' }, w.room));
  Object.keys(w.room).forEach((k) => { if (w.room[k] === undefined) delete store.get('deal_rooms/' + ROOM)[k]; });
  objects.set('deal_rooms/' + REPB + '/' + ROOM + '.html', Buffer.from('<!doctype html><html><head><title>Proposal</title></head><body>Your proposal<!--nbd:deal-photos--></body></html>'));
  w.token = w.mint === 'fresh' ? await freshLink(REPB, 'dupL') : await repLink();
  return w;
}
async function repLink() { const r = await caught(DEAL.createDealAcceptToken.run({ auth: auth(REPB), data: { dealId: ROOM }, rawRequest: { headers: {} } })); if (r.e) throw r.e; return r.v.token; }
async function freshLink(uid, leadId) { const r = await ESEND._internals._freshDealLink(db, uid, get('leads/' + leadId), leadId, ROOM, Date.now()); return r.url.split('/').pop(); }
const tok = (w) => get('deal_accept_tokens/' + w.token);
/** What a merge made before this change left: the link row as it was minted. */
async function olderMerge(w, keepId, dupId) {
  const before = tok(w); await merge(keepId || 'keepL', dupId || 'dupL'); store.set('deal_accept_tokens/' + w.token, clone(before));
}
function response() {
  return { code: 200, body: null, headers: {}, statusCode: 200, status(n) { this.code = n; this.statusCode = n; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; },
    set() { return this; }, setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; }, end() { return this; }, vary() { return this; }, on() {}, once() {}, removeListener() {} };
}
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';
const request = (extra) => Object.assign({ headers: { 'user-agent': UA }, get: (h) => (/user-agent/i.test(h) ? UA : ''), header: () => '', ip: '203.0.113.9' }, extra);
async function accept(w, extra) { const res = response(); await DEAL.submitDealAcceptance(request({ method: 'POST', path: '/api/deal-accept', url: '/api/deal-accept', body: Object.assign({ token: w.token, tier: 'best', signature: SIG, consent: true, financing: -1, scheduledDate: DATE }, extra || {}) }), res); return res; }
async function open(w) { const res = response(); await DEAL.getDealRoom(request({ method: 'GET', path: '/deal/' + w.token, url: '/deal/' + w.token }), res); return res; }
const tap = (w) => PQ.recordPrequalStarted(db, w.token, { FieldValue: FV, nowMs: Date.now() });
const bells = (type) => under('notifications/').map(get).filter((n) => n.type === type);
const room = () => get('deal_rooms/' + ROOM);
const kept = (id) => get('leads/' + (id || 'keepL'));
/** Everything an accepted package puts on the customer. */
const landed = (id) => { const l = kept(id); return { date: l.scheduledDate, cancelBy: /^\d{4}-\d\d-\d\d$/.test(l.cancelBy || ''), tier: l.acceptedTier, value: l.jobValue, stage: l.stage }; };
const ALL = J({ date: DATE, cancelBy: true, tier: 'best', value: 16000, stage: 'contract_signed' });
const bellIs = (uid, leadId) => { const b = bells('deal_accepted'); return b.length === 1 && b[0].userId === uid && b[0].leadId === leadId; };

// Recorded by running section 11 on the functions as they were BEFORE this change (f41a14ca43a).
const CONTROL = {
  acceptReads: ['deal_accept_tokens/<token>', 'deal_rooms/DEALROOM01', 'estimates/E1', 'estimates/E1', 'estimates/E1', 'leads/dupL', 'leads/dupL', 'leads/dupL', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'invoices?', 'companyProfile/companyCo1', 'job_events/dupL__deal_accepted__deal_DEALROOM01', 'leads/dupL', 'leads/dupL/tasks/stage-contract_signed-create_job', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'companyProfile/companyCo1', 'invoices?', 'invoices/depdraft_dupL_job', 'leads/dupL/tasks/stage-contract_signed-collect_deposit', 'leads/dupL/tasks/review-deposit-depdraft_dupL_job', 'leads/dupL', 'companyProfile/companyCo1'],
  acceptWrites: [
    ['deal_accept_tokens/<token>', 'acceptedAt,status'],
    ['deal_rooms/DEALROOM01', 'acceptedAt,acceptedEvidence,acceptedFinancing,acceptedPrice,acceptedSignature,acceptedTier,acceptedVia,scheduledInstallDate,status'],
    ['deal_rooms/DEALROOM01', 'cancelBy'],
    ['leads/dupL', 'cancelBy,cancelPacketStale'],
    ['deal_rooms/DEALROOM01', 'acceptedEvidence.clauseIds'],
    ['notifications/auto', 'createdAt,leadId,message,priority,read,title,type,userId'],
    ['leads/dupL', 'scheduledDate,updatedAt'],
    ['estimates/E1', 'acceptedAt,acceptedDealId,acceptedPrice,acceptedTier,acceptedTierApplied,acceptedTierDepositKept,acceptedTierReplaced,deposit,depositPlan,grandTotal,selectedTier,subtotal,tax,tier,updatedAt'],
    ['leads/dupL', 'acceptedPrice,acceptedTier,acceptedTierAt,jobValue,primaryEstimateId,updatedAt'],
    ['job_events/dupL__deal_accepted__deal_DEALROOM01', 'actor,at,companyId,createdAt,event,leadId,meta,result,sourceId'],
    ['leads/dupL', 'appointmentHeldAt,appointmentSetAt,closedAt,soldTier,soldTierAt,soldTierSource,stage,stageHistory,stageRole,stageStartedAt,updatedAt'],
    ['notes/spine-dupL__deal_accepted__deal_DEALROOM01', 'createdAt,createdBy,event,leadId,source,text,type,userId'],
    ['leads/dupL/tasks/stage-contract_signed-create_job', 'actionId,actionKind,createdAt,createdBy,done,dueDate,notes,source,stageKey,text,title'],
    ['estimates/E1', 'signedPrice'],
    ['invoices/depdraft_dupL_job', 'amountPaid,autoDraft,balanceDue,companyId,createdAt,createdBy,customerEmail,customerId,customerName,customerPhone,depositAmount,depositPaid,depositRepNote,depositTerms,dueDate,emergencyServices,estimateId,items,jobId,kyInsuranceHold,leadId,milestoneAmount,milestoneReleased,notes,ohioHold,paidAt,sentAt,status,stripeInvoiceId,stripePaymentLink,subtotal,supplementTotal,tax,taxRate,terms,total,updatedAt,viewedAt'],
    ['leads/dupL/tasks/review-deposit-depdraft_dupL_job', 'actionId,actionKind,createdAt,createdBy,done,dueDate,invoiceId,notes,source,text,title'],
    ['leads/dupL/doc_drafts/ddraft_dupL_schedule_confirm_nj<day>', 'body,channel,companyId,createdAt,createdBy,customerName,emailKind,event,jobId,kind,label,leadId,scheduleBasis,sourceId,status,subject,to,userId'],
  ],
  openReads: ['deal_accept_tokens/<token>', 'deal_rooms/DEALROOM01', 'estimates/E1', 'deal_rooms/DEALROOM01', 'leads/dupL'],
  tapReads: ['deal_accept_tokens/<token>', 'deal_rooms/DEALROOM01', 'leads/dupL'],
};

async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { failed++; console.log('  ✗ the section stopped on an error: ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e)); }
}

(async () => {
  await section('1. what the merge moves, and what it never moves', async () => {
    let w = await world();
    const mk = (id, extra) => put('deal_accept_tokens/' + id, Object.assign(clone(tok(w)), extra));
    mk('ACCEPTEDTOKEN1', { status: 'accepted', acceptedAt: 'TS' }); mk('EXPIREDTOKEN01', { expiresAt: new TS(1) }); mk('REVOKEDTOKEN01', { expiresAt: new TS(1), revokedAt: 'TS', revokedBy: REPB });
    mk('OTHERCOMPANY01', { companyId: OTHER, ownerUid: OTHER }); mk('OTHERCOMPANY02', { companyId: OTHER }); mk('ELSEWHERETOK01', { leadId: 'lastL' });
    const before = new Map(under('deal_accept_tokens/').map((p) => [p, get(p)]));
    const dry = await merge('keepL', 'dupL', true);
    ok('the preview counts the links that would move (4: live, accepted, expired, revoked) and writes nothing', dry.repointed.deal_accept_tokens === 4 && tok(w).leadId === 'dupL', J(dry.repointed));
    const r = await merge('keepL', 'dupL');
    ok('the merge counts them too, in the answer and on the trail row', r.repointed.deal_accept_tokens === 4 && get(under('customer_merges/')[0]).repointed.deal_accept_tokens === 4, J(r.repointed));
    for (const id of [w.token, 'ACCEPTEDTOKEN1', 'EXPIREDTOKEN01', 'REVOKEDTOKEN01']) {
      const a = get('deal_accept_tokens/' + id), b = before.get('deal_accept_tokens/' + id);
      const rest = (x) => { const y = clone(x); delete y.leadId; delete y.mergedFromLeadId; delete y.pathLeadId; return J(y); };
      ok('...' + (id === w.token ? 'the live link' : id) + ': names the kept customer and where it came from; owner, company, status, expiry and prices untouched', a.leadId === 'keepL' && a.mergedFromLeadId === 'dupL' && a.pathLeadId === 'dupL' && rest(a) === rest(b), J(a));
    }
    for (const id of ['OTHERCOMPANY01', 'OTHERCOMPANY02', 'ELSEWHERETOK01']) ok('...' + id + ' did not move', J(get('deal_accept_tokens/' + id)) === J(before.get('deal_accept_tokens/' + id)));
    const dead = await open({ token: 'EXPIREDTOKEN01' }), done = await open({ token: 'ACCEPTEDTOKEN1' });
    ok('a moved link that had expired or was used is still refused (moving revives nothing)', dead.code === 410 && done.code === 410);
    await merge('lastL', 'keepL');
    ok('a second merge moves it on: the last customer, the latest step, the first customer it was made for', tok(w).leadId === 'lastL' && tok(w).mergedFromLeadId === 'keepL' && tok(w).pathLeadId === 'dupL' && tok(w).ownerUid === REPB);

    // A deal saved before the rep's claims loaded carries his own uid as its company (close-board.js), and a fresh link copies it.
    w = await world({ room: { companyId: REPB }, mint: 'fresh' });
    ok('a fresh link on such a deal names the rep himself as its company', tok(w).companyId === REPB && tok(w).ownerUid === REPB);
    await merge('keepL', 'dupL');
    ok('...the link and its deal room name no company of ours, so neither moves (same rule for both)', tok(w).leadId === 'dupL' && room().leadId === 'dupL');
    w = await world(); put('deal_accept_tokens/SELFSTAMPOTHER', Object.assign(clone(tok(w)), { ownerUid: OTHER, companyId: OTHER }));
    put('deal_rooms/OTHERROOM1', { userId: OTHER, companyId: OTHER, leadId: 'dupL', status: 'sent' });
    await merge('keepL', 'dupL');
    ok('...a stranger\'s own-uid link and deal on the same lead id stay', get('deal_accept_tokens/SELFSTAMPOTHER').leadId === 'dupL' && get('deal_rooms/OTHERROOM1').leadId === 'dupL');
  });

  await section('2. acceptance on a moved link', async () => {
    for (const mint of ['rep', 'fresh']) for (const [what, keeper] of [['cross rep (the owner keeps him)', OWNER], ['same rep', REPB]]) {
      const w = await world({ keeper, mint }); await merge('keepL', 'dupL');
      const r = await accept(w), e = get('estimates/E1');
      ok(mint + ' link, ' + what + ': accepted, and the date, cancel-by, package, value and stage are on the kept customer', r.code === 200 && J(landed()) === ALL, r.code + ' ' + J(r.body) + J(landed()));
      ok('...one bell, to the kept customer\'s rep, on the kept customer', bellIs(keeper, 'keepL'), J(bells('deal_accepted')));
      ok('...the package reached the link\'s own estimate (still rep B\'s) and its price is locked at $16,000', e.acceptedTierApplied === true && e.grandTotal === 16000 && e.userId === REPB && !!e.signedPrice && e.signedPrice.totalCents === 1600000, J(e));
      ok('...the deal room is accepted, the link is burned, the trashed duplicate got nothing', room().status === 'accepted' && tok(w).status === 'accepted' && !kept('dupL').cancelBy && !kept('dupL').acceptedTier && !kept('dupL').scheduledDate);
      ok('...a second submit is refused', (await accept(w)).code === 409);
      ok('...the deposit draft is the kept customer\'s', under('invoices/').map(get).every((i) => i.leadId === 'keepL') && under('invoices/').length === 1, J(under('invoices/').map(get)));
    }
    let w = await world(); await merge('keepL', 'dupL'); await merge('lastL', 'keepL');
    let r = await accept(w);
    ok('a chain of merges: everything on the last customer, the bell to his rep', r.code === 200 && J(landed('lastL')) === ALL && bellIs(REPC, 'lastL'), J(landed('lastL')) + J(bells('deal_accepted')));
    w = await world({ keepLead: { scheduledDate: '2027-01-05' } }); await merge('keepL', 'dupL'); r = await accept(w);
    ok('a date somebody typed on the kept customer is never written over', r.code === 200 && kept().scheduledDate === '2027-01-05' && kept().acceptedTier === 'best');
    w = await world({ keepLead: { stage: 'install_in_progress' } }); await merge('keepL', 'dupL'); r = await accept(w);
    ok('a kept customer further along is never moved back', r.code === 200 && kept().stage === 'install_in_progress');
    w = await world({ room: { companyId: REPB }, mint: 'fresh' }); await merge('keepL', 'dupL'); r = await accept(w);
    ok('a deal saved under the rep\'s own uid (neither row moved): accepted as before, his own bell, nothing on the kept customer', r.code === 200 && bellIs(REPB, 'dupL') && !kept().acceptedTier);
    w = await world({ room: { companyId: undefined } }); await merge('keepL', 'dupL');
    ok('a deal room with no company stays on the duplicate while its link moves', room().leadId === 'dupL' && tok(w).leadId === 'keepL');
    r = await accept(w);
    ok('...the acceptance settles it: the room names the kept customer and everything lands there', r.code === 200 && room().leadId === 'keepL' && J(landed()) === ALL && get('estimates/E1').signedPrice.totalCents === 1600000, J(room()) + J(landed()));
  });

  await section('3. an estimate already signed is refused on a merged customer', async () => {
    const SIGNED = { signatureStatus: 'signed' };
    let w = await world({ est: SIGNED });
    ok('control, nobody merged: refused (410, already_signed)', (await accept(w)).body.code === 'already_signed' && (await open(w)).code === 410);
    for (const mint of ['rep', 'fresh']) for (const [what, how] of [['moved link', merge], ['link left by an older merge', null]]) {
      w = await world({ est: SIGNED, mint }); if (how) await how('keepL', 'dupL'); else await olderMerge(w);
      const g = await open(w), r = await accept(w);
      ok(mint + ', ' + what + ': no second signature (410, already_signed), nothing burned or written', r.code === 410 && r.body.code === 'already_signed' && tok(w).status === 'pending' && room().status !== 'accepted' && !bells('deal_accepted').length, r.code + J(r.body));
      ok('...and the page is not offered either', g.code === 410 && /already signed/.test(g.body), g.code);
    }
    w = await world({ est: SIGNED }); await olderMerge(w); await merge('lastL', 'keepL');
    ok('an older merge followed by a new one (link on the first customer, estimate on the third): refused', (await accept(w)).code === 410);
    w = await world({ est: SIGNED }); await merge('keepL', 'dupL'); store.get('estimates/E1').leadId = 'dupL';
    ok('the other way round (link moved, estimate left on the duplicate): refused', (await accept(w)).code === 410);
    under('customer_merges/').forEach((k) => store.delete(k));
    ok('...on the link\'s own server-written stamp, even with the trail gone', (await accept(w)).code === 410);
    w = await world({ est: SIGNED }); put('leads/fourL', lead(OWNER)); await merge('keepL', 'dupL'); await merge('lastL', 'keepL'); await merge('fourL', 'lastL'); store.get('estimates/E1').leadId = 'keepL';
    ok('...and through a longer chain, the estimate left half-way: refused', tok(w).leadId === 'fourL' && (await accept(w)).code === 410);
    w = await world({ est: SIGNED }); await olderMerge(w); under('customer_merges/').forEach((k) => { store.get(k).companyId = OTHER; }); store.get('estimates/E1').companyId = OTHER;
    ok('an estimate that names another company does not bring that company\'s trail into it', (await accept(w)).code === 200);
    w = await world({ est: SIGNED, mint: 'fresh', room: { companyId: REPB } }); await olderMerge(w);
    ok('an older link whose company is the rep\'s own uid: refused', (await accept(w)).code === 410);
    w = await world({ est: SIGNED }); await olderMerge(w); failReads.add('customer_merges');
    let r = await accept(w);
    ok('the merge trail cannot be read: nothing is signed on a guess (500, try again), the link stays live', r.code === 500 && tok(w).status === 'pending' && room().status === 'sent', r.code);
    failReads.clear(); r = await accept(w); ok('...and once it can be read: refused', r.code === 410);
    w = await world({ est: SIGNED }); store.get('estimates/E1').leadId = 'lastL';
    ok('an estimate the rep moved to an unrelated customer refuses nobody, as before', (await accept(w)).code === 200);
    w = await world({ est: SIGNED }); await olderMerge(w); under('customer_merges/').forEach((k) => { store.get(k).companyId = OTHER; });
    ok('another company\'s trail row proves nothing (as before the merge code knew the link)', (await accept(w)).code === 200);
    const est = estimate(REPB, 'dupL'); est.signedPrice = { fields: CER.signedPriceSnapshot(est), fingerprint: CER.pricedFingerprint(est), totalCents: 1100000 };
    w = await world({ est: Object.assign({}, est, { signatureStatus: 'signed', signedPrice: Object.assign({}, est.signedPrice, { fingerprint: 'an-older-version' }) }) }); await merge('keepL', 'dupL');
    ok('a revision out for a NEW signature can still be signed', (await accept(w)).code === 200);
  });

  await section('4. the stale price, the package check, the portal link on the refusal', async () => {
    for (const older of [false, true]) {
      const n = older ? 'older link' : 'moved link';
      let w = await world(); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      Object.assign(store.get('estimates/E1'), { prices: { good: 11500, better: 12000, best: 17000 } });
      let r = await accept(w);
      ok(n + ': a price that moved is still refused with the current one and what is due at signing', r.code === 409 && r.body.code === 'price_changed' && r.body.tierPrice === 17000 && r.body.depositDue === 5100 && tok(w).status === 'pending', J(r.body));
      r = await accept(w, { confirmPrice: 17000 });
      ok('...and accepted once confirmed, at $17,000, on the kept customer', r.code === 200 && kept().acceptedPrice === 17000 && kept().jobValue === 17000, r.code);
      w = await world({ est: { mode: null }, keepLead: { state: 'KY', address: '9 Main St, Covington, KY 41011', jobType: 'insurance', claimNumber: 'C-1' } }); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      store.get('estimates/E1').prices.best = 17000; r = await accept(w);
      ok('...the money due at signing follows the kept customer (a Kentucky insurance job: $0)', r.code === 409 && r.body.depositDue === 0, J(r.body));
      w = await world({ est: { priceMode: 'line-item', prices: null, rows: [{ code: 'A', retailTotal: 12000 }] }, mint: 'fresh' }); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      ok(n + ': a package the estimate cannot be rebuilt at is still refused', (await accept(w)).code === 400);
      w = await world({ est: { signatureStatus: 'signed' } });
      const portal = (id, leadId, uid, co) => put('portal_tokens/' + id, { leadId, ownerUid: uid, companyId: co, expiresAt: new TS(Date.now() + 9e8), uses: 0 });
      portal('PORTALOFREPB01', 'dupL', REPB, CO); portal('PORTALOTHERCO1', 'dupL', OTHER, OTHER);
      if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      ok(n + ': the refusal page still offers this homeowner\'s own project page', /portal\.html\?token=PORTALOFREPB01/.test((await open(w)).body));
      store.delete('portal_tokens/PORTALOFREPB01'); portal('PORTALOFKEEP01', 'keepL', OWNER, CO);
      ok('...or the kept customer\'s, when that is the only one, never another company\'s', /token=PORTALOFKEEP01/.test((await open(w)).body));
    }
  });

  await section('5. the "Check my rate" tap and the view alert', async () => {
    for (const older of [false, true]) for (const [what, keeper] of [['cross rep', OWNER], ['same rep', REPB]]) {
      const n = (older ? 'older link, ' : 'moved link, ') + what;
      let w = await world({ keeper, keepLead: { stage: 'inspected' } }); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      const r = await tap(w), rows = under('leads/keepL/activity/').map(get).filter((a) => a.type === 'financing_prequal_started');
      ok(n + ': the tap is one timeline row on the kept customer, his rep\'s, and he moves to Pre-Qual Sent', r.logged && r.moved && rows.length === 1 && rows[0].userId === keeper && kept().stage === 'prequal_sent' && !under('leads/dupL/activity/').length, J(r));
      w = await world({ keeper }); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      const g = await open(w), b = bells('estimate_viewed');
      ok(n + ': the page opens and "they opened it" goes to the kept customer\'s rep', g.code === 200 && b.length === 1 && b[0].userId === keeper && b[0].leadId === 'keepL' && pushes.join() === keeper && kept().lastViewedVia === 'deal_room', J(b));
    }
    const w = await world({ room: { packetPhotoIds: ['photo_01'] } });
    put('photos/photo_01', { userId: REPB, companyId: CO, leadId: 'dupL', storagePath: 'photos/' + REPB + '/a.jpg' }); await merge('keepL', 'dupL');
    ok('the packet photos are still judged on the link\'s own rep and still ride a moved link', /\/photo\/0"/.test((await open(w)).body));
  });

  await section('6. links left on the duplicate by older merges', async () => {
    let w = await world(); await olderMerge(w);
    let r = await accept(w);
    ok('everything lands on the kept customer and his rep is told', r.code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL') && !kept('dupL').acceptedTier, J(landed()) + J(bells('deal_accepted')));
    w = await world(); await olderMerge(w); await merge('lastL', 'keepL'); r = await accept(w);
    ok('through a chain', r.code === 200 && J(landed('lastL')) === ALL && bellIs(REPC, 'lastL'), J(landed('lastL')));
    w = await world({ mint: 'fresh', room: { companyId: REPB } }); await olderMerge(w); store.get('deal_rooms/' + ROOM).leadId = 'keepL'; r = await accept(w);
    ok('a link whose company is the rep\'s own uid, on a deal he linked to the kept customer himself', r.code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL'), J(landed()));
    w = await world({ mint: 'fresh', keepLead: { stage: 'inspected' }, room: { companyId: REPB } }); await olderMerge(w); store.get('deal_rooms/' + ROOM).leadId = 'keepL';
    ok('...and its "Check my rate" tap', (await tap(w)).moved === true && kept().stage === 'prequal_sent');
    w = await world(); await olderMerge(w); store.delete('leads/dupL'); r = await accept(w);
    ok('the duplicate already removed from Trash', r.code === 200 && J(landed()) === ALL);
  });

  await section('7. forged and unproven', async () => {
    const quiet = (id) => J(landed(id)) === J({ date: undefined, cancelBy: false, tier: undefined, value: undefined, stage: 'estimate_sent_cash' }) || J(landed(id));
    let w = await world(); store.get('leads/dupL').mergedInto = 'keepL'; store.get('deal_rooms/' + ROOM).leadId = 'keepL'; store.get('deal_rooms/' + ROOM).mergedFromLeadId = 'dupL';
    let r = await accept(w);
    ok('a deal room and a mergedInto the client wrote, no merge behind them: the link\'s own customer and rep, the other customer untouched', r.code === 200 && quiet('keepL') === true && kept('dupL').acceptedTier === 'best' && bellIs(REPB, 'dupL'), J(landed('keepL')) + J(bells('deal_accepted')));
    ok('...and the client\'s deal room row is not rewritten', room().leadId === 'keepL');
    w = await world(); store.get('deal_rooms/' + ROOM).leadId = 'keepL'; await tap(w); await open(w);
    ok('...the tap and the view alert too', under('leads/keepL/activity/').length === 0 && under('leads/dupL/activity/').length === 1 && bells('estimate_viewed')[0].leadId === 'dupL');
    w = await world(); await olderMerge(w); under('customer_merges/').forEach((k) => { store.get(k).companyId = OTHER; }); r = await accept(w);
    ok('older link, the trail row is another company\'s: as before (accepted, the link\'s own rep, nothing on the kept customer)', r.code === 200 && quiet('keepL') === true && bellIs(REPB, 'dupL'));
    w = await world(); await olderMerge(w); store.get('deal_accept_tokens/' + w.token).companyId = OTHER; r = await accept(w);
    ok('a link that names another company, though its rep is one of ours: never redirected', r.code === 200 && quiet('keepL') === true && bellIs(REPB, 'dupL'));
    w = await world(); await olderMerge(w); failReads.add('customer_merges'); r = await accept(w);
    ok('older link, the trail cannot be read: the acceptance still stands, as before', r.code === 200 && room().status === 'accepted' && bellIs(REPB, 'dupL'), r.code);

    for (const older of [false, true]) {
      const n = older ? 'older link' : 'moved link'; const go = async (x) => (older ? olderMerge(x) : merge('keepL', 'dupL'));
      for (const [what, brk] of [['cannot be read', () => failReads.add('users/' + REPC)], ['is in another company', () => put('users/' + REPC, { companyId: OTHER })], ['has no record', () => store.delete('users/' + REPC)]]) {
        w = await world({ keeper: REPC }); await go(w); brk(); r = await accept(w);
        ok(n + ', the kept customer\'s rep ' + what + ': accepted, and the bell stays with the link\'s own rep', r.code === 200 && room().status === 'accepted' && bells('deal_accepted')[0].userId === REPB, r.code + J(bells('deal_accepted')));
        ok('...no date or package is written on a customer whose rep is unproven', !kept().scheduledDate && !kept().acceptedTier);
      }
      for (const [what, l] of [['another company', { userId: OTHER, companyId: OTHER, stage: 'inspected' }], ['another account with no company on the lead', { userId: OTHER, stage: 'inspected' }]]) {
        w = await world(); await go(w); put('leads/keepL', l); await tap(w); await open(w); r = await accept(w);
        ok(n + ', the kept lead id created again by ' + what + ': not one byte of it is written, the bell stays with the link\'s own rep', r.code === 200 && J(get('leads/keepL')) === J(l) && under('leads/keepL/').every((k) => k.startsWith('leads/keepL/jobs/')) && bells('deal_accepted')[0].userId === REPB, J(get('leads/keepL')) + under('leads/keepL/'));
      }
      w = await world(); await go(w); store.get('leads/keepL').deleted = true; r = await accept(w);
      ok(n + ', the kept customer is in Trash: accepted, nothing written on him but what a deleted customer always got', r.code === 200 && !kept().acceptedTier && !kept().scheduledDate && kept().stage === 'estimate_sent_cash' && bells('deal_accepted')[0].userId === REPB);
    }
    w = await world(); await merge('keepL', 'dupL'); failReads.add('leads/keepL'); r = await accept(w);
    ok('the kept customer cannot be read at all: the acceptance is recorded and the link\'s own rep is told', r.code === 200 && room().status === 'accepted' && tok(w).status === 'accepted' && bellIs(REPB, 'keepL'), r.code + J(r.body));
  });

  await section('8. a deal with no estimate of its own', async () => {
    for (const older of [false, true]) {
      const n = older ? 'older link' : 'moved link';
      let w = await world({ noEstimate: true, keeper: REPB, dupLead: { primaryEstimateId: 'E1' }, keepLead: { primaryEstimateId: 'E9', jobValue: 2300 } });
      put('estimates/E9', estimate(REPB, 'keepL', { prices: { best: 2300 }, grandTotal: 2300, tier: 'best', selectedTier: 'best' }));
      const e9 = J(get('estimates/E9'));
      if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      const r = await accept(w);
      ok(n + ': the package goes on the estimate of the customer the deal was made for, price locked there', r.code === 200 && get('estimates/E1').grandTotal === 16000 && !!get('estimates/E1').signedPrice, r.code + J(get('estimates/E1')));
      ok('...the kept customer\'s own estimate and its job value are untouched', J(get('estimates/E9')) === e9 && kept().jobValue === 2300 && kept().acceptedTier === 'best', J(get('estimates/E9')) + J(landed()));
      w = await world({ noEstimate: true, keeper: REPB, keepLead: { primaryEstimateId: 'E9', jobValue: 2300 } }); put('estimates/E9', estimate(REPB, 'keepL', { prices: { best: 2300 }, grandTotal: 2300, tier: 'best', selectedTier: 'best' }));
      if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      await accept(w);
      ok(n + ': nobody can say which estimate it was: nothing is put on, locked on or billed from the kept customer\'s own', get('estimates/E9').grandTotal === 2300 && !get('estimates/E9').signedPrice && !under('invoices/').length && !get('estimates/E9').acceptedTier && kept().jobValue === 2300 && kept().acceptedTier === 'best', J(get('estimates/E9')));
      w = await world({ noEstimate: true }); if (older) await olderMerge(w); else await merge('keepL', 'dupL');
      ok(n + ': no estimate anywhere, the package is recorded on the kept customer', (await accept(w)).code === 200 && J(landed()) === ALL && !('estimateId' in room()), J(landed()));
    }
  });

  await section('9. links minted after the merge on a deal the merge moved', async () => {
    let w = await world(); await merge('keepL', 'dupL');
    w.token = await freshLink(OWNER, 'keepL');
    ok('the fresh link is stamped as a merged one, on the trail\'s word', tok(w).leadId === 'keepL' && tok(w).ownerUid === REPB && tok(w).mergedFromLeadId === 'dupL', J(tok(w)));
    let r = await accept(w); ok('...accepted: the kept customer and his rep', r.code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL'), J(landed()) + J(bells('deal_accepted')));
    w = await world(); await merge('keepL', 'dupL'); w.token = await repLink(); r = await accept(w);
    ok('rep B sends his own deal again from the Close Board: the same', tok(w).mergedFromLeadId === 'dupL' && r.code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL'));
    w = await world(); Object.assign(store.get('deal_rooms/' + ROOM), { leadId: 'keepL', mergedFromLeadId: 'dupL' });
    const t1 = await repLink(), t2 = await freshLink(OWNER, 'keepL');
    ok('a stamp the client wrote on the deal, no merge behind it: neither mint copies it', !('mergedFromLeadId' in get('deal_accept_tokens/' + t1)) && !('mergedFromLeadId' in get('deal_accept_tokens/' + t2)));
    failReads.add('customer_merges'); w.token = await freshLink(OWNER, 'keepL');
    ok('...and a trail that cannot be read never stops the link being made', !!tok(w) && !('mergedFromLeadId' in tok(w)));
  });

  await section('10. lead clean-up', async () => {
    const removeLead = async (id) => { const d = get('leads/' + id); store.delete('leads/' + id); await LAC.onLeadDeleted.run({ params: { leadId: id }, time: new Date().toISOString(), data: { data: () => d, updateTime: OLD } }); };
    let w = await world(); await merge('keepL', 'dupL'); const row = J(tok(w)); await removeLead('dupL');
    ok('the duplicate leaves Trash: the moved link, its deal room and its page stay', J(tok(w)) === row && !!room() && objects.has('deal_rooms/' + REPB + '/' + ROOM + '.html'));
    ok('...and it can still be accepted, on the kept customer', (await accept(w)).code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL'));
    const fate = async (leadId) => { await removeLead(leadId); const r = [!!tok(w), !!room(), (await open(w)).code, (await accept(w)).code].join(); return r; };
    w = await world(); const own = await fate('dupL');
    w = await world(); await merge('keepL', 'dupL'); const moved = await fate('keepL');
    ok('the kept customer is deleted: a moved link meets the same fate as a customer\'s own link', own === moved, own + ' / ' + moved);
  });

  await section('11. the control: a customer nobody merged', async () => {
    const w = await world({ keeper: OWNER }); reads = []; writes = [];
    const r = await accept(w);
    const seen = J(reads.map((p) => p.replace(w.token, '<token>'))), day = (p) => p.replace(/20\d{6}/, '<day>'), wrote = J(writes.map(([p, k]) => [day(p.replace(w.token, '<token>').replace(/auto\d+/, 'auto')), k]));
    ok('accepted, on his own card, his own rep told', r.code === 200 && J(landed('dupL')) === ALL && bellIs(REPB, 'dupL'));
    ok('the reads of an acceptance, in order, are exactly what they were', seen === J(CONTROL.acceptReads), seen);
    ok('the writes of an acceptance (document, fields), in order, are exactly what they were', wrote === J(CONTROL.acceptWrites), wrote);
    const v = await world(); reads = []; await open(v);
    ok('the reads of a page view too', J(reads.map((p) => p.replace(v.token, '<token>'))) === J(CONTROL.openReads), J(reads.map((p) => p.replace(v.token, '<token>'))));
    reads = []; await tap(v);
    ok('and of a "Check my rate" tap', J(reads.map((p) => p.replace(v.token, '<token>'))) === J(CONTROL.tapReads), J(reads.map((p) => p.replace(v.token, '<token>'))));
    ok('an ordinary link carries no merge stamp', !('mergedFromLeadId' in tok(v)) && !('pathLeadId' in tok(v)));
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

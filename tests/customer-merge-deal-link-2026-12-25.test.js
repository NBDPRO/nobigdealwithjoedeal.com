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
 *  12  another rep's estimate saved with no company, or with his own uid as the company: priced, locked, billed, and never signed twice
 *  13  the second signature again: every company the link and the estimate can name, and a chain too long to follow
 *  14  a kept customer whose card names no company
 *  15  a deal with no estimate: the link in hand, sent again, a chain, the duplicate gone from Trash
 *  16  a deal room on a third customer
 *  17  known limits, pinned
 *  18  the rep's own deal rooms (no company, or his own uid as the company): two links on one estimate, made after the merge
 *  19  accepting on a merged customer closes the same estimate's other open contracts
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
  where(f, op, v) { return new Q(this.path, this.filters.concat([[f, v, op]]), this.lim, this.after); }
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
      if (this.filters.every(([f, v, op]) => (op === 'in' ? v.includes(d[f]) : d[f] === v))) docs.push(new Snap(new Ref(p), d));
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
  if (file === PUSH) return { isNotificationEnabled: async () => true, sendCustomNotification: async (uid, t, b, data) => { pushes.push(uid); if (data && data.kind === 'deal_accepted') accPushes.push(uid + ' ' + data.leadId); } };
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
const MADE = Date.now();   // one time for every estimate: a quote older than its own last day gets no link
const estimate = (uid, leadId, extra) => Object.assign({ userId: uid, companyId: CO, leadId, priceMode: 'per-sq', prices: { good: 11500, better: 12000, best: 16000 }, tier: 'better', selectedTier: 'better', grandTotal: 12000, subtotal: 12000, tax: 0, taxRate: 0, mode: 'cash', createdAt: MADE }, extra || {});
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
  if (w.ownCo) store.get('deal_accept_tokens/' + w.token).companyId = REPB;   // a fresh link sent before 2026-12-29 copied the deal room's company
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
// The date they asked for is a request on the customer (deal-date-request.js), never the scheduled date.
const landed = (id) => { const l = kept(id), ask = under('leads/' + (id || 'keepL') + '/activity/').map(get).find((a) => a.type === 'install_date_requested'); return { date: ask && !l.scheduledDate ? ask.requestedDate : l.scheduledDate, cancelBy: /^\d{4}-\d\d-\d\d$/.test(l.cancelBy || ''), tier: l.acceptedTier, value: l.jobValue, stage: l.stage }; };
const ALL = J({ date: DATE, cancelBy: true, tier: 'best', value: 16000, stage: 'contract_signed' });
const accPushes = []; // the phone push of an acceptance (customer-action-push.js): it goes where the bell goes
const bellIs = (uid, leadId) => accPushes[accPushes.length - 1] === uid + ' ' + leadId && bellOnly(uid, leadId);
const bellOnly = (uid, leadId) => { const b = bells('deal_accepted'); return b.length === 1 && b[0].userId === uid && b[0].leadId === leadId; };

// Recorded by running section 11 on the functions as they were BEFORE this change (f41a14ca43a).
const CONTROL = {
  // The two feature_flags reads are main's "Estimate signed" log line (change-order-signed.js logEstimateSigned, #3872), added 2026-12-30.
  // The lead and five lists after the first estimate read are main's one-signature rule (signed-work.js, #3906), added 2026-12-31:
  // main without this change reads exactly the same. So are the lead and lists at the very end (closeReplaced).
  acceptReads: ['deal_accept_tokens/<token>', 'deal_rooms/DEALROOM01', 'estimates/E1', 'leads/dupL', 'estimates?', 'deal_rooms?', 'esign_envelopes?', 'doc_sign_tokens?', 'leads/dupL/documents?', 'estimates/E1', 'estimates/E1', 'leads/dupL', 'leads/dupL', 'leads/dupL', 'leads/dupL', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'invoices?', 'companyProfile/companyCo1', 'job_events/dupL__deal_accepted__deal_DEALROOM01', 'leads/dupL', 'leads/dupL/tasks/stage-contract_signed-create_job', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'feature_flags/_default', 'feature_flags/repBUid7', 'leads/dupL', 'deal_rooms/DEALROOM01', 'estimates/E1', 'companyProfile/companyCo1', 'invoices?', 'leads/dupL/progress_plans/E1', 'invoices/depdraft_dupL_job', 'leads/dupL/tasks/stage-contract_signed-collect_deposit', 'leads/dupL/tasks/review-deposit-depdraft_dupL_job', 'leads/dupL', 'companyProfile/companyCo1', 'esign_envelopes?', 'doc_sign_tokens?', 'leads/dupL', 'estimates?', 'deal_rooms?', 'esign_envelopes?', 'doc_sign_tokens?', 'leads/dupL/documents?'],
  acceptWrites: [
    ['deal_accept_tokens/<token>', 'acceptedAt,status'],
    ['deal_rooms/DEALROOM01', 'acceptedAt,acceptedEvidence,acceptedFinancing,acceptedPrice,acceptedSignature,acceptedTier,acceptedVia,scheduledInstallDate,status'],
    ['deal_rooms/DEALROOM01', 'cancelBy'],
    ['leads/dupL', 'cancelBy,cancelPacketStale'],
    ['deal_rooms/DEALROOM01', 'acceptedEvidence.clauseIds'],
    ['leads/dupL/activity/install-date-DEALROOM01', 'createdAt,dealId,label,message,requestedDate,type,userId'],
    ['notifications/auto', 'createdAt,leadId,message,priority,read,title,type,userId'],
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
  openReads: ['deal_accept_tokens/<token>', 'deal_rooms/DEALROOM01', 'estimates/E1', 'leads/dupL', 'estimates?', 'deal_rooms?', 'esign_envelopes?', 'doc_sign_tokens?', 'leads/dupL/documents?', 'deal_rooms/DEALROOM01', 'leads/dupL'],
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
    ok('a fresh link on such a deal names the customer\'s company', tok(w).companyId === CO && tok(w).ownerUid === REPB);
    store.get('deal_accept_tokens/' + w.token).companyId = REPB;   // the ones made before that named the rep himself
    await merge('keepL', 'dupL');
    ok('...the deal room moves on the maker\'s proof; that link row stays and is resolved through the room and the trail', tok(w).leadId === 'dupL' && room().leadId === 'keepL' && room().mergedFromLeadId === 'dupL');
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
      ok('...the same request sent again gets a plain yes and records nothing twice; another signature is refused', (await accept(w)).code === 200 && bells('deal_accepted').length === 1 && (await accept(w, { signature: SIG + 'AAAA' })).code === 409);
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
    ok('a deal saved under the rep\'s own uid: everything lands on the kept customer, the bell to his rep', r.code === 200 && bellIs(OWNER, 'keepL') && J(landed()) === ALL, J(landed()));
    w = await world({ room: { companyId: undefined } }); await merge('keepL', 'dupL');
    ok('a deal room with no company moves with its link', room().leadId === 'keepL' && tok(w).leadId === 'keepL');
    Object.assign(store.get('deal_rooms/' + ROOM), { leadId: 'dupL' }); delete store.get('deal_rooms/' + ROOM).mergedFromLeadId;   // ...or was left behind by an older merge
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

  await section('3b. one signature for one piece of work, across a merge (signed-work.js, #3906)', async () => {
    const roof = { trades: ['roofing'] }, DAY = 86400000;
    const other = (uid, leadId, extra) => put('estimates/E2', estimate(uid, leadId, Object.assign({}, roof, { createdAt: MADE - 9 * DAY }, extra)));
    const signed = { signatureStatus: 'signed', signedAt: MADE - DAY };
    for (const older of [false, true]) {
      const n = older ? 'older link' : 'moved link', go = (w) => (older ? olderMerge(w) : merge('keepL', 'dupL'));
      let w = await world({ est: roof }); other(OWNER, 'keepL', signed); await go(w);
      let g = await open(w), r = await accept(w);
      ok(n + ': the kept customer already signed for this roof, so the duplicate\'s link takes no second signature', r.code === 410 && r.body.code === 'already_signed' && tok(w).status === 'pending' && room().status === 'sent' && !bells('deal_accepted').length, r.code + J(r.body));
      ok('...and its page says so', g.code === 410 && /of the same kind, is already signed/i.test(g.body), g.code);
      w = await world({ est: roof }); other(OWNER, 'keepL', Object.assign({}, signed, { trades: ['gutters'] })); await go(w); r = await accept(w);
      ok(n + ': gutters signed on the kept customer leave the roof open', r.code === 200 && J(landed()) === ALL, r.code + J(r.body));
      w = await world({ est: Object.assign({ separateWork: true }, roof) }); other(OWNER, 'keepL', signed); await go(w); r = await accept(w);
      ok(n + ': so does a roof the rep marked as separate work', r.code === 200, r.code + J(r.body));
      w = await world({ est: roof }); other(OTHER, 'keepL', Object.assign({}, signed, { companyId: OTHER })); await go(w); r = await accept(w);
      ok(n + ': another company\'s signed estimate under that id refuses nobody', r.code === 200, r.code + J(r.body));
      w = await world({ est: roof }); store.get('estimates/E1').customerHidden = true; await go(w); r = await accept(w);   // hidden after the link was made: making one shows it again
      ok(n + ': an estimate the rep stopped sharing cannot be signed', r.code === 410 && r.body.code === 'not_shared' && tok(w).status === 'pending', r.code + J(r.body));
      for (const [who, uid, co] of [['the kept rep\'s', OWNER, CO], ['the other rep\'s, saved with no company', REPB, undefined]]) {
        w = await world({ est: roof }); other(uid, 'keepL', { companyId: co });
        put('doc_sign_tokens/LINK2', { leadId: 'keepL', docId: 'D2', ownerUid: uid, companyId: CO, status: 'pending', docType: 'contract', mintedAt: new TS(MADE - 5 * DAY), priceSnapshot: { estimateId: 'E2', mintedAtMs: MADE - 5 * DAY } });
        await go(w); r = await accept(w);
        ok(n + ': once signed, ' + who + ' open contract link for the same roof closes', r.code === 200 && get('doc_sign_tokens/LINK2').status === 'superseded', r.code + J(get('doc_sign_tokens/LINK2')));
      }
    }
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
    // Since #3906 what else a customer signed is read first, and nothing is signed on a guess.
    ok('the kept customer cannot be read at all: nothing is signed, the link stays live to try again', r.code === 500 && room().status === 'sent' && tok(w).status === 'pending' && !bells('deal_accepted').length, r.code + J(r.body));
    failReads.clear(); r = await accept(w);
    ok('...and the next try goes through, on the kept customer', r.code === 200 && J(landed()) === ALL && bellIs(OWNER, 'keepL'), r.code + J(r.body));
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

  // ── second review (2026-12-25) ───────────────────────────────────────────
  const E1 = () => get('estimates/E1'), E9 = () => get('estimates/E9'), invoices = () => under('invoices/').map(get);
  const locked = (e, dollars) => !!e.signedPrice && e.signedPrice.totalCents === dollars * 100;
  const go = async (w, older) => (older ? olderMerge(w) : merge('keepL', 'dupL'));
  const dealAgain = async (id, leadId) => {   // a second deal room rep B made on the same estimate, and its link
    put('deal_rooms/' + id, Object.assign(get('deal_rooms/' + ROOM), { leadId, status: 'sent' })); objects.set('deal_rooms/' + REPB + '/' + id + '.html', Buffer.from('<html></html>'));
    return { token: (await DEAL.createDealAcceptToken.run({ auth: auth(REPB), data: { dealId: id }, rawRequest: { headers: {} } })).token };
  };

  await section('12. another rep\'s estimate, saved with no company or (his claims had not loaded) with his own uid as the company', async () => {
    for (const [shape, co] of [['no company', undefined], ['his own uid as the company', REPB]]) for (const keeper of co ? [OWNER, REPB] : [OWNER]) for (const older of [false, true]) for (const [what, after] of [['', () => {}], [', rep B has left since', () => store.delete('users/' + REPB)]]) {
      if (keeper === REPB && older && what) continue;   // the kept rep himself cannot be proven, so an older link stays with the duplicate, whatever the estimate names
      const n = shape + (keeper === REPB ? ', one rep has both customers' : '') + ', ' + (older ? 'older link' : 'moved link') + what;
      const w = await world({ keeper, est: { companyId: co } }), second = await dealAgain('DEALROOM02', 'dupL');
      await go(w, older); after();
      const r = await accept(w), inv = invoices();
      ok(n + ': the package is on the estimate, its price is locked at $16,000 and the $4,800 deposit is drafted on the kept customer', r.code === 200 && E1().grandTotal === 16000 && locked(E1(), 16000) && inv.length === 1 && inv[0].total === 16000 && inv[0].depositAmount === 4800 && inv[0].leadId === 'keepL', J(E1()) + J(inv));
      ok('...nobody is told the price was not locked', !bells('price_not_locked').length && !E1().priceLockIssue, J(bells('price_not_locked')));
      const x = await accept(second, { confirmPrice: 16000 });
      ok('...and another link on the same estimate cannot take a second signature', x.code === 410 && x.body.code === 'already_signed' && bells('deal_accepted').length === 1, x.code + J(x.body));
    }
    let w = await world({ est: { companyId: undefined } }); await merge('keepL', 'dupL'); await accept(w);
    ok('a link made after the acceptance is refused too', (await accept(await dealAgain('DEALROOM02', 'keepL'))).code === 410);
    // The deal room's estimate is client-written: a stranger's estimate on it is neither locked nor billed.
    w = await world({ room: { estimateId: 'EX' }, est: { companyId: undefined } });
    for (const [what, row] of [['a stranger\'s', { userId: OTHER, leadId: 'keepL' }], ['another rep\'s own', { userId: REPC, leadId: 'keepL' }], ['rep B\'s, for somebody else,', { userId: REPB, leadId: 'lastL' }], ['rep B\'s, for nobody,', { userId: REPB }]]) {
      w = await world({ room: { estimateId: 'EX' } }); await merge('keepL', 'dupL');
      put('estimates/EX', estimate(row.userId, row.leadId, { companyId: undefined })); const was = J(get('estimates/EX'));
      ok('...' + what + ' estimate with no company: not written, not locked, not billed', (await accept(w)).code === 200 && J(get('estimates/EX')) === was && !invoices().length, J(get('estimates/EX')));
    }
    w = await world({ room: { estimateId: 'EX' } }); await merge('keepL', 'dupL'); put('estimates/EX', estimate(REPB, 'keepL', { companyId: OTHER })); await accept(w);
    ok('...rep B\'s estimate in another company\'s name: not locked, not billed', !get('estimates/EX').signedPrice && !invoices().length, J(get('estimates/EX')));
    // A line-item estimate waits for the rep's "Use it": that second step must lock and bill the same way.
    const rows = (n) => [{ code: 'A', retailTotal: n }];
    const line = { companyId: undefined, priceMode: 'line-item', prices: undefined, rows: rows(12000), tierRows: { v: 1, basis: { tier: 'better', totalCents: 1200000, rowsKey: 'A:1200000' }, tiers: { best: { rows: rows(16000), grandTotal: 16000, subtotal: 16000, tax: 0 } } } };
    const DAT = require(path.join(FN, 'deal-accepted-tier.js'));
    for (const co of [undefined, REPB]) for (const gone of [false, true]) {
      w = await world({ est: Object.assign({}, line, { companyId: co }) }); await merge('keepL', 'dupL');
      const r = await accept(w); ok('a line-item estimate: the pick is recorded and waits for the rep', r.code === 200 && E1().acceptedTier === 'best' && E1().grandTotal === 12000 && !E1().signedPrice, r.code + J(E1()));
      if (gone) put('users/' + REPB, { companyId: OTHER });
      const u = await DAT.applyHomeownerPick(db, { uid: OWNER, token: { companyId: CO, role: 'company_admin' }, estimateId: 'E1' }, { spineDeps: { FieldValue: FV, logger } });
      if (!gone) ok('...tapping "Use it" locks $16,000 and drafts the deposit', u.ok && locked(E1(), 16000) && invoices().length === 1 && invoices()[0].depositAmount === 4800, J(u) + J(E1().signedPrice));
      else ok('...an estimate whose maker is another company\'s today: applied, but not locked on his word', u.ok && !E1().signedPrice && !invoices().length, J(E1().signedPrice));
    }
    // The merge itself: the uid in companyId is only the rep's own when his users record says he is in this company.
    const alone = (o) => Object.assign({ companyId: REPB }, o || {});
    w = await world({ est: alone() }); const dry = await merge('keepL', 'dupL', true), done = await merge('keepL', 'dupL');
    ok('his own uid as the company: the preview and the merge count the estimate as moving, and its company and maker stay as written', dry.leftovers.repointed.estimates === 1 && !dry.leftovers.left.estimates && done.leftovers.repointed.estimates === 1 && E1().leadId === 'keepL' && E1().companyId === REPB && E1().userId === REPB, J(dry.leftovers) + J(E1()));
    w = await world({ est: alone(), keepLead: { userId: CO, companyId: undefined } }); await merge('keepL', 'dupL');
    ok('...onto a kept card that names no company too', E1().leadId === 'keepL', J(E1()));
    for (const [what, row, brk] of [
      ['a stranger\'s row in his own name', { userId: OTHER, companyId: OTHER }, () => {}],
      ['rep B\'s row in another company\'s name', { companyId: OTHER }, () => {}],
      ['rep B\'s row in another rep\'s name', { companyId: REPC }, () => {}],
      ['rep B is in another company today', {}, () => put('users/' + REPB, { companyId: OTHER })],
      ['rep B has no users record', {}, () => store.delete('users/' + REPB)],
      ['no maker on the row', { userId: undefined }, () => {}],
    ]) {
      w = await world(); put('estimates/EX', estimate(REPB, 'dupL', alone(row))); brk(); const was = J(get('estimates/EX')), r = await merge('keepL', 'dupL');
      ok('...' + what + ': stays where it is, counted', J(get('estimates/EX')) === was && r.leftovers.left.estimates === 1, J(get('estimates/EX')) + J(r.leftovers));
    }
    w = await world({ est: alone() }); failReads.add('users/' + REPB); const stop = await caught(merge('keepL', 'dupL'));
    ok('...his users record cannot be read: nothing is merged on a guess', !!stop.e && stop.e.code === 'unavailable' && E1().leadId === 'dupL' && !kept('dupL').mergedInto, J(E1()));
    w = await world(); [['photos', 'userId'], ['communications', 'userId'], ['notes', 'userId'], ['sms_log', 'uid']].forEach(([c, k]) => put(c + '/own1', { leadId: 'dupL', [k]: REPB, companyId: REPB })); await merge('keepL', 'dupL');
    ok('...and his photo, call tap, note and text saved the same way move too', ['photos', 'communications', 'notes', 'sms_log'].every((c) => get(c + '/own1').leadId === 'keepL' && get(c + '/own1').companyId === REPB));
    w = await world({ est: Object.assign({}, line, { userId: REPB }), keeper: OWNER }); store.get('estimates/E1').leadId = 'keepL'; Object.assign(store.get('estimates/E1'), { acceptedTier: 'best', acceptedPrice: 16000, acceptedDealId: ROOM }); store.get('deal_rooms/' + ROOM).leadId = 'keepL';
    await DAT.applyHomeownerPick(db, { uid: OWNER, token: { companyId: CO, role: 'company_admin' }, estimateId: 'E1' }, { spineDeps: { FieldValue: FV, logger } });
    ok('...a customer nobody merged keeps the answer he had', !E1().signedPrice);
  });

  await section('13. a second signature, whatever company the link and the estimate name', async () => {
    const S = { signatureStatus: 'signed' };
    for (const older of [false, true]) for (const co of [undefined, CO]) for (const roomCo of [undefined, REPB]) for (const gone of [false, true]) {
      const w = await world({ est: Object.assign({ companyId: co }, S), room: { companyId: roomCo }, mint: 'fresh', ownCo: true });
      await go(w, older); if (gone) store.delete('users/' + REPB);
      const g = await open(w), r = await accept(w);
      ok((older ? 'older' : 'new') + ' merge, link in the rep\'s own uid, estimate ' + (co ? 'with' : 'without') + ' a company, deal room ' + (roomCo ? 'in his uid' : 'without one') + (gone ? ', rep gone' : '') + ': refused', tok(w).companyId === REPB && E1().leadId === 'keepL' && r.code === 410 && g.code === 410 && tok(w).status === 'pending', r.code + ' ' + g.code);
    }
    let w = await world({ est: Object.assign({ companyId: undefined }, S), room: { companyId: undefined }, mint: 'fresh', ownCo: true }); await merge('keepL', 'dupL'); failReads.add('leads/keepL');
    let r = await accept(w); ok('the customer the estimate names cannot be read: not signed on a guess', r.code === 500 && tok(w).status === 'pending', r.code);
    w = await world({ est: Object.assign({ companyId: undefined }, S), room: { companyId: undefined }, mint: 'fresh', ownCo: true }); await merge('keepL', 'dupL'); store.delete('leads/keepL');
    ok('the customer the estimate names is gone for good, the duplicate still in Trash: refused', (await accept(w)).code === 410);
    w = await world({ est: Object.assign({ companyId: undefined }, S), room: { companyId: undefined }, mint: 'fresh', ownCo: true }); store.get('estimates/E1').leadId = 'lastL';
    ok('no merge between the two customers: accepted, as before', (await accept(w)).code === 200);
    w = await world({ est: Object.assign({ companyId: undefined }, S), room: { companyId: undefined }, mint: 'fresh', ownCo: true }); await merge('keepL', 'dupL'); under('customer_merges/').forEach((k) => { store.get(k).companyId = OTHER; });
    ok('a trail row of a company neither customer is in proves nothing', (await accept(w)).code === 200);
    for (const n of [8, 9, 11]) {
      w = await world({ est: S }); const before = tok(w); let from = 'dupL';
      for (let i = 1; i <= n; i++) { put('leads/k' + i, lead(OWNER)); await merge('k' + i, from); from = 'k' + i; }
      store.set('deal_accept_tokens/' + w.token, clone(before)); r = await accept(w);
      ok('an older link ' + n + ' merges behind its estimate: never signed again', (n <= 8 ? r.code === 410 : r.code === 500) && tok(w).status === 'pending', r.code);
    }
  });

  await section('14. a kept customer with no company on his card (the owner\'s older card: his uid is the company id)', async () => {
    const oldCard = { userId: CO, companyId: undefined };
    for (const older of [false, true]) for (const co of [CO, undefined]) {
      const n = (older ? 'older link' : 'moved link') + (co ? '' : ', the estimate has no company either');
      const w = await world({ keepLead: oldCard, est: { companyId: co } }); await go(w, older);
      const g = await open(w), v = bells('estimate_viewed'), r = await accept(w);
      ok(n + ': the date, cancel-by, package, value and stage are on him, the bell and "they opened it" go to the owner', g.code === 200 && r.code === 200 && J(landed()) === ALL && bellIs(CO, 'keepL') && v.length === 1 && v[0].userId === CO && v[0].leadId === 'keepL', J(landed()) + J(bells('deal_accepted')) + J(v));
      ok('...the price is locked and the deposit drafted', locked(E1(), 16000) && invoices().length === 1 && invoices()[0].leadId === 'keepL');
      const x = await world({ keepLead: Object.assign({}, oldCard, { stage: 'inspected' }) }); await go(x, older);
      ok('...and the "Check my rate" tap', (await tap(x)).moved === true && kept().stage === 'prequal_sent');
    }
    const w = await world({ keepLead: oldCard }); await merge('keepL', 'dupL'); put('leads/keepL', { userId: OTHER, stage: 'inspected' }); await accept(w);
    ok('the id created again by another account, no company on it either: untouched', J(kept()) === J({ userId: OTHER, stage: 'inspected' }) && bells('deal_accepted')[0].userId === REPB);
  });

  await section('15. a deal that names no estimate: one answer, however the link was made and whatever left Trash', async () => {
    const other = (id, leadId, extra) => put('estimates/' + id, estimate(REPB, leadId, Object.assign({ prices: { best: 2300 }, grandTotal: 2300, tier: 'best', selectedTier: 'best' }, extra || {})));
    const base = (extra) => world(Object.assign({ noEstimate: true, keeper: REPB, dupLead: { primaryEstimateId: 'E1' }, keepLead: { primaryEstimateId: 'E9', jobValue: 2300 } }, extra || {}));
    const onE1 = (r, e9) => r.code === 200 && E1().grandTotal === 16000 && locked(E1(), 16000) && J(E9()) === e9 && room().estimateId === 'E1' && invoices().length === 1 && invoices()[0].estimateId === 'E1';
    const MINTS = [['the link in his hands', null], ['sent again from the Close Board', () => repLink()], ['a fresh link', (id) => freshLink(REPB, id || 'keepL')]];
    for (const [what, mint] of MINTS) {
      let w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); let e9 = J(E9()); if (mint) w.token = await mint();
      let r = await accept(w); ok(what + ': on the estimate the deal was made for, the kept customer\'s own untouched', onE1(r, e9), r.code + J(r.body) + J(E9()));
      w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); store.delete('leads/dupL'); e9 = J(E9()); if (mint) w.token = await mint();
      r = await accept(w); ok('...the same once the duplicate left Trash', onE1(r, e9), r.code + J(room()) + J(E1()));
      w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); await merge('lastL', 'keepL'); e9 = J(E9()); if (mint) w.token = await mint('lastL');
      r = await accept(w); ok('...and through two merges (never the middle customer\'s)', onE1(r, e9) && kept('lastL').acceptedTier === 'best', r.code + J(tok(w)) + J(E9()));
      w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); await merge('lastL', 'keepL'); store.delete('leads/dupL'); store.delete('leads/keepL'); e9 = J(E9()); if (mint) w.token = await mint('lastL');
      r = await accept(w); ok('...with both of them gone from Trash', onE1(r, e9), r.code + J(room()));
    }
    let w = await base(); other('E9', 'keepL'); await olderMerge(w); store.delete('leads/dupL');
    ok('a link an older merge left, the duplicate gone from Trash', onE1(await accept(w), J(E9())), J(room()));

    // What the page offers is what the acceptance takes: both read the same estimate.
    w = await base(); other('E9', 'keepL', { priceMode: 'line-item', prices: undefined, rows: [{ code: 'A', retailTotal: 2300 }], tier: 'good', selectedTier: 'good' }); await merge('keepL', 'dupL'); w.token = await repLink();
    ok('sent again: the packages are not filtered by the kept customer\'s own estimate', J(tok(w).tierPrices) === J({ economy: 0, good: 11500, better: 12000, best: 16000, beyond: 0 }) && (await accept(w)).code === 200, J(tok(w).tierPrices));
    w = await base({ est: { priceMode: 'line-item', prices: undefined, rows: [{ code: 'A', retailTotal: 12000 }] } }); other('E9', 'keepL'); await merge('keepL', 'dupL'); w.token = await repLink();
    ok('...they are by the estimate the acceptance lands on: a package it cannot be rebuilt at is not offered', J(tok(w).tierPrices) === J({ economy: 0, good: 0, better: 12000, best: 0, beyond: 0 }) && (await accept(w, { tier: 'better' })).code === 200, J(tok(w).tierPrices));

    w = await base({ mint: 'fresh', est: { priceMode: 'line-item', prices: undefined, rows: [{ code: 'A', retailTotal: 12000 }] } }); other('E9', 'keepL'); await merge('keepL', 'dupL'); store.delete('leads/dupL');
    ok('...and it is refused on a link that still shows it, the duplicate gone from Trash or not', (await accept(w)).code === 400 && tok(w).status === 'pending');

    // Merges made before the deal room carried the stamp: one merge is certain, a chain is not.
    w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); delete store.get('deal_rooms/' + ROOM).pathLeadId; put('customer_merges/theirs', { companyId: OTHER, keepId: 'dupL', dupId: 'zedL' }); w.token = await repLink();
    ok('an older single merge, sent again: still the duplicate\'s estimate', onE1(await accept(w), J(E9())), J(tok(w)));
    for (const [what, brk] of [['an older chain', (r) => { delete r.pathLeadId; }], ['a first customer the client made up', (r) => { r.pathLeadId = 'zedL'; put('leads/zedL', lead(REPB, { primaryEstimateId: 'E9' })); }]]) for (const mint of [() => repLink(), () => freshLink(REPB, 'lastL')]) {
      w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); await merge('lastL', 'keepL'); brk(store.get('deal_rooms/' + ROOM)); w.token = await mint(); const e9 = J(E9()), e1 = J(E1());
      const r = await accept(w);
      ok(what + ', sent again: nobody can say which estimate, so none is priced, locked or billed; the package is on the customer', r.code === 200 && J(E9()) === e9 && J(E1()) === e1 && !invoices().length && room().noEstimateAfterMerge === true && kept('lastL').acceptedTier === 'best', r.code + J(room()));
    }
    w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); store.delete('leads/dupL'); under('customer_merges/').forEach((k) => { delete store.get(k).dupPrimaryEstimateId; }); const e9 = J(E9());
    ok('an older merge\'s trail that never noted the estimate, the duplicate gone: accepted, no estimate guessed', (await accept(w)).code === 200 && room().noEstimateAfterMerge === true && J(E9()) === e9);
    w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); store.delete('leads/dupL'); failReads.add('customer_merges');
    ok('...nor when the trail cannot be read: the acceptance stands', (await accept(w)).code === 200 && room().noEstimateAfterMerge === true && J(E9()) === e9);
    w = await base(); other('E9', 'keepL'); await merge('keepL', 'dupL'); store.delete('leads/dupL'); under('customer_merges/').forEach((k) => { store.get(k).companyId = OTHER; });
    ok('...another company\'s trail row names no estimate', (await accept(w)).code === 200 && room().noEstimateAfterMerge === true);
    w = await world(); await merge('keepL', 'dupL');
    ok('a duplicate with no primary estimate notes none on the trail', !('dupPrimaryEstimateId' in get(under('customer_merges/')[0])));
  });

  await section('16. a deal room the rep has put on a third customer', async () => {
    for (const keeper of [REPB, OWNER]) {
      const w = await world({ keeper, keepLead: { primaryEstimateId: 'E9', jobValue: 2300 } }); put('estimates/E9', estimate(keeper, 'keepL', { prices: { best: 2300 }, grandTotal: 2300, tier: 'best', selectedTier: 'best' }));
      put('leads/zedL', lead(REPB)); await merge('keepL', 'dupL'); store.get('deal_rooms/' + ROOM).leadId = 'zedL'; const stamp = room().mergedFromLeadId, e9 = J(E9()), z = J(kept('zedL'));
      const r = await accept(w);
      ok('the acceptance leaves it there and invents no merge', r.code === 200 && room().leadId === 'zedL' && room().mergedFromLeadId === stamp && J(kept('zedL')) === z, J(room()));
      ok('...the link\'s own estimate is locked and billed, never the kept customer\'s own job', locked(E1(), 16000) && J(E9()) === e9 && invoices().length === 1 && invoices()[0].estimateId === 'E1', J(E9()) + J(invoices()));
    }
  });

  await section('17. known limits, pinned', async () => {
    const w = await world({ est: { companyId: undefined } }); await olderMerge(w); Object.assign(store.get('estimates/E1'), { leadId: 'dupL' }); delete store.get('estimates/E1').mergedFromLeadId;
    const r = await accept(w), b = bells('price_not_locked');
    ok('an estimate a merge before 2026-12-20 left on the duplicate: the package is on the customer, the estimate is not priced, locked or billed, and the kept rep is told', r.code === 200 && kept().acceptedPrice === 16000 && E1().grandTotal === 12000 && !E1().signedPrice && !invoices().length && b.length === 1 && b[0].userId === OWNER, J(E1()) + J(b));
    const LINE = { priceMode: 'line-item', prices: undefined, rows: [{ code: 'A', retailTotal: 12000 }] };
    for (const [what, o, brk] of [['rep is unproven', { keeper: REPC }, () => store.delete('users/' + REPC)], ['card is in Trash', {}, () => { store.get('leads/keepL').deleted = true; }]]) for (const est of [{}, LINE]) {
      const u = await world(Object.assign({ est }, o)); await merge('keepL', 'dupL'); brk(); const x = await accept(u, est === LINE ? { tier: 'better' } : {}), pb = bells('price_not_locked');
      ok('the kept customer\'s ' + what + ', so the package reached no estimate: its old price is not locked as signed and no deposit is drafted at it, and the bell says so', x.code === 200 && !E1().signedPrice && !invoices().length && pb.length === 1 && /has not been applied/.test(pb[0].message), J(E1().signedPrice) + J(invoices()) + J(pb));
    }
    const g = await world({ keeper: REPB, est: { companyId: undefined } }); await merge('keepL', 'dupL'); store.delete('users/' + REPB); await accept(g);
    ok('...one rep, both customers, and he has left: his package reached the estimate, so it is locked and billed at $16,000', locked(E1(), 16000) && invoices().length === 1 && invoices()[0].total === 16000, J(E1().signedPrice));
  });

  await section('18. the rep\'s own deal rooms: two links on one estimate, both made after the merge', async () => {
    const TWO = 'DEALROOM02';
    const mintOn = async (dealId) => { const r = await caught(DEAL.createDealAcceptToken.run({ auth: auth(REPB), data: { dealId }, rawRequest: { headers: {} } })); if (r.e) throw r.e; return { token: r.v.token }; };
    for (const older of [false, true]) for (const roomCo of [undefined, REPB, CO]) for (const estCo of [undefined, REPB, CO]) for (const keeper of [OWNER, REPB]) {
      await world({ keeper, est: { companyId: estCo }, room: { companyId: roomCo } });
      put('deal_rooms/' + TWO, room()); objects.set('deal_rooms/' + REPB + '/' + TWO + '.html', objects.get('deal_rooms/' + REPB + '/' + ROOM + '.html'));
      const was = [ROOM, TWO].map((id) => clone(get('deal_rooms/' + id)));
      await merge('keepL', 'dupL');
      if (older) [ROOM, TWO].forEach((id, i) => store.set('deal_rooms/' + id, was[i]));
      else ok('the merge moves both deal rooms, company ' + roomCo, [ROOM, TWO].every((id) => { const r = get('deal_rooms/' + id); return r.leadId === 'keepL' && r.companyId === roomCo && r.userId === REPB; }), J(room()));
      const a = await mintOn(ROOM), b = await mintOn(TWO), r1 = await accept(a), r2 = await accept(b);
      ok((older ? 'left by an older merge' : 'moved') + ', room company ' + roomCo + ', estimate company ' + estCo + ', kept by ' + keeper + ': the first lands on the kept customer, the second is refused',
        r1.code === 200 && r2.code === 410 && J(landed()) === ALL && bellIs(keeper, 'keepL') && locked(E1(), 16000) && invoices().length === 1, r1.code + ' ' + r2.code + J(landed()) + J(bells('deal_accepted')) + J(E1()));
    }
    for (const [what, co, setup] of [['another company\'s deal room', OTHER, () => {}], ['a rep nobody can prove', undefined, () => store.delete('users/' + REPB)]]) {
      await world({ room: { companyId: co }, mint: 'fresh' }); setup(); await merge('keepL', 'dupL');
      ok(what + ' stays on the duplicate', room().leadId === 'dupL' && !room().mergedFromLeadId, J(room()));
    }
    let w = await world(); store.get('estimates/E1').leadId = 'lastL'; const r = await accept(w);
    ok('an estimate on another customer with no merge between them redirects nothing', r.code === 200 && bellIs(REPB, 'dupL') && !kept('lastL').acceptedTier, J(bells('deal_accepted')));
  });

  await section('19. accepting on a merged customer closes the other open contracts of the same estimate (esign-io.js retireOtherOffers)', async () => {
    for (const older of [false, true]) {
      const w = await world(), old = Date.now() - 6e4;
      const env = (id, est) => { put('esign_envelopes/' + id, { kind: 'estimate', status: 'sent', ownerUid: REPB, companyId: CO, leadId: 'dupL', estimateId: est, pricedAtMs: old, createdAt: new TS(old), signers: [{ id: 's1', status: 'pending' }] }); put('esign_tokens/T' + id, { envelopeId: id, status: 'pending' }); };
      const link = (id, est) => put('doc_sign_tokens/' + id, { ownerUid: REPB, mintedBy: REPB, leadId: 'dupL', docId: 'D1', docType: 'contract', status: 'pending', priceSnapshot: { estimateId: est, mintedAtMs: old } });
      env('ENVSAME', 'E1'); env('ENVOTHER', 'E2'); link('LINKSAME', 'E1'); link('LINKOTHER', 'E2');
      await (older ? olderMerge(w) : merge('keepL', 'dupL')); const r = await accept(w), st = (p) => get(p).status;
      ok((older ? 'older' : 'new') + ' merge: the same estimate\'s envelope and contract link are closed', r.code === 200 && st('esign_envelopes/ENVSAME') === 'voided' && st('esign_tokens/TENVSAME') === 'revoked' && st('doc_sign_tokens/LINKSAME') === 'superseded', [r.code, st('esign_envelopes/ENVSAME'), st('esign_tokens/TENVSAME'), st('doc_sign_tokens/LINKSAME')].join(' '));
      ok('...and another estimate\'s stay open', st('esign_envelopes/ENVOTHER') === 'sent' && st('esign_tokens/TENVOTHER') === 'pending' && st('doc_sign_tokens/LINKOTHER') === 'pending');
    }
  });

  await section('20. what main added while this waited: add-ons, a question from the page, a fresh link for a teammate\'s deal', async () => {
    const DC = require(path.join(FN, 'deal-choices.js')), QQ = require(path.join(FN, 'quote-question.js'));
    const SKY = { id: 'sky', code: 'UPG SKY1', name: 'Skylight replaced', cents: 90000, qty: 1, unit: 'EA', unitCents: 90000 };
    const est = { priceMode: 'line-item', prices: undefined, rows: [{ code: 'A', retailTotal: 12000 }] };
    for (const older of [false, true]) {
      const w = await world({ est, room: { choices: { v: 1, addOns: [SKY], colors: {} } } }), c = tok(w).choicesV1;
      ok('premise: the link offers the add-on', !!c && c.addOns.length === 1, J(c));
      await (older ? olderMerge(w) : merge('keepL', 'dupL'));
      const r = await accept(w, { tier: 'better', addOns: ['sky'], shownTotalCents: 1290000 });
      ok((older ? 'older' : 'moved') + ' link, the package with an add-on: accepted at $12,900, on the estimate and the kept customer', r.code === 200 && room().acceptedPrice === 12900 && E1().grandTotal === 12900 && kept().jobValue === 12900 && bellIs(OWNER, 'keepL') && !bells('deal_accepted').some((b) => /by hand/.test(b.title)), r.code + J(r.body) + J(E1()));
    }
    ok('...an estimate of somebody who is not the link\'s rep still takes no add-on', DC.addOnsBlocked({ est: estimate(REPC, 'keepL', est), lead: kept(), leadId: 'keepL', ownerUid: OWNER, estimateOwnerUid: REPB, deal: {} }) === 'not_on_customer');

    let w = await world(); await merge('keepL', 'dupL'); put('users/' + REPB, { companyId: OTHER }); pushes.length = 0;
    const q = await QQ.submitQuoteQuestion(db, { kind: 'question', text: 'How long does it take?', dealToken: w.token, requestId: 'request-0001-0001' }, { isSharedEstimate: () => true, logger });
    ok('a question from a moved link whose rep has left: the bell and the phone push both go to the kept customer\'s rep', q.status === 200 && bells('portal_message').length === 1 && bells('portal_message')[0].userId === OWNER && J(pushes) === J([OWNER]), J(q) + J(bells('portal_message')) + J(pushes));

    for (const co of [undefined, REPB]) {
      w = await world({ room: { companyId: co } }); await merge('keepL', 'dupL');
      const r = await caught(freshLink(OWNER, 'keepL'));
      ok('the owner sends a teammate\'s moved deal again, the deal naming ' + (co ? 'only the teammate' : 'no company') + ': a link is made', !!r.v && get('deal_accept_tokens/' + r.v).leadId === 'keepL', r.e && r.e.message);
      put('users/' + REPB, { companyId: OTHER });
      ok('...and refused once the teammate belongs to another company', ((await caught(freshLink(OWNER, 'keepL'))).e || {}).code === 'not-found');
    }
    // The company's price floor (quote-floor.js, main 2026-12-29) is judged on the estimate the homeowner will be accepting.
    const LOW = { grandTotal: 12000, tax: 0, internal: { hardCost: 11000, marginPct: 8 } }, FINE = { grandTotal: 12000, tax: 0, internal: { hardCost: 4000, marginPct: 66 } };
    for (const [what, first, own, refused] of [['the first customer\'s estimate is under the floor', LOW, FINE, true], ['only the kept customer\'s own estimate is under the floor', FINE, LOW, false]]) {
      w = await world({ keeper: REPB, est: first, room: { estimateId: undefined } });
      put('estimates/E9', estimate(REPB, 'keepL', own)); Object.assign(store.get('leads/keepL'), { primaryEstimateId: 'E9' }); Object.assign(store.get('leads/dupL'), { primaryEstimateId: 'E1' });
      const pp = get('companyProfile/' + CO) || {}; put('companyProfile/' + CO, Object.assign({}, pp, { pricing: Object.assign({}, pp.pricing, { marginFloor: { floorPct: 30 } }) }));
      await merge('keepL', 'dupL'); const r = await caught(repLink());
      ok('a merged deal that names no estimate, and ' + what + ': the rep ' + (refused ? 'cannot send it again' : 'can send it again'), refused ? !!r.e && /under your company floor/.test(r.e.message) : !!r.v, J(r.v) + (r.e && r.e.message));
    }
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();

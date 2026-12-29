/**
 * tests/offline-stage-moves-2026-12-29.test.js
 *
 * A customer or job moved to another stage with no signal: the screens show it at once and say it waits, it is made
 * once when signal is back, and it never writes over a move somebody else made meanwhile.
 *
 * Runs the REAL stage-write.js, stage-outbox.js, crm-stages.js, jobs-store.js, crm-pipeline.js moveCard / _moveJobCard,
 * customer-bootstrap.module.js progressStage and offline-sync-status.js, over one fake server. A phone is a page with its
 * own localStorage; "the app was closed" is a new page over the same storage.
 *
 * Zero deps. Run: node tests/offline-stage-moves-2026-12-29.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { pathToFileURL } = require('url');
const kit = require('./lib/src-kit.js');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  failed++;
  console.log('  ✗ ' + name + (extra !== undefined ? '\n      ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
}
const settle = async (n) => { for (let i = 0; i < (n || 30); i++) await new Promise((r) => setImmediate(r)); };

const WRITE = read('docs/pro/js/stage-write.js').replace(/^export\s+/gm, '');
const OUTBOX = read('docs/pro/js/stage-outbox.js').replace(/^import .*crm-stages\.js';$/m, '').replace("import('./stage-write.js')", 'Promise.resolve(window.__write)');
const JOBS = read('docs/pro/js/jobs-store.js');
const SYNC = read('docs/pro/js/offline-sync-status.js');
const PIPE = read('docs/pro/js/crm-pipeline.js');
const CUST = read('docs/pro/js/customer-bootstrap.module.js');
function cut(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('not found: ' + (a < 0 ? from : to));
  return src.slice(a, b);
}
// Just the movers: from the lost-reason helper through moveCard and the two listeners after it.
const MOVERS = cut(PIPE, 'async function promptLostReason(lead)', 'const _GATE_FIELD_META')
  + cut(PIPE, 'let _stageWriteModPromise', '/**\n * Change a lead\'s classification').replace("import('./stage-write.js')", 'Promise.resolve(window.__write)');
const CUSTOMER = cut(CUST, 'window.progressStage = async function', '// Task toggle\n').replace(/_commitStageChange\(/g, 'window.__write.commitStageChange(')
  .replace(/_stageMoveNeedsConfirm\(/g, 'window.__write.stageMoveNeedsConfirm(');

// ── the server ──────────────────────────────────────────────────────
function makeServer() {
  const docs = {}, commits = [];
  const apply = (p, patch) => {
    const d = docs[p] = Object.assign({}, docs[p]);
    for (const k of Object.keys(patch)) {
      const v = patch[k];
      if (v && v.__union) d[k] = (d[k] || []).concat(v.__union);
      else if (v && v.__now) d[k] = 'server-now';
      else d[k] = v;
    }
  };
  return {
    docs, commits, apply, deny: false, dropAnswer: false, hang: null,
    lead: (id) => docs['leads/' + id],
    notes: () => Object.keys(docs).filter((k) => k.startsWith('notes/')).map((k) => docs[k]),
    // Somebody else's move, on another device.
    other(id, to, at, extra) {
      const cur = docs['leads/' + id];
      apply('leads/' + id, Object.assign({ stage: to, stageHistory: { __union: [{ from: cur.stage, to, timestamp: at, by: 'boss' }] } }, extra || {}));
    },
  };
}
// ── a phone ─────────────────────────────────────────────────────────
async function makePage(S, o) {
  o = o || {};
  const M = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/crm-stages.js')).href);
  const store = o.store || {};
  const L = {}, toasts = [], els = {}, effects = [];
  const nav = { onLine: o.online !== false };
  let noteN = 0;
  const el = (tag) => ({
    tagName: tag, id: '', className: '', textContent: '', hidden: false, kids: [], attrs: {}, offsetHeight: 40, style: { setProperty() {}, removeProperty() {} }, dataset: {},
    classList: { s: new Set(), toggle(c, on) { if (on) this.s.add(c); else this.s.delete(c); }, contains(c) { return this.s.has(c); }, add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); } },
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(k) { this.kids.push(k); if (k.id) els[k.id] = k; },
    addEventListener(t, f) { this['on_' + t] = f; }, insertAdjacentElement(_, k) { els[k.id] = k; }, remove() { delete els[this.id]; },
  });
  const body = el('body'); body.appendChild = (k) => { els[k.id] = k; };
  const offlineErr = () => Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
  const W = {
    navigator: nav, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    Promise, Object, Array, Number, String, Math, Set, Map, WeakSet, Error, RegExp, Date, JSON, isNaN, parseInt,
    CustomEvent: class { constructor(type, x) { this.type = type; this.detail = x && x.detail; } },
    addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); },
    dispatchEvent: (e) => { (L[e.type] || []).forEach((f) => f(e)); },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { if (o.full) throw new Error('full'); store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { body, documentElement: el('html'), visibilityState: 'visible', getElementById: (id) => els[id] || null, createElement: el, addEventListener() {}, querySelector: () => null },
    _user: { uid: o.uid || 'u1', email: 'rep@example.com' }, _userClaims: { role: 'company_admin', companyId: 'c1' },
    showToast: (m, t) => toasts.push({ m: typeof m === 'object' ? m.message : String(m), t, undo: m && m.undoAction }),
    stageRole: M.stageRole, stageLabel: (k) => (M.STAGE_META[k] && M.STAGE_META[k].label) || k, normalizeStage: M.normalizeStage,
    missingRequiredFields: M.missingRequiredFields, requiredFieldLabel: M.requiredFieldLabel, requiredFieldsFor: M.requiredFieldsFor, CLASSIFICATION_REQUIRED: M.CLASSIFICATION_REQUIRED, _openLeadModalWithMissingFieldsBanner: (l, s, m) => { toasts.push({ m: 'needs ' + m.join() }); }, inferJobType: M.inferJobType,
    db: {}, doc: (_, ...p) => ({ path: p.join('/') }), collection: (_, ...p) => ({ path: p.join('/') }),
    serverTimestamp: () => ({ __now: true }), arrayUnion: (x) => ({ __union: [x] }),
    NBDFirestoreSync: { cacheMode: () => 'persistent', waitForPendingWrites: async () => { effects.push('writes settled'); while (queue.length) queue.shift()(); } },
    StageChecklist: { onStageChange: async (id, a, b) => { effects.push('tasks ' + id + ' ' + a + '>' + b); } },
    EmailDrip: { onStageChange: () => { effects.push('email toast'); } },
    NBDJurisdiction: null, NBDLostReason: { prompt: async () => o.reason || false },
  };
  const queue = [];   // Firestore's own on-phone queue
  const send = (f) => new Promise((res) => { const go = () => { f(); res(); }; if (nav.onLine) go(); else queue.push(go); });
  W.updateDoc = (ref, patch) => send(() => S.apply(ref.path, patch));
  W.setDoc = (ref, d) => send(() => S.apply(ref.path, d));
  W.addDoc = (ref, d) => send(() => S.apply(ref.path + '/' + (o.uid || 'u1') + (++noteN) + Math.random(), d));
  W.runTransaction = async (_, fn, tries) => {
    if (!nav.onLine) throw offlineErr();
    if (S.hang) await S.hang;
    const writes = [], was = {};
    await fn({
      get: async (ref) => { const d = was[ref.path] = S.docs[ref.path]; await null; return { exists: () => !!d, data: () => d }; },
      update: (ref, p) => writes.push([ref.path, p]),
    });
    // What it read changed under it: Firestore runs it again.
    if (Object.keys(was).some((k) => S.docs[k] !== was[k])) return W.runTransaction(_, fn, (tries || 0) + 1);
    if (S.deny) throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    writes.forEach(([p, d]) => { S.apply(p, d); S.commits.push([p, d]); });
    if (S.dropAnswer) { S.dropAnswer = false; throw Object.assign(new Error('Connection failed.'), { code: 'unavailable' }); }
  };
  W.window = W; W.globalThis = W;
  vm.createContext(W);
  vm.runInContext(WRITE + '\nwindow.__write = { commitStageChange, sendWaitingMove, waitingMoveIssue, stageMoveNeedsConfirm };', W, { filename: 'stage-write.js' });
  vm.runInContext(OUTBOX, W, { filename: 'stage-outbox.js' });
  vm.runInContext(JOBS, W, { filename: 'jobs-store.js' });
  vm.runInContext(SYNC, W, { filename: 'offline-sync-status.js' });
  // What the phone has read: a copy of the server's book, the waiting moves laid over it (dashboard-bootstrap _hydrateBook).
  let book = null;
  const load = () => {
    if (nav.onLine || !book) book = JSON.stringify(Object.keys(o.cache || S.docs).filter((k) => /^leads\/[^/]+$/.test(k)).map((k) => Object.assign({ id: k.slice(6) }, (o.cache || S.docs)[k])));
    W._leads = JSON.parse(book);
    W._leads.forEach((l) => { l._stageKey = l.stage; W.NBDStageOutbox.overlay(l); });
  };
  let renders = 0;
  W.renderLeads = () => { renders++; }; W.loadLeads = async () => { load(); };
  load();
  if (o.customer) {
    const lead = W._leads.find((l) => l.id === o.customer);
    Object.assign(W, {
      _customerId: o.customer, _currentLead: lead, _leadDoc: lead, _currentStage: lead.stage, doc: W.doc,
      _nextStageFor: () => null, _missingRequiredFields: M.missingRequiredFields, _requiredFieldLabel: M.requiredFieldLabel, loadTimeline: async () => {}, _cbNotify: (m) => toasts.push({ m }),
    });
    els.customerStage = Object.assign(el('span'), { id: 'customerStage' });
    vm.runInContext(CUSTOMER + '\n_paintStageWait();', W, { filename: 'customer-bootstrap.module.js' });
  } else vm.runInContext(MOVERS + '\nwindow.moveCard = moveCard;', W, { filename: 'crm-pipeline.js' });
  await settle();
  return {
    W, toasts, effects, store, nav, els, box: W.NBDStageOutbox, lead: (id) => W._leads.find((l) => l.id === id), renders: () => renders,
    bar: () => { const b = els.nbdSyncBadge; return b && !b.hidden ? (b.kids.length ? b.kids.map((k) => k.textContent).join(' | ') : b.textContent) : ''; },
    online: async () => { nav.onLine = true; while (queue.length) queue.shift()(); (L.online || []).forEach((f) => f({ type: 'online' })); await settle(80); },
    offline: () => { nav.onLine = false; (L.offline || []).forEach((f) => f({ type: 'offline' })); },
    flush: async () => { await W.NBDStageOutbox.flush(); await settle(); },
  };
}
const book = () => ({
  'leads/A': { firstName: 'Ann', lastName: 'Test', userId: 'u1', companyId: 'c1', jobType: 'cash', jobValue: 100, workType: 'replacement', trades: ['roofing'], stage: 'contacted', stageHistory: [{ from: 'new', to: 'contacted', timestamp: '2026-12-01T10:00:00.000Z', by: 'u1' }] },
  'leads/B': { firstName: 'Bo', lastName: 'Test', userId: 'u1', companyId: 'c1', jobType: 'insurance', stage: 'inspected' },
});
const world = () => { const S = makeServer(); Object.assign(S.docs, book()); return S; };
const LATER = () => new Date(Date.now() + 5000).toISOString();

(async () => {
  console.log('\n1. the board');
  {
    const S = world(), p = await makePage(S, {});
    p.offline();
    const t0 = Date.now();
    const r = await p.W.moveCard('A', 'inspected');
    ok('no signal: the move is taken, not refused and reverted', r === true && p.lead('A').stage === 'inspected' && !p.toasts.length, p.toasts);
    ok('the card says it waits, and is free to move again', p.lead('A')._stageWaiting === true && !p.lead('A')._pending && !p.lead('A')._syncing);
    ok('the one notice counts it', p.bar() === 'You\'re offline. 1 change is saved on this phone and will sync when you reconnect.', p.bar());
    ok('nothing reached the server', S.lead('A').stage === 'contacted' && !S.commits.length);
    await p.W.loadLeads();
    ok('a reload of the board from the phone still shows the move', p.lead('A').stage === 'inspected' && p.lead('A')._stageWaiting === true);
    const q = await makePage(S, { online: false, store: p.store });
    ok('the app closed and opened again: still shown, still waiting', q.lead('A').stage === 'inspected' && q.lead('A')._stageWaiting && q.box.count() === 1);
    await new Promise((res) => setTimeout(res, 15));
    await q.online();
    const L = S.lead('A'), h = L.stageHistory[1] || {};
    ok('signal back: it is made, by the same guarded write', L.stage === 'inspected' && L.stageRole === 'active' && S.commits.length === 1, S.commits.length);
    ok('one history entry, dated when the person made the move', L.stageHistory.length === 2 && Date.parse(h.timestamp) >= t0 && Date.parse(h.timestamp) <= t0 + 1000 && h.by === 'u1' && h.from === 'contacted', L.stageHistory);
    ok('...so are the stage date and the roof check date', +new Date(L.stageStartedAt) === Date.parse(h.timestamp) && +new Date(L.appointmentHeldAt) === Date.parse(h.timestamp));
    ok('one timeline note, dated the same', S.notes().length === 1 && +S.notes()[0].createdAt === Date.parse(h.timestamp) && S.notes()[0].text === 'Stage moved to "Inspected"', S.notes());
    ok('fields the phone still had to send went first', q.effects[0] === 'writes settled', q.effects);
    ok('its next task is asked for once; no email toast hours later', q.effects.filter((e) => /^tasks/.test(e)).join() === 'tasks A contacted>inspected' && !q.effects.includes('email toast'), q.effects);
    ok('nothing waits any more and the notice is gone', q.box.count() === 0 && !q.lead('A')._stageWaiting && q.bar() === '' && !Object.keys(q.store).length, q.bar());
    await q.flush(); const again = await makePage(S, { store: p.store }); await again.flush();
    ok('never twice', S.commits.length === 1);
  }
  {
    const S = world(), p = await makePage(S, {});
    await p.W.moveCard('A', 'inspected');
    ok('with signal nothing changed: written at once, nothing kept', S.lead('A').stage === 'inspected' && !p.lead('A')._stageWaiting && !Object.keys(p.store).length && p.effects.includes('email toast') && S.notes().length === 1);
    p.offline();
    await p.W.moveCard('A', 'estimate_sent_cash');
    await p.online();
    ok('a move made with signal just before is not taken for somebody else\'s', S.lead('A').stage === 'estimate_sent_cash', p.bar());
  }

  console.log('\n2. several moves, and a change of mind');
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected'); await p.W.moveCard('A', 'estimate_sent_cash'); await p.W.moveCard('B', 'claim_filed', {});
    ok('a move whose required field is blank is still refused with no signal', p.lead('B').stage === 'inspected' && p.box.count() === 2, p.box.count());
    ok('two moves of one customer wait in order', p.lead('A').stage === 'estimate_sent_cash' && /^You're offline. 2 changes are/.test(p.bar()), p.bar());
    await p.online();
    const h = S.lead('A').stageHistory;
    ok('both are made, in order, once each', h.map((x) => x.to).join() === 'contacted,inspected,estimate_sent_cash' && h[1].timestamp < h[2].timestamp && S.commits.length === 2, h);
  }
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected'); await p.W.moveCard('A', 'contacted');
    ok('moved back before it was sent: nothing waits', p.box.count() === 0 && p.lead('A').stage === 'contacted' && !p.lead('A')._stageWaiting);
    await p.online();
    ok('...and nothing is written', !S.commits.length && !S.notes().length);
  }

  console.log('\n3. somebody else moved it meanwhile');
  for (const [name, setup, stays] of [
    ['to another stage', (S) => S.other('A', 'negotiating', LATER()), 'negotiating'],
    ['away and back to the same stage', (S) => { S.other('A', 'negotiating', LATER()); S.other('A', 'contacted', LATER()); }, 'contacted'],
  ]) {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected'); await p.W.moveCard('A', 'estimate_sent_cash');
    setup(S);
    await p.online();
    ok(name + ': theirs is kept, nothing is written over it', S.lead('A').stage === stays && !S.commits.length && !S.notes().length, S.lead('A').stage);
    const label = p.W.stageLabel(stays);
    ok('...the person is told, by name, in the one notice, with an OK', p.bar() === 'Ann Test was not moved to "' + p.W.stageLabel('estimate_sent_cash') + '". It was moved somewhere else while this phone had no signal, so it stays in "' + label + '". | OK', p.bar());
    ok('...the board shows the real stage and nothing waits', p.lead('A').stage === stays && !p.lead('A')._stageWaiting && p.box.count() === 0);
    const q = await makePage(S, { store: p.store }); q.W.NBDOfflineSync.render();
    ok('...still said after a restart, until OK', /^Ann Test was not moved/.test(q.bar()), q.bar());
    q.els.nbdSyncBadge.kids[1].on_click();
    ok('OK clears it', q.bar() === '' && !Object.keys(q.store).length, q.bar());
  }
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected');
    S.other('A', 'inspected', LATER());
    await p.online();
    ok('to the very same stage: no second entry, nothing to say', S.lead('A').stageHistory.length === 2 && !S.commits.length && p.bar() === '' && p.box.count() === 0);
  }

  console.log('\n4. once, whatever the signal does');
  {
    const S = world(), p = await makePage(S, {});
    S.dropAnswer = true;                                  // the write lands, its answer is lost
    const r = await p.W.moveCard('A', 'inspected');
    ok('the answer is lost on the way back: the card stays and waits', r === true && p.lead('A').stage === 'inspected');
    p.offline(); await p.W.moveCard('A', 'contacted');
    ok('moving it back now is a real move: the first one may have landed', p.box.count() === 2, p.box.count());
    await p.online(); await p.flush();
    const tos = S.lead('A').stageHistory.map((x) => x.to).join();
    ok('each move is on the record exactly once', tos === 'contacted,inspected,contacted' && S.commits.length === 2, tos);
  }
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected');
    const twin = await makePage(S, { online: false, store: p.store });
    p.nav.onLine = true; twin.nav.onLine = true;
    await Promise.all([p.flush(), twin.flush()]);
    ok('two open tabs that send at the same moment (no Web Locks here): still once', S.commits.length === 1 && S.lead('A').stageHistory.length === 2 && S.notes().length === 1, [S.commits.length, S.notes().length]);
  }
  {
    const S = world(), p = await makePage(S, {});
    S.dropAnswer = true;
    await p.W.moveCard('A', 'inspected'); p.offline();
    S.other('A', 'negotiating', LATER());
    await p.online();
    ok('it had landed, and somebody moved it on since: nothing is written again and nothing false is said', S.lead('A').stage === 'negotiating' && S.commits.length === 1 && p.bar() === '' && p.box.count() === 0, p.bar());
  }
  {
    const S = world(), p = await makePage(S, {});
    p.box.SLOW_MS = 20;
    let free; S.hang = new Promise((r) => { free = r; });
    const r = await p.W.moveCard('A', 'inspected');
    ok('"online" with no answer: kept after a few seconds instead of spinning', r === true && p.lead('A')._stageWaiting === true && p.box.count() === 1);
    await p.flush();
    S.hang = null; free(); await settle(60);
    ok('the slow answer arrives: made once, nothing waits', S.commits.length === 1 && p.box.count() === 0 && !p.lead('A')._stageWaiting && S.lead('A').stageHistory.length === 2);
  }
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected');
    const other = await makePage(S, { uid: 'u2', store: p.store }); await other.flush();
    ok('another person signed in on this phone neither sees nor sends it', other.box.count() === 0 && other.lead('A').stage === 'contacted' && !S.commits.length);
    S.deny = true; p.nav.onLine = true;
    await p.flush();
    ok('refused once: tried again later, it may be a sign-in being renewed', p.box.count() === 1 && !/not moved/.test(p.bar()), p.bar());
    await p.flush(); await p.flush();
    ok('refused three times: dropped and said', p.box.count() === 0 && /The CRM did not allow it\. \| OK$/.test(p.bar()) && p.lead('A').stage === 'contacted', p.bar());
  }
  {
    const S = world(), p = await makePage(S, { online: false, full: true });
    const r = await p.W.moveCard('A', 'inspected');
    ok('a phone that cannot store it says so and puts the card back', r === undefined && p.lead('A').stage === 'contacted' && p.toasts.length === 1, p.toasts);
  }

  console.log('\n5. every gate still applies');
  {
    const S = world(), p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'lost');
    ok('Lost with no reason picked: not moved', p.lead('A').stage === 'contacted' && p.box.count() === 0);
    const q = await makePage(S, { online: false, reason: { fields: { lostReason: 'Price', lostReasonKey: 'price', lostReasonNote: null } } });
    await q.W.moveCard('A', 'lost'); await q.online();
    const L = S.lead('A');
    ok('Lost with a reason: the reason and the day go with it', L.stage === 'lost' && L.lostReason === 'Price' && L.lostReasonKey === 'price' && +new Date(L.closedAt) === Date.parse(L.stageHistory[1].timestamp), L);
  }
  {
    const S = world(); Object.assign(S.docs['leads/B'], { claimNumber: 'C-1', insCarrier: 'Test Mutual', dateOfLoss: '2026-11-01', trades: ['roofing'], fundingType: 'insurance', workType: 'replacement', policyNumber: 'P-1' });
    const p = await makePage(S, { online: false });
    const missing = p.W.missingRequiredFields(Object.assign({}, p.lead('B'), { stage: 'claim_filed' }));
    await p.W.moveCard('B', 'claim_filed');
    ok('required fields filled in: moves', !missing.length && p.box.count() === 1, missing);
    S.apply('leads/B', { claimNumber: '' });
    await p.online();
    ok('...emptied by someone else before it was sent: not made, and the field is named', S.lead('B').stage === 'inspected' && /^Bo Test was not moved to ".+"\. That stage needs .*Claim.* first\. \| OK$/.test(p.bar()), p.bar());
  }
  {
    const S = world(); S.docs['leads/A'].isProspect = true; Object.assign(S.docs['leads/B'], { stage: 'warranty_claim', openWarrantyClaimId: 'w1' });
    const p = await makePage(S, { online: false });
    await p.W.moveCard('A', 'inspected'); await p.W.moveCard('B', 'closed', {});
    ok('a prospect is not made a customer with no signal; it says why', p.lead('A').stage === 'contacted' && /still a prospect.*needs signal/.test(p.toasts[0].m), p.toasts);
    Object.assign(p.lead('B'), { warrantyCertFiledAt: 'x', cocFiledAt: 'x', trades: ['roofing'], fundingType: 'x', workType: 'x', jobType: 'service' });
    await p.W.moveCard('B', 'closed', {});
    ok('a warranty claim is not opened or settled with no signal; it says why', p.lead('B').stage === 'warranty_claim' && p.box.count() === 0 && p.toasts.some((t) => /warranty claim can only be opened or settled with signal/.test(t.m)), p.toasts);
    p.W._userClaims.role = 'viewer';
    await p.W.moveCard('A', 'lost');
    ok('a read-only login still cannot move', p.box.count() === 0 && /read-only/.test(p.toasts[p.toasts.length - 1].m));
  }

  console.log('\n6. one of the customer\'s other jobs');
  {
    const S = world(); S.docs['leads/A'].activeJobId = 'j1';
    Object.assign(S.docs, { 'leads/A/jobs/j2': { stage: 'contacted', jobType: 'cash', jobValue: 100, workType: 'repair', trades: ['gutters'], title: 'Gutters', companyId: 'c1', userId: 'u1' } });
    const p = await makePage(S, { online: false });
    const J = p.W.NBDJobs, jobs = () => [Object.assign({ id: 'j1' }, { stage: 'contacted' }), Object.assign({ id: 'j2' }, S.docs['leads/A/jobs/j2'])];
    p.W.getDocs = async () => ({ forEach: (f) => jobs().forEach((j) => f({ id: j.id, data: () => j })) });
    await J.loadLead('A');
    const r = await p.W.moveCard('A', 'inspected', { jobId: 'j2' });
    const cards = J.cardsFor(p.lead('A'), J.forLead('A'));
    ok('its own card moves and waits; the customer\'s own card does not', r === true && cards[1].stage === 'inspected' && cards[1]._stageWaiting === true && cards[0].stage === 'contacted' && !cards[0]._stageWaiting, cards.map((c) => [c.stage, c._stageWaiting]));
    await J.loadLead('A');
    ok('...also after the jobs are read again', J.forLead('A')[1].stage === 'inspected');
    await p.online();
    const j = S.docs['leads/A/jobs/j2'];
    ok('made once, on that job', j.stage === 'inspected' && j.stageHistory.length === 1 && j.stageHistory[0].via === 'board' && S.lead('A').stage === 'contacted' && !J.forLead('A')[1]._stageWaiting, j);
    p.offline(); await p.W.moveCard('A', 'estimate_sent_cash', { jobId: 'j2' });
    S.apply('leads/A/jobs/j2', { stage: 'negotiating' });
    await p.online();
    ok('moved by somebody else meanwhile: theirs stays, and it is said', S.docs['leads/A/jobs/j2'].stage === 'negotiating' && /^Ann Test was not moved/.test(p.bar()), p.bar());
  }

  console.log('\n7. the customer page');
  {
    const S = world(), p = await makePage(S, { online: false, customer: 'A' });
    const r = await p.W.progressStage('inspected');
    ok('no signal: the page shows the new stage and that it waits', r === true && p.els.customerStage.textContent === 'Inspected' && p.els.customerStageWait && p.els.customerStageWait.textContent === 'Move waiting to send');
    ok('the message does not claim it was sent', p.toasts.length === 1 && p.toasts[0].m === 'Moved to Inspected on this phone. It is sent when you have signal.', p.toasts);
    const q = await makePage(S, { online: false, customer: 'A', store: p.store });
    ok('reopened with no signal: the same', q.W._currentStage === 'inspected' && !!q.els.customerStageWait);
    await p.online();
    ok('signal back: made, and the mark goes', S.lead('A').stage === 'inspected' && !p.els.customerStageWait && p.W._currentLead.stageHistory.length === 2);
    p.offline(); await p.W.progressStage('estimate_sent_cash');
    await p.toasts[p.toasts.length - 1].undo(); await settle();
    ok('Undo with no signal takes it back before anything is sent', p.W._currentStage === 'inspected' && p.box.count() === 0 && !p.els.customerStageWait);
    await p.W.progressStage('estimate_sent_cash'); S.other('A', 'negotiating', LATER()); await p.online();
    ok('moved by somebody else meanwhile: the page goes to their stage and says so', p.els.customerStage.textContent === p.W.stageLabel('negotiating') && /^Ann Test was not moved/.test(p.bar()), [p.els.customerStage.textContent, p.bar()]);
  }

  console.log('\n8. wiring');
  {
    for (const f of ['dashboard-bootstrap.module.js', 'customer-bootstrap.module.js']) {
      ok(f + ' loads the outbox', /^\s*import "\.\/stage-outbox\.js";/m.test(read('docs/pro/js/' + f)));
    }
    ok('an account switch that cannot run the full clean-up keeps moves not sent yet', /_FAIL_CLOSED_KEEP = \[[^\]]*'nbd_stage_moves_v1'/.test(read('docs/pro/js/dashboard-bootstrap.module.js')));
    const phone = { nbd_stage_moves_v1: '{"moves":[]}', nbd_filters: 'x' };
    require('./lib/auth-purge-lift').purge(phone);
    ok('sign-out keeps moves not sent yet, and still clears the rest', Object.keys(phone).join() === 'nbd_stage_moves_v1', Object.keys(phone));
    ok('the board card shows the mark', /\$\{waitChip\}/.test(PIPE));
    const IP = read('docs/pro/js/invoice-pipeline.js');
    const touched = [];
    const pay = { navigator: { onLine: false }, Error, ensureDepositedToFlag: async () => { touched.push('flag'); }, getDb: () => { touched.push('db'); } };
    vm.runInNewContext(['needSignalToPay', 'markPaid', 'recordPaymentCommit'].map((n) => kit.sliceFn(IP, n)).join('\n') + '\nthis.f = [markPaid, recordPaymentCommit];', pay);
    const said = [];
    for (const f of pay.f) { try { await f({}, 100, 'check'); } catch (e) { said.push(e.message); } }
    ok('a payment stays blocked with no signal, in plain words, before anything is touched', !touched.length && said.length === 2 && said.every((m) => m === 'No signal, so the payment was not recorded. Try again when you have signal.'), [said, touched]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

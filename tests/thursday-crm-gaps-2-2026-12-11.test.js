/**
 * tests/thursday-crm-gaps-2-2026-12-11.test.js — the second set of Thursday ↔
 * CRM gaps (documentation/architecture/THURSDAY-CRM-MAP-2026-12-11.md, gaps
 * 5 to 9).
 *
 *   A. A call Thursday could not file (an unclear match, an adjuster or a
 *      supplier with no customer on file, a job seeker) now owes Jo a call
 *      back: its phone_calls copy carries followUpDate and one promise of
 *      Jo's, so it reaches Today, the "you said you'd" sweep and callWatch.
 *   B. A kept mark on that promise survives a reprocess.
 *   C. The customer card lists Thursday calls from the customer's number even
 *      when Thursday filed them on no one.
 *   D. A recording copy that failed is tried again (thursdayRecordingRetry),
 *      at most 5 copies in all, and callWatch says when every try failed.
 *
 * Zero deps: firebase-functions / firebase-admin are stubbed when they are
 * not installed (the CI unit job installs them). Run:
 *   node tests/thursday-crm-gaps-2-2026-12-11.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 600) : '')); }
}

// ── stubs for packages a bare checkout does not have ─────────────────────────
const origLoad = Module._load;
const noop = () => {};
const passThrough = (opts, h) => (typeof opts === 'function' ? opts : h);
const FF = {
  onCall: passThrough, onRequest: passThrough, onDocumentWritten: passThrough, onDocumentCreated: passThrough,
  onDocumentUpdated: passThrough, onSchedule: passThrough,
  HttpsError: class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } },
  logger: { info: noop, warn: noop, error: noop, debug: noop },
  defineSecret: (n) => ({ name: n, value: () => '' }), defineString: (n) => ({ name: n, value: () => '' }),
};
const DELETE = { _op: 'delete' };
const ADMIN = {
  getFirestore: () => ({}), getStorage: () => ({ bucket: () => ({}) }),
  FieldValue: { serverTimestamp: () => ({ _op: 'ts' }), delete: () => DELETE, increment: (n) => ({ _op: 'inc', n }), arrayUnion: (...a) => ({ _op: 'au', a }) },
  Timestamp: { fromMillis: (ms) => new Date(ms) },
};
Module._load = function (req) {
  try { return origLoad.apply(this, arguments); } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && /^firebase-functions(\/|$)/.test(req)) return Object.assign({ logger: FF.logger }, FF);
    if (e && e.code === 'MODULE_NOT_FOUND' && /^firebase-admin(\/|$)/.test(req)) return ADMIN;
    if (e && e.code === 'MODULE_NOT_FOUND' && /upstash-ratelimit$/.test(req)) return { enforceRateLimit: async () => true, clientIp: () => '' };
    throw e;
  }
};

const FN = path.join(__dirname, '..', 'functions');
const TP = require(path.join(FN, 'thursday-projection-logic.js'));
const T = require(path.join(FN, 'integrations', 'thursday-logic.js'));
const W = require(path.join(FN, 'call-watch-logic.js'));
const CCL = require(path.join(FN, 'call-center-logic.js'));
const HA = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'home-attention.js'));

const START = Date.parse('2026-12-10T19:00:00Z'); // 2 PM ET, Dec 10
const NOW = START + 3 * 3600000;
const doc = (over) => Object.assign({
  status: 'processed', callId: 'blandcall-gap2-01', userId: 'own1', companyId: 'own1',
  startedAt: new Date(START), createdAt: new Date(START), fromDigits: '5135550142',
  call: { callId: 'blandcall-gap2-01', from: '+15135550142', transcript: 'hi', summary: 's' },
  route: { action: 'inbox', label: 'Adjuster' }, leadId: null,
  extraction: { caller_type: 'adjuster', caller_name: 'Pat Example', callback_window: '' },
}, over || {});
const proj = (over, opts) => TP.buildProjection(doc(over), 'bland_calls__blandcall-gap2-01', opts);

(async () => {
  console.log('A. UNFILED CALLS OWE A CALL BACK');
  {
    const p = proj();
    ok('an adjuster Thursday could not file gets a follow-up date on the call\'s own day (ET)', p.followUpDate === '2026-12-10', p.followUpDate);
    ok('...and one promise of Jo\'s to call them back', Array.isArray(p.promises) && p.promises.length === 1 && p.promises[0].who === 'jo' && /^Call back Pat Example$/.test(p.promises[0].text) && p.promises[0].due === '2026-12-10', p.promises);
    const w = proj({ extraction: { caller_type: 'supplier_sub', caller_name: '', callback_window: 'after 3pm' }, route: { action: 'inbox', label: 'Supplier / sub' } });
    ok('a supplier with no name: "Call back the supplier", with the time they asked for', w.promises[0].text === 'Call back the supplier (asked for after 3pm)', w.promises);
    const j = proj({ extraction: { caller_type: 'job_seeker', caller_name: 'Sam' }, route: { action: 'inbox', label: 'Job seeker' } });
    ok('a job seeker: "Get back to Sam"', j.promises[0].text === 'Get back to Sam', j.promises);
    const pm = proj({ extraction: { caller_type: 'new_lead', caller_name: 'Lee' }, route: { action: 'possible_match', label: 'Possible match', possibleMatches: [{ leadId: 'L1' }, { leadId: 'L2' }] } });
    ok('an unclear match (two possible customers, none filed) owes a call back too', pm.followUpDate === '2026-12-10' && pm.promises.length === 1, pm.promises);
    const failedFiling = proj({ status: 'failed', extraction: { caller_type: 'new_lead', caller_name: 'Kim' }, route: { action: 'inbox', label: 'Needs review — could not file it' } });
    ok('a new caller whose filing failed owes a call back', failedFiling.promises.length === 1, failedFiling.promises);

    const filed = proj({ leadId: 'L1', route: { action: 'attach', label: 'Adjuster', leadId: 'L1' } });
    ok('a call filed on a customer owes nothing here (its follow-up is a task on the lead)', filed.followUpDate === null && filed.promises.length === 0, filed);
    const spam = proj({ extraction: { caller_type: 'spam' }, route: { action: 'log_only', label: 'Spam' } });
    ok('spam owes nothing', spam.followUpDate === null && spam.promises.length === 0);
    const doubt = proj({ extraction: { caller_type: 'spam', confidence: 'low' }, route: { action: 'inbox', label: 'Spam? — check' } });
    ok('a "Spam? — check" row owes nothing (a look, not a call back)', doubt.promises.length === 0);
    const silent = proj({ extraction: { caller_type: 'silent', spoke: true }, route: { action: 'inbox', label: 'Hung up — call back?' } });
    ok('a hang-up owes nothing new (it is already a missed caller)', silent.promises.length === 0);
    const off = proj({}, { captureOff: true });
    ok('a number with capture off owes nothing (status personal)', off.status === 'personal' && off.promises.length === 0 && off.followUpDate === null);
    ok('the same doc gives the same fields (deterministic, no clock read)', TP.sameProjection(proj(), proj()));
    ok('the promise text never carries the caller\'s number', !/\d{3}.?\d{3}.?\d{4}/.test(proj({ extraction: { caller_type: 'adjuster', caller_name: '' } }).promises[0].text));

    // Where it shows up.
    const row = Object.assign({ id: 'thursday_blandcall-gap2-01' }, w);
    ok('Today counts an unfiled supplier call that owes a call back', HA.callsNeedingYou([row], NOW) === 1);
    ok('...control: the same call once handled does not count', HA.callsNeedingYou([Object.assign({}, row, { handledAtMs: NOW - 1000 })], NOW) === 0);
    const items = CCL.collectSweepItems({ calls: [row], tasksByCallId: new Map(), nowMs: NOW, todayYmd: '2026-12-10' });
    ok('the "you said you\'d" sweep lists it as a call to return with no customer on file', items.length === 1 && items[0].kind === 'nofile' && items[0].promises[0] === 'Call back the supplier (asked for after 3pm)', items);
    ok('callWatch reads it as needing Jo (Jo\'s promise or the follow-up date)', W.callNeedsYou(row, NOW, {}) === true && /promised|follow-up due/.test(W.reasonFor(row, NOW, {})), W.reasonFor(row, NOW, {}));
  }

  console.log('B. A KEPT MARK SURVIVES A REPROCESS');
  {
    const next = proj().promises;
    const cur = [Object.assign({}, next[0], { keptAtMs: NOW - 5, keptBy: 'u1', keptEvidence: { activityId: 'a1', quote: 'called back' } })];
    const kept = TP.keepPromiseMarks(next, cur);
    ok('the same promise keeps its kept mark', kept[0].keptAtMs === NOW - 5 && kept[0].keptBy === 'u1' && kept[0].keptEvidence.activityId === 'a1', kept);
    ok('a different promise does not borrow it', !TP.keepPromiseMarks([{ who: 'jo', text: 'Call back Someone Else' }], cur)[0].keptAtMs);
    ok('no current promises: unchanged', TP.keepPromiseMarks(next, null)[0].keptAtMs === undefined);

    // End to end through projectThursdayCall with a fake db.
    const store = new Map();
    const mk = (p) => ({
      id: p.split('/').pop(), path: p,
      get: async () => ({ exists: store.has(p), id: p.split('/').pop(), data: () => store.get(p) }),
      set: async (v, o) => { store.set(p, o && o.merge ? Object.assign({}, store.get(p) || {}, v) : v); },
    });
    const query = (col, filters) => ({
      where: (f, op, v) => query(col, filters.concat([[f, v]])),
      limit: () => query(col, filters),
      get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(col + '/')).map((k) => ({ id: k.split('/').pop(), data: () => store.get(k) })).filter((d) => filters.every(([f, v]) => d.data()[f] === v)) }),
    });
    const db = {
      collection: (c) => Object.assign(query(c, []), { doc: (id) => mk(c + '/' + id) }),
      doc: (p) => mk(p),
      batch: () => { const ops = []; return { set: (r, v, o) => ops.push([r, v, o]), commit: async () => { for (const [r, v, o] of ops) await r.set(v, o); } }; },
    };
    const PJ = require(path.join(FN, 'thursday-projection.js'));
    const D = doc();
    await PJ.projectThursdayCall({ db, docId: 'bland_calls__blandcall-gap2-01', data: D });
    const pid = 'phone_calls/' + TP.projectionId(D.callId);
    const first = store.get(pid);
    ok('the projection writes the call back to phone_calls', first && first.followUpDate === '2026-12-10' && first.promises.length === 1, first);
    store.set(pid, Object.assign({}, first, { promises: [Object.assign({}, first.promises[0], { keptAtMs: NOW, keptBy: 'promise-cleanup' })] }));
    const r = await PJ.projectThursdayCall({ db, docId: 'bland_calls__blandcall-gap2-01', data: D });
    ok('a reprocess keeps the kept mark and writes nothing new', r.state === 'unchanged' && store.get(pid).promises[0].keptAtMs === NOW, [r, store.get(pid).promises]);
    await PJ.projectThursdayCall({ db, docId: 'bland_calls__blandcall-gap2-01', data: doc({ leadId: 'L1', route: { action: 'attach', label: 'Attached from inbox', leadId: 'L1' } }) });
    ok('filed from the inbox later: the call back leaves the copy (the lead\'s task takes over)', store.get(pid).promises.length === 0 && store.get(pid).followUpDate === null, store.get(pid));
  }

  console.log('C. THE CUSTOMER CARD SHOWS THURSDAY CALLS BY NUMBER');
  {
    const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'customer-calls.js'), 'utf8');
    const EOL = SRC.includes('\r\n') ? '\r\n' : '\n';
    const slice = (a, b) => { const s = SRC.indexOf(a); if (s < 0) return ''; const e = SRC.indexOf(b, s); return e < 0 ? '' : SRC.slice(s, e + b.length); };
    const CODE = slice('  function leadDigits() {', EOL + '  }') + '\n' + slice('  async function fetchCalls(leadId) {', EOL + '  }') + '\n' + slice('  function callTime(c) {', EOL + '  }');
    ok('fetchCalls is found (positive control)', /async function fetchCalls/.test(CODE));
    const THU = [
      { id: 'bland_calls__A', d: { leadId: null, userId: 'u1', companyId: 'co', fromDigits: '5550101000', startedAt: 3 } },
      { id: 'bland_calls__B', d: { leadId: 'L9', userId: 'u1', companyId: 'co', fromDigits: '5550101000', startedAt: 2 } },
      { id: 'bland_calls__C', d: { leadId: 'L1', userId: 'u1', companyId: 'co', fromDigits: '5550101000', startedAt: 1 } },
    ];
    const PHONE = [
      { id: 'thursday_A', d: { source: 'thursday', thursdayDocId: 'bland_calls__A', leadId: null, userId: 'u1', companyId: 'co', phoneDigits: '5550101000', startedAtMs: 3 } },
      { id: 'thursday_C', d: { source: 'thursday', thursdayDocId: 'bland_calls__C', leadId: 'L1', userId: 'u1', companyId: 'co', phoneDigits: '5550101000', startedAtMs: 1 } },
      { id: 'thursday_Z', d: { source: 'thursday', thursdayDocId: 'bland_calls__Z', leadId: null, userId: 'u1', companyId: 'co', phoneDigits: '5550101000', startedAtMs: 5 } },
    ];
    const run = async (opts) => {
      const o = opts || {};
      const queries = [];
      const win = {
        db: {}, auth: { currentUser: { uid: 'u1' } }, _leadDoc: { phone: '(555) 010-1000' }, _userClaims: { role: 'company_admin', companyId: 'co' },
        where: (f, op, v) => ({ f, v }), limit: (n) => ({ limit: n }), collection: (db, name) => ({ col: name }),
        query: (c, ...fs) => ({ col: c.col, filters: fs.filter((x) => x && x.f) }),
        getDocs: async (q) => {
          queries.push(q);
          if (o.thursdayFails && q.col === 'thursday_calls' && q.filters.some((f) => f.f === 'fromDigits')) throw Object.assign(new Error('denied'), { code: 'permission-denied' });
          const src = q.col === 'phone_calls' ? PHONE : q.col === 'thursday_calls' ? THU : [];
          return { docs: src.filter((x) => q.filters.every((f) => x.d[f.f] === f.v)).map((x) => ({ id: x.id, data: () => x.d })) };
        },
      };
      const sb = { window: win, console: { log() {}, warn() {}, error() {} }, Object, String, Number, Date, claims: () => win._userClaims, toDate: (v) => (typeof v === 'number' ? new Date(v) : null) };
      vm.createContext(sb);
      vm.runInContext(CODE + '\nglobalThis.__f = fetchCalls;', sb);
      const out = await sb.__f('L1');
      return { out, keys: out.map((c) => c._kind + ':' + c._id), queries };
    };
    const r = await run();
    ok('an unfiled Thursday call from the customer\'s number shows, as a Thursday row', r.keys.includes('thursday:bland_calls__A'), r.keys);
    ok('...marked matched by number', (r.out.find((c) => c._id === 'bland_calls__A') || {})._byNumber === true);
    ok('...and once only (its phone_calls copy is not shown beside it)', !r.keys.includes('phone:thursday_A'), r.keys);
    ok('a Thursday call filed on a DIFFERENT customer is never claimed', !r.keys.includes('thursday:bland_calls__B'));
    ok('the call filed on this customer still shows once', r.keys.filter((k) => /_C$/.test(k)).length === 1, r.keys);
    ok('a copy whose Thursday doc could not be read is kept, so the call is never lost', r.keys.includes('phone:thursday_Z'), r.keys);
    const tq = r.queries.filter((q) => q.col === 'thursday_calls' && q.filters.some((f) => f.f === 'fromDigits'));
    ok('every Thursday by-number query is scoped by userId or companyId (rules)', tq.length === 2 && tq.every((q) => q.filters.some((f) => f.f === 'userId' || f.f === 'companyId')), tq);
    const rf = await run({ thursdayFails: true });
    ok('a failed Thursday read falls back to the phone_calls copy', rf.keys.includes('phone:thursday_A'), rf.keys);

    // The card: "Yes, it's them" only when this customer is one of the possible matches.
    const RENDER = slice('  function chip(text, bg, fg) {', EOL + '  }') + '\n' + slice('  var TYPE_LABEL = {', '};') + '\n' + slice('  function outcomeRow(c) {', EOL + '  }') + '\n' + slice('  function renderCall(c) {', EOL + '  }');
    const sb = { window: { _customerId: 'L1' }, esc: (s) => String(s == null ? '' : s), isViewer: () => false, fmtDur: () => '1:00', toDate: () => null, renderPhoneCall: () => '', String, Array };
    vm.createContext(sb);
    vm.runInContext(RENDER + '\nglobalThis.__r = renderCall;', sb);
    const pm = (matches) => sb.__r({ _id: 'bland_calls__A', _kind: 'thursday', _byNumber: true, callId: 'A', callerType: 'new_lead', route: { action: 'possible_match', possibleMatches: matches }, extraction: {} });
    const mineHtml = pm([{ leadId: 'L1' }, { leadId: 'L2' }]);
    const otherHtml = pm([{ leadId: 'L5' }]);
    ok('a by-number row where this customer is a possible match offers "Yes, it\'s them"', /data-calls-act="confirm"/.test(mineHtml) && /Matched by number/.test(mineHtml), mineHtml.slice(0, 300));
    ok('...but never "Not them — new lead" (that stays in the Thursday inbox)', !/data-calls-act="not-them"/.test(mineHtml));
    ok('a by-number row where this customer is NOT a match offers no confirm (the server would refuse it)', !/data-calls-act="confirm"/.test(otherHtml));
    const own = sb.__r({ _id: 'bland_calls__C', _kind: 'thursday', callId: 'C', callerType: 'new_lead', route: { action: 'possible_match', possibleMatches: [{ leadId: 'L5' }] }, extraction: {} });
    ok('control: a row filed by lead keeps both buttons', /data-calls-act="confirm"/.test(own) && /data-calls-act="not-them"/.test(own));
  }

  console.log('D. FAILED RECORDING COPIES ARE RETRIED');
  {
    const keep = { saveRecording: true };
    const base = { status: 'processed', callId: 'blandcall-rec-01', userId: 'own1', startedAt: new Date(NOW - 3600000), recordingError: 'recording 404' };
    ok('a processed call whose copy failed is due', T.recordingRetryDue(base, NOW, keep));
    ok('not once it has a recording', !T.recordingRetryDue(Object.assign({}, base, { recordingPath: 'calls/own1/x.mp3' }), NOW, keep));
    ok('not with no copy error (the first copy never ran)', !T.recordingRetryDue(Object.assign({}, base, { recordingError: undefined }), NOW, keep));
    ok('not while the call is being processed', ['pending', 'processing', 'reprocess'].every((s) => !T.recordingRetryDue(Object.assign({}, base, { status: s }), NOW, keep)));
    ok('not after retention removed the audio', !T.recordingRetryDue(base, NOW, { saveRecording: false }));
    ok('not after 5 copies in all', !T.recordingRetryDue(Object.assign({}, base, { recordingAttempts: 5 }), NOW, keep) && T.recordingRetryDue(Object.assign({}, base, { recordingAttempts: 4 }), NOW, keep));
    ok('not for a call over a week old', !T.recordingRetryDue(Object.assign({}, base, { startedAt: new Date(NOW - 8 * 86400000) }), NOW, keep));
    ok('not within 25 minutes of the last try', !T.recordingRetryDue(Object.assign({}, base, { recordingTriedAt: new Date(NOW - 60000) }), NOW, keep) && T.recordingRetryDue(Object.assign({}, base, { recordingTriedAt: new Date(NOW - 30 * 60000) }), NOW, keep));
    ok('not for a call id Bland could not have made', !T.recordingRetryDue(Object.assign({}, base, { callId: 'a/b' }), NOW, keep));

    const THU = require(path.join(FN, 'integrations', 'thursday.js'))._test;
    const store = new Map();
    const put = (id, d) => store.set(id, d);
    put('ok1', Object.assign({}, base, { callId: 'blandcall-ok-01' }));
    put('bad1', Object.assign({}, base, { callId: 'blandcall-bad-01', recordingAttempts: 4 }));
    put('done1', Object.assign({}, base, { callId: 'blandcall-done-01', recordingPath: 'calls/own1/done.mp3', recordingError: null }));
    put('old1', Object.assign({}, base, { callId: 'blandcall-old-01', startedAt: new Date(NOW - 10 * 86400000) }));
    const ref = (id) => ({
      get: async () => ({ exists: store.has(id), data: () => store.get(id) }),
      update: async (patch) => {
        const cur = Object.assign({}, store.get(id));
        for (const [k, v] of Object.entries(patch)) { if (v === DELETE || (v && v._op === 'delete') || (v && v.constructor && /Delete/i.test(v.constructor.name))) delete cur[k]; else cur[k] = v; }
        store.set(id, cur);
      },
    });
    const db = { collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ docs: [...store.keys()].filter((id) => (store.get(id).startedAt.getTime()) >= NOW - T.RECORDING_RETRY_WINDOW_MS).map((id) => ({ id, ref: ref(id), data: () => store.get(id) })) }) }) }) }) };
    const tried = [];
    const save = async (call, key, owner) => {
      tried.push(call.callId + '@' + owner);
      if (call.callId === 'blandcall-bad-01') throw new Error('recording 404');
      return { path: 'calls/' + owner + '/' + call.callId + '.mp3', bytes: 10, contentType: 'audio/mpeg' };
    };
    const out = await THU.retryRecordings({ db, nowMs: NOW, key: 'k', save });
    ok('the run tries only the calls that are due', tried.sort().join() === 'blandcall-bad-01@own1,blandcall-ok-01@own1', tried);
    const ok1 = store.get('ok1');
    ok('a copy that works saves the path and clears the error', ok1.recordingPath === 'calls/own1/blandcall-ok-01.mp3' && !('recordingError' in ok1) && ok1.recordingAttempts === 2, ok1);
    const bad1 = store.get('bad1');
    ok('a copy that fails again counts the try', bad1.recordingAttempts === 5 && bad1.recordingError === 'recording 404' && !bad1.recordingPath, bad1);
    ok('...and then it has used every try', T.recordingGaveUp(bad1) && !T.recordingRetryDue(bad1, NOW + 3600000, keep));
    ok('the run reports what it did', out.saved === 1 && out.failed === 1 && out.state === 'ran', out);
    const none = await THU.retryRecordings({ db, nowMs: NOW, key: '', save });
    ok('no Bland key: nothing is tried', none.state === 'no-key' && none.tried === 0);

    const probs = W.pipelineProblems(null, null, [], [bad1, ok1], NOW, {});
    const line = probs.find((p) => p.key === 'thursday_no_audio');
    ok('callWatch says when a Thursday recording could not be copied after 5 tries', line && /1 Thursday recording\(s\) could not be copied after 5 tries/.test(line.text), probs);
    ok('...control: a call that got its copy is not counted', !W.pipelineProblems(null, null, [], [ok1], NOW, {}).some((p) => p.key === 'thursday_no_audio'));
  }

  console.log('E. WIRING');
  {
    const plan = require(path.join(FN, 'integrations', 'heartbeat-plan.js')).PLAN;
    ok('the retry cron is in the heartbeat plan', plan.thursdayRecordingRetry && plan.thursdayRecordingRetry.slug === 'calls-texts-ingest');
    const map = JSON.parse(fs.readFileSync(path.join(FN, 'function-map.json'), 'utf8'));
    ok('...and in the function map', map.thursdayRecordingRetry === './integrations/thursday');
    const cm = fs.readFileSync(path.join(FN, 'cron-manifest.js'), 'utf8');
    ok('...and in the cron manifest as sending nothing', /thursdayRecordingRetry: none\(\[\],/.test(cm));
    const src = fs.readFileSync(path.join(FN, 'integrations', 'thursday.js'), 'utf8');
    ok('it is a heartbeat-wrapped schedule every 30 minutes', /^exports\.thursdayRecordingRetry = onSchedule\(\s*\{ schedule: '\*\/30 \* \* \* \*'/m.test(src));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('test crashed:', e); process.exit(1); });

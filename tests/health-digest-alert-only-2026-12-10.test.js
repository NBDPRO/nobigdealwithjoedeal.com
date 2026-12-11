/**
 * tests/health-digest-alert-only-2026-12-10.test.js
 *
 * The health digest (functions/health-digest.js) used to email every day with
 * a ~50-row table of cron gates and a subject like "$0.00 Vision · 0 photos".
 * Jo (2026-12-10): weekly OR alert-only on errors / spend spikes, no table.
 *
 *   1. the pure rules: what is an issue, the spend-spike bars, what a problem's
 *      "shape" (sig) is, and what a run does (quiet / alert / weekly)
 *   2. the subject: [NBD Pro System] prefix, names the problem, never the
 *      "$0.00 Vision" numbers
 *   3. the two bodies: no Cron Gates table; the alert carries only what is
 *      wrong; the weekly report carries the full report
 *   4. the cron run on a fake Firestore: healthy = no email and no state write
 *      churn; the first failure alerts once; the SAME failure the next day is
 *      silent; a NEW failure alerts again; recovery re-arms; Monday sends the
 *      weekly (once); a missed Monday catches up; an unreadable state doc
 *      sends rather than loses an alert; the push fires only for a fresh
 *      problem; the queue row keeps status:'pending' and kind:'health_digest'
 *   5. the email queue worker relabels health_digest rows (and only those)
 *
 * Every sender is a fake. Run: node tests/health-digest-alert-only-2026-12-10.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

// ── stubs: the module-scope imports of health-digest.js ─────────────────
const notified = [];
let aiYesterdayMicros = 0;
const state = { doc: undefined, readFails: false, writes: [] };
const queue = [];
const counts = { pending: 0, sending: 0, failed: 0 };
let renderPdfDoc = null;

function fakeDb() {
  const chain = (name) => {
    let status = null;
    const c = {
      where(f, op, v) { if (f === 'status') status = v; return c; },
      orderBy() { return c; }, limit() { return c; },
      async get() { return { forEach() {}, size: 0, docs: [], empty: true }; },
      count() { return { get: async () => ({ data: () => ({ count: counts[status] || 0 }) }) }; },
      async add(row) { if (name === 'email_queue') queue.push(row); return { id: 'q' + queue.length }; },
      doc(id) { return docRef(name + '/' + id); },
    };
    return c;
  };
  const docRef = (p) => ({
    async get() {
      if (p === 'integrations/healthDigest') {
        if (state.readFails) throw new Error('state read down');
        return { exists: state.doc !== undefined, data: () => state.doc };
      }
      if (p === 'metrics/renderPdf' && renderPdfDoc) return { exists: true, data: () => renderPdfDoc };
      if (/^ai_spend_daily\//.test(p) && aiYesterdayMicros) return { exists: true, data: () => ({ usdMicros: aiYesterdayMicros, calls: 40, features: { claude: { usdMicros: aiYesterdayMicros, calls: 40 } } }) };
      return { exists: false, data: () => ({}) };
    },
    async set(data) { state.writes.push([p, data]); state.doc = data; },
  });
  return { collection: (n) => chain(n), doc: (p) => docRef(p) };
}

const STUBS = {
  './integrations/heartbeat': { onSchedule: (o, h) => ({ __opts: o, __handler: h }) },
  'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
  'firebase-admin/firestore': {
    Timestamp: { fromMillis: (ms) => ({ ms }) },
    FieldPath: { documentId: () => '__name__' },
    FieldValue: { serverTimestamp: () => 'SERVER_TS' },
    getFirestore: () => fakeDb(),
  },
  './ops-scorecard': { gatherScorecard: async () => ({ ok: true }), scorecardHtml: () => '<div>scorecard-html</div>' },
  './owner-notify': { SMS_SECRETS: [], notifyOwner: async (db, alert) => { notified.push(alert); } },
};
const realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return realLoad.apply(this, arguments);
};
const HDM = require(path.join(FN, 'health-digest.js'));
const HD = HDM._test;
const SM = require(path.join(FN, 'system-mail.js'));

const HEALTHY = {
  vision: { userTotal: 0, userCount: 0, topLeads: [] },
  renderPdf: { attempted: false },
  imagePipe: { genuineRecent: false, noDocMatched: 0, noDocMatchedD2d: 0 },
  emailQueue: { pending: 0, sending: 0, failed: 0 },
  aiSpend: { dayKey: '2026-12-09', monthKey: '2026-12', yesterday: { usdMicros: 60000, calls: 20, features: [] }, month: { usdMicros: 600000, calls: 200, features: [] } },
};
const issuesOf = (over) => HD.healthIssues(Object.assign({ nowMs: Date.parse('2026-12-10T14:00:00Z') }, HEALTHY, over || {}));
const sigs = (issues) => issues.map((i) => i.sig).sort();

// ── 1. the pure rules ──────────────────────────────────────────────────
console.log('\n1. what is news');
{
  ok('a healthy day has no issues', issuesOf().length === 0);
  ok('...so a normal day of AI spend ($0.06) is not a spike', HD.aiSpendSpike(HEALTHY.aiSpend) === null);
  ok('...and neither is the busiest day ever measured ($0.46)', HD.aiSpendSpike({ dayKey: 'd', yesterday: { usdMicros: 460000 } }) === null);
  ok('AI spend at the bar ($1.00) is a spike; just under is not', HD.aiSpendSpike({ dayKey: 'd', yesterday: { usdMicros: 1000000 } }) !== null && HD.aiSpendSpike({ dayKey: 'd', yesterday: { usdMicros: 999999 } }) === null);
  ok('a missing / failed AI read is not a spike (it is "no data", never a false alarm)', HD.aiSpendSpike(null) === null && HD.aiSpendSpike({}) === null);
  ok('Vision spend at the bar ($1.00 in 24h) is a spike', HD.visionSpendSpike({ userTotal: 1 }, Date.parse('2026-12-10T14:00:00Z')) !== null && HD.visionSpendSpike({ userTotal: 0.99 }, 0) === null);
  const spiked = issuesOf({ aiSpend: Object.assign({}, HEALTHY.aiSpend, { yesterday: { usdMicros: 2500000, calls: 90, features: [] } }) });
  ok('an AI spike names the day and the amount', spiked.length === 1 && spiked[0].key === 'ai-spend' && /\$2\.50/.test(spiked[0].line) && spiked[0].sig === 'ai-spend:2026-12-09', JSON.stringify(spiked));
  const pdf = issuesOf({ renderPdf: { attempted: true, failRecent: true, okRecent: false, lastFailStage: 'launch' } });
  ok('every PDF render failing is an issue (the eleven-weeks bug)', pdf.length === 1 && pdf[0].key === 'render-pdf' && /launch/.test(pdf[0].line));
  ok('...renders failing while others still succeed is NOT an alert', issuesOf({ renderPdf: { attempted: true, failRecent: true, okRecent: true } }).length === 0);
  ok('an orphaned-photo-variant day is an issue, keyed by when it happened', sigs(issuesOf({ imagePipe: { genuineRecent: true, lastGenuineAtIso: '2026-12-10T01:00:00.000Z' } })).join() === 'image-pipeline:2026-12-10T01:00:00.000Z');
  ok('a failed email row is an issue whose shape includes the COUNT', sigs(issuesOf({ emailQueue: { pending: 0, sending: 0, failed: 1 } })).join() === 'email-queue-failed:1' && sigs(issuesOf({ emailQueue: { pending: 0, sending: 0, failed: 2 } })).join() === 'email-queue-failed:2');
  ok('a backlog (25+ pending) is its own issue; failed + backlog are two', sigs(issuesOf({ emailQueue: { pending: 30, sending: 0, failed: 1 } })).join() === 'email-queue-backlog,email-queue-failed:1');
  ok('an unreadable queue count is an issue (says so, never reads as healthy)', sigs(issuesOf({ emailQueue: null })).join() === 'email-queue-unreadable');
  ok('issues agree with emailQueueBad / renderPdfBroken (one definition each)', issuesOf({ emailQueue: { pending: 24, sending: 0, failed: 0 } }).length === 0 && HD.emailQueueBad({ pending: 25, failed: 0 }) === true);
}

console.log('\n1b. what a run does');
{
  const MON = Date.parse('2026-12-14T14:00:00Z'); // a Monday
  const WED = Date.parse('2026-12-09T14:00:00Z');
  const none = [];
  const one = [{ key: 'email-queue', sig: 'email-queue-failed:1', line: 'x' }];
  ok('healthy, not Monday, no state: quiet', HD.planDigest({ issues: none, state: null, nowMs: WED }).mode === 'quiet');
  ok('a new problem: alert', HD.planDigest({ issues: one, state: null, nowMs: WED }).mode === 'alert');
  ok('the same problem the next day: quiet (a standing problem is not re-sent)', HD.planDigest({ issues: one, state: { sigs: ['email-queue-failed:1'], weeklyYmd: '2026-12-07' }, nowMs: WED }).mode === 'quiet');
  const grown = [{ key: 'email-queue', sig: 'email-queue-failed:2', line: 'x' }];
  ok('the same problem GROWING (a new failed row): alert again', HD.planDigest({ issues: grown, state: { sigs: ['email-queue-failed:1'], weeklyYmd: '2026-12-07' }, nowMs: WED }).mode === 'alert');
  const both = one.concat([{ key: 'ai-spend', sig: 'ai-spend:2026-12-09', line: 'y' }]);
  const p = HD.planDigest({ issues: both, state: { sigs: ['email-queue-failed:1'], weeklyYmd: '2026-12-07' }, nowMs: WED });
  ok('one old + one new problem: alert, and only the new one is "fresh"', p.mode === 'alert' && JSON.stringify(p.fresh) === '["ai-spend:2026-12-09"]');
  ok('a problem that went away shrinks the stored set (no mail), so it alerts again if it returns', (() => {
    const q = HD.planDigest({ issues: none, state: { sigs: ['email-queue-failed:1'], weeklyYmd: '2026-12-07' }, nowMs: WED });
    return q.mode === 'quiet' && q.changed === true && q.nextState.sigs.length === 0;
  })());
  ok('quiet and unchanged: nothing to write', HD.planDigest({ issues: one, state: { sigs: ['email-queue-failed:1'], weeklyYmd: '2026-12-07' }, nowMs: WED }).changed === false);
  ok('Monday: the weekly summary, even when healthy', HD.planDigest({ issues: none, state: { sigs: [], weeklyYmd: '2026-12-07' }, nowMs: MON }).mode === 'weekly');
  ok('Monday with the weekly already sent today: not twice', HD.planDigest({ issues: none, state: { sigs: [], weeklyYmd: '2026-12-14' }, nowMs: MON }).mode === 'quiet');
  ok('...a problem that appears after the Monday summary still alerts', HD.planDigest({ issues: one, state: { sigs: [], weeklyYmd: '2026-12-14' }, nowMs: MON }).mode === 'alert');
  ok('a missed Monday catches up: 8+ days since the last summary, any weekday', HD.planDigest({ issues: none, state: { sigs: [], weeklyYmd: '2026-12-01' }, nowMs: WED }).mode === 'weekly' && HD.planDigest({ issues: none, state: { sigs: [], weeklyYmd: '2026-12-02' }, nowMs: WED }).mode === 'quiet');
  ok('no state at all on a Wednesday: not weekly (the cadence is Mondays)', HD.planDigest({ issues: none, state: null, nowMs: WED }).weekly === false);
  ok('the weekly records today; the alert keeps the old weekly date', HD.planDigest({ issues: none, state: { sigs: [], weeklyYmd: '2026-12-07' }, nowMs: MON }).nextState.weeklyYmd === '2026-12-14' && HD.planDigest({ issues: one, state: { sigs: [], weeklyYmd: '2026-12-07' }, nowMs: WED }).nextState.weeklyYmd === '2026-12-07');
  ok('a garbage state doc is treated like none (everything bad is new)', HD.planDigest({ issues: one, state: { sigs: 'nope', weeklyYmd: 7 }, nowMs: WED }).mode === 'alert');
}

// ── 2. the subject ─────────────────────────────────────────────────────
console.log('\n2. the subject');
{
  const pdfBad = { attempted: true, failRecent: true, okRecent: false, lastFailStage: 'launch' };
  const s1 = HD.subjectFor({ weekly: false, issues: issuesOf({ renderPdf: pdfBad, emailQueue: { pending: 0, failed: 3, sending: 0 } }), imagePipe: HEALTHY.imagePipe, renderPdf: pdfBad, emailQueue: { pending: 0, failed: 3, sending: 0 } });
  ok('alert: [NBD Pro System] prefix, "Health alert", and each warning', s1 === '[NBD Pro System] Health alert · ⚠ PDF renders failing · ⚠ email queue', s1);
  const s2 = HD.subjectFor({ weekly: true, issues: [], imagePipe: HEALTHY.imagePipe, renderPdf: HEALTHY.renderPdf, emailQueue: HEALTHY.emailQueue });
  ok('weekly, healthy: "all clear"', s2 === '[NBD Pro System] Weekly health summary · all clear', s2);
  const spikeIssues = issuesOf({ aiSpend: Object.assign({}, HEALTHY.aiSpend, { yesterday: { usdMicros: 3000000, calls: 1, features: [] } }) });
  const s3 = HD.subjectFor({ weekly: true, issues: spikeIssues, imagePipe: HEALTHY.imagePipe, renderPdf: HEALTHY.renderPdf, emailQueue: HEALTHY.emailQueue });
  ok('weekly with a spend spike names it', s3 === '[NBD Pro System] Weekly health summary · ⚠ spend spike', s3);
  ok('none of them carries the old "$0.00 Vision · 0 photos" numbers', ![s1, s2, s3].some((s) => /Vision|photos|\$0\.00/.test(s)));
  ok('every subject starts with the prefix (what the mail rule matches)', [s1, s2, s3].every((s) => s.indexOf(SM.SYSTEM_PREFIX) === 0));
}

// ── 3. the bodies ──────────────────────────────────────────────────────
console.log('\n3. the bodies');
{
  const baseBody = Object.assign({}, HEALTHY, { stripe: { total: 4, recentTypes: { 'invoice.paid': 4 } }, api: { total: 0, topUsers: [] }, activity: { photos: 7, portalEvents: 1 }, periodLabel: 'p', scorecard: { ok: true } });
  const weekly = HD.buildEmailBody(Object.assign({}, baseBody, { issues: [], title: 'NBD Pro · Weekly Health Summary', windowLabel: 'the last 7 days' }));
  ok('weekly: says all clear, has the full report sections, and the 7-day window', /All clear/.test(weekly) && /Email Queue/.test(weekly) && /AI Spend/.test(weekly) && /Weekly Scorecard/.test(weekly) && /Stripe Webhook Activity/.test(weekly) && /events processed in the last 7 days/.test(weekly));
  ok('weekly: NO cron-gate table (the request)', !/Cron Gates/.test(weekly) && !/>Gate<\/th>/.test(weekly));
  const bad = issuesOf({ emailQueue: { pending: 2, sending: 0, failed: 5 } });
  const alertHtml = HD.buildAlertBody({ issues: bad, periodLabel: 'p', vision: HEALTHY.vision, renderPdf: HEALTHY.renderPdf, imagePipe: HEALTHY.imagePipe, emailQueue: { pending: 2, sending: 0, failed: 5 }, aiSpend: HEALTHY.aiSpend });
  ok('alert: names the problem and shows the queue section', /Needs a look/.test(alertHtml) && /5 failed for good/.test(alertHtml) && /Email Queue/.test(alertHtml));
  ok('alert: leaves the healthy sections out (PDF renderer, AI spend, scorecard, Stripe)', !/Server PDF Renderer/.test(alertHtml) && !/AI Spend/.test(alertHtml) && !/Scorecard/.test(alertHtml) && !/Stripe/.test(alertHtml));
  ok('alert: no cron-gate table either', !/Cron Gates/.test(alertHtml) && !/>Gate<\/th>/.test(alertHtml));
  const spikeAlert = HD.buildAlertBody({ issues: issuesOf({ aiSpend: Object.assign({}, HEALTHY.aiSpend, { yesterday: { usdMicros: 2000000, calls: 80, features: [] } }) }), periodLabel: 'p', vision: HEALTHY.vision, renderPdf: HEALTHY.renderPdf, imagePipe: HEALTHY.imagePipe, emailQueue: HEALTHY.emailQueue, aiSpend: Object.assign({}, HEALTHY.aiSpend, { yesterday: { usdMicros: 2000000, calls: 80, features: [] }, month: { usdMicros: 2600000, calls: 300, features: [{ feature: 'claude', usdMicros: 2000000, calls: 80 }] } }) });
  ok('a spend-spike alert carries the AI spend section (with the feature that spent it)', /AI Spend/.test(spikeAlert) && /AI spend spike/.test(spikeAlert) && /claude/.test(spikeAlert));
  ok('problem text is HTML-escaped', !/<script>/.test(HD.buildAlertBody({ issues: [{ key: 'x', sig: 'x', line: '<script>alert(1)</script>' }], periodLabel: '<b>p</b>', vision: HEALTHY.vision, renderPdf: HEALTHY.renderPdf, imagePipe: HEALTHY.imagePipe, emailQueue: HEALTHY.emailQueue, aiSpend: null })));
}

// ── 4. the cron run ────────────────────────────────────────────────────
console.log('\n4. the run (fake Firestore, fake queue)');
const handler = HDM.healthDigestCron.__handler;
const realNow = Date.now;
async function run(iso, over) {
  Object.assign(counts, { pending: 0, sending: 0, failed: 0 }, (over && over.counts) || {});
  aiYesterdayMicros = (over && over.aiMicros) || 0;
  renderPdfDoc = (over && over.renderPdfDoc) || null;
  state.readFails = !!(over && over.stateReadFails);
  Date.now = () => Date.parse(iso);
  const before = queue.length;
  try { await handler(); } finally { Date.now = realNow; }
  return queue.slice(before);
}
(async () => {
  process.env.HEALTH_DIGEST_ENABLED = 'true';
  let sent;
  sent = await run('2026-12-09T14:00:00Z'); // Wed, healthy, no state
  ok('healthy Wednesday with no state: NO email', sent.length === 0 && notified.length === 0);
  ok('...and no pointless state write while nothing changed', state.writes.length === 1, 'first run seeds the state once: ' + state.writes.length);

  const w0 = state.writes.length;
  sent = await run('2026-12-10T14:00:00Z');
  ok('healthy Thursday: still no email, and no state write', sent.length === 0 && state.writes.length === w0);

  sent = await run('2026-12-11T14:00:00Z', { counts: { failed: 1 } });
  ok('the first failed email row: ONE alert', sent.length === 1 && /Health alert/.test(sent[0].subject) && /⚠ email queue/.test(sent[0].subject));
  const row = sent[0] || {};
  ok('...it is a system digest: prefix on the subject, kind health_digest, status pending, to the owner', row.subject.indexOf('[NBD Pro System]') === 0 && row.kind === 'health_digest' && row.status === 'pending' && row.to === 'jd@nobigdealwithjoedeal.com');
  ok('...no Cron Gates table and no "Vision" subject numbers', !/Cron Gates/.test(row.bodyHtml) && !/Vision · /.test(row.subject));
  ok('...the owner push fired for it (once)', notified.length === 1 && notified[0].key === 'health-digest:email-queue');
  ok('...and the problem is remembered', JSON.stringify(state.doc.sigs) === '["email-queue-failed:1"]');

  sent = await run('2026-12-12T14:00:00Z', { counts: { failed: 1 } });
  ok('the SAME failed row the next day: silent (no email, no second push)', sent.length === 0 && notified.length === 1);

  sent = await run('2026-12-13T14:00:00Z', { counts: { failed: 2 } });
  ok('a SECOND failed row: alerts again, and pushes again', sent.length === 1 && /2 failed/.test(sent[0].bodyHtml) && notified.length === 2);

  sent = await run('2026-12-13T15:00:00Z', { counts: { failed: 0 } });
  ok('recovered (queue clean): no mail, but the stored set is cleared', sent.length === 0 && state.doc.sigs.length === 0);
  sent = await run('2026-12-13T16:00:00Z', { counts: { failed: 2 } });
  ok('...so the same failure coming back alerts again', sent.length === 1);

  const pushedBefore = notified.length;
  sent = await run('2026-12-14T14:00:00Z', { counts: { failed: 2 } }); // Monday
  ok('Monday: the weekly summary (with the standing problem listed), as ONE email', sent.length === 1 && /Weekly health summary/.test(sent[0].subject) && /Needs a look/.test(sent[0].bodyHtml) && /Weekly Scorecard/.test(sent[0].bodyHtml));
  ok('...the weekly report uses the 7-day window wording', /the last 7 days/.test(sent[0].bodyHtml) && !/Cron Gates/.test(sent[0].bodyHtml));
  ok('...a standing problem in the weekly does NOT push again', notified.length === pushedBefore);
  ok('...and records the summary date', state.doc.weeklyYmd === '2026-12-14');
  sent = await run('2026-12-14T18:00:00Z', { counts: { failed: 2 } });
  ok('a second run the same Monday: nothing', sent.length === 0);

  const pushedBeforeSpike = notified.length;
  sent = await run('2026-12-15T14:00:00Z', { counts: { failed: 0 }, aiMicros: 1800000 });
  ok('an AI spend spike alerts (and is in the subject)', sent.length === 1 && /⚠ spend spike/.test(sent[0].subject) && /AI spend spike/.test(sent[0].bodyHtml));
  ok('...the spike is email-only (the owner push is for the three failures it always carried)', notified.length === pushedBeforeSpike);
  sent = await run('2026-12-15T18:00:00Z', { counts: { failed: 0 }, aiMicros: 1800000 });
  ok('...a second run on the same spike day is not repeated', sent.length === 0);
  sent = await run('2026-12-16T14:00:00Z', { counts: { failed: 0 }, aiMicros: 1800000 });
  ok('...the NEXT day is a different yesterday, so a second spike day is its own alert', sent.length === 1 && /⚠ spend spike/.test(sent[0].subject));

  sent = await run('2026-12-17T14:00:00Z', { stateReadFails: true, counts: { failed: 2 } });
  ok('an unreadable state doc: the problem is sent anyway (a repeat beats a lost alert)', sent.length === 1);

  sent = await run('2026-12-18T14:00:00Z', { counts: { failed: 0 }, renderPdfDoc: { okCount: 0, failCount: 3, lastFailAt: { toDate: () => new Date('2026-12-18T10:00:00Z') }, lastFailStage: 'launch' } });
  ok('every PDF render failing alerts, with the push', sent.length === 1 && /⚠ PDF renders failing/.test(sent[0].subject) && notified.some((n) => /render-pdf/.test(n.key)));

  process.env.HEALTH_DIGEST_ENABLED = 'false';
  sent = await run('2026-12-21T14:00:00Z', { counts: { failed: 9 } });
  ok('the flag off: nothing, not even on a Monday', sent.length === 0);
  delete process.env.HEALTH_DIGEST_ENABLED;

  // ── 5. the queue worker relabels digest rows only ──────────────────
  console.log('\n5. email queue worker');
  {
    const sentMails = [];
    const rows = [
      { kind: 'health_digest', to: 'jd@nobigdealwithjoedeal.com', subject: '[NBD Pro System] Health alert', bodyHtml: '<p>x</p>', bodyPlain: 'x', status: 'pending' },
      { kind: 'health_digest', to: 'jd@nobigdealwithjoedeal.com', subject: 'No prefix yet', bodyPlain: 'x', status: 'pending' },
      { kind: 'dunning', to: 'owner@example.test', subject: 'Payment failed', bodyPlain: 'x', status: 'pending' },
      { to: 'someone@example.test', subject: 'Your data was erased', bodyPlain: 'x', status: 'pending' },
    ];
    const mk = (r, i) => ({ id: 'r' + i, ref: { update: async () => {} }, data: () => r });
    const docs = rows.map(mk);
    const db = {
      collection: () => ({
        where() { return this; }, orderBy() { return this; }, limit() { return this; },
        async get() { return { docs, size: docs.length }; },
      }),
      runTransaction: async (fn) => fn({ get: async (ref) => ({ exists: true, data: () => docs.find((d) => d.ref === ref).data() }), update() {} }),
    };
    let handlerW = null;
    const WSTUBS = {
      './heartbeat': { onSchedule: (o, h) => { handlerW = h; return {}; } },
      'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
      'firebase-functions/params': { defineSecret: (n) => ({ name: n, value: () => (n === 'EMAIL_FROM' ? 'Joe Deal <jd@nobigdealwithjoedeal.com>' : 're_' + 'testkey') }) },
      'firebase-admin/firestore': { Timestamp: { fromMillis: (ms) => ms }, FieldValue: { serverTimestamp: () => 'TS' }, getFirestore: () => db },
      resend: { Resend: function () { this.emails = { send: async (m) => { sentMails.push(m); return { data: { id: 'x' }, error: null }; } }; } },
    };
    const loadW = Module._load;
    Module._load = function (request) { if (Object.prototype.hasOwnProperty.call(WSTUBS, request)) return WSTUBS[request]; return loadW.apply(this, arguments); };
    try {
      delete require.cache[require.resolve(path.join(FN, 'integrations/email-queue-worker.js'))];
      require(path.join(FN, 'integrations/email-queue-worker.js'));
      await handlerW();
    } finally { Module._load = loadW; }
    ok('four rows were sent', sentMails.length === 4, String(sentMails.length));
    ok('health_digest rows go out as "NBD Pro System <same address>"', sentMails[0].from === 'NBD Pro System <jd@nobigdealwithjoedeal.com>' && sentMails[1].from === 'NBD Pro System <jd@nobigdealwithjoedeal.com>', sentMails[0].from);
    ok('...with the prefix added once (never doubled) and added when missing', sentMails[0].subject === '[NBD Pro System] Health alert' && sentMails[1].subject === '[NBD Pro System] No prefix yet', sentMails[0].subject + ' | ' + sentMails[1].subject);
    ok('every other kind keeps its sender and subject untouched (dunning, erasure)', sentMails[2].from === 'Joe Deal <jd@nobigdealwithjoedeal.com>' && sentMails[2].subject === 'Payment failed' && sentMails[3].from === 'Joe Deal <jd@nobigdealwithjoedeal.com>' && sentMails[3].subject === 'Your data was erased');
  }

  Module._load = realLoad;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('\nFAILED:'); for (const f of fails) console.log('  - ' + f); process.exit(1); }
})().catch((e) => { Module._load = realLoad; console.error(e); process.exit(1); });

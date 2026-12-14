#!/usr/bin/env node
/**
 * One short daily digest (2026-12-10, Jo's email-noise ask, items 3 and 4).
 *
 *  A. The "Still open: N people waiting on you" email is RETIRED while the 06:45
 *     brief carries the open list (the same switch that folded the 07:15 calls
 *     email into it). The push, bell and Home stay the real-time tell, and the
 *     ladder still climbs.
 *  B. Every way the brief can NOT be carrying the list keeps that email (a
 *     duplicate beats a lost reminder).
 *  C. The dead-phone alarm ("Your phone did not get the alert") stays real-time
 *     and unlabelled, and with the ladder email retired it covers the rung-3
 *     person too, once. Brief off: the old split is unchanged (ladder email
 *     only, no double mail).
 *  D. The morning brief, the daily lead digest and the monthly marketing report
 *     carry the [NBD Pro System] label at the send site; buildBrief's own
 *     subject (and its goldens) is untouched.
 *
 * Run: node tests/one-daily-digest-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const W = require(path.join(ROOT, 'functions/call-watch-logic.js'));
const SystemMail = require(path.join(ROOT, 'functions/system-mail.js'));
const MB = require(path.join(ROOT, 'functions/morning-brief-logic.js'));
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const H = 3600000, MIN = 60000;
const T0 = Date.parse('2026-10-02T14:00:00Z'); // 10 AM ET
const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const PREFIX = SystemMail.SYSTEM_PREFIX;
const FLAGS = ['MORNING_BRIEF_ABSORB_ENABLED', 'MORNING_BRIEF_ENABLED', 'EMAIL_FROM', 'SYSTEM_EMAIL_FROM'];

// Stubs for the two senders that run inside onSchedule (lead digest, marketing report):
// the real Resend client and Firestore are swapped for fakes, only for those two files.
const resendSent = [];
let currentDb = null;
const realLoad = Module._load;
Module._load = function (request, parent) {
  if (request === 'resend' && parent && /functions[\\/](lead-digest|marketing-report)\.js$/.test(parent.filename)) {
    return { Resend: class { constructor() { this.emails = { send: async (m) => { resendSent.push(m); return { data: { id: 'x' }, error: null }; } }; } } };
  }
  const real = realLoad.apply(this, arguments);
  if (request === 'firebase-admin/firestore' && parent && /functions[\\/](lead-digest|marketing-report)\.js$/.test(parent.filename)) {
    return Object.assign({}, real, { getFirestore: () => currentDb });
  }
  return real;
};

/** Run fn with the given env values set (others in FLAGS removed), then put them back. */
async function withEnv(vars, fn) {
  const saved = {};
  FLAGS.forEach((k) => { saved[k] = process.env[k]; delete process.env[k]; });
  Object.keys(vars || {}).forEach((k) => { process.env[k] = vars[k]; });
  try { return await fn(); }
  finally { FLAGS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }); }
}

process.env.CALL_CENTER_INGEST_ENABLED = 'false'; process.env.CALL_CENTER_TRANSCRIBE_ENABLED = 'false';
const { runWatch } = require(path.join(ROOT, 'functions/call-watch.js'))._internal;

/** Fake Firestore for runWatch. user: undefined = Jo with an email, 'throws' = unreadable, or the doc's data. */
function mk(rows, user) {
  const docs = { 'integrations/callWatch': { lastCheckAtMs: T0 - 2 * H } };
  const snap = (r) => ({ docs: r.map((x) => ({ id: x.id, data: () => x })) });
  const q = (r) => { const o = { where: () => o, orderBy: () => o, limit: () => o, get: async () => snap(r) }; return o; };
  return {
    docs,
    collection(n) {
      if (n === 'phone_calls') return q(this.rows);
      if (n === 'notifications') return { add: async () => {} };
      if (n === 'users') {
        return { doc: () => ({ get: async () => {
          if (user === 'throws') throw new Error('users read failed');
          const data = user === undefined ? { email: 'jo@example.invalid' } : user;
          return { exists: true, data: () => data };
        } }) };
      }
      return q([]);
    },
    doc: (p) => ({ get: async () => ({ exists: p in docs, data: () => docs[p] }), set: async (v) => { docs[p] = v; } }),
    getAll: async (...r) => r.map(() => ({ exists: false, data: () => null })),
    rows,
  };
}
const row = { id: 'ux', userId: 'x', urgent: true, contactName: 'Maria', startedAtMs: T0 - 5 * MIN, createdAtMs: T0 - 5 * MIN, status: 'noted' };
const BOTH_ON = { MORNING_BRIEF_ABSORB_ENABLED: 'true', MORNING_BRIEF_ENABLED: 'true' };

/** Tells at T0, +2h, +4h (and +6h when asked). pushes[i] is the push result for the i-th run. */
async function tells({ env, user, pushes, runs }) {
  return withEnv(env, async () => {
    const db = mk([row], user);
    const mails = [], pushed = [];
    const errors = [];
    for (let i = 0; i < (runs || 3); i++) {
      const res = pushes ? pushes[i] : { sent: 1 };
      try {
        await runWatch({ db, nowMs: T0 + i * 2 * H, live: true, push: async () => { pushed.push(i); return res; }, email: async (m) => { mails.push(m); } });
      } catch (e) { errors.push(e); }
    }
    return { db, mails, pushed, errors, st: db.docs['integrations/callWatch'] };
  });
}

(async () => {
  console.log('A. brief carrying the list -> no "Still open" email, the ladder still climbs');
  const a = await tells({ env: BOTH_ON, runs: 4 });
  ok('four runs through the whole ladder: no email at all', a.mails.length === 0, a.mails.map((m) => m.subject).join(' | '));
  ok('the third tell still ran: the person reached rung 3 and stays there', a.st.ladder['call:ux'] && a.st.ladder['call:ux'].n === 3, JSON.stringify(a.st.ladder));
  ok('the push is still the real-time tell on all three rungs, and stops once exhausted', a.pushed.join(',') === '0,1,2', a.pushed.join(','));
  ok('no "last email" is recorded (nothing was sent)', !a.st.lastEmail, JSON.stringify(a.st.lastEmail));

  console.log('B. any reason the brief is NOT carrying the list -> the email stays');
  const controls = [
    ['both flags unset (today\'s default)', {}, undefined],
    ['absorb flag on but the brief itself off', { MORNING_BRIEF_ABSORB_ENABLED: 'true' }, undefined],
    ['brief on but absorb flag unset', { MORNING_BRIEF_ENABLED: 'true' }, undefined],
    ['owner switched the brief off', BOTH_ON, { email: 'jo@example.invalid', morningBriefEnabled: false }],
    ['owner settings unreadable', BOTH_ON, 'throws'],
    ['no owner email on file', BOTH_ON, {}],
  ];
  for (const [label, env, user] of controls) {
    const c = await tells({ env, user });
    ok(label + ': exactly one "Still open" email on the third tell, recorded',
      c.mails.length === 1 && /^Still open: 1 person waiting on you/.test(c.mails[0].subject) && c.st.lastEmail && c.st.lastEmail.ok === true,
      c.mails.map((m) => m.subject).join(' | '));
  }
  ok('the ladder email is not labelled: with the brief off it is the only reminder, so it must not be filed away',
    !(await tells({ env: {} })).mails.some((m) => SystemMail.isSystemSubject(m.subject)));

  console.log('C. dead phone: the alarm stays real-time, unlabelled, once');
  const dead = { sent: 0, failed: 1 };
  const c1 = await tells({ env: BOTH_ON, pushes: [{ sent: 1 }, { sent: 1 }, dead] });
  ok('the run still fails loudly (the heartbeat reports it)', c1.errors.length === 1 && /reached 0 devices/.test(c1.errors[0].message), c1.errors.map((e) => e.message).join('|'));
  ok('brief carrying the list: ONE email, the alarm, and it names the rung-3 person',
    c1.mails.length === 1 && /^Your phone did not get the alert: 1 person waiting on you/.test(c1.mails[0].subject) && /Maria/.test(c1.mails[0].text), c1.mails.map((m) => m.subject).join(' | '));
  ok('...unlabelled (an alarm filed into a folder is an alarm nobody sees)', !SystemMail.isSystemSubject(c1.mails[0].subject));
  ok('...recorded as the unreached email, not as a ladder email', c1.st.lastUnreachedEmail && c1.st.lastUnreachedEmail.ok === true && !c1.st.lastEmail);
  const c2 = await tells({ env: {}, pushes: [{ sent: 1 }, { sent: 1 }, dead] });
  ok('brief not carrying the list: the ladder email covers the rung-3 person, the alarm adds nothing (no double mail)',
    c2.mails.length === 1 && /^Still open: 1 person/.test(c2.mails[0].subject) && !c2.st.lastUnreachedEmail, c2.mails.map((m) => m.subject).join(' | '));
  const c3 = await tells({ env: BOTH_ON, pushes: [dead, dead], runs: 2 });
  ok('a phone that is dead from the first run: one alarm, and the second dead run does not repeat it',
    c3.mails.length === 1 && /^Your phone did not get the alert/.test(c3.mails[0].subject), c3.mails.map((m) => m.subject).join(' | '));

  console.log('D. the digests carry the [NBD Pro System] label at the send site');
  // D1: the 06:45 brief (runMorningBrief with a fake db and a fake Resend, like morning-brief-2026-10-01)
  const MBR = require(path.join(ROOT, 'functions/morning-brief.js'));
  const nowMs = Date.parse('2026-12-10T11:45:00Z'); // 06:45 ET
  const bstore = { ['users/' + OWNER]: { email: 'jo@example.invalid' } };
  const anyQ = () => { const o = new Proxy({}, { get: (_, k) => (k === 'get' ? async () => ({ docs: [], size: 0, empty: true, forEach() {} }) : () => o) }); return o; };
  const bdb = {
    collection: (n) => (n === 'users' ? { doc: (id) => ({ get: async () => ({ exists: ('users/' + id) in bstore, data: () => bstore['users/' + id] }) }) } : anyQ()),
    collectionGroup: () => anyQ(),
    doc: (p) => ({ get: async () => ({ exists: p in bstore, data: () => bstore[p] }), set: async (v) => { bstore[p] = v; } }),
  };
  const sections = { newLeads: [], promises: [{ kind: 'due', callId: 'c9', leadId: null, who: 'Dana', promises: ['send the quote'], due: '2026-12-10', summary: '' }], reviewAsks: [], promiseCheckFailed: false, quietLines: [] };
  const sentB = [];
  const makeResend = () => ({ emails: { send: async (m) => { sentB.push(m); return { data: { id: 'x' }, error: null }; } } });
  const quiet = { info() {}, warn() {}, error() {} };
  const runBrief = (env) => MBR._test.runMorningBrief({ db: bdb, env, nowMs, makeResend, log: quiet, owner: OWNER, sections: async () => sections, briefLines: async () => ({}) });
  const baseEnv = { MORNING_BRIEF_ENABLED: 'true', MORNING_BRIEF_ABSORB_ENABLED: 'true', RESEND_API_KEY: 're_test', EMAIL_FROM: 'Joe Deal <jd@nobigdealwithjoedeal.com>' };
  const r1 = await runBrief(baseEnv);
  const plain = MB.buildBrief({ appointments: [], leads: [], jobs: [], nowMs, invoices: [], activityByLead: {}, stormProofsByLead: {}, sections, briefLines: {}, weatherByLead: {}, needsWeek: [], delta: null });
  ok('the brief sends, subject labelled, the rest of the subject exactly buildBrief\'s',
    r1.status === 'sent' && sentB[0].subject === PREFIX + ' ' + plain.subject && /^\[NBD Pro System\] Today \(/.test(sentB[0].subject), sentB[0] && sentB[0].subject);
  ok('buildBrief\'s own subject stays unlabelled (the flag-off goldens depend on it)', !SystemMail.isSystemSubject(plain.subject));
  ok('From: same verified address, display name "NBD Pro System"', sentB[0].from === 'NBD Pro System <jd@nobigdealwithjoedeal.com>', sentB[0].from);
  await runBrief(Object.assign({}, baseEnv, { SYSTEM_EMAIL_FROM: 'NBD Pro System <system@nobigdealwithjoedeal.com>' }));
  ok('SYSTEM_EMAIL_FROM (optional, non-secret) swaps in a separate verified address', sentB[1].from === 'NBD Pro System <system@nobigdealwithjoedeal.com>', sentB[1].from);
  ok('the brief still goes to Jo and the two digest inboxes (routing is only a label)', Array.isArray(sentB[0].to) && sentB[0].to.indexOf('jo@example.invalid') >= 0 && sentB[0].to.indexOf('jd@nobigdealwithjoedeal.com') >= 0);

  // D2: the daily lead digest (dormant while the brief absorbs; labelled if it ever sends)
  const ld = require(path.join(ROOT, 'functions/lead-digest.js'));
  const lead = { firstName: 'Dana', lastName: 'Roe', phone: '5135550100', address: '1 Main St', createdAt: { toDate: () => new Date(Date.now() - H) } };
  currentDb = {
    collection: (c) => ({ where: () => ({ limit: () => ({ get: async () => ({ docs: c === 'contact_leads' ? [{ data: () => lead }] : [] }) }) }) }),
    doc: () => ({ get: async () => ({ exists: true, data: () => ({ email: 'jo@example.invalid' }) }) }),
  };
  currentDb.collection = ((orig) => (c) => (c === 'users' ? { doc: () => ({ get: async () => ({ exists: true, data: () => ({ email: 'jo@example.invalid' }) }) }) } : orig(c)))(currentDb.collection);
  await withEnv({ EMAIL_FROM: 'NBD Pro <noreply@nobigdealwithjoedeal.com>' }, () => ld.dailyLeadDigest.run({}));
  ok('lead digest (brief off): labelled subject and From name', resendSent.length === 1 && resendSent[0].subject === PREFIX + ' ☀️ 1 lead in the last 24h' && resendSent[0].from === 'NBD Pro System <noreply@nobigdealwithjoedeal.com>', resendSent[0] && (resendSent[0].subject + ' / ' + resendSent[0].from));
  await withEnv(BOTH_ON, () => ld.dailyLeadDigest.run({}));
  ok('lead digest (brief carrying it): still sends nothing', resendSent.length === 1);

  // D3: the monthly marketing report
  const mr = require(path.join(ROOT, 'functions/marketing-report.js'));
  resendSent.length = 0;
  const mdoc = { data: () => ({ name: 'Dana Roe', source: 'estimate', createdAt: { toDate: () => new Date() } }) };
  currentDb = { collection: () => { const o = { where: () => o, orderBy: () => o, limit: () => o, get: async () => ({ docs: [mdoc], size: 1, empty: false, forEach: (f) => f(mdoc) }) }; return o; } };
  await withEnv({}, () => mr.monthlyMarketingReport.run({}));
  ok('marketing report: labelled subject and From name', resendSent.length === 1 && /^\[NBD Pro System\] 📊 .+ marketing report — \d+ leads$/.test(resendSent[0].subject) && /^NBD Pro System <[^<>@\s]+@[^<>\s]+>$/.test(resendSent[0].from), resendSent[0] && (resendSent[0].subject + ' / ' + resendSent[0].from));

  console.log('E. wiring (source)');
  const watchSrc = fs.readFileSync(path.join(ROOT, 'functions/call-watch.js'), 'utf8').replace(/\r\n/g, '\n');
  ok('call-watch labels nothing: its only emails are the ladder reminder and the dead-phone alarm', !/system-mail|SystemMail/.test(watchSrc.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')));

  Module._load = realLoad;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

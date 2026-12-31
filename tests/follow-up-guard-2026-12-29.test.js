/**
 * tests/follow-up-guard-2026-12-29.test.js: stop on reply, one limit per customer, one list to approve
 * (switch followUpGuard, off by default).
 *
 *   1. the two copies of follow-up-guard-logic.js are the same bytes;
 *   2. the rules: what counts as an answer, what counts as a follow-up, the limit and its date, the job states;
 *   3. the server half: off = one flag read and "go"; on = holds; a failed read holds and never claims;
 *   4. each sweep that can send on its own asks AFTER its own checks and BEFORE its claim, and can only hold;
 *   5. the estimate list: off = exactly as before; on = held customers are moved out with the reason;
 *   6. the approval list: every kind, the words, the exact path each Send takes, edit, skip, on hold, one send at a time.
 * Synthetic data only. Run: node tests/follow-up-guard-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); } else { failed++; console.log('  ✗ ' + label + (detail !== undefined ? '  -- ' + JSON.stringify(detail).slice(0, 300) : '')); }
}
const L = require(path.join(ROOT, 'functions/follow-up-guard-logic.js'));
// What a person reads on the screen (rendered output, never source text).
const sees = (shown, re) => re.exec(shown) !== null;
const H = 3600000, D = 24 * H;
const NOW = Date.UTC(2026, 11, 29, 17);   // Tuesday noon Eastern
const est = (o) => Object.assign({ id: 'L1', firstName: 'Zed', lastName: 'Test', phone: '5135550100', email: 'zed@example.com', userId: 'co', companyId: 'co', stage: 'estimate_sent_cash', createdAt: NOW - 20 * D, lastSharedAt: NOW - 6 * D }, o);
const hold = (now) => (l, k) => { const c = L.decide({ lead: l, kind: k, nowMs: now }); return c.ok ? null : c; };
const ask = (lead, o) => L.decide(Object.assign({ lead, kind: 'estimate', nowMs: NOW }, o));

console.log('1. mirror');
ok('functions/ and docs/pro/js copies are byte-identical', fs.readFileSync(path.join(ROOT, 'functions/follow-up-guard-logic.js')).equals(fs.readFileSync(path.join(ROOT, 'docs/pro/js/follow-up-guard-logic.js'))));

console.log('2. rules');
{
  ok('nobody answered, nothing sent this week: go', ask(est()).ok === true);
  const r = ask(est({ lastEstimateNudgeAt: NOW - 3 * D, lastInboundAt: NOW - 2 * D }));
  ok('a text after the last follow-up stops it, in plain words', r.ok === false && r.stop === true && r.code === 'replied' && r.why === 'They texted back Sunday', r);
  ok('a text BEFORE the last follow-up does not', ask(est({ lastEstimateNudgeAt: NOW - 1 * D, lastInboundAt: NOW - 2 * D })).ok === true);
  ok('no follow-up yet: an answer after the estimate went out stops the first one', ask(est({ lastInboundAt: NOW - 5 * D })).code === 'replied');
  ok('...and one from before the estimate does not', ask(est({ lastInboundAt: NOW - 7 * D })).ok === true);
  const via = (logs) => ask(est({ lastEstimateNudgeAt: NOW - 3 * D }), { logs });
  ok('portal message', ask(est({ lastEstimateNudgeAt: NOW - 3 * D, lastHomeownerMessageAt: NOW - H })).why === 'They wrote in the portal today');
  ok('a text on the owner\'s own phone counts', via(L.fromPhoneTexts([{ direction: 'inbound', sentAtMs: NOW - 26 * H }])).why === 'They texted back yesterday');
  ok('...a group thread, or my own text, does not', via(L.fromPhoneTexts([{ direction: 'inbound', group: true, sentAtMs: NOW - H }, { direction: 'outbound', sentAtMs: NOW - H }])).ok);
  ok('a received row in the text log counts', via(L.fromTexts([{ status: 'received', direction: 'inbound', date: NOW - H }])).code === 'replied');
  ok('they called (answered or missed)', via(L.fromCalls([{ direction: 'inbound', startedAtMs: NOW - H, durationSec: 0 }])).why === 'They called today');
  ok('my call that lasted counts as a talk; a 30 second voicemail does not', via(L.fromCalls([{ direction: 'outbound', startedAtMs: NOW - H, durationSec: 60 }])).why === 'You talked on the phone today'
    && via(L.fromCalls([{ direction: 'outbound', startedAtMs: NOW - H, durationSec: 30 }])).ok);
  ok('tapping Call (lastContactedAt, type call) is not an answer', ask(est({ lastEstimateNudgeAt: NOW - 3 * D, lastContactedAt: NOW - H, lastContactType: 'call' })).ok);
  ok('an older answer shows its date', ask(est({ lastSharedAt: NOW - 30 * D, lastInboundAt: Date.UTC(2026, 11, 3, 17) })).why === 'They texted back on Dec 3');
  ok('writing again after their answer starts the sequence again', ask(est({ lastInboundAt: NOW - 2 * D, lastEstimateNudgeAt: NOW - 1 * D })).ok);

  const two = est({ lastEstimateNudgeAt: NOW - 1 * D, followUpSentLog: [{ k: 'estimate', t: NOW - 4 * D }] });
  const lim = ask(two);
  ok('the default is 2 in 7 days, all kinds together; the third waits and shows its date', lim.code === 'limit' && lim.stop === false && lim.nextAtMs === NOW + 3 * D && sees(lim.why, /The next one can go Friday, Jan 1$/), lim);
  ok('a review ask counts toward the same limit', ask(est({ lastEstimateNudgeAt: NOW - 1 * D, reviewRequestedAt: NOW - 3 * D })).code === 'limit');
  ok('the 7 days roll: exactly 7 days old is out', ask(est({ lastEstimateNudgeAt: NOW - 1 * D, followUpSentLog: [{ k: 'estimate', t: NOW - 7 * D }] })).ok);
  ok('with a limit of 1 the second waits 7 days from the first', ask(est({ lastEstimateNudgeAt: NOW - 1 * D }), { max: 1 }).nextAtMs === NOW + 6 * D);
  ok('one send with three traces is one follow-up', ask(est({ lastEstimateNudgeAt: NOW - 2 * D, followUpSentLog: [{ k: 'estimate', t: NOW - 2 * D + 5 }] }), { logs: L.fromTexts([{ source: 'estimate_followup', status: 'sent_by_owner', date: NOW - 2 * D - 4000 }]) }).ok);
  ok('the live 2, 5 and 10 day sequence never waits on its own limit', [2, 5, 10].every((d, i, a) => {
    const s = NOW - d * D; return ask(est({ lastSharedAt: s, followUpSentLog: a.slice(0, i).map((x) => ({ k: 'estimate', t: s + x * D })) })).ok;
  }));
  const src = L.fromTexts([{ source: 'phone_share', date: NOW - H, status: 'sent' }, { source: 'agent_draft', agentItemId: 'pxd_fu_reply_ack_L1_1', date: NOW - H }, { source: 'agent_draft', agentItemId: 'pxd_ar_day_L1_1', date: NOW - H },
    { source: 'estimate_followup', status: 'failed', date: NOW - H }, { source: 'agent_draft', agentItemId: 'pxd_est_follow_d3_L1_1', date: NOW - H }, { source: 'agent_draft', agentItemId: 'storm_x_L1', date: NOW - H }]).sent;
  ok('a plain text, an answer, an appointment reminder and a failed text are not follow-ups', src.map((s) => s.kind).join() === 'estimate,lead', src);
  ok('company limit: a whole number 1 to 7, anything else is the default', [1, 7].every((n) => L.maxFor({ followUpMaxPer7Days: n }) === n) && [0, 8, 2.5, '3', null, undefined].every((n) => L.maxFor({ followUpMaxPer7Days: n }) === 2) && L.maxFor(null) === 2);

  ok('do not contact, lost and won stop an estimate follow-up', ask(est({ doNotContact: true })).code === 'dnc' && ask(est({ dnc: true })).code === 'dnc' && ask(est({ stage: 'lost' })).code === 'lost' && ask(est({ stageRole: 'won' })).code === 'won' && ask(est({ stage: 'contract_signed' })).code === 'won');
  const paid = est({ stage: 'final_payment', stageRole: 'won', lastInboundAt: NOW - H });
  ok('a won job, or an old message, never stops the FIRST review ask', ask(paid, { kind: 'review' }).ok === true);
  ok('an answer to the review ask stops its reminder', ask(est({ stage: 'closed', reviewAutoAsk: { sentAtMs: NOW - 7 * D + H }, lastInboundAt: NOW - H }), { kind: 'review' }).code === 'replied');
  ok('do not contact and lost stop a review ask', ask(est({ dnc: true }), { kind: 'review' }).code === 'dnc' && ask(est({ stage: 'lost' }), { kind: 'review' }).code === 'lost');
  ok('the message a lead came in with is not a reply', ask(est({ lastSharedAt: null, createdAt: NOW - D, lastInboundAt: NOW - D + 1000 }), { kind: 'lead' }).ok && ask(est({ lastSharedAt: null, createdAt: NOW - D, lastInboundAt: NOW - H }), { kind: 'lead' }).code === 'replied');
  const log = L.sentLog({ followUpSentLog: Array.from({ length: 20 }, (_, i) => ({ k: 'estimate', t: NOW - (21 - i) * D })).concat([{ k: 'junk', t: 5 }]) }, 'review', NOW);
  ok('a nudge stamped before the switch was on is carried into the log', L.sentLog({ lastEstimateNudgeAt: NOW - 3 * D }, 'estimate', NOW).map((x) => x.t).join() === (NOW - 3 * D) + ',' + NOW);
  ok('the lead keeps its last 12 moments, kinds only', log.length === 12 && log[11].k === 'review' && log[11].t === NOW && log.every((x) => Object.keys(x).join() === 'k,t'));
}

// ── a small Firestore stand-in: docs by path, queries by equality, every read counted ──
function fakeDb(docs, rows, opts) {
  const o = opts || {}, log = { reads: [], writes: [] };
  const snapOf = (p) => ({ exists: !!docs[p], id: p.split('/').pop(), data: () => docs[p], ref: refOf(p) });
  function refOf(p) {
    return {
      path: p, id: p.split('/').pop(),
      get: async () => { log.reads.push(p); if (o.fail && o.fail.test(p)) throw new Error('read failed'); return snapOf(p); },
      update: async (x) => { log.writes.push([p, x]); docs[p] = Object.assign({}, docs[p], x); }, create: async (x) => { log.writes.push([p, x]); docs[p] = x; }, set: async (x) => { log.writes.push([p, x]); },
      collection: (c) => coll(p + '/' + c),
    };
  }
  function coll(name) {
    const q = (filters) => ({
      where: (f, op, v) => q(filters.concat([[f, op, v]])), orderBy: () => q(filters), limit: () => q(filters),
      get: async () => {
        log.reads.push(name); if (o.fail && o.fail.test(name)) throw new Error('read failed');
        const hit = (rows[name] || []).filter((r) => filters.every(([f, op, v]) => (op === '==' ? r[f] === v : op === '<=' ? r[f] <= v : true)));
        return { empty: !hit.length, size: hit.length, docs: hit.map((r) => ({ id: r.id, data: () => r, ref: refOf(name + '/' + r.id) })) };
      },
    });
    return Object.assign(q([]), { doc: (id) => refOf(name + '/' + id), add: async (x) => { log.writes.push([name, x]); } });
  }
  return { collection: coll, doc: refOf, runTransaction: async () => { log.writes.push(['transaction']); return false; }, log };
}
const ON = { 'feature_flags/_default': { followUpGuard: true } };

(async () => {
  console.log('3. the server half');
  const S = require(path.join(ROOT, 'functions/follow-up-guard.js'));
  const go = (db, lead, kind) => S.check(db, { lead, leadId: 'L1', companyId: 'co', kind: kind || 'estimate', nowMs: NOW });
  {
    const replied = est({ lastInboundAt: NOW - H });
    const off = fakeDb({}, {});
    const r = await go(off, replied);
    ok('switch off: go, whatever the customer did, and only the flag was read', r.ok === true && r.on === false && off.log.reads.join() === 'feature_flags/_default,feature_flags/co', off.log.reads);
    ok('anything but true is off; the company\'s own flag wins over the default', (await go(fakeDb({ 'feature_flags/_default': { followUpGuard: 'true' } }, {}), replied)).ok && (await go(fakeDb({ 'feature_flags/_default': { followUpGuard: true }, 'feature_flags/co': { followUpGuard: false } }, {}), replied)).ok);
    ok('switch on: held', (await go(fakeDb(Object.assign({}, ON), {}), replied)).code === 'replied');
    ok('a text to the owner\'s phone is found', (await go(fakeDb(Object.assign({}, ON), { phone_texts: [{ id: 't', leadId: 'L1', userId: 'co', direction: 'inbound', sentAtMs: NOW - H }] }), est())).code === 'replied');
    const mail = { id: 'm', fromHash: crypto.createHash('sha256').update('zed@example.com').digest('hex'), receivedAtMs: NOW - H };
    ok('an email answer is found by the address hash, whatever its case', (await go(fakeDb(Object.assign({}, ON), { 'mail_feed/co/messages': [mail] }), est({ email: ' Zed@Example.com ' }))).why === 'They emailed today');
    ok('another customer\'s rows are not read as this one\'s', (await go(fakeDb(Object.assign({}, ON), { phone_texts: [{ id: 't', leadId: 'L2', userId: 'co', direction: 'inbound', sentAtMs: NOW - H }] }), est())).ok);
    const sent = { sms_log: [{ id: 's', leadId: 'L1', companyId: 'co', source: 'estimate_followup', status: 'sent_by_owner', date: NOW - 3 * D }] };
    ok('the company\'s own limit is used', (await go(fakeDb(Object.assign({}, ON), sent), est())).ok && (await go(fakeDb(Object.assign({ 'companyProfile/co': { followUpMaxPer7Days: 1 } }, ON), sent), est())).code === 'limit');
    for (const f of [/^phone_texts$/, /^sms_log$/, /^companyProfile/, /^feature_flags/]) {
      const x = await go(fakeDb(Object.assign({}, ON), {}, { fail: f }), est());
      ok('a failed read of ' + f.source + ' holds and says so, not final', x.ok === false && x.code === 'unverified' && x.stop === false);
    }
  }

  console.log('4. the sweeps');
  {
    const SW = require(path.join(ROOT, 'functions/doc-link-followup.js'));
    const run = async (flags, lead, extra) => {
      const tok = { id: 'tok1234567890', purpose: 'secure_doc', status: 'active', leadId: 'L1', companyId: 'co', ownerUid: 'co', userId: 'co', followUpDueAtMs: NOW - H, firstOpenedAt: NOW - 25 * H, docLabel: 'Estimate' };
      const db = fakeDb(Object.assign({ 'leads/L1': lead }, flags), Object.assign({ report_share_tokens: [tok] }, extra));
      const out = await SW.runSweep({ db, nowMs: NOW, live: true });
      return { out, w: db.log.writes, filed: db.log.writes.some((x) => /^agent_inbox/.test(x[0])) };
    };
    const talked = { phone_calls: [{ id: 'c', leadId: 'L1', direction: 'outbound', durationSec: 300, startedAtMs: NOW - H }] };
    ok('document link, switch off: files the owner\'s reminder as before', (await run({}, est({ lastSharedAt: NOW - 2 * D }), talked)).filed);
    const a = await run(ON, est({ lastSharedAt: NOW - 2 * D }), talked);
    ok('switch on, they talked since it was opened: not filed, and closed', !a.filed && a.w.some((x) => x[1].followUpDueAtMs === null && x[1].followUpSkippedReason === 'guard_replied'), a.w);
    const b = await run(ON, est({ lastSharedAt: NOW - 8 * D, lastEstimateNudgeAt: NOW - 2 * D, followUpSentLog: [{ k: 'lead', t: NOW - 3 * D }] }));
    ok('over the limit: not filed, comes back on the first free day', !b.filed && b.w.some((x) => x[1].followUpDueAtMs === NOW + 4 * D), b.w);

    const A = require(path.join(ROOT, 'functions/review-ask-auto.js'))._test, V2 = require(path.join(ROOT, 'functions/review-ask-v2.js')), T = require(path.join(ROOT, 'functions/review-ask-tenant.js'))._test;
    const busy = est({ stage: 'final_payment', stageRole: 'won', lastEstimateNudgeAt: NOW - D, followUpSentLog: [{ k: 'lead', t: NOW - 3 * D }], receivedMs: NOW - 5 * D });
    const db = fakeDb(Object.assign({}, ON), {});
    const quiet = { info() {}, warn() {}, error() {} };
    const r = await A.askOne(db, Object.assign({}, busy), 'co', { nowMs: NOW, sendWindow: () => ({ ok: true }), env: {}, logger: quiet });
    ok('automatic review ask over the limit: held, nothing claimed or written', r.sent === false && r.reason === 'follow_up_limit' && !db.log.writes.length, r);
    // Order, in each sweep: its own window check, then the guard, then the first claim. The guard only ever returns / continues.
    const order = (file, from, claim) => { const s = read(file); const i = s.indexOf(from), g = s.indexOf('FollowUpGuard.check(', i), c = s.indexOf(claim, i); return i > 0 && g > i && c > g; };
    ok('review ask v1: window, guard, claim', order('functions/review-ask-auto.js', 'async function askOne(', 'await claim(db, entry.id'));
    ok('review ask v2: window, guard, claim', order('functions/review-ask-v2.js', 'async function askOneV2(', 'await A().claim('));
    ok('review reminder: window, guard, claim', order('functions/review-ask-v2.js', 'async function runReminders(', 'await claimReminder(db, lead.id'));
    ok('other companies\' review ask: window, guard, claim', order('functions/review-ask-tenant.js', 'async function askOneTenant(', 'claim = await claimAsk('));
    ok('"we haven\'t connected" email: window, guard, claim', order('functions/lead-followup.js', 'const win = SendWindow.check(', "followUpEmailStatus: 'sending',\n"));
    ok('every guard answer is a hold, never a send', ['review-ask-auto', 'review-ask-v2', 'review-ask-tenant', 'lead-followup', 'doc-link-followup'].every((f) => {
      const s = read('functions/' + f + '.js'), n = s.split('FollowUpGuard.check(').length - 1;
      return n >= 1 && (s.match(/if \(!(fg|g|guard)\.ok\)/g) || []).length === n;
    }) && typeof V2.askOneV2 === 'function' && typeof T.askOneTenant === 'function');
  }

  console.log('5. the estimate list');
  const EF = require(path.join(ROOT, 'docs/pro/js/estimate-followups.js'));
  {
    const book = [est({ id: 'go' }), est({ id: 'back', lastInboundAt: NOW - H }), est({ id: 'dnc', doNotContact: true })];
    const off = EF.computeFollowups(book, NOW);
    ok('switch off: every row as before, and no new field on the result', off.total === 3 && Object.keys(off).join() === 'rows,counts,total');
    const g = { hold: hold(NOW), skippedAt: (l, k) => (l.followUpSkipped || {})[k] || 0 };
    const on = EF.computeFollowups(book, NOW, { guard: g });
    ok('on: held customers leave the list and the counts, each with the reason', on.rows.map((r) => r.leadId).join() === 'go' && on.total === 1 && on.counts.d5.notOpened === 1 && on.held.map((r) => r.leadId + ':' + r.hold.why).join('|') === 'back:They texted back today|dnc:Marked do not contact', on.held.map((r) => r.hold));
    ok('the words are the same words', on.rows[0].message === off.rows.find((r) => r.leadId === 'go').message);
    const skip = (d) => EF.computeFollowups([est({ lastSharedAt: NOW - d * D, followUpSkipped: { estimate: NOW - H } })], NOW, { guard: g }).total;
    ok('Skip hides this step and the next step still comes', skip(6) === 0 && EF.computeFollowups([est({ lastSharedAt: NOW - 11 * D, followUpSkipped: { estimate: NOW - 5 * D } })], NOW, { guard: g }).total === 1);
  }

  console.log('6. the approval list');
  {
    const F = require(path.join(ROOT, 'docs/pro/js/follow-up-approve.js'));
    ok('kinds', [['doclink_abc_fu', 'reminder', 'doc'], ['pxd_est_follow_d3_L1_1', 'draft_text', 'estimate'], ['storm_1_L1', 'draft_text', 'lead']].every(([id, kind, k]) => F.inboxKind({ id, kind, leadId: 'L1' }, L).kind === k)
      && F.inboxKind({ id: 'x', kind: 'draft_text', leadId: 'L1', text: 'https://g.page/r/ABCdef/review' }, L).kind === 'review');
    ok('an appointment reminder, a note and an item with no customer are not in it', F.inboxKind({ id: 'pxd_ar_day_L1_1', kind: 'draft_text', leadId: 'L1' }, L) === null && F.inboxKind({ id: 'n', kind: 'note', leadId: 'L1' }, L) === null && F.inboxKind({ id: 'n', kind: 'draft_text' }, L) === null);
    ok('an unedited review ask goes with the finished link; an edit keeps the edit and gets the finished link', F.finalWords('a https://nobigdealwithjoedeal.com/pro/refer.html?ref=1 b', 'a https://nobigdealwithjoedeal.com/pro/refer.html?ref=1 b', 'BUILT') === 'BUILT'
      && F.finalWords('a https://nobigdealwithjoedeal.com/pro/refer.html?ref=1 b', 'Mine https://nobigdealwithjoedeal.com/pro/refer.html?ref=1 b', 'a https://nobigdealwithjoedeal.com/pro/refer.html?ref=1&code=Z b') === 'Mine https://nobigdealwithjoedeal.com/pro/refer.html?ref=1&code=Z b');

    // The real three files in a sandbox, with every way out recorded.
    const boot = (o) => {
      const calls = [], handlers = {};
      const leads = o.leads;
      const document = { readyState: 'complete', body: {}, addEventListener: (t, fn) => { (handlers[t] = handlers[t] || []).push(fn); }, getElementById: () => null };
      const win = {
        document, _leads: leads, _leadsLoaded: true, _user: { uid: 'co' }, _userClaims: o.claims || {}, _companyProfile: {}, navigator: { userAgent: '' },
        location: { pathname: '/pro/dashboard.html', assign: (h) => calls.push(['open', h]) },
        NBDFlags: { enabled: (n) => o.flag !== false && n === 'followUpGuard' },
        db: {}, doc: (db, ...p) => p.join('/'), collection: (db, n) => n, where: (f, op, v) => [f, op, v], orderBy: () => null, limit: () => null, query: (c) => c, serverTimestamp: () => 'ts',
        getDocs: async (c) => { calls.push(['read', c]); const r = (o.rows || {})[c] || []; return { docs: r.map((x) => ({ id: x.id, data: () => x })), forEach(fn) { r.forEach((x) => fn({ data: () => x })); } }; },
        updateDoc: async (p, x) => { calls.push(['update', p, x]); }, setDoc: async (p, x, m) => { calls.push(['set', p, x, m]); },
        addEventListener() {}, dispatchEvent() {}, nbdConfirm: async () => o.confirm !== false,
        ReviewEngine: { sendReviewSMS: async (id, a) => { if (a && a.preview) return { text: 'Review words. Reply STOP to opt out.' }; calls.push(['review', id, a.text('Review words. Reply STOP to opt out.')]); return true; }, sendReviewEmail: async () => { throw new Error('no'); } },
        NBDReviewDeck: { candidates: (l) => l.filter((x) => x.review) },
        NBDAgentInbox: { smsHref: (to, b) => 'sms:' + to + '?body=' + b, mailtoHref: (to, s, b) => 'mailto:' + to + '?' + s + '|' + b, isIOS: () => false },
      };
      win.window = win;
      const g = () => win.NBDFollowUpGuard;
      win.NBDEstimateFollowups = {
        followupMessage: EF.followupMessage, computeFollowups: EF.computeFollowups, currentFrom: () => 'Pat with Test Roofing', render() {},
        current: () => EF.computeFollowups(win._leads, NOW, { guard: g() && g().on() ? g() : null }),
        isPending: () => false,
        shareFor: async (id, text, x) => { calls.push(['share', id, text, x]); const l = win._leads.find((y) => y.id === id); l.followUpSentLog = g().sentLog(l, 'estimate', NOW); l.lastEstimateNudgeAt = NOW; return { shared: true }; },
        stampNudge: async (id, v) => { calls.push(['stamp', id, v]); return true; },
        callable: async (n, d) => { calls.push(['callable', n, d]); return d.action === 'check' ? { results: Object.fromEntries(d.ids.map((i) => [i, (o.checks || {})[i] || { ok: true, to: '+15135550100' }])) } : { ok: true }; },
      };
      const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
      const ctx = vm.createContext({ window: win, document, console, setTimeout: () => 0, Date: FakeDate, Intl, Promise, CustomEvent: class {} });
      ['follow-up-guard-logic', 'follow-up-guard', 'follow-up-approve'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), ctx, { filename: f }));
      return { win, calls, A: win.NBDFollowUpApprove, out: () => calls.filter((c) => c[0] !== 'read' && !(c[0] === 'callable' && c[2].action === 'check')) };
    };
    const leads = () => [est({ id: 'E' }), est({ id: 'R', stage: 'final_payment', stageRole: 'won', review: true }), est({ id: 'I', stage: 'contacted', lastSharedAt: null }), est({ id: 'K', stage: 'estimate_submitted', lastSharedAt: NOW - D }), est({ id: 'H', firstName: '<b>Hal</b>', lastInboundAt: NOW - H })];
    const inbox = () => ({ agent_inbox: [
      { id: 'storm_1_I', kind: 'draft_text', leadId: 'I', text: 'Storm words <i>', reason: 'A storm passed' },
      { id: 'doclink_tok_fu', kind: 'reminder', leadId: 'K', title: 'Zed opened the estimate', text: 'Zed opened "Roof Estimate" on Monday' }] });

    const off = boot({ leads: leads(), flag: false });
    ok('switch off: renders nothing, reads nothing', (await off.A.open(() => {})) === false && off.A.html() === '' && off.calls.length === 0, off.calls);
    ok('a viewer gets nothing', (await boot({ leads: leads(), claims: { role: 'viewer', companyId: 'co' } }).A.open(() => {})) === false);

    const b = boot({ leads: leads(), rows: inbox() });
    await b.A.open(() => {});
    let h = b.A.html();
    ok('all four kinds are listed with their words, who, and why now', ['Review words.', 'Storm words', 'Saw you had a chance to look at the estimate', 'Estimate sent 6 days ago', 'A storm passed', 'Paid in full, not asked', '5135550100'].every((s) => h.indexOf(s) !== -1), h.slice(0, 400));
    ok('CRM text is escaped', h.indexOf('<b>Hal') === -1 && h.indexOf('Storm words <i>') === -1);
    ok('the one who answered is on hold with the reason and no Send', sees(h, /On hold \(1\)/) && sees(h, /They texted back today/) && h.indexOf('data-fua-act="send" data-fua-id="est:H"') === -1);
    ok('opening sent, wrote and logged nothing', b.out().length === 0, b.out());
    ok('there is no send all, no inline handler and no inline style', !sees(h, /send all/i) && !sees(h, / on\w+=|style=/));

    const tr = b.win.NBDFollowUpGuard.todayRows(false).join('');
    ok('Today lists who is on hold, why, and Write anyway; nothing to press for a viewer', b.win.NBDFollowUpGuard.todayRows(true).join('').indexOf('data-ef-send') === -1 && tr.indexOf('data-ef-send="H"') > 0 && tr.indexOf('texted back today') > 0 && tr.indexOf('<b>') === -1, tr);
    await b.A.act('send', 'est:H');
    ok('Send on a held customer does nothing until "Write anyway"', b.out().length === 0);
    await b.A.act('anyway', 'est:H'); await b.A.act('send', 'est:H');
    ok('...then it goes, for that one only', b.out().length === 1 && b.out()[0][0] === 'share' && b.out()[0][1] === 'H', b.out());
    await b.A.act('send', 'est:E');
    ok('an estimate goes through the share path with its own words', b.out()[1][0] === 'share' && b.out()[1][1] === 'E' && b.out()[1][2] === EF.computeFollowups(leads(), NOW).rows.find((r) => r.leadId === 'E').message);
    await b.A.act('send', 'inbox:storm_1_I');
    const s = b.out().slice(2);
    ok('an inbox draft: the server\'s checks answer first, then Messages opens', s[0][0] === 'callable' && s[0][1] === 'agentDraftAction' && s[0][2].action === 'sent' && s[0][2].body === 'Storm words <i>' && s[1][0] === 'open' && sees(s[1][1], /^sms:/), s);
    await b.A.act('send', 'doc:doclink_tok_fu');
    ok('a document link: shared, then its reminder is closed', b.out().slice(4).map((c) => c[0]).join() === 'share,update' && b.out()[5][2].status === 'approved', b.out().slice(4));
    await b.A.act('send', 'rev:R');
    ok('a review ask: the platform sender, its own words', b.out()[6][0] === 'review' && b.out()[6][2] === 'Review words. Reply STOP to opt out.');

    const c = boot({ leads: leads(), rows: inbox(), checks: { storm_1_I: { ok: false, reason: 'This customer replied STOP.' } } });
    await c.A.open(() => {});
    await c.A.act('send', 'inbox:storm_1_I');
    ok('a customer the server refuses cannot be sent to', c.out().length === 0 && sees(c.A.html(), /replied STOP/));
    await c.A.act('skip', 'inbox:storm_1_I'); await c.A.act('skip', 'est:E');
    ok('Skip tosses the draft, or hides the step, and sends nothing', c.out().map((x) => x[0]).join() === 'update,update' && c.out()[0][2].status === 'dismissed' && c.out()[1][2].followUpSkipped.estimate === NOW && Object.keys(c.out()[1][2]).join() === 'followUpSkipped', c.out());

    const q = boot({ leads: leads(), rows: inbox(), checks: { storm_1_I: { ok: true, to: '+1', quinn: 'Not fact-checked yet' } }, confirm: false });
    await q.A.open(() => {}); await q.A.act('send', 'inbox:storm_1_I');
    ok('an unchecked bot draft still asks first; No sends nothing', q.out().length === 0);

    const both = boot({ leads: [est({ id: 'E', review: true, lastEstimateNudgeAt: NOW - 3.5 * D, lastSharedAt: NOW - 6 * D })] });
    await both.A.open(() => {}); await both.A.act('send', 'est:E');
    h = both.A.html();
    ok('one limit across kinds: after one goes, the other waits and shows its date', sees(h, /On hold \(1\)/) && sees(h, /The next one can go/) && sees(h, /Paid in full/) === false && both.out().length === 1, both.out());
  }

  console.log('7. the boards and the customer card');
  {
    const EB = require(path.join(ROOT, 'docs/pro/js/estimate-follow-board.js')), FL = require(path.join(ROOT, 'docs/pro/js/follow-up-board-logic.js'));
    const render = async (guardOn) => {
      const els = [], handlers = {};
      const document = { readyState: 'loading', body: { appendChild() {} }, addEventListener: (t, fn) => { handlers[t] = fn; }, getElementById: () => null,
        createElement: () => { const e = { innerHTML: '', setAttribute() {}, querySelector: () => null }; els.push(e); return e; } };
      const lead = est({ id: 'Q', lastSharedAt: NOW - 8 * D, lastInboundAt: NOW - 5 * D, lastOutboundAt: NOW - 5 * D + H });
      const win = { document, _leads: [lead, est({ id: 'P', lastSharedAt: null, stage: 'contacted', estimatePromisedAt: NOW - 9 * H, lastEstimateNudgeAt: NOW - D, followUpSentLog: [{ k: 'lead', t: NOW - 2 * D }] })], _user: { uid: 'co' }, _userClaims: {}, addEventListener() {},
        NBDFlags: { enabled: (n) => n !== 'proposalTouches' }, NBDEstimateFollowups: EF, NBDEstimateFollowBoard: { _pure: EB }, NBDFollowUpLogic: FL,
        NBDFollowUpGuard: { on: () => guardOn, hold: guardOn ? hold(NOW) : () => null }, NBDFollowUpApprove: { html: () => (guardOn ? 'APPROVE-LIST' : ''), open() {}, close() {} } };
      win.window = win;
      const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
      vm.runInNewContext(read('docs/pro/js/follow-up-board.js'), { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date: FakeDate, Promise });
      const real = Date.now; Date.now = () => NOW;
      try { await win.NBDFollowUpBoard.open(); } finally { Date.now = real; }
      return els[0].innerHTML;
    };
    const a = await render(false), b2 = await render(true);
    ok('board, switch off: Draft text, no reason, no list', sees(a, /fub-go" data-fub-act="draft" data-fub-id="Q"[^>]*>Draft text</) && !sees(a, /texted back/) && !sees(a, /APPROVE/), a.slice(0, 300));
    ok('switch on: the row says why and its button reads Write anyway', sees(b2, /They texted back Thursday/) && sees(b2, /class="fub-btn" data-fub-act="draft" data-fub-id="Q"[^>]*>Write anyway</), b2.slice(-900));
    ok('an estimate you promised is never held by the limit', sees(b2, /fub-go" data-fub-act="draft" data-fub-id="P"[^>]*>Draft text</));
    ok('the approval list is the first section, above the other sections', b2.indexOf('APPROVE-LIST') > 0 && b2.indexOf('APPROVE-LIST') < b2.indexOf('fub-total'));

    const card = async (guardOn, lead) => {
      const host = { style: {}, innerHTML: '', querySelectorAll: () => [], querySelector: () => null }, loads = [];
      const document = { readyState: 'complete', addEventListener() {}, getElementById: (id) => (id === 'smartFollowupPanel' ? host : null), querySelector: () => null };
      const win = { document, location: { pathname: '/pro/customer.html' }, _currentLead: lead, addEventListener() {}, NBDEstimateFollowups: EF,
        ScriptLoader: { load: async (s) => { loads.push(s); } }, NBDFlags: { enabled: (n) => guardOn && n === 'followUpGuard' },
        SmartFollowup: { computeSuggestion: () => ({ priority: 'today', action: 'text', channel: 'sms', headline: 'Text Zed', reasoning: 'Quiet', draft: 'Hello', confidence: 70, signals: [] }) } };
      if (guardOn) win.NBDFollowUpGuard = { on: () => true, hold: (l) => hold(NOW)(l, 'estimate'), load: async () => true };
      win.window = win;
      vm.runInNewContext(read('docs/pro/js/customer-smart-followup-panel.js'), { window: win, document, setTimeout: (fn) => { fn(); return 0; }, console, Promise });
      await new Promise((r) => setImmediate(r));
      return { h: host.innerHTML, loads };
    };
    const answered = est({ lastInboundAt: NOW - H });
    const c0 = await card(false, answered), c1 = await card(true, answered), c2 = await card(true, est({ dnc: true })), c3 = await card(true, est());
    ok('customer card, switch off: unchanged and the guard files are not fetched', !sees(c0.h, /Not now/) && sees(c0.h, />💬 SMS</) && c0.loads.length === 0);
    ok('switch on: says why, and the buttons say anyway', sees(c1.h, /<b>Not now:<\/b> They texted back today/) && sees(c1.h, />💬 SMS anyway</) && c1.loads.length === 2, c1.h.slice(0, 300));
    ok('do not contact: no text or email button at all', sees(c2.h, /Marked do not contact/) && !sees(c2.h, /data-csf-action="(sms|email)"/));
    ok('nothing in the way: the card reads as before', c3.h === c0.h);
  }

  ok('in the node bucket', read('tests/ci-manifest.json').includes('"follow-up-guard-2026-12-29.test.js"'));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

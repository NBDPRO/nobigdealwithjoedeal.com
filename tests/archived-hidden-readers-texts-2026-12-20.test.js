/**
 * tests/archived-hidden-readers-texts-2026-12-20.test.js
 *
 * Joe, 2026-12-20: "Yes, skip hidden cards everywhere." A returning customer
 * whose old card is archived and who now has a fresh live card on the same
 * phone must have their TEXTS (and the notes that follow them) reach the live
 * card. Each reader below used to look at every card on the phone:
 *
 *   A. The NBD Twilio line (twilio-line.js): the text webhook and the missed-
 *      call callback pick the card through the same routeOf.
 *   B. incomingSMS (the shared Twilio webhook): the card with the newest
 *      outbound text won, which was the archived one, so the reply was filed
 *      on a card nobody sees. B2: with two companies on one phone a hidden card
 *      still carries its company's thread (the reply-hijack guard must see it).
 *   C. The tenant text line (tenant-text-sender-fns.js tenantSmsInbound).
 *   D. "Convert unmatched text" (handlers/inbound-sms-convert.js).
 *   E. Away mode's "While you were away" note (away-mode.js
 *      fileHandBackTimeline) and its settle pass (away-handback-settle.js).
 *
 * Invariants proved alongside, per reader:
 *   - a phone with ONLY an archived card falls to the reader's existing
 *     no-match path and the message is never lost (unmatched_sms row, the
 *     Agent inbox item, a new card from "convert", no note for away mode);
 *   - the STOP / opt-out machinery still SEES archived cards (the opt-out
 *     belongs to the phone, and a restored card must come back flagged);
 *   - a text to NBD's line from a number that an archived NBD card and ANOTHER
 *     tenant's live card share is filed (it must not read as "another
 *     tenant's customer", whose body is filed nowhere);
 *   - non-archived cards behave exactly as before.
 *
 * Names and numbers are invented (555 exchange). Real handlers over in-memory
 * stores; nothing is sent anywhere.
 * Run: node tests/archived-hidden-readers-texts-2026-12-20.test.js
 */
'use strict';

const path = require('path');
const W = require('./lib/sms-compliance-world');

process.env.NBD_OWNER_UID = 'OWNER';
const FN = W.FUNCTIONS;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const keysUnder = (store, prefix) => [...store.keys()].filter((k) => k.startsWith(prefix));

// Modules driven with their own fakes are required BEFORE the first W.load: W.load
// installs the world's module stubs (a stub secret, a stub Firestore handle) for
// every later require, and these sections need the real ones.
const TOKEN = 'test-' + 'auth-token-0123456789abcdef';
process.env.TWILIO_AUTH_TOKEN = TOKEN;
process.env.TWILIO_VOICE_FORWARD_TO = '+18595550199';
process.env.TWILIO_INBOUND_ENABLED = 'true';
const TL = require(path.join(FN, 'twilio-line-logic.js'));
const TWX = require(path.join(FN, 'twilio-line.js'))._internal;
const { FieldValue } = require(require.resolve('firebase-admin/firestore', { paths: [FN] }));
const AWAY = require(path.join(FN, 'away-mode.js'))._internal;
const SETTLE = require(path.join(FN, 'away-handback-settle.js'));

(async () => {
  // ═══ A. the NBD Twilio line ═══════════════════════════════════════════
  console.log('A. NBD Twilio line: texts and missed calls reach the live card');
  {
    const L = TL;
    const X = TWX;
    function makeDb(seed) {
      const store = new Map();
      const TS = FieldValue.serverTimestamp();
      const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
      const resolve = (obj, prev) => {
        const out = prev ? clone(prev) : {};
        for (const [k, v] of Object.entries(obj || {})) out[k] = (v && typeof v.isEqual === 'function' && v.isEqual(TS)) ? '__server_ts__' : clone(v);
        return out;
      };
      const exists6 = (p) => Object.assign(new Error('6 ALREADY_EXISTS: ' + p), { code: 6 });
      function ref(p) {
        return {
          id: p.split('/').pop(), path: p,
          async get() { const d = store.get(p); return { id: p.split('/').pop(), exists: !!d, data: () => clone(d), ref: ref(p) }; },
          async set(data) { store.set(p, resolve(data)); },
          async update(patch) { if (!store.has(p)) throw new Error('no doc ' + p); store.set(p, resolve(patch, store.get(p))); },
          async create(data) { if (store.has(p)) throw exists6(p); store.set(p, resolve(data)); },
        };
      }
      function query(col, filters, lim) {
        return {
          where(f, _op, v) { return query(col, filters.concat([[f, v]]), lim); },
          limit(n) { return query(col, filters, n); },
          async get() {
            const docs = [];
            for (const [p, d] of store) {
              const parts = p.split('/');
              if (parts.length !== 2 || parts[0] !== col) continue;
              if (filters.every(([f, v]) => d[f] === v)) docs.push({ id: parts[1], data: () => clone(d), ref: ref(p) });
            }
            return { empty: !docs.length, docs: docs.slice(0, lim || 1e9) };
          },
        };
      }
      const db = {
        store, doc: (p) => ref(p), collection: (c) => Object.assign(query(c, [], 0), { doc: (id) => ref(c + '/' + id) }),
        batch() {
          const ops = [];
          return {
            create(r, d) { ops.push(['create', r.path, d]); }, update(r, d) { ops.push(['update', r.path, d]); }, set(r, d) { ops.push(['set', r.path, d]); },
            async commit() {
              for (const [op, p] of ops) {
                if (op === 'create' && store.has(p)) throw exists6(p);
                if (op === 'update' && !store.has(p) && !ops.some(([o2, p2]) => p2 === p && o2 !== 'update')) throw new Error('no doc ' + p);
              }
              for (const [op, p, d] of ops) store.set(p, resolve(d, op === 'update' ? store.get(p) : null));
            },
          };
        },
      };
      store.set('messaging_controls/automations', { twilioInbound: true });
      for (const [p, d] of Object.entries(seed || {})) store.set(p, clone(d));
      return db;
    }
    const SITE = 'https://nobigdealwithjoedeal.com';
    function signedReq(pathname, params) {
      const sig = L.computeSignature(TOKEN, SITE + pathname, params);
      return { method: 'POST', headers: { host: 'twiliosmswebhook-abc123-uc.a.run.app', 'x-twilio-signature': sig }, body: Object.assign({}, params), originalUrl: pathname };
    }
    function makeRes() {
      const r = { statusCode: 200, headers: {}, body: undefined, headersSent: false };
      r.set = (k, v) => { r.headers[String(k).toLowerCase()] = v; return r; };
      r.status = (c) => { r.statusCode = c; return r; };
      r.send = (b) => { r.body = b; r.headersSent = true; return r; };
      r.json = (b) => { r.body = JSON.stringify(b); r.headersSent = true; return r; };
      return r;
    }
    async function call(handler, req, db) {
      const res = makeRes();
      try { await handler(req, res, { db }); } catch (e) { res.statusCode = 'threw: ' + e.message; res.body = ''; }
      return res;
    }
    const sid = (n, p) => (p || 'SM') + String(n).padStart(32, '0');
    const FROM = '+15135550150', KEY = '5135550150';
    const text = (n, body) => signedReq('/api/twilio/sms', { MessageSid: sid(n), SmsSid: sid(n), From: FROM, To: '+19375550144', Body: body, NumMedia: '0' });
    const dial = (n, st) => signedReq('/api/twilio/voice-status', { CallSid: sid(n, 'CA'), From: FROM, To: '+19375550144', DialCallStatus: st, DialCallDuration: '0' });
    const NEWER = 2000000000000, OLDER = 1000000000000;       // ms: the archived card was touched last
    const card = (over) => Object.assign({ userId: 'OWNER', companyId: 'OWNER', firstName: 'Pat', lastName: 'Example', phone: '(513) 555-0150', phoneDigits: KEY }, over);
    const archivedCard = card({ firstName: 'Pat-old', archived: true, lastContactedAt: NEWER });
    const liveCard = card({ firstName: 'Pat', lastContactedAt: OLDER });

    let db = makeDb({ 'leads/arch': archivedCard, 'leads/live': liveCard });
    let res = await call(X.handleSms, text(1, 'Is Tuesday still ok?'), db);
    const note = db.store.get('notes/twsms_' + sid(1));
    ok('text: archived card (touched last) + live card: the note goes on the LIVE card', res.statusCode === 200 && note && note.leadId === 'live', JSON.stringify(note));
    ok('...the comm log row, the lead stamp and the bell all name the live card',
      db.store.get('sms_log/in_' + sid(1)).leadId === 'live' && db.store.get('leads/live').lastContactedAt === '__server_ts__' && db.store.get('leads/arch').lastContactedAt === NEWER
      && db.store.get('notifications/twsms_' + sid(1)).leadId === 'live');
    ok('...and no unknown-number row is filed', !db.store.has('unmatched_sms/tw_' + sid(1)) && !db.store.has('agent_inbox/twsms_' + sid(1)));

    db = makeDb({ 'leads/arch': archivedCard });
    res = await call(X.handleSms, text(2, 'Is Tuesday still ok?'), db);
    const um = db.store.get('unmatched_sms/tw_' + sid(2));
    ok('text, ONLY an archived card: the existing no-match path runs (unmatched-texts inbox row with the body, Agent inbox item, bell) - not lost',
      res.statusCode === 200 && um && /Tuesday/.test(um.body) && db.store.has('agent_inbox/twsms_' + sid(2)) && db.store.has('notifications/twsms_' + sid(2)) && db.store.get('sms_log/in_' + sid(2)).leadId === null,
      [...db.store.keys()].join(','));
    ok('...and nothing is written on the hidden card', !db.store.has('notes/twsms_' + sid(2)) && db.store.get('leads/arch').lastContactedAt === NEWER);

    db = makeDb({ 'leads/arch': archivedCard, 'leads/live': liveCard });
    res = await call(X.handleSms, text(3, 'STOP'), db);
    ok('a STOP still flags EVERY NBD card on the phone, archived included (the opt-out belongs to the phone; a restored card comes back flagged)',
      db.store.get('leads/arch').smsOptedOut === true && db.store.get('leads/live').smsOptedOut === true && !!db.store.get('sms_opt_outs/' + KEY), JSON.stringify([db.store.get('leads/arch').smsOptedOut, db.store.get('leads/live').smsOptedOut]));
    db = makeDb({ 'leads/arch': archivedCard });
    res = await call(X.handleSms, text(4, 'STOP'), db);
    ok('...including when the archived card is the only one', db.store.get('leads/arch').smsOptedOut === true);

    const otherTenant = { userId: 'U2', companyId: 'OTHERCO', firstName: 'Other', phone: '513-555-0150', phoneDigits: KEY };
    db = makeDb({ 'leads/arch': archivedCard, 'leads/ot': otherTenant });
    res = await call(X.handleSms, text(5, 'Is Tuesday still ok?'), db);
    ok('NBD archived card + ANOTHER tenant\'s live card on the phone: the text is still FILED for NBD (unmatched inbox), never dropped as "another tenant\'s customer"',
      db.store.has('unmatched_sms/tw_' + sid(5)) && db.store.has('sms_log/in_' + sid(5)) && !db.store.has('notes/twsms_' + sid(5)), [...db.store.keys()].join(','));
    db = makeDb({ 'leads/ot': otherTenant });
    res = await call(X.handleSms, text(6, 'Is Tuesday still ok?'), db);
    ok('control: ANOTHER tenant\'s card alone is still "not NBD\'s": the body is filed nowhere (unchanged)', !db.store.has('unmatched_sms/tw_' + sid(6)) && !db.store.has('sms_log/in_' + sid(6)));

    db = makeDb({ 'leads/a': card({ firstName: 'A', lastContactedAt: OLDER }), 'leads/b': card({ firstName: 'B', lastContactedAt: NEWER }) });
    res = await call(X.handleSms, text(7, 'hello'), db);
    ok('control: two LIVE cards still go to the most recently worked one', db.store.get('notes/twsms_' + sid(7)).leadId === 'b');
    db = makeDb({ 'leads/gone': card({ deleted: true }) });
    res = await call(X.handleSms, text(8, 'hello'), db);
    ok('control: a deleted card is still skipped (unmatched inbox)', db.store.has('unmatched_sms/tw_' + sid(8)));

    db = makeDb({ 'leads/arch': archivedCard, 'leads/live': liveCard });
    res = await call(X.handleVoiceDialStatus, dial(1, 'no-answer'), db);
    const mc = db.store.get('notifications/twcall_' + sid(1, 'CA'));
    ok('missed call: archived card (touched last) + live card: the note, the "Missed call from" bell and the Call Center row go to the LIVE card',
      res.statusCode === 200 && db.store.get('notes/twcall_' + sid(1, 'CA')).leadId === 'live' && mc && mc.leadId === 'live' && /Pat\b/.test(mc.title) && !/Pat-old/.test(mc.title)
      && db.store.get('phone_calls/twilio_' + sid(1, 'CA')).leadId === 'live', [...db.store.keys()].join(','));
    db = makeDb({ 'leads/arch': archivedCard });
    res = await call(X.handleVoiceDialStatus, dial(2, 'no-answer'), db);
    ok('missed call, ONLY an archived card: the existing no-match path runs (Agent inbox item, Call Center row on no customer) - not lost',
      res.statusCode === 200 && db.store.has('agent_inbox/twcall_' + sid(2, 'CA')) && db.store.get('phone_calls/twilio_' + sid(2, 'CA')).leadId === null && !db.store.has('notes/twcall_' + sid(2, 'CA')),
      [...db.store.keys()].join(','));
  }

  // ═══ B. incomingSMS ═══════════════════════════════════════════════════
  console.log('\nB. incomingSMS: a reply reaches the live card');
  {
    const FROM = '+15135550142', KEY = '5135550142';
    const base = { userId: 'rep-1', companyId: 'co-1', phone: '(513) 555-0142', phoneDigits: KEY };
    const archivedCard = Object.assign({}, base, { firstName: 'Lee-old', archived: true });
    const liveCard = Object.assign({}, base, { firstName: 'Lee' });
    // The archived card was texted (it was the customer then); the fresh card was not yet.
    const texted = { 'sms_log/out-1': { leadId: 'arch-1', uid: 'rep-1', date: Date.parse('2026-10-05T12:00:00Z'), status: 'sent', companyId: 'co-1' } };
    async function inbound(docs, body) {
      const w = W.makeWorld({ docs });
      const mod = W.load(w, 'sms-functions.js');
      const res = await W.invoke(mod.incomingSMS.__handler, {
        headers: { 'x-twilio-signature': 'sig' },
        body: { From: FROM, Body: body || 'Is Tuesday still ok?', MessageSid: 'SM' + Math.random().toString(36).slice(2, 10) },
      });
      return { w, res };
    }
    let r = await inbound(Object.assign({ 'leads/arch-1': archivedCard, 'leads/live-1': liveCard }, texted));
    ok('archived card (newest outbound text) + live card: the reply is filed on the LIVE card',
      keysUnder(r.w.store, 'leads/live-1/notes/').length === 1 && keysUnder(r.w.store, 'leads/arch-1/notes/').length === 0 && keysUnder(r.w.store, 'unmatched_sms/').length === 0,
      [...r.w.store.keys()].join(','));
    ok('...and the AI draft step runs for the live card', r.w.aiDrafts.length === 1 && r.w.aiDrafts[0].leadId === 'live-1', JSON.stringify(r.w.aiDrafts.map((d) => d.leadId)));
    ok('...and the comm log row names the live card', [...r.w.store.entries()].some(([k, v]) => k.startsWith('sms_log/') && v.status === 'received' && v.leadId === 'live-1'));

    r = await inbound({ 'leads/arch-1': archivedCard });
    const um = keysUnder(r.w.store, 'unmatched_sms/');
    ok('ONLY an archived card: the existing no-match path runs, so the text lands in the unmatched-texts inbox with its body (not lost)',
      um.length === 1 && r.w.store.get(um[0]).body === 'Is Tuesday still ok?' && r.w.store.get(um[0]).from === FROM, [...r.w.store.keys()].join(','));
    ok('...and nothing is filed on the hidden card, no AI draft is written for it', keysUnder(r.w.store, 'leads/arch-1/notes/').length === 0 && r.w.aiDrafts.length === 0);
    ok('...and the phone still gets a clean 200 reply', r.res.statusCode === 200);

    r = await inbound({ 'leads/arch-1': archivedCard, 'leads/live-1': liveCard }, 'Stop texting me');
    ok('an opt-out is unaffected: it is recorded for the phone (archived or not) and files nothing on either card',
      !!r.w.store.get('sms_opt_outs/' + KEY) && keysUnder(r.w.store, 'leads/arch-1/notes/').length === 0 && keysUnder(r.w.store, 'leads/live-1/notes/').length === 0);

    const live2 = Object.assign({}, base, { firstName: 'Lee-two' });
    r = await inbound({ 'leads/live-a': liveCard, 'leads/live-b': live2, 'sms_log/out-1': { leadId: 'live-b', uid: 'rep-1', date: Date.parse('2026-10-05T12:00:00Z'), status: 'sent' } });
    ok('control: two LIVE cards still go to the one with the newest outbound text', keysUnder(r.w.store, 'leads/live-b/notes/').length === 1 && keysUnder(r.w.store, 'leads/live-a/notes/').length === 0);
    r = await inbound({ 'leads/live-a': liveCard });
    ok('control: a single live card is still the match', keysUnder(r.w.store, 'leads/live-a/notes/').length === 1 && keysUnder(r.w.store, 'unmatched_sms/').length === 0);

    // ── Two companies hold this phone (the shared number serves every tenant). The cross-tenant
    // reply-hijack guard (audit 2026-08-02 HIGH-5, 2026-10-03: the tenant that texted FIRST owns the
    // reply) must still SEE a hidden card: it carries that company's thread. Skipping archived
    // cards BEFORE the tenant decision let the other company's live card take the reply.
    console.log('\nB2. incomingSMS, two companies on one phone: a hidden card still carries its company\'s thread');
    const nowMs = Date.now(), HOUR = 3600e3;
    const coA = (over) => Object.assign({ userId: 'rep-A', companyId: 'co-A', phone: '(513) 555-0142', phoneDigits: KEY, firstName: 'Lee' }, over);
    const coB = (over) => Object.assign({ userId: 'rep-B', companyId: 'co-B', phone: '(513) 555-0142', phoneDigits: KEY, firstName: 'Lee' }, over);
    const textedA = (leadId, ageH) => ({ ['sms_log/outA-' + leadId]: { leadId, uid: 'rep-A', date: nowMs - ageH * HOUR, status: 'sent', companyId: 'co-A' } });
    const textedB = (leadId, ageH) => ({ ['sms_log/outB-' + leadId]: { leadId, uid: 'rep-B', date: nowMs - ageH * HOUR, status: 'sent', companyId: 'co-B' } });
    const notesOn = (rr, id) => keysUnder(rr.w.store, 'leads/' + id + '/notes/').length;
    const triaged = (rr) => keysUnder(rr.w.store, 'unmatched_sms/').map((k) => rr.w.store.get(k));

    // company A texted, then archived the card; company B has a live card and has not texted.
    r = await inbound(Object.assign({ 'leads/a-arch': coA({ archived: true }), 'leads/b-live': coB() }, textedA('a-arch', 1)), 'Yes Tuesday works');
    ok('A archived its (texted) card, B has a live card: the reply is NOT filed on B\'s card (A\'s thread owns it)', notesOn(r, 'b-live') === 0, [...r.w.store.keys()].join(','));
    ok('...nor on the hidden card: it goes to the unmatched-texts inbox with its body (nothing is lost)',
      notesOn(r, 'a-arch') === 0 && triaged(r).length === 1 && triaged(r)[0].body === 'Yes Tuesday works' && triaged(r)[0].from === FROM, [...r.w.store.keys()].join(','));
    ok('...flagged as a cross-company case, naming both candidate cards', triaged(r)[0] && triaged(r)[0].ambiguous === true && String(triaged(r)[0].ambiguity).indexOf('cross-tenant') === 0 && triaged(r)[0].candidateLeadIds.length === 2, JSON.stringify(triaged(r)[0]));
    ok('...and no AI draft is written from it for B, no rep push goes to B', r.w.aiDrafts.length === 0, JSON.stringify(r.w.aiDrafts.map((d) => d.leadId)));

    // the newer-tenant hijack shape: A texted 5 h ago (and archived), B texted 1 h ago.
    r = await inbound(Object.assign({ 'leads/a-arch': coA({ archived: true }), 'leads/b-live': coB() }, textedA('a-arch', 5), textedB('b-live', 1)), 'Thanks, Tuesday works');
    ok('B texted LATER than A (A archived): B still cannot take A\'s thread (no note on B, no AI draft for B)', notesOn(r, 'b-live') === 0 && r.w.aiDrafts.length === 0, [...r.w.store.keys()].join(','));
    ok('...the text goes to the unmatched-texts inbox', triaged(r).length === 1 && notesOn(r, 'a-arch') === 0);

    // A has the hidden card AND a fresh live card (no text out from it yet); B texted later.
    r = await inbound(Object.assign({ 'leads/a-arch': coA({ archived: true }), 'leads/a-live': coA(), 'leads/b-live': coB() }, textedA('a-arch', 5), textedB('b-live', 1)), 'Thanks, Tuesday works');
    ok('A keeps a LIVE card as well: the reply goes to A\'s live card (A\'s thread), not to B and not to the hidden card',
      notesOn(r, 'a-live') === 1 && notesOn(r, 'b-live') === 0 && notesOn(r, 'a-arch') === 0 && triaged(r).length === 0, [...r.w.store.keys()].join(','));
    ok('...and its AI draft is for A\'s live card', r.w.aiDrafts.length === 1 && r.w.aiDrafts[0].leadId === 'a-live', JSON.stringify(r.w.aiDrafts.map((d) => d.leadId)));

    // controls: no archived card anywhere behaves exactly as before.
    r = await inbound(Object.assign({ 'leads/a-live': coA(), 'leads/b-live': coB() }, textedA('a-live', 5), textedB('b-live', 1)), 'Thanks, Tuesday works');
    ok('control: A live (texted first), B live (texted later): A keeps the reply', notesOn(r, 'a-live') === 1 && notesOn(r, 'b-live') === 0 && triaged(r).length === 0);
    r = await inbound(Object.assign({ 'leads/a-live': coA(), 'leads/b-live': coB() }, textedA('a-live', 1)), 'Yes Tuesday works');
    ok('control: A live (texted), B live (never texted): A keeps the reply', notesOn(r, 'a-live') === 1 && notesOn(r, 'b-live') === 0);

    // the routing rule itself (pure): a card flagged archived joins the company decision but is never the pick.
    const ROUTE = require(path.join(FN, 'inbound-sms-route-logic.js'));
    const cand = (id, co, over) => Object.assign({ id, companyId: co, userId: 'u-' + co, firstOutboundAt: null, lastOutboundAt: null, lastContactedAt: null, createdAt: 1 }, over);
    const T0 = Date.now();
    let pr = ROUTE.pickLeadForInbound([cand('a1', 'A', { archived: true, firstOutboundAt: T0 - 2 * HOUR, lastOutboundAt: T0 - 2 * HOUR }), cand('b1', 'B')], { now: T0 });
    ok('pickLeadForInbound: the established company has only a hidden card: unmatched, never the other company\'s card', pr.decision === 'unmatched' && !pr.leadId, JSON.stringify(pr));
    pr = ROUTE.pickLeadForInbound([cand('a1', 'A', { archived: true, firstOutboundAt: T0 - 2 * HOUR, lastOutboundAt: T0 - 2 * HOUR }), cand('a2', 'A')], { now: T0 });
    ok('pickLeadForInbound: one company, a hidden card (newest text) and a live card: the live card', pr.decision === 'route' && pr.leadId === 'a2', JSON.stringify(pr));
    pr = ROUTE.pickLeadForInbound([cand('a1', 'A', { archived: true })], { now: T0 });
    ok('pickLeadForInbound: only one hidden card: unmatched (the existing no-match path)', pr.decision === 'unmatched' && !pr.leadId, JSON.stringify(pr));
    pr = ROUTE.pickLeadForInbound([cand('a1', 'A', { archived: true, lastOutboundAt: T0 - 3 * HOUR }), cand('a2', 'A', { lastOutboundAt: T0 - 4 * HOUR }), cand('a3', 'A', { lastOutboundAt: T0 - 9 * HOUR })], { now: T0 });
    ok('pickLeadForInbound: among live cards the newest-worked one still wins (the hidden one is only skipped)', pr.decision === 'route' && pr.leadId === 'a2', JSON.stringify(pr));
    pr = ROUTE.pickLeadForInbound([cand('a1', 'A', { archived: false, lastOutboundAt: T0 - 3 * HOUR }), cand('a2', 'A', { lastOutboundAt: T0 - 4 * HOUR })], { now: T0 });
    ok('pickLeadForInbound control: archived false / absent is a live card, as before', pr.decision === 'route' && pr.leadId === 'a1', JSON.stringify(pr));
  }

  // ═══ C. the tenant text line ══════════════════════════════════════════
  console.log('\nC. tenant text line: a text to a company\'s own number reaches its live card');
  {
    const Line = require(path.join(FN, 'twilio-line-logic.js'));
    const hex = (c) => c.repeat(32);
    const PARENT = 'AC' + hex('a'), SUB = 'AC' + hex('b'), MG = 'MG' + hex('c');
    const SUB_TOKEN = 'sub-token-' + 'x'.repeat(10);
    const CO = 'co-1-acme', CO_FROM = '+18595550199', KEY = '8595550134';
    const URL = 'https://us-central1-nobigdeal-pro.cloudfunctions.net/tenantSmsInbound';
    const SECRETS = { TWILIO_ISV_ACCOUNT_SID: PARENT, TWILIO_ISV_AUTH_TOKEN: 'parent-token', TWILIO_PHONE_NUMBER: '+18595550100', TWILIO_ACCOUNT_SID: 'AC' + hex('9'), TWILIO_AUTH_TOKEN: 'nbd-token' };
    const sender = {
      companyId: CO, application: { legalName: 'Acme Roofing LLC' }, approvedAtMs: 1, subaccountSid: SUB, messagingServiceSid: MG, fromE164: CO_FROM,
      steps: { subaccount: { done: true }, customerProfile: { done: true }, trustProduct: { done: true }, brand: { done: true, status: 'APPROVED' }, messagingService: { done: true }, campaign: { done: true, status: 'VERIFIED' }, number: { done: true } },
    };
    const transport = async (req) => ({ sid: req.path.split('/')[3].replace('.json', ''), owner_account_sid: PARENT, auth_token: SUB_TOKEN, status: 'active' });
    process.env.TENANT_TEXT_SENDERS_ENABLED = 'true';
    const card = (over) => Object.assign({ companyId: CO, userId: 'rep-1', phoneDigits: KEY, phone: KEY }, over);
    async function inbound(docs, n, body) {
      const w = W.makeWorld({ docs: Object.assign({ ['text_senders/' + CO]: sender }, docs), secrets: SECRETS });
      const mod = W.load(w, 'tenant-text-sender-fns.js');
      const params = { MessageSid: 'SM' + String(n).padStart(32, '0'), AccountSid: SUB, To: CO_FROM, From: '+1' + KEY, Body: body || 'Is Tuesday ok?' };
      const sig = Line.computeSignature(SUB_TOKEN, URL, params);
      const req = { method: 'POST', body: params, headers: { host: 'example.test' }, originalUrl: '/tenantSmsInbound', get: (h) => (/signature/i.test(h) ? sig : '') };
      const res = W.mkRes();
      await mod._test.handleTenantInbound(req, res, { db: w.db, transport, parent: { accountSid: PARENT, authToken: 'parent-token' } });
      return { w, res, params };
    }
    // The archived card sits FIRST in the store, so on the old rule (first card of the company) it was the one picked.
    let r = await inbound({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }), 'leads/live': card({ firstName: 'Pat' }) }, 1);
    let note = r.w.store.get('notes/tnsms_' + r.params.MessageSid);
    ok('archived card + live card: the note and the lastContactedAt stamp go on the LIVE card',
      r.res.statusCode === 200 && note && note.leadId === 'live' && !!r.w.store.get('leads/live').lastContactedAt && !r.w.store.get('leads/arch').lastContactedAt, JSON.stringify(note));
    ok('...and the comm log row names the live card', r.w.store.get('sms_log/in_' + r.params.MessageSid).leadId === 'live');
    r = await inbound({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }) }, 2);
    ok('ONLY an archived card: the text is still logged (comm log row, claim) on no card, no note on the hidden card - not lost',
      r.res.statusCode === 200 && r.w.store.get('sms_log/in_' + r.params.MessageSid).leadId === null && !r.w.store.has('notes/tnsms_' + r.params.MessageSid) && !r.w.store.get('leads/arch').lastContactedAt
      && r.w.store.has('sms_inbound_seen/' + r.params.MessageSid), [...r.w.store.keys()].join(','));
    r = await inbound({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }), 'leads/live': card({ firstName: 'Pat' }) }, 3, 'STOP');
    ok('a STOP still flags every card of the company on the phone, archived included, and the opt-out is recorded',
      r.w.store.get('leads/arch').smsOptedOut === true && r.w.store.get('leads/live').smsOptedOut === true && !!r.w.store.get('sms_opt_outs/' + KEY));
    r = await inbound({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }) }, 4, 'STOP');
    ok('...including when the archived card is the only one (as before, it is flagged)', r.w.store.get('leads/arch').smsOptedOut === true);
    r = await inbound({ 'leads/live-a': card({ firstName: 'A' }), 'leads/live-b': card({ firstName: 'B' }) }, 5);
    ok('control: two live cards: the first card of the company is still the one (same winner as before)', r.w.store.get('notes/tnsms_' + r.params.MessageSid).leadId === 'live-a');
    delete process.env.TENANT_TEXT_SENDERS_ENABLED;
  }

  // ═══ D. convert unmatched text ════════════════════════════════════════
  console.log('\nD. "Convert unmatched text": the draft goes on the live card');
  {
    const KEY = '5135550160', FROM = '+15135550160';
    const card = (over) => Object.assign({ companyId: 'co-1', userId: 'rep-1', phoneDigits: KEY, phone: KEY }, over);
    async function convert(docs) {
      const w = W.makeWorld({ docs: Object.assign({ 'unmatched_sms/u1': { from: FROM, body: 'Is Tuesday ok?' } }, docs) });
      w.stubs['../shared'] = { callableRateLimit: async () => {} };
      w.stubs['./_shared'] = { CORS_ORIGINS: [], isOwnerCaller: () => false };
      w.stubs['./ai-texting'] = { generateAIDraft: async (args) => { w.aiDrafts.push(args); return 'draft-1'; }, ANTHROPIC_API_KEY: { name: 'ANTHROPIC_API_KEY', value: () => '' } };
      const mod = W.load(w, 'handlers/inbound-sms-convert.js');
      const out = await mod.convertUnmatchedSms.__handler({ auth: { uid: 'admin-1', token: { role: 'admin', companyId: 'co-1' } }, data: { unmatchedSmsId: 'u1' } });
      return { w, out };
    }
    let r = await convert({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }), 'leads/live': card({ firstName: 'Pat' }) });
    ok('archived card (first on the phone) + live card: the text is attached to the LIVE card', r.out.leadId === 'live' && r.out.deduped === true && r.w.aiDrafts[0].leadId === 'live', JSON.stringify(r.out));
    r = await convert({ 'leads/arch': card({ firstName: 'Pat-old', archived: true }) });
    const newCard = r.w.store.get('leads/' + r.out.leadId);
    ok('ONLY an archived card: no dedup, the existing no-match path makes a NEW card from the text (the text is not grafted onto the hidden card)',
      r.out.deduped === false && r.out.leadId !== 'arch' && newCard && newCard.convertedFromUnmatchedSms === 'u1' && newCard.phoneDigits === KEY && r.w.aiDrafts[0].leadId === r.out.leadId, JSON.stringify(r.out));
    ok('...and the inbox row is cleared as before', !r.w.store.has('unmatched_sms/u1'));
    r = await convert({ 'leads/live-a': card({ firstName: 'A' }), 'leads/live-b': card({ firstName: 'B' }) });
    ok('control: two live cards: the first card is still the dedup target (same winner as before)', r.out.leadId === 'live-a' && r.out.deduped === true);
    r = await convert({});
    ok('control: no card at all still makes a new one', r.out.deduped === false && !!r.w.store.get('leads/' + r.out.leadId));
  }

  // ═══ E. away mode ═════════════════════════════════════════════════════
  console.log('\nE. away mode: the "While you were away" note goes on the live card');
  {
    const I = AWAY;
    const S = SETTLE;
    const quiet = { warn() {}, info() {}, error() {} };
    function fakeDb(seed) {
      const store = new Map(Object.entries(seed));
      const ref = (p) => ({
        id: p.split('/').pop(), path: p,
        async get() { return { exists: store.has(p), id: p.split('/').pop(), data: () => store.get(p) }; },
        async set(d, o) { store.set(p, o && o.merge ? Object.assign({}, store.get(p) || {}, d) : d); },
      });
      const query = (col, filters) => ({
        where: (f, _o, v) => query(col, filters.concat([[f, v]])),
        async get() {
          const rows = [...store.entries()].filter(([k, d]) => k.startsWith(col + '/') && k.slice(col.length + 1).indexOf('/') === -1 && filters.every(([f, v]) => d[f] === v));
          return { forEach: (fn) => rows.forEach(([k, d]) => fn({ id: k.split('/').pop(), data: () => d })), docs: rows.map(([k, d]) => ({ id: k.split('/').pop(), data: () => d })) };
        },
      });
      return { store, doc: ref, collection: (c) => Object.assign(query(c, []), { doc: (id) => ref(c + '/' + id) }) };
    }
    const PH = '8595550147';
    const card = (over) => Object.assign({ userId: 'own', companyId: 'own', phoneDigits: PH }, over);
    const rows = [{ phone10: PH, note: 'Sam: Called - no answer' }];
    const NOW = Date.parse('2026-10-12T15:00:00Z');
    const acts = (db) => [...db.store.keys()].filter((k) => /^leads\/[^/]+\/activity\//.test(k));
    let db = fakeDb({ 'leads/arch': card({ archived: true }), 'leads/live': card({}) });
    let out = await I.fileHandBackTimeline(db, 'own', 'w1', rows, NOW, 'Sam', quiet);
    ok('archived card + live card: the note is filed on the LIVE card (was: two cards on the phone, filed nowhere)',
      out.written === 1 && acts(db).join() === 'leads/live/activity/away-w1-' + PH, JSON.stringify([out, acts(db)]));
    db = fakeDb({ 'leads/arch': card({ archived: true }) });
    out = await I.fileHandBackTimeline(db, 'own', 'w1', rows, NOW, 'Sam', quiet);
    ok('ONLY an archived card: the existing "no one card" path runs (skipped, nothing filed, no error); the hand-back itself is untouched', out.written === 0 && out.skipped === 1 && acts(db).length === 0, JSON.stringify(out));
    db = fakeDb({ 'leads/a': card({}), 'leads/b': card({}) });
    out = await I.fileHandBackTimeline(db, 'own', 'w1', rows, NOW, 'Sam', quiet);
    ok('control: two LIVE cards on the phone are still skipped (a note on the wrong customer is worse than none)', out.written === 0 && out.skipped === 1);
    db = fakeDb({ 'leads/gone': card({ deleted: true }), 'leads/live': card({}) });
    out = await I.fileHandBackTimeline(db, 'own', 'w1', rows, NOW, 'Sam', quiet);
    ok('control: a deleted card is still skipped, the one live card gets the note', out.written === 1 && acts(db).join() === 'leads/live/activity/away-w1-' + PH);

    // The settle pass has to find the same card the note was filed on.
    const openList = (phones) => async () => phones.map((p) => ({ key: 'num:' + p, phone10: p }));
    const call = { phoneDigits: PH, companyId: 'own' };
    db = fakeDb({
      'leads/arch': card({ archived: true }), 'leads/live': card({}),
      ['leads/live/activity/away-w1-' + PH]: { type: 'away_handback', summary: 'Sam: Says done', backupSaysDone: true },
    });
    let st = await S.settleHandBackTimeline(db, call, { nowMs: NOW, byUid: 'own', byName: 'Joe Deal', loadItems: openList([]), log: quiet });
    ok('settle: archived card + live card: the note on the live card is marked "cleared by Jo"', st.settled === 1 && db.store.get('leads/live/activity/away-w1-' + PH).clearedAtMs === NOW, JSON.stringify(st));
    db = fakeDb({
      'leads/arch': card({ archived: true }),
      ['leads/arch/activity/away-w1-' + PH]: { type: 'away_handback', summary: 'Sam: Says done', backupSaysDone: true },
    });
    st = await S.settleHandBackTimeline(db, call, { nowMs: NOW, byUid: 'own', byName: 'Joe Deal', loadItems: openList([]), log: quiet });
    ok('settle, ONLY an archived card: finds no card, settles nothing, does not throw', st.settled === 0 && st.reopened === 0);
    db = fakeDb({
      'leads/live': card({}),
      ['leads/live/activity/away-w1-' + PH]: { type: 'away_handback', summary: 'Sam: Says done', backupSaysDone: true },
    });
    st = await S.settleHandBackTimeline(db, call, { nowMs: NOW, byUid: 'own', byName: 'Joe Deal', loadItems: openList([]), log: quiet });
    ok('settle control: one live card settles as before', st.settled === 1);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

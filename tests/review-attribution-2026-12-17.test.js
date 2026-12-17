/**
 * tests/review-attribution-2026-12-17.test.js
 *
 * Which channel or rep produced reviews (J-024 row 36). Pins:
 *   1. reputation.js reads HOW an ask was made (QR at job end, text, email,
 *      thank-you card, other) and WHO made it from what is on file, and says
 *      "Not recorded" rather than guessing;
 *   2. "received" is only a person's tap or a verified record (Got a review,
 *      the close-out tick, catch-up's Review received?), never inferred from an
 *      ask, its age or a private portal rating;
 *   3. the internal report: asks and reviews by channel, by rep and by the
 *      customer's lead source;
 *   4. ReviewEngine records the channel and the asker on a real send, and
 *      recordAsk() logs an ask a person made (lead only, nothing sent, no
 *      review_requests row);
 *   5. the screen: dark behind reputationLoop, owner only, the report and the
 *      "How was it asked?" log, which writes only through ReviewEngine.recordAsk;
 *   6. SAME ASK FOR EVERYONE (16 CFR 465): no code path that chooses whom to
 *      ask reads a rating, sentiment or "happy" signal (a control proves the
 *      scan bites), and the attribution output does not move with ratings.
 *
 * Synthetic data only (public repo): ZZ_QA ids, made-up uids.
 * Run: node tests/review-attribution-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
const P = require('../docs/pro/js/reputation.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + JSON.stringify(detail) : '')); failed++; }
}
const tick = () => new Promise((r) => setImmediate(r));
async function until(fn, label) { for (let i = 0; i < 60; i++) { if (fn()) return; await tick(); } ok('reached: ' + label, false); }

// ── 1. how and who, read from what is on file ─────────────────────────────
console.log('1. how the ask was made and who made it');
{
  ok('the five channels, in order', P.ASK_CHANNELS.map((c) => c.key).join() === 'qr,text,email,card,other'
    && P.ASK_CHANNELS.map((c) => c.label).join('|') === 'QR at job end|Text|Email|Thank-you card|Other');
  ok('a recorded channel wins', P.askChannel({ reviewAskChannel: 'qr', reviewRequestSource: 'auto-email' }) === 'qr');
  ok('a card ask reads as card', P.askChannel({ reviewAskChannel: 'card' }) === 'card');
  ok('an unknown recorded value is ignored, not trusted', P.askChannel({ reviewAskChannel: 'billboard' }) === '');
  ok('the server auto ask: its own channel', P.askChannel({ reviewAutoAsk: { channel: 'text', status: 'sent' } }) === 'text');
  ok('older stamps: auto-email / agent-draft-text / sms', P.askChannel({ reviewRequestSource: 'auto-email-company' }) === 'email'
    && P.askChannel({ reviewRequestSource: 'agent-draft-text' }) === 'text' && P.askChannel({ reviewRequestSource: 'sms' }) === 'text');
  ok('nothing on file, or "manual": not recorded (no guess)', P.askChannel({}) === '' && P.askChannel({ reviewRequested: true, reviewRequestSource: 'manual' }) === ''
    && P.askChannelLabel('') === 'Not recorded');
  ok('who: a recorded uid', P.askedBy({ reviewAskedBy: 'uid_rep_a' }) === 'uid_rep_a');
  ok('who: the server automatic ask reads Automatic', P.askedBy({ reviewRequestSource: 'auto-email' }) === P.AUTO && P.askedBy({ reviewAutoAsk: { status: 'sent' } }) === P.AUTO
    && P.repLabel(P.AUTO, 'me', {}) === 'Automatic');
  ok('who: nothing on file is not recorded, not the lead owner', P.askedBy({ reviewRequested: true, userId: 'uid_owner' }) === '' && P.repLabel('', 'me', {}) === 'Not recorded');
  ok('who labels: you, a loaded teammate, else Teammate (never the raw uid)', P.repLabel('me', 'me', {}) === 'You'
    && P.repLabel('uid_rep_a', 'me', { uid_rep_a: 'Rep A' }) === 'Rep A' && P.repLabel('uid_rep_b', 'me', {}) === 'Teammate');
}

// ── 2. received: a person's tap or a verified record only ─────────────────
console.log('2. "received" is never inferred');
{
  const unseen = { seen: false };
  ok('Got a review on this screen counts', P.isReceived({}, { seen: true }) === true);
  ok('close-out tick (reviewReceivedAt) counts', P.isReceived({ reviewReceivedAt: 1 }, unseen) === true);
  ok('catch-up Review received? (reviewReceived / reviewRating 1-5) counts', P.isReceived({ reviewReceived: true }, unseen) && P.isReceived({ reviewRating: 4 }, unseen));
  ok('an ask, even long ago, is not a review', P.isReceived({ reviewRequested: true, reviewRequestedAt: 1, reviewAutoAsk: { status: 'sent' } }, unseen) === false);
  ok('a private portal rating is not a public review', P.isReceived({ customerRating: 5 }, unseen) === false);
  ok('a junk reviewRating (0, 9, text) does not count', !P.isReceived({ reviewRating: 0 }, unseen) && !P.isReceived({ reviewRating: 9 }, unseen) && !P.isReceived({ reviewRating: 'x' }, unseen));
}

// ── 3. the report ─────────────────────────────────────────────────────────
console.log('3. asks and reviews by channel, rep and lead source');
const paidMap = (ids) => { const m = {}; ids.forEach((id, i) => { m[id] = { collectedCents: 100, lastPaidMs: 1000 + i }; }); return m; };
const L = (id, extra) => Object.assign({ id, firstName: 'Q' + id }, extra || {});
const LEADS = () => [
  L('ZZ_QA_1', { source: 'Thumbtack', reviewRequested: true, reviewAskChannel: 'qr', reviewAskedBy: 'uid_rep_a', reviewReceivedAt: 5 }),
  L('ZZ_QA_2', { source: 'thumbtack', reviewRequested: true, reviewAskChannel: 'qr', reviewAskedBy: 'uid_rep_a' }),
  L('ZZ_QA_3', { source: 'Google', reviewRequested: true, reviewRequestSource: 'auto-email', reviewAutoAsk: { channel: 'email', status: 'sent' } }),
  L('ZZ_QA_4', { source: 'Referral', reviewRequested: true, reviewAskChannel: 'card', reviewAskedBy: 'uid_rep_b' }),
  L('ZZ_QA_5', { source: '' }),                                            // paid, not asked, no review: left out
  L('ZZ_QA_6', { source: 'Google', reviewRating: 5 }),                      // review came in with no recorded ask
];
const norm = (v) => { const s = String(v || '').trim().toLowerCase(); return s ? s[0].toUpperCase() + s.slice(1) : 'Unknown'; };
{
  const rows = P.buildRows(LEADS(), paidMap(['ZZ_QA_1', 'ZZ_QA_2', 'ZZ_QA_3', 'ZZ_QA_4', 'ZZ_QA_5', 'ZZ_QA_6']), {});
  ok('rows carry channel, who, received and the raw source', rows.length === 6 && rows.find((r) => r.id === 'ZZ_QA_1').channel === 'qr'
    && rows.find((r) => r.id === 'ZZ_QA_1').askedBy === 'uid_rep_a' && rows.find((r) => r.id === 'ZZ_QA_1').received === true && rows.find((r) => r.id === 'ZZ_QA_2').source === 'thumbtack');
  const at = P.attribution(rows, norm);
  const get = (list, k) => list.find((e) => e.key === k) || null;
  ok('by channel: QR 2 asked / 1 review, email 1/0, card 1/0, not recorded 0/1', JSON.stringify(get(at.channel, 'qr')) === '{"key":"qr","asked":2,"received":1}'
    && get(at.channel, 'email').asked === 1 && get(at.channel, 'card').asked === 1 && get(at.channel, '').asked === 0 && get(at.channel, '').received === 1, at.channel);
  ok('by rep: Rep A 2/1, Automatic 1/0, Rep B 1/0, not recorded 0/1', get(at.rep, 'uid_rep_a').asked === 2 && get(at.rep, 'uid_rep_a').received === 1
    && get(at.rep, P.AUTO).asked === 1 && get(at.rep, 'uid_rep_b').asked === 1 && get(at.rep, '').received === 1, at.rep);
  ok('by lead source, through the passed normaliser: Thumbtack 2/1, Google 1/1, Referral 1/0', get(at.source, 'Thumbtack').asked === 2 && get(at.source, 'Thumbtack').received === 1
    && get(at.source, 'Google').asked === 1 && get(at.source, 'Google').received === 1 && get(at.source, 'Referral').asked === 1, at.source);
  ok('a paid customer never asked and with no review is not counted anywhere', at.source.every((e) => e.key !== 'Unknown'));
  ok('most asks first, "Not recorded" last', at.channel[0].key === 'qr' && at.channel[at.channel.length - 1].key === '' && at.rep[at.rep.length - 1].key === '');
  ok('no normaliser: the trimmed source, blank = Unknown', P.attribution([{ ask: { status: 'asked' }, received: false, channel: '', askedBy: '', source: '  ' }]).source[0].key === 'Unknown');
  ok('the report only counts: each entry is { key, asked, received } and nothing else', ['channel', 'rep', 'source'].every((k) => at[k].every((e) => Object.keys(e).sort().join() === 'asked,key,received'))
    && Object.keys(at).sort().join() === 'channel,rep,source');
}

// ── 4. ReviewEngine: the send records how and who; recordAsk logs one ─────
console.log('4. ReviewEngine records the channel and the asker');
function engine(leads, opts) {
  opts = opts || {};
  const updates = [], adds = [], sms = [], emails = [], toasts = [];
  const win = {
    _leads: leads, _user: { uid: 'uid_me' }, db: {},
    collection: (db, c) => ({ coll: c }), doc: (db, c, id) => ({ c, id }),
    addDoc: async (c, d) => { adds.push([c.coll, d]); }, serverTimestamp: () => 'TS',
    updateDoc: opts.updateDoc || (async (ref, d) => { updates.push([ref, d]); }),
    getDoc: async () => ({ exists: () => false }),
    NBDComms: {
      sendSMS: async (a) => { sms.push(a); return { success: true, mode: 'platform' }; },
      sendEmail: async (a) => { emails.push(a); return { success: true, mode: 'platform' }; },
    },
  };
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/review-engine.js'), { window: win, document: { addEventListener() {}, querySelector: () => null }, localStorage: { getItem: () => null }, console: { warn() {}, log() {} }, showToast: (m, t) => toasts.push([m, t]), Date, Promise, Math, encodeURIComponent }, { filename: 'review-engine.js' });
  return { RE: win.ReviewEngine, updates, adds, sms, emails, toasts };
}
(async () => {
  {
    const lead = L('ZZ_QA_E1', { phone: '5550100', email: 'zz@example.invalid' });
    const e = engine([lead]);
    await e.RE.sendReviewSMS('ZZ_QA_E1');
    const u = e.updates[0] && e.updates[0][1];
    ok('a text ask stamps reviewAskChannel text and reviewAskedBy the sender', e.sms.length === 1 && u && u.reviewRequested === true && u.reviewRequestedAt === 'TS' && u.reviewAskChannel === 'text' && u.reviewAskedBy === 'uid_me');
    ok('…and the review_requests row carries channel text', e.adds.length === 1 && e.adds[0][0] === 'review_requests' && e.adds[0][1].channel === 'text' && e.adds[0][1].method === 'sms' && e.adds[0][1].userId === 'uid_me');
    ok('…and the page copy of the lead shows it at once', lead.reviewRequested === true && lead.reviewAskChannel === 'text' && lead.reviewAskedBy === 'uid_me');
    const e2 = engine([L('ZZ_QA_E2', { email: 'zz@example.invalid' })]);
    await e2.RE.sendReviewEmail('ZZ_QA_E2');
    ok('an email ask stamps email', e2.updates[0][1].reviewAskChannel === 'email' && e2.adds[0][1].channel === 'email');
    const e3 = engine([L('ZZ_QA_E3')]);
    await e3.RE.markAsked('ZZ_QA_E3', 'manual');
    ok('"Already asked" (manual) records who, and no channel (it does not say how)', e3.updates[0][1].reviewAskedBy === 'uid_me' && !('reviewAskChannel' in e3.updates[0][1]) && !('channel' in e3.adds[0][1]));
  }
  {
    const lead = L('ZZ_QA_R1');
    const e = engine([lead]);
    const r = await e.RE.recordAsk('ZZ_QA_R1', 'qr', 'uid_rep_a');
    const u = e.updates[0];
    ok('recordAsk: one lead write, exactly these keys', r === true && e.updates.length === 1 && u[0].c === 'leads' && u[0].id === 'ZZ_QA_R1'
      && Object.keys(u[1]).sort().join() === 'reviewAskChannel,reviewAskedBy,reviewRequested,reviewRequestedAt,updatedAt', u && u[1]);
    ok('…qr, the picked rep, marked asked at server time', u[1].reviewAskChannel === 'qr' && u[1].reviewAskedBy === 'uid_rep_a' && u[1].reviewRequested === true && u[1].reviewRequestedAt === 'TS');
    ok('…no review_requests row (that ledger counts real sends) and nothing sent', e.adds.length === 0 && e.sms.length === 0 && e.emails.length === 0);
    ok('…the page copy follows', lead.reviewAskChannel === 'qr' && lead.reviewAskedBy === 'uid_rep_a' && lead.reviewRequested === true);
    const asked = L('ZZ_QA_R2', { reviewRequested: true, reviewRequestedAt: 'EARLIER' });
    const e2 = engine([asked]);
    await e2.RE.recordAsk('ZZ_QA_R2', 'card', 'uid_me');
    ok('an ask time already on file is kept', !('reviewRequestedAt' in e2.updates[0][1]) && e2.updates[0][1].reviewAskChannel === 'card');
    const e3 = engine([L('ZZ_QA_R3')]);
    const bad = [await e3.RE.recordAsk('ZZ_QA_R3', 'billboard', 'uid_me'), await e3.RE.recordAsk('ZZ_QA_R3', 'qr', ''), await e3.RE.recordAsk('ZZ_QA_NOPE', 'qr', 'uid_me')];
    ok('a bad channel, no asker or an unknown lead: false and no write', bad.every((x) => x === false) && e3.updates.length === 0);
    const lead4 = L('ZZ_QA_R4');
    const e4 = engine([lead4], { updateDoc: async () => { const x = new Error('no'); x.code = 'permission-denied'; throw x; } });
    const r4 = await e4.RE.recordAsk('ZZ_QA_R4', 'qr', 'uid_me');
    ok('a refused write says so and leaves the page copy alone', r4 === false && /Could not save: permission-denied/.test((e4.toasts[0] || [])[0]) && !lead4.reviewRequested && !lead4.reviewAskChannel);
    ok('the channel list matches the screen', e.RE.ASK_CHANNELS.join() === P.ASK_CHANNELS.map((c) => c.key).join());
  }

  // ── 5. the screen ───────────────────────────────────────────────────────
  console.log('5. Reputation screen: report and the "How was it asked?" log');
  function boot(opts) {
    const handlers = {}, created = [], calls = [], writes = [], toasts = [];
    const body = { children: [], appendChild(n) { n.parentNode = body; body.children.push(n); }, removeChild(n) { body.children = body.children.filter((c) => c !== n); n.parentNode = null; } };
    const btn = { id: 'reputationBtn', hidden: true, getAttribute() { return null; } };
    btn.closest = () => btn;
    const document = {
      readyState: 'complete', body,
      getElementById: (id) => (id === 'reputationBtn' ? btn : null),
      createElement() { const n = { className: '', innerHTML: '', scrollTop: 0, setAttribute() {}, remove() { body.removeChild(n); }, querySelector: () => null }; created.push(n); return n; },
      addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
    };
    const leads = opts.leads;
    const win = {
      document, _leads: leads, _userClaims: opts.claims || {}, _user: { uid: 'uid_me' },
      _teamNames: { uid_rep_a: 'Rep A' },
      NBDFlags: { enabled: (n) => !!opts.flag && n === 'reputationLoop', load: () => Promise.resolve() },
      NBDNumbers: { normalizeSource: norm },
      NBDRevenue: {
        paymentsOf: (inv) => inv.payments || [], isOwedInvoice: () => false, status: () => 'ok',
        cached: () => opts.invoices, loadInvoices: async () => opts.invoices,
      },
      ReviewEngine: { recordAsk: async (id, ch, who) => { calls.push([id, ch, who]); const l = leads.find((x) => x.id === id); Object.assign(l, { reviewRequested: true, reviewAskChannel: ch, reviewAskedBy: who }); return true; } },
      fetch: async () => ({ ok: false, json: async () => null }),
      addEventListener() {}, showToast: (m, t) => toasts.push([m, t]),
      db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'TS',
      setDoc: async (ref, d) => { writes.push([ref, d]); },
      collection: (db, c) => ({ coll: c }), where: () => ({}), query: (c) => c,
      getDocs: async () => ({ docs: [] }),
    };
    win.window = win;
    vm.runInNewContext(read('docs/pro/js/reputation.js'), { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date, Promise, Set, Math, JSON, parseInt, String, Object, Array, isFinite, Number }, { filename: 'reputation.js' });
    const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
    const click = (attrs) => { const t = { id: '', getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }; t.closest = () => t; fire('click', { target: t, preventDefault() {} }); };
    return { win, btn, created, calls, writes, toasts, click, overlay: () => created[0], clickBtn: () => fire('click', { target: btn, preventDefault() {} }) };
  }
  const INV = (ids) => ids.map((id) => ({ id: 'inv_' + id, leadId: id, status: 'paid', payments: [{ amount: 100, at: 1000 }] }));
  {
    const leads = LEADS();
    const e = boot({ flag: false, leads, invoices: INV(leads.map((l) => l.id)) });
    e.clickBtn(); e.click({ 'data-rep-ask': 'ZZ_QA_5' }); e.click({ 'data-rep-ch': 'qr' }); e.click({ 'data-rep-who': 'uid_me' }); e.click({ 'data-rep-act': 'save-ask' });
    await tick();
    ok('flag off: nothing opens and nothing is recorded', e.created.length === 0 && e.calls.length === 0 && e.writes.length === 0);
    const e2 = boot({ flag: true, claims: { role: 'sales_rep', companyId: 'co' }, leads, invoices: INV(leads.map((l) => l.id)) });
    e2.clickBtn(); e2.click({ 'data-rep-ask': 'ZZ_QA_5' }); e2.click({ 'data-rep-act': 'save-ask' });
    await tick();
    ok('a rep (not the owner): nothing opens and nothing is recorded', e2.created.length === 0 && e2.calls.length === 0);
  }
  {
    const leads = LEADS();
    const e = boot({ flag: true, leads, invoices: INV(leads.map((l) => l.id)) });
    e.clickBtn();
    await until(() => /Where reviews come from/.test(e.overlay().innerHTML), 'report');
    const h = e.overlay().innerHTML;
    ok('the report shows three tables: by how asked, by who asked, by lead source', /<caption>By how asked<\/caption>/.test(h) && /<caption>By who asked<\/caption>/.test(h) && /<caption>By lead source<\/caption>/.test(h));
    ok('QR at job end: 2 asked, 1 review', /<th scope="row">QR at job end<\/th><td>2<\/td><td>1<\/td>/.test(h));
    ok('who: Rep A by name, Automatic for the server ask', /<th scope="row">Rep A<\/th><td>2<\/td><td>1<\/td>/.test(h) && /<th scope="row">Automatic<\/th><td>1<\/td><td>0<\/td>/.test(h));
    ok('lead source through NBDNumbers.normalizeSource', /<th scope="row">Thumbtack<\/th><td>2<\/td><td>1<\/td>/.test(h));
    ok('a review ticked elsewhere shows as received on the row', /Review received/.test(h));
    ok('each row says how and who', /How asked: QR at job end · Who: Rep A/.test(h) && /How asked: Email · Who: Automatic/.test(h));
    ok('nothing written on open', e.calls.length === 0 && e.writes.length === 0);
    e.click({ 'data-rep-ask': 'ZZ_QA_5' });
    const hh = e.overlay().innerHTML;
    ok('"How was it asked?" offers the five channels and who (you + loaded teammates), Save off', ['qr', 'text', 'email', 'card', 'other'].every((k) => hh.includes('data-rep-ch="' + k + '"'))
      && /data-rep-who="uid_me"[^>]*>You</.test(hh) && /data-rep-who="uid_rep_a"[^>]*>Rep A</.test(hh) && /data-rep-act="save-ask" disabled/.test(hh) && /Nothing is sent/.test(hh));
    e.click({ 'data-rep-ch': 'card' });
    ok('Save stays off until who is picked', /data-rep-act="save-ask" disabled/.test(e.overlay().innerHTML));
    e.click({ 'data-rep-who': 'uid_rep_a' });
    ok('Save enables once both are picked', !/data-rep-act="save-ask" disabled/.test(e.overlay().innerHTML));
    e.click({ 'data-rep-act': 'save-ask' });
    await until(() => e.calls.length === 1, 'recordAsk');
    ok('Save calls ReviewEngine.recordAsk(lead, channel, who) once; the screen itself writes nothing', JSON.stringify(e.calls[0]) === '["ZZ_QA_5","card","uid_rep_a"]' && e.writes.length === 0);
    await until(() => e.toasts.some((t) => /Nothing was sent/.test(t[0])), 'toast');
    ok('the report updates: Thank-you card now 2 asked', /<th scope="row">Thank-you card<\/th><td>2<\/td><td>0<\/td>/.test(e.overlay().innerHTML));
    e.click({ 'data-rep-ask': 'ZZ_QA_1' });
    ok('re-opening a logged ask starts from what is on file', /data-rep-ch="qr"[^>]*/.test(e.overlay().innerHTML) && /class="rep-pill on" data-rep-ch="qr"/.test(e.overlay().innerHTML) && /class="rep-pill on" data-rep-who="uid_rep_a"/.test(e.overlay().innerHTML));
    e.click({ 'data-rep-act': 'cancel-ask' });
    ok('Cancel closes it with no write', !/save-ask/.test(e.overlay().innerHTML) && e.calls.length === 1);
  }

  // ── 6. same ask for everyone ────────────────────────────────────────────
  console.log('6. no code path chooses whom to ask by rating or sentiment');
  {
    // Every signal a gate could use. Each selector below must answer the same
    // for a lead with any of these as for the plain lead.
    const MOODS = [{}, { customerRating: 1 }, { customerRating: 5 }, { reviewRating: 1 }, { reviewRating: 5 },
      { sentiment: 'negative' }, { sentiment: 'positive' }, { privateFeedback: 'unhappy' }, { npsScore: 0 }, { npsScore: 10 }];
    const same = (fn) => { const base = JSON.stringify(fn({})); return MOODS.every((m) => JSON.stringify(fn(m)) === base) ? base : null; };

    // 6a. the server's automatic ask (functions/review-ask-auto-logic.js)
    const RA = require('../functions/review-ask-auto-logic.js');
    const nowMs = Date.UTC(2026, 11, 17, 15);
    const recvMs = nowMs - 5 * 86400000;
    const env = { [RA.EMAIL_FLAG]: 'true' };
    const auto = (m) => {
      const lead = Object.assign({ id: 'ZZ_QA_A', companyId: RA.NBD_OWNER_UID, userId: RA.NBD_OWNER_UID, stage: 'closed', email: 'zz@example.invalid' }, m);
      return [RA.baseEligibility({ lead, recvMs, nowMs }), RA.planEmail({ env, lead, recvMs, nowMs })];
    };
    const autoBase = same(auto);
    ok('automatic ask: the plain lead is asked (control), and every rating / mood gets the same answer', !!autoBase && /"send":true/.test(autoBase), auto({ customerRating: 1 }));

    // 6b. the rep's one-at-a-time review deck (docs/pro/js/review-deck.js candidates)
    const deckWin = { _user: { uid: 'uid_me' }, ReviewEngine: { paidInFullFor: () => true, paidSinceMs: () => nowMs - 86400000 }, NBDCommand: null, addEventListener() {} };
    deckWin.window = deckWin;
    vm.runInNewContext(read('docs/pro/js/review-deck.js'), { window: deckWin, document: { addEventListener() {}, readyState: 'complete' }, setTimeout: () => 0, Date, Math, Promise, console }, { filename: 'review-deck.js' });
    const deck = (m) => deckWin.NBDReviewDeck.candidates([Object.assign({ id: 'ZZ_QA_D', userId: 'uid_me', stage: 'closed' }, m)], 'uid_me', nowMs, []).map((l) => l.id);
    const deckBase = same(deck);
    ok('review deck: the plain lead is offered (control), and every rating / mood is offered the same', deckBase === '["ZZ_QA_D"]', deck({ customerRating: 1 }));

    // 6c. the next-step "ask for a review" suggestion (docs/pro/js/next-step-logic.js)
    const NS = require('../docs/pro/js/next-step-logic.js');
    const next = (m) => { const r = NS.fromLead(Object.assign({ id: 'ZZ_QA_N', stage: 'closed', stageStartedAt: nowMs - 3 * 86400000 }, m), nowMs, '2026-12-17'); return r && r.action; };
    const nextBase = same(next);
    ok('next step: the plain finished job gets "ask for a review" (control), whatever its rating or mood', nextBase === '"ask_review"', next({ customerRating: 1 }));

    // 6d. the attribution itself: ratings never change who is listed or counted.
    const pm = paidMap(LEADS().map((l) => l.id));
    const attrib = (m) => { const ls = LEADS().map((l) => Object.assign(l, m)); const rows = P.buildRows(ls, pm, {}); return [rows.map((r) => r.id + ':' + r.ask.status), P.attribution(rows, norm).channel.map((e) => e.key + e.asked)]; };
    ok('the report: the same customers listed and the same asks counted for any private rating or mood', !!same(attrib));

    // 6e. one wording scan over every file that picks or nudges whom to ask (comments stripped).
    const GATE = /customerRating|reviewRating|sentiment|\bstars?\b|happy|satisf|\bnps/i;
    const FILES = ['docs/pro/js/review-engine.js', 'docs/pro/js/review-handoff.js', 'docs/pro/js/next-step-logic.js', 'functions/review-ask-auto-logic.js',
      'functions/review-ask-auto.js', 'functions/review-ask-tenant-logic.js', 'functions/review-ask-tenant.js', 'functions/review-request-nudge.js'];
    const gated = FILES.filter((f) => GATE.test(strip(read(f))));
    ok('no ask-picking file reads a rating, sentiment, stars or "happy" (control: the scan matches a gating line)', gated.length === 0 && GATE.test('if (lead.customerRating >= 4) ask(lead)'), gated);
  }

  // ── wiring ──────────────────────────────────────────────────────────────
  console.log('wiring');
  {
    const { cssRule } = require('./lib/src-kit');
    const css = read('docs/pro/css/reputation.css');
    ok('report tables scroll inside their box and sit side by side when there is room', cssRule(css, '.rep-at')['overflow-x'] === 'auto' && /minmax\(200px, 1fr\)/.test(cssRule(css, '.rep-ats')['grid-template-columns']));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

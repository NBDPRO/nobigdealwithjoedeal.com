/**
 * tests/lead-buckets-cadence-2026-12-17.test.js
 *
 * Rows 8 + 9 (Stronger Summit, J-024): lead buckets and the touch cadence on the Follow-up board.
 *   1. every lead source maps to ONE bucket (branded / aggregator / canvass + referral), with defaults
 *      and a company override on companyProfile.leadBuckets (invalid overrides are ignored);
 *   2. the cadence defaults live in one object: aggregators several touches on day 1, high intensity
 *      through 72 hours, a taper to day 30; branded and canvass lighter;
 *   3. touches are COUNTED from logged calls, texts and notes (and the lead's own contact stamps), never
 *      invented: missed calls, inbound texts, refused texts, system notes and the intake note are not touches;
 *   4. each open lead shows its bucket, touches logged vs due, and next touch due; closed leads are out,
 *      do-not-contact and snoozed are counted, not shown;
 *   5. the screen (lead-cadence.js, real file in a vm) is dark behind `leadCadence`, READS only, sends and
 *      writes nothing, escapes CRM text, and joins the real Follow-up board;
 *   6. wiring: the followupboard bundle, cache tags, no eager tag, no flag registry / env change.
 * Synthetic data only (ZZ_QA). Run: node tests/lead-buckets-cadence-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); failed++; }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const C = require(path.join(ROOT, 'docs/pro/js/lead-cadence-logic.js'));
const EB = require(path.join(ROOT, 'docs/pro/js/estimate-follow-board.js'));
const EF = require(path.join(ROOT, 'docs/pro/js/estimate-followups.js'));

const H = 3600000, D = 86400000, M = 60000;
const NOW = Date.UTC(2026, 11, 17, 17);   // Dec 17 2026, noon ET
const helpers = { isClosedLead: EF.isClosedLead, isSnoozed: EF.isSnoozed, isSigned: EB.isSigned, isHardStop: EB.isHardStop };
const lead = (id, source, hoursAgo, extra) => Object.assign({ id, firstName: 'ZZ_QA', lastName: id, source, stage: 'new', createdAt: NOW - hoursAgo * H }, extra || {});
const b = (l, cfg) => C.bucketOf(l, cfg).bucket;

console.log('\nBUCKETS: every source maps to one bucket (defaults)');
{
  const agg = ['Thumbtack', 'Thumbtack - Direct', 'Angi', "Angie's List", 'HomeAdvisor', 'Home Advisor', 'Yelp', 'Porch', 'Networx', 'GAF'];
  ok('aggregators: ' + agg.join(', '), agg.every((s) => b({ source: s }) === 'aggregator'), agg.map((s) => b({ source: s })));
  const brand = ['Website', 'Website - Contact Form', 'Online', 'Google', 'Google LSA', 'Phone', 'Inbound Call', 'Thursday (AI receptionist)', 'Website referral', 'Referral from website', 'Storm Alert', 'Facebook'];
  ok('branded: ' + brand.join(', '), brand.every((s) => b({ source: s }) === 'branded'), brand.map((s) => b({ source: s })));
  const canv = ['Door Knock', 'Storm Canvass', 'Referral', 'Yard Sign', 'Past customer', 'Repeat Customer', 'Neighbor'];
  ok('canvass / referral: ' + canv.join(', '), canv.every((s) => b({ source: s }) === 'canvass'), canv.map((s) => b({ source: s })));
  ok('a referral that came through the site is branded, a plain referral is canvass', b({ source: 'Site referral' }) === 'branded' && b({ source: 'Referral' }) === 'canvass');
  ok('an unknown or empty source falls back to branded and says so', b({ source: 'Something new' }) === 'branded' && C.bucketOf({ source: 'Something new' }).from === 'fallback' && C.bucketOf({}).bucket === 'branded');
  ok('Direct / Other (no clear source) fall back', C.bucketOf({ source: 'Direct' }).from === 'fallback' && C.bucketOf({ source: 'Other' }).from === 'fallback');
  ok('the confirmed source wins over the intake tag', b({ source: 'Website', confirmedSource: 'referral' }) === 'canvass' && C.bucketOf({ source: 'Website', confirmedSource: 'referral' }).from === 'confirmed');
  const keys = ['thumbtack_paid', 'thumbtack_direct', 'angi_homeadvisor', 'google', 'google_lsa', 'google_business', 'referral', 'repeat', 'door_knock', 'yard_sign', 'storm_canvass'];
  ok('every confirmed key the source fixer offers has a bucket (other excepted)', keys.every((k) => C.BUCKETS[C.CONFIRMED_BUCKET[k]]));
  ok('the retired yelp key reads as an aggregator (Yelp is active again)', b({ confirmedSource: 'yelp' }) === 'aggregator');
  ok('confirmedSource "other" lets the intake tag decide', b({ confirmedSource: 'other', source: 'Thumbtack' }) === 'aggregator');
  ok('labels: Branded, Aggregator, Canvass / referral', C.BUCKETS.branded.label === 'Branded' && C.BUCKETS.aggregator.label === 'Aggregator' && C.BUCKETS.canvass.label === 'Canvass / referral');
}

console.log('\nBUCKETS: the company can override the map (companyProfile.leadBuckets)');
{
  const cfg = C.config({ leadBuckets: { sources: { 'Storm Alert': 'canvass', bark: 'aggregator', thumbtack_paid: 'branded', junk: 'nope' }, fallback: 'canvass' } });
  ok('an intake text override wins (case-insensitive)', b({ source: 'storm alert' }, cfg) === 'canvass' && C.bucketOf({ source: 'storm alert' }, cfg).from === 'tenant');
  ok('a confirmed key override wins', b({ confirmedSource: 'thumbtack_paid', source: 'Thumbtack' }, cfg) === 'branded');
  ok('an override to a bucket that does not exist is ignored', !('junk' in cfg.sources));
  ok('the fallback bucket can be changed', b({ source: 'Mystery' }, cfg) === 'canvass');
  ok('the override marks the config as the company\'s', cfg.tenant === true && C.config(null).tenant === false && C.config({}).tenant === false);
  const bad = C.config({ leadBuckets: { cadences: { aggregator: [0, -1], branded: 'x', canvass: [0, 24 * 91], nope: [0] }, fallback: 'nope' } });
  ok('invalid cadences (negative, not a list, past 90 days, unknown bucket) and fallback leave the defaults', JSON.stringify(bad.cadence) === JSON.stringify(C.DEFAULT_CADENCE) && bad.fallback === 'branded' && bad.tenant === false);
  const good = C.config({ leadBuckets: { cadences: { branded: [48, 0, 24, 24] } } });
  ok('a valid cadence override is sorted and de-duplicated', good.cadence.branded.join() === '0,24,48' && good.cadence.aggregator.join() === C.DEFAULT_CADENCE.aggregator.join());
  ok('the defaults are not mutated by a config', C.DEFAULT_CADENCE.branded.join() === '0,4,24,72,144,312,696');
}

console.log('\nCADENCE DEFAULTS: one object, Joe\'s to tune');
{
  const A = C.DEFAULT_CADENCE.aggregator, B = C.DEFAULT_CADENCE.branded, K = C.DEFAULT_CADENCE.canvass;
  ok('one config object holds all three cadences', Object.keys(C.DEFAULT_CADENCE).sort().join() === 'aggregator,branded,canvass');
  ok('aggregators: several touches on day 1 (3 or more in the first 24 hours), the first at once', A.filter((h) => h < 24).length >= 3 && A[0] === 0);
  ok('aggregators: high intensity through 72 hours (a touch on each of days 2 and 3, 2+ each)', A.filter((h) => h >= 24 && h < 48).length >= 2 && A.filter((h) => h >= 48 && h < 72).length >= 2);
  ok('aggregators: a taper after 72 hours (gaps grow) to day 30', A[A.length - 1] === 29 * 24 && A.filter((h) => h >= 72).every((h, i, arr) => i === 0 || h - arr[i - 1] >= 24));
  ok('branded and canvass are lighter than aggregators and end by day 30', B.length < A.length && K.length < A.length && B[B.length - 1] <= 696 && K[K.length - 1] <= 696);
  ok('every default list is ascending and starts at the lead\'s arrival', [A, B, K].every((s) => s[0] === 0 && s.every((h, i) => i === 0 || h > s[i - 1])));
  ok('the reads look back over the longest cadence plus a day', C.lookbackMs() === 696 * H + D);
}

console.log('\nTOUCHES: counted from logged activity only');
{
  const L1 = lead('L1', 'Thumbtack', 30);
  const calls = C.eventsFromCalls([
    { leadId: 'L1', direction: 'outbound', startedAtMs: NOW - 29 * H, durationSec: 0 },
    { leadId: 'L1', direction: 'inbound', startedAtMs: NOW - 28 * H, durationSec: 0 },     // missed: not a touch
    { leadId: 'L1', direction: 'inbound', startedAtMs: NOW - 27 * H, durationSec: 95 },    // answered: a touch
    { leadId: null, direction: 'outbound', startedAtMs: NOW - 26 * H },                    // unmatched
  ]);
  ok('calls: outbound and answered inbound count; missed inbound and unmatched do not', calls.length === 2 && calls.every((e) => e.kind === 'call'));
  const texts = C.eventsFromPhoneTexts([
    { leadId: 'L1', direction: 'outbound', sentAtMs: NOW - 20 * H },
    { leadId: 'L1', direction: 'inbound', sentAtMs: NOW - 19 * H },
    { leadId: 'L1', direction: 'outbound', sentAtMs: NOW - 18 * H, group: true },
  ]);
  ok('phone texts: outbound only, no group threads', texts.length === 1);
  const sms = C.eventsFromSmsLog([{ leadId: 'L1', date: new Date(NOW - 10 * H) }, { leadId: 'L1', date: new Date(NOW - 9 * H), refused: true }]);
  ok('CRM texts: a refused text never left, so it is not a touch', sms.length === 1);
  const notes = C.eventsFromNotes([
    { leadId: 'L1', userId: 'u1', createdAt: { seconds: (NOW - 5 * H) / 1000 } },
    { leadId: 'L1', userId: 'u1', type: 'stage_change', createdAt: NOW - 4 * H },
    { leadId: 'L1', type: 'note', createdAt: NOW - 3 * H },                                 // paperwork stamp
    { leadId: 'L1', userId: 'u1', createdAt: NOW - 30 * H + 30000 },                        // typed with the new lead
  ]);
  ok('notes: a person\'s note counts; system notes (stage move, paperwork) do not', notes.length === 2);
  const all = [].concat(calls, texts, sms, notes);
  const t = C.touchTimes(L1, all, NOW);
  ok('the note typed with the new lead (within 2 minutes) is not a touch', t.length === 5, t.map((x) => (NOW - x) / H));
  const stamped = Object.assign({}, L1, { lastOutboundAt: new Date(NOW - 2 * H), lastContactedAt: NOW - 10 * H + 30000 });
  const t2 = C.touchTimes(stamped, all, NOW);
  ok('the lead\'s own contact stamp is a touch, merged with a logged one inside 2 minutes', t2.length === 6, t2.length);
  const before = C.touchTimes(L1, [{ leadId: 'L1', atMs: NOW - 40 * H, kind: 'call' }, { leadId: 'L1', atMs: NOW + H, kind: 'call' }, { leadId: 'L2', atMs: NOW - H, kind: 'call' }], NOW);
  ok('a touch before the lead came in, in the future, or on another lead is not counted', before.length === 0);
  const rec = Object.assign({}, L1, { receivedAt: NOW - 31 * H });
  ok('received time = receivedAt when set, else createdAt', C.receivedMs(rec) === NOW - 31 * H && C.receivedMs(L1) === NOW - 30 * H && C.receivedMs({}) === 0);
}

console.log('\nCADENCE STATE: logged vs due, next touch due');
{
  const steps = C.DEFAULT_CADENCE.aggregator;   // 0,1,4,8,24,32,...
  const L = lead('S1', 'Thumbtack', 10);        // 10h in: steps 0,1,4,8 are due
  const s0 = C.cadenceState(L, steps, [], NOW);
  ok('no touches 10h into an aggregator lead: 0 logged, 4 due, overdue since the first step', s0.logged === 0 && s0.due === 4 && s0.overdue && s0.nextDueMs === NOW - 10 * H, s0);
  const ev2 = [{ leadId: 'S1', atMs: NOW - 10 * H + M, kind: 'call' }, { leadId: 'S1', atMs: NOW - 9 * H, kind: 'text' }];
  const s2 = C.cadenceState(L, steps, ev2, NOW);
  ok('2 touches logged: next due is the third step (4h), overdue by 6h', s2.logged === 2 && s2.due === 4 && s2.nextDueMs === NOW - 6 * H && s2.overdue);
  const ev4 = ev2.concat([{ leadId: 'S1', atMs: NOW - 6 * H, kind: 'call' }, { leadId: 'S1', atMs: NOW - 2 * H, kind: 'note' }]);
  const s4 = C.cadenceState(L, steps, ev4, NOW);
  ok('4 touches logged: caught up, next due at 24h (in 14h), not overdue', s4.logged === 4 && !s4.overdue && s4.nextDueMs === NOW + 14 * H && C.dueLabel(s4.nextDueMs, NOW) === 'Due in 14h');
  ok('due labels', C.dueLabel(NOW - 6 * H, NOW) === 'Overdue by 6h' && C.dueLabel(NOW, NOW) === 'Due now' && C.dueLabel(NOW + 3 * D, NOW) === 'Due in 3d' && C.dueLabel(NOW - 20 * M, NOW) === 'Overdue by 20 min' && C.dueLabel(null, NOW) === '');
  const done = C.cadenceState(lead('S2', 'Referral', 1), [0], [{ leadId: 'S2', atMs: NOW - 30 * M, kind: 'call' }], NOW);
  ok('every step logged: done, no next touch', done.done && done.nextDueMs === null && !done.overdue);
}

console.log('\nBOARD DATA: open leads only, bucket + logged/due + next due');
{
  const leads = [
    lead('A', 'Thumbtack', 10),
    lead('B', 'Website', 2),
    lead('C', 'Door Knock', 50),
    lead('W', 'Thumbtack', 10, { stage: 'contract_signed' }),
    lead('X', 'Thumbtack', 10, { stage: 'lost', stageRole: 'lost' }),
    lead('Y', 'Thumbtack', 10, { deleted: true }),
    lead('DNC', 'Thumbtack', 10, { doNotContact: true }),
    lead('SN', 'Thumbtack', 10, { snoozedUntil: NOW + D }),
    lead('OLD', 'Thumbtack', 24 * 40),
    lead('ND', 'Thumbtack', 0, { createdAt: null }),
  ];
  const events = [{ leadId: 'B', atMs: NOW - 90 * M, kind: 'call' }];
  const d = C.buildCadence(leads, events, NOW, C.config(null), helpers);
  ok('signed, lost and deleted leads are out', !d.rows.some((r) => ['W', 'X', 'Y'].includes(r.leadId)));
  ok('do-not-contact and snoozed are counted, not shown', d.held.dnc === 1 && d.held.snoozed === 1 && !d.rows.some((r) => r.leadId === 'DNC' || r.leadId === 'SN'));
  ok('a lead past its cadence (day 30 + 1) is finished, not shown; an undated lead is counted', d.finished === 1 && d.undated === 1);
  ok('three rows, one per bucket', d.total === 3 && d.byBucket.aggregator === 1 && d.byBucket.branded === 1 && d.byBucket.canvass === 1, d.byBucket);
  const A = d.rows.find((r) => r.leadId === 'A'), B = d.rows.find((r) => r.leadId === 'B'), Cc = d.rows.find((r) => r.leadId === 'C');
  ok('each row carries bucket, touches logged, due and total, and next due', A.bucketLabel === 'Aggregator' && A.logged === 0 && A.due === 4 && A.total === 14 && A.overdue && /^Overdue by/.test(A.dueLabel));
  ok('branded 2h in with one call: 1 logged, 1 due, next at 4h (in 2h)', B.bucket === 'branded' && B.logged === 1 && B.due === 1 && !B.overdue && B.dueLabel === 'Due in 2h', B);
  ok('canvass 50h in, nothing logged: 2 due, overdue', Cc.bucket === 'canvass' && Cc.due === 2 && Cc.overdue);
  ok('overdue rows first, longest overdue first', d.rows[0].leadId === 'C' && d.rows[1].leadId === 'A' && d.rows[2].leadId === 'B', d.rows.map((r) => r.leadId));
  ok('the count of overdue rows', d.overdue === 2);
  ok('no row carries a money, cost or margin field', d.rows.every((r) => !Object.keys(r).some((k) => /cost|margin|price|value|cents/i.test(k))));
  const noH = C.buildCadence([lead('Z', 'Thumbtack', 2, { stageRole: 'won' })], [], NOW);
  ok('works without the boards\' helpers loaded (won is still out)', noH.total === 0);
}

console.log('\nSCREEN: lead-cadence.js in a vm (dark, read-only)');
Date.now = () => NOW;   // the screen reads the clock through Date.now()
const SRC = read('docs/pro/js/lead-cadence.js');
function bootCadence(opts) {
  opts = opts || {};
  const reads = [], writes = [];
  const handlers = {};
  const document = { addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); } };
  const snap = (arr) => ({ forEach: (fn) => arr.forEach((x) => fn({ data: () => x })) });
  const data = opts.data || {};
  const win = {
    document, _leads: opts.leads || [], _userClaims: opts.claims || {}, _user: { uid: 'u1' }, _companyProfile: opts.profile || null,
    NBDFlags: { enabled: (n) => !!(opts.flags || {})[n] },
    NBDLeadCadenceLogic: C, NBDEstimateFollowups: EF, NBDEstimateFollowBoard: { _pure: EB },
    db: {}, collection: (db, name) => ({ name }), where: (f, op, v) => ({ f, op, v }), orderBy: () => ({}), limit: () => ({}),
    query: (col, ...rest) => ({ col: col.name, rest }),
    getDocs: (q) => { reads.push(q.col); if (opts.fail && opts.fail.includes(q.col)) return Promise.reject(new Error('denied')); return Promise.resolve(snap(data[q.col] || [])); },
    addDoc: () => { writes.push('addDoc'); }, updateDoc: () => { writes.push('updateDoc'); }, setDoc: () => { writes.push('setDoc'); },
    httpsCallable: () => { writes.push('callable'); },
  };
  win.window = win;
  vm.runInNewContext(SRC, { window: win, document, console, Date, Promise, Math, JSON, String, Object, Array, Number, encodeURIComponent }, { filename: 'lead-cadence.js' });
  return { win, reads, writes, handlers };
}
(async () => {
  {
    const s = bootCadence({ flags: {}, leads: [lead('A', 'Thumbtack', 10)] });
    await s.win.NBDLeadCadence.open(() => {});
    ok('flag off: the section is empty and nothing is read', s.win.NBDLeadCadence.html() === '' && s.reads.length === 0 && !s.win.NBDLeadCadence.available());
  }
  {
    const s = bootCadence({ flags: { leadCadence: true }, claims: { role: 'viewer' }, leads: [lead('A', 'Thumbtack', 10)] });
    await s.win.NBDLeadCadence.open(() => {});
    ok('viewer: nothing shown, nothing read', s.win.NBDLeadCadence.html() === '' && s.reads.length === 0);
  }
  {
    const leads = [lead('A', 'Thumbtack', 10, { firstName: '<img src=x onerror=1>' }), lead('B', 'Website', 2), lead('C', 'Door Knock', 50)];
    const data = {
      phone_calls: [{ leadId: 'B', direction: 'outbound', startedAtMs: NOW - 90 * M }],
      phone_texts: [{ leadId: 'A', direction: 'outbound', sentAtMs: NOW - 9 * H }],
      sms_log: [{ leadId: 'A', date: new Date(NOW - 8 * H) }],
      notes: [],
    };
    let paints = 0;
    const s = bootCadence({ flags: { leadCadence: true }, claims: { role: 'company_admin', companyId: 'co1' }, leads, data });
    ok('before open: nothing shown', s.win.NBDLeadCadence.html() === '');
    await s.win.NBDLeadCadence.open(() => { paints++; });
    const h = s.win.NBDLeadCadence.html();
    ok('flag on: reads calls, phone texts, CRM texts and each lead\'s notes', ['phone_calls', 'phone_texts', 'sms_log'].every((c) => s.reads.includes(c)) && s.reads.filter((c) => c === 'notes').length === 3, s.reads);
    ok('it writes, sends and drafts nothing', s.writes.length === 0);
    ok('the section repaints the board when the touches land', paints >= 2);
    ok('the section shows the title and says it is a reminder only, nothing sent or scheduled', /Touch cadence/.test(h) && /reminder for you only/.test(h) && /Nothing is sent or scheduled/.test(h));
    ok('each lead shows its bucket', /Aggregator/.test(h) && /Branded/.test(h) && /Canvass \/ referral/.test(h));
    ok('touches logged vs due and next touch due are shown', /2 logged · 4 due by now · 14 in the cadence/.test(h) && /Next touch: Overdue by/.test(h) && /Next touch: Due in 2h/.test(h), h);
    ok('CRM text is escaped', h.indexOf('<img') === -1 && h.indexOf('&lt;img') !== -1);
    ok('no inline style or handler in the markup', !/ style=| on[a-z]+=/i.test(h.replace(/&lt;img src=x onerror=1&gt;/g, '')));
    ok('banned customer words are not in the section', !/inspection|assessment/i.test(h));
    await s.win.NBDLeadCadence.open(() => {});
    ok('a second open inside 5 minutes reads nothing again', s.reads.filter((c) => c === 'phone_calls').length === 1);
  }
  {
    const s = bootCadence({ flags: { leadCadence: true }, claims: { role: 'sales_rep', companyId: 'co1' }, leads: [lead('A', 'Thumbtack', 10, { userId: 'u1' }), lead('B', 'Thumbtack', 10, { userId: 'u2' })], fail: ['sms_log'] });
    await s.win.NBDLeadCadence.open(() => {});
    const h = s.win.NBDLeadCadence.html();
    ok('a sales rep sees only their own leads', /ZZ_QA A/.test(h) && !/ZZ_QA B/.test(h));
    ok('a read that fails is named, not guessed', /Not counted \(could not be read just now\): texts from the CRM/.test(h));
  }
  {
    const many = Array.from({ length: 30 }, (_, i) => lead('M' + i, 'Thumbtack', 10 + i / 10));
    const s = bootCadence({ flags: { leadCadence: true }, claims: { companyId: 'co1' }, leads: many });
    await s.win.NBDLeadCadence.open(() => {});
    const h1 = s.win.NBDLeadCadence.html();
    ok('long lists show 25 with a Show more button (44px .fub-btn)', (h1.match(/data-lcad-id=/g) || []).length === 25 && /class="fub-btn" data-lcad-act="more">Show 5 more/.test(h1));
    const btn = { getAttribute: (n) => (n === 'data-lcad-act' ? 'more' : null) };
    s.handlers.click.forEach((fn) => fn({ target: { closest: () => btn } }));
    ok('Show more shows the rest', (s.win.NBDLeadCadence.html().match(/data-lcad-id=/g) || []).length === 30);
    ok('notes are read for the newest 40 leads at most', s.reads.filter((c) => c === 'notes').length === 30);
  }

  console.log('\nBOARD: the real follow-up-board.js shows the section');
  {
    const FB = read('docs/pro/js/follow-up-board.js');
    const overlays = [];
    const document = {
      readyState: 'complete', body: { appendChild(o) { overlays.push(o); }, removeChild() {} },
      getElementById: () => null,
      createElement() { return { className: '', innerHTML: '', setAttribute() {}, querySelector() { return null; } }; },
      addEventListener() {}, activeElement: null,
    };
    const flags = { followUpBoard: true, leadCadence: true };
    const win = {
      document, _leads: [lead('A', 'Thumbtack', 10, { phone: '5135550100' })], _userClaims: { companyId: 'co1' }, _user: { uid: 'u1' },
      NBDFlags: { enabled: (n) => !!flags[n], load: () => Promise.resolve() },
      NBDEstimateFollowups: EF, NBDEstimateFollowBoard: { _pure: EB }, NBDFollowUpLogic: require(path.join(ROOT, 'docs/pro/js/follow-up-board-logic.js')),
      NBDLeadCadenceLogic: C, db: {}, showToast() {}, addEventListener() {},
      collection: (db, name) => ({ name }), where: () => ({}), orderBy: () => ({}), limit: () => ({}), query: (col) => ({ col: col.name }),
      getDocs: () => Promise.resolve({ forEach() {}, docs: [] }),
    };
    win.window = win;
    const ctx = { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date, Promise, Math, JSON, String, Object, Array, Number, encodeURIComponent, CustomEvent: function () {} };
    vm.runInNewContext(SRC, ctx, { filename: 'lead-cadence.js' });
    vm.runInNewContext(FB, ctx, { filename: 'follow-up-board.js' });
    await win.NBDFollowUpBoard.open();
    await new Promise((r) => setImmediate(r));
    const html = overlays[0] && overlays[0].innerHTML;
    ok('both flags on: the board overlay carries the Touch cadence section with the lead\'s bucket', /Touch cadence/.test(html) && /Aggregator/.test(html) && /Next touch/.test(html));
    win.NBDFollowUpBoard.close();
    ok('closing the board closes the section (it renders nothing after close, flag still on)', flags.leadCadence && win.NBDLeadCadence.html() === '');
    flags.leadCadence = false;
    await win.NBDFollowUpBoard.open();
    ok('leadCadence off: the board is exactly as before (no section)', !/Touch cadence/.test(overlays[1].innerHTML) && /Follow-ups/.test(overlays[1].innerHTML));
  }

  console.log('\nWIRING');
  {
    ok('the flag is leadCadence', C.FLAG === 'leadCadence');
    // One text scan (both files): no send, draft, task or write call can hide in a branch the vm runs did not reach.
    const both = read('docs/pro/js/lead-cadence-logic.js') + SRC;
    ok('no send, draft, task or write call in either file', !/addDoc|updateDoc|setDoc|deleteDoc|writeBatch|runTransaction|httpsCallable|\.callable\(|fileLeadTextDraft|fetch\(|sendSms|sendEmail|serverTimestamp/.test(both));
    // dark-features.js run for real: the followupboard bundle it registers.
    const dfWin = { addEventListener() {}, ScriptLoader: { bundles: {}, loadBundle() {} } };
    dfWin.window = dfWin;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/dark-features.js'), 'utf8'), { window: dfWin }, { filename: 'dark-features.js' });
    const fub = dfWin.ScriptLoader.bundles.followupboard || [];
    ok('the followupboard bundle ends with the cadence logic then its section (v=1), after the board screen (v=5 since the 2026-12-21 proposal touches)',
      fub.slice(-2).join() === 'js/lead-cadence-logic.js?v=1,js/lead-cadence.js?v=1' && fub.indexOf('js/follow-up-board.js?v=6') >= 0 && fub.indexOf('js/follow-up-board.js?v=6') < fub.length - 2, fub);
    ok('no bundle or flag mapping of its own (it rides the board\'s bundle and checks its own flag)', !('leadCadence' in dfWin.NBDDarkFeatures.flags)
      && Object.keys(dfWin.NBDDarkFeatures.bundles).every((k) => k === 'followupboard' || !dfWin.NBDDarkFeatures.bundles[k].some((x) => /lead-cadence/.test(x))));
    const { parseTags } = require('./lib/src-kit');
    const srcs = parseTags(fs.readFileSync(path.join(ROOT, 'docs/pro/dashboard.html'), 'utf8')).$$('script').map((t) => t.attr('src') || '');
    ok('dashboard.html loads dark-features.js (deferred, with a version) and has no eager lead-cadence tag', srcs.some((x) => /^js\/dark-features\.js\?v=\d+$/.test(x)) && !srcs.some((x) => /lead-cadence/.test(x)), srcs.filter((x) => /dark-features|lead-cadence/.test(x)));
    ok('functions/flags-registry.js does not know the flag (client flag only)', !/leadCadence/.test(read('functions/flags-registry.js')));
    const envs = fs.readdirSync(path.join(ROOT, 'functions')).filter((f) => /^\.env/.test(f));
    ok('no functions/.env file mentions the flag', envs.every((f) => !/leadCadence/.test(read('functions/' + f))));
    ok('this suite is in the node bucket', JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/ci-manifest.json'), 'utf8')).node.indexOf('lead-buckets-cadence-2026-12-17.test.js') >= 0);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * tests/unsold-rehash-recap-2026-12-17.test.js
 *
 * Stronger Summit game plan rows 11 + 12 (flag rehashRecap):
 *   docs/pro/js/unsold-rehash-logic.js   the Rehash list and the recap offer (client, pure)
 *   docs/pro/js/unsold-rehash.js         its two sections on the Follow-up board (DOM)
 *   functions/unsold-recap-logic.js      the recap's words and who may get one (server, pure)
 *   functions/pixel-draft.js             fileLeadTextDraft's recap_after_visit key
 * Pins:
 *   1. Rehash: unsold leads whose last visit or estimate is 30-90 days old, oldest
 *      first, estimate total (internal), last touch; the window edges;
 *   2. out: won / sold / accepted estimate, junk losses (spam, renter, out of area,
 *      not a fit), deleted; a price loss stays IN; DNC and snoozed are counted, not shown;
 *   3. "Rehash" is its own bucket in the counts; the stored source is never changed;
 *   4. recap: offered only after a visit and with nothing sold, channel = text with
 *      written consent, else email, else none; client and server agree;
 *   5. the recap's words: fixed lines, first name, what was looked at, the options
 *      shown (only once an estimate was shared), one question, no prices, no banned
 *      words, no free text from the estimate;
 *   6. the callable: refused unless rehashRecap is on; files ONE pending draft_text or
 *      draft_email, never a send; refuses an ineligible lead; once a day;
 *   7. the DOM module: flag off renders nothing; Draft recap sends only a lead id and
 *      the template key; strict CSP; wired lazily (not at boot).
 * Synthetic data only (ZZ_QA). Run: node tests/unsold-rehash-recap-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');

const C = require(path.join(ROOT, 'docs/pro/js/unsold-rehash-logic.js'));
const S = require(path.join(ROOT, 'functions/unsold-recap-logic.js'));
const PD = require(path.join(ROOT, 'functions/pixel-draft-logic.js'));

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17, 15);
const ago = (d) => NOW - d * DAY;
const lead = (id, over) => Object.assign({ id, firstName: 'ZZ_QA', lastName: id, source: 'Website form', stage: 'inspected', companyId: 'co1', userId: 'co1' }, over);
const visited = (id, days, over) => lead(id, Object.assign({ appointmentHeldAt: ago(days) }, over));
const est = (leadId, over) => Object.assign({ leadId, companyId: 'co1', userId: 'co1', createdAt: ago(40), grandTotal: 12500 }, over);
const ids = (rows) => rows.map((r) => r.leadId).join();

console.log('1. Rehash window and order');
{
  const leads = [visited('d29', 29), visited('d30', 30), visited('d60', 60), visited('d90', 90), visited('d91', 91), lead('none')];
  const d = C.build(leads, [], NOW);
  ok('30, 60 and 90 days are in; 29 and 91 are out; a lead with no visit or estimate is out', ids(d.rehash) === 'd90,d60,d30', ids(d.rehash));
  ok('oldest first inside the window', d.rehash[0].ageDays === 90 && d.rehash[2].ageDays === 30);
  // last milestone = the newer of visit and estimate
  const l = visited('mix', 80, { lastSharedAt: ago(40) });
  const r = C.build([l], [est('mix', { createdAt: ago(45) })], NOW).rehash[0];
  ok('the last milestone is the newer of visit and estimate (estimate 40d, visit 80d)', r && r.milestone === 'estimate' && r.ageDays === 40, JSON.stringify(r));
  const fresh = C.build([visited('fresh', 80)], [est('fresh', { createdAt: ago(10) })], NOW);
  ok('a fresh estimate (10d) takes an old visit (80d) out of the rehash window', fresh.rehash.length === 0);
  ok('the estimate total is the newest estimate\'s grandTotal, in cents (internal)', r.estimateCents === 1250000);
  const noCost = C.build([visited('c1', 50)], [est('c1', { grandTotal: null, internalLineItemTotal: 4000, materialCost: 3000 })], NOW).rehash[0];
  ok('no grandTotal → no amount; a cost field is never read as the total', noCost.estimateCents === 0);
  const t = C.build([visited('t1', 50, { lastContactedAt: ago(12) }), visited('t2', 50)], [], NOW).rehash;
  ok('last touch is shown, or "No touch logged"', t.find((x) => x.leadId === 't1').lastTouch === 'Last touch 12d ago' && t.find((x) => x.leadId === 't2').lastTouch === 'No touch logged');
  const hist = C.build([lead('h1', { stageHistory: [{ from: 'contacted', to: 'Inspected', timestamp: new Date(ago(45)).toISOString() }] })], [], NOW).rehash;
  ok('a stage move onto a post-visit stage counts as the visit', ids(hist) === 'h1' && hist[0].milestone === 'visit');
  const future = C.build([lead('f1', { inspectionDate: new Date(NOW + 5 * DAY).toISOString() })], [], NOW);
  ok('a future appointment date is not a visit', future.rehash.length === 0 && future.recent.length === 0);
}

console.log('2. who is out, who is held');
{
  const leads = [
    visited('won1', 50, { stage: 'contract_signed' }), visited('won2', 50, { stageRole: 'won' }),
    visited('won3', 50, { disposition: { outcome: 'sold' } }), visited('acc', 50),
    visited('spam', 50, { stage: 'lost', disposition: { outcome: 'spam' } }),
    visited('fit', 50, { disposition: { outcome: 'not_a_fit' } }),
    visited('rent', 50, { stage: 'lost', disposition: { objection: 'renter' } }),
    visited('area', 50, { stage: 'lost', lostReason: 'Other — out of our area' }),
    visited('rent2', 50, { stage: 'lost', lostReason: 'Renter, not the owner' }),
    visited('price', 50, { stage: 'lost', lostReasonKey: 'price', lostReason: 'Price' }),
    visited('del', 50, { deleted: true }), visited('dnc', 50, { doNotContact: true }),
    visited('snz', 50, { snoozedUntil: NOW + 3 * DAY }), visited('keep', 50),
  ];
  const d = C.build(leads, [est('acc', { status: 'accepted' })], NOW);
  ok('won stage, won role, a sold disposition and an accepted estimate are out', ['won1', 'won2', 'won3', 'acc'].every((id) => !d.rehash.some((r) => r.leadId === id)));
  ok('junk losses are out: spam, not a fit, renter (picked or typed), out of area', ['spam', 'fit', 'rent', 'area', 'rent2'].every((id) => !d.rehash.some((r) => r.leadId === id)));
  ok('a lead lost on price is IN (that is what a rehash is for), marked Lost', d.rehash.some((r) => r.leadId === 'price' && r.lost === true));
  ok('deleted is out and not counted; do-not-contact and snoozed are counted, never shown', !d.rehash.some((r) => ['del', 'dnc', 'snz'].indexOf(r.leadId) !== -1) && d.held.dnc === 1 && d.held.snoozed === 1);
  ok('positive control: the plain unsold lead is listed', d.rehash.some((r) => r.leadId === 'keep'));
}

console.log('3. Rehash is its own bucket; the stored source never changes');
{
  const leads = [visited('a', 40, { source: 'Thumbtack direct' }), visited('b', 50, { source: 'thumbtack' }), visited('c', 60, { source: 'Website form' }), visited('y', 45, { source: 'Yelp' })];
  const before = JSON.stringify(leads);
  const d = C.build(leads, [], NOW);
  ok('counts report the Rehash bucket and its total', d.counts.bucket === 'Rehash' && d.counts.total === 4);
  ok('...beside the sources the leads came from (Yelp kept as a source)', JSON.stringify(d.counts.sources) === JSON.stringify([{ source: 'Thumbtack', n: 2 }, { source: 'Website', n: 1 }, { source: 'Yelp', n: 1 }]), JSON.stringify(d.counts.sources));
  ok('every row is in the Rehash bucket and keeps its own source label', d.rehash.every((r) => r.bucket === 'Rehash') && d.rehash.find((r) => r.leadId === 'c').source === 'Website');
  ok('the leads passed in are not changed (source untouched)', JSON.stringify(leads) === before);
}

console.log('4. recap offer and channel (client mirrors server)');
{
  const fixtures = [
    [visited('txt', 5, { tcpaConsent: true, phone: '(513) 555-0101' }), []],
    [visited('eml', 5, { email: 'zz_qa@example.com' }), []],
    [visited('nochan', 5, { phone: '5135550102' }), []],
    [visited('declined', 5, { tcpaConsent: false, phone: '5135550103', email: 'zz_qa2@example.com' }), []],
    [visited('old', 95, { tcpaConsent: true, phone: '5135550104' }), []],
    [lead('novisit', { stage: 'contacted', tcpaConsent: true, phone: '5135550105', lastSharedAt: ago(5) }), []],
    [visited('acc', 5, { tcpaConsent: true, phone: '5135550106' }), [est('acc', { acceptedTier: 'better' })]],
    [visited('dnc', 5, { dnc: true, tcpaConsent: true, phone: '5135550107' }), []],
    [visited('junk', 5, { disposition: { objection: 'out_of_area' }, tcpaConsent: true, phone: '5135550108' }), []],
    [visited('won', 5, { stage: 'job_created', tcpaConsent: true, phone: '5135550109' }), []],
    [visited('unsub', 5, { email: 'zz_qa3@example.com', unsubscribed: true }), []],
  ];
  let agree = true;
  fixtures.forEach(([l, e]) => {
    const c = C.recapEligible(l, e, NOW), s = S.eligibility(l, e, NOW).ok;
    if (c !== s || C.recapChannel(l) !== S.channelOf(l)) { agree = false; console.log('    mismatch on', l.id, c, s, C.recapChannel(l), S.channelOf(l)); }
  });
  ok('client recapEligible / recapChannel agree with the server on every fixture', agree);
  const el = (id) => fixtures.find((f) => f[0].id === id);
  ok('offered after a visit with nothing sold', S.eligibility(...el('txt'), NOW).ok && S.eligibility(...el('eml'), NOW).ok);
  ok('not offered: no visit, visit over 90 days, accepted estimate, DNC, junk loss, won', ['novisit', 'old', 'acc', 'dnc', 'junk', 'won'].every((id) => !S.eligibility(...el(id), NOW).ok));
  ok('channel: written consent → text; email only → email; a phone with no consent → none', S.channelOf(el('txt')[0]) === 'text' && S.channelOf(el('eml')[0]) === 'email' && S.channelOf(el('nochan')[0]) === 'none');
  ok('declined texting falls to email; unsubscribed email → none', S.channelOf(el('declined')[0]) === 'email' && S.channelOf(el('unsub')[0]) === 'none');
  const d = C.build(fixtures.map((f) => f[0]), fixtures.flatMap((f) => f[1]), NOW);
  ok('the "Visits with no yes yet" list holds the recent, eligible, reachable visits only (declined texting but has email: in)', ids(d.recent) === 'declined,eml,txt', ids(d.recent));
  ok('its rows offer Draft recap on the right channel', d.recent.every((r) => r.canRecap) && d.recent.find((r) => r.leadId === 'eml').recapChannel === 'email');
  const rh = C.build([visited('r1', 45, { tcpaConsent: true, phone: '5135550110' }), lead('r2', { lastSharedAt: ago(45), tcpaConsent: true, phone: '5135550111' })], [], NOW).rehash;
  ok('a Rehash row offers the recap only when a visit happened', rh.find((r) => r.leadId === 'r1').canRecap === true && rh.find((r) => r.leadId === 'r2').canRecap === false);
  ok('the four rule lists match between client and server', JSON.stringify(C.VISIT_HELD_STAGES) === JSON.stringify(S.VISIT_HELD_STAGES) && JSON.stringify(C.WON_STAGES) === JSON.stringify(S.WON_STAGES) && C.RECAP_TEMPLATE === S.TEMPLATE_KEY && C.FLAG === S.FLAG);
}

console.log('5. the recap\'s words');
const BANNED = /\b(inspections?|assessments?|matching|licensed)\b/i;
{
  Object.keys(S.LINES).forEach((k) => ok('fixed line ' + k + ': no banned word', !PD.FORBIDDEN_IN_TEMPLATE.test(S.LINES[k]) && !BANNED.test(S.LINES[k])));
  ok('positive control: the scans can fail', PD.FORBIDDEN_IN_TEMPLATE.test('a free roof check') && BANNED.test('our inspection'));
  const names = ['Acme Roofing'];
  const l = visited('w1', 6, { firstName: 'Maria', tcpaConsent: true, phone: '5135550120', lastSharedAt: ago(5) });
  const e = [est('w1', { roofType: 'Architectural', sq: 24, prices: { good: 9800, better: 11200, best: 13900 }, rows: [{ desc: 'Seamless gutters 5in', total: 900 }],
    tierName: 'Insurance claim special: FREE $500 off <script>', grandTotal: 11200 })];
  const t = S.buildRecap(l, e, names, 'text');
  ok('text: first name and company', /^Hi Maria, this is Acme Roofing\./.test(t.body), t.body);
  ok('text: what was looked at, from the fixed trade words', /look at your roof and gutters\./.test(t.body), t.body);
  ok('text: the options shown, by fixed tier name', /We went over three options with you: Good, Better and Best\./.test(t.body), t.body);
  ok('text: ends on exactly one question', /What would you like to do next\?$/.test(t.body) && (t.body.match(/\?/g) || []).length === 1);
  ok('text: no price, no digits, no dollar sign', !/[$\d]/.test(t.body));
  ok('text: none of the estimate\'s free text gets in (claim, FREE, $, markup)', !/claim|free|script|</i.test(t.body) && !PD.FORBIDDEN_IN_TEMPLATE.test(t.body) && !BANNED.test(t.body));
  const notShared = S.buildRecap(visited('w2', 6, { firstName: 'Maria' }), [est('w2', { roofType: 'x', prices: { good: 1, better: 2 } })], names, 'text');
  ok('options are left out until an estimate was shared with them', !/options?/.test(notShared.body) && /look at your roof\./.test(notShared.body), notShared.body);
  const bare = S.buildRecap(visited('w3', 6, {}), [], names, 'text');
  ok('nothing known about the scope: a plain thank-you, still one question', /^Hi ZZQA, this is Acme Roofing\. Thanks for having us out\. What would you like to do next\?$/.test(bare.body), bare.body);
  const m = S.buildRecap(l, e, names, 'email');
  ok('email: a subject naming the visit and the company', m.subject === 'Your roof visit with Acme Roofing', m.subject);
  ok('email: greeting, the same facts, one question, signed with the company', /^Hi Maria,\n\nThanks for having us out to look at your roof and gutters\. We went over three options with you: Good, Better and Best\.\n\nWhat would you like to do next\? Just reply to this email\.\n\nAcme Roofing$/.test(m.body), JSON.stringify(m.body));
  ok('email: no price and no banned words', !/[$\d]/.test(m.body + m.subject) && !PD.FORBIDDEN_IN_TEMPLATE.test(m.body) && !BANNED.test(m.body + m.subject));
  ok('no channel → a refusal, not a draft', S.buildRecap(l, e, names, 'none').code === 'no_channel');
  ok('no company name → a refusal', S.buildRecap(l, e, [], 'text').code === 'no_company_name');
  ok('the owner-only reason says it is a draft to edit and send yourself', /Edit it, then send it yourself/.test(S.REASON));
}

// ── 6. the callable (firebase stubbed, so it runs without functions/ deps) ──
let DB;
function fakeDb() {
  const docs = new Map();
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => docs.get(p) });
  const mk = (p) => ({ id: p.split('/').pop(), path: p, get: async () => snap(p), set: async (v) => { docs.set(p, Object.assign({}, v)); },
    create: async (v) => { if (docs.has(p)) { const e = new Error('6 ALREADY_EXISTS'); e.code = 6; throw e; } docs.set(p, Object.assign({}, v)); } });
  const coll = (name) => {
    const filters = [];
    const q = {
      doc: (id) => mk(name + '/' + id),
      where: (f, op, v) => { filters.push([f, v]); return q; },
      limit: () => q,
      get: async () => ({ docs: [...docs.keys()].filter((k) => k.indexOf(name + '/') === 0 && k.split('/').length === 2)
        .filter((k) => filters.every(([f, v]) => (docs.get(k) || {})[f] === v)).map((k) => snap(k)) }),
    };
    return q;
  };
  return { docs, doc: mk, collection: coll };
}
class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'firebase-admin/firestore') return { getFirestore: () => DB, FieldValue: { serverTimestamp: () => ({ toMillis: () => Date.now() }) } };
  if (request === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: false, customClaims: {} }) }) };
  if (request === 'firebase-functions/v2/https') return { onCall: (o, fn) => ({ run: fn }), HttpsError };
  if (request === 'firebase-functions/v2') return { logger: { info() {}, warn() {}, error() {} } };
  if (/upstash-ratelimit$/.test(request)) return { enforceRateLimit: async () => ({ count: 1 }) };
  return origLoad.apply(this, arguments);
};
const M = require(path.join(ROOT, 'functions/pixel-draft.js'));
Module._load = origLoad;
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const OTHER = 'zzqaOtherCo0000000000000001';
const call = async (uid, data) => { try { return { r: await M.fileLeadTextDraft.run({ auth: { uid, token: {} }, data, rawRequest: {} }) }; } catch (e) { return { err: e }; } };
const inbox = () => [...DB.docs.keys()].filter((k) => /^agent_inbox\//.test(k)).map((k) => DB.docs.get(k));
function seed(co, flags, extra) {
  DB = fakeDb();
  DB.docs.set('companyProfile/' + co, { brand: { name: 'Acme Roofing' } });
  DB.docs.set('leads/t1', { userId: co, companyId: co, firstName: 'Maria', phone: '(513) 555-0147', tcpaConsent: true, stage: 'estimate_sent_cash', appointmentHeldAt: Date.now() - 4 * DAY, lastSharedAt: Date.now() - 3 * DAY });
  DB.docs.set('leads/e1', { userId: co, companyId: co, firstName: 'Ana', email: 'zz_qa@example.com', stage: 'inspected', appointmentHeldAt: Date.now() - 4 * DAY });
  DB.docs.set('leads/n1', { userId: co, companyId: co, firstName: 'Bo', phone: '5135550150', stage: 'inspected', appointmentHeldAt: Date.now() - 4 * DAY });
  DB.docs.set('leads/a1', { userId: co, companyId: co, firstName: 'Cy', phone: '5135550151', tcpaConsent: true, stage: 'negotiating', appointmentHeldAt: Date.now() - 4 * DAY });
  DB.docs.set('leads/v1', { userId: co, companyId: co, firstName: 'Di', phone: '5135550152', tcpaConsent: true, stage: 'contacted' });
  DB.docs.set('estimates/x1', { leadId: 't1', companyId: co, userId: co, roofType: 'Architectural', sq: 20, prices: { good: 9000, better: 10000, best: 12000 }, createdAt: Date.now() - 3 * DAY });
  DB.docs.set('estimates/x2', { leadId: 'a1', companyId: co, userId: co, status: 'accepted', acceptedTier: 'best' });
  // another company's estimate on the same lead id: never read
  DB.docs.set('estimates/x3', { leadId: 'e1', companyId: 'someoneElse', userId: 'someoneElse', status: 'accepted', rows: [{ desc: 'siding' }] });
  Object.keys(flags || {}).forEach((k) => DB.docs.set('feature_flags/' + k, flags[k]));
  Object.keys(extra || {}).forEach((k) => DB.docs.set(k, extra[k]));
}

(async () => {
  console.log('6. the callable');
  for (const [label, flags] of [['no flag docs', {}], ['flag false', { _default: { rehashRecap: false } }], ['followUpBoard on is not enough', { _default: { followUpBoard: true, nearJobsList: true } }], ['per-user false beats default true', { _default: { rehashRecap: true }, [NBD]: { rehashRecap: false } }]]) {
    seed(NBD, flags);
    const x = await call(NBD, { leadId: 't1', template: 'recap_after_visit' });
    ok(label + ': not_allowed (feature_off), nothing filed', x.r && x.r.status === 'not_allowed' && x.r.code === 'feature_off' && inbox().length === 0, JSON.stringify(x.r || (x.err && x.err.message)));
  }
  seed(NBD, { _default: { rehashRecap: true } });
  const t = await call(NBD, { leadId: 't1', template: 'recap_after_visit' });
  const it = inbox()[0] || {};
  ok('flag on, written consent: files exactly one pending draft_text', t.r && t.r.status === 'filed' && inbox().length === 1 && it.kind === 'draft_text' && it.status === 'pending', JSON.stringify(t.r || (t.err && t.err.message)));
  ok('...with the recap words, the STOP line, and the template key', /^Hi Maria, this is Acme Roofing\. Thanks for having us out to look at your roof\. We went over three options with you: Good, Better and Best\. What would you like to do next\?\nReply STOP to opt out\.$/.test(it.text) && it.pixelTemplate === 'recap_after_visit', JSON.stringify(it.text));
  ok('...and it is never a send (no sms_log, no email_log, message says nothing was sent)', ![...DB.docs.keys()].some((k) => /^(sms_log|email_log|mail)\//.test(k)) && /Nothing was sent/.test(t.r.message));
  const again = await call(NBD, { leadId: 't1', template: 'recap_after_visit' });
  ok('a second tap the same day files nothing new (already_filed)', again.r && again.r.status === 'already_filed' && inbox().length === 1);

  const e = await call(NBD, { leadId: 'e1', template: 'recap_after_visit' });
  const em = inbox().find((x) => x.leadId === 'e1') || {};
  ok('no texting consent, email on file: one pending draft_email', e.r && e.r.status === 'filed' && em.kind === 'draft_email' && em.status === 'pending' && /^Your visit with Acme Roofing$/.test(em.title), JSON.stringify(e.r || (e.err && e.err.message)) + ' ' + em.title);
  ok('...another company\'s estimate on that lead is never read (no siding, not blocked as accepted)', !/siding/.test(em.text || ''));
  ok('...NBD\'s email draft names the info@ sending address', em.fromAddress === 'info@nobigdealwithjoedeal.com');

  const n = await call(NBD, { leadId: 'n1', template: 'recap_after_visit' });
  ok('a phone with no consent and no email: not drafted, says to call', n.r && n.r.status === 'not_allowed' && /Call them/.test(n.r.message) && !inbox().some((x) => x.leadId === 'n1'));
  const a = await call(NBD, { leadId: 'a1', template: 'recap_after_visit' });
  ok('an accepted estimate: not eligible, nothing filed', a.r && a.r.status === 'not_allowed' && a.r.code === 'not_eligible' && !inbox().some((x) => x.leadId === 'a1'));
  const v = await call(NBD, { leadId: 'v1', template: 'recap_after_visit' });
  ok('no visit recorded: not eligible', v.r && v.r.code === 'not_eligible');

  seed(NBD, { _default: { rehashRecap: true } }, { 'sms_opt_outs/5135550147': { phone: '5135550147' } });
  const stop = await call(NBD, { leadId: 't1', template: 'recap_after_visit' });
  ok('on the STOP register: refused, nothing filed', stop.r && stop.r.status === 'not_allowed' && stop.r.code === 'cannot_text' && inbox().length === 0, JSON.stringify(stop.r || (stop.err && stop.err.message)));

  seed(OTHER, { _default: { rehashRecap: true } });
  const o = await call(OTHER, { leadId: 'e1', template: 'recap_after_visit' });
  const oi = inbox()[0] || {};
  ok('another company: signed with its own name, no NBD sending address', o.r && o.r.status === 'filed' && /Acme Roofing$/.test(oi.text) && oi.fromAddress === null, JSON.stringify(o.r || (o.err && o.err.message)));
  ok('unknown keys are still refused', (await call(NBD, { leadId: 't1', template: 'recap_free_text' })).err.code === 'invalid-argument');

  console.log('7. the DOM module and wiring');
  const SRC = read('docs/pro/js/unsold-rehash.js');
  function boot(flagOnVal) {
    const handlers = {};
    const calls = [];
    const document = { readyState: 'complete', addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); } };
    const win = {
      document, _userClaims: { role: 'owner' }, _user: { uid: 'co1' },
      NBDFlags: { enabled: (n) => n === 'rehashRecap' && flagOnVal },
      _leads: [visited('d1', 5, { tcpaConsent: true, phone: '5135550160' }), visited('d2', 50, { source: 'Thumbtack' })],
      _estimates: [est('d2', { grandTotal: 8000 })],
      NBDEstimateFollowups: { callable: async (name, data) => { calls.push({ name, data }); return { status: 'filed', message: 'Recap draft filed.' }; } },
    };
    // Firestore write spies: the module must never write (no lead source change, no stamps).
    ['updateDoc', 'setDoc', 'addDoc', 'deleteDoc'].forEach((n) => { win[n] = async () => { calls.push({ name: n }); }; });
    win.window = win;
    const ctx = vm.createContext(win);
    vm.runInContext(read('docs/pro/js/unsold-rehash-logic.js'), ctx);
    vm.runInContext(SRC, ctx);
    return { win, handlers, calls };
  }
  const off = boot(false);
  ok('flag off: html() is empty and open() does nothing', off.win.NBDUnsoldRehash.html() === '' && (await off.win.NBDUnsoldRehash.open(() => {})) === false);
  const on = boot(true);
  const h = on.win.NBDUnsoldRehash.html();
  ok('flag on: both sections render, with the Rehash count and sources', /Visits with no yes yet/.test(h) && /Rehash: unsold, 30 to 90 days/.test(h) && /Rehash 1/.test(h) && /Thumbtack 1/.test(h));
  ok('the estimate total shows as internal; no cost or margin', /\$8,000 <span class="fub-proj">estimate, internal<\/span>/.test(h) && !/cost|margin/i.test(h));
  ok('Draft recap is offered on the recent visit', /data-urh-act="recap" data-urh-id="d1"/.test(h));
  const btn = { getAttribute: (a) => (a === 'data-urh-act' ? 'recap' : a === 'data-urh-id' ? 'd1' : null) };
  on.handlers.click[0]({ target: { closest: () => btn }, preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  const before = JSON.stringify(on.win._leads);
  ok('Draft recap sends exactly a lead id and the template key to fileLeadTextDraft, and writes nothing else', on.calls.length === 1 && on.calls[0].name === 'fileLeadTextDraft' && Object.keys(on.calls[0].data).sort().join() === 'leadId,template' && on.calls[0].data.template === 'recap_after_visit');
  ok('the leads in memory are untouched (the stored source is never changed)', JSON.stringify(on.win._leads) === before);
  ok('after filing, the row says a draft is waiting instead of offering another', /Draft waiting in your Agent inbox/.test(on.win.NBDUnsoldRehash.html()));

  const both = [read('docs/pro/js/unsold-rehash.js'), read('docs/pro/js/unsold-rehash-logic.js')].map(strip).join('\n');
  ok('strict CSP: no inline handler attributes or script tags in the new files', !/\son[a-z]+\s*=\s*["']|<script/i.test(both));
  ok('nothing in the client sends: no sms:, mailto:, sendSms or email sink', !/sms:|mailto:|sendSms|sendEmail|sendMessage/.test(both));
  ok('customer-facing banned words never appear in the client copy', !BANNED.test(both.replace(/inspectionDate/g, '')));
  const dfWin = { addEventListener() {}, ScriptLoader: { bundles: {}, loadBundle() {} } };
  dfWin.window = dfWin;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/dark-features.js'), 'utf8'), vm.createContext(dfWin));
  const DFX = dfWin.NBDDarkFeatures;
  ok('loaded lazily: its own ScriptLoader bundle under the rehashRecap flag', DFX.flags.rehashRecap === 'rehashrecap' && JSON.stringify(DFX.bundles.rehashrecap) === JSON.stringify(['js/unsold-rehash-logic.js?v=1', 'js/unsold-rehash.js?v=1']));
  ok('...and not a boot tag on the dashboard', !/unsold-rehash/.test(read('docs/pro/dashboard.html')));
  ok('the Follow-up board asks for the sections (html / open / close)', /NBDUnsoldRehash/.test(read('docs/pro/js/follow-up-board.js')));
  const man = JSON.parse(read('tests/ci-manifest.json'));
  ok('this suite is in the node bucket', Array.isArray(man.node) && man.node.indexOf('unsold-rehash-recap-2026-12-17.test.js') !== -1);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

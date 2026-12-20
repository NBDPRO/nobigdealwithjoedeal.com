/**
 * care-plan-archived-name-street-2026-12-20.test.js: a Roof Care Plan MEMBER whose
 * customer card was archived, signing up again with a NEW email AND a NEW phone.
 *
 * The hole (open question 2 of the 2026-12-17 dedup note, left in the 2026-12-16
 * sweep note): the sign-up looks the customer up by email, then phone, then the
 * shared duplicate check. An archived card never matches the shared check (Joe,
 * 2026-12-16: an archived customer's new web request makes a FRESH card), and with
 * a new email and a new phone the first two find nothing, so the member got a
 * second pending plan and a second Stripe Checkout session.
 *
 * Joe, 2026-12-20: "Yes, also match name and street." As the LAST fallback only,
 * the sign-up is looked up by full name + street among this company's cards
 * (archived ones included). Exactly one match, and it must be an ARCHIVED card
 * that holds an active or past-due membership: the member lands on that plan
 * (409 already_member), nothing is written, the card stays archived. Two or more
 * name + street cards, a name-only match, another street, another company's card,
 * a card with no membership: no match, behaviour as before.
 *
 * Seeds are written the way production writes them: the original member signs up
 * through the real handleCheckout (so the card and the plan have the real shape),
 * the webhook's fields are added to the plan and the card's carePlan mirror, and a
 * manager archives the card with { archived, archivedAt, archivedBy }.
 *
 * Synthetic people only (555 numbers, example.test emails): the repo is public.
 *
 * Run: node tests/care-plan-archived-name-street-2026-12-20.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const OWNER = 'owner-test-uid-0001';
const OTHER = 'other-company-uid-0002';
process.env.NBD_OWNER_UID = OWNER;

const ROOT = path.join(__dirname, '..');
const C = require('../functions/care-plan-logic');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const show = (x) => JSON.stringify(x);

// ─── a small in-memory Firestore that logs every query ───────────────────────
function makeDb() {
  const store = new Map();
  const queries = [];
  const hooks = { fail: null };
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  let autoN = 0;
  const err = (code, msg) => Object.assign(new Error(msg), { code });
  function ref(p) {
    return {
      path: p, id: p.split('/').pop(),
      async get() { const d = store.get(p); return { exists: d !== undefined, id: p.split('/').pop(), data: () => clone(d), ref: ref(p) }; },
      async set(d, o) { store.set(p, o && o.merge ? Object.assign({}, store.get(p) || {}, clone(d)) : clone(d)); },
      async update(d) { if (!store.has(p)) throw err(5, 'NOT_FOUND ' + p); store.set(p, Object.assign({}, store.get(p), clone(d))); },
      async create(d) { if (store.has(p)) throw err(6, '6 ALREADY_EXISTS ' + p); store.set(p, clone(d)); },
      collection(c) { return col(p + '/' + c); },
    };
  }
  function query(c, filters, fields, max) {
    return {
      where(f, op, v) { if (op !== '==') throw new Error('fake db: only =='); return query(c, filters.concat([[f, v]]), fields, max); },
      select(...f) { return query(c, filters, f, max); },
      limit(n) { return query(c, filters, fields, n); },
      async get() {
        queries.push({ col: c, filters: filters.map((f) => f.slice()), max: max || 0 });
        if (hooks.fail && hooks.fail(c, filters)) throw new Error('forced query failure');
        const docs = [];
        for (const [k, v] of store) {
          if (!k.startsWith(c + '/') || k.split('/').length !== c.split('/').length + 1) continue;
          if (!filters.every(([f, val]) => v[f] === val)) continue;
          const row = fields ? Object.fromEntries(fields.filter((f) => f in v).map((f) => [f, v[f]])) : v;
          if (max && docs.length >= max) break;
          docs.push({ id: k.split('/').pop(), data: () => clone(row) });
        }
        return { docs, empty: !docs.length, size: docs.length };
      },
    };
  }
  function col(c) {
    return Object.assign(query(c, [], null), {
      doc: (id) => ref(c + '/' + (id || ('auto' + (++autoN)))),
      async add(d) { const id = 'auto' + (++autoN); store.set(c + '/' + id, clone(d)); return { id }; },
    });
  }
  return {
    store, queries, hooks, collection: col,
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, d) => r.update(d), set: (r, d, o) => r.set(d, o), create: (r, d) => r.create(d) }),
  };
}

let CURRENT_DB = null;
const stubs = {
  'firebase-functions/v2/firestore': { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn, onDocumentWritten: (o, fn) => fn },
  'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
  'firebase-admin/firestore': { getFirestore: () => CURRENT_DB, FieldValue: { serverTimestamp: () => 'SERVER_TS', arrayUnion: (...a) => ({ arrayUnion: a }) } },
};
function requireStubbed(rel) {
  const orig = Module._load;
  Module._load = function (r) { if (stubs[r]) return stubs[r]; return orig.apply(this, arguments); };
  try { return require(path.join(ROOT, 'functions', rel)); } finally { Module._load = orig; }
}

const stripeFake = () => {
  const s = { sessions: [] };
  s.products = { create: async () => ({ id: 'prod_test' }) };
  s.checkout = { sessions: { create: async (p) => { s.sessions.push(p); return { id: 'cs_test_' + s.sessions.length, url: 'https://checkout.stripe.test/cs_' + s.sessions.length }; } } };
  return s;
};

const keys = (db, re) => [...db.store.keys()].filter((k) => re.test(k)).sort();
const leadKeys = (db) => keys(db, /^leads\/[^/]+$/);
const planKeys = (db) => keys(db, /^careplans\/[^/]+$/);
const snap = (db, k) => show(db.store.get(k));

(async () => {
  const CP = requireStubbed('care-plan.js')._internal;

  // The member's first sign-up: the real handleCheckout over the fake. → { db, cardId, planId, stripe }
  const FIRST = { action: 'checkout', interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat.first@example.test', phone: '513 555 0101', address: '123 Russell St', zip: '45040' };
  async function member(opts) {
    const o = Object.assign({ status: 'active', archive: true }, opts || {});
    const db = makeDb();
    CURRENT_DB = db;
    const stripe = stripeFake();
    const r = await CP.handleCheckout(db, stripe, FIRST, 'live');
    const planKey = planKeys(db)[0];
    const planId = planKey.split('/')[1];
    const cardId = db.store.get(planKey).leadId;
    // What the Stripe webhook adds once the member pays (care-plan.js handleEvent).
    db.store.set(planKey, Object.assign({}, db.store.get(planKey), {
      status: o.status, stripeStatus: o.status === 'past_due' ? 'past_due' : 'active', stripeSubscriptionId: 'sub_test_' + planId, stripeCustomerId: 'cus_test_' + planId,
      currentPeriodEnd: '2027-12-20T00:00:00.000Z', cancelAtPeriodEnd: false, activatedAtMs: Date.UTC(2026, 9, 6), activatedAt: '2026-10-06T00:00:00.000Z',
      lastStripeEventId: 'evt_test_1', lastStripeEventType: 'invoice.paid',
    }));
    const card = db.store.get('leads/' + cardId);
    card.carePlan = C.leadMirror(planId, db.store.get(planKey));
    // A manager archives the card (crm-portal-bridge.js).
    if (o.archive) Object.assign(card, { archived: true, archivedAt: 'SERVER_TS', archivedBy: OWNER });
    db.store.set('leads/' + cardId, card);
    return { db, cardId, planId, first: r };
  }
  // The member signs up AGAIN: same name and street, a new email and a new phone.
  const again = (extra) => Object.assign({ action: 'checkout', interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat.new@example.test', phone: '859 555 0142', address: '123 Russell Street, Mason OH', zip: '45040' }, extra || {});
  const signUp = async (db, body) => { CURRENT_DB = db; const stripe = stripeFake(); const r = await CP.handleCheckout(db, stripe, body, 'live'); return { r, stripe }; };
  // An Add Lead style card (what a rep types in), for the "other cards" seeds.
  const addLeadCard = (extra) => Object.assign({ companyId: OWNER, userId: OWNER, firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101', phoneDigits: '5135550101', address: '123 Russell St, Mason, OH 45040', stage: 'new', notes: 'Old lead', createdAt: 1000 }, extra || {});

  // ─── 1. the pure rule ────────────────────────────────────────────────────
  console.log('\n1. the rule: same full name AND same street');
  {
    const probe = { firstName: 'Pat', lastName: 'Doe', address: '123 Russell Street, Mason OH', zip: '45040' };
    const card = (extra) => Object.assign({ firstName: 'Pat', lastName: 'Doe', address: '123 Russell St 45040' }, extra || {});
    const same = (c, p) => C.sameNameAndStreet(c, Object.assign({}, probe, p || {}));
    ok('the same person at the same house (St / Street, ZIP folded into the address) matches', same(card()) === true);
    ok('…case, punctuation and spacing do not matter', same(card({ firstName: 'PAT', lastName: 'doe', address: '123  russell st., mason, oh 45040' })) === true);
    ok('…a suffix one side leaves off still reads as the same street', same(card({ address: '123 Russell, Mason, OH' })) === true);
    ok('…a Jr / Sr after the last name is not a different name', same(card({ lastName: 'Doe Jr' })) === true);
    ok('another house number: no', same(card({ address: '125 Russell St 45040' })) === false);
    ok('another street name: no', same(card({ address: '123 Oak St 45040' })) === false);
    ok('a near spelling of the street is NOT folded in (fuzzy is not enough here)', same(card({ address: '123 Russel St 45040' })) === false);
    ok('a conflicting street suffix or direction: no', same(card({ address: '123 Russell Ct 45040' })) === false && same(card({ address: '123 N Russell St 45040' }), { address: '123 S Russell St' }) === false);
    ok('both ZIPs given and different: no', same(card({ address: '123 Russell St 45036' })) === false && same(card(), { zip: '45036' }) === false);
    ok('another first name (a spouse at the same house): no', same(card({ firstName: 'Sam' })) === false);
    ok('another last name: no', same(card({ lastName: 'Roe' })) === false);
    ok('a first name that only STARTS the same (Pat / Patrick): no', same(card({ firstName: 'Patrick' })) === false);
    ok('a name alone, with no street on the card: no', same(card({ address: '' })) === false && same(card({ address: undefined })) === false);
    ok('a name alone, with no house number on the request: no', same(card(), { address: 'Mason, OH', zip: '' }) === false);
    ok('no last name on the request (first name only): no', same(card(), { lastName: '' }) === false);
    ok('a last name that is only an initial on BOTH sides (D / D.): no', same(card({ lastName: 'D.' }), { lastName: 'D' }) === false && same(card({ lastName: 'D' }), { lastName: 'D' }) === false);
    ok('a street alone (no names anywhere): no', C.sameNameAndStreet({ address: '123 Russell St' }, { address: '123 Russell St' }) === false);
  }
  console.log('\n1b. the last-name lookup keys');
  {
    ok('as typed, lower, UPPER and Title case, each once', show(C.lastNameVariants('Doe')) === show(['Doe', 'doe', 'DOE']) && show(C.lastNameVariants('doe')) === show(['doe', 'DOE', 'Doe']), show([C.lastNameVariants('Doe'), C.lastNameVariants('doe')]));
    ok('a two-word name gets each word capitalised', C.lastNameVariants('van der berg').indexOf('Van Der Berg') !== -1);
    ok('blank or missing gives no keys (so no query is made)', C.lastNameVariants('').length === 0 && C.lastNameVariants('   ').length === 0 && C.lastNameVariants(undefined).length === 0);
  }

  // ─── 2. the scenario ─────────────────────────────────────────────────────
  console.log('\n2. the archived member signs up again with a new email AND a new phone');
  for (const status of ['active', 'past_due']) {
    const { db, cardId, planId } = await member({ status });
    const cardBefore = snap(db, 'leads/' + cardId), planBefore = snap(db, 'careplans/' + planId);
    ok('control: the setup is one archived card with one ' + status + ' plan', leadKeys(db).join() === 'leads/' + cardId && planKeys(db).join() === 'careplans/' + planId && db.store.get('leads/' + cardId).archived === true && db.store.get('careplans/' + planId).status === status, show([leadKeys(db), planKeys(db)]));
    const { r, stripe } = await signUp(db, again());
    ok(status + ' member, archived card, new email and phone: 409 already_member', r.status === 409 && r.body.error === 'already_member', show(r));
    ok('…no second plan, no Stripe session, no new card', planKeys(db).join() === 'careplans/' + planId && stripe.sessions.length === 0 && leadKeys(db).join() === 'leads/' + cardId, show([planKeys(db), stripe.sessions.length, leadKeys(db)]));
    ok('…the archived card is left exactly as it was (still archived, not touched)', snap(db, 'leads/' + cardId) === cardBefore && db.store.get('leads/' + cardId).archived === true);
    ok('…and the membership is left exactly as it was', snap(db, 'careplans/' + planId) === planBefore);
  }
  {
    // The way the name is typed on the old card does not matter (Add Lead types it any way).
    for (const [label, last, first] of [['UPPER', 'DOE', 'PAT'], ['lower', 'doe', 'pat']]) {
      const { db, cardId } = await member();
      const c = db.store.get('leads/' + cardId); c.lastName = last; c.firstName = first; db.store.set('leads/' + cardId, c);
      const { r, stripe } = await signUp(db, again());
      ok('the old card has the name in ' + label + ' case: still 409, nothing created', r.status === 409 && stripe.sessions.length === 0 && planKeys(db).length === 1 && leadKeys(db).length === 1, show(r));
    }
    const { db } = await member();
    const { r, stripe } = await signUp(db, again({ firstName: 'pat', lastName: 'DOE', address: '123 russell st mason' }));
    ok('the sign-up typed in other case: still 409', r.status === 409 && stripe.sessions.length === 0 && planKeys(db).length === 1, show(r));
  }
  {
    // The email OR phone path (the usual double sign-up) still works as before.
    const { db, cardId } = await member();
    const { r, stripe } = await signUp(db, again({ email: 'pat.first@example.test' }));
    ok('control: same email as the first sign-up: 409 (the existing repair, unchanged)', r.status === 409 && stripe.sessions.length === 0 && planKeys(db).length === 1 && leadKeys(db).join() === 'leads/' + cardId, show(r));
  }

  // ─── 3. the negatives: no match, behaviour as before ──────────────────────
  console.log('\n3. no match: the sign-up goes ahead on a FRESH card, as before (Joe, 2026-12-16)');
  const goesAhead = async (label, build, body, extraCheck) => {
    const m = await build();
    const cardBefore = snap(m.db, 'leads/' + m.cardId), planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, body);
    const fresh = planKeys(m.db).filter((k) => k !== 'careplans/' + m.planId);
    const plan = fresh.length === 1 ? m.db.store.get(fresh[0]) : {};
    ok(label + ': 200, one new pending plan, one Stripe session', r.status === 200 && !!r.body.url && stripe.sessions.length === 1 && fresh.length === 1 && plan.status === 'pending', show([r.status, stripe.sessions.length, fresh]));
    ok('…on a FRESH card made for this sign-up (the archived card gets no plan)', fresh.length === 1 && plan.leadId === 'careplans__' + fresh[0].split('/')[1] && m.db.store.has('leads/' + plan.leadId) && plan.leadId !== m.cardId, show([plan.leadId, leadKeys(m.db)]));
    ok('…the archived card and its membership are left alone', snap(m.db, 'leads/' + m.cardId) === cardBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
    if (extraCheck) extraCheck(m, r, fresh);
    return m;
  };
  await goesAhead('a different street', () => member(), again({ address: '9 Oak Ave, Mason OH' }), (m, r, fresh) => {
    ok('…so there are exactly two cards now: the archived one and the new one', leadKeys(m.db).length === 2, show(leadKeys(m.db)));
  });
  await goesAhead('the same street, another house number', () => member(), again({ address: '125 Russell Street, Mason OH' }));
  await goesAhead('the same name and street but another ZIP', () => member(), again({ zip: '45036' }));
  await goesAhead('the same street, another first name (a spouse)', () => member(), again({ firstName: 'Sam' }));
  await goesAhead('the same street, a first name only (no last name)', () => member(), again({ lastName: '' }));
  await goesAhead('the same name, an address with no house number (name only)', () => member(), again({ address: 'Mason, OH', zip: '' }));
  await goesAhead('the same name, a card with no address on it', async () => {
    const m = await member();
    const c = m.db.store.get('leads/' + m.cardId); c.address = ''; m.db.store.set('leads/' + m.cardId, c);
    return m;
  }, again());

  // Not a member: the Round-6 fresh card for an archived customer stays as it is.
  for (const [label, status] of [['a canceled', 'cancelled'], ['an unpaid (pending)', 'pending'], ['an expired', 'expired']]) {
    await goesAhead('an archived card with ' + label + ' plan', () => member({ status }), again());
  }
  await goesAhead('an archived card with no plan at all', async () => {
    const db = makeDb(); db.store.set('leads/arch1', addLeadCard({ archived: true, archivedAt: 'SERVER_TS', archivedBy: OWNER }));
    return { db, cardId: 'arch1', planId: 'none' };
  }, again());
  await goesAhead('a DELETED archived card with an active plan', async () => {
    const m = await member(); const c = m.db.store.get('leads/' + m.cardId); c.deleted = true; m.db.store.set('leads/' + m.cardId, c); return m;
  }, again());
  await goesAhead('a merged-away archived card with an active plan', async () => {
    const m = await member(); const c = m.db.store.get('leads/' + m.cardId); c.mergedInto = 'keeper1'; m.db.store.set('leads/' + m.cardId, c); return m;
  }, again());

  console.log('\n3b. no match: two or more cards, another company, a live card');
  await goesAhead('two cards with the same name and street (the other one archived too)', async () => {
    const m = await member();
    m.db.store.set('leads/arch2', addLeadCard({ archived: true, archivedAt: 'SERVER_TS', archivedBy: OWNER, phone: '(859) 555-0177', phoneDigits: '8595550177', createdAt: 2000 }));
    return m;
  }, again());
  {
    // A live card at the same name and street beside the archived member. The shared duplicate
    // check (which ignores the archived card) attaches the sign-up to the live card, exactly as
    // before this change: the name + street fallback is only for a sign-up nothing else matched.
    const m = await member();
    m.db.store.set('leads/live1', addLeadCard({ createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    const cardBefore = snap(m.db, 'leads/' + m.cardId), planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, again());
    const fresh = planKeys(m.db).filter((k) => k !== 'careplans/' + m.planId);
    ok('a LIVE card at the same name and street beside the archived member: no match (two cards), the sign-up goes to the live card as before', r.status === 200 && stripe.sessions.length === 1 && fresh.length === 1 && m.db.store.get(fresh[0]).leadId === 'live1' && leadKeys(m.db).length === 2, show([r.status, fresh.map((k) => m.db.store.get(k).leadId), leadKeys(m.db)]));
    ok('…and the archived card and its membership are left alone', snap(m.db, 'leads/' + m.cardId) === cardBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
  }
  {
    // Another company's card with the identical name and street. The plan seed is adversarial (a
    // plan of OUR company pointing at their card cannot exist in production): only the companyId
    // filter on the query keeps their card out.
    const db = makeDb();
    db.store.set('leads/theirs1', addLeadCard({ companyId: OTHER, userId: OTHER, archived: true, archivedAt: 'SERVER_TS', archivedBy: OTHER }));
    db.store.set('careplans/cpX', { companyId: OWNER, leadId: 'theirs1', status: 'active', memberName: 'Pat Doe' });
    const { r, stripe } = await signUp(db, again());
    const fresh = planKeys(db).filter((k) => k !== 'careplans/cpX');
    ok('another company\'s archived card with the identical name and street (and a plan pointing at it): never matched', r.status === 200 && stripe.sessions.length === 1 && fresh.length === 1 && db.store.get(fresh[0]).leadId !== 'theirs1', show([r.status, fresh.map((k) => db.store.get(k).leadId)]));
    ok('…their card is left alone', db.store.get('leads/theirs1').archived === true && db.store.get('leads/theirs1').notes === 'Old lead');
  }
  {
    // The same company's archived member AND another company's identical card: still exactly one match.
    const m = await member();
    m.db.store.set('leads/theirs1', addLeadCard({ companyId: OTHER, userId: OTHER, archived: true }));
    const { r, stripe } = await signUp(m.db, again());
    ok('our archived member plus another company\'s identical card: their card is not a second candidate (one match, 409)', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(r));
  }

  {
    // The fallback is for an ARCHIVED member only. If the shared check fails (it fails open to
    // "create"), a LIVE member card at the same name and street is not handed back by it: that
    // path is exactly what it was before this change.
    const m = await member({ archive: false });
    m.db.hooks.fail = (c, filters) => c === 'leads' && filters.some(([f]) => f === 'userId');   // loadTenantLeads
    const { r, stripe } = await signUp(m.db, again());
    ok('the shared check failing with a LIVE member card on file: the fallback does not take over (archived members only)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }

  // ─── 4. bounded and scoped queries ────────────────────────────────────────
  console.log('\n4. the lookup is scoped to the company and bounded');
  {
    const m = await member();
    m.db.queries.length = 0;
    await signUp(m.db, again());
    const byName = m.db.queries.filter((q) => q.col === 'leads' && q.filters.some(([f]) => f === 'lastName'));
    ok('the name lookup ran (one query per spelling of the last name)', byName.length >= 1 && byName.length <= 4, show(byName.length));
    ok('every name query carries companyId == the company, and a limit', byName.length > 0 && byName.every((q) => q.filters.some(([f, v]) => f === 'companyId' && v === OWNER) && q.max > 0 && q.max <= 100), show(byName));
    ok('it is the LAST fallback: the email and phone lookups ran first', m.db.queries.findIndex((q) => q.filters.some(([f]) => f === 'email')) < m.db.queries.findIndex((q) => q.filters.some(([f]) => f === 'lastName')));
  }
  {
    // A sign-up the email lookup already answers never reaches the name lookup.
    const m = await member({ archive: false });
    m.db.queries.length = 0;
    const { r } = await signUp(m.db, again({ email: 'pat.first@example.test' }));
    ok('an ordinary repeat (same email, live card): 409 and the name lookup never ran', r.status === 409 && !m.db.queries.some((q) => q.filters.some(([f]) => f === 'lastName')), show(r));
  }
  {
    // Too many cards share the last name for a bounded query to be sure: no match.
    const LIM = CP.NAME_STREET_LIMIT;
    ok('the limit is a small number', Number.isInteger(LIM) && LIM >= 10 && LIM <= 100, show(LIM));
    const fill = async (n) => {
      const m = await member();
      for (let i = 0; i < n; i++) m.db.store.set('leads/fill' + i, addLeadCard({ firstName: 'Kim' + i, phone: '', phoneDigits: '', address: (900 + i) + ' Elm Ct, Lebanon, OH 45036', createdAt: 3000 + i }));
      return m;
    };
    let m = await fill(LIM - 2);   // the member + LIM-2 others = LIM-1 cards with this last name: under the limit
    let o = await signUp(m.db, again());
    ok('LIM-1 cards share the last name (under the limit): the member is still found', o.r.status === 409 && o.stripe.sessions.length === 0, show(o.r));
    m = await fill(LIM - 1);       // LIM cards: the query is cut off at the limit
    o = await signUp(m.db, again());
    ok('LIM cards share the last name (the query hits its limit): not sure, so no match, a fresh card as before', o.r.status === 200 && o.stripe.sessions.length === 1, show(o.r));
  }
  {
    // A failed name lookup never blocks a sign-up (the shared check fails open the same way).
    const m = await member();
    m.db.hooks.fail = (c, filters) => c === 'leads' && filters.some(([f]) => f === 'lastName');
    const { r, stripe } = await signUp(m.db, again());
    ok('the name lookup throws: the sign-up still goes ahead on a fresh card (fail open, as the shared check does)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }

  // ─── 5. the ordinary path, unchanged ──────────────────────────────────────
  console.log('\n5. the ordinary path (no archived card) is unchanged');
  {
    const db = makeDb();
    const { r, stripe } = await signUp(db, again());
    ok('a brand-new customer: a fresh card and a pending plan', r.status === 200 && stripe.sessions.length === 1 && leadKeys(db).length === 1 && planKeys(db).length === 1, show(r));
  }
  {
    const db = makeDb();
    db.store.set('leads/live1', addLeadCard({ email: 'pat.new@example.test' }));
    const { r, stripe } = await signUp(db, again());
    const plan = db.store.get(planKeys(db)[0]) || {};
    ok('a live card found by email: the sign-up lands on it (no second card)', r.status === 200 && stripe.sessions.length === 1 && leadKeys(db).join() === 'leads/live1' && plan.leadId === 'live1', show([r.status, leadKeys(db), plan.leadId]));
  }
  {
    const m = await member({ archive: false });
    const { r, stripe } = await signUp(m.db, again());
    ok('a live (not archived) member card, new email and phone: the shared check attaches by name and street, 409 as before', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 1, show(r));
  }
  {
    // The archived card is hit again later by the usual route: nothing about it changed.
    const m = await member();
    const { r } = await signUp(m.db, again({ email: 'pat.first@example.test', phone: '513 555 0101' }));
    ok('control: email and phone of the archived member (the existing repair): 409', r.status === 409);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

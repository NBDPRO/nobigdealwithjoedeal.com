/**
 * care-plan-archived-name-street-2026-12-20.test.js: a Roof Care Plan MEMBER who
 * signs up AGAIN with a NEW email AND a NEW phone, when their customer card is
 * archived, merged away, or has a second card beside it.
 *
 * The hole (open question 2 of the 2026-12-17 dedup note, left in the 2026-12-16
 * sweep note): the sign-up looks the customer up by email, then phone, then the
 * shared duplicate check. An archived card never matches the shared check (Joe,
 * 2026-12-16: an archived customer's new web request makes a FRESH card), and with
 * a new email and a new phone the first two find nothing, so the member got a
 * second pending plan and a second Stripe Checkout session.
 *
 * Joe, 2026-12-20: "Yes, also match name and street", and a returning member should
 * land on their EXISTING plan, not a second pending one. The sign-up is looked up
 * by full name + street among the cards the shared check already loaded for this
 * company (archived ones included, no per-name query or limit); the shared
 * normalizers (nameOf, parseStreet, streetMatch, zipOf, placeOf) do the matching;
 * and the candidates are settled by the cards that hold an active or past-due plan:
 * a member card, whatever else sits beside it (a live fresh card from the 2026-12-16
 * rule, a spouse, an archived duplicate, a duplicate merged away with the server's
 * merge trail behind it), and the sign-up lands on it (409 already_member). Two or
 * more member cards (what the original bug left behind) answer the same, 409, not a
 * third plan. Zero member cards, a name-only match, another street, unit, direction,
 * suffix or city (a city is not compared when both ZIPs are equal), another
 * company's card: no match, behaviour as before. The only write is the decision-log
 * row (dedup_decisions, audit only); the card and the plan stay as they were.
 * Known limits, pinned on purpose (Joe has not been asked): a blank last name and a
 * first name that only STARTS the same (Pat / Patricia) are no match.
 *
 * Seeds are written the way production writes them: the original member signs up
 * through the real handleCheckout (so the card and the plan have the real shape),
 * the webhook's fields are added to the plan and the card's carePlan mirror, a
 * manager archives the card with { archived, archivedAt, archivedBy }, and a merge
 * trashes the duplicate with { deleted, mergedInto, ... } plus a customer_merges row.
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
// The company's whole-tenant read (loadTenantLeads): a query on leads filtered by companyId and nothing else.
const tenantScans = (db) => db.queries.filter((q) => q.col === 'leads' && q.filters.length === 1 && q.filters[0][0] === 'companyId').length;
const nameQueries = (db) => db.queries.filter((q) => q.col === 'leads' && q.filters.some(([f]) => f === 'lastName' || f === 'firstName')).length;

(async () => {
  const CP = requireStubbed('care-plan.js')._internal;

  // The member's first sign-up: the real handleCheckout over the fake. → { db, cardId, planId }
  // opts.first overrides what the member typed the first time (name, address, ZIP).
  const FIRST = { action: 'checkout', interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat.first@example.test', phone: '513 555 0101', address: '123 Russell St', zip: '45040' };
  async function member(opts) {
    const o = Object.assign({ status: 'active', archive: true, first: {} }, opts || {});
    const db = makeDb();
    CURRENT_DB = db;
    const stripe = stripeFake();
    await CP.handleCheckout(db, stripe, Object.assign({}, FIRST, o.first), 'live');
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
    return { db, cardId, planId };
  }
  // The member signs up AGAIN: same name and street, a new email and a new phone.
  const again = (extra) => Object.assign({ action: 'checkout', interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat.new@example.test', phone: '859 555 0142', address: '123 Russell Street, Mason OH', zip: '45040' }, extra || {});
  const signUp = async (db, body) => { CURRENT_DB = db; const stripe = stripeFake(); const r = await CP.handleCheckout(db, stripe, body, 'live'); return { r, stripe }; };
  // An Add Lead style card (what a rep types in), for the "other cards" seeds.
  const addLeadCard = (extra) => Object.assign({ companyId: OWNER, userId: OWNER, firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101', phoneDigits: '5135550101', address: '123 Russell St, Mason, OH 45040', stage: 'new', notes: 'Old lead', createdAt: 1000 }, extra || {});
  const archivedBy = { archived: true, archivedAt: 'SERVER_TS', archivedBy: OWNER };
  // What customer-merge.js writes: the duplicate is trashed with mergedInto, and the server's trail gets a row.
  const mergeAway = (db, dupId, keepId, trail) => {
    const dup = db.store.get('leads/' + dupId);
    Object.assign(dup, { deleted: true, deletedAt: 'SERVER_TS', mergedInto: keepId, mergedAt: 'SERVER_TS', mergedBy: 'rep-uid-0003', updatedAt: 'SERVER_TS' });
    db.store.set('leads/' + dupId, dup);
    if (trail !== false) db.store.set('customer_merges/m_' + dupId, Object.assign({ companyId: OWNER, keepId, dupId, by: 'rep-uid-0003', at: 'SERVER_TS', dupUserId: dup.userId || OWNER }, trail || {}));
  };

  // ─── 1. the pure rule ────────────────────────────────────────────────────
  console.log('\n1. the rule: same full name AND same street');
  {
    const probe = { firstName: 'Pat', lastName: 'Doe', address: '123 Russell Street, Mason OH', zip: '45040' };
    const card = (extra) => Object.assign({ firstName: 'Pat', lastName: 'Doe', address: '123 Russell St 45040' }, extra || {});
    const same = (c, p) => C.sameNameAndStreet(c, Object.assign({}, probe, p || {}));
    ok('the same person at the same house (St / Street, ZIP folded into the address) matches', same(card()) === true);
    ok('…case, punctuation and spacing do not matter', same(card({ firstName: 'PAT', lastName: 'doe', address: '123  russell st., mason, oh 45040' })) === true);
    ok('…a suffix one side leaves off still reads as the same street', same(card({ address: '123 Russell, Mason, OH' })) === true);
    ok('another house number: no', same(card({ address: '125 Russell St 45040' })) === false);
    ok('another street name: no', same(card({ address: '123 Oak St 45040' })) === false);
    ok('a near spelling of the street is NOT folded in (fuzzy is not enough here)', same(card({ address: '123 Russel St 45040' })) === false);
    ok('a conflicting street suffix or direction: no', same(card({ address: '123 Russell Ct 45040' })) === false && same(card({ address: '123 N Russell St 45040' }), { address: '123 S Russell St' }) === false);
    ok('both ZIPs given and different: no', same(card({ address: '123 Russell St 45036' })) === false && same(card(), { zip: '45036' }) === false);
    ok('another first name (a spouse at the same house): no', same(card({ firstName: 'Sam' })) === false);
    ok('another last name: no', same(card({ lastName: 'Roe' })) === false);
    ok('a first name that only STARTS the same (Pat / Patrick, Pat / Patricia): no (known limit, pinned; the shared rule would accept a 3+ letter prefix)', same(card({ firstName: 'Patrick' })) === false);
    ok('a name alone, with no street on the card: no', same(card({ address: '' })) === false && same(card({ address: undefined })) === false);
    ok('a name alone, with no house number on the request: no', same(card(), { address: 'Mason, OH', zip: '' }) === false);
    ok('no last name on the request (first name only): no', same(card(), { lastName: '' }) === false);
    ok('a last name that is only an initial on BOTH sides (D / D.): no', same(card({ lastName: 'D.' }), { lastName: 'D' }) === false && same(card({ lastName: 'D' }), { lastName: 'D' }) === false);
    ok('a street alone (no names anywhere): no', C.sameNameAndStreet({ address: '123 Russell St' }, { address: '123 Russell St' }) === false);
  }
  console.log('\n1b. the same house: unit, direction, suffix after the street, city');
  {
    const house = (cardAddr, probeAddr, cardExtra, probeExtra) => C.sameNameAndStreet(
      Object.assign({ firstName: 'Sam', lastName: 'Poe', address: cardAddr }, cardExtra || {}),
      Object.assign({ firstName: 'Sam', lastName: 'Poe', address: probeAddr }, probeExtra || {}));
    ok('another unit in one building (Apt 1 / Apt 2, #1 / #2, Unit B / Unit C): no',
      house('100 Main St Apt 1, Mason OH 45040', '100 Main St Apt 2') === false && house('100 Main St #1', '100 Main St #2') === false && house('12 Oak St Unit B', '12 Oak St Unit C') === false);
    ok('the same unit written two ways (Apt 2 / #2 / Unit 2): yes', house('100 Main St Apt 2', '100 Main St #2') === true && house('100 Main St Unit 2', '100 Main St Apt 2') === true);
    ok('a unit on only ONE side (left off, or added): yes, it is the same house', house('100 Main St Apt 2', '100 Main St') === true && house('100 Main St', '100 Main St Apt 2') === true);
    ok('a suffix word inside the street name: Fox Run Dr / Fox Run Ct, Deer Run Trail / Deer Run Dr, Oak Ridge Rd / Oak Ridge Ln: no',
      house('42 Fox Run Dr', '42 Fox Run Ct') === false && house('7 Deer Run Trail', '7 Deer Run Dr') === false && house('9 Oak Ridge Rd', '9 Oak Ridge Ln') === false);
    ok('…the same street with the suffix on one side only (Fox Run Dr / Fox Run): yes', house('42 Fox Run Dr', '42 Fox Run') === true && house('42 Fox Run', '42 Fox Run Dr') === true);
    ok('a direction after the street: Main St E / Main St W: no; Main St NE / Main St (one side only): yes', house('100 Main St E', '100 Main St W') === false && house('100 Main St NE', '100 Main St') === true);
    ok('a direction in front: N Main / S Main: no', house('100 N Main St', '100 S Main St') === false);
    ok('another city, no ZIP anywhere (Mason / Covington): no', house('123 Main St, Mason, OH', '123 Main St, Covington, KY') === false && house('123 Main St, Mason, OH', '123 Main St, Lebanon, OH') === false);
    ok('…the city kept in the card\'s own city and state fields counts the same', house('123 Main St', '123 Main St, Covington, KY', { city: 'Mason', state: 'OH' }) === false && house('123 Main St', '123 Main St, Mason, OH', { city: 'Mason', state: 'OH' }) === true);
    ok('…the same city (or a city on one side only): yes', house('123 Main St, Mason, OH', '123 Main St, Mason OH') === true && house('123 Main St', '123 Main St, Mason, OH') === true && house('123 Main St, Mason, OH 45040', '123 Main St') === true);
    ok('…the same city in another state: no', house('123 Main St, Mason, OH', '123 Main St, Mason, KY') === false);
    // A ZIP present AND equal on both sides is the better key: a township, a mailing city or a spelling of the town is the same house.
    ok('the same ZIP on BOTH sides settles the city (Loveland / Symmes Township, Cincinnati / Blue Ash): yes',
      house('123 Russell St, Loveland, OH 45140', '123 Russell St, Symmes Township, OH 45140') === true
      && house('123 Russell St, Cincinnati, OH 45242', '123 Russell St, Blue Ash, OH', {}, { zip: '45242' }) === true);
    ok('…a ZIP on only ONE side does not settle it (the city veto stands), nor does a different ZIP',
      house('123 Russell St, Loveland, OH 45140', '123 Russell St, Symmes Township, OH') === false
      && house('123 Russell St, Loveland, OH 45140', '123 Russell St, Symmes Township, OH 45242') === false);
    ok('…and the unit, the direction and the state are still compared when the ZIPs agree',
      house('100 Main St Apt 1, Mason OH 45040', '100 Main St Apt 2, Lebanon OH 45040') === false
      && house('100 Main St E, Mason OH 45040', '100 Main St W, Mason OH 45040') === false
      && house('123 Main St, Mason, OH 45040', '123 Main St, Mason, KY 45040') === false);
  }
  console.log('\n1c. the name, as the shared normalizers read it');
  {
    const nm = (a, b, first) => C.sameNameAndStreet({ firstName: first || 'Ann', lastName: a, address: '5 Oak St' }, { firstName: first || 'Ann', lastName: b, address: '5 Oak St' });
    const pairs = [['McDonald', 'Mcdonald'], ['MacArthur', 'Macarthur'], ['DeLuca', 'Deluca'], ['de la Cruz', 'De La Cruz'], ['Muñoz', 'Munoz'], ["O'Brien", 'OBrien'], ['Doe ', 'Doe'], ['DOE', 'doe'], ['Van  Dyke', 'Van Dyke']];
    pairs.forEach(([a, b]) => ok('last name "' + a + '" and "' + b + '" are the same name', nm(a, b) === true && nm(b, a) === true));
    ok('a Jr / Sr on ONE side is the normalizer\'s reading of one person (Doe / Doe Jr, Doe, Jr. / Doe)', nm('Doe', 'Doe Jr') === true && nm('Doe Jr', 'Doe') === true && nm('Doe, Jr.', 'Doe') === true && nm('Doe', 'Doe, Jr.') === true);
    ok('the same Jr / Sr on both sides: yes', nm('Doe Sr', 'Doe Sr') === true && nm('Doe Jr', 'Doe, Jr.') === true);
    ok('Sr at one house and Jr at the same house are two people: no (also II / III)', nm('Doe Sr', 'Doe Jr') === false && nm('Doe Jr', 'Doe Sr') === false && nm('Doe II', 'Doe III') === false);
    ok('known limit, pinned: a hyphen on one side and a space on the other (Smith-Jones / Smith Jones) is not read as one name', nm('Smith-Jones', 'Smith Jones') === false && nm('Smith Jones', 'Smith-Jones') === false);
    ok('a one-letter first name is not enough (J / J, J / J.)', nm('Poe', 'Poe', 'J') === false && C.sameNameAndStreet({ firstName: 'J', lastName: 'Poe', address: '5 Oak St' }, { firstName: 'J.', lastName: 'Poe', address: '5 Oak St' }) === false);
    ok('the two-letter first name still counts (Jo / Jo)', nm('Poe', 'Poe', 'Jo') === true);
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
    // The way the name is typed does not matter: the shared normalizers read both sides, with no query key to miss.
    const spelled = [['McDonald', 'Mcdonald'], ['MacArthur', 'Macarthur'], ['DeLuca', 'Deluca'], ['de la Cruz', 'De La Cruz'], ['Muñoz', 'Munoz'],
      ['Doe', 'Doe Jr'], ['Doe Jr', 'Doe'], ['Doe', 'Doe, Jr.'], ['DOE', 'doe']];
    for (const [cardLast, typed] of spelled) {
      const { db } = await member({ first: { lastName: cardLast } });
      const { r, stripe } = await signUp(db, again({ lastName: typed }));
      ok('card "' + cardLast + '", sign-up "' + typed + '": 409, nothing created', r.status === 409 && stripe.sessions.length === 0 && planKeys(db).length === 1 && leadKeys(db).length === 1, show(r));
    }
    for (const [label, last, first] of [['UPPER', 'DOE', 'PAT'], ['lower', 'doe', 'pat'], ['trailing-space', 'Doe ', 'Pat ']]) {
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
    // The town typed another way, the ZIP the same (a township, a mailing city): the same house.
    const m = await member({ first: { address: '123 Russell St, Loveland, OH', zip: '45140' } });
    const { r, stripe } = await signUp(m.db, again({ address: '123 Russell St, Symmes Township, OH', zip: '45140' }));
    ok('the archived member lives at "Loveland, OH 45140", the sign-up says "Symmes Township, OH" with the same ZIP: 409, nothing created', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 1, show(r));
    const g = await member({ first: { address: '123 Russell St, Loveland, OH', zip: '' } });
    const o2 = await signUp(g.db, again({ address: '123 Russell St, Symmes Township, OH', zip: '' }));
    ok('control: the same two towns with no ZIP on either side stay two properties (the city veto): a fresh card as before', o2.r.status === 200 && o2.stripe.sessions.length === 1, show(o2.r));
  }
  {
    // A common surname: the whole company is read, so nobody is crowded out by 45 other people with the name.
    const m = await member({ first: { firstName: 'John', lastName: 'Smith', address: '5 Oak St' } });
    for (let i = 0; i < 45; i++) m.db.store.set('leads/s' + i, addLeadCard({ firstName: 'Kim' + i, lastName: 'Smith', phone: '', phoneDigits: '', address: (900 + i) + ' Elm Ct, Lebanon, OH 45036', createdAt: 3000 + i }));
    const { r, stripe } = await signUp(m.db, again({ firstName: 'John', lastName: 'Smith', address: '5 Oak St' }));
    ok('an archived member "John Smith" among 45 other Smith cards: still found (409)', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(r));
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
    const knownPlans = planKeys(m.db);
    const { r, stripe } = await signUp(m.db, body);
    const fresh = planKeys(m.db).filter((k) => knownPlans.indexOf(k) === -1);
    const plan = fresh.length === 1 ? m.db.store.get(fresh[0]) : {};
    ok(label + ': 200, one new pending plan, one Stripe session', r.status === 200 && !!r.body.url && stripe.sessions.length === 1 && fresh.length === 1 && plan.status === 'pending', show([r.status, stripe.sessions.length, fresh]));
    ok('…on a FRESH card made for this sign-up (the archived card gets no plan)', fresh.length === 1 && plan.leadId === 'careplans__' + fresh[0].split('/')[1] && m.db.store.has('leads/' + plan.leadId) && plan.leadId !== m.cardId, show([plan.leadId, leadKeys(m.db)]));
    ok('…the archived card and its membership are left alone', snap(m.db, 'leads/' + m.cardId) === cardBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
    if (extraCheck) extraCheck(m, r, fresh);
    return m;
  };
  await goesAhead('a different street', () => member(), again({ address: '9 Oak Ave, Mason OH' }), (m) => {
    ok('…so there are exactly two cards now: the archived one and the new one', leadKeys(m.db).length === 2, show(leadKeys(m.db)));
  });
  await goesAhead('the same street, another house number', () => member(), again({ address: '125 Russell Street, Mason OH' }));
  await goesAhead('the same name and street but another ZIP', () => member(), again({ zip: '45036' }));
  await goesAhead('the same street, another first name (a spouse)', () => member(), again({ firstName: 'Sam' }));
  await goesAhead('the same street, a first name only (no last name; known limit, pinned)', () => member(), again({ lastName: '' }));
  await goesAhead('the same name, an address with no house number (name only)', () => member(), again({ address: 'Mason, OH', zip: '' }));
  await goesAhead('the same name, a card with no address on it', async () => {
    const m = await member();
    const c = m.db.store.get('leads/' + m.cardId); c.address = ''; m.db.store.set('leads/' + m.cardId, c);
    return m;
  }, again());

  console.log('\n3a. no match: a different property or person at a look-alike address');
  await goesAhead('another unit in the same building (Apt 1 / Apt 2)', () => member({ first: { firstName: 'John', lastName: 'Smith', address: '100 Main St Apt 1' } }), again({ firstName: 'John', lastName: 'Smith', address: '100 Main St Apt 2' }));
  await goesAhead('Fox Run Dr / Fox Run Ct', () => member({ first: { address: '42 Fox Run Dr', zip: '' } }), again({ address: '42 Fox Run Ct', zip: '' }));
  await goesAhead('Main St E / Main St W', () => member({ first: { address: '100 Main St E', zip: '' } }), again({ address: '100 Main St W', zip: '' }));
  await goesAhead('the same house number and street in another city, no ZIPs', () => member({ first: { address: '123 Main St, Mason, OH', zip: '' } }), again({ address: '123 Main St, Covington, KY', zip: '' }));
  await goesAhead('a one-letter first name (J / J.)', () => member({ first: { firstName: 'J' } }), again({ firstName: 'J.' }));
  await goesAhead('Sr at the card, Jr signing up at the same house', () => member({ first: { firstName: 'John', lastName: 'Smith Sr' } }), again({ firstName: 'John', lastName: 'Smith Jr' }));

  // Not a member: the Round-6 fresh card for an archived customer stays as it is.
  for (const [label, status] of [['a canceled', 'cancelled'], ['an unpaid (pending)', 'pending'], ['an expired', 'expired']]) {
    await goesAhead('an archived card with ' + label + ' plan', () => member({ status }), again());
  }
  await goesAhead('an archived card with no plan at all', async () => {
    const db = makeDb(); db.store.set('leads/arch1', addLeadCard(archivedBy));
    return { db, cardId: 'arch1', planId: 'none' };
  }, again());
  await goesAhead('a DELETED archived card with an active plan (trashed, not merged)', async () => {
    const m = await member(); const c = m.db.store.get('leads/' + m.cardId); c.deleted = true; m.db.store.set('leads/' + m.cardId, c); return m;
  }, again());
  await goesAhead('an archived card that only CLAIMS mergedInto (no server trail: a rep can write that field)', async () => {
    const m = await member(); const c = m.db.store.get('leads/' + m.cardId); c.mergedInto = 'keeper1'; m.db.store.set('leads/' + m.cardId, c); return m;
  }, again());
  await goesAhead('a deleted card claiming mergedInto with a trail row from ANOTHER company', async () => {
    const m = await member(); mergeAway(m.db, m.cardId, 'keeper1', { companyId: OTHER }); return m;
  }, again());
  await goesAhead('a deleted card claiming mergedInto where the trail names a DIFFERENT keeper', async () => {
    const m = await member(); mergeAway(m.db, m.cardId, 'keeper1', { keepId: 'someone-else' }); return m;
  }, again());

  // ─── 3b. several cards: settled by the one that holds the plan ─────────────
  console.log('\n3b. several cards at the same name and street: the one that holds a plan');
  {
    // G: an archived duplicate with no plan beside the archived member.
    const m = await member();
    m.db.store.set('leads/arch2', addLeadCard(Object.assign({ phone: '(859) 555-0177', phoneDigits: '8595550177', createdAt: 2000 }, archivedBy)));
    const dupBefore = snap(m.db, 'leads/arch2'), cardBefore = snap(m.db, 'leads/' + m.cardId), planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, again());
    ok('two archived cards with the name and street, only one holds the plan: 409 on that plan', r.status === 409 && r.body.error === 'already_member', show(r));
    ok('…no second plan, no Stripe session, no new card', stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 2, show([planKeys(m.db), leadKeys(m.db)]));
    ok('…both archived cards and the membership are left exactly as they were', snap(m.db, 'leads/arch2') === dupBefore && snap(m.db, 'leads/' + m.cardId) === cardBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
  }
  {
    // F: the state Round 6 creates: a live fresh card beside the archived member, found by the NEW email.
    const m = await member();
    m.db.store.set('leads/fresh1', addLeadCard({ email: 'pat.new@example.test', phone: '(859) 555-0142', phoneDigits: '8595550142', createdAt: 5000 }));
    const freshBefore = snap(m.db, 'leads/fresh1'), cardBefore = snap(m.db, 'leads/' + m.cardId), planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, again());
    ok('a live fresh card (the sign-up\'s own email) beside the archived member: 409 on the member\'s plan', r.status === 409 && r.body.error === 'already_member', show(r));
    ok('…no second plan on the live card, no Stripe session', stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 2, show([planKeys(m.db), leadKeys(m.db)]));
    ok('…the live card, the archived card and the membership are left exactly as they were', snap(m.db, 'leads/fresh1') === freshBefore && snap(m.db, 'leads/' + m.cardId) === cardBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
    const o2 = await signUp(m.db, again({ email: 'pat.third@example.test', phone: '513 555 0166' }));
    ok('…the same with a third email and phone (the shared check would have attached the live card): 409', o2.r.status === 409 && o2.stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(o2.r));
  }
  {
    // I: a spouse's live card with the same last name and street (the shared check attaches to it).
    const m = await member();
    m.db.store.set('leads/spouse', addLeadCard({ firstName: 'Sam', phone: '', phoneDigits: '', createdAt: 9000 }));
    const spouseBefore = snap(m.db, 'leads/spouse');
    const { r, stripe } = await signUp(m.db, again());
    ok('a spouse\'s live card (same last name and street, another first name) beside the archived member: 409, not a plan on the spouse', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(r));
    ok('…the spouse\'s card is left alone', snap(m.db, 'leads/spouse') === spouseBefore);
  }
  {
    // The live fresh card has its own PENDING plan (an earlier attempt): still not a member card.
    const m = await member();
    m.db.store.set('leads/fresh1', addLeadCard({ email: 'pat.new@example.test', createdAt: 5000 }));
    m.db.store.set('careplans/cpPend', { companyId: OWNER, leadId: 'fresh1', status: 'pending', memberEmail: 'pat.new@example.test', memberName: 'Pat Doe' });
    const { r, stripe } = await signUp(m.db, again());
    ok('the live fresh card already has a PENDING plan: the member plan still wins (409), the pending plan is not reused', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 2 && m.db.store.get('careplans/cpPend').status === 'pending', show(r));
  }
  await goesAhead('two archived cards with the name and street and NO plan on either (zero member cards)', async () => {
    const m = await member({ status: 'cancelled' });
    m.db.store.set('leads/arch2', addLeadCard(Object.assign({ phone: '(859) 555-0177', phoneDigits: '8595550177', createdAt: 2000 }, archivedBy)));
    return m;
  }, again());
  {
    // Two member cards at the name and street: what the original bug left behind (the second plan sat on a fresh card that was
    // then archived or merged into the original). Two plans are MORE evidence the person is a member, not less, and the answer
    // is the same whichever card is picked: 409, not a third plan and a third Checkout session.
    // The second plan is the first one's real shape (the signed-up record plus the webhook's fields), on another card.
    const withSecondPlan = async (cardId, cardExtra, planExtra) => {
      const m = await member();
      const plan = JSON.parse(JSON.stringify(m.db.store.get('careplans/' + m.planId)));
      m.db.store.set('leads/' + cardId, addLeadCard(Object.assign({ phone: '(859) 555-0177', phoneDigits: '8595550177', createdAt: 2000 }, cardExtra)));
      m.db.store.set('careplans/plan2_' + cardId, Object.assign(plan, { leadId: cardId, stripeSubscriptionId: 'sub_test_second' }, planExtra));
      return m;
    };
    const untouched = (m, o) => ['leads/' + m.cardId, 'leads/' + o.card, 'careplans/' + m.planId, 'careplans/' + o.plan].map((k) => snap(m.db, k)).join('|');
    for (const secondStatus of ['active', 'past_due']) {
      const m = await withSecondPlan('arch2', archivedBy, { status: secondStatus });
      const before = untouched(m, { card: 'arch2', plan: 'plan2_arch2' });
      const { r, stripe } = await signUp(m.db, again());
      ok('two archived cards at the name and street, each with a plan (the second ' + secondStatus + '): 409 already_member', r.status === 409 && r.body.error === 'already_member', show(r));
      ok('…no third plan, no Stripe session, no new card; both cards and both plans exactly as they were', stripe.sessions.length === 0 && planKeys(m.db).length === 2 && leadKeys(m.db).length === 2 && untouched(m, { card: 'arch2', plan: 'plan2_arch2' }) === before, show([planKeys(m.db), leadKeys(m.db), stripe.sessions.length]));
    }
    {
      // Joe merged the second plan's card into the archived original: it is trashed with mergedInto, the server's trail behind it.
      const m = await withSecondPlan('dup2', { deleted: true });
      mergeAway(m.db, 'dup2', m.cardId);
      const { r, stripe } = await signUp(m.db, again());
      ok('a merged-away duplicate (trail on file) holds the second plan beside the archived original: 409, no third plan', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 2, show(r));
    }
    {
      const m = await withSecondPlan('arch2', archivedBy);
      m.db.store.set('leads/arch3', addLeadCard(Object.assign({ phone: '(859) 555-0188', phoneDigits: '8595550188', createdAt: 2500 }, archivedBy)));
      m.db.store.set('careplans/plan3', Object.assign(JSON.parse(JSON.stringify(m.db.store.get('careplans/' + m.planId))), { leadId: 'arch3' }));
      const { r, stripe } = await signUp(m.db, again());
      ok('three archived member cards: 409, no fourth plan', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 3, show(r));
    }
    {
      // The cap still bounds the lookup: more cards than a family could be is "not sure", whatever the plans say.
      const CAP = CP.NAME_STREET_MAX_CARDS;
      const m = await withSecondPlan('arch2', archivedBy);
      for (let i = 0; i < CAP; i++) m.db.store.set('leads/dup' + i, addLeadCard(Object.assign({ phone: '', phoneDigits: '', createdAt: 3000 + i }, archivedBy)));
      const { r, stripe } = await signUp(m.db, again());
      ok('CAP+1 cards at the name and street, two of them members: still "not sure", a fresh card as before', r.status === 200 && stripe.sessions.length === 1, show(r.status));
    }
  }
  {
    // A live member card and an archived member card: the lookup hands one back (either answers the same), 409.
    const m = await member();
    m.db.store.set('leads/live1', addLeadCard({ createdAt: 5000 }));
    m.db.store.set('careplans/cpL', { companyId: OWNER, leadId: 'live1', status: 'active', memberName: 'Pat Doe' });
    const { r, stripe } = await signUp(m.db, again());
    ok('a live member card AND an archived member card (two): 409, no third plan', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 2, show(r));
  }
  {
    // Another company's card with the identical name and street. The plan seed is adversarial (a
    // plan of OUR company pointing at their card cannot exist in production): only the company scope
    // keeps their card out.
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
    m.db.store.set('careplans/cpY', { companyId: OTHER, leadId: 'theirs1', status: 'active', memberName: 'Pat Doe' });
    const { r, stripe } = await signUp(m.db, again());
    ok('our archived member plus another company\'s identical member card: theirs is not a second candidate (one match, 409)', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 2, show(r));
  }
  {
    // A card saved before companyId was stamped carries only the solo owner's userId: still this company's.
    const db = makeDb();
    db.store.set('leads/legacy1', addLeadCard(Object.assign({ companyId: undefined }, archivedBy)));
    const legacy = db.store.get('leads/legacy1'); delete legacy.companyId; db.store.set('leads/legacy1', legacy);
    db.store.set('careplans/cpZ', { companyId: OWNER, leadId: 'legacy1', status: 'active', memberName: 'Pat Doe' });
    const { r, stripe } = await signUp(db, again());
    ok('an archived member card from before companyId was stamped (userId only): found, 409', r.status === 409 && stripe.sessions.length === 0 && planKeys(db).length === 1, show(r));
  }
  {
    // Two LIVE cards for one person (a duplicate the shared check cannot choose between: it sends two strong
    // matches to review and makes a third card), one of them holds the plan: the sign-up lands on that plan.
    const m = await member({ archive: false });
    m.db.store.set('leads/live2', addLeadCard({ createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    const { r, stripe } = await signUp(m.db, again());
    ok('two LIVE duplicate cards at the name and street, one holds the plan: 409 on it (no third card, no second plan)', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 2, show([r.status, planKeys(m.db), leadKeys(m.db)]));
  }
  {
    // The company scope is checked on the candidates themselves, not only by the read: a card of another
    // company that slipped into the loaded list (and a plan of OURS pointing at it, which cannot exist in production) is skipped.
    const CMmod = require('../functions/customer-match');
    const realLoad = CMmod.loadTenantLeads;
    const db = makeDb();
    db.store.set('careplans/cpQ', { companyId: OWNER, leadId: 'theirs2', status: 'active', memberName: 'Pat Doe' });
    CMmod.loadTenantLeads = async (d, cid, o) => (await realLoad(d, cid, o)).concat([Object.assign({ id: 'theirs2' }, addLeadCard({ companyId: OTHER, userId: OTHER, archived: true }))]);
    let out;
    try { out = await signUp(db, again()); } finally { CMmod.loadTenantLeads = realLoad; }
    const fresh = planKeys(db).filter((k) => k !== 'careplans/cpQ');
    ok('a card of another company that slipped into the loaded list is never a candidate', out.r.status === 200 && out.stripe.sessions.length === 1 && fresh.length === 1 && db.store.get(fresh[0]).leadId !== 'theirs2', show(out.r));
  }
  {
    // The fallback now reaches a LIVE member card too, but only one the shared load returned: if that load fails
    // (it fails open to "create"), nothing is handed back, exactly as before this change.
    const m = await member({ archive: false });
    m.db.hooks.fail = (c, filters) => c === 'leads' && filters.some(([f]) => f === 'userId');   // loadTenantLeads
    const { r, stripe } = await signUp(m.db, again());
    ok('the company\'s cards cannot be read, with a LIVE member card on file: nothing is handed back, the sign-up goes ahead as before', r.status === 200 && stripe.sessions.length === 1, show(r));
  }

  // ─── 3c. a duplicate merged away: the server's trail is the proof ──────────
  console.log('\n3c. the member card was merged away as the duplicate (customer_merges is the proof)');
  {
    // Joe merges the archived original into the live fresh card: the original is trashed with mergedInto, the plan
    // stays on it (careplans is not repointed), the keeper has no plan.
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ email: 'pat.new@example.test', phone: '(859) 555-0142', phoneDigits: '8595550142', createdAt: 5000 }));
    mergeAway(m.db, m.cardId, 'keeper1');
    const keeperBefore = snap(m.db, 'leads/keeper1'), dupBefore = snap(m.db, 'leads/' + m.cardId), planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, again());
    ok('the member card was merged into a live card (trail row on file): 409 on the plan the merged card still holds', r.status === 409 && r.body.error === 'already_member', show(r));
    ok('…no second plan on the keeper, no Stripe session', stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(planKeys(m.db)));
    ok('…the keeper, the merged-away card and the plan are left exactly as they were', snap(m.db, 'leads/keeper1') === keeperBefore && snap(m.db, 'leads/' + m.cardId) === dupBefore && snap(m.db, 'careplans/' + m.planId) === planBefore);
    const o2 = await signUp(m.db, again({ email: 'pat.third@example.test', phone: '513 555 0166' }));
    ok('…with a third email and phone too (nothing finds the keeper by contact): 409', o2.r.status === 409 && o2.stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(o2.r));
  }
  {
    // The same merge with NO trail row: the field alone is a claim, so the keeper is the only live card and the sign-up attaches to it, as before.
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    mergeAway(m.db, m.cardId, 'keeper1', false);
    const { r, stripe } = await signUp(m.db, again());
    const fresh = planKeys(m.db).filter((k) => k !== 'careplans/' + m.planId);
    ok('mergedInto with NO trail row: not believed, the sign-up attaches to the live keeper exactly as before (200, plan on the keeper)', r.status === 200 && stripe.sessions.length === 1 && fresh.length === 1 && m.db.store.get(fresh[0]).leadId === 'keeper1', show([r.status, fresh.map((k) => m.db.store.get(k).leadId)]));
  }
  {
    // The trail cannot be read: fail closed (no match), the sign-up is not blocked.
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    mergeAway(m.db, m.cardId, 'keeper1');
    m.db.hooks.fail = (c) => c === 'customer_merges';
    const { r, stripe } = await signUp(m.db, again());
    ok('the merge trail cannot be read: the merged card is not believed, the sign-up goes ahead as before (200, never an error)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }

  // ─── 3d. the plan FOLLOWED the merge onto the card that was kept ───────────
  console.log('\n3d. the merge moved the plan onto the kept card (customer-merge.js, 2026-12-25), whose name and street are not the member\'s own');
  // What customer-merge.js does to the plan row of a merged-away card: it names the kept card now.
  const moveTo = (db, planId, fromId, toId) => { const p = db.store.get('careplans/' + planId); p.leadId = toId; p.mergedFromLeadId = fromId; db.store.set('careplans/' + planId, p); };
  {
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ firstName: 'Robert', lastName: 'Smith', address: '3 Pine Rd, Mason, OH 45040', email: 'bob@example.test', phone: '(859) 555-0199', phoneDigits: '8595550199', createdAt: 5000 }));
    mergeAway(m.db, m.cardId, 'keeper1');
    moveTo(m.db, m.planId, m.cardId, 'keeper1');
    const planBefore = snap(m.db, 'careplans/' + m.planId);
    const { r, stripe } = await signUp(m.db, again());
    ok('the plan sits on the kept card (other name, other street) and the member signs up as the merged-away card: 409, found through the trail', r.status === 409 && r.body.error === 'already_member', show(r));
    ok('…no second plan, no Stripe session, the plan untouched', stripe.sessions.length === 0 && planKeys(m.db).length === 1 && snap(m.db, 'careplans/' + m.planId) === planBefore, show(planKeys(m.db)));
  }
  {
    // A plan merged twice: card A into B, then B into C. The plan sits on C, and B is trashed too.
    const m = await member();
    m.db.store.set('leads/keeperB', addLeadCard({ firstName: 'Bob', lastName: 'Best', address: '6 Birch Ln, Mason, OH 45040', email: 'b@example.test', phone: '(859) 555-0188', phoneDigits: '8595550188', createdAt: 4000 }));
    m.db.store.set('leads/keeperC', addLeadCard({ firstName: 'Cora', lastName: 'Cole', address: '5 Birch Ln, Mason, OH 45040', email: 'c@example.test', phone: '(859) 555-0177', phoneDigits: '8595550177', createdAt: 5000 }));
    mergeAway(m.db, m.cardId, 'keeperB');
    mergeAway(m.db, 'keeperB', 'keeperC');
    moveTo(m.db, m.planId, 'keeperB', 'keeperC');
    const { r, stripe } = await signUp(m.db, again());
    ok('a plan merged twice (A into B into C) is found from A through two trail rows: 409', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1, show(r));
  }
  {
    // The field alone is a claim: no trail row, no belief.
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ firstName: 'Robert', lastName: 'Smith', address: '3 Pine Rd, Mason, OH 45040', createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    mergeAway(m.db, m.cardId, 'keeper1', false);
    moveTo(m.db, m.planId, m.cardId, 'keeper1');
    const { r, stripe } = await signUp(m.db, again());
    ok('mergedInto with NO trail row: the plan on the card it names is not believed, the sign-up goes ahead as before (200)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }
  {
    // A trail row that names ANOTHER card: it does not lead to the plan.
    const m = await member();
    m.db.store.set('leads/keeper1', addLeadCard({ firstName: 'Robert', lastName: 'Smith', address: '3 Pine Rd, Mason, OH 45040', createdAt: 5000, phone: '(859) 555-0199', phoneDigits: '8595550199' }));
    m.db.store.set('leads/elsewhere', addLeadCard({ firstName: 'Ed', lastName: 'Else', address: '9 Oak Ct, Mason, OH 45040', createdAt: 6000, phone: '(859) 555-0155', phoneDigits: '8595550155' }));
    mergeAway(m.db, m.cardId, 'elsewhere');
    moveTo(m.db, m.planId, m.cardId, 'keeper1');
    const { r, stripe } = await signUp(m.db, again());
    ok('the trail sends the merged card to a card that holds no plan: no member found, the sign-up goes ahead as before (200)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }

  // ─── 4. one read of the company, scoped and fail-open ──────────────────────
  console.log('\n4. the company\'s cards are read once, and a failed lookup never blocks a sign-up');
  {
    const m = await member();
    m.db.queries.length = 0;
    await signUp(m.db, again());
    ok('the company\'s cards were read ONCE (the shared duplicate check\'s own read; no second read for the name lookup)', tenantScans(m.db) === 1, show(tenantScans(m.db)));
    ok('there is no per-name query and no per-name limit (no query on a name field at all)', nameQueries(m.db) === 0, show(nameQueries(m.db)));
    ok('the email and phone lookups ran FIRST, then the company\'s cards', m.db.queries.findIndex((q) => q.filters.some(([f]) => f === 'email')) < m.db.queries.findIndex((q) => q.filters.length === 1 && q.filters[0][0] === 'companyId'));
    ok('every query on leads is scoped to the company', m.db.queries.filter((q) => q.col === 'leads').every((q) => q.filters.some(([f, v]) => (f === 'companyId' || f === 'userId') && v === OWNER)), show(m.db.queries.filter((q) => q.col === 'leads').map((q) => q.filters)));
  }
  {
    // No match at all: the shared duplicate check reuses the same read, so a brand-new customer is read once too.
    const db = makeDb();
    CURRENT_DB = db;
    await signUp(db, again());
    ok('a brand-new customer (nothing found): still ONE read of the company\'s cards, shared with the duplicate check', tenantScans(db) === 1, show(tenantScans(db)));
  }
  {
    // A live member found by the sign-up's own email answers itself: no read of the company.
    const m = await member({ archive: false });
    m.db.queries.length = 0;
    const { r } = await signUp(m.db, again({ email: 'pat.first@example.test' }));
    ok('an ordinary repeat (same email, live member card): 409 and the company\'s cards were not read', r.status === 409 && tenantScans(m.db) === 0, show([r.status, tenantScans(m.db)]));
  }
  {
    // The company's cards cannot be read: the shared check fails open (it retries the read itself), no match, no block.
    const m = await member();
    m.db.hooks.fail = (c, filters) => c === 'leads' && filters.some(([f]) => f === 'userId');
    const { r, stripe } = await signUp(m.db, again());
    ok('the company\'s cards cannot be read: the sign-up still goes ahead on a fresh card (fail open, as the shared check does)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }
  {
    // The plan lookup on a candidate throws: caught, no match, the sign-up goes ahead.
    const m = await member();
    m.db.hooks.fail = (c, filters) => c === 'careplans' && filters.some(([f, v]) => f === 'leadId' && v === m.cardId);
    const { r, stripe } = await signUp(m.db, again());
    ok('the plan lookup on the candidate card throws: no match, the sign-up goes ahead on a fresh card (fail open)', r.status === 200 && stripe.sessions.length === 1, show(r));
  }
  {
    // More cards than a family could be: not sure, so no match (bounds the plan lookups).
    const CAP = CP.NAME_STREET_MAX_CARDS;
    ok('the candidate cap is a small number', Number.isInteger(CAP) && CAP >= 5 && CAP <= 50, show(CAP));
    const crowd = async (n) => {
      const m = await member();
      for (let i = 0; i < n; i++) m.db.store.set('leads/dup' + i, addLeadCard(Object.assign({ phone: '', phoneDigits: '', createdAt: 3000 + i }, archivedBy)));
      return m;
    };
    let m = await crowd(CAP - 1);   // the member + CAP-1 more = CAP cards: at the cap, still decided
    let o = await signUp(m.db, again());
    ok('CAP cards share the name and street: the one holding the plan is still found', o.r.status === 409 && o.stripe.sessions.length === 0, show(o.r));
    m = await crowd(CAP);           // CAP+1 cards
    o = await signUp(m.db, again());
    ok('CAP+1 cards share the name and street: not sure, no match, a fresh card as before', o.r.status === 200 && o.stripe.sessions.length === 1, show(o.r));
  }

  // ─── 5. the ordinary path, unchanged ──────────────────────────────────────
  console.log('\n5. the ordinary path (no archived member) is unchanged');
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
    ok('a live card (no plan) found by email: the sign-up lands on it (no second card)', r.status === 200 && stripe.sessions.length === 1 && leadKeys(db).join() === 'leads/live1' && plan.leadId === 'live1', show([r.status, leadKeys(db), plan.leadId]));
  }
  {
    // The same person retrying their own pending sign-up reuses the pending plan, as before.
    const db = makeDb();
    CURRENT_DB = db;
    const a = await signUp(db, again());
    const planA = planKeys(db);
    const b = await signUp(db, again());
    ok('the same person retrying (same email): the one pending plan is reused, no second plan', a.r.status === 200 && b.r.status === 200 && planKeys(db).length === 1 && planKeys(db).join() === planA.join() && leadKeys(db).length === 1, show([planA, planKeys(db)]));
  }
  {
    const m = await member({ archive: false });
    const { r, stripe } = await signUp(m.db, again());
    ok('a live (not archived) member card, new email and phone: 409 as before', r.status === 409 && stripe.sessions.length === 0 && planKeys(m.db).length === 1 && leadKeys(m.db).length === 1, show(r));
  }
  {
    // The archived card is hit again later by the usual route: nothing about it changed.
    const m = await member();
    const { r } = await signUp(m.db, again({ email: 'pat.first@example.test', phone: '513 555 0101' }));
    ok('control: email and phone of the archived member (the existing repair): 409', r.status === 409);
  }

  // ─── 6. the decision log ──────────────────────────────────────────────────
  console.log('\n6. the decision log (dedup_decisions: audit only)');
  // The rows a sign-up wrote: the member's own first sign-up (member()) already logged a "create".
  const decisionRows = (db) => keys(db, /^dedup_decisions\/[^/]+$/).map((k) => db.store.get(k));
  const newRows = async (m, body) => { const n = decisionRows(m.db).length; const out = await signUp(m.db, body); return { r: out.r, rows: decisionRows(m.db).slice(n) }; };
  const PERSONAL = /Pat|Doe|Russell|555|example\.test|45040/;
  {
    // Before this lookup, the shared check attached a sign-up like this to the live member card and logged it.
    const m = await member({ archive: false });
    const { r, rows } = await newRows(m, again());
    ok('a LIVE member card found by name + street (new email and phone): 409 and ONE decision row, "attach" to that card', r.status === 409 && rows.length === 1 && rows[0].decision === 'attach' && rows[0].leadId === m.cardId, show([r.status, rows]));
    ok('…the row is this company\'s and says where it came from (source care-plan, the plan it was for)', rows.length === 1 && rows[0].companyId === OWNER && rows[0].source === 'care-plan' && /^careplans\/[A-Za-z0-9]+$/.test(rows[0].sourceRef), show(rows));
    ok('…and holds IDs and reason codes only: no name, phone, email, address or ZIP', rows.length === 1 && !PERSONAL.test(JSON.stringify(rows[0])), show(rows));
  }
  {
    const m = await member();
    const { r, rows } = await newRows(m, again());
    ok('an ARCHIVED member card found by name + street: 409 and ONE decision row, "attach" to that card', r.status === 409 && rows.length === 1 && rows[0].decision === 'attach' && rows[0].leadId === m.cardId, show([r.status, rows]));
  }
  {
    // No member card at the name and street: the shared check's own row only (one "create"), as before.
    const db = makeDb();
    await signUp(db, again());
    const rows = decisionRows(db);
    ok('a brand-new customer: still exactly the shared check\'s one row ("create")', rows.length === 1 && rows[0].decision === 'create', show(rows));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

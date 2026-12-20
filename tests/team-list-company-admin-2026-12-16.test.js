/**
 * tests/team-list-company-admin-2026-12-16.test.js
 *
 * listTeamMembers (functions/handlers/admin.js) is what the Team Manager page
 * calls to draw the roster. The page's own gate (admin-manager.js applyGate)
 * reveals the Team nav for every company_admin, and the sibling team callables
 * (createTeamMember, updateUserRole, deactivateUser, removeMember, ...) all go
 * through requireTeamAdmin, which lets a company_admin of the same company in
 * via teamAdminDecision. listTeamMembers had its own inline gate that knew only
 * the platform admin, a manager and companies/{id}.ownerId, so a second
 * company_admin, and the former owner after transferCompanyOwnership (who is
 * kept on as a company_admin), opened Team and got "Failed to load team: Owner,
 * manager, or admin required" while being allowed to change the team.
 *
 * This suite runs the REAL handlers/admin.js listTeamMembers.run (real
 * firebase-functions onCall, real _shared.js teamAdminDecision); only
 * firebase-admin (Firestore, Auth, Storage, App) is replaced by an in-memory
 * fake. The former-owner case runs the REAL transferCompanyOwnership first and
 * reads the claims it writes, so the claim shape is not guessed.
 *
 *   A. who is let in: owner, manager, platform admin, solo owner with no
 *      company doc (all unchanged) and a company_admin of the same company
 *      (the fix), including the former owner after a hand-off.
 *   B. who is still refused: a company_admin of ANOTHER company, a company_admin
 *      whose token does not name the company, a rep, a viewer, a manager asking
 *      for another company, and nobody signed in.
 *   C. the roster a company_admin gets is the roster an owner or manager gets:
 *      same rows, same fields, nothing extra.
 *   D. a DISABLED company_admin is refused. requireTeamAdmin does two things:
 *      teamAdminDecision, then assertCallerAccountEnabled (an ID token outlives
 *      the Auth disable by up to an hour, and a company_admin is admitted on
 *      that token's claims alone). The first version of this fix reused only
 *      the first half. Covers the second admin and the former owner, an enabled
 *      one still getting in, an unreadable Auth record failing closed, and pins
 *      the paths this fix does NOT change (owner, manager, platform admin).
 *
 * Invented data only. Run: node tests/team-list-company-admin-2026-12-16.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const FN = path.join(__dirname, '..', 'functions');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

// ── in-memory Firestore: just what listTeamMembers / transferCompanyOwnership use ──
function fakeDb(seed) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, Object.assign({}, v)]));
  let autoId = 0;
  const snap = (p) => {
    const has = store.has(p);
    return { id: p.split('/').pop(), exists: has, data: () => (has ? Object.assign({}, store.get(p)) : undefined) };
  };
  const ref = (p) => ({
    path: p,
    id: p.split('/').pop(),
    get: async () => snap(p),
    update: async (d) => { store.set(p, Object.assign({}, store.get(p), d)); },
    set: async (d, o) => { store.set(p, Object.assign({}, (o && o.merge) ? store.get(p) : {}, d)); },
    delete: async () => { store.delete(p); },
  });
  const inCollection = (c) => [...store.keys()].filter((p) => p.startsWith(c + '/') && p.split('/').length === c.split('/').length + 1);
  const db = {
    store,
    doc: ref,
    collection: (c) => {
      const filters = [];
      const q = {
        where(f, op, v) { filters.push([f, v]); return q; },
        async get() {
          const docs = inCollection(c).filter((p) => filters.every(([f, v]) => store.get(p)[f] === v)).map((p) => {
            const s = snap(p); s.ref = ref(p); return s;
          });
          return { docs, size: docs.length, empty: !docs.length };
        },
        count() { return { get: async () => ({ data: () => ({ count: inCollection(c).filter((p) => filters.every(([f, v]) => store.get(p)[f] === v)).length }) }) }; },
        doc: (id) => ref(c + '/' + (id || ('auto' + (++autoId)))),
      };
      return q;
    },
    async runTransaction(fn) {
      const ops = [];
      const tx = {
        get: async (r) => r.get(),
        update(r, d) { ops.push(() => r.update(d)); return tx; },
        set(r, d, o) { ops.push(() => r.set(d, o)); return tx; },
        delete(r) { ops.push(() => r.delete()); return tx; },
      };
      const out = await fn(tx);
      for (const op of ops) await op();
      return out;
    },
  };
  return db;
}

function fakeAuth(users) {
  const err = (code) => Object.assign(new Error(code), { code });
  const rec = (uid) => Object.assign({ uid, disabled: false, metadata: { lastSignInTime: 'Mon, 14 Dec 2026 10:00:00 GMT', creationTime: 'Mon, 01 Jun 2026 10:00:00 GMT' } }, users[uid]);
  return {
    async getUser(uid) {
      if (!users[uid]) throw err('auth/user-not-found');
      if (users[uid].lookupFails) throw err('auth/internal-error');
      return rec(uid);
    },
    async getUserByEmail(email) {
      const uid = Object.keys(users).find((u) => users[u].email === email);
      if (!uid) throw err('auth/user-not-found');
      return rec(uid);
    },
    async setCustomUserClaims(uid, claims) { users[uid].customClaims = claims; },
  };
}

// ── company seed: co1 (owner ownerUid) and co2 (another tenant) ──
function seed() {
  return {
    'companies/co1': { ownerId: 'ownerUid', name: 'Acme Roofing Example' },
    'companies/co2': { ownerId: 'otherOwnerUid', name: 'Other Roofing Example' },
    'companies/co1/members/admin2@example.test': { uid: 'adminUid', email: 'admin2@example.test', role: 'company_admin', status: 'active' },
    'companies/co1/members/mgr@example.test': { uid: 'mgrUid', email: 'mgr@example.test', role: 'manager', status: 'active' },
    'companies/co1/members/rep@example.test': { uid: 'repUid', email: 'rep@example.test', role: 'sales_rep', status: 'active' },
    'companies/co1/members/view@example.test': { uid: 'viewUid', email: 'view@example.test', role: 'viewer', status: 'active' },
    'companies/co1/members/new@example.test': { email: 'new@example.test', role: 'sales_rep', status: 'invited' },
    'leads/L1': { userId: 'ownerUid', companyId: 'co1' },
    'leads/L2': { userId: 'repUid', companyId: 'co1' },
    'leads/L3': { userId: 'repUid', companyId: 'co1' },
  };
}
function seedUsers() {
  const u = (email, name, claims) => ({ email, displayName: name, customClaims: claims });
  return {
    ownerUid: u('owner@example.test', 'Owner Example', { companyId: 'co1' }),
    adminUid: u('admin2@example.test', 'Second Admin', { companyId: 'co1', role: 'company_admin' }),
    mgrUid: u('mgr@example.test', 'Mgr Example', { companyId: 'co1', role: 'manager' }),
    repUid: u('rep@example.test', 'Rep Example', { companyId: 'co1', role: 'sales_rep' }),
    viewUid: u('view@example.test', 'View Example', { companyId: 'co1', role: 'viewer' }),
    otherOwnerUid: u('other-owner@example.test', 'Other Owner', { companyId: 'co2' }),
    otherAdminUid: u('other-admin@example.test', 'Other Admin', { companyId: 'co2', role: 'company_admin' }),
    otherMgrUid: u('other-mgr@example.test', 'Other Mgr', { companyId: 'co2', role: 'manager' }),
    platformUid: u('platform@example.test', 'Platform Admin', { role: 'admin' }),
    soloUid: u('solo@example.test', 'Solo Owner', {}),
  };
}

// ── load the REAL handlers/admin.js with only firebase-admin replaced ──
const db = fakeDb(seed());
const users = seedUsers();
const auth = fakeAuth(users);
const STUBS = {
  'firebase-admin/firestore': {
    getFirestore: () => db,
    FieldValue: { serverTimestamp: () => '__ts__', increment: (n) => n, arrayUnion: (x) => x, delete: () => '__del__' },
    Timestamp: { now: () => ({ toMillis: () => Date.now() }), fromMillis: (m) => m, fromDate: (d) => d },
  },
  'firebase-admin/auth': { getAuth: () => auth },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({}) }) },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}] },
};
const realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return realLoad.apply(this, arguments);
};
const admin = require(path.join(FN, 'handlers', 'admin.js'));

const tokenOf = (uid) => Object.assign({ email: users[uid] && users[uid].email }, (users[uid] && users[uid].customClaims) || {});
async function call(fn, uid, data) {
  try {
    const out = await fn.run({ auth: uid ? { uid, token: tokenOf(uid) } : null, data: data || {}, rawRequest: {} });
    return { out, err: null };
  } catch (e) { return { out: null, err: e }; }
}
const listAs = (uid, data) => call(admin.listTeamMembers, uid, data);
const emails = (r) => (r.out ? r.out.members.map((m) => m.email).sort() : []);
const REFUSAL = 'Owner, manager, or admin required';

(async () => {
  // ═════════════════════════════════════════════════════════════════════
  console.log('A. who is let in');
  const asOwner = await listAs('ownerUid');
  const asManager = await listAs('mgrUid');
  const asAdmin = await listAs('adminUid');
  {
    ok('owner (uid == companies/co1.ownerId) gets the roster', !asOwner.err && asOwner.out.success === true && asOwner.out.companyId === 'co1', asOwner.err && asOwner.err.message);
    ok('manager of co1 gets the roster', !asManager.err && asManager.out.success === true, asManager.err && asManager.err.message);
    ok('a SECOND company_admin of co1 (not the owner) gets the roster', !asAdmin.err && asAdmin.out && asAdmin.out.success === true && asAdmin.out.companyId === 'co1', asAdmin.err && (asAdmin.err.code + ': ' + asAdmin.err.message));

    const asPlatform = await listAs('platformUid', { companyId: 'co1' });
    ok('platform admin can list any company (co1)', !asPlatform.err && asPlatform.out.companyId === 'co1', asPlatform.err && asPlatform.err.message);
    const asPlatform2 = await listAs('platformUid', { companyId: 'co2' });
    ok('...and co2', !asPlatform2.err && asPlatform2.out.companyId === 'co2', asPlatform2.err && asPlatform2.err.message);

    // A solo operator who never created a company doc: companies/{uid} is absent
    // and the workspace is their own uid, so they are treated as the owner.
    const asSolo = await listAs('soloUid');
    ok('solo owner with no company doc lists their own (empty) workspace', !asSolo.err && asSolo.out.companyId === 'soloUid' && asSolo.out.count === 1 && asSolo.out.members[0].isOwner === true, asSolo.err && asSolo.err.message);
  }

  // Former owner after the REAL transferCompanyOwnership: ownerId moves to the
  // new owner, the former owner stays on as company_admin (claims + roster row).
  // The company id is the former owner's uid (the legacy convention, and the
  // shape where the uid key used to mean "owner").
  {
    const seedHandoff = Object.assign(seed(), {
      'companies/ow1': { ownerId: 'ow1', name: 'Hand-off Roofing Example' },
      'companies/ow1/members/next@example.test': { uid: 'nextUid', email: 'next@example.test', role: 'company_admin', status: 'active' },
      'companies/ow1/members/rep2@example.test': { uid: 'rep2Uid', email: 'rep2@example.test', role: 'sales_rep', status: 'active' },
    });
    for (const [k, v] of Object.entries(seedHandoff)) db.store.set(k, v);
    users.ow1 = { email: 'former@example.test', displayName: 'Former Owner', customClaims: { companyId: 'ow1', role: 'company_admin' } };
    users.nextUid = { email: 'next@example.test', displayName: 'Next Owner', customClaims: { companyId: 'ow1', role: 'company_admin' } };
    users.rep2Uid = { email: 'rep2@example.test', displayName: 'Rep Two', customClaims: { companyId: 'ow1', role: 'sales_rep' } };

    const before = await listAs('ow1');
    ok('(before the hand-off) the owner of ow1 lists the roster', !before.err && before.out.members[0].isOwner === true && before.out.members[0].uid === 'ow1', before.err && before.err.message);

    const t = await call(admin.transferCompanyOwnership, 'ow1', { email: 'next@example.test', confirm: true });
    ok('transferCompanyOwnership (real handler) hands ow1 to the other admin',
      !t.err && t.out && t.out.ownerId === 'nextUid' && db.store.get('companies/ow1').ownerId === 'nextUid', t.err && (t.err.code + ': ' + t.err.message));
    ok('the former owner now holds claims { companyId: ow1, role: company_admin } and is not the owner',
      users.ow1.customClaims.companyId === 'ow1' && users.ow1.customClaims.role === 'company_admin' && db.store.get('companies/ow1').ownerId !== 'ow1');

    const former = await listAs('ow1');
    ok('the FORMER OWNER (now company_admin) still gets the Team roster', !former.err && former.out && former.out.companyId === 'ow1', former.err && (former.err.code + ': ' + former.err.message));
    ok('...it shows the new owner first, and the former owner as an ordinary admin row',
      !!former.out && former.out.members[0].uid === 'nextUid' && former.out.members[0].isOwner === true
      && former.out.members.some((m) => m.uid === 'ow1' && m.isOwner === false && m.role === 'company_admin'),
      former.out && JSON.stringify(former.out.members.map((m) => [m.uid, m.isOwner, m.role])));
    const newOwner = await listAs('nextUid');
    ok('(control) the new owner lists the same roster', !newOwner.err && JSON.stringify(newOwner.out.members) === JSON.stringify(former.out && former.out.members));
  }

  // ═════════════════════════════════════════════════════════════════════
  console.log('B. who is still refused');
  {
    const r = await listAs('otherAdminUid', { companyId: 'co1' });
    ok('a company_admin of ANOTHER company asking for co1 is refused', !!r.err && r.err.code === 'permission-denied' && r.err.message === 'Cannot view another company', r.err ? r.err.code + ': ' + r.err.message : 'got a roster');
    const r2 = await listAs('otherAdminUid');
    ok('that same admin lists their OWN company co2 (they are not co2\'s owner either)', !r2.err && r2.out.companyId === 'co2' && emails(r2).includes('other-owner@example.test'), r2.err && r2.err.message);
    ok('...and none of co1\'s people are in it', !!r2.out && !emails(r2).some((e) => /^(owner|admin2|mgr|rep|view|new)@/.test(e)), JSON.stringify(emails(r2)));
    const r3 = await listAs('otherOwnerUid');
    ok('(control) co2\'s owner lists co2', !r3.err && r3.out.companyId === 'co2', r3.err && r3.err.message);

    const m = await listAs('otherMgrUid', { companyId: 'co1' });
    ok('a manager of ANOTHER company asking for co1 is refused', !!m.err && m.err.code === 'permission-denied', m.err ? m.err.code : 'got a roster');

    // company_admin by role alone is not enough: the token must name the company.
    // This token has the role but no companyId claim, and the company it falls
    // back to (its own uid, co-keyed) belongs to someone else.
    db.store.set('companies/strayUid', { ownerId: 'someoneElse', name: 'Stray Roofing Example' });
    users.strayUid = { email: 'stray@example.test', displayName: 'Stray Admin', customClaims: { role: 'company_admin' } };
    const stray = await listAs('strayUid');
    ok('a company_admin token with NO companyId claim is refused on a company someone else owns', !!stray.err && stray.err.code === 'permission-denied' && stray.err.message === REFUSAL, stray.err ? stray.err.code + ': ' + stray.err.message : 'got a roster');

    const rep = await listAs('repUid');
    ok('a sales_rep is refused', !!rep.err && rep.err.code === 'permission-denied' && rep.err.message === REFUSAL, rep.err ? rep.err.code + ': ' + rep.err.message : 'got a roster');
    const vw = await listAs('viewUid');
    ok('a viewer is refused', !!vw.err && vw.err.code === 'permission-denied' && vw.err.message === REFUSAL, vw.err ? vw.err.code + ': ' + vw.err.message : 'got a roster');
    const repX = await listAs('repUid', { companyId: 'co2' });
    ok('a sales_rep asking for another company is refused', !!repX.err && repX.err.code === 'permission-denied');

    const anon = await listAs(null);
    ok('nobody signed in: unauthenticated', !!anon.err && anon.err.code === 'unauthenticated', anon.err && anon.err.code);
  }

  // ═════════════════════════════════════════════════════════════════════
  console.log('C. a company_admin sees what an owner or manager already sees');
  {
    const key = (r) => JSON.stringify(r.out && r.out.members);
    ok('company_admin roster is identical to the owner\'s (same rows, same fields, same order)', !asAdmin.err && key(asAdmin) === key(asOwner));
    ok('...and to the manager\'s', !asAdmin.err && key(asAdmin) === key(asManager));
    const FIELDS = ['uid', 'email', 'displayName', 'role', 'status', 'isOwner', 'disabled', 'lastSignInTime', 'creationTime', 'leadCount'].sort();
    const rows = asAdmin.out ? asAdmin.out.members : [];
    ok('every row carries only the roster fields, nothing else', rows.length > 0 && rows.every((m) => JSON.stringify(Object.keys(m).sort()) === JSON.stringify(FIELDS)), rows[0] && Object.keys(rows[0]).join(','));
    ok('the response envelope is unchanged (success, companyId, members, count)', !asAdmin.err && JSON.stringify(Object.keys(asAdmin.out).sort()) === JSON.stringify(['companyId', 'count', 'members', 'success']));
    ok('the roster still lists the owner, every member and the invitee, with lead counts',
      !asAdmin.err && JSON.stringify(emails(asAdmin)) === JSON.stringify(['admin2@example.test', 'mgr@example.test', 'new@example.test', 'owner@example.test', 'rep@example.test', 'view@example.test'])
      && asAdmin.out.members.find((m) => m.uid === 'repUid').leadCount === 2 && asAdmin.out.members[0].uid === 'ownerUid' && asAdmin.out.members[0].leadCount === 1,
      asAdmin.err ? asAdmin.err.message : JSON.stringify(emails(asAdmin)));
  }

  // ═════════════════════════════════════════════════════════════════════
  console.log('D. a disabled company_admin is refused (the Auth record decides, not the token)');
  {
    // Same token before and after: the claims in the ID token never change when
    // the Auth account is disabled, which is the whole point of the guard.
    const SUSPENDED = /suspended/;
    users.adminUid.disabled = true;
    const tokenWhileDisabled = JSON.stringify(tokenOf('adminUid'));
    const off = await listAs('adminUid');
    ok('a DISABLED company_admin of co1 (token still valid) is refused',
      !!off.err && off.err.code === 'permission-denied' && SUSPENDED.test(off.err.message), off.err ? off.err.code + ': ' + off.err.message : 'got a roster');
    ok('...and gets no roster at all', off.out === null);
    const offAsking = await listAs('adminUid', { companyId: 'co1' });
    ok('...also when it names its own company explicitly', !!offAsking.err && offAsking.err.code === 'permission-denied' && SUSPENDED.test(offAsking.err.message));

    users.adminUid.disabled = false;
    const on = await listAs('adminUid');
    ok('the SAME account re-enabled gets the roster again (same token claims)',
      !on.err && on.out.success === true && on.out.companyId === 'co1' && JSON.stringify(tokenOf('adminUid')) === tokenWhileDisabled, on.err && (on.err.code + ': ' + on.err.message));
    ok('...and it is the same roster as before it was disabled', !on.err && JSON.stringify(on.out.members) === JSON.stringify(asAdmin.out.members));

    // The former owner after the hand-off is a company_admin too.
    users.ow1.disabled = true;
    const formerOff = await listAs('ow1');
    ok('a DISABLED former owner (now company_admin of ow1) is refused',
      !!formerOff.err && formerOff.err.code === 'permission-denied' && SUSPENDED.test(formerOff.err.message), formerOff.err ? formerOff.err.code + ': ' + formerOff.err.message : 'got a roster');
    users.ow1.disabled = false;
    const formerOn = await listAs('ow1');
    ok('...and gets the roster once re-enabled', !formerOn.err && formerOn.out.companyId === 'ow1', formerOn.err && formerOn.err.message);

    // Fail closed: an account whose Auth record cannot be read is not an admin either.
    users.adminUid.lookupFails = true;
    const unreadable = await listAs('adminUid');
    ok('a company_admin whose Auth record cannot be read is refused (fail closed, unavailable)',
      !!unreadable.err && unreadable.err.code === 'unavailable' && unreadable.out === null, unreadable.err ? unreadable.err.code + ': ' + unreadable.err.message : 'got a roster');
    delete users.adminUid.lookupFails;

    // A caller who is not admitted at all still gets the original refusal and
    // never reaches the account check (nothing to leak about their account).
    users.repUid.disabled = true;
    const repOff = await listAs('repUid');
    ok('a disabled sales_rep still gets the ordinary refusal, not the suspended one',
      !!repOff.err && repOff.err.code === 'permission-denied' && repOff.err.message === REFUSAL, repOff.err ? repOff.err.message : 'got a roster');
    users.repUid.disabled = false;
    users.otherAdminUid.disabled = true;
    const otherOff = await listAs('otherAdminUid', { companyId: 'co1' });
    ok('a disabled company_admin of ANOTHER company asking for co1 still gets "Cannot view another company"',
      !!otherOff.err && otherOff.err.message === 'Cannot view another company', otherOff.err ? otherOff.err.message : 'got a roster');
    users.otherAdminUid.disabled = false;

    // PINS for what this fix leaves alone. These admitted callers pre-date the
    // company_admin change and have no account check in this callable; the notes
    // on the fix say why they were not widened. Flip these only in a PR that
    // decides to guard them (Jo's call), not as a side effect.
    users.ownerUid.disabled = true;
    const ownerOff = await listAs('ownerUid');
    ok('PIN (unchanged, pre-existing): a disabled OWNER still lists the roster', !ownerOff.err && ownerOff.out.companyId === 'co1', ownerOff.err && ownerOff.err.message);
    users.ownerUid.disabled = false;
    users.mgrUid.disabled = true;
    const mgrOff = await listAs('mgrUid');
    ok('PIN (unchanged, pre-existing): a disabled MANAGER still lists the roster', !mgrOff.err && mgrOff.out.companyId === 'co1', mgrOff.err && mgrOff.err.message);
    users.mgrUid.disabled = false;
    users.platformUid.disabled = true;
    const platOff = await listAs('platformUid', { companyId: 'co1' });
    ok('PIN (unchanged, pre-existing): a disabled PLATFORM admin still lists any company', !platOff.err && platOff.out.companyId === 'co1', platOff.err && platOff.err.message);
    users.platformUid.disabled = false;
  }

  Module._load = realLoad;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { Module._load = realLoad; console.error(e); process.exit(1); });

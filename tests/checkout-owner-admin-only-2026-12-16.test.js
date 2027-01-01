/**
 * tests/checkout-owner-admin-only-2026-12-16.test.js
 *
 * Joe's decision (2026-12-16): starting a plan checkout is for the company
 * OWNER, a company_admin and a platform admin only, the same people who may
 * open the billing portal. A sales rep or manager must not be able to buy the
 * company's plan with their own card (the webhook files the subscription under
 * the company, and a rep could not then manage or cancel it), and the Billing
 * tab must not show them an Upgrade button.
 *
 * Before this change createCheckoutSession refused only a viewer
 * (documentation/audit/VIEWER-CALLABLES-2026-09-25.md recorded that it and the
 * portal "admit any non-viewer member"; the portal alone was tightened on
 * 2026-10-06).
 *
 *   A. the REAL createCheckoutSession handler (firebase-admin, the Stripe SDK
 *      and the rate limiter stubbed, nothing else): viewer, sales_rep, manager
 *      and member get 403 with the portal's own refusal body and no Stripe call;
 *      the owner, a company_admin, a platform admin, a solo owner and a former
 *      owner kept on as company_admin still get a checkout URL; the existing
 *      409 live-subscription guard is unchanged.
 *   B. the REAL renderBillingTab, run per role in a vm: reps and managers get
 *      no Upgrade button and the "ask the owner" note; everyone else is as before.
 *      (2026-12-20: the rule moved to NBDAuth.canChangePlan, so the real nbd-auth.js
 *      is loaded here too, and a rep on a live subscription loses Change plan /
 *      Downgrade as well. The rest of that change is in
 *      tests/upgrade-prompts-owner-admin-only-2026-12-20.test.js.)
 *   C. deploy skew: an old client that still shows the button gets a readable
 *      message and a restored button (not a stuck spinner) from the new server's 403.
 *
 * Invented data only. Run: node tests/checkout-owner-admin-only-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { loadNbdAuth } = require('./lib/load-nbd-auth');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const ROOT = path.join(__dirname, '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);

// ── The stubbed world ───────────────────────────────────────────────────
let W = null;
function resetWorld(token, docs) { W = { token, docs: docs || {}, writes: [], stripeCalls: [] }; }

const logger = { info() {}, warn() {}, error() {}, debug() {}, log() {}, write() {} };
const httpsStub = {
  onCall: (o, h) => ({ __handler: typeof o === 'function' ? o : h }),
  onRequest: (o, h) => ({ __handler: typeof o === 'function' ? o : h }),
  HttpsError: class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } },
};
const secret = (n) => ({ name: n, value: () => (/PRICE/.test(n) ? 'price_' + n.toLowerCase() : 'sk_' + 'test_' + 'fakefakefake') });
const noopTrigger = () => ({ __trigger: true });

function snap(p) {
  const d = W.docs[p];
  return { exists: d != null, id: p.split('/').pop(), data: () => (d == null ? undefined : Object.assign({}, d)) };
}
function docRef(p) {
  return {
    path: p, id: p.split('/').pop(),
    get: async () => snap(p),
    set: async () => { W.writes.push('set:' + p); },
    update: async () => { W.writes.push('update:' + p); },
    delete: async () => { W.writes.push('delete:' + p); },
    collection: (n) => collRef(p + '/' + n),
  };
}
function collRef(name) {
  const q = {
    doc: (id) => docRef(name + '/' + id), where: () => q, limit: () => q, orderBy: () => q, select: () => q,
    get: async () => ({ empty: true, size: 0, docs: [], forEach() {} }),
    add: async () => { W.writes.push('add:' + name); return docRef(name + '/auto'); },
  };
  return q;
}
const DB = { doc: docRef, collection: collRef, batch: () => ({ set() {}, update() {}, commit: async () => { W.writes.push('batch'); } }) };
const FieldValue = { serverTimestamp: () => 'TS', increment: (n) => n, arrayUnion: (...a) => a, arrayRemove: (...a) => a, delete: () => null };
const Timestamp = { fromMillis: (m) => m, fromDate: (d) => d, now: () => 0 };

// The Stripe SDK: every call is recorded; checkout returns a made-up URL.
function StripeStub() {
  return {
    checkout: { sessions: { create: async (args) => { W.stripeCalls.push(args); return { id: 'cs_test_1', url: 'https://checkout.example.test/pay/cs_test_1' }; } } },
    billingPortal: { sessions: { create: async () => ({ url: 'https://portal.example.test/p/1' }) } },
  };
}

const PKG_STUBS = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': {
    defineSecret: secret, defineString: secret, defineInt: (n) => ({ name: n, value: () => 0 }), defineBoolean: (n) => ({ name: n, value: () => false }),
  },
  'firebase-functions/v2/firestore': { onDocumentCreated: noopTrigger, onDocumentWritten: noopTrigger, onDocumentUpdated: noopTrigger, onDocumentDeleted: noopTrigger },
  'firebase-functions/v2/scheduler': { onSchedule: noopTrigger },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp, FieldPath: { documentId: () => '__name__' } },
  'firebase-admin/auth': {
    getAuth: () => ({
      verifyIdToken: async () => { if (!W.token) throw new Error('no token'); return Object.assign({}, W.token); },
      getUser: async (uid) => ({ uid, customClaims: {} }),
      setCustomUserClaims: async () => { W.writes.push('claims'); },
    }),
  },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({}) }) },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  stripe: StripeStub,
};
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: {
    httpRateLimit: async () => true, enforceRateLimit: async () => ({ count: 1 }), clientIp: () => '203.0.113.9', hashKey: (k) => String(k),
    provider: 'firestore', _upstashConfigured: false,
  },
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException() {}, ensureInit() {}, installRejectionHook() {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load reports it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  return realLoad.apply(this, arguments);
};
global.fetch = async () => { throw new Error('stubbed fetch: nothing here may reach a network'); };

const STRIPE = require(fnPath('stripe.js'));
const SHARED = require(fnPath('shared.js'));
const checkoutHandler = STRIPE.createCheckoutSession.__handler;
const portalHandler = STRIPE.createCustomerPortalSession.__handler;

function mkRes() {
  const r = { statusCode: 200, body: undefined };
  r.set = () => r; r.setHeader = () => r;
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}
async function call(handler, token, docs, body) {
  resetWorld(token, docs);
  const res = mkRes();
  const req = {
    method: 'POST', headers: { authorization: 'Bearer t', origin: 'https://nobigdealwithjoedeal.com', 'content-type': 'application/json' },
    body: body || { plan: 'starter' }, ip: '203.0.113.9', query: {}, get: () => '',
  };
  await handler(req, res);
  return { status: res.statusCode, body: res.body, stripeCalls: W.stripeCalls.slice(), writes: W.writes.slice() };
}
const checkout = (token, docs, body) => call(checkoutHandler, token, docs, body);
const tok = (uid, extra) => Object.assign({ uid, email: uid + '@example.test', email_verified: true }, extra);

const OWNER_DOCS = { 'companies/co1': { ownerId: 'u-owner' } };
const NO_SUB = { 'subscriptions/co1': { status: 'none' } };
const withDocs = (...parts) => Object.assign({}, ...parts);
const REFUSAL = { status: 403, code: 'billing-owner-only', error: 'Only the company owner or an admin can manage billing' };
const refusedAsPortal = (r) => r.status === REFUSAL.status && r.body && r.body.code === REFUSAL.code && r.body.error === REFUSAL.error
  && r.stripeCalls.length === 0 && r.writes.length === 0;

(async () => {
  console.log('A. createCheckoutSession: who may start a company plan checkout');
  {
    const docs = withDocs(OWNER_DOCS, NO_SUB);

    const viewer = await checkout(tok('u-viewer', { role: 'viewer', companyId: 'co1' }), docs);
    ok('viewer: still refused as view-only, no Stripe call',
      viewer.status === 403 && viewer.body && viewer.body.code === 'view-only' && viewer.stripeCalls.length === 0, JSON.stringify(viewer));

    for (const role of ['sales_rep', 'manager', 'member']) {
      const r = await checkout(tok('u-' + role, { role, companyId: 'co1' }), docs);
      ok(role + ': refused with the portal\'s owner-or-admin message, no Stripe call, no write', refusedAsPortal(r), JSON.stringify(r));
    }

    const rep = await checkout(tok('u-rep', { role: 'sales_rep', companyId: 'co1' }), docs);
    const repPortal = await call(portalHandler, tok('u-rep', { role: 'sales_rep', companyId: 'co1' }), docs, {});
    ok('the refusal is the very same status and body the billing portal returns to that rep',
      rep.status === repPortal.status && JSON.stringify(rep.body) === JSON.stringify(repPortal.body), JSON.stringify([rep.body, repPortal.body]));

    const repLive = await checkout(tok('u-rep', { role: 'sales_rep', companyId: 'co1' }),
      withDocs(OWNER_DOCS, { 'subscriptions/co1': { status: 'active', stripeSubscriptionId: 'sub_1' } }));
    ok('a rep on a company with a live subscription gets the owner-or-admin refusal, not the 409', repLive.status === 403, JSON.stringify(repLive));

    const admin = await checkout(tok('u-admin2', { role: 'company_admin', companyId: 'co1' }), docs);
    ok('company_admin buying on the owner\'s behalf (not the ownerId): checkout URL, filed under the company',
      admin.status === 200 && !!(admin.body && admin.body.url) && admin.stripeCalls.length === 1
      && admin.stripeCalls[0].client_reference_id === 'co1' && admin.stripeCalls[0].metadata.companyId === 'co1', JSON.stringify(admin));

    const owner = await checkout(tok('u-owner', { role: 'company_admin', companyId: 'co1' }), docs);
    ok('the company owner (ownerId matches): checkout URL', owner.status === 200 && !!(owner.body && owner.body.url), JSON.stringify(owner));

    const ownerNoRole = await checkout(tok('u-owner', { companyId: 'co1' }), docs);
    ok('the owner named by companies/{id}.ownerId passes even without a role claim', ownerNoRole.status === 200, JSON.stringify(ownerNoRole));

    const platform = await checkout(tok('u-platform', { role: 'admin', companyId: 'co1' }), docs);
    ok('platform admin: checkout URL', platform.status === 200 && !!(platform.body && platform.body.url), JSON.stringify(platform));

    const platformNoCo = await checkout(tok('u-platform', { role: 'admin' }), {});
    ok('platform admin with no company claim: checkout URL, filed under their own uid',
      platformNoCo.status === 200 && platformNoCo.stripeCalls[0].client_reference_id === 'u-platform', JSON.stringify(platformNoCo));

    const solo = await checkout(tok('u-solo'), {});
    ok('solo owner (no company claim, no company doc): checkout URL, filed under their uid',
      solo.status === 200 && solo.stripeCalls.length === 1 && solo.stripeCalls[0].client_reference_id === 'u-solo', JSON.stringify(solo));

    const soloOwnDoc = await checkout(tok('u-solo2', { role: 'company_admin', companyId: 'u-solo2' }), { 'companies/u-solo2': { ownerId: 'u-solo2' } });
    ok('self-signup owner (companyId is their own uid, company_admin, ownerId matches): checkout URL',
      soloOwnDoc.status === 200 && soloOwnDoc.stripeCalls[0].client_reference_id === 'u-solo2', JSON.stringify(soloOwnDoc));

    const handedOff = { 'companies/u-old': { ownerId: 'u-new' } };
    const formerAdmin = await checkout(tok('u-old', { role: 'company_admin', companyId: 'u-old' }), handedOff);
    ok('the former owner kept on as company_admin after a hand-off: still allowed (as the portal)', formerAdmin.status === 200, JSON.stringify(formerAdmin));
    const formerRep = await checkout(tok('u-old', { role: 'sales_rep', companyId: 'u-old' }), handedOff);
    ok('the former owner demoted to sales_rep after a hand-off: refused (as the portal)', refusedAsPortal(formerRep), JSON.stringify(formerRep));
    const formerClaimless = await checkout(tok('u-old'), handedOff);
    ok('a claim-less former owner is refused (the company belongs to someone else now)',
      formerClaimless.status === 403 && formerClaimless.stripeCalls.length === 0, JSON.stringify(formerClaimless));

    const adminLive = await checkout(tok('u-admin2', { role: 'company_admin', companyId: 'co1' }),
      withDocs(OWNER_DOCS, { 'subscriptions/co1': { status: 'active', stripeSubscriptionId: 'sub_1' } }));
    ok('the 409 live-subscription guard still answers an admin, unchanged',
      adminLive.status === 409 && adminLive.body && adminLive.body.error === 'already_subscribed' && adminLive.stripeCalls.length === 0, JSON.stringify(adminLive));

    const adminBadPlan = await checkout(tok('u-admin2', { role: 'company_admin', companyId: 'co1' }), docs, { plan: 'bogus' });
    ok('an admin with a bad plan name still gets the 400, unchanged', adminBadPlan.status === 400, JSON.stringify(adminBadPlan));

    const noEmail = await checkout({ uid: 'u-admin2', role: 'company_admin', companyId: 'co1' }, docs);
    ok('a token with no email still gets the 401, unchanged', noEmail.status === 401, JSON.stringify(noEmail));

    ok('the shared refusal helper is the one the portal uses (same function, same message)',
      typeof SHARED.billingPortalRefusal === 'function' && SHARED.billingPortalRefusal({ uid: 'u-rep', role: 'sales_rep', companyId: 'co1' }, 'u-owner').body.error === REFUSAL.error);
  }

  console.log('\nB. the Billing tab: the Upgrade button follows the same people');
  {
    const TAB = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dashboard-billing-tab.js'), 'utf8').replace(/\r\n/g, '\n');
    const s = TAB.indexOf('      function renderBillingTab() {');
    const RENDER = s >= 0 ? TAB.slice(s, TAB.indexOf('\n      }\n', s) + 8) : '';
    ok('control: renderBillingTab is found in the shipped file', RENDER.length > 2000, String(RENDER.length));

    const PLANS = {
      free: { label: 'Free', price: 0, leads: 25, reports: 5, aiCalls: 50 },
      starter: { label: 'Starter', price: 99, leads: 200, reports: 20, aiCalls: 500 },
      team: { label: 'Team', price: 199, leads: 1000, reports: 100, aiCalls: 2000 },
      growth: { label: 'Growth', price: 299, leads: 5000, reports: 500, aiCalls: 10000 },
      enterprise: { label: 'Enterprise', price: null, leads: Infinity, reports: Infinity, aiCalls: Infinity },
    };
    const AUTH = loadNbdAuth();   // the real nbd-auth.js: NBDAuth.canChangePlan is the one copy of the rule
    function paint(claims, uid, plan, status) {
      AUTH.win._userClaims = claims; AUTH.win._user = uid ? { uid } : undefined;
      // The note is not in dashboard.html (that page sits at its boot-byte ceiling): the renderer creates it next to the
      // plan cards the first time it is needed, and finds it again on a later paint.
      const els = {}; let inserted = 0;
      const cardsParent = { insertBefore: (node, ref) => { inserted++; els[node.id] = node; node.placedBefore = ref; } };
      const document = {
        getElementById: (id) => (id === 'billingPlanChangeNote'
          ? (els[id] || null)
          : (els[id] = els[id] || { textContent: '', innerHTML: '', style: {}, parentNode: cardsParent, nextSibling: 'after-cards' })),
        createElement: (tag) => ({ tagName: tag, textContent: '', className: '', id: '', hidden: false }),
        querySelectorAll: () => [],   // the page's own portal / pricing controls: covered in the 2026-12-20 suite
      };
      const info = {
        loaded: true, plan, status, isActive: status === 'active', isTrialing: false, isPastDue: false, isCancelled: false,
        label: PLANS[plan].label, usage: {}, limits: PLANS[plan],
      };
      const sb = { window: { NBDBilling: { PLANS, getPlan: () => info, usagePct: () => 0 }, _userClaims: claims, _user: uid ? { uid } : undefined, NBDAuth: AUTH.NBDAuth }, document };
      vm.createContext(sb);
      vm.runInContext(RENDER + '\nrenderBillingTab(); renderBillingTab();', sb);   // twice: the second paint finds the note again
      const note = els.billingPlanChangeNote;
      return {
        html: els.billingPlanCards.innerHTML,
        upgrades: (els.billingPlanCards.innerHTML.match(/data-billing-action="checkout"/g) || []).length,
        noteShown: !!note && note.hidden === false,
        note, inserted,
      };
    }
    for (const role of ['sales_rep', 'manager', 'member', 'viewer']) {
      const r = paint({ role, companyId: 'co1' }, 'u-1', 'free', 'none');
      ok(role + ': no Upgrade button, and the "ask the owner" note is shown', r.upgrades === 0 && r.noteShown, JSON.stringify({ upgrades: r.upgrades, noteShown: r.noteShown }));
    }
    const rep = paint({ role: 'sales_rep', companyId: 'co1' }, 'u-1', 'free', 'none');
    ok('the note is one paragraph, in plain words, placed right after the plan cards, and made once however many times the tab paints',
      rep.inserted === 1 && rep.note.tagName === 'p' && rep.note.id === 'billingPlanChangeNote' && rep.note.textContent === 'Ask the owner or an admin to change the plan.'
      && rep.note.placedBefore === 'after-cards', JSON.stringify({ inserted: rep.inserted, text: rep.note && rep.note.textContent, at: rep.note && rep.note.placedBefore }));
    ok('the rep still sees all five plan cards (the tab stays visible: plan and usage are theirs to read)', (rep.html.match(/border-radius:8px;padding:14px;text-align:center;/g) || []).length === 5);

    const allowed = [
      ['company_admin', { role: 'company_admin', companyId: 'co1' }, 'u-1'],
      ['platform admin (role admin)', { role: 'admin' }, 'u-1'],
      ['platform admin with a company', { role: 'admin', companyId: 'co1' }, 'u-1'],
      ['solo owner (no claims)', {}, 'u-1'],
      ['self-signup owner (companyId is their uid)', { role: 'company_admin', companyId: 'u-1' }, 'u-1'],
      ['claim-less user whose own uid is the company', { companyId: 'u-1' }, 'u-1'],
    ];
    for (const [label, claims, uid] of allowed) {
      const r = paint(claims, uid, 'free', 'none');
      ok(label + ': Upgrade buttons shown (three paid plans), no note', r.upgrades === 3 && !r.noteShown, JSON.stringify({ upgrades: r.upgrades, noteShown: r.noteShown }));
    }
    const platformOwner = paint({ owner: true, role: 'admin' }, 'u-1', 'free', 'none');
    ok('the platform-owner claim: no per-card actions and no note, as before', platformOwner.upgrades === 0 && !platformOwner.noteShown);

    const repLive = paint({ role: 'sales_rep', companyId: 'co1' }, 'u-1', 'growth', 'active');
    ok('a rep on a company with a live subscription sees no Upgrade, and (Jo 2026-12-20) no Change plan or Downgrade either: the note instead',
      repLive.upgrades === 0 && !/data-billing-action="managePortal"/.test(repLive.html) && repLive.noteShown);
    const adminLive = paint({ role: 'company_admin', companyId: 'co1' }, 'u-1', 'growth', 'active');
    ok('an admin on a live subscription is unchanged: Change plan, no Upgrade', adminLive.upgrades === 0 && /data-billing-action="managePortal"/.test(adminLive.html));

    // An owner never gets the element at all (nothing hidden to flash).
    ok('an owner paints twice and no note is ever created', allowed.every(([, claims, uid]) => paint(claims, uid, 'free', 'none').inserted === 0));
  }

  console.log('\nC. deploy skew: an OLD client that still shows the button, against the NEW server');
  {
    const TAB = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dashboard-billing-tab.js'), 'utf8').replace(/\r\n/g, '\n');
    const s = TAB.indexOf('      async function startBillingCheckout(');
    const FN = s >= 0 ? TAB.slice(s, TAB.indexOf('\n      }\n', s) + 8) : '';
    ok('control: startBillingCheckout is found in the shipped file', FN.length > 400, String(FN.length));

    // The body is exactly what the new server sends a rep.
    const refused = await checkout(tok('u-rep', { role: 'sales_rep', companyId: 'co1' }), withDocs(OWNER_DOCS, NO_SUB));
    const toasts = []; const loc = { href: 'https://example.test/pro/dashboard.html' };
    const btn = { disabled: false, textContent: 'Upgrade' };
    const sb = {
      window: { _user: { getIdToken: async () => 'id-token' }, location: loc },
      location: { hostname: 'example.test' },
      showToast: (m, k) => toasts.push([m, k]),
      fetch: async () => ({ ok: false, status: refused.status, json: async () => refused.body }),
      JSON,
      btn,
    };
    vm.createContext(sb);
    await vm.runInContext(FN + '\nstartBillingCheckout("starter", btn);', sb);
    ok('the 403 shows as a readable toast naming who can do it', toasts.length === 1 && toasts[0][1] === 'error'
      && toasts[0][0] === 'Could not start checkout: ' + REFUSAL.error, JSON.stringify(toasts));
    ok('the button comes back (no stuck "Loading…" spinner) and nothing navigates', btn.disabled === false && btn.textContent === 'Upgrade' && loc.href === 'https://example.test/pro/dashboard.html', JSON.stringify(btn));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

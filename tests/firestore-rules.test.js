/**
 * Firestore + Storage rules unit tests for NBD Pro.
 *
 * RUN:
 *   cd tests && npm install
 *   firebase emulators:exec --only firestore,storage --project nbd-test 'node firestore-rules.test.js'
 *
 * These tests assert the exact privilege-escalation and data-leak paths we
 * just closed. If any of them fail, DO NOT deploy.
 */

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

// 2026-09-25 (rules subcollection-delete lane): overridable so this suite can
// run against a long-lived SHARED local emulator. initializeTestEnvironment
// REPLACES the rules of whatever projectId it is handed, and the fixtures
// below use fixed doc ids, so a local run needs its own fresh id:
//   RULES_TEST_PROJECT_ID=demo-rules-<lane>-<n> node firestore-rules.test.js
// CI never sets it (emulators:exec boots a throwaway emulator), so the default
// is unchanged there. The app's real project ids (.firebaserc) are refused:
// loading these rules into one would rewrite the rules every other session's
// E2E runs against on that emulator.
const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-rules-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

const RULES_OVERRIDE = process.env.RULES_PATH || '';
if (RULES_OVERRIDE) {
  if (process.env.CI) throw new Error('RULES_PATH is a local mutation-testing override and must not be set in CI');
  console.warn('!!! RULES_PATH override in use: testing ' + RULES_OVERRIDE + ' instead of firestore.rules !!!');
}

async function run() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_OVERRIDE || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1]) || 8080,   // emulators:exec sets this; 8080 is the CI default
    },
  });

  // Test contexts span every role we use in the new security model.
  const alice = env.authenticatedContext('alice',  { role: 'sales_rep',  companyId: 'co-a' }).firestore();
  const bob   = env.authenticatedContext('bob',    { role: 'sales_rep',  companyId: 'co-b' }).firestore();
  const admin = env.authenticatedContext('joe',    { role: 'admin' }).firestore();
  const coAdmin = env.authenticatedContext('carol', { role: 'company_admin', companyId: 'co-a' }).firestore();
  // NEW-5 regression: a solo operator with NO role claim (the most common
  // real case — exactly Joe's account) and a 'viewer' (read-only).
  const dave   = env.authenticatedContext('dave',   { companyId: 'co-d' }).firestore();
  const viewer = env.authenticatedContext('vic',    { role: 'viewer', companyId: 'co-v' }).firestore();
  // TRUE solo: no role AND no companyId claim — the only case allowed to pin an
  // expense companyId to its own uid (the #12 fallback).
  const solo   = env.authenticatedContext('solo1',  {}).firestore();
  const anon  = env.unauthenticatedContext().firestore();

  const { setDoc, doc, getDoc, updateDoc, deleteDoc, deleteField, collectionGroup, runTransaction } = require('firebase/firestore');

  // ─── Seed ALL state in a single withSecurityRulesDisabled call.
  // Multiple calls conflict on Firestore settings in v10+ of the
  // firebase SDK, so we batch here. Tests below never call
  // withSecurityRulesDisabled again.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Section 67 (2026-12-10, Assign / Unassign / Duplicate): fully populated customers, the
    // estimates attached to them, their open deals, and one customer of another company.
    await setDoc(doc(db, 'leads/s67-solo'), Object.assign(s66Lead('s67solo', 's67solo'), { primaryEstimateId: 's67-est-solo' }));
    await setDoc(doc(db, 'leads/s67-rep'), Object.assign(s66Lead('t67rep', 'co-67'), { primaryEstimateId: 's67-est-rep' }));
    await setDoc(doc(db, 'leads/s67-mate'), { userId: 't67mate', companyId: 'co-67', name: 'ZZ_QA mate', meter: 'manual' });
    await setDoc(doc(db, 'leads/s67-other'), { userId: 't67other', companyId: 'co-67z', name: 'ZZ_QA other company', meter: 'manual' });
    await setDoc(doc(db, 'leads/s67-vic-small'), { userId: 't67vic', companyId: 'co-67', name: 'ZZ_QA viewer', meter: 'manual', primaryEstimateId: 'x', jobValue: 100 });
    for (const [id, uid, co] of [['s67-est-solo', 's67solo', 's67solo'], ['s67-est-rep', 't67rep', 'co-67']]) {
      await setDoc(doc(db, 'estimates/' + id), { userId: uid, companyId: co, name: 'ZZ_QA estimate', builder: 'v2', leadId: id.replace('est-', ''), owner: 'Pat Example',
        addr: '12 Sample St, Cincinnati, OH 45202', customerEmail: 'pat@example.test', customerPhone: '(513) 555-0100', grandTotal: 18250, createdAt: new Date('2026-10-01T15:00:00Z') });
      await setDoc(doc(db, 'deal_rooms/' + id.replace('est', 'deal')), { userId: uid, companyId: co, estimateId: id, customerName: 'Pat Example', status: 'sent', leadId: null, updatedAt: '2026-10-01T15:00:00.000Z' });
    }
    // D5 controls (2026-12-14): a rep's estimate that is out for signature, a teammate's estimate, a viewer's own,
    // and a rep's estimate in ANOTHER company (co-67z), each a plain estimate like the two above.
    const e67 = (userId, companyId, extra) => Object.assign({ userId, companyId, name: 'ZZ_QA estimate', builder: 'v2', owner: 'Pat Example',
      addr: '12 Sample St, Cincinnati, OH 45202', customerEmail: 'pat@example.test', customerPhone: '(513) 555-0100', grandTotal: 18250, createdAt: new Date('2026-10-01T15:00:00Z') }, extra || {});
    await setDoc(doc(db, 'estimates/s67-est-signed'), e67('t67rep', 'co-67', { leadId: 's67-rep', signatureStatus: 'sent', signatureProvider: 'nbd-esign', signatureEnvelopeId: 'env-67' }));
    await setDoc(doc(db, 'estimates/s67-est-mate'), e67('t67mate', 'co-67', { leadId: 's67-mate' }));
    await setDoc(doc(db, 'estimates/s67-est-vic'), e67('t67vic', 'co-67', { leadId: 's67-vic-small' }));
    await setDoc(doc(db, 'estimates/s67-est-z'), e67('t67repz', 'co-67z', { leadId: 's67-other' }));
    // Section 66 (2026-12-10, the estimate's customer): a fully populated customer for a solo
    // owner and for a rep (s66Lead, declared with the section), and two small ones.
    await setDoc(doc(db, 'leads/s66-solo'), s66Lead('s66solo', 's66solo'));
    await setDoc(doc(db, 'leads/s66-rep'), s66Lead('t66rep', 'co-66x'));
    await setDoc(doc(db, 'leads/s66-rep-small'), { userId: 't66rep', companyId: 'co-66x', name: 'ZZ_QA own', meter: 'manual' });
    await setDoc(doc(db, 'leads/s66-vic-small'), { userId: 't66vic', companyId: 'co-66x', name: 'ZZ_QA viewer', meter: 'manual' });
    // Section 63 (S0, 2026-11-26): a website lead and a teammate's lead, for the provenance-on-update checks.
    await setDoc(doc(db, 'leads/s63-web'), { userId: 't63', companyId: 'co-63', name: 'ZZ_QA web', meter: 'manual', webLead: true, publicLeadKind: 'inspect' });
    await setDoc(doc(db, 'leads/s63-mate'), { userId: 't63mate', companyId: 'co-63', name: 'ZZ_QA mate', meter: 'manual' });
    // Credits (flag costCredits): a co-a cost whose id is 129 chars, so the relatedExpenseId
    // LENGTH rule is tested on its own (the row exists and is in-tenant; only the length is wrong).
    await setDoc(doc(db, 'expenses/' + 'L'.repeat(129)), { userId: 'alice', companyId: 'co-a', leadId: 'leadA', category: 'materials', costType: 'direct', supplier: 'Sample Supply', amountCents: 100, source: 'manual' });
    // Original fixture
    // §40 Stripe ledger rows (written only by the admin SDK in production).
    // §50 Social Studio posts (companies/co-49/social_posts), one per state.
    const P49 = (status, extra) => Object.assign({ companyId: 'co-49', createdBy: 'co-49', platform: 'facebook', kind: 'tip', caption: 'Clean gutters matter.', hashtags: ['#roofing'], media: [], status, scheduledAt: new Date('2026-11-01T14:00:00Z'), publish: { attempts: 0 } }, extra || {});
    for (const st of ['draft', 'approved', 'scheduled', 'ready', 'publishing', 'posted', 'failed']) {
      await setDoc(doc(db, 'companies/co-49/social_posts/p49-' + st), P49(st, st === 'posted' ? { postUrl: 'https://www.facebook.com/1' } : {}));
    }
    // §50 Reel Studio: an AI-graphic tip draft, a reel draft, a reel + its media.
    await setDoc(doc(db, 'companies/co-49/social_posts/p49-ai'), P49('draft', { aiGenerated: true, kind: 'tip', media: [{ key: 'd'.repeat(32), role: 'ai_image' }] }));
    await setDoc(doc(db, 'companies/co-49/social_posts/p49-reel'), P49('draft', { format: 'reel', reelId: 'r49', video: { key: 'a'.repeat(32) }, media: [{ key: 'a'.repeat(32), role: 'video' }], kind: 'job_showcase' }));
    await setDoc(doc(db, 'companies/co-49/social_posts/p49-blog'), P49('draft', { kind: 'blog_post', format: 'text', blogUrl: 'https://nobigdealwithjoedeal.com/blog/ice-dams' }));
    await setDoc(doc(db, 'companies/co-49/reels/r49'), { companyId: 'co-49', status: 'rendered', privacy: { status: 'flagged' }, output: { key: 'a'.repeat(32) } });
    await setDoc(doc(db, 'companies/co-49/reel_media/m49'), { companyId: 'co-49', status: 'ready', kind: 'video' });
    await setDoc(doc(db, 'stripeLedger/ch_zz40'), { companyId: 'owner40', userId: 'owner40', kind: 'charge', amountCents: 145000, status: 'succeeded' });
    // §41 signed-document lock: a lead owned by owner41 in tenant owner41.
    await setDoc(doc(db, 'leads/lead41'), { userId: 'owner41', companyId: 'owner41', firstName: 'ZZ_QA', lastName: 'Lock' });
    const signedAt41 = new Date('2026-09-20T15:00:00Z');
    await setDoc(doc(db, 'leads/lead41/documents/signed41'), { name: 'contract.html', status: 'signed', signedAt: signedAt41, userId: 'owner41' });
    await setDoc(doc(db, 'leads/lead41/documents/signed41b'), { name: 'contract.html', status: 'signed', signedAt: signedAt41, userId: 'owner41' });
    await setDoc(doc(db, 'leads/lead41/documents/legacy41'), { name: 'old-contract.html', signedAt: signedAt41, userId: 'owner41' });
    await setDoc(doc(db, 'leads/lead41/documents/draft41'), { name: 'proposal.html', status: 'draft', userId: 'owner41' });
    await setDoc(doc(db, 'leads/lead41/documents/draft41b'), { name: 'scratch.html', status: 'draft', userId: 'owner41' });
    // §41 signedSaveFailed (2026-11-14): server-owned flag; a flagged signed row and a clean draft.
    await setDoc(doc(db, 'leads/lead41/documents/flagged41'), { name: 'contract.html', status: 'signed', signedAt: signedAt41, userId: 'owner41', signedSaveFailed: true });
    await setDoc(doc(db, 'leads/lead41/documents/draft41c'), { name: 'proposal-c.html', status: 'draft', userId: 'owner41' });
    await setDoc(doc(db, 'leads/lead41/documents/sent41c'), { name: 'proposal-s.html', status: 'sent', userId: 'owner41' });
    // The shape an unsaved remote signature now leaves (Joe 2026-11-14): status unchanged, flag set.
    await setDoc(doc(db, 'leads/lead41/documents/unsaved41'), { name: 'contract-u.html', status: 'sent', userId: 'owner41', signedSaveFailed: true });
    // §41 legacy top-level /documents twins (2026-09-30).
    await setDoc(doc(db, 'documents/legacySigned41'), { name: 'old-contract.html', status: 'signed', signedAt: signedAt41, userId: 'owner41', leadId: 'lead41' });
    await setDoc(doc(db, 'documents/legacySigned41b'), { name: 'old-contract-2.html', signedAt: signedAt41, userId: 'owner41', leadId: 'lead41' });
    await setDoc(doc(db, 'documents/legacyDraft41'), { name: 'old-draft.html', userId: 'owner41', leadId: 'lead41' });
    await setDoc(doc(db, 'users/alice'), { firstName: 'Alice', role: 'member' });
    await setDoc(doc(db, 'subscriptions/alice'), { plan: 'free', status: 'inactive' });
    await setDoc(doc(db, 'leads/leadA'), { userId: 'alice', name: 'Alice Lead' });
    await setDoc(doc(db, 'leads/leadB'), { userId: 'bob',   name: 'Bob Lead' });
    // NEW-5 fixtures: a no-role owner's lead + a viewer's lead.
    await setDoc(doc(db, 'leads/leadD'), { userId: 'dave', name: 'Dave Lead', companyId: 'co-d' });
    await setDoc(doc(db, 'leads/leadV'), { userId: 'vic',  name: 'Vic Lead',  companyId: 'co-v' });
    await setDoc(doc(db, 'leads/leadCar'), { userId: 'carol', name: 'Carol Lead', companyId: 'co-a' });
    // Referral-freeze fixture: dave owns an 'owed' bonus lead in co-d.
    await setDoc(doc(db, 'leads/leadRef'), { userId: 'dave', companyId: 'co-d', name: 'Ref Lead', referralRewardStatus: 'owed', referralRewardAmount: 200, referralDocId: 'refdoc1', referrerLeadId: 'someref', referredBy: 'JOHN-AB12' });
    await setDoc(doc(db, 'access_codes/NBD-ADMIN'), { code: 'NBD-ADMIN', active: true, email: 'admin@nobigdeal.pro' });
    await setDoc(doc(db, 'email_log/log1'), { uid: 'alice', to: 'x@y.com' });
    await setDoc(doc(db, 'reps/alice'), { companyId: 'co-a', role: 'rep' });
    await setDoc(doc(db, 'reps/bob'),   { companyId: 'co-b', role: 'rep' });
    // Contact lead fixture for test 13
    await setDoc(doc(db, 'contact_leads/seed-a'), {
      firstName: 'Test', phone: '+15551230000', source: 'unit-test'
    });
    // Portal tokens + parcel cache — used to assert admin-SDK-only reads
    await setDoc(doc(db, 'portal_tokens/TOKEN123'), {
      leadId: 'leadA', ownerUid: 'alice', uses: 0, maxUses: 100
    });
    // Remote-signing tokens (Signatures PR4) — admin-SDK only, same as portal_tokens.
    await setDoc(doc(db, 'doc_sign_tokens/SIGNTOK1'), {
      leadId: 'leadA', ownerUid: 'alice', docId: 'docA', status: 'pending'
    });
    // Report-share tokens (this session) — admin-SDK only, same lockdown.
    await setDoc(doc(db, 'report_share_tokens/RPTTOK1'), {
      reportId: 'report-alice', ownerUid: 'alice', status: 'active'
    });
    await setDoc(doc(db, 'parcel_cache/abc'), { parcel: { owner: 'Smith' } });
    // Job-spine idempotency marker (2026-10-03) — admin-SDK only.
    await setDoc(doc(db, 'job_events/leadA__paid_in_full__inv1'), {
      leadId: 'leadA', companyId: 'alice', event: 'paid_in_full', sourceId: 'inv1',
      result: { action: 'move', from: 'contract_signed', to: 'final_payment' },
    });
    // Measurements — owner read tests
    await setDoc(doc(db, 'measurements/job-alice'), {
      ownerId: 'alice', leadId: 'leadA', status: 'pending'
    });
    await setDoc(doc(db, 'measurements/job-bob'), {
      ownerId: 'bob', leadId: 'leadB', status: 'pending'
    });
    // Appointments
    await setDoc(doc(db, 'appointments/bk-alice'),
      { userId: 'alice', bookingId: 'bk-alice', status: 'booked' });
    await setDoc(doc(db, 'appointments/bk-bob'),
      { userId: 'bob', bookingId: 'bk-bob', status: 'booked' });
    // Audit log
    await setDoc(doc(db, 'audit_log/evt1'), { type: 'x' });
    // Company for members-rule test
    await setDoc(doc(db, 'companies/co-a'),
      { ownerId: 'alice', name: 'Alice Roofing' });
    // Pillar 4 fixtures: an existing member (update/delete stay owner-
    // writable after create moved server-side) + the company subscription
    // (team members read their own company's plan; cross-tenant denied).
    await setDoc(doc(db, 'companies/co-a/members/exist@x.com'),
      { email: 'exist@x.com', role: 'sales_rep', status: 'active' });
    await setDoc(doc(db, 'companies/alice/members/m1'),
      { email: 'm1@x.com', role: 'sales_rep', status: 'invited' });
    await setDoc(doc(db, 'subscriptions/co-a'),
      { plan: 'growth', status: 'active' });
    // Section 65 (2026-11-26): every review_ask_* doc exists, so update / delete / get are tested on real docs.
    for (const pth of ['review_ask_tenants/co-65', 'review_ask_profile/co-65', 'review_ask_sends/s1', 'review_ask_audit/a1',
      'review_ask_emails/co-65_h1', 'review_ask_recipient/h1', 'review_ask_counters/co-65_d20261126', 'review_ask_jobs/co-65_L1__lead',
    // S3 (2026-11-26, review-ask-health.js): the health counters, the count-once marks and the callback heartbeat.
    'review_ask_health/co-65_2026-11-26', 'review_ask_counted/s1_undelivered', 'review_ask_heartbeat/co-65']) {
      await setDoc(doc(db, pth), { companyId: 'co-65', enabled: true, paused: false, rampStage: 1 });
    }
  });

  // 1. user cannot self-promote to admin via users/{uid}.role
  await assertFails(setDoc(doc(alice, 'users/alice'), { role: 'admin' }, { merge: true }));

  // 2. user cannot self-write subscriptions/<uid>
  await assertFails(setDoc(doc(alice, 'subscriptions/alice'), { plan: 'professional', status: 'active' }));

  // 3. user cannot read access_codes
  await assertFails(getDoc(doc(alice, 'access_codes/NBD-ADMIN')));

  // 4. user cannot read another tenant's lead
  await assertFails(getDoc(doc(alice, 'leads/leadB')));

  // 5. user CAN read their own lead
  await assertSucceeds(getDoc(doc(alice, 'leads/leadA')));

  // 6. user cannot write rate_limits/*
  await assertFails(setDoc(doc(alice, 'rate_limits/alice'), { count: 0, windowStart: 0 }));

  // 6a. signer_stamps/{uid} (2026-12-30): a saved signature and its passkey. No browser reads, writes or deletes it: not
  //     its owner's, a coworker's, another company's, a company admin's or a platform admin's.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'signer_stamps/alice'), { signature: { savedAtMs: 1 } });
  });
  for (const who of [alice, bob, coAdmin, admin, viewer, anon]) {
    await assertFails(getDoc(doc(who, 'signer_stamps/alice')));
    await assertFails(setDoc(doc(who, 'signer_stamps/alice'), { key: null }, { merge: true }));
    await assertFails(deleteDoc(doc(who, 'signer_stamps/alice')));
  }
  await assertFails(setDoc(doc(bob, 'signer_stamps/bob'), { signature: { savedAtMs: 1 } }));

  // 6b. catalogCosts/{companyId} is a tenant's OWN wholesale cost + labor/
  //     margin model — the half that used to ship inside
  //     docs/pro/js/product-data.js, where it was readable by anyone with a
  //     URL AND handed to every other tenant as their seed. It is now
  //     tenant-scoped like companyProfile: same-tenant read, owner/
  //     company_admin write. The cross-tenant read is the assertion that
  //     matters — one company's buy prices must never reach another.
  await assertFails(getDoc(doc(alice, 'catalogCosts/co-b')));
  await assertFails(setDoc(doc(alice, 'catalogCosts/co-b'), { costs: {} }));
  await assertFails(getDoc(doc(bob, 'catalogCosts/co-a')));
  //     Non-vacuity + the read/write split: alice (sales_rep in co-a) CAN read
  //     her own company's book — a rep needs the margin readout — but must not
  //     rewrite tenant-wide, money-bearing config. Same split companyProfile
  //     uses. Platform admin can write.
  await assertSucceeds(getDoc(doc(alice, 'catalogCosts/co-a')));
  await assertFails(setDoc(doc(alice, 'catalogCosts/co-a'), { costs: {} }));
  await assertSucceeds(setDoc(doc(admin, 'catalogCosts/co-a'), { costs: {} }));
  //     Company prices (2026-12-14): the per-line customer prices a company
  //     sets at setup (jtRetail + priceSetup) ride the same doc and so the
  //     same split. Another tenant can neither read nor set them; a rep reads
  //     them (estimates need them) but cannot change them; the company admin
  //     and a self-serve owner (companyId == uid, the wizard's write) can.
  {
    const prices = { jtRetail: { 'jt-jtgrreseal-1': 80 }, priceSetup: { mode: 'own', at: '2026-12-14T00:00:00.000Z' } };
    const sam = env.authenticatedContext('sam', { role: 'company_admin', companyId: 'sam' }).firestore();
    await assertSucceeds(setDoc(doc(sam, 'catalogCosts/sam'), prices, { merge: true }));
    await assertSucceeds(getDoc(doc(sam, 'catalogCosts/sam')));
    await assertFails(getDoc(doc(bob, 'catalogCosts/sam')));
    await assertFails(setDoc(doc(bob, 'catalogCosts/sam'), prices, { merge: true }));
    await assertFails(setDoc(doc(sam, 'catalogCosts/co-a'), prices, { merge: true }));
    await assertFails(setDoc(doc(alice, 'catalogCosts/co-a'), prices, { merge: true }));
    await assertSucceeds(setDoc(doc(coAdmin, 'catalogCosts/co-a'), prices, { merge: true }));
    await assertSucceeds(getDoc(doc(alice, 'catalogCosts/co-a')));
    await assertFails(setDoc(doc(viewer, 'catalogCosts/co-v'), prices, { merge: true }));
  }

  // 7. user cannot read another user's email_log row
  await assertFails(getDoc(doc(bob, 'email_log/log1')));

  // 8. user CAN read their own email_log row
  await assertSucceeds(getDoc(doc(alice, 'email_log/log1')));

  // 9. user cannot read another rep in a different company
  await assertFails(getDoc(doc(alice, 'reps/bob')));

  // 10. access_codes is admin-SDK only — even platform admin
  //     cannot read from the client (tightened in the security
  //     sprint; previously admin-readable).
  await assertFails(getDoc(doc(admin, 'access_codes/NBD-ADMIN')));

  // 11. POST-C-3: unauthenticated client CANNOT create contact_leads
  //     directly (submissions must go through submitPublicLead).
  await assertFails(setDoc(doc(anon, 'contact_leads/x'), {
    firstName: 'Test',
    phone: '+15551230000',
    source: 'unit-test',
  }));

  // 12. ...same for the other three public collections.
  await assertFails(setDoc(doc(anon, 'guide_leads/x'),
    { name: 'Test', email: 'a@b.com', source: 'u' }));
  await assertFails(setDoc(doc(anon, 'estimate_leads/x'),
    { address: '123 Test', source: 'u' }));
  await assertFails(setDoc(doc(anon, 'storm_alert_subscribers/x'),
    { name: 'T', phone: '5551112222', zip: '45202', source: 'u' }));

  // 13. admin CAN still read contact_leads (fixture seeded above).
  await assertSucceeds(getDoc(doc(admin, 'contact_leads/seed-a')));

  // ─── NEW COLLECTIONS (Wave B + integrations) ─────────────
  //
  // 14. portal_tokens — admin-SDK only. Fixture seeded above.
  await assertFails(getDoc(doc(anon,    'portal_tokens/TOKEN123')));
  await assertFails(getDoc(doc(alice,   'portal_tokens/TOKEN123')));
  await assertFails(getDoc(doc(admin,   'portal_tokens/TOKEN123')));
  await assertFails(setDoc(doc(alice,   'portal_tokens/NEW'), { leadId: 'x' }));
  await assertFails(setDoc(doc(coAdmin, 'portal_tokens/NEW'), { leadId: 'x' }));

  // 14b. doc_sign_tokens (Signatures PR4) — admin-SDK only. No client may
  // read a token (would leak the doc) or forge one (would mint a sign link).
  await assertFails(getDoc(doc(anon,    'doc_sign_tokens/SIGNTOK1')));
  await assertFails(getDoc(doc(alice,   'doc_sign_tokens/SIGNTOK1')));
  await assertFails(getDoc(doc(admin,   'doc_sign_tokens/SIGNTOK1')));
  await assertFails(setDoc(doc(alice,   'doc_sign_tokens/FORGED'), { leadId: 'x', status: 'pending' }));
  await assertFails(setDoc(doc(alice,   'doc_sign_tokens/SIGNTOK1'), { status: 'signed' }, { merge: true }));

  // 14c. report_share_tokens (this session) — admin-SDK only. No client may
  // read a token (would let anyone enumerate shared reports) or forge one.
  await assertFails(getDoc(doc(anon,    'report_share_tokens/RPTTOK1')));
  await assertFails(getDoc(doc(alice,   'report_share_tokens/RPTTOK1')));
  await assertFails(getDoc(doc(admin,   'report_share_tokens/RPTTOK1')));
  await assertFails(setDoc(doc(alice,   'report_share_tokens/FORGED'), { reportId: 'x', status: 'active' }));

  // 14d. sms_client_ids (offline SMS outbox idempotency claims, sendSMS) —
  // admin-SDK only. A client that could write here could pre-claim its own
  // queued texts' ids so they answer "duplicate" (reported sent, never sent);
  // one that could read would see recipients' canonical phone keys.
  await assertFails(getDoc(doc(alice,   'sms_client_ids/alice_3f2b8c1e-5d6a-4b7c-9e8f-0a1b2c3d4e5f')));
  await assertFails(getDoc(doc(admin,   'sms_client_ids/alice_3f2b8c1e-5d6a-4b7c-9e8f-0a1b2c3d4e5f')));
  await assertFails(setDoc(doc(alice,   'sms_client_ids/alice_3f2b8c1e-5d6a-4b7c-9e8f-0a1b2c3d4e5f'), { status: 'sent' }));
  await assertFails(setDoc(doc(coAdmin, 'sms_client_ids/alice_anything-else-0000000000'), { status: 'claimed' }));

  // 14e. job_events (job spine, 2026-10-03) — admin-SDK only. A client that
  // could create a marker could pre-claim (leadId, event, sourceId) and make
  // the server skip a real automatic move; reading one leaks lead ids and
  // payment metadata. Denied to the lead's own owner and to platform admin.
  await assertFails(getDoc(doc(anon,    'job_events/leadA__paid_in_full__inv1')));
  await assertFails(getDoc(doc(alice,   'job_events/leadA__paid_in_full__inv1')));
  await assertFails(getDoc(doc(admin,   'job_events/leadA__paid_in_full__inv1')));
  await assertFails(setDoc(doc(alice,   'job_events/leadA__contract_signed__doc_x'), { leadId: 'leadA', event: 'contract_signed' }));
  await assertFails(setDoc(doc(coAdmin, 'job_events/leadA__paid_in_full__inv2'), { leadId: 'leadA', event: 'paid_in_full' }));
  await assertFails(deleteDoc(doc(alice, 'job_events/leadA__paid_in_full__inv1')));

  // 15. parcel_cache — admin-SDK only (fixture seeded above).
  await assertFails(getDoc(doc(alice, 'parcel_cache/abc')));
  await assertFails(getDoc(doc(admin, 'parcel_cache/abc')));

  // 16. measurements — owner READ succeeds, cross-tenant + client
  //     writes denied. Fixtures seeded above.
  await assertSucceeds(getDoc(doc(alice, 'measurements/job-alice')));
  await assertFails(getDoc(doc(alice,    'measurements/job-bob')));
  await assertFails(setDoc(doc(alice,    'measurements/job-alice'),
    { status: 'ready' }, { merge: true }));
  // Platform admin can read any measurement (support context).
  await assertSucceeds(getDoc(doc(admin, 'measurements/job-bob')));

  // 17. appointments — owner read succeeds (fixtures seeded above).
  await assertSucceeds(getDoc(doc(alice, 'appointments/bk-alice')));
  await assertFails(getDoc(doc(alice,    'appointments/bk-bob')));
  await assertFails(setDoc(doc(alice,    'appointments/bk-alice'),
    { status: 'cancelled' }, { merge: true }));

  // 18. audit_log — admin-only reads; writes denied (fixture seeded).
  await assertFails(getDoc(doc(alice, 'audit_log/evt1')));
  await assertSucceeds(getDoc(doc(admin, 'audit_log/evt1')));
  await assertFails(setDoc(doc(admin, 'audit_log/evt2'), { type: 'y' }));

  // 19. companies/*/members — company_admin context (carol, co-a)
  //     should NOT be able to write without being the company owner
  //     OR platform admin. Owner check is via companies/{id}.ownerId.
  //     Fixture for companies/co-a seeded above.
  // Carol has role: company_admin but isn't the ownerId — should fail.
  await assertFails(setDoc(doc(coAdmin, 'companies/co-a/members/new@x.com'),
    { email: 'new@x.com', role: 'sales_rep', status: 'invited' }));
  // Member writes are FULLY server-mediated now — create/update/delete all
  // go through callables (createTeamInvite / deactivateUser / removeMember)
  // so seat limits hold AND removal strips claims + revokes tokens. Even the
  // owner cannot client-write member docs; only a platform admin can.
  await assertFails(setDoc(doc(alice, 'companies/co-a/members/new@x.com'),
    { email: 'new@x.com', role: 'sales_rep', status: 'invited' }));
  await assertFails(setDoc(doc(alice, 'companies/co-a/members/exist@x.com'),
    { status: 'disabled' }, { merge: true }));
  await assertFails(deleteDoc(doc(alice, 'companies/co-a/members/exist@x.com')));
  await assertFails(setDoc(doc(coAdmin, 'companies/co-a/members/exist@x.com'),
    { status: 'disabled' }, { merge: true }));
  // Platform admin retains client access (admin-SDK callables also bypass).
  await assertSucceeds(setDoc(doc(admin, 'companies/co-a/members/exist@x.com'),
    { status: 'disabled' }, { merge: true }));
  // Pillar 4: same-company members read the company subscription (billing
  // is company-level; the doc is keyed by owner uid == companyId claim).
  await assertSucceeds(getDoc(doc(coAdmin, 'subscriptions/co-a')));
  await assertSucceeds(getDoc(doc(alice, 'subscriptions/co-a')));
  await assertFails(getDoc(doc(bob, 'subscriptions/co-a')));

  // 20. F-05: leads/{leadId}/activity rep-write shape guards.
  //
  // Rep owns leadA (seeded with userId: 'alice' at line 47). A rep
  // must be able to log ordinary activity but NOT forge webhook-
  // shaped entries that downstream automation (audit log, dunning,
  // commission) keys on.
  const nowTs = new Date().toISOString();

  // ✅ ordinary human-action activity with source:'rep' + whitelisted type
  await assertSucceeds(setDoc(
    doc(alice, 'leads/leadA/activity/ok-note'),
    { userId: 'alice', source: 'rep', type: 'note',
      note: 'spoke with homeowner', createdAt: nowTs }));

  // ✅ first-party rep activity types added 2026-06-23 — voicemail /
  //    supplement-created / quick-add lead-created timeline entries. These
  //    were silently permission-denied before the allowlist was widened.
  //    2026-11-09 (Q11 item 4): a voicemail row is source 'voicemail' (off
  //    the viewer read allowlist); as source 'rep' it is refused.
  await assertSucceeds(setDoc(
    doc(alice, 'leads/leadA/activity/ok-voicemail'),
    { userId: 'alice', source: 'voicemail', type: 'voicemail',
      label: 'Voicemail recording', mediaSource: 'recorded', createdAt: nowTs }));
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/rep-voicemail'),
    { userId: 'alice', source: 'rep', type: 'voicemail',
      label: 'Voicemail recording', mediaSource: 'recorded', createdAt: nowTs }));
  await assertSucceeds(setDoc(
    doc(alice, 'leads/leadA/activity/ok-supplement'),
    { userId: 'alice', source: 'rep', type: 'supplement_created',
      label: 'Supplement #1', createdAt: nowTs }));
  await assertSucceeds(setDoc(
    doc(alice, 'leads/leadA/activity/ok-leadcreated'),
    { userId: 'alice', source: 'rep', type: 'lead_created',
      leadSource: 'Door Knock', createdAt: nowTs }));

  // ❌ missing source field → blocked
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/no-source'),
    { userId: 'alice', type: 'note', note: 'x', createdAt: nowTs }));

  // ❌ source:'webhook' claim by a rep → blocked (webhooks use admin SDK)
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/claim-webhook'),
    { userId: 'alice', source: 'webhook', type: 'note',
      note: 'x', createdAt: nowTs }));

  // ❌ type not in allowlist → blocked (payment_received)
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/fake-type'),
    { userId: 'alice', source: 'rep', type: 'payment_received',
      createdAt: nowTs }));

  // ❌ type not in allowlist → blocked (stripe_payment_failed)
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/forge-stripe-type'),
    { userId: 'alice', source: 'rep', type: 'stripe_payment_failed',
      createdAt: nowTs }));

  // ❌ stripe/financial fields on a client write → blocked even with
  //    a whitelisted type
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/stripe-fields'),
    { userId: 'alice', source: 'rep', type: 'note',
      stripeInvoiceId: 'in_X', amountCents: 50000, createdAt: nowTs }));

  // ❌ measurement-webhook fields on a client write → blocked
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/forge-measurement'),
    { userId: 'alice', source: 'rep', type: 'note',
      externalJobId: 'hv-1', measurements: { rawSqft: 4200 },
      createdAt: nowTs }));

  // ❌ signature-webhook fields on a client write → blocked
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/forge-signature'),
    { userId: 'alice', source: 'rep', type: 'note',
      signatureDocumentId: 'doc-1', signatureProvider: 'boldsign',
      createdAt: nowTs }));

  // ❌ activity against a lead the rep does NOT own → blocked
  await assertFails(setDoc(
    doc(alice, 'leads/leadB/activity/cross-tenant'),
    { userId: 'alice', source: 'rep', type: 'note',
      note: 'x', createdAt: nowTs }));

  // ❌ update + delete still locked to admin SDK
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/leadA/activity/preexisting'),
      { userId: 'alice', source: 'webhook', type: 'stripe_payment_failed',
        createdAt: nowTs });
  });
  await assertFails(setDoc(
    doc(alice, 'leads/leadA/activity/preexisting'),
    { userId: 'alice', source: 'rep', type: 'note', createdAt: nowTs }));

  // 21. Leads require companyId on create (Rock 3 follow-up).
  //
  // ❌ create without companyId → blocked.
  await assertFails(setDoc(
    doc(alice, 'leads/no-companyid'),
    { userId: 'alice', name: 'Lead with no companyId' }));

  // ❌ create with empty-string companyId → blocked (size > 0 guard).
  await assertFails(setDoc(
    doc(alice, 'leads/empty-companyid'),
    { userId: 'alice', name: 'Lead with empty companyId', companyId: '' }));

  // ❌ create with non-string companyId → blocked (`is string` guard).
  await assertFails(setDoc(
    doc(alice, 'leads/numeric-companyid'),
    { userId: 'alice', name: 'Lead with numeric companyId', companyId: 42 }));

  // ✅ create with non-empty string companyId → succeeds.
  // (meter: every client lead create names its meter since 2026-10-04 —
  // section 48 below tests the plan lead cap it feeds.)
  await assertSucceeds(setDoc(
    doc(alice, 'leads/with-companyid'),
    { userId: 'alice', name: 'Lead with companyId', companyId: 'co-a', meter: 'manual' }));

  // 24. Referral money-field freeze (QA sweep 2026-07-08). Server-owned referral
  //     fields are admin-SDK-only (onReferralLeadWrite); the client's ONLY writes
  //     are the rep's Mark Paid / Mark Unpaid toggle + entering redeemReferralCode.
  //     leadRef is dave-owned in co-d with a seeded 'owed' bonus.
  // ✅ a normal owner edit (unrelated field) still succeeds — the freeze is absence-safe
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadRef'), { stage: 'contacted' }));
  // ✅ the rep may enter/correct a referral code (redeemReferralCode is not frozen)
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadRef'), { redeemReferralCode: 'JOHN-AB12' }));
  // ✅ Mark Paid: owed -> paid (+ paidAt) is the carved-out client transition
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadRef'), { referralRewardStatus: 'paid', referralRewardPaidAt: nowTs }));
  // ✅ Mark Unpaid: paid -> owed reverses it
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadRef'), { referralRewardStatus: 'owed' }));
  // ❌ forging the reward amount / attribution pointers is denied (admin-SDK only)
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { referralRewardAmount: 999999 }));
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { referrerLeadId: 'someoneElse' }));
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { referralDocId: 'otherDoc' }));
  // ❌ fabricating an 'owed' bonus on a plain lead (no prior status) is denied
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { referralRewardStatus: 'owed', referralRewardAmount: 200 }));
  // ❌ resetting owed -> pending to replay the Phase-B credit is denied
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { referralRewardStatus: 'pending' }));
  // ❌ re-tenanting your own lead (change userId / companyId) is denied
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { userId: 'someoneElse' }));
  await assertFails(updateDoc(doc(dave, 'leads/leadRef'), { companyId: 'co-x' }));

  // 25. stageWriteOk() (2026-09-15) — stageRole is the field every server
  //     classifier (weekly-digest, dormant-leads, money-dashboard,
  //     analytics-kpi, leaderboard, portal.js) trusts via
  //     functions/stage-roles.js's roleFor(). Nothing previously stopped an
  //     authorized writer from forging it to an arbitrary string. leadD is
  //     dave-owned in co-d with no prior stage/stageRole (plain fixture).
  // ✅ a real stage-write.js-shaped write (stage + a valid role) succeeds
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { stage: 'contract_signed', stageRole: 'job' }));
  // ✅ each of the 5 real roles is individually accepted
  for (const role of ['new', 'active', 'job', 'won', 'lost']) {
    await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { stageRole: role }));
  }
  // ✅ a stage-only edit with no stageRole in the payload still succeeds —
  //    the guard is absence-safe (the Edit-modal path omits `stage` entirely
  //    when the dropdown has no matching option, per the comment above it;
  //    stageWriteOk must not turn that omission into a denial).
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { firstName: 'Dave Renamed' }));
  // ❌ a forged/garbage stageRole — not one of the 5 real roles — is denied.
  //    This is the exact gap: a bug or a malicious client writing this
  //    today would silently misclassify the lead in every server-side
  //    won/lost/digest/nudge surface with no error anywhere.
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { stageRole: 'super-won' }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { stageRole: '' }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { stageRole: 'Won' })); // case-sensitive — the real enum is lowercase
  // ❌ a non-string / absurd stage value is denied
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { stage: 123 }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { stage: 'x'.repeat(200) }));
  // ✅ a normal, real custom-stage key (the exact shape Settings > Pipelines
  //    produces, per pipeline-builder.js's slug generator) with role 'won'
  //    is accepted — this is the actual freeform-pipeline scenario the rule
  //    must not regress: tenants can and do invent their own stage strings.
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { stage: 'custom_collections_closed', stageRole: 'won' }));

  // 25b. paperworkFieldsOk() (2026-09-15 Paperwork Filing) — five flat
  //      *FiledAt scalars gate REQUIRED_FIELDS_BY_TYPE's stage-advance hard
  //      block client-side; this closes the same class of forgery gap
  //      stageWriteOk() closes for stage/stageRole, at the same trust bar
  //      (an owner/same-company-staff writer, not a stranger).
  // ✅ a real ISO timestamp on each of the 5 fields succeeds.
  for (const f of ['contractFiledAt', 'permitFiledAt', 'aobFiledAt', 'warrantyCertFiledAt', 'cocFiledAt']) {
    await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { [f]: new Date().toISOString() }));
  }
  // ✅ unsetting (the checkbox toggled off) writes '' and still succeeds.
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { permitFiledAt: '' }));
  // ✅ an edit that never touches any of these fields still succeeds — the
  //    guard is absence-safe (mirrors stageWriteOk's own absence-safety test).
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { lastName: 'Renamed Again' }));
  // ❌ a non-string value on any of the 5 fields is denied.
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { contractFiledAt: true }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { permitFiledAt: 123 }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { aobFiledAt: { forged: true } }));
  // ❌ an oversized string (garbage payload, not a real ISO timestamp — a
  //    real one is ~24 chars, well under the 40-char cap) is denied.
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { warrantyCertFiledAt: 'x'.repeat(200) }));
  await assertFails(updateDoc(doc(dave, 'leads/leadD'), { cocFiledAt: 'x'.repeat(41) }));
  // ✅ exactly at the 40-char boundary still succeeds (off-by-one guard).
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { cocFiledAt: 'x'.repeat(40) }));

  // 22. /system/migrations is admin-SDK only — no client read/write.
  //     The runner in functions/migrations/runner.js owns this doc.
  await assertFails(getDoc(doc(alice, 'system/migrations')));
  await assertFails(setDoc(doc(alice, 'system/migrations'), { appliedVersion: 999 }));
  // Even platform admins can't reach it from the client — only the
  // server-side runner (admin SDK) bypasses rules.
  await assertFails(getDoc(doc(admin, 'system/migrations')));
  await assertFails(setDoc(doc(admin, 'system/migrations'), { appliedVersion: 999 }));

  // 23. NEW-5: a solo owner with NO role claim can mutate (soft-delete,
  //     stage-move, hard-delete) their OWN leads. The old rule used
  //     `request.auth.token.role != 'viewer'`, which THROWS when the role
  //     claim is absent → PERMISSION_DENIED for every no-role owner (so the
  //     soft-delete silently failed and bridged/web leads reappeared). The
  //     fix uses `request.auth.token.get('role','') != 'viewer'`.
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { deleted: true }));      // soft-delete
  await assertSucceeds(updateDoc(doc(dave, 'leads/leadD'), { stage: 'contacted' })); // stage move
  await assertSucceeds(deleteDoc(doc(dave, 'leads/leadD')));                         // hard delete
  // A 'viewer' who owns a lead is still read-only at the rules layer.
  await assertFails(updateDoc(doc(viewer, 'leads/leadV'), { deleted: true }));
  await assertFails(deleteDoc(doc(viewer, 'leads/leadV')));
  // 23b. QA 2026-06-21 #4: a company_admin who OWNS a lead can permanent-delete
  //      it too (same isOwner branch; 'company_admin' != 'viewer'). Prod was
  //      denying this (stale/divergent deployed rule) while soft-delete worked,
  //      so Deleted-bin "Remove" failed and leads could never be purged. The
  //      committed rule already allows it — this locks it against regression
  //      and forces the redeploy that ships the correct rule.
  await assertSucceeds(deleteDoc(doc(coAdmin, 'leads/leadCar')));

  // 23c. QA 2026-06-21 #2: academy_progress/{uid} — owner reads+writes their
  //      OWN progress; a different user is denied. No rule existed before, so
  //      every Academy save/load was PERMISSION_DENIED (silent localStorage-only).
  await assertSucceeds(setDoc(doc(alice, 'academy_progress/alice'), { completedNodes: ['n1'] }));
  await assertSucceeds(getDoc(doc(alice, 'academy_progress/alice')));
  await assertFails(getDoc(doc(bob, 'academy_progress/alice')));
  await assertFails(setDoc(doc(bob, 'academy_progress/alice'), { completedNodes: ['x'] }));

  // 23d. QA 2026-06-21 #10: companies/{uid}/members keyed under the caller's
  //      OWN uid is READABLE even when no /companies/{uid} doc exists (the
  //      live Team tab queries /companies/{_user.uid}/members). Cross-uid
  //      reads stay denied. Member WRITES are fully server-mediated now
  //      (create/update/delete via callables) — even under the caller's own
  //      uid, a client write is denied; only removeMember/deactivateUser
  //      (admin SDK) touch these docs.
  await assertSucceeds(getDoc(doc(alice, 'companies/alice/members/m1')));
  await assertFails(setDoc(doc(alice, 'companies/alice/members/rep1'), { email: 'r@x.com', role: 'sales_rep', status: 'invited' }));
  await assertFails(setDoc(doc(alice, 'companies/alice/members/m1'), { status: 'disabled' }, { merge: true }));
  await assertFails(deleteDoc(doc(alice, 'companies/alice/members/m1')));
  await assertFails(getDoc(doc(bob, 'companies/alice/members/m1')));
  await assertFails(setDoc(doc(bob, 'companies/alice/members/rep2'), { email: 'x@x.com', role: 'sales_rep' }));
  // 23d-2 (gauntlet 2026-07-16): SAME-COMPANY CLAIM members read. The Team
  // tab resolves its tenant from claims.companyId so non-owner
  // company_admins/managers work — but the rule only granted owner-keyed
  // reads, so every non-owner admin got a silently empty roster. Same-company
  // claim holders (any role) may READ the roster; writes stay server-only;
  // cross-tenant claims stay denied.
  await assertSucceeds(getDoc(doc(coAdmin, 'companies/co-a/members/exist@x.com'))); // carol (company_admin, co-a claim)
  // 23z (2026-10-04, knowing your numbers): companies/{co}/owner_numbers —
  // lead spend, weekly review notes, referral-link open counts — the OWNER
  // only. co-a names alice as ownerId; companies/alice is keyed by her uid.
  await assertSucceeds(setDoc(doc(alice, 'companies/co-a/owner_numbers/lead_spend'), { months: { '2026-09': { thumbtack: 30000 } } }, { merge: true }));
  await assertSucceeds(getDoc(doc(alice, 'companies/co-a/owner_numbers/lead_spend')));
  await assertSucceeds(setDoc(doc(alice, 'companies/alice/owner_numbers/week_2026-10-04'), { decision: 'raise Thumbtack budget' }));
  await assertFails(getDoc(doc(coAdmin, 'companies/co-a/owner_numbers/lead_spend')));   // a company_admin is not the owner
  await assertFails(setDoc(doc(coAdmin, 'companies/co-a/owner_numbers/lead_spend'), { months: {} }));
  await assertFails(getDoc(doc(bob, 'companies/co-a/owner_numbers/lead_spend')));       // cross-tenant
  await assertFails(setDoc(doc(alice, 'companies/co-a/owner_numbers/referral_clicks_2026-10'), { clicks: 999 })); // server-written only
  await assertSucceeds(getDoc(doc(alice, 'companies/co-a/members/exist@x.com')));   // alice (sales_rep, co-a claim) reads own roster
  await assertFails(getDoc(doc(bob, 'companies/co-a/members/exist@x.com')));        // bob (co-b claim) cross-tenant denied
  await assertFails(setDoc(doc(coAdmin, 'companies/co-a/members/exist@x.com'), { status: 'disabled' }, { merge: true })); // claim grants READ only

  // 23e. companies DOC: create pinned to caller uid + plan/ownerId frozen
  //      (Settings sweep). alice owns companies/co-a (ownerId==alice.uid).
  await assertSucceeds(updateDoc(doc(alice, 'companies/co-a'), { name: 'Alice Roofing LLC' })); // benign owner edit OK
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { plan: 'enterprise' }));           // ❌ seat-paywall bypass frozen
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { ownerId: 'bob' }));               // ❌ provenance frozen
  await assertSucceeds(setDoc(doc(admin, 'companies/co-a'), { plan: 'growth' }, { merge: true })); // ✅ admin/webhook can set plan
  await assertFails(setDoc(doc(alice, 'companies/squatUid'), { ownerId: 'alice', name: 'squat' })); // ❌ create pinned to own uid
  await assertSucceeds(setDoc(doc(alice, 'companies/alice'), { ownerId: 'alice', name: 'Alice solo co' })); // ✅ own-uid create

  // 23e-2. Public-site publication (2026-10-04): status + sitePublished decide
  //        whether /sites/t/<id> serves a page on Jo's domain. Only the admin
  //        SDK (createCompany / publishTenantSite) may write them — an owner
  //        must not self-publish by client write, at create OR update.
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { sitePublished: true }));              // ❌ self-publish
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { sitePublishedAt: 'now' }));           // ❌ forged publish stamp
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { status: 'active' }));                 // ❌ status (the legacy gate) frozen too
  await assertFails(setDoc(doc(alice, 'companies/co-a'), { sitePublished: true }, { merge: true })); // ❌ merge-set same
  // Create-time (companies/bob and companies/dave don't exist yet — 23f
  // creates them below with the plain shape, which must still succeed).
  await assertFails(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', sitePublished: true })); // ❌ born published
  await assertFails(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', sitePublished: false })); // ❌ flag is admin-SDK-only either way
  await assertFails(setDoc(doc(dave, 'companies/dave'), { ownerId: 'dave', name: 'Dave Co', status: 'active' }));     // ❌ born status-active (legacy gate = published)
  await assertSucceeds(setDoc(doc(admin, 'companies/co-a'), { sitePublished: true }, { merge: true })); // ✅ admin SDK path (publishTenantSite)
  await assertSucceeds(updateDoc(doc(alice, 'companies/co-a'), { name: 'Alice Roofing' }));          // ✅ unrelated owner edit still fine with the flag present

  // 23e-3. siteSlug / siteSlugUpdatedAt (2026-10-23): only the setSiteSlug callable
  //        (format, reserved names, siteSlugs/{slug} uniqueness claim) may write
  //        them. A direct owner write skipped all of it and could duplicate a slug.
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { siteSlug: 'someone-elses' }));            // ❌ owner sets a slug directly
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { siteSlugUpdatedAt: 'now' }));              // ❌ forged slug stamp
  await assertFails(setDoc(doc(alice, 'companies/co-a'), { siteSlug: '<img src=x>' }, { merge: true })); // ❌ merge-set same
  await assertSucceeds(setDoc(doc(admin, 'companies/co-a'), { siteSlug: 'alice-roofing' }, { merge: true })); // ✅ platform-admin path (the callable itself uses the admin SDK, which skips rules)
  await assertFails(updateDoc(doc(alice, 'companies/co-a'), { siteSlug: 'another-one' }));              // ❌ still frozen once a slug exists
  await assertSucceeds(updateDoc(doc(alice, 'companies/co-a'), { name: 'Alice Roofing 2' }));            // ✅ unrelated owner edit still fine with a slug present
  // …and at CREATE (2026-11-14): a client-created company born with another
  // tenant's slug took over that tenant's site + leads in resolveCompanyByKey.
  await assertFails(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', siteSlug: 'alice-roofing' })); // ❌ born with a slug
  await assertFails(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', siteSlugUpdatedAt: 'now' }));  // ❌ born with a slug stamp

  // 23f. CRITICAL (audit 2026-09-15): the create branch pinned ownerId but
  //      never checked `plan` — the didNotChange(['plan','ownerId']) freeze
  //      right above only guards UPDATE, so a self-serve owner could squat
  //      their OWN companies/{uid} doc with plan:'enterprise' at CREATE
  //      time and keep it forever: createCompany's idempotent branch
  //      (existing.exists) only checks ownerId, never re-validates plan on
  //      re-call. createTeamInvite/assignSeats fall back to companies.plan
  //      whenever the tenant's own subscriptions doc isn't
  //      active/trialing/past_due — and createCompany seeds every self-serve
  //      tenant's subscriptions doc with status:'none' forever — so this was
  //      the PERMANENT seat-gate bypass for every free tenant, not a race.
  //      bob/dave have no companies/{uid} doc yet.
  await assertFails(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', plan: 'enterprise' })); // ❌ plan escalation at create
  await assertSucceeds(setDoc(doc(bob, 'companies/bob'), { ownerId: 'bob', name: 'Bob Roofing', plan: 'free' }));    // ✅ explicit free create still allowed
  await assertSucceeds(setDoc(doc(dave, 'companies/dave'), { ownerId: 'dave', name: 'Dave Co' }));                  // ✅ plan-absent create (admin-SDK shape) still allowed

  // 24. NEW-D11: saved reports — owners delete their OWN reports. The old
  //     rule was `allow update, delete: if isAdmin()`, so the My Reports
  //     delete button silently failed for every non-admin owner. Update
  //     stays admin-only (no client edit flow); cross-owner + anon delete
  //     stay blocked.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'reports/report-alice'), { userId: 'alice', name: 'Alice report', template: 'pipeline-health' });
    await setDoc(doc(db, 'reports/report-bob'),   { userId: 'bob',   name: 'Bob report',   template: 'rep-monthly' });
    // Team-visibility fixtures: alice's report carries her companyId (co-a); a
    // legacy report has no companyId.
    await setDoc(doc(db, 'reports/report-alice-co'),     { userId: 'alice', companyId: 'co-a', name: 'Alice co-a report', template: 'inspection' });
    await setDoc(doc(db, 'reports/report-alice-legacy'), { userId: 'alice', name: 'Alice legacy report', template: 'inspection' });
  });
  await assertFails(updateDoc(doc(alice, 'reports/report-alice'), { name: 'renamed' })); // update still admin-only
  await assertFails(deleteDoc(doc(alice, 'reports/report-bob')));                        // cross-owner delete blocked
  await assertFails(deleteDoc(doc(anon, 'reports/report-alice')));                       // anon delete blocked
  await assertSucceeds(deleteDoc(doc(alice, 'reports/report-alice')));                   // owner deletes own report
  // Team report visibility (this session): same-company members read a colleague's
  // report; cross-company denied; legacy (no companyId) stays owner-only.
  await assertSucceeds(getDoc(doc(coAdmin, 'reports/report-alice-co')));                   // carol (company_admin, co-a) reads alice's co-a report
  await assertSucceeds(getDoc(doc(alice, 'reports/report-alice-co')));                   // owner still reads own
  await assertFails(getDoc(doc(bob, 'reports/report-alice-co')));                        // bob (co-b) — different company, denied
  await assertSucceeds(getDoc(doc(alice, 'reports/report-alice-legacy')));               // owner reads own legacy report
  await assertFails(getDoc(doc(coAdmin, 'reports/report-alice-legacy')));                  // legacy has no companyId → not team-visible
  await assertSucceeds(setDoc(doc(alice, 'reports/report-new'), { userId: 'alice', companyId: 'co-a', name: 'New', template: 'inspection' })); // create with companyId

  // 24b. PINS — team territory map (2026-07-08). Pins carry the creator's
  //      companyId so same-company members see ONE shared map (mirrors
  //      /reports). Legacy pins (no companyId) stay owner-only; create must
  //      pin companyId to the caller's own tenant.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'pins/pin-alice-co'),     { userId: 'alice', companyId: 'co-a', lat: 39.1, lng: -84.1, status: 'signed' });
    await setDoc(doc(db, 'pins/pin-alice-legacy'), { userId: 'alice', lat: 39.2, lng: -84.2, status: 'interested' });
    await setDoc(doc(db, 'pins/pin-bob-co'),       { userId: 'bob',   companyId: 'co-b', lat: 40.0, lng: -85.0, status: 'not-home' });
  });
  // Read: same-company sees a colleague's pin; cross-company denied; legacy owner-only.
  await assertSucceeds(getDoc(doc(coAdmin, 'pins/pin-alice-co')));   // carol (company_admin, co-a) sees alice's co-a pin
  await assertSucceeds(getDoc(doc(alice,   'pins/pin-alice-co')));   // owner reads own
  await assertFails(getDoc(doc(bob,        'pins/pin-alice-co')));   // bob (co-b) — different company, denied
  await assertSucceeds(getDoc(doc(alice,   'pins/pin-alice-legacy')));// owner reads own legacy pin
  await assertFails(getDoc(doc(coAdmin,    'pins/pin-alice-legacy')));// legacy has no companyId → not team-visible
  // Create: companyId must be present AND the caller's own tenant.
  await assertSucceeds(setDoc(doc(alice, 'pins/pin-new-ok'),    { userId: 'alice', companyId: 'co-a', lat: 39.3, lng: -84.3, status: 'callback' })); // own tenant
  await assertFails(setDoc(doc(alice,    'pins/pin-new-noco'),  { userId: 'alice', lat: 39.4, lng: -84.4, status: 'callback' }));                    // missing companyId
  await assertFails(setDoc(doc(alice,    'pins/pin-new-xco'),   { userId: 'alice', companyId: 'co-b', lat: 39.5, lng: -84.5, status: 'callback' })); // foreign tenant
  // Update / delete: owner or same-company admin; cross-company blocked.
  await assertSucceeds(updateDoc(doc(coAdmin, 'pins/pin-alice-co'), { status: 'do-not-knock' })); // company_admin curates shared territory
  await assertFails(updateDoc(doc(bob,        'pins/pin-alice-co'), { status: 'signed' }));        // cross-company update blocked
  await assertFails(updateDoc(doc(alice,      'pins/pin-alice-co'), { companyId: 'co-b' }));       // provenance frozen: owner can't repoint companyId to a victim tenant
  await assertFails(deleteDoc(doc(bob,        'pins/pin-alice-co')));                              // cross-company delete blocked
  await assertSucceeds(deleteDoc(doc(alice,   'pins/pin-alice-co')));                              // owner deletes own pin

  // 24c. TERRITORY ZONES — persisted, team-shared canvassing areas (2026-07-08).
  //      Same shape as /pins: same-company read, owner/same-company-admin write,
  //      companyId pinned to the caller's tenant on create.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'zones/zone-alice-co'), { userId: 'alice', companyId: 'co-a', name: 'North', color: '#4A9EFF', points: [{ lat: 39, lng: -84 }, { lat: 39.1, lng: -84 }, { lat: 39, lng: -84.1 }] });
    await setDoc(doc(db, 'zones/zone-bob-co'),   { userId: 'bob',   companyId: 'co-b', name: 'South', color: '#22C55E', points: [{ lat: 40, lng: -85 }, { lat: 40.1, lng: -85 }, { lat: 40, lng: -85.1 }] });
  });
  await assertSucceeds(getDoc(doc(coAdmin, 'zones/zone-alice-co')));   // same-company admin sees the tenant's territory
  await assertSucceeds(getDoc(doc(alice,   'zones/zone-alice-co')));   // owner reads own
  await assertFails(getDoc(doc(bob,        'zones/zone-alice-co')));   // cross-company denied
  await assertSucceeds(setDoc(doc(alice, 'zones/zone-new-ok'), { userId: 'alice', companyId: 'co-a', name: 'East', color: '#D4A017', points: [{ lat: 39, lng: -84 }, { lat: 39.1, lng: -84 }, { lat: 39, lng: -84.1 }] })); // own tenant
  await assertFails(setDoc(doc(alice,    'zones/zone-new-noco'), { userId: 'alice', name: 'NoCo', color: '#D4A017', points: [] }));                    // missing companyId
  await assertFails(setDoc(doc(alice,    'zones/zone-new-xco'),  { userId: 'alice', companyId: 'co-b', name: 'X', color: '#D4A017', points: [] }));    // foreign tenant
  await assertSucceeds(updateDoc(doc(coAdmin, 'zones/zone-alice-co'), { name: 'North (reassigned)' })); // admin curates
  await assertFails(updateDoc(doc(bob,        'zones/zone-alice-co'), { name: 'hijack' }));              // cross-company update blocked
  await assertFails(updateDoc(doc(alice,      'zones/zone-alice-co'), { companyId: 'co-b' }));           // provenance frozen: owner can't repoint companyId
  await assertSucceeds(deleteDoc(doc(alice,   'zones/zone-alice-co')));                                  // owner deletes own zone

  // 25. NEW-D40a: drawings. The lead-linked subcollection
  //     (leads/{leadId}/drawings) has long had owner rules, but the
  //     top-level /drawings collection — the draw tool's fallback for
  //     drawings saved with no matching lead — had NO block, so
  //     default-deny failed every unlinked save and load. Exercise the
  //     exact client query shapes from maps-routing.js.
  const { collection, query, where, orderBy, limit, getDocs, addDoc } = require('firebase/firestore');

  // Roof Rep (the sales game, 2026-10-03). The career save is owner-only — not
  // even a company admin reads it. The crew board is readable inside the
  // company only, and a rep writes only their OWN row, stamped with their OWN
  // companyId, carrying only the board's fields.
  await assertSucceeds(setDoc(doc(alice, 'roofRep/alice'), { save: { v: 2, day: 3, xp: 240 }, at: 1 }));
  await assertSucceeds(getDoc(doc(alice, 'roofRep/alice')));
  await assertFails(getDoc(doc(coAdmin, 'roofRep/alice')));
  await assertFails(setDoc(doc(bob, 'roofRep/alice'), { save: { v: 2, day: 99 }, at: 1 }));
  const rrRow = { xp: 240, level: 2, title: 'Door Knocker', weekKey: '2026-09-28', weekXp: 240, bestDay: 180, days: 2, cleanDays: 2, collected: 0, badges: 1, avatar: { skin: 1 }, name: 'Alice', at: 1 };
  await assertSucceeds(setDoc(doc(alice, 'roofRepScores/alice'), Object.assign({}, rrRow, { companyId: 'co-a' })));
  await assertFails(setDoc(doc(alice, 'roofRepScores/alice'), Object.assign({}, rrRow, { companyId: 'co-b' })));
  await assertFails(setDoc(doc(alice, 'roofRepScores/alice'), Object.assign({}, rrRow, { companyId: 'co-a', role: 'admin' })));
  await assertFails(setDoc(doc(bob, 'roofRepScores/alice'), Object.assign({}, rrRow, { companyId: 'co-b' })));
  await assertSucceeds(getDoc(doc(coAdmin, 'roofRepScores/alice')));
  await assertFails(getDoc(doc(bob, 'roofRepScores/alice')));
  await assertSucceeds(getDocs(query(collection(coAdmin, 'roofRepScores'), where('companyId', '==', 'co-a'))));
  await assertFails(getDocs(query(collection(bob, 'roofRepScores'), where('companyId', '==', 'co-a'))));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'drawings/draw-alice'),
      { userId: 'alice', leadId: '_unlinked_alice', version: 1, address: '1 Test St' });
    await setDoc(doc(db, 'drawings/draw-bob'),
      { userId: 'bob', leadId: '_unlinked_bob', version: 1, address: '2 Test St' });
    await setDoc(doc(db, 'leads/leadA/drawings/d1'),
      { userId: 'alice', leadId: 'leadA', version: 1, address: '3 Test St' });
  });
  // ✅ unlinked load: owner-filtered query (loadDrawingFromCustomer shape)
  await assertSucceeds(getDocs(query(collection(alice, 'drawings'),
    where('userId', '==', 'alice'), orderBy('version', 'desc'), limit(1))));
  // ✅ unlinked save: create with self-stamped userId (saveDrawingToCustomer shape)
  await assertSucceeds(addDoc(collection(alice, 'drawings'),
    { userId: 'alice', leadId: '_unlinked_alice', version: 2, address: '1 Test St' }));
  // ❌ create stamped with someone else's userId → blocked
  await assertFails(addDoc(collection(alice, 'drawings'),
    { userId: 'bob', leadId: '_unlinked_bob', version: 9, address: 'forged' }));
  // ❌ cross-owner direct read + unfiltered collection scan → blocked
  await assertFails(getDoc(doc(alice, 'drawings/draw-bob')));
  await assertFails(getDocs(query(collection(alice, 'drawings'),
    orderBy('version', 'desc'), limit(1))));
  // ❌ anon read → blocked
  await assertFails(getDoc(doc(anon, 'drawings/draw-alice')));
  // ✅ owner deletes their own unlinked drawing
  await assertSucceeds(deleteDoc(doc(alice, 'drawings/draw-alice')));
  // ✅ lead-linked load regression: owner queries the subcollection with
  //    orderBy(version) — no userId clause; ownership proves via the
  //    parent-lead get() in the existing rule.
  await assertSucceeds(getDocs(query(collection(alice, 'leads/leadA/drawings'),
    orderBy('version', 'desc'), limit(1))));
  // ❌ same query from a non-owner of the lead → blocked
  await assertFails(getDocs(query(collection(bob, 'leads/leadA/drawings'),
    orderBy('version', 'desc'), limit(1))));

  // 26. EXPENSES (company-shared spend ledger). Feeds per-job margin +
  //     supplier-spend reports. Ownership pins to the caller's own tenant
  //     (like /leads); reads follow the recordings/leaderboard precedent
  //     (owner + same-company staff + platform admin); audit fields are
  //     immutable. Seed via the rule-respecting create path so the rules
  //     themselves are exercised end-to-end.
  function expDoc(uid, companyId, leadId, supplier) {
    return {
      userId: uid, companyId: companyId, leadId: leadId, category: 'materials',
      costType: 'direct', supplier: supplier, amountCents: 12345, currency: 'USD',
      date: new Date(), note: '', receiptStoragePath: null, receiptDocRef: null,
      source: 'manual', needsReview: false,
      createdAt: new Date(), createdBy: uid, updatedAt: new Date()
    };
  }
  // ✅ rep creates her own expense, pinned to her tenant
  await assertSucceeds(setDoc(doc(alice, 'expenses/exp-alice'), expDoc('alice', 'co-a', 'leadA', 'ABC Supply')));
  // ✅ bob creates his own (co-b) — used for cross-tenant read assertions
  await assertSucceeds(setDoc(doc(bob, 'expenses/exp-bob'), expDoc('bob', 'co-b', 'leadB', 'Beacon')));
  // ❌ create stamped with someone else's userId → blocked
  await assertFails(setDoc(doc(alice, 'expenses/forge-uid'), expDoc('bob', 'co-a', 'leadA', 'forged')));
  // ❌ create pinned to a FOREIGN tenant → blocked (can't pollute co-b rollups)
  await assertFails(setDoc(doc(alice, 'expenses/forge-co'), expDoc('alice', 'co-b', 'leadA', 'forged')));
  // ❌ create with no companyId → blocked (companyId is an invariant)
  await assertFails(setDoc(doc(alice, 'expenses/no-co'),
    { userId: 'alice', category: 'materials', costType: 'direct', amountCents: 100, date: new Date() }));
  // ── validExpenseMoney(): the ledger can't be forged with junk money ──
  // ❌ negative amountCents → blocked (floor at 0)
  await assertFails(setDoc(doc(alice, 'expenses/bad-neg'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'ABC Supply'), { amountCents: -500 })));
  // ❌ non-integer amountCents (dollars mistaken for cents) → blocked
  await assertFails(setDoc(doc(alice, 'expenses/bad-float'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'ABC Supply'), { amountCents: 12.5 })));
  // ❌ forged costType (only 'direct'|'overhead' feed the job-cost/overhead rollups) → blocked
  await assertFails(setDoc(doc(alice, 'expenses/bad-ct'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'ABC Supply'), { costType: 'refund' })));
  // ❌ negative taxCents → blocked
  await assertFails(setDoc(doc(alice, 'expenses/bad-tax'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'ABC Supply'), { taxCents: -1 })));
  // ✅ a valid taxCents is accepted (proves the guard isn't over-broad)
  await assertSucceeds(setDoc(doc(alice, 'expenses/ok-tax'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'ABC Supply'), { taxCents: 825 })));
  // ── Receipt sorter (2026-10-18): kept line items + review state ──
  await assertSucceeds(setDoc(doc(alice, 'expenses/ok-items'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'Home Depot'), { items: [{ sku: '1', desc: 'Drip Edge', qty: 2, unitCents: 500 }], reviewState: 'unsorted' })));
  await assertFails(setDoc(doc(alice, 'expenses/bad-state'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'Home Depot'), { reviewState: 'whatever' })));
  await assertFails(setDoc(doc(alice, 'expenses/bad-items-type'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'Home Depot'), { items: 'lots' })));
  await assertFails(setDoc(doc(alice, 'expenses/bad-items-size'),
    Object.assign(expDoc('alice', 'co-a', 'leadA', 'Home Depot'), { items: new Array(61).fill({ desc: 'x', qty: 1, unitCents: 1 }) })));
  // the rep can move a receipt through the review states on their own expense
  await assertSucceeds(updateDoc(doc(alice, 'expenses/ok-items'), { reviewState: 'assigned', leadId: 'leadA' }));
  await assertFails(updateDoc(doc(alice, 'expenses/ok-items'), { reviewState: 'nonsense' }));
  // ── Cash payouts (2026-10-19): method + bounded audit trail ──
  const payoutDoc = (extra) => Object.assign(expDoc('alice', 'co-a', 'leadA', 'Sample Crew'),
    { category: 'subcontractor', source: 'cash_payout', paymentMethod: 'cash', editLog: [] }, extra || {});
  await assertSucceeds(setDoc(doc(alice, 'expenses/payout-ok'), payoutDoc()));
  await assertSucceeds(setDoc(doc(alice, 'expenses/payout-nojob'), payoutDoc({ leadId: null })));
  await assertFails(setDoc(doc(alice, 'expenses/payout-bad-method'), payoutDoc({ paymentMethod: 'bitcoin' })));
  await assertFails(setDoc(doc(alice, 'expenses/payout-bad-log'), payoutDoc({ editLog: 'none' })));
  await assertFails(setDoc(doc(alice, 'expenses/payout-big-log'), payoutDoc({ editLog: new Array(26).fill({ note: 'x' }) })));
  // the writer can void with an audit entry; the amount stays a valid int
  await assertSucceeds(updateDoc(doc(alice, 'expenses/payout-ok'), { deleted: true, editLog: [{ at: 1, by: 'alice', what: 'void', note: 'paid twice' }] }));
  await assertFails(updateDoc(doc(alice, 'expenses/payout-nojob'), { paymentMethod: 'barter' }));
  // ── paidFrom + receiptUrl + bulk import (flag costsPaidFrom, 2026-11-03) ──
  const paidDoc = (extra) => Object.assign(expDoc('alice', 'co-a', 'leadA', 'Sample Supply'), { source: 'import', paidFrom: 'business_credit_card', receiptUrl: 'https://drive.google.com/file/d/sample123/view' }, extra || {});
  await assertSucceeds(setDoc(doc(alice, 'expenses/paid-ok'), paidDoc()));
  const noUrlDoc = paidDoc(); delete noUrlDoc.receiptUrl;
  await assertSucceeds(setDoc(doc(alice, 'expenses/paid-no-url'), noUrlDoc));
  for (const pf of ['business_credit_card', 'business_debit_card', 'personal_card', 'cash', 'atm', 'check', 'other']) {
    await assertSucceeds(setDoc(doc(alice, 'expenses/paid-enum-' + pf), paidDoc({ paidFrom: pf })));
  }
  await assertFails(setDoc(doc(alice, 'expenses/paid-bad-enum'), paidDoc({ paidFrom: 'venmo' })));
  await assertFails(setDoc(doc(alice, 'expenses/paid-bad-type'), paidDoc({ paidFrom: 7 })));
  await assertFails(setDoc(doc(alice, 'expenses/paid-url-http'), paidDoc({ receiptUrl: 'http://drive.google.com/x' })));
  await assertFails(setDoc(doc(alice, 'expenses/paid-url-js'), paidDoc({ receiptUrl: 'javascript:alert(1)' })));
  await assertFails(setDoc(doc(alice, 'expenses/paid-url-long'), paidDoc({ receiptUrl: 'https://example.com/' + 'a'.repeat(490) })));
  await assertSucceeds(setDoc(doc(alice, 'expenses/paid-url-max'), paidDoc({ receiptUrl: 'https://example.com/' + 'a'.repeat(480) })));
  await assertFails(setDoc(doc(alice, 'expenses/paid-url-num'), paidDoc({ receiptUrl: 42 })));
  // update path validates too
  await assertFails(updateDoc(doc(alice, 'expenses/paid-ok'), { paidFrom: 'bitcoin' }));
  await assertSucceeds(updateDoc(doc(alice, 'expenses/paid-ok'), { paidFrom: 'cash' }));
  // a rep still cannot import into a foreign tenant
  await assertFails(setDoc(doc(alice, 'expenses/paid-foreign'), paidDoc({ companyId: 'co-b' })));
  // ── credits / refunds / returns / adjustments (flag costCredits, 2026-11-03) ──
  // A credit is its own row; amountCents stays positive; entryType is a 3-word enum;
  // relatedExpenseId must be a short id of a row that exists in the SAME tenant; entryType
  // and relatedExpenseId are write-once (no rewriting a cost into a credit after the fact).
  const crDoc = (extra) => Object.assign(expDoc('alice', 'co-a', 'leadA', 'Sample Supply'), { source: 'import', entryType: 'credit', amountCents: 101784, creditRef: 'CM-90001', reason: 'returned bundles' }, extra || {});
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-orig'), expDoc('alice', 'co-a', 'leadA', 'Sample Supply')));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-ok'), crDoc()));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-related-ok'), crDoc({ relatedExpenseId: 'cr-orig' })));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-adjustment'), crDoc({ entryType: 'adjustment' })));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-cost-word'), crDoc({ entryType: 'cost' })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-bad-enum'), crDoc({ entryType: 'refund' })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-bad-type'), crDoc({ entryType: 7 })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-zero'), crDoc({ amountCents: 0 })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-negative'), crDoc({ amountCents: -101784 })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-adj-zero'), crDoc({ entryType: 'adjustment', amountCents: 0 })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-rel-missing'), crDoc({ relatedExpenseId: 'no-such-expense' })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-rel-num'), crDoc({ relatedExpenseId: 42 })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-rel-empty'), crDoc({ relatedExpenseId: '' })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-rel-long'), crDoc({ relatedExpenseId: 'L'.repeat(129) })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-rel-slash'), crDoc({ relatedExpenseId: 'cr-orig/x' })));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-ref-max'), crDoc({ creditRef: 'a'.repeat(80) })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-ref-long'), crDoc({ creditRef: 'a'.repeat(81) })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-ref-num'), crDoc({ creditRef: 5 })));
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-reason-max'), crDoc({ reason: 'r'.repeat(500) })));
  await assertFails(setDoc(doc(alice, 'expenses/cr-reason-long'), crDoc({ reason: 'r'.repeat(501) })));
  // write-once on update: a cost cannot be turned into a credit, a credit cannot be re-pointed
  await assertFails(updateDoc(doc(alice, 'expenses/cr-orig'), { entryType: 'credit' }));
  await assertFails(updateDoc(doc(alice, 'expenses/cr-orig'), { relatedExpenseId: 'cr-ok' }));
  await assertFails(updateDoc(doc(alice, 'expenses/cr-ok'), { entryType: 'cost' }));
  await assertFails(updateDoc(doc(alice, 'expenses/cr-related-ok'), { relatedExpenseId: 'cr-ok' }));
  await assertSucceeds(updateDoc(doc(alice, 'expenses/cr-ok'), { reason: 'returned 12 bundles' }));
  await assertFails(updateDoc(doc(alice, 'expenses/cr-ok'), { amountCents: 0 }));
  // an old row with none of the new keys still saves and edits exactly as before
  await assertSucceeds(setDoc(doc(alice, 'expenses/cr-legacy'), expDoc('alice', 'co-a', 'leadA', 'Sample Supply')));
  await assertSucceeds(updateDoc(doc(alice, 'expenses/cr-legacy'), { note: 'edited' }));
  // ── Sub payments sorter (2026-10-19): proof paths + "Not a job cost" ──
  const subPay = (extra) => Object.assign(expDoc('alice', 'co-a', 'leadA', 'Sample Crew'),
    { category: 'subcontractor', source: 'sub_payments', paymentMethod: 'check', subId: 'sub1', notJobCost: false, proofPaths: ['receipts/alice/sub-proofs/1_a.jpg'], editLog: [] }, extra || {});
  await assertSucceeds(setDoc(doc(alice, 'expenses/sp-ok'), subPay()));
  await assertSucceeds(setDoc(doc(alice, 'expenses/sp-nojob'), subPay({ leadId: null, proofPaths: [] })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proofs-str'), subPay({ proofPaths: 'receipts/alice/x.jpg' })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proofs-big'), subPay({ proofPaths: new Array(11).fill('receipts/alice/sub-proofs/x.jpg') })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-notjob-str'), subPay({ notJobCost: 'yes' })));
  // the writer answers "Not a job cost", picks a job later, adds proof, voids; each with an audit entry
  await assertSucceeds(updateDoc(doc(alice, 'expenses/sp-nojob'), { costType: 'overhead', notJobCost: true, editLog: [{ at: 1, by: 'alice', what: 'not-a-job-cost', note: 'overhead' }] }));
  await assertSucceeds(updateDoc(doc(alice, 'expenses/sp-nojob'), { costType: 'direct', notJobCost: false, leadId: 'leadA', jobId: null, proofPaths: ['receipts/alice/sub-proofs/2_b.jpg'] }));
  await assertFails(updateDoc(doc(alice, 'expenses/sp-nojob'), { proofPaths: new Array(11).fill('receipts/alice/sub-proofs/x.jpg') }));
  await assertSucceeds(updateDoc(doc(alice, 'expenses/sp-ok'), { deleted: true, editLog: [{ at: 2, by: 'alice', what: 'void', note: 'entered twice' }] }));
  // ── Customer payment backfill (2026-10-19): a finished, quiet customer + a backfill invoice.
  //    OWNER SIDE ONLY at the rules layer (platform admin, company_admin, solo operator): a rep or manager cannot write or edit the markers.
  const dropUndef = (o) => { Object.keys(o).forEach((k) => { if (o[k] === undefined) delete o[k]; }); return o; };
  const bfLead = (uid, cid, extra) => dropUndef(Object.assign({ userId: uid, companyId: cid, meter: 'import', firstName: 'Zed', lastName: 'Sample', address: '3 New Ln', stage: 'closed', stageRole: 'won', jobType: 'cash', source: 'Other',
    paymentBackfill: true, completedBackfill: { date: '2026-10-01', quiet: true, reason: 'payment_backfill' }, stageHistory: [{ to: 'install_complete', backfill: true }], deleted: false }, extra || {}));
  // a NEW invoice carries no money (the CRM makes it draft, then Record Payment appends the payment)
  const newInv = (uid, cid, lead, extra) => dropUndef(Object.assign({ createdBy: uid, companyId: cid, leadId: lead, createdAt: 3, source: 'backfill', backfilled: true, backfillKey: 'k1', status: 'draft', total: 5340, amountPaid: 0, balanceDue: 5340, payments: [] }, extra || {}));
  const payEntry = (extra) => dropUndef(Object.assign({ amount: 5340, at: new Date(), method: 'check', reference: '1042', paymentId: 'bf_k1', recordedBy: 'alice' }, extra || {}));   // recordedBy = the caller (alice by default)
  const paidPatch = (entry, extra) => Object.assign({ amountPaid: 5340, balanceDue: 0, status: 'paid', payments: [entry] }, extra || {});
  const mgrBf = env.authenticatedContext('mgr-bf', { role: 'manager', companyId: 'co-a' }).firestore();
  await assertSucceeds(setDoc(doc(coAdmin, 'leads/bf-lead'), bfLead('carol', 'co-a')));                       // the owner side may
  await assertSucceeds(setDoc(doc(solo, 'leads/bf-solo'), bfLead('solo1', 'solo1')));                        // a solo operator is the owner
  await assertFails(setDoc(doc(alice, 'leads/bf-rep'), bfLead('alice', 'co-a')));                             // a sales rep may not write paymentBackfill
  await assertSucceeds(setDoc(doc(alice, 'leads/not-bf'), bfLead('alice', 'co-a', { paymentBackfill: undefined })));  // an ordinary lead is unchanged
  await assertFails(setDoc(doc(coAdmin, 'leads/bf-confirmed'), bfLead('carol', 'co-a', { confirmedSource: 'referral' })));   // the source is never guessed on create
  await assertFails(setDoc(doc(coAdmin, 'leads/bf-job'), bfLead('carol', 'co-a', { activeJobId: 'j1' })));               // the job is made by the server mirror
  await assertFails(setDoc(doc(coAdmin, 'leads/bf-consent'), bfLead('carol', 'co-a', { tcpaConsent: true })));           // no texting consent can be written
  await assertFails(setDoc(doc(coAdmin, 'leads/bf-tenant'), bfLead('carol', 'co-b')));
  await assertFails(setDoc(doc(viewer, 'leads/bf-viewer'), bfLead('vic', 'co-v')));                           // a viewer cannot add a customer
  await assertFails(updateDoc(doc(coAdmin, 'leads/bf-lead'), { paymentBackfill: false }));                    // never toggled after create

  // invoices: create
  await assertSucceeds(setDoc(doc(coAdmin, 'invoices/bf-inv'), newInv('carol', 'co-a', 'bf-lead')));
  await assertFails(setDoc(doc(alice, 'invoices/bf-inv-rep'), newInv('alice', 'co-a', 'not-bf')));              // a rep cannot mint a backfill invoice
  await assertFails(setDoc(doc(mgrBf, 'invoices/bf-inv-mgr'), newInv('mgr-bf', 'co-a', 'not-bf')));            // nor a manager
  await assertFails(setDoc(doc(alice, 'invoices/bf-inv-rep3'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, paymentBackfill: true })));
  await assertSucceeds(setDoc(doc(alice, 'invoices/plain-inv'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined })));   // a rep still makes ordinary invoices
  await assertFails(setDoc(doc(alice, 'invoices/forged-paid'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, status: 'paid', amountPaid: 5340, balanceDue: 0 })));          // no already-paid invoice
  await assertFails(setDoc(doc(alice, 'invoices/forged-pay'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, payments: [payEntry()] })));                                          // no invoice born with a payment
  await assertFails(setDoc(doc(alice, 'invoices/forged-amt'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, amountPaid: 100 })));
  await assertFails(setDoc(doc(alice, 'invoices/forged-status'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, status: 'paid' })));   // "paid" alone, with no money, is refused too
  await assertFails(setDoc(doc(viewer, 'invoices/bf-inv-viewer'), newInv('vic', 'co-v', 'x')));
  await assertFails(setDoc(doc(coAdmin, 'invoices/bf-inv-forge'), newInv('carol', 'co-a', 'leadB-not-mine')));

  // invoices: Record Payment appends ONE valid entry and amountPaid moves by exactly that amount
  await assertSucceeds(updateDoc(doc(alice, 'invoices/plain-inv'), paidPatch(payEntry({ paymentId: 'p1' }))));                 // the owner's legitimate flow still works
  const bfEntry = payEntry({ recordedBy: 'carol' });
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/bf-inv'), paidPatch(bfEntry)));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/bf-inv'), { payments: [Object.assign({}, bfEntry, { proofStoragePath: 'payment-proofs/carol/bf-inv/1_a.jpg' })] }));   // same length (a proof) is fine
  // negative: every way to forge a payment is denied (each on a fresh draft invoice)
  const fresh = async (id) => { await assertSucceeds(setDoc(doc(alice, 'invoices/' + id), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined }))); return doc(alice, 'invoices/' + id); };
  await assertFails(updateDoc(await fresh('f1'), paidPatch(payEntry({ amount: '5340' }))));                        // a string amount
  await assertFails(updateDoc(await fresh('f2'), paidPatch(payEntry({ amount: 0 }), { amountPaid: 0 })));         // zero
  await assertFails(updateDoc(await fresh('f3'), paidPatch(payEntry({ amount: -5 }), { amountPaid: -5 })));       // negative
  await assertFails(updateDoc(await fresh('f4'), paidPatch(payEntry({ at: new Date(Date.now() + 10 * 86400000) }))));   // in the future
  await assertFails(updateDoc(await fresh('f5'), paidPatch(payEntry({ at: new Date(2010, 0, 1) }))));             // absurdly old
  await assertFails(updateDoc(await fresh('f6'), paidPatch(payEntry({ at: '2026-10-03' }))));                      // a string date
  await assertFails(updateDoc(await fresh('f7'), paidPatch(payEntry({ method: 'bitcoin' }))));                     // not a payment method
  await assertFails(updateDoc(await fresh('f8'), paidPatch(payEntry(), { amountPaid: 999999 })));                  // amountPaid does not match the entry
  await assertFails(updateDoc(await fresh('f9'), { status: 'paid', amountPaid: 5340, balanceDue: 0, payments: [payEntry(), payEntry({ paymentId: 'p2' })] }));   // two at once
  await assertFails(updateDoc(await fresh('f10'), { status: 'paid', amountPaid: 5340, balanceDue: 0 }));          // "paid" with no payment entry still moves amountPaid with nothing behind it? (amount-only forgery has no entry: caught by the sum check on growth only)
  // the "paid" bypass (review round 3): status / paidAt / lastPaymentAt cannot be typed in; existing entries are never rewritten
  const daysAgo = (n) => new Date(Date.now() - n * 86400000);
  await assertFails(updateDoc(await fresh('g1'), { status: 'paid', balanceDue: 0, paidAt: daysAgo(5), lastPaymentAt: daysAgo(5) }));   // no money, "paid 5 days ago"
  await assertFails(updateDoc(await fresh('g2'), { status: 'paid' }));                                            // "paid" alone
  await assertFails(updateDoc(await fresh('g3'), { paidAt: daysAgo(5) }));                                        // a date alone
  await assertFails(updateDoc(await fresh('g4'), { lastPaymentAt: daysAgo(5) }));
  await assertFails(updateDoc(await fresh('g5'), paidPatch(payEntry(), { paidAt: daysAgo(5) })));                 // a real entry, but paidAt is not that entry's date
  await assertFails(updateDoc(await fresh('g5b'), paidPatch(payEntry(), { lastPaymentAt: daysAgo(5) })));
  const when = new Date();
  await assertSucceeds(updateDoc(await fresh('g6'), paidPatch(payEntry({ at: when }), { paidAt: when, lastPaymentAt: when })));   // what Record Payment writes
  const g6 = doc(alice, 'invoices/g6');
  await assertFails(updateDoc(g6, { payments: [payEntry({ at: daysAgo(5) })] }));                                // same-size date rewrite
  await assertFails(updateDoc(g6, { payments: [payEntry({ at: when, amount: 1 })] }));                           // amount rewrite
  await assertFails(updateDoc(g6, { payments: [payEntry({ at: when, method: 'cash' })] }));                      // method rewrite
  await assertSucceeds(updateDoc(g6, { payments: [payEntry({ at: when, depositedTo: 'chase_business', proofStoragePath: 'payment-proofs/alice/g6/1_a.jpg' })] }));   // a proof / deposit account is fine
  // the send lock: a paid invoice goes 'sending' and is restored; nobody can use the restore path to claim 'paid'
  await assertSucceeds(updateDoc(g6, { status: 'sending', sendingPriorStatus: 'paid', sendingAt: new Date() }));
  await assertSucceeds(updateDoc(g6, { status: 'paid' }));
  await assertFails(updateDoc(await fresh('h0'), { status: 'sending', sendingPriorStatus: 'paid', sendingAt: new Date() }));   // a draft cannot claim a prior 'paid'
  await assertSucceeds(updateDoc(await fresh('h3'), { status: 'sending', sendingPriorStatus: 'draft', sendingAt: new Date() }));
  await assertFails(updateDoc(doc(alice, 'invoices/h3'), { status: 'paid' }));
  // Undo is gone (Joe, 2026-11-14): no browser removes a payment, not its recorder and not the owner side. A mistake is
  // fixed with the owner-only Reverse payment (functions/payment-reversal.js), which keeps the history.
  await assertSucceeds(updateDoc(await fresh('h1'), paidPatch(payEntry({ recordedBy: 'alice' }))));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/h1'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));   // a manager cannot remove someone else's payment
  await assertFails(updateDoc(doc(alice, 'invoices/h1'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));    // alice cannot undo her own newest any more
  await assertSucceeds(updateDoc(await fresh('h2'), paidPatch(payEntry({ recordedBy: 'alice' }))));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/h2'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));  // nor the owner side
  await assertFails(updateDoc(doc(solo, 'invoices/h2'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));
  // the platform admin keeps its bypass for everything EXCEPT money: payments, amountPaid, balanceDue, paidAt, lastPaymentAt,
  // depositPaid and the move into / out of 'paid' (Joe, 2026-11-14: even the top-level account leaves a trail on money)
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { amountPaid: 99999 }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { balanceDue: 1 }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { payments: [payEntry({ recordedBy: 'alice' }), payEntry({ recordedBy: 'joe', paymentId: 'pz' })], amountPaid: 10680 }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { status: 'sent' }));      // h2 is 'paid': leaving 'paid' is money too
  await assertSucceeds(updateDoc(doc(admin, 'invoices/h2'), { notes: 'admin note' }));   // control: a non-money edit still passes
  await assertSucceeds(updateDoc(doc(admin, 'invoices/h3'), { notes: 'admin note' }));
  // ...and the rest of what moves money or its trail is frozen for the admin too (security review, 2026-11-14)
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { total: 1 }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { deleted: true }));                 // a void with no note, out of Collected
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { companyId: 'co-b' }));             // moving the money to another tenant
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { createdBy: 'joe' }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { stripeCreditKeys: [] }));          // Stripe idempotency: re-credit the same charge
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { paidIntentIds: [] }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { supersededPayments: [] }));
  await assertFails(updateDoc(doc(admin, 'invoices/h2'), { refunds: [{ amount: 1, at: new Date() }] }));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/adm-part'), { createdBy: 'alice', companyId: 'co-a', status: 'partial', total: 500, amountPaid: 100, balanceDue: 400, payments: [payEntry({ amount: 100 })], createdAt: 1 }); });
  await assertFails(updateDoc(doc(admin, 'invoices/adm-part'), { status: 'void' }));          // out of A/R
  await assertFails(updateDoc(doc(admin, 'invoices/adm-part'), { status: 'cancelled' }));
  await assertSucceeds(updateDoc(doc(admin, 'invoices/adm-part'), { status: 'overdue', notes: 'x' }));   // control: a non-money status word still passes
  // The server-only money fields are frozen for EVERY browser, on update and on create (refunds come from Stripe; the
  // idempotency keys stop a charge being credited twice).
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/srv-keys'), { createdBy: 'alice', companyId: 'co-a', status: 'paid', total: 500, amountPaid: 500, balanceDue: 0, payments: [payEntry({ amount: 500 })], stripeCreditKeys: ['ch_1'], paidIntentIds: ['pi_1'], refunds: [{ amount: 100, at: new Date(), status: 'succeeded' }], refundedTotal: 100, createdAt: 1 }); });
  await assertFails(updateDoc(doc(alice, 'invoices/srv-keys'), { refunds: [{ amount: 40000, at: new Date() }] }));
  await assertFails(updateDoc(doc(alice, 'invoices/srv-keys'), { refunds: [] }));
  // (refundedTotal / supersededPayments / reconciliations / paidIntentIds are not frozen on this branch: the update rule sits at the expression
  //  budget, refundedTotal is display-only (no Collected / A/R reader uses it), and the other two only steer catch-up matching.)
  await assertFails(updateDoc(doc(alice, 'invoices/srv-keys'), { stripeCreditKeys: [] }));
  // (paidIntentIds is not frozen on this branch yet: each extra key costs an expression and the 12-payment append sits at the
  //  1000 budget. Follow-up: move the server-only money fields into a server-only doc. See NEXT_SESSION-2026-11-14-money-path.)
  await assertFails(updateDoc(doc(coAdmin, 'invoices/srv-keys'), { refunds: [] }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/srv-keys'), { notes: 'control' }));
  const bornWith = (k, v) => setDoc(doc(alice, 'invoices/born-' + k), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, status: 'sent', [k]: v }));
  await assertFails(bornWith('refunds', [{ amount: 1, at: new Date() }]));
  await assertFails(bornWith('refundedTotal', 1));
  await assertFails(bornWith('stripeCreditKeys', ['ch_x']));
  await assertFails(bornWith('paidIntentIds', ['pi_x']));
  await assertFails(bornWith('lastPaymentAt', new Date()));
  await assertFails(bornWith('paidAt', new Date()));
  await assertSucceeds(bornWith('notes', 'control'));
  // ── review round 4: three more variants of the same bypass, and the recorder ──
  // (1) the total cannot be lowered or omitted to make "paid" true
  await assertFails(updateDoc(await fresh('t1'), { status: 'paid', total: 0 }));
  await assertFails(updateDoc(await fresh('t2'), { status: 'paid', balanceDue: 0, amountPaid: 1, total: 1, payments: [payEntry({ amount: 1 })] }));   // total lowered AND a $1 entry in one update: judged against the total it had
  await assertFails(updateDoc(await fresh('t3'), { total: 1 }).then(() => updateDoc(doc(alice, 'invoices/t3'), { status: 'paid' })));   // lower the total first, then claim paid with nothing behind it
  await assertSucceeds(updateDoc(await fresh('t4'), { total: 4000 }));                           // a DRAFT with no payment may still be re-priced
  await assertSucceeds(updateDoc(doc(alice, 'invoices/t4'), { status: 'sent' }));
  await assertFails(updateDoc(doc(alice, 'invoices/t4'), { total: 1 }));                           // once it has left draft the total is the owner side's
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/t4'), { total: 4100 }));                  // ...and the owner side may
  // (2) sendingPriorStatus cannot claim "paid"
  await assertFails(setDoc(doc(alice, 'invoices/s1'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined, sendingPriorStatus: 'paid' })));
  await assertFails(updateDoc(await fresh('s2'), { sendingPriorStatus: 'paid' }));
  await assertFails(updateDoc(await fresh('s3'), { status: 'paid', sendingPriorStatus: 'paid' }));
  // (3) shrinking cannot be used to move money
  await assertSucceeds(updateDoc(await fresh('u1'), { payments: [payEntry({ amount: 1, recordedBy: 'alice' })], amountPaid: 1, status: 'partial', balanceDue: 5339 }));
  await assertFails(updateDoc(doc(alice, 'invoices/u1'), { payments: [], amountPaid: 5340, status: 'paid', balanceDue: 0, paidAt: daysAgo(5) }));   // remove the $1, claim paid
  await assertFails(updateDoc(doc(alice, 'invoices/u1'), { payments: [], amountPaid: 0, status: 'paid', balanceDue: 0 }));                         // 'paid' with nothing left
  await assertFails(updateDoc(doc(alice, 'invoices/u1'), { payments: [], amountPaid: 500, status: 'partial', balanceDue: 4840 }));                // amountPaid does not follow the removal
  await assertFails(updateDoc(doc(alice, 'invoices/u1'), { payments: [], amountPaid: 0, status: 'sent', balanceDue: 5340 }));                     // even a clean Undo (Joe, 2026-11-14)
  // Payment reversal (2026-11-14, functions/payment-reversal.js): the server appends a NEGATIVE entry; no browser may Undo it
  // (that would restore the reversed money to Collected and delete the record) — not the owner side, not the rep.
  {
    const typoAt = daysAgo(3);
    const typoE = { paymentId: 'p_typo', amount: 40000, at: typoAt, method: 'check', recordedBy: 'alice' };
    const revE = { paymentId: 'rev_p_typo', amount: -40000, at: typoAt, method: 'check', recordedBy: 'carol', reversal: true, reverses: 'p_typo', reason: 'typo' };
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'invoices/rev1'), newInv('alice', 'co-a', 'not-bf', { source: 'record_payment', backfilled: undefined, backfillKey: undefined,
        status: 'sent', total: 4000, amountPaid: 0, balanceDue: 4000, payments: [typoE, revE] }));
    });
    const undoRev = { payments: [typoE], amountPaid: 40000, balanceDue: 0, status: 'paid' };
    await assertFails(updateDoc(doc(coAdmin, 'invoices/rev1'), undoRev));   // the owner side cannot delete a reversal
    // (the platform admin is not covered: the invoice update rule lets isAdmin() skip every invoice check, as before)
    await assertFails(updateDoc(doc(alice, 'invoices/rev1'), undoRev));     // nor the rep
    await assertFails(updateDoc(doc(alice, 'invoices/rev1'), { payments: [typoE, Object.assign({}, revE, { amount: -1 })], amountPaid: 39999 }));   // its amount is frozen
    await assertSucceeds(updateDoc(doc(alice, 'invoices/rev1'), { payments: [typoE, Object.assign({}, revE, { note: 'x' })] }));   // control: a non-money edit passes as before
  }
  // (4) the recorder: set by the caller, never rewritten
  await assertFails(updateDoc(await fresh('r1'), paidPatch(payEntry({ recordedBy: 'bob' }))));                                  // recorded "by" someone else
  await assertFails(updateDoc(await fresh('r2'), paidPatch(payEntry({ recordedBy: undefined }))));                              // no recorder at all
  await assertSucceeds(updateDoc(await fresh('r3'), paidPatch(payEntry({ at: when }), { paidAt: when, lastPaymentAt: when })));
  await assertFails(updateDoc(doc(alice, 'invoices/r3'), { payments: [payEntry({ at: when, recordedBy: 'carol' })] }));       // same-size recorder rewrite
  // (5) cents only, and the entry unroll covers every index (12 appends are guaranteed to fit the rules expression budget since the 2026-10-20 void rule; a jump to 16 entries in one write is refused; pure appends go to 30, see "long payment lists" below)
  await assertFails(updateDoc(await fresh('c1'), paidPatch(payEntry({ amount: 5339.997 }), { amountPaid: 5339.997 })));
  await assertSucceeds(updateDoc(await fresh('k0'), { total: 100000 }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/k0'), { status: 'sent' }));
  const k0 = doc(alice, 'invoices/k0');
  let cur = [];
  for (let i = 0; i < 12; i++) {
    cur = cur.concat([payEntry({ amount: 10, paymentId: 'k' + i, at: new Date(Date.now() - (30 - i) * 3600000) })]);
    await assertSucceeds(updateDoc(k0, { payments: cur, amountPaid: 10 * (i + 1), status: 'partial', balanceDue: 100000 - 10 * (i + 1) }));
  }
  const over16 = cur.concat(Array.from({ length: 16 - cur.length }, (_, q) => payEntry({ amount: 10, paymentId: 'o' + q })));
  await assertFails(updateDoc(k0, { payments: over16, amountPaid: 160, balanceDue: 99840 }));   // 16 entries are refused
  for (const idx of [1, 5, 9, cur.length - 1]) {   // (the highest indexes are only reachable on a longer invoice, which the app can no longer build: see the ceiling note above)
    const bad = cur.map((e, j) => (j === idx ? Object.assign({}, e, { amount: 11 }) : e));
    await assertFails(updateDoc(k0, { payments: bad }));                                                               // every index is guarded (amount)
    const bad2 = cur.map((e, j) => (j === idx ? Object.assign({}, e, { at: daysAgo(40) }) : e));
    await assertFails(updateDoc(k0, { payments: bad2 }));                                                              // (date)
  }
  await assertFails(updateDoc(k0, { payments: cur.slice(0, cur.length - 1), amountPaid: 10 * (cur.length - 1), status: 'partial', balanceDue: 100000 - 10 * (cur.length - 1) }));   // no Undo of the newest entry either
  await assertFails(updateDoc(k0, { deleted: true, voidNote: 'void of a full invoice' }));                             // the rep who recorded it cannot void money (2026-10-20)
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/k0'), { deleted: true, voidNote: 'void of a full invoice' }));   // the owner side can: a full list can still be voided
  // a legacy list longer than 15 (written by the server) can still be voided / edited elsewhere
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/legacy30'), { createdBy: 'alice', companyId: 'co-a', status: 'paid', total: 30, amountPaid: 30, payments: Array.from({ length: 30 }, (_, i) => ({ amount: 1, at: new Date(2026, 0, 1 + i), method: 'cash' })), createdAt: 1 }); });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/legacy30'), { notes: 'still editable' }));
  await assertFails(updateDoc(doc(alice, 'invoices/legacy30'), { deleted: true, voidNote: 'legacy void' }));            // a rep cannot void a paid one (2026-10-20)
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/legacy30'), { deleted: true, voidNote: 'legacy void' }));
  // ── review round 5 ──
  // A: the send-lock restore cannot revive 'paid' once the money is gone
  const gA = await fresh('a1');
  await assertSucceeds(updateDoc(gA, paidPatch(payEntry({ at: when }), { paidAt: when, lastPaymentAt: when })));
  // round 8: the lock-ENTRY write cannot shrink the money under a truthful 'paid' marker
  await assertFails(updateDoc(gA, { status: 'sending', sendingPriorStatus: 'paid', payments: [], amountPaid: 0, sendingAt: new Date() }));
  await assertFails(updateDoc(gA, { status: 'sending', sendingPriorStatus: 'paid', amountPaid: 0, sendingAt: new Date() }));
  await assertSucceeds(updateDoc(gA, { status: 'sending', sendingPriorStatus: 'paid', sendingAt: new Date() }));
  await assertFails(updateDoc(gA, { payments: [], amountPaid: 0 }));                                  // undo while the invoice is 'sending'
  await assertFails(updateDoc(gA, { payments: [], amountPaid: 0, status: 'paid' }));
  await assertFails(updateDoc(gA, { amountPaid: 0 }));
  await assertSucceeds(updateDoc(gA, { status: 'paid' }));                                            // the intact round trip still works
  // A2 (review round 6): a STALE sendingPriorStatus marker cannot be used later. The lock must tell the truth when it is taken.
  const gS = await fresh('x1');
  await assertSucceeds(updateDoc(gS, paidPatch(payEntry({ at: when }), { paidAt: when, lastPaymentAt: when })));
  await assertSucceeds(updateDoc(gS, { status: 'sending', sendingPriorStatus: 'paid', sendingAt: new Date() }));
  await assertSucceeds(updateDoc(gS, { status: 'sent' }));                                            // the marker is left behind, stale
  await assertFails(updateDoc(gS, { payments: [], amountPaid: 0, balanceDue: 5340 }));                 // no browser Undo (Joe, 2026-11-14)
  // the money leaves the server's way (as the reversePayment callable would), so the stale-marker checks below still apply
  await env.withSecurityRulesDisabled(async (ctx) => { await updateDoc(doc(ctx.firestore(), 'invoices/x1'), { payments: [], amountPaid: 0, balanceDue: 5340 }); });
  await assertFails(updateDoc(gS, { status: 'sending' }));                                            // re-lock with the stale 'paid' marker: refused
  await assertFails(updateDoc(gS, { status: 'sending', sendingPriorStatus: 'paid' }));
  await assertSucceeds(updateDoc(gS, { status: 'sending', sendingPriorStatus: 'sent', sendingAt: new Date() }));   // the honest lock is fine
  await assertFails(updateDoc(gS, { status: 'paid' }));                                               // and it cannot restore to 'paid'
  // B2: the same for a stale 'draft' marker (re-pricing)
  const gD = await fresh('x2');
  await assertSucceeds(updateDoc(gD, { status: 'sent' }));
  await assertFails(updateDoc(gD, { status: 'sending', sendingPriorStatus: 'draft', sendingAt: new Date() }));   // a lie about the status it replaces
  await assertSucceeds(updateDoc(gD, { status: 'sending', sendingPriorStatus: 'sent', sendingAt: new Date() }));
  await assertFails(updateDoc(gD, { status: 'draft' }));                                              // sent -> sending -> draft
  await assertSucceeds(updateDoc(gD, { status: 'sent' }));                                            // the honest release
  // C2 (review round 7): the marker is frozen while the invoice STAYS 'sending'
  const gF = await fresh('x7');
  await assertSucceeds(updateDoc(gF, { status: 'sent' }));
  await assertSucceeds(updateDoc(gF, { status: 'sending', sendingPriorStatus: 'sent', sendingAt: new Date() }));
  await assertFails(updateDoc(gF, { sendingPriorStatus: 'draft' }));                                   // rewrite the marker, still sending
  await assertFails(updateDoc(gF, { status: 'sending', sendingPriorStatus: 'draft', sendingAt: new Date() }));   // same, restating the status
  await assertFails(updateDoc(gF, { sendingPriorStatus: 'paid' }));
  await assertSucceeds(updateDoc(gF, { status: 'sending', sendingPriorStatus: 'sent', sendingAt: new Date() }));   // a stale lock re-taken with the SAME marker still works
  await assertFails(updateDoc(gF, { status: 'draft' }));                                               // so there is no way back to draft
  await assertSucceeds(updateDoc(gF, { status: 'sent' }));                                             // the honest release
  // the restore to 'paid' needs the lock's frozen money: it never gets stuck (legacy / re-priced / total 0) and never changes it
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/x3'), { createdBy: 'alice', companyId: 'co-a', status: 'sending', sendingPriorStatus: 'paid', total: 5340, amountPaid: 0, payments: [], createdAt: 1 });
    await setDoc(doc(d, 'invoices/x4'), { createdBy: 'alice', companyId: 'co-a', status: 'sending', sendingPriorStatus: 'paid', total: 5340, amountPaid: 5340, payments: [], createdAt: 1 });   // legacy: paid, amountPaid but no payments list
    await setDoc(doc(d, 'invoices/x5'), { createdBy: 'alice', companyId: 'co-a', status: 'sending', sendingPriorStatus: 'paid', total: 5340, amountPaid: 100, payments: [], createdAt: 1 });      // not covered
    await setDoc(doc(d, 'invoices/x6'), { createdBy: 'alice', companyId: 'co-a', status: 'sending', sendingPriorStatus: 'paid', total: 0, amountPaid: 0, payments: [], createdAt: 1 });           // total 0, nothing paid
  });
  await assertFails(updateDoc(doc(alice, 'invoices/x3'), { status: 'paid', amountPaid: 5340 }));       // money cannot change in the restore
  await assertFails(updateDoc(doc(alice, 'invoices/x3'), { status: 'paid', total: 1 }));
  await assertFails(updateDoc(doc(alice, 'invoices/x3'), { status: 'paid', payments: [payEntry()] }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/x4'), { status: 'paid' }));                     // a legacy paid invoice is restored
  await assertSucceeds(updateDoc(doc(alice, 'invoices/x5'), { status: 'paid' }));                     // a re-priced (under-covered) paid invoice is not stuck
  await assertSucceeds(updateDoc(doc(alice, 'invoices/x6'), { status: 'paid' }));                     // nor a total-0 one
  await assertSucceeds(updateDoc(doc(alice, 'invoices/x3'), { status: 'paid' }));                     // (the locked state itself came from a truthful lock: unchanged money restores)
  // B: no re-pricing through a status round trip
  await assertSucceeds(updateDoc(await fresh('b1'), { status: 'sent' }));
  await assertFails(updateDoc(doc(alice, 'invoices/b1'), { status: 'draft' }));                       // a rep cannot send a sent invoice back to draft
  await assertFails(updateDoc(doc(alice, 'invoices/b1'), { status: 'draft', total: 1 }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/b1'), { status: 'draft' }));                  // the owner side may
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/b2'), { createdBy: 'alice', companyId: 'co-a', status: 'draft', total: 5340, amountPaid: 10, balanceDue: 5330, payments: [{ amount: 10, at: new Date(), method: 'cash', recordedBy: 'alice' }], createdAt: 1 }); });
  await assertFails(updateDoc(doc(alice, 'invoices/b2'), { total: 1 }));                              // a draft that carries a payment cannot be re-priced
  await assertSucceeds(updateDoc(await fresh('b3'), { status: 'sending', sendingPriorStatus: 'draft', sendingAt: new Date() }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/b3'), { status: 'draft' }));                    // the send lock's own restore of a draft
  // the ONE rule that stops these: total on a SENT invoice with nothing else moving (fails only via invoiceTotalOk)
  await assertSucceeds(updateDoc(await fresh('b4'), { status: 'sent' }));
  await assertFails(updateDoc(doc(alice, 'invoices/b4'), { total: 4000 }));
  // C: backfill markers by KEY PRESENCE, any value or type, any case
  const markCases = [['backfilled "true"', { backfilled: 'true' }], ['backfilled 1', { backfilled: 1 }], ['backfilled false', { backfilled: false }], ['source Backfill', { source: 'Backfill' }], ['source BACKFILL', { source: 'BACKFILL' }],
    ['paymentBackfill "yes"', { paymentBackfill: 'yes' }], ['backfillKey ""', { backfillKey: '' }], ['backfillKey 7', { backfillKey: 7 }]];
  for (let i = 0; i < markCases.length; i++) {
    await assertFails(setDoc(doc(alice, 'invoices/mk' + i), newInv('alice', 'co-a', 'not-bf', Object.assign({ source: 'record_payment', backfilled: undefined, backfillKey: undefined }, markCases[i][1]))));
  }
  await assertFails(updateDoc(await fresh('mk-u'), { backfilled: 'true' }));                          // nor added later
  await assertFails(updateDoc(doc(alice, 'invoices/mk-u'), { source: 'Backfill' }));
  // tenants and creators
  const mgrCoB = env.authenticatedContext('mgr-cob', { role: 'manager', companyId: 'co-b' }).firestore();
  const rep2 = env.authenticatedContext('rep2', { role: 'sales_rep', companyId: 'co-a' }).firestore();
  await assertFails(updateDoc(doc(mgrCoB, 'invoices/b4'), paidPatch(payEntry({ recordedBy: 'mgr-cob' }))));      // another tenant's manager appends
  await assertFails(updateDoc(doc(mgrCoB, 'invoices/b4'), { companyId: 'co-b' }));                           // swaps the tenant
  await assertFails(updateDoc(doc(rep2, 'invoices/b4'), paidPatch(payEntry({ recordedBy: 'rep2' }))));        // same tenant, not the creator
  // cents: the tolerance is documented, not accidental
  await assertSucceeds(updateDoc(await fresh('sc1'), { payments: [payEntry({ amount: 100.000009 })], amountPaid: 100.000009, status: 'partial' }));   // 0.0009 of a cent is inside the 0.001-cent tolerance
  await assertFails(updateDoc(await fresh('sc2'), { payments: [payEntry({ amount: 100.004 })], amountPaid: 100.004, status: 'partial' }));            // 0.4 of a cent is not
  // a viewer cannot update an invoice at all
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/vic-inv'), { createdBy: 'vic', companyId: 'co-v', status: 'draft', total: 100, amountPaid: 0, balanceDue: 100, payments: [], createdAt: 1 }); });
  await assertFails(updateDoc(doc(viewer, 'invoices/vic-inv'), paidPatch(payEntry({ amount: 100 }), { amountPaid: 100 })));

  // the markers are frozen, and a backfill invoice is the owner side's to edit or void
  await assertFails(updateDoc(doc(alice, 'invoices/plain-inv'), { source: 'backfill', backfilled: true, backfillKey: 'kx' }));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/bf-inv'), { source: 'record_payment', backfilled: false }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/bf-inv'), { deleted: true, voidNote: 'manager tries' }));        // a manager cannot void a backfill invoice
  await assertFails(updateDoc(doc(mgrBf, 'invoices/bf-inv'), { notes: 'edit' }));                                  // nor edit it
  await assertSucceeds(updateDoc(doc(mgrBf, 'invoices/plain-inv'), { notes: 'a manager may still edit an ordinary invoice' }));
  // a void carries a note
  await assertFails(updateDoc(doc(coAdmin, 'invoices/bf-inv'), { deleted: true }));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/bf-inv'), { deleted: true, voidNote: '' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/bf-inv'), { deleted: true, voidNote: 'undone', editLog: [{ at: 2, by: 'carol', what: 'void', note: 'undone' }] }));
  await assertFails(updateDoc(doc(alice, 'invoices/plain-inv'), { deleted: true }));                          // a rep cannot silently void an invoice either
  await assertFails(updateDoc(doc(alice, 'invoices/plain-inv'), { deleted: true, voidNote: 'entered twice' }));          // it carries a payment: voiding it is the owner side's (2026-10-20)
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/plain-inv'), { deleted: true, voidNote: 'entered twice' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'leads/bf-lead'), { deleted: true, voidNote: 'undone' }));
  await assertFails(getDoc(doc(bob, 'invoices/bf-inv')));
  await assertFails(getDoc(doc(bob, 'leads/bf-lead')));
  await assertFails(updateDoc(doc(bob, 'invoices/bf-inv'), { deleted: false }));
  // ── Pre-flag follow-ups (2026-10-20): status words, hard delete of an invoice with money, un-void ──
  const plainNew = (extra) => newInv('alice', 'co-a', 'not-bf', Object.assign({ source: 'record_payment', backfilled: undefined, backfillKey: undefined }, extra || {}));
  // (1) status is one of the words the app writes; 'Paid' / 'PAID' cannot dodge the lowercase 'paid' gates
  await assertFails(setDoc(doc(alice, 'invoices/sw-c1'), plainNew({ status: 'Paid' })));
  await assertFails(setDoc(doc(alice, 'invoices/sw-c2'), plainNew({ status: 'PAID' })));
  await assertFails(setDoc(doc(alice, 'invoices/sw-c3'), plainNew({ status: 'paid ' })));
  await assertFails(setDoc(doc(alice, 'invoices/sw-c4'), plainNew({ status: 'shipped' })));
  await assertFails(setDoc(doc(alice, 'invoices/sw-c5'), plainNew({ status: null })));
  await assertFails(setDoc(doc(alice, 'invoices/sw-c6'), plainNew({ status: ['paid'] })));
  await assertSucceeds(setDoc(doc(alice, 'invoices/sw-c7'), plainNew({ status: 'sent' })));
  await assertSucceeds(setDoc(doc(alice, 'invoices/sw-c8'), plainNew({ status: undefined })));                       // no status key yet: reads as a draft
  await assertFails(updateDoc(await fresh('sw-u1'), { status: 'Paid' }));
  await assertFails(updateDoc(await fresh('sw-u2'), { status: 'PAID', balanceDue: 0 }));
  await assertFails(updateDoc(await fresh('sw-u3'), paidPatch(payEntry({ at: when }), { status: 'Paid', paidAt: when, lastPaymentAt: when })));   // even with a real payment behind it
  await assertFails(updateDoc(await fresh('sw-u4'), { status: 'unpaid' }));
  const swSent = await fresh('sw-u5');
  await assertSucceeds(updateDoc(swSent, { status: 'sent' }));
  for (const w of ['viewed', 'overdue', 'partial', 'sent', 'cancelled', 'void']) await assertSucceeds(updateDoc(swSent, { status: w }));   // every word the app writes (cancelled and void are final for a rep, so they come last)
  await assertFails(updateDoc(swSent, { status: deleteField() }));                                                    // the status cannot be dropped
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/sw-legacy'), { createdBy: 'alice', companyId: 'co-a', status: 'Sent', total: 100, amountPaid: 0, payments: [], createdAt: 1 }); });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sw-legacy'), { notes: 'an old odd status stays editable' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sw-legacy'), { status: 'Sent', notes: 'restating it is fine' }));
  await assertFails(updateDoc(doc(alice, 'invoices/sw-legacy'), { status: 'Paid' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sw-legacy'), { status: 'sent' }));                              // and it can be moved onto a real word
  // (2) a hard delete of an invoice that carries money is the owner side's
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    const paidRow = (by, cid) => ({ createdBy: by, companyId: cid, status: 'partial', total: 500, amountPaid: 100, balanceDue: 400, payments: [{ amount: 100, at: new Date(), method: 'cash', recordedBy: by }], createdAt: 1 });
    await setDoc(doc(d, 'invoices/del-rep'), paidRow('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/del-rep2'), paidRow('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/del-mgr'), paidRow('mgr-bf', 'co-a'));
    await setDoc(doc(d, 'invoices/del-solo'), paidRow('solo1', 'solo1'));
    await setDoc(doc(d, 'invoices/del-admin'), paidRow('carol', 'co-a'));
    await setDoc(doc(d, 'invoices/del-legacy-paid'), { createdBy: 'alice', companyId: 'co-a', status: 'paid', total: 500, amountPaid: 0, createdAt: 1 });   // paid, but no amount / payments on it
    await setDoc(doc(d, 'invoices/del-amt'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, amountPaid: 50, createdAt: 1 });           // an amountPaid but no payments list
    await setDoc(doc(d, 'invoices/del-draft'), { createdBy: 'alice', companyId: 'co-a', status: 'draft', total: 500, amountPaid: 0, payments: [], createdAt: 1 });
    await setDoc(doc(d, 'invoices/del-nopay-key'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, createdAt: 1 });                    // no money keys at all
  });
  await assertFails(deleteDoc(doc(alice, 'invoices/del-rep')));                                                       // a rep cannot hard-delete the invoice she made once it has a payment
  await assertFails(deleteDoc(doc(mgrBf, 'invoices/del-mgr')));                                                       // nor a manager
  await assertFails(deleteDoc(doc(rep2, 'invoices/del-rep2')));                                                       // nor another rep (never could)
  await assertFails(deleteDoc(doc(alice, 'invoices/del-legacy-paid')));                                               // 'paid' with nothing recorded counts as money
  await assertFails(deleteDoc(doc(alice, 'invoices/del-amt')));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/del-lump'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, balanceDue: 0, paidAt: new Date(), createdAt: 1 });   // collected = total - balanceDue
    await setDoc(doc(d, 'invoices/del-Paid'), { createdBy: 'alice', companyId: 'co-a', status: 'Paid', total: 500, createdAt: 1 });
    await setDoc(doc(d, 'invoices/del-refund'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, payments: [], refunds: [{ amount: 50, at: new Date() }], createdAt: 1 });
    await setDoc(doc(d, 'invoices/del-keys'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, payments: [], stripeCreditKeys: ['ch_1'], createdAt: 1 });
  });
  await assertFails(deleteDoc(doc(alice, 'invoices/del-lump')));        // legacy collected revenue is money
  await assertFails(deleteDoc(doc(alice, 'invoices/del-Paid')));        // 'Paid' in any case
  await assertFails(deleteDoc(doc(alice, 'invoices/del-refund')));
  await assertFails(deleteDoc(doc(alice, 'invoices/del-keys')));
  await assertSucceeds(deleteDoc(doc(alice, 'invoices/del-draft')));                                                  // a mistaken draft is still hers to delete
  await assertSucceeds(deleteDoc(doc(alice, 'invoices/del-nopay-key')));
  // an invoice that carries money is never hard-deleted from a browser (Joe, 2026-11-14: money keeps its trail; void instead)
  await assertFails(deleteDoc(doc(solo, 'invoices/del-solo')));                                                       // not by a solo owner
  await assertFails(deleteDoc(doc(coAdmin, 'invoices/del-rep')));                                                     // nor the company_admin
  await assertFails(deleteDoc(doc(admin, 'invoices/del-admin')));                                                     // nor the platform admin
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/del-rep'), { deleted: true, voidNote: 'void keeps the record' }));   // the owner side voids it instead
  await assertFails(deleteDoc(doc(bob, 'invoices/del-mgr')));                                                         // another tenant cannot
  // each invoiceCarriesMoney clause on its own: a creator rep cannot delete these
  const entry1 = { amount: 10, at: new Date(), method: 'cash', recordedBy: 'alice' };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/del-iso-pay'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, amountPaid: 0, payments: [entry1], createdAt: 1 });      // only a payment entry
    await setDoc(doc(d, 'invoices/del-iso-str'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, amountPaid: 0, payments: '', createdAt: 1 });          // payments is not a list (an empty string, so size() alone would say 0)
    await setDoc(doc(d, 'invoices/del-iso-paid'), { createdBy: 'alice', companyId: 'co-a', status: 'paid', total: 500, amountPaid: 0, payments: [], createdAt: 1 });          // only status paid
  });
  await assertFails(deleteDoc(doc(alice, 'invoices/del-iso-pay')));
  await assertFails(deleteDoc(doc(alice, 'invoices/del-iso-str')));
  await assertFails(deleteDoc(doc(alice, 'invoices/del-iso-paid')));
  // a rep still edits an invoice that already has 12 payments (rules expression budget): a proof on entry 0 plus an allowed status change
  await env.withSecurityRulesDisabled(async (ctx) => {
    const list = Array.from({ length: 12 }, (_, i) => ({ amount: 10, at: new Date(Date.now() - (40 - i) * 3600000), method: 'cash', recordedBy: 'alice', paymentId: 'q' + i }));
    await setDoc(doc(ctx.firestore(), 'invoices/pay15'), { createdBy: 'alice', companyId: 'co-a', status: 'partial', total: 1000, amountPaid: 120, balanceDue: 880, payments: list, createdAt: 1 });
  });
  const p15 = (await getDoc(doc(alice, 'invoices/pay15'))).data().payments;
  await assertSucceeds(updateDoc(doc(alice, 'invoices/pay15'), { payments: p15.map((e, i) => (i === 0 ? Object.assign({}, e, { proofStoragePath: 'payment-proofs/alice/pay15/1_a.jpg' }) : e)), status: 'overdue' }));
  await assertSucceeds(updateDoc(doc(admin, 'invoices/pay15'), { notes: 'admin on the largest list' }));   // the admin's money check fits the budget too
  // the server's money keys (2026-11-15, Joe): refundedTotal, refundReopenedTotal, paidIntentIds, supersededPayments and
  // reconciliations are written only by the server (Admin SDK); no browser sets, changes or drops them, like refunds and
  // stripeCreditKeys. paidIntentIds is what stops a second credit for the same Stripe payment.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const list = Array.from({ length: 11 }, (_, i) => ({ amount: 10, at: new Date(Date.now() - (40 - i) * 3600000), method: 'cash', recordedBy: 'alice', paymentId: 'mk' + i }));
    const srv = { refunds: [{ amount: 5 }], refundedTotal: 5, refundReopenedTotal: 5, stripeCreditKeys: ['ck1'], paidIntentIds: ['pi_x'], supersededPayments: [{ paymentId: 'old' }], reconciliations: [{ at: 1 }] };
    await setDoc(doc(ctx.firestore(), 'invoices/mk-srv'), Object.assign({ createdBy: 'alice', companyId: 'co-a', status: 'partial', total: 1000, amountPaid: 110, balanceDue: 890, payments: list, createdAt: 1 }, srv));
    // T2: the owner side's (company_admin's) 12th append on an invoice carrying every server key. (A BACKFILL invoice's owner-side
    // append is over the budget from the 9th entry on main already, before this change: a separate follow-up.)
    await setDoc(doc(ctx.firestore(), 'invoices/mk-bf'), Object.assign({ createdBy: 'carol', companyId: 'co-a', source: 'record_payment', status: 'partial', total: 1000, amountPaid: 110, balanceDue: 890, payments: list.map((e) => Object.assign({}, e, { recordedBy: 'carol' })), createdAt: 1 }, srv));
    await setDoc(doc(ctx.firestore(), 'invoices/bf-null'), { createdBy: 'carol', companyId: 'co-a', source: 'backfill', backfilled: null, status: 'sent', total: 100, amountPaid: 0, balanceDue: 100, payments: [], createdAt: 1 });
    await setDoc(doc(ctx.firestore(), 'invoices/mk-new'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 1000, amountPaid: 0, balanceDue: 1000, payments: [], createdAt: 1 });
  });
  const mkSrv = doc(alice, 'invoices/mk-srv');
  const mkMgr = doc(env.authenticatedContext('mgr-mk', { role: 'manager', companyId: 'co-a' }).firestore(), 'invoices/mk-srv');
  const mkOther = doc(env.authenticatedContext('mgr-mkb', { role: 'manager', companyId: 'co-b' }).firestore(), 'invoices/mk-srv');
  const mkAdmin = doc(admin, 'invoices/mk-srv');
  await assertSucceeds(updateDoc(mkMgr, { notes: 'manager can edit this invoice' }));            // control: the same-company manager reaches the key check
  for (const [k, v] of [['refundedTotal', 0], ['refundReopenedTotal', 0], ['paidIntentIds', []], ['supersededPayments', []], ['reconciliations', []]]) {
    await assertFails(updateDoc(mkSrv, { [k]: v }));                                                 // the maker cannot rewrite it
    await assertFails(updateDoc(mkSrv, { [k]: deleteField() }));                                     // …nor drop it
    await assertFails(updateDoc(mkMgr, { [k]: v }));                                                 // nor can same-company staff
    await assertFails(updateDoc(doc(alice, 'invoices/mk-new'), { [k]: v }));                         // and none is added to an invoice without it
    await assertFails(updateDoc(mkOther, { [k]: v }));                                               // tenant isolation (refused before the key check)
    await assertFails(updateDoc(mkAdmin, { [k]: v }));                                               // nor the platform admin (invoiceMoneyUntouched)
    await assertFails(updateDoc(mkAdmin, { [k]: deleteField() }));
  }
  await assertSucceeds(updateDoc(mkSrv, { notes: 'call first' }));                                   // an ordinary edit on that invoice still works
  const mkList = (await getDoc(mkSrv)).data().payments; const mkWhen = new Date();
  await assertSucceeds(updateDoc(mkSrv, { payments: mkList.concat([{ amount: 30, at: mkWhen, method: 'check', recordedBy: 'alice', paymentId: 'mk11' }]), amountPaid: 140, balanceDue: 860, lastPaymentAt: mkWhen }));   // Record Payment as the 12th entry on an invoice with all the server keys (expression budget)
  const bfList = (await getDoc(doc(coAdmin, 'invoices/mk-bf'))).data().payments;
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/mk-bf'), { payments: bfList.concat([{ amount: 30, at: mkWhen, method: 'check', recordedBy: 'carol', paymentId: 'mkb11' }]), amountPaid: 140, balanceDue: 860, lastPaymentAt: mkWhen }));   // T2: the owner side's 12th append, every server key present
  // T1: the backfill markers are frozen by key (didNotChange), so a null value cannot be added, and a stored null cannot be dropped
  for (const k of ['backfilled', 'backfillKey', 'paymentBackfill']) await assertFails(updateDoc(doc(alice, 'invoices/mk-new'), { [k]: null }));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/bf-null'), { backfilled: deleteField() }));
  // long payment lists (2026-11-15): a pure append (the old list an unchanged prefix, plus one valid entry) is one list
  // comparison, so it fits the expression budget for every writer up to the 14th entry (line 15 is the Reverse's: Joe, "Yes, keep 15"), backfill invoices included
  // (before, a company_admin went over at the 10th payment on a backfill invoice, and a solo owner at the 9th on any).
  {
    const longBase = Date.now();   // one base time, so the old entries in an append are byte-for-byte the seeded ones
    const longList = (n, by) => Array.from({ length: n }, (_, i) => ({ amount: 10, at: new Date(longBase - (80 - i) * 3600000), method: 'cash', recordedBy: by, paymentId: 'L' + i }));
    const seedLong = async (id, n, by, extra) => { await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/' + id), Object.assign({ createdBy: by, companyId: by === 'solo1' ? 'solo1' : 'co-a', status: 'partial', total: 100000, amountPaid: 10 * n, balanceDue: 100000 - 10 * n, payments: longList(n, by), createdAt: 1 }, extra || {})); }); };
    const appendOne = (db, id, n, by, over) => { const at = new Date(); return updateDoc(doc(db, 'invoices/' + id), Object.assign({ payments: longList(n, by).concat([{ amount: 30, at, method: 'check', recordedBy: by, paymentId: 'L' + n }]), amountPaid: 10 * n + 30, balanceDue: 100000 - 10 * n - 30, lastPaymentAt: at }, over || {})); };
    const bfMarks = { source: 'backfill', backfilled: true, backfillKey: 'kL' };
    for (const n of [9, 10, 13]) { await seedLong('long-bf-' + n, n, 'carol', bfMarks); await assertSucceeds(appendOne(coAdmin, 'long-bf-' + n, n, 'carol')); }   // the 10th, 11th, 20th and 30th payment on a backfill invoice
    await seedLong('long-rep', 13, 'alice'); await assertSucceeds(appendOne(alice, 'long-rep', 13, 'alice'));      // a rep, the 14th (last) entry
    await seedLong('long-solo', 8, 'solo1'); await assertSucceeds(appendOne(solo, 'long-solo', 8, 'solo1'));      // a solo owner, 9th entry
    await seedLong('long-solo29', 13, 'solo1', bfMarks); await assertSucceeds(appendOne(solo, 'long-solo29', 13, 'solo1'));   // a solo owner, the 14th, backfill
    await seedLong('long-31', 14, 'alice'); await assertFails(appendOne(alice, 'long-31', 14, 'alice'));           // a browser's 15th is refused: that line is the Reverse's
    await seedLong('long-amt', 10, 'alice'); await assertFails(appendOne(alice, 'long-amt', 10, 'alice', { amountPaid: 999999 }));                                  // the fast path still checks the money
    await seedLong('long-edit', 12, 'alice');
    const edited = longList(12, 'alice').map((e, j) => (j === 3 ? Object.assign({}, e, { amount: 11 }) : e));
    const atE = new Date();
    await assertFails(updateDoc(doc(alice, 'invoices/long-edit'), { payments: edited.concat([{ amount: 30, at: atE, method: 'check', recordedBy: 'alice', paymentId: 'L12' }]), amountPaid: 151, balanceDue: 99849, lastPaymentAt: atE }));   // an append that rewrites an old entry is not a pure append
    await assertFails(updateDoc(doc(alice, 'invoices/long-bf-13'), { notes: 'x' }));
    // a FULL 15-line list (the 15th line is the server's: here a reversal): same-length edits still work, money does not move
    const full15 = (by) => longList(14, by).concat([{ amount: -10, at: new Date(longBase - 60 * 3600000), method: 'cash', recordedBy: by, paymentId: 'R14', reversal: true, reverses: 'L13' }]);
    await seedLong('full15-rep', 0, 'alice', { payments: full15('alice'), amountPaid: 130, balanceDue: 99870 });
    const proofAt = (list, idxs) => list.map((e, j) => (idxs.includes(j) ? Object.assign({}, e, { proofStoragePath: 'payment-proofs/x/1_a.jpg' }) : e));
    // (a solo or platform-admin owner's same-length edit on a long list is over the rules expression budget on main today too:
    //  a follow-up of its own; the rep's path below fits)
    await assertSucceeds(updateDoc(doc(alice, 'invoices/full15-rep'), { payments: proofAt(full15('alice'), [0]) }));                         // a rep: a proof on one entry of a full list (one per write, as the app sends)
    await assertFails(updateDoc(doc(alice, 'invoices/full15-rep'), { payments: full15('alice').map((e, j) => (j === 14 ? Object.assign({}, e, { amount: -1 }) : e)) }));   // the reversal's amount is frozen
    await assertFails(updateDoc(doc(alice, 'invoices/full15-rep'), { payments: full15('alice').slice(0, 14), amountPaid: 140 }));          // no browser removes a line
    // Same-length edits within the budget (2026-11-16, Joe: "Yes, fix it"): a proof photo, deposited-to or a receipt marked
    // sent on ONE entry. On main these went over the expression budget for a solo or platform-admin owner (a solo owner on
    // a backfill invoice from 8 lines), so they were refused and receipt-sent failed silently.
    const joeE = env.authenticatedContext('joeown', { role: 'admin', companyId: 'joeown' }).firestore();
    const edits = [['proof', (e) => Object.assign({}, e, { proofStoragePath: 'payment-proofs/x/1_a.jpg' })], ['deposited-to', (e) => Object.assign({}, e, { depositedTo: 'chase_business' })],
      ['receipt sent', (e) => Object.assign({}, e, { receipt: { status: 'sent', sentAt: new Date(longBase), via: 'email' } })]];
    const oneEdit = (list, j, fn) => list.map((e, k) => (k === j ? fn(e) : e));
    for (const [who, db, by, n, extra, cid] of [['solo, backfill, 8', solo, 'solo1', 8, bfMarks], ['solo, backfill, 14', solo, 'solo1', 14, bfMarks],
      ['admin owner, 14', joeE, 'joeown', 14, {}, 'joeown'], ['admin owner, 15 (line 15 a reversal)', joeE, 'joeown', 15, {}, 'joeown']]) {
      for (const [what, fn] of edits) {
        const id = 'se-' + by + '-' + n + '-' + what.replace(/\W/g, '');
        const L = n === 15 ? full15(by) : longList(n, by);
        await seedLong(id, 0, by, Object.assign({ payments: L, amountPaid: n === 15 ? 130 : 10 * n, balanceDue: 99000 }, extra, cid ? { companyId: cid } : {}));
        await assertSucceeds(updateDoc(doc(db, 'invoices/' + id), { payments: oneEdit(L, n - 2, fn) }));   // e.g. solo, backfill, 8: a proof photo
      }
    }
    // refused, as before: the money or date of an entry in the same edit, a line dropped
    await seedLong('se-x', 0, 'solo1', Object.assign({ payments: longList(14, 'solo1'), amountPaid: 140, balanceDue: 99000 }, bfMarks));
    const Lx = longList(14, 'solo1');
    await assertFails(updateDoc(doc(solo, 'invoices/se-x'), { payments: oneEdit(Lx, 5, (e) => Object.assign({}, e, { proofStoragePath: 'payment-proofs/x/1_a.jpg', amount: 11 })) }));   // a proof AND a new amount
    await assertFails(updateDoc(doc(solo, 'invoices/se-x'), { payments: oneEdit(Lx, 12, (e) => Object.assign({}, e, { at: new Date(longBase - 200 * 3600000) })) }));                 // a new date
    await assertFails(updateDoc(doc(solo, 'invoices/se-x'), { payments: oneEdit(Lx, 0, (e) => Object.assign({}, e, { method: 'zelle' })) }));                                       // a new method
    await assertFails(updateDoc(doc(solo, 'invoices/se-x'), { payments: Lx.slice(1), amountPaid: 130 }));                                                                         // a line dropped
    await seedLong('se-x12', 0, 'solo1', Object.assign({ payments: longList(12, 'solo1'), amountPaid: 120, balanceDue: 99000 }, bfMarks));
    await assertFails(updateDoc(doc(solo, 'invoices/se-x12'), { payments: oneEdit(longList(12, 'solo1'), 11, (e) => Object.assign({}, e, { amount: 11 })) }));   // the short last chunk: a new amount on the last line
    // allowed today and still allowed (the rule checks the money fields of every entry, not who edits which entry or how many):
    // (the app edits one entry per write; two entries five or more apart cost two chunks and can still go over the budget for this,
    //  the costliest caller, as every same-length edit did before)
    await assertSucceeds(updateDoc(doc(solo, 'invoices/se-x'), { payments: Lx.map((e, k) => (k === 1 || k === 3 ? Object.assign({}, e, { depositedTo: 'chase_business' }) : e)) }));   // two entries at once                                 // a rep still cannot edit a backfill invoice
  }
  await assertSucceeds(updateDoc(doc(alice, 'invoices/mk-new'), { status: 'void', voidNote: 'entered twice' }));   // void without money still works
  await assertSucceeds(updateDoc(doc(admin, 'invoices/pay15'), { notes: 'admin on the largest list' }));
  // Record payment on the LIVE shape (2026-11-15 hotfix): the Record payment sheet makes a draft invoice, then markPaid
  // writes amountPaid / depositPaid / balanceDue / status / paidAt / lastPaymentAt / payments / updatedAt in a transaction.
  // After Money B the invoice update rule went over the 1000-expression budget on that write for a platform-admin owner
  // and a solo owner (live: Joe could not record a payment). A pure append is now one list comparison.
  {
    const rpOwner = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
    const joeOwn = rpOwner('joeown', { role: 'admin', companyId: 'joeown' });
    const coOwn = rpOwner('coown', { role: 'company_admin', companyId: 'coown' });
    const rpNow = new Date();
    const rpInv = (uid, extra) => Object.assign({ leadId: null, estimateId: null, customerId: null, customerName: 'synthetic', customerEmail: '', customerPhone: '', status: 'draft',
      items: [{ description: 'Roofing work - job total', quantity: 1, unitPrice: 40, total: 40 }], subtotal: 40, tax: 0, taxRate: 0, total: 40, supplementTotal: 0, depositAmount: 0, depositPaid: false,
      amountPaid: 0, balanceDue: 40, stripeInvoiceId: null, stripePaymentLink: null, dueDate: rpNow, sentAt: null, paidAt: null, viewedAt: null, notes: '', depositTerms: '', depositRepNote: '',
      kyInsuranceHold: false, emergencyServices: false, terms: 'Net 7.', createdAt: rpNow, updatedAt: rpNow, createdBy: uid, companyId: uid, jobId: null, source: 'record_payment',
      totalConfirmedBy: uid, totalConfirmedAt: rpNow }, extra || {});
    const rpEntry = (uid, amount, at, i) => ({ amount, method: 'cash', at, recordedBy: uid, recordedAt: at, paymentId: 'mp_' + uid + (i || 0), payer: 'homeowner', receipt: { status: 'draft' } });
    const rpPay = (db, id, uid, amount) => { const at = new Date(); return runTransaction(db, async (tx) => { await tx.get(doc(db, 'invoices/' + id)); tx.update(doc(db, 'invoices/' + id), { amountPaid: amount, depositPaid: true, balanceDue: Math.max(0, 40 - amount), status: amount >= 40 ? 'paid' : 'partial', paidAt: amount >= 40 ? at : null, lastPaymentAt: at, payments: [rpEntry(uid, amount, at)], updatedAt: at }); }); };
    await env.withSecurityRulesDisabled(async (ctx) => { const d = ctx.firestore();
      for (const [id, uid] of [['rp-joe40', 'joeown'], ['rp-joe400', 'joeown'], ['rp-co', 'coown'], ['rp-solo', 'solo1'], ['rp-joe-void', 'joeown'], ['rp-joe-money', 'joeown']]) await setDoc(doc(d, 'invoices/' + id), rpInv(uid));
      const fourteen = Array.from({ length: 13 }, (_, i) => rpEntry('joeown', 1, new Date(Date.now() - (30 - i) * 3600000), i + 1));
      await setDoc(doc(d, 'invoices/rp-joe15'), rpInv('joeown', { total: 100, balanceDue: 87, amountPaid: 13, status: 'partial', payments: fourteen }));
      for (const [id, uid] of [['rp-x-amt', 'joeown'], ['rp-x-rec', 'solo1'], ['rp-x-ok', 'joeown']]) await setDoc(doc(d, 'invoices/' + id), rpInv(uid));
      await setDoc(doc(d, 'invoices/rp-x-edit'), rpInv('joeown', { total: 100, balanceDue: 90, amountPaid: 10, status: 'partial', payments: [rpEntry('joeown', 10, new Date(Date.now() - 7200000), 8)] }));
      await setDoc(doc(d, 'invoices/rp-x-lock'), rpInv('joeown', { status: 'sending', sendingPriorStatus: 'draft', sendingAt: new Date() }));
      await setDoc(doc(d, 'invoices/rp-joe-proof'), rpInv('joeown', { total: 100, balanceDue: 90, amountPaid: 10, status: 'partial', payments: [rpEntry('joeown', 10, new Date(Date.now() - 3600000), 7)] }));
    });
    await assertSucceeds(rpPay(joeOwn, 'rp-joe40', 'joeown', 40));        // a platform-admin owner records the first payment on a fresh invoice (the live case)
    await assertSucceeds(rpPay(joeOwn, 'rp-joe400', 'joeown', 400));      // …and an overpayment, after the sheet asks
    await assertSucceeds(rpPay(coOwn, 'rp-co', 'coown', 40));             // a company_admin owner still records
    await assertSucceeds(rpPay(solo, 'rp-solo', 'solo1', 40));            // a solo owner (no claims) records
    const at15 = new Date(); const l13 = (await getDoc(doc(joeOwn, 'invoices/rp-joe15'))).data().payments;
    await assertSucceeds(updateDoc(doc(joeOwn, 'invoices/rp-joe15'), { payments: l13.concat([rpEntry('joeown', 1, at15, 14)]), amountPaid: 14, balanceDue: 86, lastPaymentAt: at15 }));   // the 14th payment: the last a browser records (line 15 is the Reverse's)
    const at16 = new Date(); const l15 = (await getDoc(doc(joeOwn, 'invoices/rp-joe15'))).data().payments;
    await assertFails(updateDoc(doc(joeOwn, 'invoices/rp-joe15'), { payments: l15.concat([rpEntry('joeown', 1, at16, 15)]), amountPaid: 15, balanceDue: 85, lastPaymentAt: at16 }));   // a browser's 15th is refused: that line is left for Reverse
    const atX = new Date();
    await assertFails(updateDoc(doc(joeOwn, 'invoices/rp-x-amt'), { payments: [rpEntry('joeown', 40, atX, 1)], amountPaid: 41, balanceDue: 0, status: 'paid', paidAt: atX, lastPaymentAt: atX }));   // amountPaid off by $1 on the fast path
    await assertFails(updateDoc(doc(solo, 'invoices/rp-x-rec'), { payments: [rpEntry('joeown', 40, atX, 1)], amountPaid: 40, balanceDue: 0, status: 'paid', paidAt: atX, lastPaymentAt: atX }));   // recorded by someone else
    await assertSucceeds(updateDoc(doc(joeOwn, 'invoices/rp-x-ok'), { payments: [rpEntry('joeown', 40, atX, 1)], amountPaid: 40, balanceDue: 0, status: 'paid', paidAt: atX, lastPaymentAt: atX }));   // control for the two above
    const le = (await getDoc(doc(joeOwn, 'invoices/rp-x-edit'))).data().payments;
    await assertFails(updateDoc(doc(joeOwn, 'invoices/rp-x-edit'), { payments: [Object.assign({}, le[0], { amount: 11 }), rpEntry('joeown', 40, atX, 2)], amountPaid: 51, balanceDue: 49, lastPaymentAt: atX }));   // an append that rewrites an old entry
    await assertSucceeds(updateDoc(doc(joeOwn, 'invoices/rp-x-edit'), { payments: le.concat([rpEntry('joeown', 40, atX, 2)]), amountPaid: 50, balanceDue: 50, lastPaymentAt: atX }));   // control: the same append with the old entry untouched
    await assertFails(updateDoc(doc(joeOwn, 'invoices/rp-x-lock'), { payments: [rpEntry('joeown', 40, atX, 1)], amountPaid: 40, balanceDue: 0, lastPaymentAt: atX }));   // the send lock freezes the list
    await assertSucceeds(updateDoc(doc(joeOwn, 'invoices/rp-joe-void'), { deleted: true, voidNote: 'entered twice' }));   // the owner voids an invoice with no money
    const lp = (await getDoc(doc(joeOwn, 'invoices/rp-joe-proof'))).data().payments;
    await assertSucceeds(updateDoc(doc(joeOwn, 'invoices/rp-joe-proof'), { payments: [Object.assign({}, lp[0], { proofStoragePath: 'payment-proofs/joeown/rp-joe-proof/1_a.jpg' })] }));   // a proof photo on a payment
    await assertFails(updateDoc(doc(admin, 'invoices/rp-joe-money'), { amountPaid: 40, balanceDue: 0 }));   // the platform admin still cannot rewrite money without a payment entry
    await assertFails(updateDoc(doc(joeOwn, 'invoices/rp-joe-money'), { amountPaid: 40, balanceDue: 0 }));  // nor can the admin who made it
    // Owner-side Void (2026-11-16, invoice-pipeline.js voidInvoiceUI): status 'void' + voidNote / voidedAt / voidedBy on an
    // ordinary invoice that is unpaid or whose every payment was reversed. Solo, platform-admin and company_admin owners.
    {
      const vAt = new Date(Date.now() - 7200000);
      const revPair = (uid) => [rpEntry(uid, 40, vAt, 1), Object.assign(rpEntry(uid, -40, vAt, 2), { reversal: true, reverses: 'mp_' + uid + '1' })];
      await env.withSecurityRulesDisabled(async (ctx) => { const d = ctx.firestore();
        for (const [id, uid] of [['v-joe', 'joeown'], ['v-co', 'coown'], ['v-solo', 'solo1']]) {
          await setDoc(doc(d, 'invoices/' + id), rpInv(uid, { status: 'sent' }));
          await setDoc(doc(d, 'invoices/' + id + '-rev'), rpInv(uid, { status: 'sent', amountPaid: 0, balanceDue: 40, payments: revPair(uid) }));
        }
        await setDoc(doc(d, 'invoices/v-co-paid'), rpInv('coown', { status: 'paid', amountPaid: 40, balanceDue: 0, paidAt: vAt, payments: [rpEntry('coown', 40, vAt, 1)] }));
      });
      const vPatch = (uid) => ({ status: 'void', voidNote: 'test invoice', voidedAt: new Date(), voidedBy: uid, updatedAt: new Date() });
      for (const [db, id, uid] of [[joeOwn, 'v-joe', 'joeown'], [coOwn, 'v-co', 'coown'], [solo, 'v-solo', 'solo1']]) {
        await assertSucceeds(updateDoc(doc(db, 'invoices/' + id), vPatch(uid)));            // void an unpaid invoice
        await assertSucceeds(updateDoc(doc(db, 'invoices/' + id + '-rev'), vPatch(uid)));   // void a fully reversed invoice
      }
      const coRep = env.authenticatedContext('corep', { role: 'sales_rep', companyId: 'coown' }).firestore();
      await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/v-co-rev2'), rpInv('coown', { status: 'sent', amountPaid: 0, balanceDue: 40, payments: revPair('coown') })); });
      await assertFails(updateDoc(doc(coRep, 'invoices/v-co-rev2'), vPatch('corep')));   // a rep may not void one that carried money
    }

    // BUDGET GUARD (2026-11-15 hotfix). The invoice update rule is evaluated against Firestore's 1000-expression limit;
    // going over refuses the write with no rule at fault, which is how Record payment broke on the live site. This loads
    // the same rules with 100 dummy keys added to the update rule's didNotChange list (one expression each) and replays
    // the costliest everyday writes. If a rules change eats into that margin, this fails here instead of in production:
    // make the new check cheaper, do not lower the floor.
    {
      const BUDGET_FLOOR = 100;
      const rulesText = fs.readFileSync(RULES_OVERRIDE || path.resolve(__dirname, '../firestore.rules'), 'utf8');
      const marker = "didNotChange(['createdBy', 'companyId', 'estimateId', 'createdAt', 'jobId'";
      if (rulesText.split(marker).length !== 2) throw new Error('budget guard: the invoice update rule\'s didNotChange list moved; update the marker');
      const padded = rulesText.replace(marker, marker + Array.from({ length: BUDGET_FLOOR }, (_, i) => ", 'budgetPad" + i + "'").join(''));
      const benv = await initializeTestEnvironment({ projectId: PROJECT_ID + '-budget', firestore: { rules: padded, host: '127.0.0.1', port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1]) || 8080 } });
      const bJoe = benv.authenticatedContext('joeown', { role: 'admin', companyId: 'joeown' }).firestore();
      const bSolo = benv.authenticatedContext('solo1', {}).firestore();
      const fourteenB = (uid) => Array.from({ length: 13 }, (_, i) => rpEntry(uid, 1, new Date(Date.now() - (30 - i) * 3600000), i + 1));
      const bf = { source: 'backfill', backfilled: true, backfillKey: 'kb' };
      const revd = (uid) => [rpEntry(uid, 40, new Date(Date.now() - 7200000), 1), Object.assign(rpEntry(uid, -40, new Date(Date.now() - 7200000), 2), { reversal: true, reverses: 'mp_' + uid + '1' })];
      await benv.withSecurityRulesDisabled(async (ctx) => { const d = ctx.firestore();
        await setDoc(doc(d, 'invoices/b-live'), rpInv('joeown'));
        await setDoc(doc(d, 'invoices/b-solo-bf'), rpInv('solo1', bf));
        await setDoc(doc(d, 'invoices/b-15'), rpInv('solo1', Object.assign({ total: 100, balanceDue: 87, amountPaid: 13, status: 'partial', payments: fourteenB('solo1') }, bf)));
        await setDoc(doc(d, 'invoices/b-rev'), rpInv('joeown', { status: 'partial', amountPaid: 0, balanceDue: 40, payments: revd('joeown') }));
      });
      const bAt = new Date();
      const paidIn = (uid, prior, paid) => ({ payments: prior.concat([rpEntry(uid, 40, bAt, 99)]), amountPaid: paid + 40, balanceDue: Math.max(0, 40 - paid - 40), status: 'paid', paidAt: bAt, lastPaymentAt: bAt });
      await assertSucceeds(updateDoc(doc(bJoe, 'invoices/b-live'), paidIn('joeown', [], 0)));                      // the live case: admin owner, first payment, paid in full
      await assertSucceeds(updateDoc(doc(bSolo, 'invoices/b-solo-bf'), paidIn('solo1', [], 0)));                   // solo owner, backfill invoice, first payment
      const b15 = (await getDoc(doc(bSolo, 'invoices/b-15'))).data().payments;
      await assertSucceeds(updateDoc(doc(bSolo, 'invoices/b-15'), { payments: b15.concat([rpEntry('solo1', 1, bAt, 14)]), amountPaid: 14, balanceDue: 86, lastPaymentAt: bAt }));   // solo owner, backfill, the 14th (last) payment
      const bRev = (await getDoc(doc(bJoe, 'invoices/b-rev'))).data().payments;
      await assertSucceeds(updateDoc(doc(bJoe, 'invoices/b-rev'), paidIn('joeown', bRev, 0)));                     // re-record after a Reverse
      // the costliest same-length edit (2026-11-16): a solo owner's proof photo on line 14 of a 15-line backfill invoice
      const b15full = Array.from({ length: 14 }, (_, i) => rpEntry('solo1', 1, new Date(Date.now() - (40 - i) * 3600000), 40 + i)).concat([Object.assign(rpEntry('solo1', -1, new Date(Date.now() - 3600000), 99), { reversal: true, reverses: 'mp_solo153' })]);
      await benv.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/b-edit'), rpInv('solo1', Object.assign({ total: 100, balanceDue: 87, amountPaid: 13, status: 'partial', payments: b15full }, bf))); });
      const bE = (await getDoc(doc(bSolo, 'invoices/b-edit'))).data().payments;
      await assertSucceeds(updateDoc(doc(bSolo, 'invoices/b-edit'), { payments: bE.map((e, k) => (k === 13 ? Object.assign({}, e, { proofStoragePath: 'payment-proofs/solo1/b-edit/1_a.jpg' }) : e)) }));
      // Owner-side Void (2026-11-16) of a fully reversed invoice with the longest list (7 payments, 7 reversals), solo and admin owner.
      const vList = (uid) => { const out = []; for (let i = 0; i < 7; i++) { const t = new Date(Date.now() - (50 - i) * 3600000); out.push(rpEntry(uid, 5, t, 60 + i)); out.push(Object.assign(rpEntry(uid, -5, t, 80 + i), { reversal: true, reverses: 'mp_' + uid + (60 + i) })); } return out; };
      await benv.withSecurityRulesDisabled(async (ctx) => { const d = ctx.firestore();
        await setDoc(doc(d, 'invoices/b-void-joe'), rpInv('joeown', { status: 'sent', amountPaid: 0, balanceDue: 40, payments: vList('joeown') }));
        await setDoc(doc(d, 'invoices/b-void-solo'), rpInv('solo1', { status: 'sent', amountPaid: 0, balanceDue: 40, payments: vList('solo1') }));
      });
      await assertSucceeds(updateDoc(doc(bJoe, 'invoices/b-void-joe'), { status: 'void', voidNote: 'test invoice', voidedAt: bAt, voidedBy: 'joeown', updatedAt: bAt }));
      await assertSucceeds(updateDoc(doc(bSolo, 'invoices/b-void-solo'), { status: 'void', voidNote: 'test invoice', voidedAt: bAt, voidedBy: 'solo1', updatedAt: bAt }));
      await benv.cleanup();
    }
  }   // the admin's money check fits the budget too
  // a legacy status that the send lock holds is restored as it was; a legacy 'Paid' is never restored
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/lg-sent'), { createdBy: 'alice', companyId: 'co-a', status: 'Sent', total: 100, amountPaid: 0, payments: [], createdAt: 1 });
    await setDoc(doc(d, 'invoices/lg-paid'), { createdBy: 'alice', companyId: 'co-a', status: 'Paid', total: 100, amountPaid: 100, payments: [], createdAt: 1 });
  });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/lg-sent'), { status: 'sending', sendingPriorStatus: 'Sent', sendingAt: new Date() }));
  await assertFails(updateDoc(doc(alice, 'invoices/lg-sent'), { status: 'Other' }));                                  // not the status the lock replaced
  await assertSucceeds(updateDoc(doc(alice, 'invoices/lg-sent'), { status: 'Sent', sendingAt: null, sendingPriorStatus: null }));   // the restore of a legacy 'Sent'
  await assertSucceeds(updateDoc(doc(alice, 'invoices/lg-paid'), { status: 'sending', sendingPriorStatus: 'Paid', sendingAt: new Date() }));
  await assertFails(updateDoc(doc(alice, 'invoices/lg-paid'), { status: 'Paid', sendingAt: null, sendingPriorStatus: null }));       // a case variant of paid is never restored
  await assertFails(updateDoc(doc(alice, 'invoices/lg-paid'), { status: 'PAID', sendingAt: null, sendingPriorStatus: null }));
  // the restore allowance has no side doors: nothing is born locked, an absent marker restores nothing, a leftover marker on a 'sent' invoice is not a restore
  await assertFails(setDoc(doc(alice, 'invoices/lk-c1'), plainNew({ status: 'sending', sendingPriorStatus: 'paid ' })));
  await assertFails(setDoc(doc(alice, 'invoices/lk-c2'), plainNew({ status: 'sending', sendingPriorStatus: 'Refunded' })));
  await assertFails(setDoc(doc(alice, 'invoices/lk-c3'), plainNew({ status: 'sending' })));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/lk-nomark'), { createdBy: 'alice', companyId: 'co-a', status: 'sending', total: 100, amountPaid: 0, payments: [], createdAt: 1 });
    await setDoc(doc(d, 'invoices/lk-leftover'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', sendingPriorStatus: 'Foo', total: 100, amountPaid: 0, payments: [], createdAt: 1 });
  });
  await assertFails(updateDoc(doc(alice, 'invoices/lk-nomark'), { status: '' }));
  await assertFails(updateDoc(doc(alice, 'invoices/lk-leftover'), { status: 'Foo' }));
  // (3) un-void is the owner side's, with a note
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['uv1', 'uv2', 'uv3', 'uv4', 'uv5']) await setDoc(doc(d, 'invoices/' + id), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 100, amountPaid: 0, payments: [], deleted: true, voidNote: 'entered twice', createdAt: 1 });
    await setDoc(doc(d, 'invoices/uv-solo'), { createdBy: 'solo1', companyId: 'solo1', status: 'sent', total: 100, amountPaid: 0, payments: [], deleted: true, voidNote: 'oops', createdAt: 1 });
  });
  await assertFails(updateDoc(doc(alice, 'invoices/uv1'), { deleted: false }));                                       // the creator rep cannot restore it
  await assertFails(updateDoc(doc(alice, 'invoices/uv1'), { deleted: false, unvoidNote: 'my mistake' }));             // even with a note
  await assertFails(updateDoc(doc(alice, 'invoices/uv1'), { deleted: null }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/uv2'), { deleted: false, unvoidNote: 'manager restores' }));       // nor a manager
  await assertFails(updateDoc(doc(coAdmin, 'invoices/uv3'), { deleted: false }));                                     // the owner side needs a note
  await assertFails(updateDoc(doc(coAdmin, 'invoices/uv3'), { deleted: false, unvoidNote: '' }));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/uv3'), { deleted: false, unvoidNote: 'x'.repeat(301) }));
  await assertFails(updateDoc(doc(coAdmin, 'invoices/uv3'), { deleted: false, unvoidNote: 5 }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/uv3'), { deleted: false, unvoidNote: 'voided by mistake' }));   // owner side + note
  await assertSucceeds(updateDoc(doc(solo, 'invoices/uv-solo'), { deleted: false, unvoidNote: 'voided by mistake' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/uv4'), { notes: 'a voided invoice may still be annotated' }));    // staying voided is not an un-void
  await assertFails(updateDoc(doc(bob, 'invoices/uv5'), { deleted: false, unvoidNote: 'other tenant' }));
  // (4) voiding money is the owner side's; void is final for a rep / manager (2026-10-20)
  const vmoney = (by, cid, extra) => Object.assign({ createdBy: by, companyId: cid, status: 'partial', total: 500, amountPaid: 100, balanceDue: 400, payments: [{ amount: 100, at: new Date(), method: 'cash', recordedBy: by }], createdAt: 1 }, extra || {});
  const vfree = (by, cid, extra) => Object.assign({ createdBy: by, companyId: cid, status: 'sent', total: 500, amountPaid: 0, payments: [], createdAt: 1 }, extra || {});
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['vm1', 'vm2', 'vm3', 'vm4', 'vm5', 'vm6']) await setDoc(doc(d, 'invoices/' + id), vmoney('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/vm-solo'), vmoney('solo1', 'solo1'));
    for (const id of ['vf1', 'vf2', 'vf3']) await setDoc(doc(d, 'invoices/' + id), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/vl-rep'), vfree('alice', 'co-a', { status: 'void', deleted: true, voidNote: 'x' }));
    await setDoc(doc(d, 'invoices/vl-mgr'), vfree('alice', 'co-a', { status: 'void' }));
    await setDoc(doc(d, 'invoices/vl-co'), vfree('alice', 'co-a', { status: 'void' }));
    await setDoc(doc(d, 'invoices/vl-ann'), vfree('alice', 'co-a', { status: 'void' }));
    await setDoc(doc(d, 'invoices/vl-money'), vmoney('alice', 'co-a', { status: 'void', deleted: true, voidNote: 'x' }));
  });
  await assertFails(updateDoc(doc(alice, 'invoices/vm1'), { deleted: true, voidNote: 'rep voids money' }));             // a rep cannot void an invoice with a payment
  await assertFails(updateDoc(doc(mgrBf, 'invoices/vm2'), { deleted: true, voidNote: 'manager voids money' }));        // nor a manager
  await assertFails(updateDoc(doc(alice, 'invoices/vm3'), { status: 'void' }));                                         // nor by the void status word
  await assertFails(updateDoc(doc(alice, 'invoices/vm3'), { status: 'void', deleted: true, voidNote: 'both' }));
  await assertFails(updateDoc(doc(bob, 'invoices/vm4'), { deleted: true, voidNote: 'other tenant' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/vm5'), { deleted: true, voidNote: 'owner side voids money' })); // the company_admin may
  await assertSucceeds(updateDoc(doc(solo, 'invoices/vm-solo'), { status: 'void', deleted: true, voidNote: 'solo owner' }));
  await assertFails(updateDoc(doc(admin, 'invoices/vm6'), { deleted: true, voidNote: 'platform admin' }));     // (2026-11-14) not the platform admin: voiding takes money out of Collected; the company's owner side does it
  await assertSucceeds(updateDoc(doc(alice, 'invoices/vf1'), { deleted: true, voidNote: 'empty draft-like invoice' }));   // a rep may still void one with no money
  await assertSucceeds(updateDoc(doc(mgrBf, 'invoices/vf2'), { status: 'void' }));
  await assertFails(updateDoc(doc(alice, 'invoices/vf3'), { deleted: true }));                                          // the void note is still required
  // void is final for a rep / manager: status cannot leave 'void'
  await assertFails(updateDoc(doc(alice, 'invoices/vl-rep'), { status: 'sent' }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/vl-mgr'), { status: 'sent' }));
  await assertFails(updateDoc(doc(alice, 'invoices/vl-mgr'), { status: 'paid' }));
  await assertFails(updateDoc(doc(alice, 'invoices/vl-money'), { status: 'sent' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/vl-co'), { status: 'sent' }));                                  // the owner side may reopen it
  await assertSucceeds(updateDoc(doc(alice, 'invoices/vl-ann'), { notes: 'a voided invoice may still be annotated' })); // staying void is fine
  await assertSucceeds(updateDoc(doc(alice, 'invoices/vl-ann'), { status: 'void', notes: 'restating void is fine' }));
  // (4b) security review of #2591: no money added in the write that voids, none onto a void invoice, 'cancelled' and deletedAt are void-ish
  const newPay = (by, amt) => ({ amount: amt, at: new Date(), method: 'cash', recordedBy: by });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['sr1', 'sr2', 'sr3', 'sr4', 'sr5', 'sr6']) await setDoc(doc(d, 'invoices/' + id), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/sr-void-free'), vfree('alice', 'co-a', { status: 'void', deleted: true, voidNote: 'x' }));
    await setDoc(doc(d, 'invoices/sr-void-free2'), vfree('alice', 'co-a', { status: 'void' }));
    for (const id of ['sm1', 'sm2', 'sm3', 'sm4']) await setDoc(doc(d, 'invoices/' + id), vmoney('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/sm-cancel'), vmoney('alice', 'co-a', { status: 'cancelled' }));
    await setDoc(doc(d, 'invoices/sm-co'), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/sm-co2'), vfree('alice', 'co-a'));
  });
  // (1) a payment cannot be added in the same write that voids the invoice, by either void-ish route
  await assertFails(updateDoc(doc(alice, 'invoices/sr1'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, deleted: true, voidNote: 'x' }));
  await assertFails(updateDoc(doc(alice, 'invoices/sr2'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'void' }));
  await assertFails(updateDoc(doc(alice, 'invoices/sr3'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'cancelled' }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/sr4'), { payments: [newPay('mgr-bf', 100)], amountPaid: 100, balanceDue: 400, deleted: true, voidNote: 'x' }));
  // ...nor appended to a void invoice that has none (by deleted flag or by status)
  await assertFails(updateDoc(doc(alice, 'invoices/sr-void-free'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400 }));
  await assertFails(updateDoc(doc(alice, 'invoices/sr-void-free2'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400 }));
  // an ordinary payment on a live invoice, and a void of an empty one, still work
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sr5'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'partial' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sr6'), { status: 'void', deleted: true, voidNote: 'empty', deletedAt: new Date() }));
  // the owner side may still add a payment and void (and append to a void invoice)
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/sm-co'), { payments: [newPay('carol', 100)], amountPaid: 100, balanceDue: 400, deleted: true, voidNote: 'owner' }));
  // (2) a voided invoice that carries money: annotation is fine, money / deletedAt are frozen for a rep
  await assertSucceeds(updateDoc(doc(alice, 'invoices/vl-money'), { notes: 'annotating a voided paid invoice is fine' }));
  await assertFails(updateDoc(doc(alice, 'invoices/vl-money'), { payments: [{ amount: 100, at: new Date(), method: 'cash', recordedBy: 'alice' }, newPay('alice', 5)], amountPaid: 105 }));
  await assertFails(updateDoc(doc(alice, 'invoices/vl-money'), { amountPaid: 0 }));
  // (3) 'cancelled' and deletedAt are void-ish: a rep cannot hide an invoice with money from a job's billing
  await assertFails(updateDoc(doc(alice, 'invoices/sm1'), { status: 'cancelled' }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/sm2'), { status: 'cancelled' }));
  await assertFails(updateDoc(doc(alice, 'invoices/sm3'), { deletedAt: new Date() }));                                    // a deletedAt alone also hides it from billing
  await assertFails(updateDoc(doc(alice, 'invoices/sm-cancel'), { status: 'sent' }));                                     // cancelled is final for a rep too
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sm-cancel'), { notes: 'annotating a cancelled invoice is fine' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/sm4'), { status: 'cancelled' }));                                 // the owner side may
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/sm-cancel'), { status: 'sent' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sm-co2'), { status: 'cancelled' }));                                // an invoice with no money may be cancelled by a rep
  // (3b) review round 2: deletedAt on an empty invoice, then a normal payment, must not leave money on an invoice hidden from billing
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'invoices/da1'), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/da2'), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/da3'), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/da-money'), vmoney('alice', 'co-a', { deletedAt: new Date() }));
  });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/da1'), { deletedAt: new Date() }));                                   // an empty invoice may be hidden...
  await assertFails(updateDoc(doc(alice, 'invoices/da1'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'partial' }));   // ...but no payment can then be recorded on it
  await assertSucceeds(updateDoc(doc(mgrBf, 'invoices/da2'), { deletedAt: new Date() }));
  await assertFails(updateDoc(doc(mgrBf, 'invoices/da2'), { payments: [newPay('mgr-bf', 100)], amountPaid: 100, balanceDue: 400, status: 'partial' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/da3'), { notes: 'a live empty invoice still takes a normal payment next' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/da3'), { payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'partial' }));   // control: same write on an invoice without deletedAt
  await assertFails(updateDoc(doc(alice, 'invoices/da-money'), { payments: [], amountPaid: 0, status: 'sent' }));          // an invoice already hidden with money cannot be undone by its rep
  await assertSucceeds(updateDoc(doc(alice, 'invoices/da-money'), { notes: 'annotating is fine' }));
  // review round 3: the single-write variant, odd deletedAt values, removing deletedAt, and the owner path
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['db1', 'db2', 'db3', 'db4', 'db5', 'db6', 'db-co']) await setDoc(doc(d, 'invoices/' + id), vfree('alice', 'co-a'));
    await setDoc(doc(d, 'invoices/db-had'), vfree('alice', 'co-a', { deletedAt: new Date() }));
    await setDoc(doc(d, 'invoices/db-money'), vmoney('alice', 'co-a', { deletedAt: new Date() }));
  });
  const payW = (extra) => Object.assign({ payments: [newPay('alice', 100)], amountPaid: 100, balanceDue: 400, status: 'partial' }, extra || {});
  await assertFails(updateDoc(doc(alice, 'invoices/db1'), payW({ deletedAt: new Date() })));                              // deletedAt and a payment in ONE write
  for (const [i, odd] of [0, '', false, 'x'].entries()) await assertFails(updateDoc(doc(alice, 'invoices/db' + (i === 0 ? 2 : i === 1 ? 3 : i === 2 ? 4 : 5)), payW({ deletedAt: odd })));   // odd values count too
  await assertFails(updateDoc(doc(alice, 'invoices/db-had'), payW({ deletedAt: deleteField() })));                         // removing deletedAt in the write that adds money
  await assertSucceeds(updateDoc(doc(alice, 'invoices/db-had'), { deletedAt: deleteField() }));                            // removing it alone is a harmless un-hide of an empty invoice
  await assertFails(updateDoc(doc(alice, 'invoices/db-money'), { deletedAt: deleteField() }));                             // but not on an invoice that carries money
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/db-co'), payW({ payments: [newPay('carol', 100)], deletedAt: new Date(), deleted: true, voidNote: 'owner' })));   // the owner side is unchanged
  // the rare path also fits the budget on a full list: a rep annotates a void invoice that has 12 payments
  await env.withSecurityRulesDisabled(async (ctx) => {
    const list = Array.from({ length: 12 }, (_, i) => ({ amount: 10, at: new Date(Date.now() - (40 - i) * 3600000), method: 'cash', recordedBy: 'alice', paymentId: 'z' + i }));
    await setDoc(doc(ctx.firestore(), 'invoices/void12'), { createdBy: 'alice', companyId: 'co-a', status: 'void', deleted: true, voidNote: 'x', total: 1000, amountPaid: 120, balanceDue: 880, payments: list, createdAt: 1 });
  });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/void12'), { notes: 'annotating a void invoice with a full payment list' }));
  // (4) the send lock cannot be a side door into void for an invoice with money
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/sm-lock'), vmoney('alice', 'co-a', { status: 'sent' })); });
  await assertSucceeds(updateDoc(doc(alice, 'invoices/sm-lock'), { status: 'sending', sendingPriorStatus: 'sent', sendingAt: new Date() }));
  await assertFails(updateDoc(doc(alice, 'invoices/sm-lock'), { status: 'void' }));
  // sub payments: another writer (even a company_admin) cannot void or re-point someone else's expense, and a proof path must be the writer's own folder
  await assertFails(updateDoc(doc(coAdmin, 'expenses/sp-nojob'), { deleted: true }));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proof-other'), subPay({ proofPaths: ['receipts/bob/sub-proofs/1_a.jpg'] })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proof-url'), subPay({ proofPaths: ['https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media&token=abc'] })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proof-nonstr'), subPay({ proofPaths: [42] })));
  await assertFails(setDoc(doc(alice, 'expenses/sp-proof-other-folder'), subPay({ proofPaths: ['receipts/alice/other/1_a.jpg'] })));
  // another tenant can neither read, assign nor re-answer a sub payment
  await assertFails(getDoc(doc(bob, 'expenses/sp-nojob')));
  await assertFails(updateDoc(doc(bob, 'expenses/sp-nojob'), { leadId: 'leadB' }));
  await assertFails(updateDoc(doc(bob, 'expenses/sp-nojob'), { notJobCost: true, costType: 'overhead' }));
  // another tenant can neither read nor void a payout
  await assertFails(getDoc(doc(bob, 'expenses/payout-nojob')));
  await assertFails(updateDoc(doc(bob, 'expenses/payout-nojob'), { deleted: true }));
  // another tenant can neither read nor re-sort it
  await assertFails(getDoc(doc(bob, 'expenses/ok-items')));
  await assertFails(updateDoc(doc(bob, 'expenses/ok-items'), { reviewState: 'overhead' }));
  // ── #12: a MEMBER (companyId claim co-a) cannot stamp companyId = own uid ──
  // The `== uid` fallback is solo-only; else a rep could hide the expense from
  // the company_admin/manager rollup + the overhead cron (both filter by tenant).
  await assertFails(setDoc(doc(alice, 'expenses/hide-uid'),
    expDoc('alice', 'alice', 'leadA', 'hidden')));
  // ✅ a TRUE solo (no companyId claim) CAN pin companyId to its own uid
  await assertSucceeds(setDoc(doc(solo, 'expenses/exp-solo'),
    expDoc('solo1', 'solo1', null, 'Home Depot')));
  // ❌ but a solo still cannot pin to a FOREIGN companyId
  await assertFails(setDoc(doc(solo, 'expenses/solo-forge'),
    expDoc('solo1', 'co-a', null, 'forged')));
  // ✅ owner reads her own
  await assertSucceeds(getDoc(doc(alice, 'expenses/exp-alice')));
  // ── Receipt sorter: tenant job-name memory (companyAliases) ──
  await assertSucceeds(setDoc(doc(alice, 'companyAliases/co-a'), { aliases: { lora: 'leadA' }, updatedAt: new Date(), updatedBy: 'alice' }));
  await assertSucceeds(getDoc(doc(alice, 'companyAliases/co-a')));
  await assertSucceeds(getDoc(doc(coAdmin, 'companyAliases/co-a')));          // same tenant, other member
  await assertFails(getDoc(doc(bob, 'companyAliases/co-a')));                  // other tenant
  await assertFails(setDoc(doc(bob, 'companyAliases/co-a'), { aliases: { x: 'y' }, updatedAt: new Date(), updatedBy: 'bob' }));
  await assertFails(setDoc(doc(viewer, 'companyAliases/co-v'), { aliases: {}, updatedAt: new Date(), updatedBy: 'vic' })); // viewer
  await assertFails(setDoc(doc(alice, 'companyAliases/co-a'), { aliases: { a: 'b' }, updatedAt: new Date(), updatedBy: 'someone-else' })); // forged author
  await assertFails(setDoc(doc(alice, 'companyAliases/co-a'), { aliases: 'nope', updatedAt: new Date(), updatedBy: 'alice' }));       // not a map
  await assertFails(setDoc(doc(alice, 'companyAliases/co-a'), { aliases: {}, updatedAt: new Date(), updatedBy: 'alice', extra: 1 }));  // stray key
  await assertFails(deleteDoc(doc(alice, 'companyAliases/co-a')));
  // ✅ company_admin in the SAME tenant reads a rep's expense (team rollup)
  await assertSucceeds(getDoc(doc(coAdmin, 'expenses/exp-alice')));
  // ❌ a rep in ANOTHER tenant cannot read it
  await assertFails(getDoc(doc(bob, 'expenses/exp-alice')));
  // ❌ company_admin cannot reach across tenants (carol co-a → bob co-b)
  await assertFails(getDoc(doc(coAdmin, 'expenses/exp-bob')));
  // ✅ platform admin reads anything
  await assertSucceeds(getDoc(doc(admin, 'expenses/exp-bob')));
  // ❌ anon read blocked
  await assertFails(getDoc(doc(anon, 'expenses/exp-alice')));
  // ✅ owner edits a mutable field (amount correction)
  await assertSucceeds(updateDoc(doc(alice, 'expenses/exp-alice'), { amountCents: 20000 }));
  // ❌ owner cannot correct an amount to a negative value (validExpenseMoney on update too)
  await assertFails(updateDoc(doc(alice, 'expenses/exp-alice'), { amountCents: -1 }));
  // ❌ owner cannot flip costType to a forged value on update
  await assertFails(updateDoc(doc(alice, 'expenses/exp-alice'), { costType: 'refund' }));
  // ❌ owner cannot mutate immutable audit fields
  await assertFails(updateDoc(doc(alice, 'expenses/exp-alice'), { companyId: 'co-b' }));
  await assertFails(updateDoc(doc(alice, 'expenses/exp-alice'), { userId: 'bob' }));
  await assertFails(updateDoc(doc(alice, 'expenses/exp-alice'), { createdBy: 'bob' }));
  // ✅ company-wide spend query (supplier report shape): staff + companyId filter
  await assertSucceeds(getDocs(query(collection(coAdmin, 'expenses'),
    where('companyId', '==', 'co-a'), orderBy('date', 'desc'), limit(50))));
  // ✅ rep queries her OWN spend (userId-scoped list)
  await assertSucceeds(getDocs(query(collection(alice, 'expenses'),
    where('userId', '==', 'alice'), orderBy('date', 'desc'), limit(50))));
  // ❌ unfiltered scan by a rep → blocked
  await assertFails(getDocs(query(collection(alice, 'expenses'),
    orderBy('date', 'desc'), limit(50))));
  // ❌ a rep cannot scan another tenant's spend
  await assertFails(getDocs(query(collection(bob, 'expenses'),
    where('companyId', '==', 'co-a'), orderBy('date', 'desc'), limit(50))));
  // ❌ a viewer cannot create one either (2026-09-25, Jo's decision B: viewer
  // is read-only everywhere). This line used to pin the create as ALLOWED,
  // "matches /leads", and /leads create now refuses a viewer too (34 below).
  await assertFails(setDoc(doc(viewer, 'expenses/exp-vic'), expDoc('vic', 'co-v', null, 'Lowes')));
  // The update/delete denials below need a real row to refuse, or they would
  // pass on "no such doc" instead of on the role. Seed it with rules off.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'expenses/exp-vic'), expDoc('vic', 'co-v', null, 'Lowes'));
  });
  // ❌ a viewer cannot mutate or delete (read-only role)
  await assertFails(updateDoc(doc(viewer, 'expenses/exp-vic'), { amountCents: 999 }));
  await assertFails(deleteDoc(doc(viewer, 'expenses/exp-vic')));
  // ✅ solo operator (NO role claim — Joe's case) can create + edit + delete own
  await assertSucceeds(setDoc(doc(dave, 'expenses/exp-dave'), expDoc('dave', 'co-d', null, 'Home Depot')));
  await assertSucceeds(updateDoc(doc(dave, 'expenses/exp-dave'), { amountCents: 800 }));
  await assertSucceeds(deleteDoc(doc(dave, 'expenses/exp-dave')));

  // 27. RECURRING EXPENSES (templates) — same owner/company-shared shape.
  function recDoc(uid, companyId) {
    return { userId: uid, companyId: companyId, name: 'Liability Insurance', amountCents: 20000,
      category: 'insurance', costType: 'overhead', frequency: 'monthly', status: 'active',
      nextDueDate: new Date(), createdAt: new Date(), createdBy: uid, updatedAt: new Date() };
  }
  await assertSucceeds(setDoc(doc(alice, 'recurringExpenses/rec-a'), recDoc('alice', 'co-a')));
  await assertSucceeds(getDoc(doc(coAdmin, 'recurringExpenses/rec-a')));    // same-company staff read
  await assertFails(getDoc(doc(bob, 'recurringExpenses/rec-a')));           // cross-tenant denied
  await assertFails(setDoc(doc(alice, 'recurringExpenses/rec-forge'), recDoc('bob', 'co-a'))); // forged userId
  await assertSucceeds(updateDoc(doc(alice, 'recurringExpenses/rec-a'), { status: 'paused' }));
  await assertFails(updateDoc(doc(alice, 'recurringExpenses/rec-a'), { companyId: 'co-b' })); // immutable

  // 28. SUPPLIERS (1099 tracking) — NO tin field allowed; private subtree locked.
  function supDoc(uid, companyId) {
    return { userId: uid, companyId: companyId, displayName: 'Crew Co', legalName: 'Crew Co LLC',
      taxClassification: 'sole_prop', is1099Eligible: true, w9Status: 'received',
      createdAt: new Date(), createdBy: uid, updatedAt: new Date() };
  }
  await assertSucceeds(setDoc(doc(alice, 'suppliers/sup-a'), supDoc('alice', 'co-a')));
  await assertSucceeds(getDoc(doc(coAdmin, 'suppliers/sup-a')));            // same-company staff read
  await assertFails(getDoc(doc(bob, 'suppliers/sup-a')));                   // cross-tenant denied
  // ❌ a client write carrying a raw TIN/SSN/EIN is HARD-REJECTED
  await assertFails(setDoc(doc(alice, 'suppliers/sup-tin'),
    Object.assign(supDoc('alice', 'co-a'), { tin: '123-45-6789' })));
  await assertFails(updateDoc(doc(alice, 'suppliers/sup-a'), { ssn: '123456789' }));
  // ✅ a normal field update works
  await assertSucceeds(updateDoc(doc(alice, 'suppliers/sup-a'), { w9Status: 'verified' }));
  // ❌ the server-only private TIN subtree denies ALL client read/write
  await assertFails(getDoc(doc(alice, 'suppliers/sup-a/private/tin')));
  await assertFails(setDoc(doc(alice, 'suppliers/sup-a/private/tin'), { enc: 'x' }));

  // ── TEAM PIPELINE VISIBILITY (2026-07-06) ─────────────────────
  // Leads reads are company-scoped for company_admin/manager/viewer
  // (the /expenses shape); sales_rep stays own-only and writes are NOT
  // widened. Fresh contexts + fixtures here because earlier tests
  // hard-delete leadCar and the legacy leadA/leadB deliberately carry
  // NO companyId (they now double as the legacy-doc protection probe).
  const mgrA     = env.authenticatedContext('mia',  { role: 'manager', companyId: 'co-a' }).firestore();
  const viewerA  = env.authenticatedContext('vera', { role: 'viewer',  companyId: 'co-a' }).firestore();
  const mgrB     = env.authenticatedContext('mob',  { role: 'manager', companyId: 'co-b' }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/leadA2'), { userId: 'alice', name: 'Alice Team Lead', companyId: 'co-a' });
    await setDoc(doc(db, 'leads/leadCar2'), { userId: 'carol', name: 'Carol Lead 2', companyId: 'co-a' });
    await setDoc(doc(db, 'leads/leadA2/activity/act1'),
      { userId: 'alice', type: 'note', source: 'rep', note: 'seeded' });
    await setDoc(doc(db, 'leads/leadA2/tasks/task1'),
      { userId: 'alice', title: 'call back', done: false });
    await setDoc(doc(db, 'leads/leadA2/notes/note1'),
      { userId: 'alice', text: 'roof notes' });
    await setDoc(doc(db, 'leads/leadDel'), { userId: 'alice', name: 'Delete Me', companyId: 'co-a' });
    await setDoc(doc(db, 'photos/photoA2'), { userId: 'alice', leadId: 'leadA2', url: 'p/a2.jpg' });
    await setDoc(doc(db, 'photos/photoNoLead'), { userId: 'alice', url: 'p/orphan.jpg' });
    // Stamped photos (migration 004 / post-2026-07 clients): companyId on
    // the doc, deliberately NO leadId — isolates the companyId read clause
    // from the docLeadInMyCompany fallback.
    await setDoc(doc(db, 'photos/photoStamped'), { userId: 'alice', companyId: 'co-a', url: 'p/stamped.jpg' });
    await setDoc(doc(db, 'photos/photoStampedB'), { userId: 'bob', companyId: 'co-b', url: 'p/stamped-b.jpg' });
    // Alert-outbox ledger (admin-SDK-written; see functions/lead-alert.js)
    await setDoc(doc(db, 'alert_outbox/obxA'), { kind: 'lead-alert', collection: 'contact_leads', companyId: 'co-a', target: { emails: ['a@co-a.test'], sms: null }, emailStatus: 'sent', smsStatus: 'skipped:no-target' });
    await setDoc(doc(db, 'alert_outbox/obxNbd'), { kind: 'lead-alert', collection: 'contact_leads', companyId: null, target: { emails: ['jd@x.test'], sms: null }, emailStatus: 'sent', smsStatus: 'sent' });
    await setDoc(doc(db, 'leads/leadA/activity/legacy-act'),
      { userId: 'alice', type: 'note', source: 'rep', note: 'legacy parent' });
  });

  // ✅ company_admin / manager / viewer read a teammate's lead in THEIR company
  await assertSucceeds(getDoc(doc(coAdmin, 'leads/leadA2')));
  await assertSucceeds(getDoc(doc(mgrA, 'leads/leadA2')));
  await assertSucceeds(getDoc(doc(viewerA, 'leads/leadA2')));
  // ❌ sales_rep does NOT read a teammate's lead (own-only — Wave 110)
  await assertFails(getDoc(doc(alice, 'leads/leadCar2')));
  // ❌ cross-tenant stays dead for every role
  await assertFails(getDoc(doc(bob, 'leads/leadA2')));
  await assertFails(getDoc(doc(viewer, 'leads/leadA2'))); // viewer of co-v
  // ❌ LEGACY doc without companyId: company clause must NOT widen it —
  // owner-only forever (absent-key access errors to deny).
  await assertFails(getDoc(doc(coAdmin, 'leads/leadA')));
  await assertFails(getDoc(doc(mgrA, 'leads/leadA')));

  // ✅ the team kanban LIST query is provable: where('companyId','==',claim)
  await assertSucceeds(getDocs(query(collection(mgrA, 'leads'), where('companyId', '==', 'co-a'))));
  await assertSucceeds(getDocs(query(collection(viewerA, 'leads'), where('companyId', '==', 'co-a'))));
  // ❌ …but not for sales_rep (rule excludes the role) nor cross-tenant
  await assertFails(getDocs(query(collection(alice, 'leads'), where('companyId', '==', 'co-a'))));
  await assertFails(getDocs(query(collection(bob, 'leads'), where('companyId', '==', 'co-a'))));
  // ✅ the classic own-leads query stays provable for everyone
  await assertSucceeds(getDocs(query(collection(alice, 'leads'), where('userId', '==', 'alice'))));

  // ── MANAGER EDIT RIGHTS (2026-07-06, Jo's product call) ────────
  // Same-company staff UPDATE any tenant lead (kanban fully workable)…
  await assertSucceeds(updateDoc(doc(mgrA, 'leads/leadA2'), { stage: 'contacted' }));
  await assertSucceeds(updateDoc(doc(coAdmin, 'leads/leadA2'), { stage: 'inspected' }));
  // …but provenance is FROZEN: no reassigning ownership or re-tenanting.
  await assertFails(updateDoc(doc(mgrA, 'leads/leadA2'), { userId: 'mia' }));
  await assertFails(updateDoc(doc(mgrA, 'leads/leadA2'), { companyId: 'co-b' }));
  // Viewer stays read-only; cross-tenant staff stays dead; legacy
  // no-companyId docs stay owner-only for writes too.
  await assertFails(updateDoc(doc(viewerA, 'leads/leadA2'), { stage: 'x' }));
  await assertFails(updateDoc(doc(mgrB, 'leads/leadA2'), { stage: 'x' }));
  await assertFails(updateDoc(doc(mgrA, 'leads/leadA'), { stage: 'x' }));
  // DELETE: managers manage the board but don't destroy data — only the
  // lead owner or the tenant's company_admin can delete.
  await assertFails(deleteDoc(doc(viewerA, 'leads/leadA2')));
  await assertFails(deleteDoc(doc(mgrA, 'leads/leadDel')));
  await assertFails(deleteDoc(doc(mgrB, 'leads/leadDel')));
  await assertSucceeds(deleteDoc(doc(coAdmin, 'leads/leadDel')));

  // ❌ the review's load-bearing probe: a STAFF role in the WRONG tenant
  // must not make the company LIST query provable — role alone never
  // crosses the companyId wall.
  await assertFails(getDocs(query(collection(mgrB, 'leads'), where('companyId', '==', 'co-a'))));
  await assertFails(getDoc(doc(mgrB, 'leads/leadA2')));

  // ✅ subcollections follow the parent: staff/viewer read a teammate
  // lead's activity AND tasks/notes (the two blocks a whitespace-variant
  // edit initially missed — pinned here so they can't drift apart again);
  // cross-tenant + legacy-parent stay denied.
  await assertSucceeds(getDoc(doc(mgrA, 'leads/leadA2/activity/act1')));
  await assertSucceeds(getDoc(doc(viewerA, 'leads/leadA2/activity/act1')));
  await assertSucceeds(getDoc(doc(mgrA, 'leads/leadA2/tasks/task1')));
  await assertSucceeds(getDoc(doc(viewerA, 'leads/leadA2/notes/note1')));
  await assertFails(getDoc(doc(bob, 'leads/leadA2/activity/act1')));
  await assertFails(getDoc(doc(mgrB, 'leads/leadA2/tasks/task1')));
  await assertFails(getDoc(doc(mgrA, 'leads/leadA/activity/legacy-act')));
  // ✅ …and the UNFILTERED subcollection LIST the customer page actually
  // issues (tasks.js orderBy-only getDocs) is provable for same-company
  // staff — the parent get() is constant across the whole query — and
  // stays dead cross-tenant.
  await assertSucceeds(getDocs(collection(mgrA, 'leads/leadA2/tasks')));
  await assertSucceeds(getDocs(collection(viewerA, 'leads/leadA2/notes')));
  await assertFails(getDocs(collection(mgrB, 'leads/leadA2/tasks')));

  // ✅ PHOTOS follow the referenced lead (docLeadInMyCompany): company
  // readers see a tenant lead's gallery — including the leadId-only LIST
  // query the customer page issues for teammate leads — while writes and
  // orphan photos (no leadId) stay owner-only, and cross-tenant stays dead.
  await assertSucceeds(getDoc(doc(mgrA, 'photos/photoA2')));
  await assertSucceeds(getDoc(doc(viewerA, 'photos/photoA2')));
  await assertSucceeds(getDocs(query(collection(mgrA, 'photos'), where('leadId', '==', 'leadA2'))));
  await assertFails(getDoc(doc(mgrB, 'photos/photoA2')));
  await assertFails(getDocs(query(collection(mgrB, 'photos'), where('leadId', '==', 'leadA2'))));
  await assertFails(getDoc(doc(bob, 'photos/photoA2')));
  await assertFails(getDoc(doc(mgrA, 'photos/photoNoLead')));
  await assertFails(updateDoc(doc(mgrA, 'photos/photoA2'), { phase: 'After' }));
  await assertSucceeds(getDoc(doc(alice, 'photos/photoNoLead')));

  // ✅ STAMPED photos (companyId on the doc — migration 004 + new clients):
  // company readers get them WITHOUT a leadId, and the dashboard
  // thumbnail-cache LIST query where('companyId','==',claim) is provable.
  await assertSucceeds(getDoc(doc(alice, 'photos/photoStamped')));   // owner first
  await assertSucceeds(getDoc(doc(mgrA, 'photos/photoStamped')));
  await assertSucceeds(getDoc(doc(viewerA, 'photos/photoStamped')));
  await assertSucceeds(getDocs(query(collection(mgrA, 'photos'), where('companyId', '==', 'co-a'))));
  await assertSucceeds(getDocs(query(collection(viewerA, 'photos'), where('companyId', '==', 'co-a'))));
  await assertSucceeds(getDocs(query(collection(mgrB, 'photos'), where('companyId', '==', 'co-b'))));
  // ❌ sales_rep is excluded from company reads; staff never cross tenants;
  // stamping doesn't widen writes.
  await assertFails(getDocs(query(collection(bob, 'photos'), where('companyId', '==', 'co-b'))));
  await assertFails(getDocs(query(collection(mgrB, 'photos'), where('companyId', '==', 'co-a'))));
  await assertFails(getDoc(doc(mgrB, 'photos/photoStamped')));
  await assertFails(updateDoc(doc(mgrA, 'photos/photoStamped'), { phase: 'After' }));
  await assertFails(updateDoc(doc(viewerA, 'photos/photoStamped'), { caption: 'x' }));

  // ✅ ALERT OUTBOX: tenant readers see their OWN company's alert ledger
  // (incl. the provable companyId LIST query); NBD-fallback (companyId
  // null) docs are platform-admin only; nothing is client-writable.
  await assertSucceeds(getDoc(doc(coAdmin, 'alert_outbox/obxA')));
  await assertSucceeds(getDoc(doc(mgrA, 'alert_outbox/obxA')));
  await assertSucceeds(getDocs(query(collection(mgrA, 'alert_outbox'), where('companyId', '==', 'co-a'))));
  await assertSucceeds(getDoc(doc(admin, 'alert_outbox/obxNbd')));
  await assertFails(getDoc(doc(mgrB, 'alert_outbox/obxA')));
  await assertFails(getDoc(doc(bob, 'alert_outbox/obxA')));
  await assertFails(getDoc(doc(coAdmin, 'alert_outbox/obxNbd')));
  await assertFails(setDoc(doc(coAdmin, 'alert_outbox/forged'),
    { kind: 'lead-alert', companyId: 'co-a', target: { emails: ['x@y.z'] } }));
  await assertFails(updateDoc(doc(coAdmin, 'alert_outbox/obxA'), { emailStatus: 'scrubbed' }));

  // ✅ CREATE pins companyId to the caller's tenant but still accepts its
  // absence (cached pre-stamp bundles keep uploading). #12 guard extended
  // 2026-08-10: uid-as-companyId is now legal ONLY for true solos (no
  // companyId claim) — a claim-carrying member stamping their own uid would
  // hide the photo from the company gallery/rollup (the expenses threat
  // model applied to every rollup-feeding create).
  await assertSucceeds(setDoc(doc(alice, 'photos/newStamped'),
    { userId: 'alice', companyId: 'co-a', url: 'p/n1.jpg' }));
  await assertFails(setDoc(doc(alice, 'photos/newSoloKey'),
    { userId: 'alice', companyId: 'alice', url: 'p/n2.jpg' }));
  await assertSucceeds(setDoc(doc(solo, 'photos/newTrueSolo'),
    { userId: 'solo1', companyId: 'solo1', url: 'p/n2b.jpg' }));
  await assertSucceeds(setDoc(doc(alice, 'photos/newLegacy'),
    { userId: 'alice', url: 'p/n3.jpg' }));
  await assertFails(setDoc(doc(alice, 'photos/newForeign'),
    { userId: 'alice', companyId: 'co-b', url: 'p/n4.jpg' }));
  // ✅ collaboration writes follow the parent for same-company staff:
  // a well-shaped timeline note, a task, a note — all F-05 constraints
  // still bind (source/type/denylist proven by the earlier F-05 block).
  await assertSucceeds(setDoc(doc(mgrA, 'leads/leadA2/activity/mgr-note'),
    { userId: 'mia', type: 'note', source: 'rep', note: 'manager follow-up' }));
  await assertSucceeds(setDoc(doc(mgrA, 'leads/leadA2/tasks/mgr-task'),
    { userId: 'mia', title: 'call back', done: false }));
  await assertSucceeds(setDoc(doc(coAdmin, 'leads/leadA2/notes/ca-note'),
    { userId: 'carol', text: 'owner note' }));
  // ✅ documents + drawings, completing that same 2026-07 pass. Both kept the
  // pre-pass owner-only WRITE clause while their READ already admitted a
  // company reader, so a manager could see every document on a teammate's
  // lead and attach none — no signed doc, no generated contract, and no
  // photo-report row once photo-report.js started filing one.
  await assertSucceeds(setDoc(doc(mgrA, 'leads/leadA2/documents/mgr-doc'),
    { name: 'HomeownerPhotos.pdf', url: 'https://x/y.pdf', uploadedBy: 'mia', source: 'photo_report' }));
  await assertSucceeds(setDoc(doc(coAdmin, 'leads/leadA2/drawings/ca-draw'),
    { userId: 'carol', shapes: [] }));
  // …and the owner still writes their own, unchanged.
  await assertSucceeds(setDoc(doc(alice, 'leads/leadA2/documents/owner-doc'),
    { name: 'signed.pdf', url: 'https://x/s.pdf', uploadedBy: 'alice' }));
  // ❌ …but never cross-tenant, never viewer, and never with a forged shape.
  await assertFails(setDoc(doc(mgrB, 'leads/leadA2/activity/xt-forge'),
    { userId: 'mob', type: 'note', source: 'rep', note: 'nope' }));
  await assertFails(setDoc(doc(viewerA, 'leads/leadA2/tasks/viewer-task'),
    { userId: 'vera', title: 'nope', done: false }));
  // viewer is read-only on the two collections just widened — isCompanyStaff()
  // is company_admin|manager only, and this is the assertion that proves the
  // widening did not reach for isCompanyReader() by mistake.
  await assertFails(setDoc(doc(viewerA, 'leads/leadA2/documents/viewer-doc'),
    { name: 'nope.pdf', url: 'https://x/n.pdf', uploadedBy: 'vera' }));
  await assertFails(setDoc(doc(viewerA, 'leads/leadA2/drawings/viewer-draw'),
    { userId: 'vera', shapes: [] }));
  // …and a manager in ANOTHER tenant still cannot touch either.
  await assertFails(setDoc(doc(mgrB, 'leads/leadA2/documents/xt-doc'),
    { name: 'nope.pdf', url: 'https://x/n.pdf', uploadedBy: 'mob' }));
  await assertFails(setDoc(doc(mgrB, 'leads/leadA2/drawings/xt-draw'),
    { userId: 'mob', shapes: [] }));
  // Walkthrough videos (2026-12-29): read like the drawings, written by the server only. A client that could write
  // one could show a homeowner a clip nobody marked, or aim the server's delete at another file.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leads/leadA2/clips/AbCdEfGh12345678'), { leadId: 'leadA2', companyId: 'co-a', userId: 'alice', status: 'ready', customerVisible: false });
  });
  const clipA = 'leads/leadA2/clips/AbCdEfGh12345678';
  await assertSucceeds(getDoc(doc(alice, clipA)));                                              // whose customer it is
  await assertSucceeds(getDocs(collection(mgrA, 'leads/leadA2/clips')));                        // their manager
  await assertFails(getDoc(doc(mgrB, clipA)));                                                  // another company
  await assertFails(getDoc(doc(anon, clipA)));
  await assertFails(updateDoc(doc(alice, clipA), { customerVisible: true }));                   // even the owner goes through jobClip
  await assertFails(updateDoc(doc(coAdmin, clipA), { uploadPath: 'documents/bob/x/y.html' }));
  await assertFails(deleteDoc(doc(alice, clipA)));
  await assertFails(setDoc(doc(alice, 'leads/leadA2/clips/ZbCdEfGh12345678'), { status: 'queued', userId: 'alice' }));
  await assertFails(setDoc(doc(mgrA, 'leads/leadA2/activity/mgr-webhook-forge'),
    { userId: 'mia', type: 'note', source: 'rep', note: 'x', stripeInvoiceId: 'in_123' }));

  // 28a2. DOCUMENT STATUS (2026-09-17 lifecycle field) — documentStatusWriteOk()
  // is shape-only (draft/sent/signed), NOT access-tier gating. onPersistFinalized
  // (in-person signing, document-generator.js) sets 'signed' via a plain client
  // updateDoc, same trust bar signedAt/signedSigners have always had — there is
  // no Cloud Function in that path to defer to, so 'signed' has to stay reachable
  // by the same owner-or-same-company-staff writers as every other field here.
  await assertSucceeds(setDoc(doc(alice, 'leads/leadA2/documents/status-draft'),
    { name: 'contract.html', status: 'draft' }));
  await assertSucceeds(setDoc(doc(mgrA, 'leads/leadA2/documents/status-sent'),
    { name: 'contract.html', status: 'sent' }));
  await assertSucceeds(setDoc(doc(alice, 'leads/leadA2/documents/status-signed'),
    { name: 'contract.html', status: 'signed' }));
  await assertFails(setDoc(doc(alice, 'leads/leadA2/documents/status-bogus'),
    { name: 'contract.html', status: 'made_up_status' }));
  // absence-safe — a write that never touches status still succeeds (e.g.
  // the homeowner-share toggle on an already-created row).
  await assertSucceeds(updateDoc(doc(alice, 'leads/leadA2/documents/status-draft'),
    { sharedWithHomeowner: true }));

  // 28b. WARRANTY CLAIMS (2026-09-15 Warranty Claim lane) — same
  // owner-or-same-company-staff shape as documents/drawings just above,
  // plus warrantyClaimWriteOk()'s enum gate on status/reason.
  await assertSucceeds(setDoc(doc(alice, 'leads/leadA2/warrantyClaims/claim-owner'),
    { status: 'open', reason: 'workmanship', issueDescription: 'leak at chimney' }));
  await assertSucceeds(setDoc(doc(mgrA, 'leads/leadA2/warrantyClaims/claim-mgr'),
    { status: 'scheduled', reason: 'material', scheduledDate: '2026-10-01' }));
  await assertSucceeds(getDoc(doc(viewerA, 'leads/leadA2/warrantyClaims/claim-owner')));
  // ❌ viewer read-only, cross-tenant staff dead, forged status/reason denied.
  await assertFails(setDoc(doc(viewerA, 'leads/leadA2/warrantyClaims/viewer-claim'),
    { status: 'open', reason: 'workmanship' }));
  await assertFails(setDoc(doc(mgrB, 'leads/leadA2/warrantyClaims/xt-claim'),
    { status: 'open', reason: 'workmanship' }));
  await assertFails(getDoc(doc(mgrB, 'leads/leadA2/warrantyClaims/claim-owner')));
  await assertFails(setDoc(doc(alice, 'leads/leadA2/warrantyClaims/bad-status'),
    { status: 'made_up_status', reason: 'workmanship' }));
  await assertFails(setDoc(doc(alice, 'leads/leadA2/warrantyClaims/bad-reason'),
    { status: 'open', reason: 'made_up_reason' }));
  // ✅ absence-safe — a claim update that never touches status/reason
  // (e.g. just diagnosisNotes) still succeeds.
  await assertSucceeds(updateDoc(doc(alice, 'leads/leadA2/warrantyClaims/claim-owner'),
    { diagnosisNotes: 'found a gap in the flashing' }));

  // 28c. openClaimIdOk() — the LEAD's own denormalized pointer field.
  // leadD (used by the stageWriteOk/paperworkFieldsOk blocks above) is
  // hard-deleted by section 23, so this reuses leadA2/alice like the
  // documents/drawings block just above instead.
  await assertSucceeds(updateDoc(doc(alice, 'leads/leadA2'), { openWarrantyClaimId: 'claim-owner' }));
  await assertSucceeds(updateDoc(doc(alice, 'leads/leadA2'), { openWarrantyClaimId: null }));
  await assertFails(updateDoc(doc(alice, 'leads/leadA2'), { openWarrantyClaimId: 123 }));
  await assertFails(updateDoc(doc(alice, 'leads/leadA2'), { openWarrantyClaimId: 'x'.repeat(61) }));
  await assertSucceeds(updateDoc(doc(alice, 'leads/leadA2'), { openWarrantyClaimId: 'x'.repeat(60) }));

  // 28d. DELETE on leads/{id}/documents and leads/{id}/warrantyClaims
  // (2026-09-25). Both used a single `allow write` that ended in a shape
  // validator (documentStatusWriteOk / warrantyClaimWriteOk) reading
  // request.resource. That is null on a delete, so EVERY client delete was
  // denied, owner included (the emulator says "Null value error" at the
  // helper). The rows outlived their own lead: 2 per phone-customer E2E run.
  // Delete is now its own line with exactly the create/update writer check:
  // the lead owner, or company_admin/manager in the parent lead's tenant.
  // The denials pin that it was not widened past that.
  //
  // 2026-09-25, Jo's decisions on the #1771 review (final): (A) hard delete is
  // the set that can delete the LEAD, i.e. the owner or a company_admin of the
  // lead's tenant, so a manager is now refused the delete (create/update and
  // the deleted:true soft delete stay); (B) a viewer writes nothing, so the
  // viewer-owner lines at the end of this block flipped from allowed to denied.
  const repA2    = env.authenticatedContext('ray', { role: 'sales_rep', companyId: 'co-a' }).firestore();
  const coAdminB = env.authenticatedContext('cob', { role: 'company_admin', companyId: 'co-b' }).firestore();
  // Staff of co-v, the tenant of the viewer-owned lead leadV (2026-09-25).
  const mgrV     = env.authenticatedContext('vmgr', { role: 'manager', companyId: 'co-v' }).firestore();
  const coAdminV = env.authenticatedContext('vca',  { role: 'company_admin', companyId: 'co-v' }).firestore();
  // A homeowner has no rules-level identity: the portal reaches lead data only
  // through token-checked Cloud Functions (admin SDK). The most a homeowner's
  // browser can hold is an anonymous Auth session. This one even carries
  // claims naming the lead and its portal token, which must grant nothing.
  const homeowner = env.authenticatedContext('ho-portal-1', {
    firebase: { sign_in_provider: 'anonymous', identities: {} },
    portalToken: 'TOKEN123', leadId: 'leadA2',
  }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const sub of ['documents', 'warrantyClaims']) {
      // An UNSIGNED document (2026-09-29). This block tests WHO may hard-delete
      // (decision A's role tiers). A signed row is now locked outright — Jo's
      // later decision the same night: archive only, never hard-deleted, never
      // edited — which §41 covers. With a signed fixture here the tiers could
      // no longer be observed.
      const row = sub === 'documents'
        ? { name: 'contract.html', status: 'sent', uploadedBy: 'alice' }
        : { status: 'resolved', reason: 'workmanship' };
      for (const id of ['del-owner', 'del-mgr', 'del-ca']) {
        await setDoc(doc(db, 'leads/leadA2/' + sub + '/' + id), row);
      }
      // leadA is alice's LEGACY lead (no companyId): owner-only, as on writes.
      await setDoc(doc(db, 'leads/leadA/' + sub + '/del-legacy'), row);
      // A row whose parent lead is already gone (the orphan class).
      await setDoc(doc(db, 'leads/leadGone/' + sub + '/orphan'), row);
      // leadV is owned by vic, whose role is VIEWER (see 23).
      await setDoc(doc(db, 'leads/leadV/' + sub + '/del-vowner'), row);
    }
  });
  for (const sub of ['documents', 'warrantyClaims']) {
    const p = (id) => 'leads/leadA2/' + sub + '/' + id;
    // ❌ nobody outside the writer set, starting with the non-owner roles
    //    inside the lead's own tenant.
    await assertFails(deleteDoc(doc(viewerA,   p('del-owner'))));   // same-tenant viewer
    await assertFails(deleteDoc(doc(repA2,     p('del-owner'))));   // same-tenant rep, not the owner
    await assertFails(deleteDoc(doc(admin,     p('del-owner'))));   // platform admin: never had write here
    await assertFails(deleteDoc(doc(mgrB,      p('del-owner'))));   // other tenant, manager
    await assertFails(deleteDoc(doc(coAdminB,  p('del-owner'))));   // other tenant, company_admin
    await assertFails(deleteDoc(doc(bob,       p('del-owner'))));   // other tenant, rep
    await assertFails(deleteDoc(doc(anon,      p('del-owner'))));   // signed out
    await assertFails(deleteDoc(doc(homeowner, p('del-owner'))));   // homeowner / portal session
    // ✅ the owner and a same-tenant company_admin: the set that can delete
    //    the lead itself (decision A).
    await assertSucceeds(deleteDoc(doc(alice,   p('del-owner'))));
    await assertSucceeds(deleteDoc(doc(coAdmin, p('del-ca'))));
    // ❌ a same-tenant MANAGER no longer hard-deletes (decision A)…
    await assertFails(deleteDoc(doc(mgrA, p('del-mgr'))));
    // …✅ but still creates, updates, and soft-deletes (deleted:true is an
    //    update), exactly as before.
    await assertSucceeds(setDoc(doc(mgrA, p('mgr-created')),
      sub === 'documents' ? { name: 'mgr.html', status: 'draft' } : { status: 'open', reason: 'workmanship' }));
    await assertSucceeds(updateDoc(doc(mgrA, p('del-mgr')), { note: 'manager edit' }));
    await assertSucceeds(updateDoc(doc(mgrA, p('del-mgr')), { deleted: true }));
    // …and the rows are really gone, except the one the manager could not
    // delete, which is still there, soft-deleted.
    for (const id of ['del-owner', 'del-ca']) {
      assert.strictEqual((await getDoc(doc(alice, p(id)))).exists(), false, sub + '/' + id + ' should be deleted');
    }
    const mgrRow = await getDoc(doc(alice, p('del-mgr')));
    assert.strictEqual(mgrRow.exists(), true, sub + '/del-mgr must survive the manager delete');
    assert.strictEqual(mgrRow.data().deleted, true, sub + '/del-mgr should carry the soft delete');
    // Legacy lead (no companyId): the owner deletes, a same-company manager
    // cannot, since the tenant clause needs a companyId on the parent.
    await assertFails(deleteDoc(doc(mgrA, 'leads/leadA/' + sub + '/del-legacy')));
    await assertSucceeds(deleteDoc(doc(alice, 'leads/leadA/' + sub + '/del-legacy')));
    // A VIEWER who owns the lead. #1771's fixup pinned these two lines as
    // ALLOWED (the owner branch ignored role) and said to flip both together
    // once a viewer-owner became read-only across every lead subcollection.
    // Decision B (2026-09-25) is that change: both are now DENIED, like the
    // lead doc itself (23, Audit #3 F-1). The 34 block below covers the other
    // subcollections.
    const vrow = 'leads/leadV/' + sub + '/del-vowner';
    await assertFails(updateDoc(doc(viewer, vrow), { note: 'x' }));
    await assertFails(deleteDoc(doc(viewer, vrow)));
    // Controls on the same viewer-owned lead, so the two denials above can only
    // be the role: the lead's tenant manager can still update the row (and not
    // hard-delete it, decision A); its company_admin can delete it.
    await assertSucceeds(updateDoc(doc(mgrV, vrow), { note: 'staff edit' }));
    await assertFails(deleteDoc(doc(mgrV, vrow)));
    await assertSucceeds(deleteDoc(doc(coAdminV, vrow)));
    assert.strictEqual((await getDoc(doc(coAdminV, vrow))).exists(), false, vrow + ' should be deleted');
    // Parent lead already hard-deleted: while it is absent the owner check
    // (which reads the lead) fails for every caller, the old owner included.
    // That does not make the row private: any signed-in user may create a
    // lead at a free id with themselves as owner, and would then pass this
    // check. That is why functions/lead-artifact-cleanup.js (onLeadDeleted)
    // sweeps these rows with the admin SDK when the lead is hard-deleted.
    await assertFails(deleteDoc(doc(alice, 'leads/leadGone/' + sub + '/orphan')));
  }
  // (The create/update shape gate the split kept is pinned by 28a2/28b above:
  // status-bogus, bad-status and bad-reason still have to be denied.)

  // 29. USER TEMPLATE-SYNC SUBCOLLECTIONS (feat/template-sync).
  //     job-templates.js mirrors + hydrates custom job templates at
  //     users/{uid}/jobTemplates/{tplId} — including the single '_usage'
  //     rollup doc — and template-suite.js mirrors at
  //     users/{uid}/templates/{tplId}. Contract: owner full read/write
  //     (create/update/delete — remove() deletes the mirror doc), platform
  //     admin may read (support context), stranger + anon fully denied.
  //     These pin the EXPLICIT subcollection matches added under
  //     /users/{uid} so the sync can't silently 403 again.
  const jtTpl = { id: 'jt_custom_deck_x1', name: 'Deck repair custom', custom: true,
    updatedAt: new Date().toISOString(), items: [] };
  // ✅ owner create / read / update
  await assertSucceeds(setDoc(doc(alice, 'users/alice/jobTemplates/jt_custom_deck_x1'), jtTpl));
  await assertSucceeds(getDoc(doc(alice, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  await assertSucceeds(updateDoc(doc(alice, 'users/alice/jobTemplates/jt_custom_deck_x1'),
    { name: 'Deck repair custom v2', updatedAt: new Date().toISOString() }));
  // ✅ the '_usage' rollup doc rides the same rule (owner read/write)
  await assertSucceeds(setDoc(doc(alice, 'users/alice/jobTemplates/_usage'),
    { kind: 'usage', usage: { jt_custom_deck_x1: { n: 2, last: 1752900000000 } },
      updatedAt: new Date().toISOString() }));
  await assertSucceeds(getDoc(doc(alice, 'users/alice/jobTemplates/_usage')));
  // ❌ stranger read/write denied; anon denied
  await assertFails(getDoc(doc(bob, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  await assertFails(setDoc(doc(bob, 'users/alice/jobTemplates/forged'), { id: 'forged', name: 'x' }));
  await assertFails(updateDoc(doc(bob, 'users/alice/jobTemplates/jt_custom_deck_x1'), { name: 'hijack' }));
  await assertFails(deleteDoc(doc(bob, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  await assertFails(getDoc(doc(anon, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  await assertFails(getDoc(doc(bob, 'users/alice/jobTemplates/_usage')));
  // ✅ platform admin reads (support context)
  await assertSucceeds(getDoc(doc(admin, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  // ✅ owner delete (JobTemplates.remove() cloud cleanup path)
  await assertSucceeds(deleteDoc(doc(alice, 'users/alice/jobTemplates/jt_custom_deck_x1')));
  // 29f. THE COVER NOTE on an estimate (2026-12-29): a note may be added, changed and taken off until the
  //      estimate is signed or has gone out; after that it stays. A save that does not touch it always passes.
  {
    const E = (id) => doc(alice, 'estimates/' + id), note = { text: 'Hi Pat.', key: 'k', who: 'Pat', v: 'p1' };
    const marks = { cnPlain: {}, cnDup: { coverNoteSentId: 'someOther' }, cnSigned: { signedPrice: { fields: {} } }, cnSent: { sentAt: 1 }, cnShared: { sharedWithHomeowner: true }, cnOut: { signatureStatus: 'viewed' }, cnLink: { coverNoteSentId: 'cnLink' } };
    await env.withSecurityRulesDisabled(async (c) => {
      for (const id of Object.keys(marks)) await setDoc(doc(c.firestore(), 'estimates/' + id), Object.assign({ userId: 'alice', grandTotal: 1, coverNote: note }, marks[id]));
      await setDoc(doc(c.firestore(), 'estimates/cnBare'), { userId: 'alice', grandTotal: 1, signedPrice: { fields: {} } });
    });
    for (const id of ['cnPlain', 'cnDup']) {
      await assertSucceeds(updateDoc(E(id), { coverNote: Object.assign({}, note, { text: 'Hello.' }) }));
      await assertSucceeds(updateDoc(E(id), { coverNote: null }));
    }
    for (const id of ['cnSigned', 'cnSent', 'cnShared', 'cnOut', 'cnLink']) {
      await assertFails(updateDoc(E(id), { coverNote: Object.assign({}, note, { text: 'Hello.' }) }));
      await assertFails(updateDoc(E(id), { coverNote: null }));
      await assertSucceeds(updateDoc(E(id), { grandTotal: 2 }));
    }
    await assertSucceeds(updateDoc(E('cnBare'), { grandTotal: 2 }));                     // no note, signed: as before
    await assertFails(updateDoc(E('cnPlain'), { coverNote: { text: 'x'.repeat(901) } }));
    await assertFails(updateDoc(E('cnPlain'), { coverNote: { text: 'x', price: 5 } }));
    await assertFails(updateDoc(E('cnPlain'), { coverNoteSentId: 'cnPlain' }));          // the server's
  }
  // 29c. CARRIER COMPARISON (2026-12-26, J-060): companies/{cid}/carrierScopes/{leadId}.
  //      The owner alone reads and writes it: not a company admin, a rep or the platform admin.
  {
    const { serverTimestamp } = require('firebase/firestore');
    const PT = 'companies/co-cc/carrierScopes/L1';
    const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
    const boss = as('co-cc', { role: 'company_admin', companyId: 'co-cc' });
    const v = (uid, extra) => Object.assign({ leadId: 'L1', lines: [{ desc: 'Drip edge', qty: 1, unit: 'LF' }], totals: {}, skipped: 0, moves: [], updatedAt: serverTimestamp(), updatedBy: uid }, extra || {});
    await assertSucceeds(setDoc(doc(boss, PT), v('co-cc')));                       // control
    await assertSucceeds(getDoc(doc(boss, PT)));
    for (const [uid, role] of [['cc-adm', 'company_admin'], ['cc-mgr', 'manager'], ['cc-rep', 'sales_rep'], ['cc-vic', 'viewer']]) {
      const them = as(uid, { role, companyId: 'co-cc' });
      await assertFails(getDoc(doc(them, PT)));
      await assertFails(setDoc(doc(them, PT), v(uid)));
      await assertFails(deleteDoc(doc(them, PT)));
    }
    for (const them of [admin, bob, anon]) await assertFails(getDoc(doc(them, PT)));
    await assertFails(setDoc(doc(boss, PT), v('someone')));
    await assertFails(setDoc(doc(boss, PT), v('co-cc', { leadId: 'L2' })));
    await assertFails(setDoc(doc(boss, PT), v('co-cc', { share: true })));         // no extra field
    await assertFails(setDoc(doc(boss, PT), v('co-cc', { lines: 'x' })));

    // 2026-12-29: the first scope stays. Sorting beside it is fine; altering it has to count firstRev up by one.
    const FS = 'companies/co-cc/carrierScopes/F1', LINES = [{ desc: 'Drip edge', qty: 1, unit: 'LF' }], OTHER = [{ desc: 'Starter', qty: 2.5, unit: 'LF' }];
    const f = (extra) => v('co-cc', Object.assign({ leadId: 'F1', lines: LINES, totals: { rcv: 100 }, sorts: [], how: 'pdf', readAt: serverTimestamp(), firstRev: 0 }, extra || {}));
    const by = { updatedAt: serverTimestamp(), updatedBy: 'co-cc' };
    await assertFails(setDoc(doc(boss, FS + 'x/revisions/r0'), { leadId: 'F1x', lines: LINES, totals: {}, how: 'pdf', readAt: serverTimestamp(), ...by }));   // no first scope yet
    await assertFails(setDoc(doc(boss, FS), f({ readAt: new Date(0) })));                                   // the day it was read is today
    await assertFails(setDoc(doc(boss, FS), f({ totals: { note: 'x' } })));
    await assertSucceeds(setDoc(doc(boss, FS), f()));
    const readAt = (await getDoc(doc(boss, FS))).data().readAt;
    await assertSucceeds(updateDoc(doc(boss, FS), { sorts: [{ key: 'Drip edge', kind: 'other' }], moves: [], ...by }));
    await assertFails(setDoc(doc(boss, FS), f({ lines: OTHER })));                                          // a new paper over it
    await assertFails(setDoc(doc(boss, FS), v('co-cc', { leadId: 'F1', lines: OTHER })));                   // an old screen
    await assertFails(updateDoc(doc(boss, FS), { lines: OTHER, ...by }));
    await assertFails(updateDoc(doc(boss, FS), { lines: OTHER, firstRev: 2, ...by }));
    await assertFails(updateDoc(doc(boss, FS), { readAt: serverTimestamp(), ...by }));
    await assertSucceeds(updateDoc(doc(boss, FS), { lines: OTHER, firstRev: 1, ...by }));                   // a correction
    await assertFails(updateDoc(doc(boss, FS), { lines: LINES, firstRev: 1, ...by }));                      // a second device, behind
    await assertSucceeds(updateDoc(doc(boss, FS), { lines: LINES, firstRev: 2, readAt, ...by }));
    await assertSucceeds(updateDoc(doc(boss, FS), { lines: OTHER, firstRev: 3, readAt: serverTimestamp(), ...by }));   // replaced
    // A record from before has no readAt: a save may set it to the day it was last saved, and to nothing else.
    const was = (await getDoc(doc(boss, PT))).data().updatedAt;
    await assertFails(updateDoc(doc(boss, PT), { sorts: [], readAt: serverTimestamp(), ...by }));
    await assertSucceeds(updateDoc(doc(boss, PT), { sorts: [], readAt: was, ...by }));
    // Later papers: eight slots, a correction keeps the day.
    const RV = FS + '/revisions/r0', r = (extra) => Object.assign({ leadId: 'F1', lines: LINES, totals: {}, skipped: 0, how: 'ai', readAt: serverTimestamp(), ...by }, extra || {});
    await assertSucceeds(setDoc(doc(boss, RV), r()));
    await assertSucceeds(updateDoc(doc(boss, RV), { lines: OTHER, ...by }));
    await assertFails(updateDoc(doc(boss, RV), { readAt: new Date(0), ...by }));
    await assertFails(setDoc(doc(boss, FS + '/revisions/r8'), r()));
    await assertFails(setDoc(doc(boss, FS + '/revisions/r1'), r({ share: true })));
    await assertFails(setDoc(doc(boss, FS + '/revisions/r1'), r({ how: 'mail' })));
    for (const [uid, role] of [['cc-adm', 'company_admin'], ['cc-rep', 'sales_rep'], ['cc-vic', 'viewer']]) {
      const them = as(uid, { role, companyId: 'co-cc' });
      await assertFails(getDoc(doc(them, RV)));
      await assertFails(updateDoc(doc(them, RV), { lines: LINES, updatedAt: serverTimestamp(), updatedBy: uid }));
      await assertFails(deleteDoc(doc(them, RV)));
    }
    await assertFails(getDoc(doc(admin, RV)));
    await assertSucceeds(deleteDoc(doc(boss, RV)));
    // After a hand-off the company doc names the owner; the former owner (uid == id) is out.
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'companies/co-cc'), { ownerId: 'cc-new' }); });
    const next = as('cc-new', { role: 'company_admin', companyId: 'co-cc' });
    await assertFails(getDoc(doc(boss, PT)));
    await assertSucceeds(getDoc(doc(next, PT)));
    await assertSucceeds(deleteDoc(doc(next, PT)));
  }
  // 29d. PROOF OF TEXT CONSENT (2026-12-27, J-058): companies/{cid}/textConsentProofs/{id}.
  //      The owner alone reads it; no client writes or deletes it, the owner included.
  {
    const PT = 'companies/co-tp/textConsentProofs/p1';
    const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
    const boss = as('co-tp', { role: 'company_admin', companyId: 'co-tp' });
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), PT), { phone: '5135550101' }); });
    await assertSucceeds(getDoc(doc(boss, PT)));
    for (const [uid, role] of [['tp-adm', 'company_admin'], ['tp-mgr', 'manager'], ['tp-rep', 'sales_rep'], ['tp-vic', 'viewer']]) {
      await assertFails(getDoc(doc(as(uid, { role, companyId: 'co-tp' }), PT)));
    }
    for (const them of [admin, bob, anon]) await assertFails(getDoc(doc(them, PT)));
    await assertFails(setDoc(doc(boss, PT), { phone: '5135550102' }));
    await assertFails(setDoc(doc(boss, 'companies/co-tp/textConsentProofs/forged'), { phone: '5135550102' }));
    await assertFails(deleteDoc(doc(boss, PT)));
    // After a hand-off the company doc names the owner; the former owner (uid == id) is out.
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'companies/co-tp'), { ownerId: 'tp-new' }); });
    await assertFails(getDoc(doc(boss, PT)));
    await assertSucceeds(getDoc(doc(as('tp-new', { role: 'company_admin', companyId: 'co-tp' }), PT)));
  }
  // 29e. DOCUMENTS ASK JOE CAN USE (2026-12-29): companies/{cid}/joeDocuments/{d01..d40}.
  //      Owner and company admins write; the team reads 'everyone', and only an owner, admin or
  //      manager reads 'managers'. Another company, the platform admin and a stranger read nothing.
  {
    const { serverTimestamp, collection, query, where, getDocs } = require('firebase/firestore');
    const AT = 'companies/co-jd/joeDocuments';
    const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
    const boss = as('co-jd', { role: 'company_admin', companyId: 'co-jd' });
    const cadm = as('jd-adm', { role: 'company_admin', companyId: 'co-jd' });
    const mgr = as('jd-mgr', { role: 'manager', companyId: 'co-jd' });
    const jrep = as('jd-rep', { role: 'sales_rep', companyId: 'co-jd' });
    const jvic = as('jd-vic', { role: 'viewer', companyId: 'co-jd' });
    const other = as('co-jx', { role: 'company_admin', companyId: 'co-jx' });
    const v = (uid, extra) => Object.assign({ title: 'Crew handbook', audience: 'everyone', text: 'Run the magnet twice.',
      createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid }, extra || {});
    await assertSucceeds(setDoc(doc(boss, AT + '/d01'), v('co-jd')));                          // control
    await assertSucceeds(setDoc(doc(cadm, AT + '/d40'), v('jd-adm', { audience: 'managers' })));
    await assertSucceeds(setDoc(doc(as('solo-jd', {}), 'companies/solo-jd/joeDocuments/d01'), v('solo-jd')));   // no claims at all
    for (const [them, uid] of [[mgr, 'jd-mgr'], [jrep, 'jd-rep'], [jvic, 'jd-vic'], [other, 'co-jx'], [admin, 'joe']]) {
      await assertFails(setDoc(doc(them, AT + '/d02'), v(uid)));
      await assertFails(updateDoc(doc(them, AT + '/d01'), { title: 'x', updatedAt: serverTimestamp(), updatedBy: uid }));
      await assertFails(deleteDoc(doc(them, AT + '/d01')));
    }
    for (const them of [boss, cadm, mgr]) { await assertSucceeds(getDoc(doc(them, AT + '/d40'))); await assertSucceeds(getDocs(collection(them, AT))); }
    for (const them of [jrep, jvic]) {
      await assertSucceeds(getDoc(doc(them, AT + '/d01')));
      await assertFails(getDoc(doc(them, AT + '/d40')));
      await assertFails(getDocs(collection(them, AT)));                                        // must ask for 'everyone'
      await assertSucceeds(getDocs(query(collection(them, AT), where('audience', '==', 'everyone'))));
    }
    for (const them of [other, admin, bob, anon]) {
      await assertFails(getDoc(doc(them, AT + '/d01')));
      await assertFails(getDocs(query(collection(them, AT), where('audience', '==', 'everyone'))));
    }
    await assertFails(setDoc(doc(boss, AT + '/d41'), v('co-jd')));                             // forty is the most
    await assertFails(setDoc(doc(boss, AT + '/d02'), v('co-jd', { text: 'a'.repeat(60001) })));
    await assertFails(setDoc(doc(boss, AT + '/d02'), v('co-jd', { audience: 'public' })));
    await assertFails(setDoc(doc(boss, AT + '/d02'), v('co-jd', { share: true })));
    await assertFails(setDoc(doc(boss, AT + '/d01'), v('co-jd')));                             // a taken place is not written over
    await assertSucceeds(updateDoc(doc(cadm, AT + '/d01'), { text: 'Run it three times.', updatedAt: serverTimestamp(), updatedBy: 'jd-adm' }));
    await assertSucceeds(deleteDoc(doc(cadm, AT + '/d40')));
  }
  // 29b. COMPANY JOB TEMPLATES (2026-12-25, J-060): companies/{cid}/jobTemplates/{id}.
  //      Only the owner writes (uid == company id, or the uid the company doc names);
  //      everyone in the company reads. version + 1 on every write. Never deleted.
  {
    const { serverTimestamp } = require('firebase/firestore');
    const PT = 'companies/co-jt/jobTemplates/jt_x';
    const as = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
    const boss = as('co-jt', { role: 'company_admin', companyId: 'co-jt' });
    const cadm = as('jt-adm', { role: 'company_admin', companyId: 'co-jt' });
    const jrep = as('jt-rep', { role: 'sales_rep', companyId: 'co-jt' });
    const jvic = as('jt-vic', { role: 'viewer', companyId: 'co-jt' });
    const tpl = (name) => ({ id: 'jt_x', name, items: [{ code: 'RFG X' }] });
    const v = (uid, version, extra) => Object.assign({ id: 'jt_x', tpl: tpl('v' + version), prev: null, version, updatedAt: serverTimestamp(), updatedBy: uid }, extra || {});
    await assertFails(setDoc(doc(cadm, PT), v('jt-adm', 1)));
    await assertFails(setDoc(doc(jrep, PT), v('jt-rep', 1)));
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 2)));                       // a first write is version 1
    await assertFails(setDoc(doc(boss, PT), v('someone', 1)));
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 1, { cost: 5 })));          // no extra field
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 1, { tpl: 'x' })));
    await assertSucceeds(setDoc(doc(boss, PT), v('co-jt', 1)));                    // control
    await assertSucceeds(getDoc(doc(jrep, PT)));
    await assertSucceeds(getDoc(doc(jvic, PT)));
    await assertFails(getDoc(doc(bob, PT)));
    await assertFails(getDoc(doc(anon, PT)));
    await assertFails(setDoc(doc(cadm, PT), v('jt-adm', 2)));
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 1)));                       // a stale device
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 3)));
    await assertSucceeds(setDoc(doc(boss, PT), v('co-jt', 2, { tpl: null, prev: tpl('v1') })));   // stop sharing
    await assertFails(deleteDoc(doc(boss, PT)));
    // After a hand-off the company doc names the owner; the former owner (uid == id) is out.
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'companies/co-jt'), { ownerId: 'jt-new' }); });
    const next = as('jt-new', { role: 'company_admin', companyId: 'co-jt' });
    await assertFails(setDoc(doc(boss, PT), v('co-jt', 3)));
    await assertSucceeds(setDoc(doc(next, PT), v('jt-new', 3)));
  }
  // …and the /templates twin (template-suite mirror — writes there were
  // silently denied by the same missing-match class of bug):
  await assertSucceeds(setDoc(doc(alice, 'users/alice/templates/tpl1'),
    { name: 'Email template', updatedAt: new Date().toISOString() }));
  await assertSucceeds(getDoc(doc(alice, 'users/alice/templates/tpl1')));
  await assertSucceeds(updateDoc(doc(alice, 'users/alice/templates/tpl1'), { name: 'Email template v2' }));
  await assertFails(getDoc(doc(bob, 'users/alice/templates/tpl1')));
  await assertFails(setDoc(doc(bob, 'users/alice/templates/forged'), { name: 'x' }));
  await assertFails(getDoc(doc(anon, 'users/alice/templates/tpl1')));
  await assertSucceeds(getDoc(doc(admin, 'users/alice/templates/tpl1')));
  await assertSucceeds(deleteDoc(doc(alice, 'users/alice/templates/tpl1')));

  // 30. TEAM VISIBILITY: estimates (managers/admins) + top-level notes.
  //     Estimates carry pricing → company_admin + manager read the tenant's
  //     estimates so estCount/pipeline reflect the team; viewer is EXCLUDED
  //     (mirrors recordings/storm_proofs, not the broader isCompanyReader).
  //     Top-level /notes are activity log → the PARENT LEAD's owner sees a
  //     teammate's note on their lead (the manager stage-change fix) and any
  //     same-company member sees the timeline; author-only was the old bug.
  //     Reuses collection/query/where/getDocs (declared at the drawings block)
  //     + contexts alice/bob/coAdmin/mgrA/viewerA.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/leadTeamA'), { userId: 'alice', name: 'Team Lead A', companyId: 'co-a' });
    await setDoc(doc(db, 'estimates/est-teamA'), { userId: 'alice', companyId: 'co-a', grandTotal: 5000, name: 'Alice est' });
    await setDoc(doc(db, 'estimates/est-legacy'), { userId: 'alice', name: 'Legacy est (no companyId)' });
    await setDoc(doc(db, 'notes/note-mgr'), { leadId: 'leadTeamA', userId: 'mia', text: 'Stage moved to Inspected' });
  });
  // Estimates: owner + EVERY same-company reader (admin/manager/viewer) read;
  // cross-tenant denied. viewer is now included (isCompanyReader) by owner call.
  await assertSucceeds(getDoc(doc(alice,   'estimates/est-teamA')));   // owner
  await assertSucceeds(getDoc(doc(coAdmin, 'estimates/est-teamA')));   // company_admin, co-a
  await assertSucceeds(getDoc(doc(mgrA,    'estimates/est-teamA')));   // manager, co-a
  await assertSucceeds(getDoc(doc(viewerA, 'estimates/est-teamA')));   // viewer, co-a (now included)
  await assertFails(getDoc(doc(bob,        'estimates/est-teamA')));   // cross-tenant
  // Legacy estimate (no companyId) stays owner-only — sameCompany needs both non-null.
  await assertSucceeds(getDoc(doc(alice,   'estimates/est-legacy')));
  await assertFails(getDoc(doc(coAdmin,    'estimates/est-legacy')));
  // The customer-page two-scope LIST query (audit 2026-08-02 fix): a company
  // reader's {leadId, companyId} pair is provable under the rule; the same
  // shape aimed at a foreign tenant is denied outright.
  await assertSucceeds(getDocs(query(collection(coAdmin, 'estimates'),
    where('leadId', '==', 'leadTeamA'), where('companyId', '==', 'co-a'))));
  await assertSucceeds(getDocs(query(collection(viewerA, 'estimates'),
    where('leadId', '==', 'leadTeamA'), where('companyId', '==', 'co-a'))));
  await assertFails(getDocs(query(collection(bob, 'estimates'),
    where('leadId', '==', 'leadTeamA'), where('companyId', '==', 'co-a'))));
  // Create pins companyId to the caller's tenant — can't inject into a victim tenant.
  await assertFails(setDoc(doc(alice, 'estimates/est-forge'), { userId: 'alice', companyId: 'co-b', grandTotal: 1 }));
  await assertSucceeds(setDoc(doc(alice, 'estimates/est-ok'),  { userId: 'alice', companyId: 'co-a', grandTotal: 1 }));
  // Notes: the lead OWNER reads a manager-authored note on their lead (#6 fix),
  // same-company staff read it, cross-tenant denied. Both getDoc AND the
  // leadId-scoped list query (the timeline's real query) must pass.
  await assertSucceeds(getDoc(doc(alice,   'notes/note-mgr')));        // owner of parent lead
  await assertSucceeds(getDoc(doc(mgrA,    'notes/note-mgr')));        // same-company manager
  await assertSucceeds(getDoc(doc(coAdmin, 'notes/note-mgr')));        // same-company admin
  await assertFails(getDoc(doc(bob,        'notes/note-mgr')));        // cross-tenant
  await assertSucceeds(getDocs(query(collection(alice, 'notes'), where('leadId', '==', 'leadTeamA'))));
  await assertFails(getDocs(query(collection(bob,   'notes'), where('leadId', '==', 'leadTeamA'))));


  // 31. UNTESTED-FOR-A-MONTH COLLECTIONS (2026-09-02). Four rule blocks had
  //     ZERO assertions in either rules suite — /invoices, /supplements,
  //     /connectAccounts and leads/{id}/portal_messages — so a regression in
  //     any of them (a money doc re-tenanted, a homeowner thread readable
  //     cross-tenant, a company_admin flipping chargesEnabled from devtools)
  //     would have shipped unnoticed. Reuses contexts alice/bob/admin/coAdmin/
  //     mgrA/viewerA/viewer/solo/anon and leadTeamA (alice, co-a) from test 30.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/leadTeamA/portal_messages/pm1'), { from: 'homeowner', text: 'When can you start?', createdAt: 1 });
    await setDoc(doc(db, 'supplements/sup-a'), { userId: 'alice', leadId: 'leadTeamA', parentEstimateId: 'est-ok', version: 1, status: 'draft' });
    await setDoc(doc(db, 'connectAccounts/co-a'),  { accountId: 'acct_a', chargesEnabled: true });
    await setDoc(doc(db, 'connectAccounts/co-b'),  { accountId: 'acct_b', chargesEnabled: false });
    await setDoc(doc(db, 'connectAccounts/solo1'), { accountId: 'acct_s', chargesEnabled: true });
    await setDoc(doc(db, 'connectAccountIds/acct_a'), { companyId: 'co-a' });
    await setDoc(doc(db, 'invoices/inv-a'), { createdBy: 'alice', companyId: 'co-a', estimateId: 'est-ok', createdAt: 1, balanceDue: 10000, status: 'sent' });
    await setDoc(doc(db, 'invoices/inv-v'), { createdBy: 'vic',   companyId: 'co-v', estimateId: 'est-v',  createdAt: 1, balanceDue: 500,   status: 'sent' });
  });
  // portal_messages: parent-lead owner + same-company readers (admin/manager/
  // viewer) read; cross-tenant + anon denied; NO client writes — not even
  // platform admin (homeowner threads are written by the portal functions).
  await assertSucceeds(getDoc(doc(alice,   'leads/leadTeamA/portal_messages/pm1')));
  await assertSucceeds(getDoc(doc(coAdmin, 'leads/leadTeamA/portal_messages/pm1')));
  await assertSucceeds(getDoc(doc(mgrA,    'leads/leadTeamA/portal_messages/pm1')));
  await assertSucceeds(getDoc(doc(viewerA, 'leads/leadTeamA/portal_messages/pm1')));
  await assertSucceeds(getDoc(doc(admin,   'leads/leadTeamA/portal_messages/pm1')));
  await assertFails(getDoc(doc(bob,        'leads/leadTeamA/portal_messages/pm1')));
  await assertFails(getDoc(doc(anon,       'leads/leadTeamA/portal_messages/pm1')));
  await assertFails(setDoc(doc(alice,  'leads/leadTeamA/portal_messages/pm2'), { from: 'rep', text: 'forged' }));
  await assertFails(updateDoc(doc(alice, 'leads/leadTeamA/portal_messages/pm1'), { text: 'edited' }));
  await assertFails(setDoc(doc(admin,  'leads/leadTeamA/portal_messages/pm3'), { from: 'rep', text: 'even admin' }));
  // supplements: a LEGACY supplement (no companyId, like sup-a) stays owner-only
  // read/delete (+ platform admin): company staff are NOT granted on it (the
  // same-company staff read of a companyId-stamped one, 2026-11-14, is in
  // firestore-rules.supplements-company.test.js); create must carry the
  // caller's uid and their tenant's companyId; update
  // may neither re-own nor re-point parentEstimateId; cross-tenant denied.
  await assertSucceeds(getDoc(doc(alice,   'supplements/sup-a')));
  await assertSucceeds(getDoc(doc(admin,   'supplements/sup-a')));
  await assertFails(getDoc(doc(bob,        'supplements/sup-a')));
  await assertFails(getDoc(doc(coAdmin,    'supplements/sup-a')));
  await assertSucceeds(setDoc(doc(alice, 'supplements/sup-new'),   { userId: 'alice', companyId: 'co-a', leadId: 'leadTeamA', parentEstimateId: 'est-ok', version: 2, status: 'draft' }));
  await assertFails(setDoc(doc(alice,    'supplements/sup-forge'), { userId: 'bob',   leadId: 'leadB',     parentEstimateId: 'est-x',  version: 1 }));
  await assertFails(setDoc(doc(anon,     'supplements/sup-anon'),  { userId: 'alice', parentEstimateId: 'est-ok' }));
  await assertSucceeds(updateDoc(doc(alice, 'supplements/sup-a'), { status: 'sent' }));
  await assertFails(updateDoc(doc(alice,    'supplements/sup-a'), { parentEstimateId: 'est-other' }));
  await assertFails(updateDoc(doc(alice,    'supplements/sup-a'), { userId: 'bob' }));
  await assertFails(updateDoc(doc(bob,      'supplements/sup-a'), { status: 'void' }));
  await assertFails(deleteDoc(doc(bob,      'supplements/sup-a')));
  // Soft delete only since 2026-11-14 (second security pass M-B): the owner
  // flags it deleted; a hard delete is the platform admin's.
  await assertFails(deleteDoc(doc(alice, 'supplements/sup-new')));
  await assertSucceeds(updateDoc(doc(alice, 'supplements/sup-new'), { deleted: true }));
  // connectAccounts: same-tenant read (a rep must resolve the collect-online
  // capability), solo uid==companyId read, cross-tenant + anon denied, and
  // NO client write of any kind — flipping chargesEnabled from devtools would
  // self-authorize money collection. connectAccountIds: nobody reads.
  await assertSucceeds(getDoc(doc(alice,   'connectAccounts/co-a')));
  await assertSucceeds(getDoc(doc(coAdmin, 'connectAccounts/co-a')));
  await assertSucceeds(getDoc(doc(solo,    'connectAccounts/solo1')));
  await assertSucceeds(getDoc(doc(admin,   'connectAccounts/co-b')));
  await assertFails(getDoc(doc(bob,        'connectAccounts/co-a')));
  await assertFails(getDoc(doc(anon,       'connectAccounts/co-a')));
  await assertFails(updateDoc(doc(coAdmin, 'connectAccounts/co-a'), { chargesEnabled: false }));
  await assertFails(setDoc(doc(coAdmin,    'connectAccounts/co-a'), { chargesEnabled: true, accountId: 'acct_evil' }));
  await assertFails(setDoc(doc(admin,      'connectAccounts/co-c'), { chargesEnabled: true }));
  await assertFails(getDoc(doc(alice,      'connectAccountIds/acct_a')));
  await assertFails(getDoc(doc(admin,      'connectAccountIds/acct_a')));
  // invoices: owner + same-company STAFF (company_admin/manager) read — viewer is
  // NOT staff; cross-tenant + anon denied. Create pins companyId to the caller's
  // tenant (or to the uid for a claim-less solo, the /expenses #12 fallback).
  // Update freezes createdBy/companyId/estimateId/createdAt but leaves money
  // fields mutable (markPaid). A viewer-role owner can neither update nor delete.
  await assertSucceeds(getDoc(doc(alice,   'invoices/inv-a')));
  await assertSucceeds(getDoc(doc(coAdmin, 'invoices/inv-a')));
  await assertSucceeds(getDoc(doc(mgrA,    'invoices/inv-a')));
  await assertSucceeds(getDoc(doc(admin,   'invoices/inv-a')));
  await assertFails(getDoc(doc(viewerA,    'invoices/inv-a')));
  await assertFails(getDoc(doc(bob,        'invoices/inv-a')));
  await assertFails(getDoc(doc(anon,       'invoices/inv-a')));
  await assertSucceeds(setDoc(doc(alice, 'invoices/inv-new'),    { createdBy: 'alice', companyId: 'co-a', estimateId: 'est-ok', createdAt: 2, balanceDue: 1 }));
  await assertFails(setDoc(doc(alice,    'invoices/inv-forge'),  { createdBy: 'alice', companyId: 'co-b', estimateId: 'est-ok', createdAt: 2, balanceDue: 1 }));
  await assertFails(setDoc(doc(alice,    'invoices/inv-forge2'), { createdBy: 'bob',   companyId: 'co-a', estimateId: 'est-ok', createdAt: 2, balanceDue: 1 }));
  await assertFails(setDoc(doc(alice,    'invoices/inv-forge3'), { createdBy: 'alice', companyId: '',     estimateId: 'est-ok', createdAt: 2, balanceDue: 1 }));
  await assertSucceeds(setDoc(doc(solo,  'invoices/inv-solo'),   { createdBy: 'solo1', companyId: 'solo1', estimateId: 'est-s', createdAt: 2, balanceDue: 1 }));
  await assertFails(setDoc(doc(solo,     'invoices/inv-solo2'),  { createdBy: 'solo1', companyId: 'co-a',  estimateId: 'est-s', createdAt: 2, balanceDue: 1 }));
  // (2026-10-19: Mark Paid appends ONE valid payment entry and moves amountPaid by exactly that amount; "paid" with no entry behind it is refused)
  await assertFails(updateDoc(doc(alice, 'invoices/inv-a'), { balanceDue: 0, amountPaid: 10000, status: 'paid' }));
  await assertSucceeds(updateDoc(doc(alice, 'invoices/inv-a'), { balanceDue: 0, amountPaid: 10000, status: 'paid', payments: [{ amount: 10000, at: new Date(), method: 'check', recordedBy: 'alice' }] }));
  await assertFails(updateDoc(doc(alice,    'invoices/inv-a'), { companyId: 'co-b' }));
  await assertFails(updateDoc(doc(alice,    'invoices/inv-a'), { createdBy: 'bob' }));
  await assertFails(updateDoc(doc(alice,    'invoices/inv-a'), { estimateId: 'est-other' }));
  await assertFails(updateDoc(doc(bob,      'invoices/inv-a'), { status: 'void' }));
  await assertFails(updateDoc(doc(viewer,   'invoices/inv-v'), { status: 'paid' }));
  await assertFails(deleteDoc(doc(viewer,   'invoices/inv-v')));
  await assertFails(deleteDoc(doc(bob,      'invoices/inv-a')));
  await assertSucceeds(deleteDoc(doc(alice, 'invoices/inv-new')));

  // 32. invoices: same-company STAFF update (2026-09-15, Collections
  //     foundation). UPDATE used to be createdBy-only even though READ
  //     already granted the whole team company-scoped access — a manager
  //     could SEE a teammate's outstanding invoice in a shared Collections
  //     queue but got PERMISSION_DENIED trying to Mark Paid it. Mirrors the
  //     /leads isCompanyStaff-update precedent. DELETE stays narrower —
  //     owner or company_admin only, NOT manager — same split /leads makes.
  // ✅ a manager (not the creator) can now update a teammate's invoice —
  //    the exact "whoever's free works the queue" capability this exists for
  await assertSucceeds(updateDoc(doc(mgrA, 'invoices/inv-a'), { status: 'paid', balanceDue: 0 }));
  // ✅ so can the tenant owner (company_admin), also not the creator
  await assertSucceeds(updateDoc(doc(coAdmin, 'invoices/inv-a'), { status: 'sent' }));
  // ✅ staff update still can't re-tenant / re-own / re-point the invoice —
  //    the SAME provenance freeze the owner path is already held to
  await assertFails(updateDoc(doc(mgrA, 'invoices/inv-a'), { companyId: 'co-b' }));
  await assertFails(updateDoc(doc(mgrA, 'invoices/inv-a'), { createdBy: 'mia' }));
  // ❌ a manager from a DIFFERENT tenant (mgrB, co-b) still can't touch a
  //    co-a invoice — the company-scope check, not just the role check, is
  //    what's actually gating this
  await assertFails(updateDoc(doc(mgrB, 'invoices/inv-a'), { status: 'void' }));
  // ❌ (2026-11-14, Joe: money keeps its trail) not even the company_admin hard-deletes a teammate's invoice once it
  //    carries a payment: inv-a was paid above. A billing record with money is voided instead, which keeps it.
  await assertFails(deleteDoc(doc(coAdmin, 'invoices/inv-a')));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'invoices/inv-a0'), { createdBy: 'alice', companyId: 'co-a', status: 'sent', total: 500, amountPaid: 0, payments: [], createdAt: 1 }); });
  // ✅ a company_admin (not the creator) can still delete a teammate's invoice that carries no money
  await assertSucceeds(deleteDoc(doc(coAdmin, 'invoices/inv-a0')));
  // ❌ but a manager — staff, just not the owner — still cannot delete;
  //    only UPDATE was widened to staff, DELETE deliberately was not
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'invoices/inv-mgr-del'), { createdBy: 'alice', companyId: 'co-a', estimateId: 'est-ok', createdAt: 3, balanceDue: 200, status: 'sent' });
  });
  await assertFails(deleteDoc(doc(mgrA, 'invoices/inv-mgr-del')));

  // 33. email_suppressions + email_unsub_tokens (2026-09-22, CAN-SPAM email
  //     unsubscribe — functions/email-suppression.js). Suppressions are
  //     server-write only; a GET is allowed to a member of the tenant named in
  //     the doc-id PREFIX (companyId claim, or uid for a claim-less solo), so
  //     the customer page can show an "Unsubscribed" badge. Missing doc in my
  //     tenant → readable (badge off). Other tenant → denied whether or not the
  //     doc exists (no existence probe). No list. Tokens: no client access.
  //     Writes are tested as BOTH create and update (rules-testing rule).
  const SUPH = 'a'.repeat(64);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const sdb = ctx.firestore();
    await setDoc(doc(sdb, 'email_suppressions/co-a__' + SUPH), { companyId: 'co-a', emailHash: SUPH, email: 'h@x.test', source: 'link', createdAt: 1 });
    await setDoc(doc(sdb, 'email_suppressions/solo1__' + SUPH), { companyId: 'solo1', emailHash: SUPH, email: 'h@x.test', source: 'rep', createdAt: 1 });
    // A doc filed under co-a's prefix but claiming another tenant — must not be readable.
    await setDoc(doc(sdb, 'email_suppressions/co-a__' + 'b'.repeat(64)), { companyId: 'co-b', emailHash: 'b', email: 'x@x.test', source: 'link', createdAt: 1 });
    await setDoc(doc(sdb, 'email_unsub_tokens/TOKEN_A'), { companyId: 'co-a', email: 'h@x.test', emailHash: SUPH, createdAt: 1 });
  });
  // ✅ same-tenant members (rep, company_admin) read the badge doc
  await assertSucceeds(getDoc(doc(alice,   'email_suppressions/co-a__' + SUPH)));
  await assertSucceeds(getDoc(doc(coAdmin, 'email_suppressions/co-a__' + SUPH)));
  // ✅ a missing doc in MY tenant reads as not-found (badge off), not denied
  await assertSucceeds(getDoc(doc(alice,   'email_suppressions/co-a__' + 'c'.repeat(64))));
  // ✅ claim-less solo operator: tenant key is the uid
  await assertSucceeds(getDoc(doc(solo,    'email_suppressions/solo1__' + SUPH)));
  // ❌ another tenant — existing AND missing docs both denied (no probe)
  await assertFails(getDoc(doc(bob,        'email_suppressions/co-a__' + SUPH)));
  await assertFails(getDoc(doc(bob,        'email_suppressions/co-a__' + 'c'.repeat(64))));
  await assertFails(getDoc(doc(dave,       'email_suppressions/co-a__' + SUPH)));
  await assertFails(getDoc(doc(solo,       'email_suppressions/co-a__' + SUPH)));
  await assertFails(getDoc(doc(anon,       'email_suppressions/co-a__' + SUPH)));
  // ❌ a doc whose companyId disagrees with its prefix is not readable by the prefix tenant
  await assertFails(getDoc(doc(alice,      'email_suppressions/co-a__' + 'b'.repeat(64))));
  // ❌ no list, even filtered to my own tenant
  await assertFails(getDocs(query(collection(alice, 'email_suppressions'), where('companyId', '==', 'co-a'))));
  // ❌ no client write — create (forge an opt-out) ...
  await assertFails(setDoc(doc(alice,   'email_suppressions/co-a__' + 'd'.repeat(64)), { companyId: 'co-a', emailHash: 'd', email: 'n@x.test', source: 'rep', createdAt: 1 }));
  await assertFails(setDoc(doc(coAdmin, 'email_suppressions/co-a__' + 'd'.repeat(64)), { companyId: 'co-a', emailHash: 'd', email: 'n@x.test', source: 'rep', createdAt: 1 }));
  await assertFails(setDoc(doc(admin,   'email_suppressions/co-a__' + 'd'.repeat(64)), { companyId: 'co-a', emailHash: 'd', email: 'n@x.test', source: 'rep', createdAt: 1 }));
  // ... update / delete (un-suppress someone who opted out)
  await assertFails(updateDoc(doc(alice,   'email_suppressions/co-a__' + SUPH), { source: 'rep' }));
  await assertFails(updateDoc(doc(coAdmin, 'email_suppressions/co-a__' + SUPH), { companyId: 'co-z' }));
  await assertFails(deleteDoc(doc(coAdmin, 'email_suppressions/co-a__' + SUPH)));
  await assertFails(deleteDoc(doc(solo,    'email_suppressions/solo1__' + SUPH)));
  // ❌ tokens: no client access at all — read, list, create, update, delete
  await assertFails(getDoc(doc(alice,   'email_unsub_tokens/TOKEN_A')));
  await assertFails(getDoc(doc(coAdmin, 'email_unsub_tokens/TOKEN_A')));
  await assertFails(getDoc(doc(admin,   'email_unsub_tokens/TOKEN_A')));
  await assertFails(getDoc(doc(anon,    'email_unsub_tokens/TOKEN_A')));
  await assertFails(getDocs(query(collection(alice, 'email_unsub_tokens'), where('companyId', '==', 'co-a'))));
  await assertFails(setDoc(doc(alice,   'email_unsub_tokens/FORGED'), { companyId: 'co-a', email: 'v@x.test', createdAt: 1 }));
  await assertFails(updateDoc(doc(coAdmin, 'email_unsub_tokens/TOKEN_A'), { email: 'other@x.test' }));
  await assertFails(deleteDoc(doc(coAdmin, 'email_unsub_tokens/TOKEN_A')));

  // ══ #12 GUARD, the 12 collections the 2026-08-10 audit extended it to ══
  //
  // The defect (SITE-AUDIT-LOOSE-ENDS-2026-08-10 item 12): a MEMBER holding a
  // companyId claim could stamp `companyId = own-uid` on create. The doc then
  // belongs to a "tenant" nobody else is in, so it vanishes from every
  // company_admin/manager rollup and from the crons that filter by tenant —
  // while still looking perfectly normal to the rep who wrote it. It is a
  // hide-from-your-boss primitive, not a cross-tenant read.
  //
  // The guard shipped on all 12, but only /expenses (which already had it)
  // ever got assertions — see the #12 block in the expenses section above.
  // That is the gap this closes; it was carried in WEEKLY_CADENCE's agent
  // backlog as "#12-guard cases for the 12 newly guarded creates".
  //
  // FOUR assertions per collection, and the two ✅ ones are why this is not
  // theatre: a `assertFails` passes just as happily when the doc shape is
  // wrong (missing a required field, a hasOnly violation) as when the guard
  // fires. The "member stamps the CORRECT companyId succeeds" control proves
  // the payload is otherwise valid, so the ❌ above it can only be the guard.
  const guardDoc = {
    // { userId, companyId } unless the rule wants something else.
    leads:              (uid, cid) => ({ userId: uid, companyId: cid, name: 'Guard Lead', meter: 'manual' }),
    estimates:          (uid, cid) => ({ userId: uid, companyId: cid, total: 1000 }),
    recurringExpenses:  (uid, cid) => ({ userId: uid, companyId: cid, amountCents: 5000, costType: 'overhead' }),
    // hasOnly: extra keys are refused, so keep to the allowlist.
    suppliers:          (uid, cid) => ({ userId: uid, companyId: cid, displayName: 'Guard Supply' }),
    photos:             (uid, cid) => ({ userId: uid, companyId: cid, url: 'p/guard.jpg' }),
    pins:               (uid, cid) => ({ userId: uid, companyId: cid, lat: 39.1, lng: -84.5 }),
    zones:              (uid, cid) => ({ userId: uid, companyId: cid, name: 'Guard Zone' }),
    knocks:             (uid, cid) => ({ userId: uid, companyId: cid, outcome: 'not_home' }),
    territories:        (uid, cid) => ({ userId: uid, companyId: cid, name: 'Guard Terr' }),
    training_sessions:  (uid, cid) => ({ userId: uid, companyId: cid, score: 7 }),
    // invoices key off createdBy, not userId.
    invoices:           (uid, cid) => ({ createdBy: uid, companyId: cid, totalCents: 1000 }),
    reports:            (uid, cid) => ({ userId: uid, companyId: cid, kind: 'summary' }),
  };
  const GUARDED = Object.keys(guardDoc);
  if (GUARDED.length !== 12) throw new Error('#12 guard table should cover 12 collections, has ' + GUARDED.length);

  for (const coll of GUARDED) {
    const mk = guardDoc[coll];
    // /reps is keyed by the rep's own uid (isOwner(repId)), so its doc id is
    // not free-form like the others; it is covered separately below.
    // ❌ THE DEFECT: member with claim co-a stamps companyId = her own uid.
    await assertFails(setDoc(doc(alice, coll + '/g12-hide'), mk('alice', 'alice')));
    // ✅ CONTROL: same writer, same shape, correct tenant — proves the payload
    //    is valid and the ❌ above fired on the guard, not on a bad field.
    await assertSucceeds(setDoc(doc(alice, coll + '/g12-ok'), mk('alice', 'co-a')));
    // ✅ a TRUE solo (no companyId claim) may pin companyId to its own uid.
    await assertSucceeds(setDoc(doc(solo, coll + '/g12-solo'), mk('solo1', 'solo1')));
    // ❌ but a solo still cannot pin to a FOREIGN tenant.
    await assertFails(setDoc(doc(solo, coll + '/g12-solo-forge'), mk('solo1', 'co-a')));
  }

  // /reps: same guard, but create is gated on the doc id BEING the writer's
  // uid (isOwner(repId)), so every case has exactly one legal path and the
  // ORDER matters — once the doc exists, setDoc is an UPDATE against a
  // different rule. Denials first, the create last.
  //
  // `dave`, not `alice`: the rules-disabled setup at the top of this file
  // seeds reps/alice and reps/bob, so a setDoc there is an update that also
  // drops the seeded `role` and trips didNotChange — a denial for the wrong
  // reason. dave carries a companyId claim (co-d) and no seeded rep doc.
  // ❌ THE DEFECT on the reps path: claim-carrying member stamps own uid
  await assertFails(setDoc(doc(dave, 'reps/dave'), { companyId: 'dave', name: 'Rep D' }));
  // ❌ the pre-existing role-escalation guard still holds alongside it
  await assertFails(setDoc(doc(dave, 'reps/dave'), { companyId: 'co-d', role: 'admin' }));
  // ❌ a solo cannot pin to a foreign tenant (checked BEFORE the doc exists)
  await assertFails(setDoc(doc(solo, 'reps/solo1'), { companyId: 'co-a', name: 'Solo' }));
  // ✅ CONTROL: same writer and shape, correct tenant → the create lands
  await assertSucceeds(setDoc(doc(dave, 'reps/dave'), { companyId: 'co-d', name: 'Rep D' }));
  // ✅ a TRUE solo may pin companyId to its own uid
  await assertSucceeds(setDoc(doc(solo, 'reps/solo1'), { companyId: 'solo1', name: 'Solo' }));

  // The rollup this protects, stated as an assertion rather than a comment:
  // a company_admin's tenant query sees the correctly-stamped doc…
  await assertSucceeds(getDocs(query(collection(coAdmin, 'leads'), where('companyId', '==', 'co-a'))));
  // …and a member cannot write a lead into ANOTHER tenant either (the same
  // clause, failing in the other direction).
  await assertFails(setDoc(doc(alice, 'leads/g12-foreign'), guardDoc.leads('alice', 'co-b')));

  // 34. VIEWER IS READ-ONLY EVERYWHERE (2026-09-25, Jo's decision B, final):
  //   "The 'viewer' role is READ-ONLY everywhere: a viewer can read what their
  //    company role allows but cannot create, update or delete any tenant data
  //    — including rows under leads they own."
  // Found by #1771's review: a viewer who OWNED a lead could write every row
  // under it while the lead doc itself refused them, and could create leads,
  // estimates, photos, invoices, ... outright. firestore.rules now ANDs
  // notViewer() into every tenant-data write. The table of paths is in
  // documentation/audit/ROLE-TIGHTENING-2026-09-25.md.
  //
  // Every ❌ for the viewer is paired with a ✅ for a sales_rep doing the same
  // write with the same payload on their OWN data in the same tenant, so a
  // viewer denial can only be the role (not a bad payload, not a missing doc).
  // The viewer OWNS every row it is refused on.
  //
  // COLLECT-ALL, unlike the rest of this file: each check records instead of
  // throwing, and the block fails once at the end listing every label that
  // went the wrong way. That is what lets a break-test (strip notViewer() from
  // one rule) show exactly which assertions a given rule carries.
  const s34Fail = [];
  let s34Pass = 0;
  async function x34(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s34Pass++;
    } catch (e) {
      s34Fail.push(label + ' (wanted ' + want + ')');
    }
  }
  const CO = 'co-x';
  // Viewer and rep carry an email claim for /emails (sentBy == token.email).
  const vx   = env.authenticatedContext('vx',  { role: 'viewer',        companyId: CO, email: 'vx@x.test' }).firestore();
  const rx   = env.authenticatedContext('rx',  { role: 'sales_rep',     companyId: CO, email: 'rx@x.test' }).firestore();
  const mx   = env.authenticatedContext('mx',  { role: 'manager',       companyId: CO }).firestore();
  const cax  = env.authenticatedContext('cax', { role: 'company_admin', companyId: CO }).firestore();
  const sx   = env.authenticatedContext('sx34', {}).firestore();                 // true solo: no role, no companyId
  const dx   = env.authenticatedContext('dx34', { companyId: 'co-dx' }).firestore(); // no role, has a companyId
  const ctxOf = { vx, rx };
  const LEAD = { vx: 'leadVX', rx: 'leadRX' };

  // Owner-scoped TOP-LEVEL collections: payload for a create by `uid`, and a
  // payload for an update that is otherwise legal for the owner.
  const top = {
    estimates:         { mk: (u) => ({ userId: u, companyId: CO, total: 100 }),                  upd: { note: 'x' } },
    supplements:       { mk: (u) => ({ userId: u, companyId: CO, parentEstimateId: 'e34-' + u, version: 1, status: 'draft' }), upd: { note: 'x' }, noDelete: true }, // soft delete only (2026-11-14)
    expenses:          { mk: (u) => expDoc(u, CO, null, 'Lowes'),                                 upd: { amountCents: 500 } },
    recurringExpenses: { mk: (u) => ({ userId: u, companyId: CO, amountCents: 5000, costType: 'overhead' }), upd: { amountCents: 6000 } },
    suppliers:         { mk: (u) => ({ userId: u, companyId: CO, displayName: 'Supply' }),        upd: { displayName: 'Supply 2' } },
    photos:            { mk: (u) => ({ userId: u, companyId: CO, url: 'p/x.jpg' }),               upd: { caption: 'x' } },
    pins:              { mk: (u) => ({ userId: u, companyId: CO, lat: 39.1, lng: -84.5 }),        upd: { note: 'x' } },
    zones:             { mk: (u) => ({ userId: u, companyId: CO, name: 'Zone' }),                 upd: { name: 'Zone 2' } },
    drawings:          { mk: (u) => ({ userId: u, leadId: '_unlinked_' + u, version: 1 }),        upd: { version: 2 } },
    tasks:             { mk: (u) => ({ userId: u, title: 'Call back' }),                          upd: { done: true } },
    communications:    { mk: (u) => ({ userId: u, leadId: LEAD[u], type: 'call' }),               upd: { note: 'x' } },
    documents:         { mk: (u) => ({ userId: u, name: 'doc.pdf' }),                             upd: { name: 'doc2.pdf' } },
    knocks:            { mk: (u) => ({ userId: u, companyId: CO, outcome: 'not_home' }),          upd: { outcome: 'interested' } },
    territories:       { mk: (u) => ({ userId: u, companyId: CO, name: 'Terr' }),                 upd: { name: 'Terr 2' } },
    products:          { mk: (u) => ({ userId: u, name: 'Shingle' }),                             upd: { name: 'Shingle 2' } },
    templates:         { mk: (u) => ({ userId: u, name: 'Tpl' }),                                 upd: { name: 'Tpl 2' } },
    invoices:          { mk: (u) => ({ createdBy: u, companyId: CO, totalCents: 1000 }),          upd: { status: 'sent' } },   // (a generic edit; 'paid' now needs a payment behind it)
    drip_queue:        { mk: (u) => ({ userId: u, leadId: LEAD[u], step: 1 }),                    upd: { step: 2 } },
    lead_documents:    { mk: (u) => ({ userId: u, leadId: LEAD[u], name: 'x.pdf' }),              upd: { name: 'y.pdf' } },
    // referrals: companyId + referrerLeadId pinned to the writer's company, and
    // code frozen after create (section 58, 2026-10-06).
    referrals:         { mk: (u) => ({ userId: u, companyId: CO, code: 'R1', referrerLeadId: LEAD[u] }), upd: { rewardsPaid: 100 }, noDelete: true }, // delete is admin-only for everyone
    review_requests:   { mk: (u) => ({ userId: u, leadId: LEAD[u] }),                             upd: { status: 'sent' }, noDelete: true }, // same
    reports:           { mk: (u) => ({ userId: u, companyId: CO, kind: 'summary' }),              upd: null },   // update is admin-only for everyone
    deal_rooms:        { mk: (u) => ({ userId: u, leadId: LEAD[u] }),                             upd: { tier: 'better' } },
    ml_training_data:  { mk: (u) => ({ userId: u, polygon: [] }),                                 upd: null, noDelete: true }, // update/delete admin-only
  };
  // Lead SUBCOLLECTIONS, written under a lead each actor OWNS.
  const sub = {
    tasks:          { mk: () => ({ title: 't' }),                                  upd: { done: true } },
    notes:          { mk: () => ({ text: 'n' }),                                   upd: { text: 'n2' } },
    drawings:       { mk: () => ({ shapes: [] }),                                  upd: { shapes: [1] } },
    documents:      { mk: () => ({ name: 'c.html', status: 'draft' }),             upd: { status: 'sent' } },
    warrantyClaims: { mk: () => ({ status: 'open', reason: 'workmanship' }),       upd: { status: 'scheduled' } },
    signatures:     { mk: () => ({ png: 'data:image/png;base64,iVBORw0KGgo=' }),   upd: { png: 'data:image/png;base64,AAAA' } },
  };

  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const u of ['vx', 'rx']) {
      await setDoc(doc(db, 'leads/' + LEAD[u]), { userId: u, companyId: CO, name: u + ' lead' });
      // A supplement names a parent estimate the writer may bill (2026-11-14); kept
      // apart from estimates/s34-<u>, which this matrix deletes first.
      await setDoc(doc(db, 'estimates/e34-' + u), { userId: u, companyId: CO });
      for (const [c, d] of Object.entries(top)) await setDoc(doc(db, c + '/s34-' + u), d.mk(u));
      for (const [s, d] of Object.entries(sub)) await setDoc(doc(db, 'leads/' + LEAD[u] + '/' + s + '/s34'), d.mk());
      await setDoc(doc(db, 'leads/' + LEAD[u] + '/ai_drafts/s34'), { userId: u, leadId: LEAD[u], status: 'pending', draftText: 'hi' });
      await setDoc(doc(db, 'notes/s34-' + u), { userId: u, leadId: LEAD[u], text: 'note' });
      await setDoc(doc(db, 'notifications/s34-' + u), { userId: u, read: false });
    }
    // Staff fixtures on the rep's lead, for the other-roles-unchanged block.
    // Unsigned ('sent', 2026-09-29): these probe ROLE rights. A signed row is
    // locked for every role (§41), which would mask what the role may do.
    await setDoc(doc(db, 'leads/leadRX/documents/s34-ca'), { name: 'ca.html', status: 'sent' });
    await setDoc(doc(db, 'leads/leadRX/documents/s34-mgr'), { name: 'mgr.html', status: 'sent' });
    // A companies doc that names the viewer as ownerId (e.g. one squatted
    // before this change), for the update/delete denials.
    await setDoc(doc(db, 'companies/s34-vxco'), { ownerId: 'vx', plan: 'free', name: 'V Co' });
  });

  // ── Lead doc: create (new), and update/delete of the lead the viewer owns.
  await x34('leads create: viewer',     'deny',  setDoc(doc(vx, 'leads/s34-new-vx'), { userId: 'vx', companyId: CO, name: 'n' }));
  await x34('leads create: rep',        'allow', setDoc(doc(rx, 'leads/s34-new-rx'), { userId: 'rx', companyId: CO, name: 'n', meter: 'manual' }));
  await x34('leads update: viewer-owner', 'deny', updateDoc(doc(vx, 'leads/leadVX'), { stage: 'contacted' }));
  await x34('leads update: rep-owner',  'allow', updateDoc(doc(rx, 'leads/leadRX'), { stage: 'contacted' }));

  // ── Every lead subcollection, on the lead the actor owns.
  for (const u of ['vx', 'rx']) {
    const want = u === 'vx' ? 'deny' : 'allow';
    const who = u === 'vx' ? 'viewer-owner' : 'rep-owner';
    const db = ctxOf[u];
    const L = 'leads/' + LEAD[u] + '/';
    for (const [s, d] of Object.entries(sub)) {
      await x34(s + ' create: ' + who, want, setDoc(doc(db, L + s + '/s34-new'), d.mk()));
      await x34(s + ' update: ' + who, want, updateDoc(doc(db, L + s + '/s34'), d.upd));
      await x34(s + ' delete: ' + who, want, deleteDoc(doc(db, L + s + '/s34')));
    }
    await x34('activity create: ' + who, want, setDoc(doc(db, L + 'activity/s34-new'),
      { userId: u, source: 'rep', type: 'note', text: 'x' }));
    await x34('ai_drafts update: ' + who, want, updateDoc(doc(db, L + 'ai_drafts/s34'),
      { status: 'dismissed', dismissedAt: 1 }));
  }

  // ── Every owner-scoped top-level collection, on the actor's own row.
  for (const u of ['vx', 'rx']) {
    const want = u === 'vx' ? 'deny' : 'allow';
    const who = u === 'vx' ? 'viewer' : 'rep';
    const db = ctxOf[u];
    for (const [c, d] of Object.entries(top)) {
      await x34(c + ' create: ' + who, want, setDoc(doc(db, c + '/s34-new-' + u), d.mk(u)));
      if (d.upd) await x34(c + ' update: ' + who + '-owner', want, updateDoc(doc(db, c + '/s34-' + u), d.upd));
      if (!d.noDelete) await x34(c + ' delete: ' + who + '-owner', want, deleteDoc(doc(db, c + '/s34-' + u)));
    }
    // Flat /notes: create checks the PARENT lead; update/delete the author.
    await x34('notes(flat) create: ' + who, want, setDoc(doc(db, 'notes/s34-new-' + u), { userId: u, leadId: LEAD[u], text: 'x' }));
    await x34('notes(flat) update: ' + who + '-author', want, updateDoc(doc(db, 'notes/s34-' + u), { text: 'y' }));
    await x34('notes(flat) delete: ' + who + '-author', want, deleteDoc(doc(db, 'notes/s34-' + u)));
    // /emails: the sent log, keyed to the token email.
    await x34('emails create: ' + who, want, setDoc(doc(db, 'emails/s34-' + u), { sentBy: u + '@x.test', sentByUid: u, to: 'h@x.test' }));
    // /counters: the customer-id mint (create at 1, then +1), on the
    // tenant's OWN counter (2026-10-05: counters are tenant-scoped). vx runs
    // first and is refused; rx then creates it and advances it.
    await x34('counters create: ' + who, want, setDoc(doc(db, 'counters/customerIds_' + CO), { next: 1 }));
    await x34('counters update: ' + who, want, updateDoc(doc(db, 'counters/customerIds_' + CO), { next: 2 }));
  }

  // ── uid-keyed tenant docs a viewer could previously write under its OWN uid
  //    (companyProfile/catalogCosts "solo" branch, companies squat). The
  //    control is a true solo, whose uid-keyed doc is its real tenant doc.
  await x34('companyProfile/{own uid} create: viewer', 'deny',  setDoc(doc(vx, 'companyProfile/vx'), { companyName: 'V' }));
  await x34('companyProfile/{own uid} create: solo',   'allow', setDoc(doc(sx, 'companyProfile/sx34'), { companyName: 'S' }));
  await x34('catalogCosts/{own uid} write: viewer',    'deny',  setDoc(doc(vx, 'catalogCosts/vx'), { costs: {} }));
  await x34('catalogCosts/{own uid} write: solo',      'allow', setDoc(doc(sx, 'catalogCosts/sx34'), { costs: {} }));
  await x34('companies/{own uid} create: viewer',      'deny',  setDoc(doc(vx, 'companies/vx'), { ownerId: 'vx', plan: 'free' }));
  await x34('companies/{own uid} create: solo',        'allow', setDoc(doc(sx, 'companies/sx34'), { ownerId: 'sx34', plan: 'free' }));
  await x34('companies (viewer is ownerId) update: viewer', 'deny',  updateDoc(doc(vx, 'companies/s34-vxco'), { name: 'x' }));
  await x34('companies (viewer is ownerId) delete: viewer', 'deny',  deleteDoc(doc(vx, 'companies/s34-vxco')));
  await x34('companies (solo is ownerId) update: solo',     'allow', updateDoc(doc(sx, 'companies/sx34'), { name: 'S2' }));
  await x34('companies (solo is ownerId) delete: solo',     'allow', deleteDoc(doc(sx, 'companies/sx34')));

  // ── The exception: a viewer's OWN user-scoped docs stay writable. These
  //    are what the app writes to boot and remember settings; nobody else
  //    reads them.
  await x34('users/{uid} create: viewer (self)',          'allow', setDoc(doc(vx, 'users/vx'), { firstName: 'Vee' }));
  await x34('users/{uid} update: viewer (self)',          'allow', updateDoc(doc(vx, 'users/vx'), { firstName: 'Vee2' }));
  for (const s of ['settings/prefs', 'preferences/ui', 'fcmTokens/tok1', 'jobTemplates/tpl1', 'templates/tpl1', 'captures/cap1']) {
    await x34('users/{uid}/' + s + ': viewer (self)',     'allow', setDoc(doc(vx, 'users/vx/' + s), { v: 1 }));
  }
  await x34('userSettings/{uid}: viewer (self)',          'allow', setDoc(doc(vx, 'userSettings/vx'), { theme: 'dark' }));
  // My Skin per-theme map is bounded (the live snapshot resends the whole doc).
  const skinThemes = (n) => { const o = {}; for (let i = 0; i < n; i++) o['t' + i] = { images: [] }; return o; };
  await x34('userSettings mySkin.themes 220 entries: self', 'allow', setDoc(doc(vx, 'userSettings/vx'), { mySkin: { themes: skinThemes(220) } }));
  await x34('userSettings mySkin.themes 221 entries: self', 'deny',  setDoc(doc(vx, 'userSettings/vx'), { mySkin: { themes: skinThemes(221) } }));
  await x34('userSettings mySkin without themes: self',     'allow', setDoc(doc(vx, 'userSettings/vx'), { mySkin: { enabled: true } }));
  await x34('userSettings delete: self',                    'allow', deleteDoc(doc(vx, 'userSettings/vx')));
  await x34('notifications create: viewer (self)',        'allow', setDoc(doc(vx, 'notifications/s34-new-vx'), { userId: 'vx', read: false }));
  await x34('notifications update: viewer (mark read)',   'allow', updateDoc(doc(vx, 'notifications/s34-vx'), { read: true }));
  await x34('notifications delete: viewer (dismiss)',     'allow', deleteDoc(doc(vx, 'notifications/s34-vx')));
  await x34('reps/{uid} create: viewer (own profile)',    'allow', setDoc(doc(vx, 'reps/vx'), { companyId: CO, name: 'Vee' }));
  await x34('academy_progress/{uid}: viewer (self)',      'allow', setDoc(doc(vx, 'academy_progress/vx'), { lessons: 1 }));
  await x34('daily_entries/{uid}: viewer (self)',         'allow', setDoc(doc(vx, 'daily_entries/vx/entries/d1'), { mood: 3 }));
  await x34('dailyTracker: viewer (self)',                'allow', setDoc(doc(vx, 'dailyTracker/s34-vx'), { userId: 'vx', count: 1 }));
  await x34('training_sessions: viewer (self)',           'allow', setDoc(doc(vx, 'training_sessions/s34-vx'), { userId: 'vx', companyId: CO, score: 7 }));
  await x34('estimate_drafts/{uid}: viewer (self)',       'allow', setDoc(doc(vx, 'estimate_drafts/vx'), { rows: [] }));
  // …but not a privileged field on its own profile (unchanged guard).
  await x34('users/{uid} role self-promote: viewer',      'deny',  updateDoc(doc(vx, 'users/vx'), { role: 'manager' }));

  // ── Every other role keeps today's rights: one representative write each.
  await x34('company_admin updates a team lead',          'allow', updateDoc(doc(cax, 'leads/leadRX'), { stage: 'inspected' }));
  await x34('company_admin hard-deletes a lead document', 'allow', deleteDoc(doc(cax, 'leads/leadRX/documents/s34-ca')));
  await x34('company_admin writes the tenant profile',    'allow', setDoc(doc(cax, 'companyProfile/' + CO), { companyName: 'X' }));
  await x34('manager updates a team lead',                'allow', updateDoc(doc(mx, 'leads/leadRX'), { stage: 'estimate' }));
  await x34('manager adds a task on a team lead',         'allow', setDoc(doc(mx, 'leads/leadRX/tasks/s34-mx'), { title: 'm' }));
  await x34('manager soft-deletes a lead document',       'allow', updateDoc(doc(mx, 'leads/leadRX/documents/s34-mgr'), { deleted: true }));
  await x34('manager hard-deletes a lead document',       'deny',  deleteDoc(doc(mx, 'leads/leadRX/documents/s34-mgr')));  // decision A
  await x34('manager creates own estimate',               'allow', setDoc(doc(mx, 'estimates/s34-mx'), { userId: 'mx', companyId: CO, total: 1 }));
  await x34('solo (no claims) creates a lead',            'allow', setDoc(doc(sx, 'leads/s34-sx'), { userId: 'sx34', companyId: 'sx34', name: 's', meter: 'manual' }));
  await x34('solo (no claims) creates an estimate',       'allow', setDoc(doc(sx, 'estimates/s34-sx'), { userId: 'sx34', total: 1 }));
  await x34('no-role member creates a lead',              'allow', setDoc(doc(dx, 'leads/s34-dx'), { userId: 'dx34', companyId: 'co-dx', name: 'd', meter: 'manual' }));
  await x34('no-role member uploads a photo doc',         'allow', setDoc(doc(dx, 'photos/s34-dx'), { userId: 'dx34', companyId: 'co-dx', url: 'p/d.jpg' }));
  await x34('platform admin edits any estimate',          'allow', updateDoc(doc(admin, 'estimates/s34-vx'), { note: 'admin' }));

  // The viewer can still READ what its company role allows (nothing here
  // narrowed a read): its own lead, a teammate's lead, rows under both.
  await x34('viewer reads own lead',                      'allow', getDoc(doc(vx, 'leads/leadVX')));
  await x34('viewer reads a teammate lead',               'allow', getDoc(doc(vx, 'leads/leadRX')));
  await x34('viewer reads a teammate lead task',          'allow', getDoc(doc(vx, 'leads/leadRX/tasks/s34-mx')));
  await x34('viewer reads its own estimate',              'allow', getDoc(doc(vx, 'estimates/s34-vx')));

  // ── My Skin company background set: companies/{c}/skin/config (2026-10) ──
  {
    const cfgPath = 'companies/' + CO + '/skin/config';
    const anon = env.unauthenticatedContext().firestore();
    const adminCtx = env.authenticatedContext('adm34', { role: 'admin' }).firestore();
    const themes = (n) => { const o = {}; for (let i = 0; i < n; i++) o['t' + i] = { images: [], mode: 'suggested' }; return o; };
    await x34('skin/config create: company_admin of the company', 'allow', setDoc(doc(cax, cfgPath), { enabled: true, themes: {} }));
    await x34('skin/config read: a viewer of the company (members see the set)', 'allow', getDoc(doc(vx, cfgPath)));
    await x34('skin/config read: a sales_rep of the company', 'allow', getDoc(doc(rx, cfgPath)));
    await x34('skin/config read: a member of ANOTHER company', 'deny', getDoc(doc(dx, cfgPath)));
    await x34('skin/config read: signed out', 'deny', getDoc(doc(anon, cfgPath)));
    await x34('skin/config read: platform admin (support)', 'allow', getDoc(doc(adminCtx, cfgPath)));
    await x34('skin/config update: company_admin', 'allow', updateDoc(doc(cax, cfgPath), { allowHide: false }));
    await x34('skin/config update: manager (not an admin)', 'deny', updateDoc(doc(mx, cfgPath), { allowHide: true }));
    await x34('skin/config update: sales_rep', 'deny', updateDoc(doc(rx, cfgPath), { allowHide: true }));
    await x34('skin/config update: viewer', 'deny', updateDoc(doc(vx, cfgPath), { allowHide: true }));
    await x34('skin/config update: an admin of ANOTHER company', 'deny',
      updateDoc(doc(env.authenticatedContext('cad34', { role: 'company_admin', companyId: 'co-other' }).firestore(), cfgPath), { allowHide: true }));
    await x34('skin/config update: platform admin', 'allow', updateDoc(doc(adminCtx, cfgPath), { allowHide: true }));
    await x34('skin/config: a client may not write usage', 'deny', updateDoc(doc(cax, cfgPath), { usage: { bytes: 1, count: 1 } }));
    await x34('skin/config: nor usageUpdatedAt', 'deny', updateDoc(doc(cax, cfgPath), { usageUpdatedAt: 5 }));
    await x34('skin/config: 220 theme entries', 'allow', setDoc(doc(cax, cfgPath), { enabled: true, themes: themes(220) }));
    await x34('skin/config: 221 theme entries', 'deny', setDoc(doc(cax, cfgPath), { enabled: true, themes: themes(221) }));
    await x34('skin/config delete: nobody (the company admin included)', 'deny', deleteDoc(doc(cax, cfgPath)));
    await x34('skin/<other doc id>: refused', 'deny', setDoc(doc(cax, 'companies/' + CO + '/skin/other'), { enabled: true }));
    await x34('skin/config create: the solo owner of a company of one', 'allow', setDoc(doc(sx, 'companies/sx34/skin/config'), { enabled: true }));
    await x34('skin/config create: someone else\'s solo company', 'deny', setDoc(doc(sx, 'companies/not-sx34/skin/config'), { enabled: true }));
  }

  console.log('  34: ' + s34Pass + ' viewer/role checks passed, ' + s34Fail.length + ' failed');
  if (s34Fail.length) {
    throw new Error('34 viewer read-only matrix: ' + s34Fail.length + ' check(s) went the wrong way:\n    '
      + s34Fail.join('\n    '));
  }

  // 35. USERS/{uid} SUBCOLLECTION WRITES ARE AN ALLOWLIST (2026-09-25,
  //     invite-claim path check). The /users/{uid}/{subcol}/{docId} wildcard
  //     granted the owner WRITE on ANY subcollection name. Server handlers
  //     that find docs with collectionGroup(<name>) match that name under ANY
  //     parent, so a user-written users/{uid}/members doc was read by
  //     claimInvite/onRepSignup as a team invite (the handlers now check the
  //     parent path too: tests/invite-claim-path.integration.test.js). Now the
  //     wildcard writes only the names the app writes; READ is unchanged.
  //     Same collect-all shape as 34 so a break-test shows every label a rule
  //     change moves.
  const s35Fail = [];
  let s35Pass = 0;
  async function x35(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s35Pass++;
    } catch (e) {
      s35Fail.push(label + ' (wanted ' + want + ')');
    }
  }
  const ux = env.authenticatedContext('u35', { email: 'u35@x.test' }).firestore();       // plain signed-in user
  const ox = env.authenticatedContext('o35', { role: 'sales_rep', companyId: 'co-35' }).firestore();
  // Seed one doc per server-only name so the read column has something to read.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const a = ctx.firestore();
    await setDoc(doc(a, 'users/u35/notificationLogs/n1'), { title: 'server-written' });
    await setDoc(doc(a, 'users/u35/members/seeded'), { email: 'seeded@x.test', status: 'invited' });
  });
  // ❌ the names server handlers query as a collection group, plus an
  //    arbitrary one: not writable by the owner, not by a platform admin.
  for (const name of ['members', 'recordings', 'ai_drafts', 'notificationLogs', 'anything_else']) {
    await x35('owner create users/{uid}/' + name, 'deny',
      setDoc(doc(ux, 'users/u35/' + name + '/x@y.test'), { email: 'x@y.test', status: 'invited', role: 'company_admin' }));
    await x35('platform admin create users/{uid}/' + name, 'deny',
      setDoc(doc(admin, 'users/u35/' + name + '/adm'), { v: 1 }));
  }
  await x35('owner update a seeded users/{uid}/members doc', 'deny',
    updateDoc(doc(ux, 'users/u35/members/seeded'), { role: 'company_admin' }));
  await x35('owner delete a seeded users/{uid}/members doc', 'deny',
    deleteDoc(doc(ux, 'users/u35/members/seeded')));
  // ✅ every subcollection the app writes under users/{uid} (the allowlist in
  //    firestore.rules, plus the two explicit template matches), create +
  //    update + delete, by the owner.
  for (const s of ['captures/c1', 'ds_meta/streaks', 'ds_pages/p1', 'ds_workouts/w1', 'fcmTokens/t1',
    'preferences/mobileNav', 'settings/aiPersona', 'jobTemplates/jt1', 'templates/t1']) {
    await x35('owner create users/{uid}/' + s, 'allow', setDoc(doc(ux, 'users/u35/' + s), { v: 1 }));
    await x35('owner update users/{uid}/' + s, 'allow', updateDoc(doc(ux, 'users/u35/' + s), { v: 2 }));
    await x35('owner read users/{uid}/' + s, 'allow', getDoc(doc(ux, 'users/u35/' + s)));
    await x35('other user write users/{uid}/' + s, 'deny', setDoc(doc(ox, 'users/u35/' + s), { v: 3 }));
    await x35('other user read users/{uid}/' + s, 'deny', getDoc(doc(ox, 'users/u35/' + s)));
    await x35('platform admin write users/{uid}/' + s, 'allow', setDoc(doc(admin, 'users/u35/' + s), { v: 4 }));
    await x35('owner delete users/{uid}/' + s, 'allow', deleteDoc(doc(ux, 'users/u35/' + s)));
  }
  // READ is unchanged: the owner (and a platform admin) can still read a
  // server-written subcollection the allowlist does not name.
  await x35('owner read users/{uid}/notificationLogs', 'allow', getDoc(doc(ux, 'users/u35/notificationLogs/n1')));
  await x35('platform admin read users/{uid}/notificationLogs', 'allow', getDoc(doc(admin, 'users/u35/notificationLogs/n1')));
  await x35('other user read users/{uid}/notificationLogs', 'deny', getDoc(doc(ox, 'users/u35/notificationLogs/n1')));

  console.log('  35: ' + s35Pass + ' users/{uid} subcollection checks passed, ' + s35Fail.length + ' failed');
  if (s35Fail.length) {
    throw new Error('35 users/{uid} subcollection allowlist: ' + s35Fail.length + ' check(s) went the wrong way:\n    '
      + s35Fail.join('\n    '));
  }

  // ─── 36. An accepted deal room is a signed record (2026-09-28) ───
  // Like a signed contract (Jo, 2026-09-25): nobody deletes it, moves it back
  // out of a closed status, or rewrites the homeowner's acceptance. Open
  // deals stay fully editable and deletable.
  const s36Fail = []; let s36Pass = 0;
  async function x36(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s36Pass++;
    } catch (e) { s36Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const r36 = env.authenticatedContext('r36', { role: 'sales_rep', companyId: 'co-36' }).firestore();
  const acc36 = { userId: 'r36', companyId: 'co-36', status: 'accepted', acceptedTier: 'better', acceptedPrice: 15000,
    acceptedSignature: 'data:image/png;base64,AAAA', acceptedVia: 'remote', notes: '' };
  await env.withSecurityRulesDisabled(async (ctx) => {
    const a = ctx.firestore();
    await setDoc(doc(a, 'deal_rooms/acc36'), acc36);
    await setDoc(doc(a, 'deal_rooms/acc36b'), acc36);
    await setDoc(doc(a, 'deal_rooms/open36'), { userId: 'r36', companyId: 'co-36', status: 'sent', notes: '' });
  });
  await x36('owner edits a note on an accepted deal', 'allow', updateDoc(doc(r36, 'deal_rooms/acc36'), { notes: 'call before install' }));
  await x36('owner moves accepted → scheduled', 'allow', updateDoc(doc(r36, 'deal_rooms/acc36'), { status: 'scheduled', scheduledInstallDate: '2026-10-10' }));
  await x36('stale tab writes status sent over accepted', 'deny', updateDoc(doc(r36, 'deal_rooms/acc36b'), { status: 'sent' }));
  await x36('stale tab writes status expired over accepted', 'deny', updateDoc(doc(r36, 'deal_rooms/acc36b'), { status: 'expired' }));
  await x36('owner rewrites acceptedPrice', 'deny', updateDoc(doc(r36, 'deal_rooms/acc36b'), { acceptedPrice: 9000 }));
  await x36('owner rewrites acceptedSignature', 'deny', updateDoc(doc(r36, 'deal_rooms/acc36b'), { acceptedSignature: 'x' }));
  await x36('owner deletes an accepted deal', 'deny', deleteDoc(doc(r36, 'deal_rooms/acc36b')));
  await x36('platform admin deletes an accepted deal', 'deny', deleteDoc(doc(admin, 'deal_rooms/acc36b')));
  await x36('owner deletes a scheduled deal', 'deny', deleteDoc(doc(r36, 'deal_rooms/acc36')));
  await x36('owner edits an open deal', 'allow', updateDoc(doc(r36, 'deal_rooms/open36'), { status: 'viewed', notes: 'x' }));
  await x36('owner deletes an open deal', 'allow', deleteDoc(doc(r36, 'deal_rooms/open36')));
  console.log('  36: ' + s36Pass + ' signed-deal-room checks passed, ' + s36Fail.length + ' failed');
  if (s36Fail.length) {
    throw new Error('36 signed deal rooms: ' + s36Fail.length + ' check(s) went the wrong way:\n    ' + s36Fail.join('\n    '));
  }

  // ─── 37. productLibrary/{companyId} — the company's shared library ───
  // Jo, 2026-09-29: one company-wide Product Library; the owner and company
  // admins edit, everyone in the company reads. Same access as catalogCosts.
  const s37Fail = []; let s37Pass = 0;
  async function x37(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s37Pass++;
    } catch (e) { s37Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const rep37   = env.authenticatedContext('rep37',  { role: 'sales_rep', companyId: 'co-37' }).firestore();
  const cadm37  = env.authenticatedContext('cadm37', { role: 'company_admin', companyId: 'co-37' }).firestore();
  const own37   = env.authenticatedContext('co-37',  { companyId: 'co-37' }).firestore();       // owner: uid IS the company key
  const view37  = env.authenticatedContext('vw37',   { role: 'viewer', companyId: 'co-37' }).firestore();
  const other37 = env.authenticatedContext('oth37',  { role: 'company_admin', companyId: 'co-other' }).firestore();
  const solo37  = env.authenticatedContext('solo37', {}).firestore();
  const LIB = { version: 1, items: { prod_1: { id: 'prod_1', name: 'ZZ_QA custom', pricing: { good: { sell: 10 } } } }, deleted: [] };
  await x37('company_admin creates the library', 'allow', setDoc(doc(cadm37, 'productLibrary/co-37'), LIB));
  await x37('owner (uid = company key) edits a row', 'allow', updateDoc(doc(own37, 'productLibrary/co-37'), { 'items.prod_1': { id: 'prod_1', name: 'edited' } }));
  await x37('sales rep reads the library', 'allow', getDoc(doc(rep37, 'productLibrary/co-37')));
  await x37('viewer reads the library', 'allow', getDoc(doc(view37, 'productLibrary/co-37')));
  await x37('sales rep edits a row', 'deny', updateDoc(doc(rep37, 'productLibrary/co-37'), { 'items.prod_1': { id: 'prod_1', name: 'rep' } }));
  await x37('sales rep resets the library', 'deny', setDoc(doc(rep37, 'productLibrary/co-37'), { version: 1, items: {}, deleted: [] }));
  await x37('viewer edits a row', 'deny', updateDoc(doc(view37, 'productLibrary/co-37'), { deleted: ['prod_1'] }));
  await x37('another company reads it', 'deny', getDoc(doc(other37, 'productLibrary/co-37')));
  await x37('another company writes it', 'deny', setDoc(doc(other37, 'productLibrary/co-37'), LIB));
  await x37('solo owner writes their own (uid key)', 'allow', setDoc(doc(solo37, 'productLibrary/solo37'), LIB));
  await x37('platform admin writes any', 'allow', updateDoc(doc(admin, 'productLibrary/co-37'), { deleted: [] }));
  console.log('  37: ' + s37Pass + ' company product-library checks passed, ' + s37Fail.length + ' failed');
  if (s37Fail.length) {
    throw new Error('37 productLibrary: ' + s37Fail.length + ' check(s) went the wrong way:\n    ' + s37Fail.join('\n    '));
  }

  // ─── 38. yardSigns — the yard-sign tracker (2026-09-29) ───
  const s38Fail = []; let s38Pass = 0;
  async function x38(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s38Pass++;
    } catch (e) { s38Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const ysRep  = env.authenticatedContext('ysrep',  { role: 'sales_rep', companyId: 'co-38' }).firestore();
  const ysRep2 = env.authenticatedContext('ysrep2', { role: 'sales_rep', companyId: 'co-38' }).firestore();
  const ysAdm  = env.authenticatedContext('ysadm',  { role: 'company_admin', companyId: 'co-38' }).firestore();
  const ysView = env.authenticatedContext('ysview', { role: 'viewer', companyId: 'co-38' }).firestore();
  const ysOther = env.authenticatedContext('ysoth', { role: 'company_admin', companyId: 'co-x' }).firestore();
  const SIGN = { userId: 'ysrep', companyId: 'co-38', address: '1 ZZ_QA St', lat: 39.1, lng: -84.5, status: 'out', durationDays: 14 };
  await x38('rep places a sign', 'allow', setDoc(doc(ysRep, 'yardSigns/s1'), SIGN));
  await x38('a sign cannot be created already picked up', 'deny', setDoc(doc(ysRep, 'yardSigns/s2'), Object.assign({}, SIGN, { status: 'picked_up' })));
  await x38('a sign cannot be created for someone else', 'deny', setDoc(doc(ysRep, 'yardSigns/s3'), Object.assign({}, SIGN, { userId: 'ysrep2' })));
  await x38('a sign cannot be stamped with another company', 'deny', setDoc(doc(ysRep, 'yardSigns/s4'), Object.assign({}, SIGN, { companyId: 'co-x' })));
  await x38('a viewer cannot place a sign', 'deny', setDoc(doc(ysView, 'yardSigns/s5'), Object.assign({}, SIGN, { userId: 'ysview' })));
  await x38('the company viewer can see it', 'allow', getDoc(doc(ysView, 'yardSigns/s1')));
  await x38('another company cannot see it', 'deny', getDoc(doc(ysOther, 'yardSigns/s1')));
  await x38('a teammate rep cannot pick up someone else\'s sign', 'deny', updateDoc(doc(ysRep2, 'yardSigns/s1'), { status: 'picked_up' }));
  await x38('the company admin can pick it up', 'allow', updateDoc(doc(ysAdm, 'yardSigns/s1'), { status: 'picked_up' }));
  await x38('the owner can extend it', 'allow', updateDoc(doc(ysRep, 'yardSigns/s1'), { status: 'out', durationDays: 21 }));
  await x38('an unknown status is refused', 'deny', updateDoc(doc(ysRep, 'yardSigns/s1'), { status: 'gone' }));
  await x38('ownership cannot be rewritten', 'deny', updateDoc(doc(ysRep, 'yardSigns/s1'), { userId: 'ysrep2' }));
  await x38('the owner cannot hard-delete (signs end as picked up / missing)', 'deny', deleteDoc(doc(ysRep, 'yardSigns/s1')));
  console.log('  38: ' + s38Pass + ' yard-sign checks passed, ' + s38Fail.length + ' failed');
  if (s38Fail.length) {
    throw new Error('38 yardSigns: ' + s38Fail.length + ' check(s) went the wrong way:\n    ' + s38Fail.join('\n    '));
  }

  // ─── 39. Arrival window + adjuster meeting (2026-09-29, calendar hub
  // Phase 0) — scheduleWindowOk() on /leads create + update: shape only.
  const s39Fail = []; let s39Pass = 0;
  async function x39(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s39Pass++;
    } catch (e) { s39Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const L38 = doc(alice, 'leads/zzqaWin38');
  const base38 = { userId: 'alice', companyId: 'co-a', firstName: 'ZZ_QA', lastName: 'Window', scheduledDate: '2026-10-06', meter: 'manual' };
  await x39('create with a full project window', 'allow', setDoc(L38, Object.assign({}, base38, { scheduledStart: '07:00', scheduledDurationMin: null, scheduledEndDate: '2026-10-07' })));
  await x39('create with a bad start time', 'deny', setDoc(doc(alice, 'leads/zzqaWin38b'), Object.assign({}, base38, { scheduledStart: '7am' })));
  await x39('create with no window at all (the pre-2026-09-29 lead)', 'allow', setDoc(doc(alice, 'leads/zzqaWin38c'), base38));
  await x39('repair: start + 90 min', 'allow', updateDoc(L38, { scheduledStart: '14:30', scheduledDurationMin: 90, scheduledEndDate: null }));
  await x39('all day: every window field null', 'allow', updateDoc(L38, { scheduledStart: null, scheduledDurationMin: null, scheduledEndDate: null }));
  await x39('empty strings are empty, not garbage', 'allow', updateDoc(L38, { scheduledStart: '', scheduledEndDate: '' }));
  await x39('start 24:00', 'deny', updateDoc(L38, { scheduledStart: '24:00' }));
  await x39('start as a number', 'deny', updateDoc(L38, { scheduledStart: 700 }));
  await x39('start with seconds', 'deny', updateDoc(L38, { scheduledStart: '07:00:00' }));
  await x39('duration 0', 'deny', updateDoc(L38, { scheduledStart: '09:00', scheduledDurationMin: 0 }));
  await x39('duration over 24h', 'deny', updateDoc(L38, { scheduledStart: '09:00', scheduledDurationMin: 1441 }));
  await x39('duration as text', 'deny', updateDoc(L38, { scheduledStart: '09:00', scheduledDurationMin: '60' }));
  await x39('duration fractional', 'deny', updateDoc(L38, { scheduledStart: '09:00', scheduledDurationMin: 30.5 }));
  await x39('duration 1440 (a full day) is the ceiling', 'allow', updateDoc(L38, { scheduledStart: '00:00', scheduledDurationMin: 1440 }));
  await x39('end date as an ISO timestamp', 'deny', updateDoc(L38, { scheduledDurationMin: null, scheduledEndDate: '2026-10-07T00:00:00Z' }));
  await x39('end date as a map', 'deny', updateDoc(L38, { scheduledEndDate: { forged: true } }));
  await x39('adjuster meeting date + time', 'allow', updateDoc(L38, { adjusterMeetingDate: '2026-10-02', adjusterMeetingStart: '10:00' }));
  await x39('adjuster meeting cleared to empty strings', 'allow', updateDoc(L38, { adjusterMeetingDate: '', adjusterMeetingStart: '' }));
  await x39('adjuster meeting free text', 'deny', updateDoc(L38, { adjusterMeetingDate: 'next Tuesday' }));
  await x39('adjuster meeting time "10am"', 'deny', updateDoc(L38, { adjusterMeetingStart: '10am' }));
  await x39('an unrelated edit still saves', 'allow', updateDoc(L38, { notes: 'ZZ_QA note' }));
  console.log('  39: ' + s39Pass + ' arrival-window / adjuster-meeting checks passed, ' + s39Fail.length + ' failed');
  if (s39Fail.length) {
    throw new Error('39 scheduleWindowOk: ' + s39Fail.length + ' check(s) went the wrong way:\n    ' + s39Fail.join('\n    '));
  }

  // ─── 40. stripeLedger — Stripe money movements (2026-09-29) ───
  // Read: the owner, same-company admin/manager, platform admin. Write:
  // nobody from a client — only functions/stripe-ledger.js (admin SDK).
  const s40Fail = []; let s40Pass = 0;
  async function x40(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s40Pass++;
    } catch (e) { s40Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own40 = env.authenticatedContext('owner40', { role: 'company_admin', companyId: 'owner40' }).firestore();
  const mgr40 = env.authenticatedContext('mgr40', { role: 'manager', companyId: 'owner40' }).firestore();
  const rep40 = env.authenticatedContext('rep40', { role: 'sales_rep', companyId: 'owner40' }).firestore();
  const oth40 = env.authenticatedContext('oth40', { role: 'company_admin', companyId: 'co-other40' }).firestore();
  await x40('the owner reads a ledger row', 'allow', getDoc(doc(own40, 'stripeLedger/ch_zz40')));
  await x40('a same-company manager reads it', 'allow', getDoc(doc(mgr40, 'stripeLedger/ch_zz40')));
  await x40('a sales rep does not see the money ledger', 'deny', getDoc(doc(rep40, 'stripeLedger/ch_zz40')));
  await x40('another company cannot read it', 'deny', getDoc(doc(oth40, 'stripeLedger/ch_zz40')));
  await x40('platform admin reads it', 'allow', getDoc(doc(admin, 'stripeLedger/ch_zz40')));
  await x40('the owner cannot forge a row', 'deny', setDoc(doc(own40, 'stripeLedger/ch_forged'), { companyId: 'owner40', userId: 'owner40', amountCents: 999999 }));
  await x40('the owner cannot edit a row', 'deny', updateDoc(doc(own40, 'stripeLedger/ch_zz40'), { amountCents: 1 }));
  await x40('the owner cannot delete a row', 'deny', deleteDoc(doc(own40, 'stripeLedger/ch_zz40')));
  console.log('  40: ' + s40Pass + ' stripe-ledger checks passed, ' + s40Fail.length + ' failed');
  if (s40Fail.length) {
    throw new Error('40 stripeLedger: ' + s40Fail.length + ' check(s) went the wrong way:\n    ' + s40Fail.join('\n    '));
  }

  // ─── 41. A signed document is locked (Jo, 2026-09-25; built 2026-09-29) ───
  // Nobody edits its content or status; only sharedWithHomeowner may change,
  // and only the lead owner or a company_admin may archive it. No client
  // hard-deletes it. The draft → signed transition itself stays open.
  const s41Fail = []; let s41Pass = 0;
  async function x41(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s41Pass++;
    } catch (e) { s41Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own41 = env.authenticatedContext('owner41', { role: 'company_admin', companyId: 'owner41' }).firestore();
  const ca41 = env.authenticatedContext('ca41', { role: 'company_admin', companyId: 'owner41' }).firestore();
  const mgr41 = env.authenticatedContext('mgr41', { role: 'manager', companyId: 'owner41' }).firestore();
  const vw41 = env.authenticatedContext('vw41', { role: 'viewer', companyId: 'owner41' }).firestore();
  const d41 = (ctx, id) => doc(ctx, 'leads/lead41/documents/' + id);
  await x41('owner edits a signed contract\'s content', 'deny', updateDoc(d41(own41, 'signed41'), { name: 'forged.html' }));
  await x41('owner flips a signed contract back to draft', 'deny', updateDoc(d41(own41, 'signed41'), { status: 'draft' }));
  await x41('owner rewrites the signers', 'deny', updateDoc(d41(own41, 'signed41'), { signedSigners: [{ role: 'homeowner' }] }));
  await x41('manager edits a signed contract', 'deny', updateDoc(d41(mgr41, 'signed41'), { name: 'forged.html' }));
  await x41('a legacy row signed before the status field (signedAt only) is locked too', 'deny', updateDoc(d41(own41, 'legacy41'), { name: 'forged.html' }));
  await x41('owner shows a signed contract to the homeowner', 'allow', updateDoc(d41(own41, 'signed41'), { sharedWithHomeowner: true, updatedAt: '2026-09-29T00:00:00Z' }));
  await x41('manager toggles homeowner sharing (visibility, not content)', 'allow', updateDoc(d41(mgr41, 'signed41'), { sharedWithHomeowner: false }));
  await x41('sharing + a content change in one write', 'deny', updateDoc(d41(own41, 'signed41'), { sharedWithHomeowner: true, name: 'forged.html' }));
  await x41('manager archives a signed contract', 'deny', updateDoc(d41(mgr41, 'signed41'), { deleted: true, deletedAt: '2026-09-29T00:00:00Z' }));
  await x41('archive + a content change in one write', 'deny', updateDoc(d41(own41, 'signed41'), { deleted: true, name: 'forged.html' }));
  await x41('same-company company_admin (not the owner) archives it', 'allow', updateDoc(d41(ca41, 'signed41'), { deleted: true, deletedAt: '2026-09-29T00:00:00Z' }));
  await x41('owner archives a signed contract', 'allow', updateDoc(d41(own41, 'signed41b'), { deleted: true, deletedAt: '2026-09-29T00:00:00Z' }));
  await x41('owner un-archives it', 'allow', updateDoc(d41(own41, 'signed41b'), { deleted: false }));
  await x41('owner hard-deletes a signed contract', 'deny', deleteDoc(d41(own41, 'signed41b')));
  await x41('company_admin hard-deletes a signed contract', 'deny', deleteDoc(d41(ca41, 'legacy41')));
  await x41('viewer touches a signed contract', 'deny', updateDoc(d41(vw41, 'signed41'), { sharedWithHomeowner: true }));
  // The signing transition itself (onPersistFinalized) and ordinary drafts.
  await x41('a draft is still editable', 'allow', updateDoc(d41(own41, 'draft41'), { name: 'proposal-v2.html' }));
  await x41('draft → signed (in-person signing) still works', 'allow', updateDoc(d41(mgr41, 'draft41'), { status: 'signed', signedAt: new Date('2026-09-29T16:00:00Z'), signedSigners: [{ role: 'homeowner', label: null, signedAt: null }] }));
  await x41('...and right after, it is locked', 'deny', updateDoc(d41(mgr41, 'draft41'), { name: 'changed-after-signing.html' }));
  await x41('owner hard-deletes an unsigned draft (unchanged)', 'allow', deleteDoc(d41(own41, 'draft41b')));
  // Legacy top-level /documents (no parent lead): the same lock, owner archives.
  const t41 = (ctx, id) => doc(ctx, 'documents/' + id);
  await x41('legacy: owner edits a signed row\'s content', 'deny', updateDoc(t41(own41, 'legacySigned41'), { name: 'forged.html' }));
  await x41('legacy: owner flips a signed row back to draft', 'deny', updateDoc(t41(own41, 'legacySigned41'), { status: 'draft' }));
  await x41('legacy: a signedAt-only row is locked too', 'deny', updateDoc(t41(own41, 'legacySigned41b'), { name: 'forged.html' }));
  await x41('legacy: owner toggles homeowner sharing', 'allow', updateDoc(t41(own41, 'legacySigned41'), { sharedWithHomeowner: true }));
  await x41('legacy: owner archives a signed row', 'allow', updateDoc(t41(own41, 'legacySigned41'), { deleted: true, deletedAt: '2026-09-30T00:00:00Z' }));
  await x41('legacy: archive + content change in one write', 'deny', updateDoc(t41(own41, 'legacySigned41b'), { deleted: true, name: 'x' }));
  await x41('legacy: owner hard-deletes a signed row', 'deny', deleteDoc(t41(own41, 'legacySigned41b')));
  await x41('legacy: platform admin hard-deletes a signed row', 'deny', deleteDoc(t41(admin, 'legacySigned41b')));
  await x41('legacy: an unsigned row stays editable', 'allow', updateDoc(t41(own41, 'legacyDraft41'), { name: 'old-draft-v2.html' }));
  await x41('legacy: an unsigned row can still be deleted by its owner', 'allow', deleteDoc(t41(own41, 'legacyDraft41')));
  // signedSaveFailed is written only by submitSignature (admin SDK): no client
  // sets it, clears it, or creates a row carrying it (security review 2026-11-14).
  await x41('owner clears signedSaveFailed on a signed row (delete)', 'deny', updateDoc(d41(own41, 'flagged41'), { signedSaveFailed: deleteField() }));
  await x41('owner clears signedSaveFailed on a signed row (false)', 'deny', updateDoc(d41(own41, 'flagged41'), { signedSaveFailed: false }));
  await x41('company_admin clears signedSaveFailed on a signed row', 'deny', updateDoc(d41(ca41, 'flagged41'), { signedSaveFailed: false }));
  await x41('owner sets signedSaveFailed on a draft', 'deny', updateDoc(d41(own41, 'draft41c'), { signedSaveFailed: true }));
  await x41('company_admin (staff) sets signedSaveFailed on a draft', 'deny', updateDoc(d41(ca41, 'draft41c'), { signedSaveFailed: true }));
  await x41('same-company manager sets signedSaveFailed on a sent row', 'deny', updateDoc(d41(mgr41, 'sent41c'), { signedSaveFailed: true }));
  await x41('owner creates a row carrying signedSaveFailed', 'deny', setDoc(d41(own41, 'new41-flag'), { name: 'x.html', status: 'draft', signedSaveFailed: true }));
  await x41('same-company manager creates a row carrying signedSaveFailed', 'deny', setDoc(d41(mgr41, 'new41-flag-m'), { name: 'x.html', status: 'draft', signedSaveFailed: false }));
  await x41('owner clears the flag on an unsaved (status sent) row', 'deny', updateDoc(d41(own41, 'unsaved41'), { signedSaveFailed: deleteField() }));
  await x41('manager clears the flag on an unsaved row', 'deny', updateDoc(d41(mgr41, 'unsaved41'), { signedSaveFailed: false }));
  await x41('owner still renames an unsaved row (the flag untouched)', 'allow', updateDoc(d41(own41, 'unsaved41'), { name: 'contract-u2.html' }));
  await x41('owner still edits the draft without the flag', 'allow', updateDoc(d41(own41, 'draft41c'), { name: 'proposal-c2.html' }));
  await x41('manager still creates a plain row', 'allow', setDoc(d41(mgr41, 'new41-plain'), { name: 'y.html', status: 'draft' }));
  await x41('the flagged signed row can still be shared with the homeowner', 'allow', updateDoc(d41(own41, 'flagged41'), { sharedWithHomeowner: true }));
  console.log('  41: ' + s41Pass + ' signed-document lock checks passed, ' + s41Fail.length + ' failed');
  if (s41Fail.length) {
    throw new Error('41 signed-document lock: ' + s41Fail.length + ' check(s) went the wrong way:\n    ' + s41Fail.join('\n    '));
  }

  // ─── 42. Jobs under a lead — phase 1 (2026-09-30, a customer can have more
  // than one job). Clients READ leads/{id}/jobs like the lead's other
  // subcollections and write NONE (functions/jobs-mirror.js is the writer);
  // lead.activeJobId is server-owned: re-saving it is fine, moving or
  // claiming it is not.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/lead42'), { userId: 'own42', companyId: 'co42', stage: 'new', firstName: 'Z', activeJobId: 'j1' });
    await setDoc(doc(db, 'leads/lead42/jobs/j1'), { stage: 'new', userId: 'own42', companyId: 'co42' });
    await setDoc(doc(db, 'leads/lead42b'), { userId: 'own42', companyId: 'co42', stage: 'new', firstName: 'Y' });
  });
  const s42Fail = []; let s42Pass = 0;
  async function x42(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s42Pass++;
    } catch (e) { s42Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own42 = env.authenticatedContext('own42', { role: 'sales_rep', companyId: 'co42' }).firestore();
  const mgr42 = env.authenticatedContext('mgr42', { role: 'manager', companyId: 'co42' }).firestore();
  await x42('owner reads the lead\'s job', 'allow', getDoc(doc(own42, 'leads/lead42/jobs/j1')));
  await x42('same-company manager reads it', 'allow', getDoc(doc(mgr42, 'leads/lead42/jobs/j1')));
  await x42('another tenant reads it', 'deny', getDoc(doc(bob, 'leads/lead42/jobs/j1')));
  // (Job WRITES opened in stage 1 — see §43.)
  await x42('owner re-points activeJobId', 'deny', updateDoc(doc(own42, 'leads/lead42'), { activeJobId: 'j9' }));
  await x42('owner removes activeJobId', 'deny', updateDoc(doc(own42, 'leads/lead42'), { activeJobId: deleteField() }));
  await x42('owner edits the lead, re-saving the same activeJobId', 'allow', updateDoc(doc(own42, 'leads/lead42'), { firstName: 'Zed', activeJobId: 'j1' }));
  await x42('owner edits a lead that has no job yet', 'allow', updateDoc(doc(own42, 'leads/lead42b'), { firstName: 'Yan' }));
  await x42('owner claims an activeJobId on a lead', 'deny', updateDoc(doc(own42, 'leads/lead42b'), { activeJobId: 'j1' }));
  await x42('a new lead carrying activeJobId', 'deny', setDoc(doc(own42, 'leads/lead42c'), { userId: 'own42', companyId: 'co42', stage: 'new', activeJobId: 'j1' }));
  await x42('a new lead without it (unchanged)', 'allow', setDoc(doc(own42, 'leads/lead42d'), { userId: 'own42', companyId: 'co42', stage: 'new', meter: 'manual' }));
  console.log('  42: ' + s42Pass + ' jobs-phase-1 checks passed, ' + s42Fail.length + ' failed');
  if (s42Fail.length) {
    throw new Error('42 jobs phase 1: ' + s42Fail.length + ' check(s) went the wrong way:\n    ' + s42Fail.join('\n    '));
  }

  // ─── 43. Jobs, stage 1 (2026-09-30): clients WRITE a customer's jobs (owner or
  // same-company staff; never a viewer; the job must carry its lead's owner +
  // tenant; the lead's shape checks), and a tenant loads its jobs with ONE
  // collection-group query that returns nobody else's.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'leads/lead43'), { userId: 'own43', companyId: 'co43', stage: 'closed', activeJobId: 'j1' });
    await setDoc(doc(db, 'leads/lead43/jobs/j1'), { stage: 'closed', userId: 'own43', companyId: 'co43' });
    await setDoc(doc(db, 'leads/lead43other/jobs/j1'), { stage: 'new', userId: 'someoneElse', companyId: 'coOther' });
    await setDoc(doc(db, 'leads/lead43other'), { userId: 'someoneElse', companyId: 'coOther', stage: 'new' });
  });
  const s43Fail = []; let s43Pass = 0;
  async function x43(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s43Pass++;
    } catch (e) { s43Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own43 = env.authenticatedContext('own43', { role: 'sales_rep', companyId: 'co43' }).firestore();
  const mgr43 = env.authenticatedContext('mgr43', { role: 'manager', companyId: 'co43' }).firestore();
  const vw43 = env.authenticatedContext('vw43', { role: 'viewer', companyId: 'co43' }).firestore();
  const rep43 = env.authenticatedContext('rep43', { role: 'sales_rep', companyId: 'co43' }).firestore();
  const j43 = (ctx, id) => doc(ctx, 'leads/lead43/jobs/' + id);
  const good = { stage: 'new', stageRole: 'new', title: 'Caulk + sealant', jobValue: 180, userId: 'own43', companyId: 'co43' };
  // writes
  await x43('owner adds a second job to the customer', 'allow', setDoc(j43(own43, 'j2'), good));
  await x43('same-company manager adds one', 'allow', setDoc(j43(mgr43, 'j3'), good));
  await x43('a viewer adds one', 'deny', setDoc(j43(vw43, 'j4'), good));
  await x43('another rep (not the owner, not staff) adds one', 'deny', setDoc(j43(rep43, 'j4'), good));
  await x43('another tenant adds one', 'deny', setDoc(j43(bob, 'j4'), good));
  await x43('a job stamped with another tenant', 'deny', setDoc(j43(own43, 'j5'), Object.assign({}, good, { companyId: 'coOther' })));
  await x43('a job with no owner stamp', 'deny', setDoc(j43(own43, 'j6'), { stage: 'new' }));
  await x43('a garbage stage role', 'deny', setDoc(j43(own43, 'j7'), Object.assign({}, good, { stageRole: 'hacked' })));
  await x43('a negative job value', 'deny', setDoc(j43(own43, 'j8'), Object.assign({}, good, { jobValue: -5 })));
  await x43('owner moves the second job along', 'allow', updateDoc(j43(own43, 'j2'), { stage: 'contract_signed', stageRole: 'job' }));
  await x43('owner re-stamps a job to another tenant', 'deny', updateDoc(j43(own43, 'j2'), { companyId: 'coOther' }));
  await x43('manager hard-deletes a job', 'deny', deleteDoc(j43(mgr43, 'j3')));
  await x43('owner hard-deletes a job', 'allow', deleteDoc(j43(own43, 'j3')));
  // collection-group reads
  await x43('manager loads the tenant\'s jobs in one query', 'allow', getDocs(query(collectionGroup(mgr43, 'jobs'), where('companyId', '==', 'co43'))));
  await x43('viewer loads them too (read-only role)', 'allow', getDocs(query(collectionGroup(vw43, 'jobs'), where('companyId', '==', 'co43'))));
  await x43('a rep loads their OWN jobs', 'allow', getDocs(query(collectionGroup(own43, 'jobs'), where('userId', '==', 'own43'))));
  await x43('a rep asks for the whole company\'s jobs', 'deny', getDocs(query(collectionGroup(own43, 'jobs'), where('companyId', '==', 'co43'))));
  await x43('another tenant asks for co43\'s jobs', 'deny', getDocs(query(collectionGroup(bob, 'jobs'), where('companyId', '==', 'co43'))));
  await x43('an unfiltered collection-group read', 'deny', getDocs(collectionGroup(mgr43, 'jobs')));
  // Referral bonus per job (J1, 2026-09-30): the latch is server-only.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'leads/lead43/jobs/jPaid'), Object.assign({}, good, { stage: 'closed', referralRewardOwedAt: new Date(), referralRewardAmount: 100 }));
  });
  await x43('a job created WITH a referral latch (forging "already paid")', 'deny', setDoc(j43(own43, 'j9'), Object.assign({}, good, { referralRewardOwedAt: new Date() })));
  await x43('clearing a closed job\'s referral latch (re-arms a second bonus)', 'deny', updateDoc(j43(own43, 'jPaid'), { referralRewardOwedAt: null }));
  await x43('changing a job\'s bonus amount', 'deny', updateDoc(j43(mgr43, 'jPaid'), { referralRewardAmount: 500 }));
  await x43('an ordinary edit to that job still works', 'allow', updateDoc(j43(own43, 'jPaid'), { title: 'Roof (done)' }));
  await x43('forging the customer\'s referral job count', 'deny', updateDoc(doc(own43, 'leads/lead43'), { referralRewardJobCount: 0 }));
  console.log('  43: ' + s43Pass + ' jobs-stage-1 checks passed, ' + s43Fail.length + ' failed');
  if (s43Fail.length) {
    throw new Error('43 jobs stage 1: ' + s43Fail.length + ' check(s) went the wrong way:\n    ' + s43Fail.join('\n    '));
  }

  // ─── 44. priceBook/{companyId} — what the company paid, per store SKU ───
  // (2026-10-02). Cost data: same scoping and write split as catalogCosts.
  const s44Fail = []; let s44Pass = 0;
  async function x44(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s44Pass++;
    } catch (e) { s44Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const rep44   = env.authenticatedContext('rep44',  { role: 'sales_rep', companyId: 'co-44' }).firestore();
  const cadm44  = env.authenticatedContext('cadm44', { role: 'company_admin', companyId: 'co-44' }).firestore();
  const own44   = env.authenticatedContext('co-44',  { companyId: 'co-44' }).firestore();
  const view44  = env.authenticatedContext('vw44',   { role: 'viewer', companyId: 'co-44' }).firestore();
  const other44 = env.authenticatedContext('oth44',  { role: 'company_admin', companyId: 'co-other44' }).firestore();
  const solo44  = env.authenticatedContext('solo44', {}).firestore();
  const BOOK = { items: { homedepot_100318 : { store: 'homedepot', sku: '100318', lastPaidCents: 3498, lastPaidDate: '2026-09-28', history: [] } } };
  await x44('owner (uid = company key) writes the book', 'allow', setDoc(doc(own44, 'priceBook/co-44'), BOOK));
  await x44('company_admin writes it', 'allow', setDoc(doc(cadm44, 'priceBook/co-44'), BOOK, { merge: true }));
  // 2026-11-18 (Jo): reps never read a supplier price, the old price book included.
  await x44('sales rep can not read it', 'deny', getDoc(doc(rep44, 'priceBook/co-44')));
  await x44('viewer reads it', 'allow', getDoc(doc(view44, 'priceBook/co-44')));
  await x44('sales rep writes it', 'deny', setDoc(doc(rep44, 'priceBook/co-44'), BOOK, { merge: true }));
  await x44('viewer writes it', 'deny', setDoc(doc(view44, 'priceBook/co-44'), BOOK, { merge: true }));
  await x44('another company reads it', 'deny', getDoc(doc(other44, 'priceBook/co-44')));
  await x44('another company writes it', 'deny', setDoc(doc(other44, 'priceBook/co-44'), BOOK));
  await x44('solo owner writes their own (uid key)', 'allow', setDoc(doc(solo44, 'priceBook/solo44'), BOOK));
  console.log('  44: ' + s44Pass + ' price-book checks passed, ' + s44Fail.length + ' failed');
  if (s44Fail.length) {
    throw new Error('44 priceBook: ' + s44Fail.length + ' check(s) went the wrong way:\n    ' + s44Fail.join('\n    '));
  }

  // ─── 45. agent_inbox — the bot team's filings (2026-10-02) ───
  // Server-created only; the owner / company_admin reads and DECIDES
  // (pending → approved | dismissed), may edit the text, nothing else.
  const s45Fail = []; let s45Pass = 0;
  async function x45(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s45Pass++;
    } catch (e) { s45Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own45   = env.authenticatedContext('co-45',  { companyId: 'co-45' }).firestore();
  const cadm45  = env.authenticatedContext('cadm45', { role: 'company_admin', companyId: 'co-45' }).firestore();
  const rep45   = env.authenticatedContext('rep45',  { role: 'sales_rep', companyId: 'co-45' }).firestore();
  const view45  = env.authenticatedContext('vw45',   { role: 'viewer', companyId: 'co-45' }).firestore();
  const other45 = env.authenticatedContext('oth45',  { role: 'company_admin', companyId: 'co-other45' }).firestore();
  const ITEM = (extra) => Object.assign({ companyId: 'co-45', bot: 'Marcus · NBD Ops', kind: 'reminder', leadId: 'lead45', title: 'Stale lead', text: 'Call back about the gutter quote', dueDate: '2026-10-09', status: 'pending', verified: true }, extra || {});
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'agent_inbox/a1'), ITEM());
    await setDoc(doc(db, 'agent_inbox/a2'), ITEM());
    await setDoc(doc(db, 'agent_inbox/a3'), ITEM({ status: 'approved' }));
    await setDoc(doc(db, 'agent_inbox/a4'), ITEM());
  });
  const decide = (uid, extra) => Object.assign({ status: 'approved', decidedAt: new Date(), decidedBy: uid, result: 'task:t1' }, extra || {});
  await x45('owner lists the company\'s pending items', 'allow', getDocs(query(collection(own45, 'agent_inbox'), where('companyId', '==', 'co-45'), where('status', '==', 'pending'))));
  await x45('company_admin reads an item', 'allow', getDoc(doc(cadm45, 'agent_inbox/a1')));
  await x45('a sales rep cannot read the inbox', 'deny', getDoc(doc(rep45, 'agent_inbox/a1')));
  await x45('a viewer cannot read the inbox', 'deny', getDoc(doc(view45, 'agent_inbox/a1')));
  await x45('another company cannot read it', 'deny', getDoc(doc(other45, 'agent_inbox/a1')));
  await x45('owner approves a pending item (with edited text)', 'allow', updateDoc(doc(own45, 'agent_inbox/a1'), decide('co-45', { text: 'Edited by Jo' })));
  await x45('company_admin dismisses one', 'allow', updateDoc(doc(cadm45, 'agent_inbox/a2'), decide('cadm45', { status: 'dismissed', result: null })));
  await x45('a decided item cannot be decided again', 'deny', updateDoc(doc(own45, 'agent_inbox/a3'), decide('co-45', { status: 'dismissed' })));
  await x45('the decision must be stamped with the decider', 'deny', updateDoc(doc(own45, 'agent_inbox/a4'), decide('someone-else')));
  await x45('cannot rewrite who filed it / what it is', 'deny', updateDoc(doc(own45, 'agent_inbox/a4'), decide('co-45', { bot: 'Jo', kind: 'note' })));
  await x45('cannot set an unknown status', 'deny', updateDoc(doc(own45, 'agent_inbox/a4'), decide('co-45', { status: 'sent' })));
  await x45('a sales rep cannot decide', 'deny', updateDoc(doc(rep45, 'agent_inbox/a4'), decide('rep45')));
  await x45('nobody creates items from the client (server only)', 'deny', setDoc(doc(own45, 'agent_inbox/x9'), ITEM()));
  await x45('nobody deletes items from the client', 'deny', deleteDoc(doc(own45, 'agent_inbox/a4')));
  // Bots & API (2026-10-04): a company's bots and its bot settings are
  // managed only through the callables — not even the owner touches them.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'agent_bots/b45'), { companyId: 'co-45', name: 'Helper', tools: ['list_leads'], active: true });
    await setDoc(doc(ctx.firestore(), 'agent_settings/co-45'), { enabled: true });
  });
  await x45('the owner cannot read a company bot from the client', 'deny', getDoc(doc(own45, 'agent_bots/b45')));
  await x45('the owner cannot widen a bot\'s tools from the client', 'deny', updateDoc(doc(own45, 'agent_bots/b45'), { tools: ['job_profit'] }));
  await x45('the owner cannot create a bot from the client', 'deny', setDoc(doc(own45, 'agent_bots/b46'), { companyId: 'co-45', name: 'x', tools: [], active: true }));
  await x45('a company_admin cannot flip the switch from the client', 'deny', setDoc(doc(cadm45, 'agent_settings/co-45'), { enabled: false }));
  await x45('another company cannot read the settings', 'deny', getDoc(doc(other45, 'agent_settings/co-45')));
  // Filing dedupe locks (2026-11-22, agent-mcp.js fileItemOnce): server only.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'agent_inbox_keys/dk_45'), { companyId: 'co-45', itemId: 'a1' });
  });
  await x45('the owner cannot read a dedupe lock', 'deny', getDoc(doc(own45, 'agent_inbox_keys/dk_45')));
  await x45('another company cannot read a dedupe lock', 'deny', getDoc(doc(other45, 'agent_inbox_keys/dk_45')));
  await x45('the owner cannot plant or move a dedupe lock', 'deny', setDoc(doc(own45, 'agent_inbox_keys/dk_46'), { companyId: 'co-45', itemId: 'a4' }));
  await x45('a company_admin cannot clear a dedupe lock', 'deny', deleteDoc(doc(cadm45, 'agent_inbox_keys/dk_45')));
  console.log('  45: ' + s45Pass + ' agent-inbox checks passed, ' + s45Fail.length + ' failed');
  if (s45Fail.length) {
    throw new Error('45 agent_inbox: ' + s45Fail.length + ' check(s) went the wrong way:\n    ' + s45Fail.join('\n    '));
  }

  // ── 46: notifications are create-only on their identity (2026-10-03) ──
  // crm-snooze.js writes follow-up notices to a deterministic id
  // (follow_up_<uid>_<lead>_<day>) with setDoc. A second tab's setDoc onto
  // that id must be REFUSED, not silently overwrite (which would also reset
  // read:true back to false), while the owner's read/dismiss updates and
  // the first create keep working.
  const s46Fail = []; let s46Pass = 0;
  async function x46(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s46Pass++;
    } catch (e) { s46Fail.push(label + ' (wanted ' + want + ')'); }
  }
  {
    const { serverTimestamp: sts46 } = require('firebase/firestore');
    const jo46 = env.authenticatedContext('jo46', {}).firestore();
    const other46 = env.authenticatedContext('ot46', {}).firestore();
    const ID = 'notifications/follow_up_jo46_lead1_2026-10-03';
    const body = (extra) => Object.assign({ userId: 'jo46', type: 'follow_up', leadId: 'lead1', dateKey: '2026-10-03', title: 'Overdue', read: false, createdAt: sts46() }, extra || {});
    await x46('first create of a deterministic id', 'allow', setDoc(doc(jo46, ID), body()));
    await x46('owner marks it read', 'allow', updateDoc(doc(jo46, ID), { read: true, readAt: sts46() }));
    await x46('owner dismisses / restores it', 'allow', updateDoc(doc(jo46, ID), { dismissed: true, read: true }));
    await x46('a second setDoc onto the same id (another tab) is refused', 'deny', setDoc(doc(jo46, ID), body()));
    await x46('cannot rewrite which lead / day it is about', 'deny', updateDoc(doc(jo46, ID), { leadId: 'lead2' }));
    await x46('cannot change its type', 'deny', updateDoc(doc(jo46, ID), { type: 'needs_field' }));
    await x46('another user cannot touch it', 'deny', updateDoc(doc(other46, ID), { read: false }));
    await x46('owner can query their own day (equality-only, no index)', 'allow',
      getDocs(query(collection(jo46, 'notifications'), where('userId', '==', 'jo46'), where('dateKey', '==', '2026-10-03'))));
  }
  console.log('  46: ' + s46Pass + ' notification create-only checks passed, ' + s46Fail.length + ' failed');
  if (s46Fail.length) {
    throw new Error('46 notifications: ' + s46Fail.length + ' check(s) went the wrong way:\n    ' + s46Fail.join('\n    '));
  }

  // ─── 47. Security batch 2026-10-03 ───
  // (a) A lead CREATE may not carry server-owned referral fields
  //     (referralServerFieldsFrozen only guarded updates).
  // (b) A customerId with another tenant's RESERVED prefix is refused on create
  //     and on the first stamp (update); unreserved / legacy ids still pass.
  // (c) /emails read by sentBy needs a VERIFIED email claim.
  const s47Fail = []; let s47Pass = 0;
  async function x47(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s47Pass++;
    } catch (e) { s47Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const rep47    = env.authenticatedContext('rep47',  { role: 'sales_rep', companyId: 'co-46' }).firestore();
  const solo47   = env.authenticatedContext('solo47', {}).firestore();
  const unver47  = env.authenticatedContext('unv46',  { email: 'victim46@x.test' }).firestore();
  const ver47    = env.authenticatedContext('ver47',  { email: 'victim46@x.test', email_verified: true }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'docPrefixes/OAK46'), { companyId: 'co-other46' });
    await setDoc(doc(db, 'docPrefixes/REP46'), { companyId: 'co-46' });
    await setDoc(doc(db, 'leads/lead46a'), { userId: 'rep47', companyId: 'co-46', firstName: 'ZZ_QA' });
    await setDoc(doc(db, 'leads/lead46b'), { userId: 'rep47', companyId: 'co-46', firstName: 'ZZ_QA' });
    await setDoc(doc(db, 'emails/e46'), { sentBy: 'victim46@x.test', sentByUid: 'real-victim', to: 'h@x.test' });
  });
  const NEWLEAD47 = (extra) => Object.assign({ userId: 'rep47', companyId: 'co-46', firstName: 'ZZ_QA', lastName: 'New', meter: 'manual' }, extra || {});
  // (a) referral fields on create
  await x47('plain lead create (control)', 'allow', setDoc(doc(rep47, 'leads/n46-ok'), NEWLEAD47()));
  for (const [k, v] of [['referralRewardStatus', 'owed'], ['referralDocId', 'refdocX'], ['referrerLeadId', 'leadX'],
    ['referralRewardAmount', 500], ['referredBy', 'X-1'], ['referralRewardJobCount', 0]]) {
    await x47('create carrying ' + k, 'deny', setDoc(doc(rep47, 'leads/n46-' + k), NEWLEAD47({ [k]: v })));
  }
  // (b) customerId prefixes
  await x47("create with another tenant's reserved prefix", 'deny', setDoc(doc(rep47, 'leads/n46-oak'), NEWLEAD47({ customerId: 'OAK46-0001-ABCD' })));
  await x47('create with the own reserved prefix', 'allow', setDoc(doc(rep47, 'leads/n46-own'), NEWLEAD47({ customerId: 'REP46-0007-ABCD' })));
  await x47('create with an unreserved legacy id (CSV import)', 'allow', setDoc(doc(rep47, 'leads/n46-legacy'), NEWLEAD47({ customerId: 'CUST-12345' })));
  await x47('create with a non-prefix-shaped id', 'allow', setDoc(doc(rep47, 'leads/n46-free'), NEWLEAD47({ customerId: '2024/117' })));
  await x47("first stamp (update) with another tenant's reserved prefix", 'deny', updateDoc(doc(rep47, 'leads/lead46a'), { customerId: 'OAK46-0002-ABCD' }));
  await x47('first stamp (update) with the own prefix — the client mint', 'allow', updateDoc(doc(rep47, 'leads/lead46b'), { customerId: 'REP46-0008-ABCD' }));
  await x47('ordinary edit on a stamped lead still works', 'allow', updateDoc(doc(rep47, 'leads/lead46b'), { lastName: 'Edited' }));
  await x47('solo (uid tenant) plain create still works', 'allow', setDoc(doc(solo47, 'leads/n46-solo'), { userId: 'solo47', companyId: 'solo47', firstName: 'ZZ_QA', meter: 'manual' }));
  // (b2) stripeCustomerId is ledger-only (2026-11-14): it outranks email/phone/address in the Stripe
  //      ledger's match and is billed by mintCrmStripeInvoice.
  await x47('create carrying stripeCustomerId', 'deny', setDoc(doc(rep47, 'leads/n46-cus'), NEWLEAD47({ stripeCustomerId: 'cus_victim' })));
  await x47('rep sets stripeCustomerId on own lead', 'deny', updateDoc(doc(rep47, 'leads/lead46b'), { stripeCustomerId: 'cus_victim' }));
  // (b3) docPrefixes: get yes, list no (a list mapped every tenant's prefix to its owner uid).
  await x47('signed-in user gets one prefix doc', 'allow', getDoc(doc(solo47, 'docPrefixes/OAK46')));
  await x47('signed-in user lists every prefix', 'deny', getDocs(collection(solo47, 'docPrefixes')));
  // (c) /emails read
  await x47('unverified account with the sender\'s email cannot read the row', 'deny', getDoc(doc(unver47, 'emails/e46')));
  await x47('verified owner of that email can read it', 'allow', getDoc(doc(ver47, 'emails/e46')));
  console.log('  47: ' + s47Pass + ' security-batch checks passed, ' + s47Fail.length + ' failed');
  if (s47Fail.length) {
    throw new Error('47 security batch: ' + s47Fail.length + ' check(s) went the wrong way:\n    ' + s47Fail.join('\n    '));
  }

  // ─── 48. Tasks: ONE collection-group load + tenant-safe stamps (2026-10-03,
  // Today home). The dashboard reads every task with
  // collectionGroup('tasks').where(companyId|userId).orderBy(createdAt); the
  // recursive rule grants READ on the task's own stamps, and a writer may only
  // stamp values inside the task's tenant (taskStampOk) — else a stamp could
  // push a task into another tenant's Today list.
  const s48Fail = []; let s48Pass = 0;
  async function x48(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s48Pass++;
    } catch (e) { s48Fail.push(label + ' (wanted ' + want + ')'); }
  }
  {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'leads/lead47'), { userId: 'own48', companyId: 'co47', stage: 'new' });
      await setDoc(doc(db, 'leads/lead47/tasks/t1'), { text: 'call back', done: false, dueDate: '2026-10-03', userId: 'own48', companyId: 'co47', createdAt: new Date() });
      await setDoc(doc(db, 'leads/lead47/tasks/legacy'), { text: 'unstamped legacy', done: false, createdAt: new Date() });
      await setDoc(doc(db, 'leads/lead47other'), { userId: 'other47', companyId: 'coOther47', stage: 'new' });
      await setDoc(doc(db, 'leads/lead47other/tasks/t9'), { text: 'not yours', userId: 'other47', companyId: 'coOther47', createdAt: new Date() });
    });
    const own48 = env.authenticatedContext('own48', { role: 'sales_rep', companyId: 'co47' }).firestore();
    const mgr48 = env.authenticatedContext('mgr48', { role: 'company_admin', companyId: 'co47' }).firestore();
    const vw48 = env.authenticatedContext('vw48', { role: 'viewer', companyId: 'co47' }).firestore();
    const evil48 = env.authenticatedContext('other47', { role: 'company_admin', companyId: 'coOther47' }).firestore();
    const byCo48 = (db, co) => getDocs(query(collectionGroup(db, 'tasks'), where('companyId', '==', co), orderBy('createdAt', 'asc')));
    const byUser48 = (db, u) => getDocs(query(collectionGroup(db, 'tasks'), where('userId', '==', u), orderBy('createdAt', 'asc')));
    await x48('company admin loads the tenant\'s tasks in one query', 'allow', byCo48(mgr48, 'co47'));
    await x48('a viewer loads them too (read-only role)', 'allow', byCo48(vw48, 'co47'));
    await x48('a rep loads their OWN tasks', 'allow', byUser48(own48, 'own48'));
    await x48('a rep asks for the whole company\'s tasks', 'deny', byCo48(own48, 'co47'));
    await x48('another tenant asks for co47\'s tasks', 'deny', byCo48(evil48, 'co47'));
    await x48('another user\'s tasks by userId', 'deny', byUser48(own48, 'other47'));
    await x48('an unfiltered collection-group read', 'deny', getDocs(collectionGroup(mgr48, 'tasks')));
    const t48 = (db, lead, id) => doc(db, 'leads/' + lead + '/tasks/' + id);
    await x48('owner adds a task stamped with the lead\'s owner + tenant', 'allow', setDoc(t48(own48, 'lead47', 'n1'), { text: 'x', done: false, userId: 'own48', companyId: 'co47', leadId: 'lead47' }));
    await x48('owner adds an unstamped task (every legacy writer)', 'allow', setDoc(t48(own48, 'lead47', 'n2'), { text: 'x', done: false }));
    await x48('company admin adds one stamped with the writer\'s own uid as userId', 'allow', setDoc(t48(mgr48, 'lead47', 'n3'), { text: 'x', userId: 'mgr48', companyId: 'co47' }));
    await x48('stamping ANOTHER tenant onto a task (inject into their Today list)', 'deny', setDoc(t48(evil48, 'lead47other', 'n4'), { text: 'spam', userId: 'other47', companyId: 'co47' }));
    await x48('stamping another user as the owner', 'deny', setDoc(t48(evil48, 'lead47other', 'n5'), { text: 'spam', userId: 'own48' }));
    await x48('ticking a legacy task done (stamps untouched) still works', 'allow', updateDoc(t48(own48, 'lead47', 'legacy'), { done: true }));
    await x48('re-stamping a task to another tenant', 'deny', updateDoc(t48(own48, 'lead47', 't1'), { companyId: 'coOther47' }));
    await x48('owner deletes a task', 'allow', deleteDoc(t48(own48, 'lead47', 'n2')));
    await x48('a viewer adds a task', 'deny', setDoc(t48(vw48, 'lead47', 'n6'), { text: 'x' }));
  }
  console.log('  48: ' + s48Pass + ' task one-query / stamp checks passed, ' + s48Fail.length + ' failed');
  if (s48Fail.length) {
    throw new Error('48 tasks: ' + s48Fail.length + ' check(s) went the wrong way:\n    ' + s48Fail.join('\n    '));
  }

  // ─── 49. Production flow 2026-10-04 ───
  // (a) companies/{tenant}/subs — the sub roster: the tenant reads, the solo
  //     owner / same-company staff write (shape-checked), viewers and
  //     sales_reps don't, other tenants see nothing.
  // (b) leads/{id}/jobs/{job}/orders — the lead's writers, owner + tenant
  //     pinned to the lead, NO money keys; the collection-group read is the
  //     caller's own rows only.
  const s49Fail = []; let s49Pass = 0;
  async function x49(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s49Pass++;
    } catch (e) { s49Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const solo49  = env.authenticatedContext('solo49', {}).firestore();
  const other49 = env.authenticatedContext('other49', {}).firestore();
  const staff49 = env.authenticatedContext('mgr49', { role: 'manager', companyId: 'co-49' }).firestore();
  const rep49   = env.authenticatedContext('rep49', { role: 'sales_rep', companyId: 'co-49' }).firestore();
  const view49  = env.authenticatedContext('view49', { role: 'viewer', companyId: 'co-49' }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'companies/solo49/subs/s1'), { name: 'ZZ_QA Ridge Bros', trade: 'Roofing', active: true });
    await setDoc(doc(db, 'leads/lead49'), { userId: 'solo49', companyId: 'solo49', firstName: 'ZZ_QA' });
    await setDoc(doc(db, 'leads/lead49/jobs/j1/orders/o1'), { userId: 'solo49', companyId: 'solo49', store: 'Home Depot', deliveryDate: '2026-10-09', status: 'ordered' });
    await setDoc(doc(db, 'leads/lead49o/jobs/j1/orders/o1'), { userId: 'other49', companyId: 'other49', store: 'Home Depot', status: 'ordered' });
  });
  const SUB49 = { name: 'ZZ_QA Shingle Co', phone: '513-555-0149', trade: 'Roofing', insuranceExpiry: '2027-01-31', notes: '', active: true };
  await x49('solo owner adds a sub to their own roster', 'allow', setDoc(doc(solo49, 'companies/solo49/subs/s2'), SUB49));
  await x49('solo owner reads their roster', 'allow', getDoc(doc(solo49, 'companies/solo49/subs/s1')));
  await x49('another tenant cannot read it', 'deny', getDoc(doc(other49, 'companies/solo49/subs/s1')));
  await x49('another tenant cannot write it', 'deny', setDoc(doc(other49, 'companies/solo49/subs/s3'), SUB49));
  await x49('a sub with no name is refused', 'deny', setDoc(doc(solo49, 'companies/solo49/subs/s4'), Object.assign({}, SUB49, { name: '' })));
  await x49('a garbage expiry is refused', 'deny', setDoc(doc(solo49, 'companies/solo49/subs/s5'), Object.assign({}, SUB49, { insuranceExpiry: 'Jan 2027' })));
  await x49('same-company manager writes the roster', 'allow', setDoc(doc(staff49, 'companies/co-49/subs/m1'), SUB49));
  await x49('a sales_rep reads but cannot write', 'deny', setDoc(doc(rep49, 'companies/co-49/subs/r1'), SUB49));
  await x49('...reads it', 'allow', getDoc(doc(rep49, 'companies/co-49/subs/m1')));
  await x49('a viewer cannot write', 'deny', setDoc(doc(view49, 'companies/co-49/subs/v1'), SUB49));
  const ORD49 = { userId: 'solo49', companyId: 'solo49', store: 'Gulf Eagle Supply', orderedDate: '2026-10-05', deliveryDate: '2026-10-08', status: 'ordered', items: [{ name: 'Shingles', qty: 84, unit: 'bundles' }] };
  await x49('the lead owner adds a material order', 'allow', setDoc(doc(solo49, 'leads/lead49/jobs/j1/orders/o2'), ORD49));
  await x49('an order carrying a cost key is refused', 'deny', setDoc(doc(solo49, 'leads/lead49/jobs/j1/orders/o3'), Object.assign({}, ORD49, { costCents: 410000 })));
  await x49('an order whose owner is not the lead\'s is refused', 'deny', setDoc(doc(solo49, 'leads/lead49/jobs/j1/orders/o4'), Object.assign({}, ORD49, { userId: 'other49' })));
  await x49('a bad status is refused', 'deny', setDoc(doc(solo49, 'leads/lead49/jobs/j1/orders/o5'), Object.assign({}, ORD49, { status: 'lost' })));
  await x49('another tenant cannot write orders on the lead', 'deny', setDoc(doc(other49, 'leads/lead49/jobs/j1/orders/o6'), Object.assign({}, ORD49, { userId: 'other49', companyId: 'other49' })));
  // 2026-12-29: deliveries in parts and material kits (js/material-orders.js), names and quantities only.
  const PART49 = { id: 'd1', date: '2026-10-08', by: 'ZZ_QA Pat', came: ['60|bundles|Shingles', '2.5|rolls|Underlayment'], note: 'By the garage', photoId: 'p1', at: '2026-10-08T14:00:00Z', uid: 'solo49' };
  const put49 = (db, id, x) => setDoc(doc(db, 'leads/lead49/jobs/j1/orders/' + id), Object.assign({}, ORD49, x));
  await x49('an order with two deliveries', 'allow', put49(solo49, 'p1', { deliveryAddress: '1 Sample St', deliveries: [PART49, Object.assign({}, PART49, { id: 'd2', came: [], note: '', photoId: '' })] }));
  await x49('a delivery with a price field is refused', 'deny', put49(solo49, 'p2', { deliveries: [Object.assign({}, PART49, { cost: 5 })] }));
  await x49('a price typed into what came is refused', 'deny', put49(solo49, 'p3', { deliveries: [Object.assign({}, PART49, { came: ['60|bundles|Shingles $40'] })] }));
  await x49('a price in the second delivery\'s note is refused', 'deny', put49(solo49, 'p4', { deliveries: [PART49, Object.assign({}, PART49, { note: 'paid $40' })] }));
  await x49('what came as objects is refused', 'deny', put49(solo49, 'p5', { deliveries: [Object.assign({}, PART49, { came: [{ name: 'Shingles', qty: 60, price: 40 }] })] }));
  await x49('nine deliveries are refused', 'deny', put49(solo49, 'p6', { deliveries: Array(9).fill(PART49) }));
  const KIT49 = { name: 'ZZ_QA Pipe kit', lines: [{ name: 'Pipe boot', code: '', unit: 'EA', qty: 2, per: 'job' }, { name: 'Sealant', code: '', unit: 'TUBE', qty: 0.25, per: 'square' }] };
  await x49('solo owner saves a kit', 'allow', setDoc(doc(solo49, 'companies/solo49/materialKits/k1'), KIT49));
  await x49('a manager saves a kit', 'allow', setDoc(doc(staff49, 'companies/co-49/materialKits/k1'), KIT49));
  await x49('a sales_rep reads it', 'allow', getDoc(doc(rep49, 'companies/co-49/materialKits/k1')));
  await x49('...and does not write one', 'deny', setDoc(doc(rep49, 'companies/co-49/materialKits/k2'), KIT49));
  await x49('a viewer does not write one', 'deny', setDoc(doc(view49, 'companies/co-49/materialKits/k3'), KIT49));
  await x49('another tenant reads no kit', 'deny', getDoc(doc(other49, 'companies/solo49/materialKits/k1')));
  await x49('another tenant writes no kit', 'deny', setDoc(doc(other49, 'companies/solo49/materialKits/k4'), KIT49));
  await x49('a kit line with a price field is refused', 'deny', setDoc(doc(solo49, 'companies/solo49/materialKits/k5'), Object.assign({}, KIT49, { lines: [Object.assign({ price: 4 }, KIT49.lines[0])] })));
  await x49('a kit with a cost field is refused', 'deny', setDoc(doc(solo49, 'companies/solo49/materialKits/k6'), Object.assign({ cost: 4 }, KIT49)));
  await x49('a full kit of twelve lines fits the rule budget', 'allow', setDoc(doc(staff49, 'companies/co-49/materialKits/k7'), Object.assign({}, KIT49, { lines: Array(12).fill(KIT49.lines[0]) })));
  await x49('thirteen lines are refused', 'deny', setDoc(doc(solo49, 'companies/solo49/materialKits/k8'), Object.assign({}, KIT49, { lines: Array(13).fill(KIT49.lines[0]) })));
  await x49('collection-group read of the owner\'s own orders', 'allow',
    require('firebase/firestore').getDocs(require('firebase/firestore').query(collectionGroup(solo49, 'orders'), require('firebase/firestore').where('userId', '==', 'solo49'))));
  await x49('collection-group read of someone else\'s orders is refused', 'deny',
    require('firebase/firestore').getDocs(require('firebase/firestore').query(collectionGroup(solo49, 'orders'), require('firebase/firestore').where('userId', '==', 'other49'))));
  // 2026-12-29: supplier bills, order prices, rebates (owner side only) and product nicknames (flag supplierBillCheck).
  {
    const F = require('firebase/firestore'), admin49 = env.authenticatedContext('adm49', { role: 'company_admin', companyId: 'co-49' }).firestore();
    const stamp = (by) => ({ updatedAt: F.serverTimestamp(), updatedBy: by });
    const PRICE = { leadId: 'lead49', lines: [{ name: 'Shingles', unit: 'bundles', qty: 60, cents: 60000 }] };
    const CHECK = { lines: [], feeCents: 5000, pairs: { 0: 'none' } };
    const REB = { name: 'ZZ_QA Spring starter', maker: 'ZZ_QA Maker', qualifies: 'Ten boxes', amountCents: 10000, percentBp: null, starts: '2026-10-01', ends: '2026-12-31', claimBy: '', link: 'https://example.test/rebate', notes: '', claimedOn: '' };
    for (const [name, col, x] of [['order prices', 'orderPrices', PRICE], ['a bill check', 'billChecks', CHECK], ['a rebate', 'rebates', REB]]) {
      const at = (db, cid) => doc(db, 'companies/' + cid + '/' + col + '/z1');
      await x49('a solo owner saves ' + name, 'allow', setDoc(at(solo49, 'solo49'), Object.assign({}, x, stamp('solo49'))));
      await x49('a company admin saves ' + name, 'allow', setDoc(at(admin49, 'co-49'), Object.assign({}, x, stamp('adm49'))));
      await x49('...and reads it', 'allow', getDoc(at(admin49, 'co-49')));
      for (const [who, db, by] of [['a manager', staff49, 'mgr49'], ['a sales_rep', rep49, 'rep49'], ['a viewer', view49, 'view49']]) {
        await x49(who + ' reads no ' + col, 'deny', getDoc(at(db, 'co-49')));
        await x49(who + ' writes no ' + col, 'deny', setDoc(at(db, 'co-49'), Object.assign({}, x, stamp(by))));
      }
      await x49('another tenant reads no ' + col, 'deny', getDoc(at(other49, 'solo49')));
      await x49(col + ' with another field is refused', 'deny', setDoc(at(solo49, 'solo49'), Object.assign({ paid: true }, x, stamp('solo49'))));
      await x49(col + ' stamped as someone else is refused', 'deny', setDoc(at(solo49, 'solo49'), Object.assign({}, x, stamp('other49'))));
    }
    const reb = (x) => setDoc(doc(solo49, 'companies/solo49/rebates/z2'), Object.assign({}, REB, stamp('solo49'), x));
    await x49('a percent rebate, claimed, is saved', 'allow', reb({ amountCents: null, percentBp: 300, claimedOn: '2026-12-20' }));
    await x49('a rebate link that is not https is refused', 'deny', reb({ link: 'javascript:alert(1)' }));
    await x49('a rebate day that is not a day is refused', 'deny', reb({ ends: 'soon' }));
    const NICK = { names: { 'p:starter_1': ['starter'] } }, nick = (db, cid) => doc(db, 'companies/' + cid + '/settings/productNicknames');
    await x49('a manager saves nicknames', 'allow', setDoc(nick(staff49, 'co-49'), Object.assign({}, NICK, stamp('mgr49'))));
    await x49('a sales_rep reads them', 'allow', getDoc(nick(rep49, 'co-49')));
    await x49('...and does not write them', 'deny', setDoc(nick(rep49, 'co-49'), Object.assign({}, NICK, stamp('rep49'))));
    await x49('another tenant reads no nicknames', 'deny', getDoc(nick(other49, 'co-49')));
  }
  console.log('  49: ' + s49Pass + ' production-flow checks passed, ' + s49Fail.length + ' failed');
  if (s49Fail.length) {
    throw new Error('49 production flow: ' + s49Fail.length + ' check(s) went the wrong way:\n    ' + s49Fail.join('\n    '));
  }

  // ─── 50. Social Studio — companies/{id}/social_posts + social_settings (2026-10-04) ───
  // Owner + company_admin only. A client creates DRAFTS; only the
  // socialApprovePost callable (admin SDK) approves; a content edit sends a
  // post back to draft; server fields are frozen; 'publishing' is untouchable.
  const s50Fail = []; let s50Pass = 0;
  async function x50(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s50Pass++;
    } catch (e) { s50Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own50   = env.authenticatedContext('co-49',  { companyId: 'co-49' }).firestore();
  const cadm50  = env.authenticatedContext('cadm50', { role: 'company_admin', companyId: 'co-49' }).firestore();
  const rep50   = env.authenticatedContext('rep50',  { role: 'sales_rep', companyId: 'co-49' }).firestore();
  const mgr50   = env.authenticatedContext('mgr50',  { role: 'manager', companyId: 'co-49' }).firestore();
  const view50  = env.authenticatedContext('vw49',   { role: 'viewer', companyId: 'co-49' }).firestore();
  const other50 = env.authenticatedContext('oth49',  { role: 'company_admin', companyId: 'co-other50' }).firestore();
  const sp = (db, id) => doc(db, 'companies/co-49/social_posts/' + id);
  const NEW50 = (extra) => Object.assign({ companyId: 'co-49', createdBy: 'co-49', platform: 'x', kind: 'tip', caption: 'Hi.', hashtags: [], media: [], status: 'draft' }, extra || {});
  await x50('owner reads a post', 'allow', getDoc(sp(own50, 'p49-draft')));
  await x50('company_admin reads a post', 'allow', getDoc(sp(cadm50, 'p49-draft')));
  await x50('sales rep cannot read', 'deny', getDoc(sp(rep50, 'p49-draft')));
  await x50('manager cannot read', 'deny', getDoc(sp(mgr50, 'p49-draft')));
  await x50('viewer cannot read', 'deny', getDoc(sp(view50, 'p49-draft')));
  await x50('another company cannot read', 'deny', getDoc(sp(other50, 'p49-draft')));
  await x50('owner creates a draft', 'allow', setDoc(sp(own50, 'n49a'), NEW50()));
  await x50('create as approved is refused', 'deny', setDoc(sp(own50, 'n49b'), NEW50({ status: 'approved' })));
  await x50('create carrying approvedAt is refused', 'deny', setDoc(sp(own50, 'n49c'), NEW50({ approvedAt: new Date() })));
  await x50('create for another company id is refused', 'deny', setDoc(sp(own50, 'n49d'), NEW50({ companyId: 'co-other50' })));
  await x50('viewer cannot create', 'deny', setDoc(sp(view50, 'n49e'), NEW50({ createdBy: 'vw49' })));
  await x50('draft → approved by a client is refused (approval is server-side)', 'deny', updateDoc(sp(own50, 'p49-draft'), { status: 'approved' }));
  await x50('draft → scheduled by a client is refused', 'deny', updateDoc(sp(own50, 'p49-draft'), { status: 'scheduled' }));
  await x50('edit a draft caption', 'allow', updateDoc(sp(own50, 'p49-draft'), { caption: 'Edited.' }));
  await x50('editing an approved caption without going back to draft is refused', 'deny', updateDoc(sp(own50, 'p49-approved'), { caption: 'Sneaky edit.' }));
  await x50('approved → scheduled with a time (reschedule)', 'allow', updateDoc(sp(own50, 'p49-approved'), { status: 'scheduled', scheduledAt: new Date('2026-11-02T14:00:00Z') }));
  await x50('scheduled: move the time', 'allow', updateDoc(sp(cadm50, 'p49-scheduled'), { scheduledAt: new Date('2026-11-03T14:00:00Z') }));
  await x50('client cannot write the publish claim', 'deny', updateDoc(sp(own50, 'p49-scheduled'), { publish: { attempts: 0, claimId: 'x' } }));
  await x50('client cannot set platformPostId', 'deny', updateDoc(sp(own50, 'p49-scheduled'), { platformPostId: 'fake' }));
  await x50('client cannot touch a publishing post', 'deny', updateDoc(sp(own50, 'p49-publishing'), { status: 'cancelled' }));
  await x50('client cannot delete a publishing post', 'deny', deleteDoc(sp(own50, 'p49-publishing')));
  await x50('ready → posted with a URL (manual queue)', 'allow', updateDoc(sp(own50, 'p49-ready'), { status: 'posted', postUrl: 'https://www.tiktok.com/@nbd/video/1' }));
  await x50('mark posted without a URL is refused', 'deny', updateDoc(sp(own50, 'p49-failed'), { status: 'posted' }));
  await x50('a posted post cannot go back to draft', 'deny', updateDoc(sp(own50, 'p49-posted'), { status: 'draft' }));
  await x50('client cannot set failed', 'deny', updateDoc(sp(own50, 'p49-scheduled'), { status: 'failed' }));
  await x50('failed → draft (edit and re-approve)', 'allow', updateDoc(sp(own50, 'p49-failed'), { status: 'draft', caption: 'Fixed.' }));
  await x50('sales rep cannot write', 'deny', updateDoc(sp(rep50, 'p49-draft'), { caption: 'rep' }));
  await x50('owner writes the switches', 'allow', setDoc(doc(own50, 'companies/co-49/social_settings/config'), { enabled: true, platforms: { facebook: true } }));
  await x50('sales rep cannot flip the switches', 'deny', setDoc(doc(rep50, 'companies/co-49/social_settings/config'), { enabled: false }));
  await x50('nobody reads the media index from a client', 'deny', getDoc(doc(own50, 'social_media/' + 'a'.repeat(32))));
  // ─── 50b. Reel Studio (2026-10-04) — reels / reel_media server-only; reel + AI fields frozen ───
  await x50('owner reads a reel', 'allow', getDoc(doc(own50, 'companies/co-49/reels/r49')));
  await x50('company_admin reads reel media', 'allow', getDoc(doc(cadm50, 'companies/co-49/reel_media/m49')));
  await x50('sales rep cannot read reels', 'deny', getDoc(doc(rep50, 'companies/co-49/reels/r49')));
  await x50('another company cannot read reels', 'deny', getDoc(doc(other50, 'companies/co-49/reels/r49')));
  await x50('owner cannot confirm privacy from the client (server-only)', 'deny', updateDoc(doc(own50, 'companies/co-49/reels/r49'), { 'privacy.status': 'confirmed' }));
  await x50('owner cannot create a reel doc from the client', 'deny', setDoc(doc(own50, 'companies/co-49/reels/n49'), { status: 'rendered', privacy: { status: 'clear' } }));
  await x50('owner cannot mark an upload ready from the client', 'deny', updateDoc(doc(own50, 'companies/co-49/reel_media/m49'), { status: 'ready', workPath: 'x' }));
  await x50('client cannot bump the daily render counter', 'deny', setDoc(doc(own50, 'companies/co-49/reel_usage/2026-10-04'), { renders: 0 }));
  // Review hardening (2026-10-04): UPDATE paths too — cross-tenant, rep, company_admin — and the Reel Studio switch.
  await x50('another company cannot update a reel', 'deny', updateDoc(doc(other50, 'companies/co-49/reels/r49'), { 'privacy.status': 'confirmed' }));
  await x50('company_admin cannot update a reel from the client', 'deny', updateDoc(doc(cadm50, 'companies/co-49/reels/r49'), { status: 'queued' }));
  await x50('sales rep cannot update reel media', 'deny', updateDoc(doc(rep50, 'companies/co-49/reel_media/m49'), { aiGenerated: false }));
  await x50('another company cannot read reel media', 'deny', getDoc(doc(other50, 'companies/co-49/reel_media/m49')));
  await x50('owner turns Reel Studio on (social_settings.reels)', 'allow', setDoc(doc(own50, 'companies/co-49/social_settings/config'), { reels: true }, { merge: true }));
  await x50('sales rep cannot turn Reel Studio on', 'deny', updateDoc(doc(rep50, 'companies/co-49/social_settings/config'), { reels: true }));
  await x50('another company cannot turn Reel Studio on', 'deny', updateDoc(doc(other50, 'companies/co-49/social_settings/config'), { reels: true }));
  await x50('create a post carrying aiGenerated is refused', 'deny', setDoc(sp(own50, 'n49x'), NEW50({ aiGenerated: true })));
  await x50('create a post carrying reelId / video is refused', 'deny', setDoc(sp(own50, 'n49y'), NEW50({ reelId: 'r49', video: { key: 'a'.repeat(32) } })));
  await x50('an AI post cannot be re-kinded into a job showcase', 'deny', updateDoc(sp(own50, 'p49-ai'), { kind: 'job_showcase' }));
  await x50('an AI post cannot drop its aiGenerated tag', 'deny', updateDoc(sp(own50, 'p49-ai'), { aiGenerated: false }));
  await x50('an AI tip draft can still be edited', 'allow', updateDoc(sp(own50, 'p49-ai'), { caption: 'Check your flashing.' }));
  await x50('a reel post cannot swap its video', 'deny', updateDoc(sp(own50, 'p49-reel'), { video: { key: 'b'.repeat(32) } }));
  await x50('a reel post cannot unlink its reel', 'deny', updateDoc(sp(own50, 'p49-reel'), { reelId: 'other' }));
  await x50('a reel draft cannot be approved from the client', 'deny', updateDoc(sp(own50, 'p49-reel'), { status: 'scheduled', scheduledAt: new Date('2026-11-04T14:00:00Z') }));
  // Blog shares (2026-11-09): blogUrl is server-set (socialPlanWeeks) and frozen, so a client cannot re-point a share or forge one to block a post's share.
  await x50('create a post carrying blogUrl is refused', 'deny', setDoc(sp(own50, 'n49z'), NEW50({ kind: 'blog_post', blogUrl: 'https://nobigdealwithjoedeal.com/blog/other' })));
  await x50('a blog share cannot change its blogUrl', 'deny', updateDoc(sp(own50, 'p49-blog'), { blogUrl: 'https://nobigdealwithjoedeal.com/blog/other' }));
  await x50('a draft cannot gain a blogUrl', 'deny', updateDoc(sp(own50, 'p49-draft'), { blogUrl: 'https://nobigdealwithjoedeal.com/blog/other' }));
  await x50('a blog share draft caption can still be edited', 'allow', updateDoc(sp(own50, 'p49-blog'), { caption: 'New on the blog. Read it here: https://nobigdealwithjoedeal.com/blog/ice-dams' }));
  console.log('  50: ' + s50Pass + ' social studio checks passed, ' + s50Fail.length + ' failed');
  if (s50Fail.length) {
    throw new Error('50 social studio: ' + s50Fail.length + ' check(s) went the wrong way:\n    ' + s50Fail.join('\n    '));
  }

  // 58. Flat-collection lead binding (2026-10-05 security review). /photos,
  // /invoices and /notes name their lead by a client-written leadId FIELD.
  // CREATE: a named lead must be one the writer owns or reaches as company
  // staff (an unattached photo / lead-less invoice still saves). UPDATE:
  // leadId is frozen (a row with none may be attached once), notes freeze
  // userId too, and no client can make a photo source:'homeowner' (the portal
  // re-signs those paths). Existing rows that do not move keep updating.
  const s58Fail = [];
  let s58Pass = 0;
  async function x58(label, want, promise) {
    try { if (want === 'allow') await assertSucceeds(promise); else await assertFails(promise); s58Pass++; }
    catch (_) { s58Fail.push(label + ' (wanted ' + want + ')'); }
  }
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'photos/p54-own'), { userId: 'alice', companyId: 'co-a', leadId: 'leadA2', url: 'p/1.jpg' });
    await setDoc(doc(db, 'photos/p54-loose'), { userId: 'alice', companyId: 'co-a', leadId: null, url: 'p/2.jpg' });
    await setDoc(doc(db, 'photos/p54-loose2'), { userId: 'alice', companyId: 'co-a', url: 'p/3.jpg' });
    // A real homeowner upload (server-written) on alice's lead.
    await setDoc(doc(db, 'photos/p54-ho'), { userId: 'alice', companyId: 'co-a', leadId: 'leadA2', source: 'homeowner', path: 'homeowner-uploads/alice/leadA2/1.jpg' });
    await setDoc(doc(db, 'notes/n54'), { userId: 'alice', leadId: 'leadA2', text: 'n' });
    await setDoc(doc(db, 'invoices/i54'), { createdBy: 'alice', companyId: 'co-a', leadId: 'leadA2', total: 100, status: 'sent' });
    await setDoc(doc(db, 'invoices/i54-loose'), { createdBy: 'alice', companyId: 'co-a', leadId: null, total: 100, status: 'sent' });
  });
  const ph54 = (u, extra) => Object.assign({ userId: u, companyId: 'co-a', url: 'p/x.jpg' }, extra || {});
  // /photos CREATE
  await x58('photo on own lead', 'allow', setDoc(doc(alice, 'photos/c54-own'), ph54('alice', { leadId: 'leadA2' })));
  await x58('photo on own legacy lead (no companyId)', 'allow', setDoc(doc(alice, 'photos/c54-legacy'), ph54('alice', { leadId: 'leadA' })));
  await x58('unattached photo (no leadId)', 'allow', setDoc(doc(alice, 'photos/c54-none'), ph54('alice')));
  await x58('unattached photo (leadId null)', 'allow', setDoc(doc(alice, 'photos/c54-null'), ph54('alice', { leadId: null })));
  await x58('manager photo on a teammate lead in the tenant', 'allow', setDoc(doc(mgrA, 'photos/c54-mgr'), ph54('mia', { leadId: 'leadA2' })));
  await x58('photo on ANOTHER tenant\'s lead', 'deny', setDoc(doc(alice, 'photos/c54-xt'), ph54('alice', { leadId: 'leadB' })));
  await x58('other-tenant manager photo on leadA2', 'deny', setDoc(doc(mgrB, 'photos/c54-mgrB'), { userId: 'mob', companyId: 'co-b', url: 'p/x.jpg', leadId: 'leadA2' }));
  await x58('sales_rep photo on a TEAMMATE\'s lead', 'deny', setDoc(doc(alice, 'photos/c54-mate'), ph54('alice', { leadId: 'leadCar2' })));
  await x58('photo on a lead that does not exist', 'deny', setDoc(doc(alice, 'photos/c54-ghost'), ph54('alice', { leadId: 'no-such-lead-54' })));
  await x58('client-written source:homeowner', 'deny', setDoc(doc(alice, 'photos/c54-ho'), ph54('alice', { leadId: 'leadA2', source: 'homeowner', path: 'documents/bob/leadB/x.html' })));
  // /photos UPDATE
  await x58('photo caption edit', 'allow', updateDoc(doc(alice, 'photos/p54-own'), { caption: 'x' }));
  await x58('photo moved to another lead', 'deny', updateDoc(doc(alice, 'photos/p54-own'), { leadId: 'leadA' }));
  await x58('photo moved to another tenant\'s lead', 'deny', updateDoc(doc(alice, 'photos/p54-own'), { leadId: 'leadB' }));
  await x58('own photo flipped to source:homeowner', 'deny', updateDoc(doc(alice, 'photos/p54-own'), { source: 'homeowner', path: 'documents/bob/leadB/x.html' }));
  await x58('real homeowner photo: share toggle still works', 'allow', updateDoc(doc(alice, 'photos/p54-ho'), { sharedWithHomeowner: true }));
  await x58('unattached photo attached to own lead', 'allow', updateDoc(doc(alice, 'photos/p54-loose'), { leadId: 'leadA2' }));
  await x58('unattached photo attached to another tenant\'s lead', 'deny', updateDoc(doc(alice, 'photos/p54-loose2'), { leadId: 'leadB' }));
  // /notes UPDATE
  await x58('note text edit', 'allow', updateDoc(doc(alice, 'notes/n54'), { text: 'edited' }));
  await x58('note moved to another tenant\'s lead', 'deny', updateDoc(doc(alice, 'notes/n54'), { leadId: 'leadB' }));
  await x58('note re-authored', 'deny', updateDoc(doc(alice, 'notes/n54'), { userId: 'bob' }));
  // /invoices CREATE
  const inv54 = (u, extra) => Object.assign({ createdBy: u, companyId: 'co-a', total: 100, status: 'draft' }, extra || {});
  await x58('invoice on own lead', 'allow', setDoc(doc(alice, 'invoices/c54-own'), inv54('alice', { leadId: 'leadA2' })));
  await x58('invoice with no lead (leadId null)', 'allow', setDoc(doc(alice, 'invoices/c54-null'), inv54('alice', { leadId: null })));
  await x58('manager invoice on a teammate lead in the tenant', 'allow', setDoc(doc(mgrA, 'invoices/c54-mgr'), inv54('mia', { leadId: 'leadA2' })));
  await x58('invoice on ANOTHER tenant\'s lead', 'deny', setDoc(doc(alice, 'invoices/c54-xt'), inv54('alice', { leadId: 'leadB' })));
  await x58('invoice on a lead that does not exist', 'deny', setDoc(doc(alice, 'invoices/c54-ghost'), inv54('alice', { leadId: 'no-such-lead-54' })));
  // /invoices UPDATE
  await x58('invoice money update (leadId unchanged)', 'allow', updateDoc(doc(alice, 'invoices/i54'), { status: 'paid', amountPaid: 100, payments: [{ amount: 100, at: new Date(), method: 'cash', recordedBy: 'alice' }] }));
  await x58('invoice moved to another tenant\'s lead', 'deny', updateDoc(doc(alice, 'invoices/i54'), { leadId: 'leadB' }));
  await x58('lead-less invoice attached to own lead', 'allow', updateDoc(doc(alice, 'invoices/i54-loose'), { leadId: 'leadA2' }));
  console.log('  58: ' + s58Pass + ' flat-collection lead-binding checks passed, ' + s58Fail.length + ' failed');
  if (s58Fail.length) {
    throw new Error('58 flat-collection lead binding: ' + s58Fail.length + ' check(s) went the wrong way:\n    ' + s58Fail.join('\n    '));
  }

  // 52. Server-side plan lead cap (2026-10-04, tenant-ready). Every client
  // lead create names its `meter`; subscriptions/{companyId}.leadCap (written
  // by functions/lead-cap.js) blocks metered creates at the plan cap, except
  // imports / samples still inside their one-time allowance; a cancelled
  // plan's readOnlyUntil blocks everything; NBD's company is exempt. Each
  // company's block touches only that company (cross-tenant control).
  const s52Fail = [];
  let s52Pass = 0;
  async function x52(label, want, promise) {
    try { if (want === 'allow') await assertSucceeds(promise); else await assertFails(promise); s52Pass++; }
    catch (_) { s52Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
  const future52 = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  const past52 = new Date(Date.now() - 24 * 3600 * 1000);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'subscriptions/co-cap'), { plan: 'free', status: 'none', leadCap: { plan: 'free', blockedUntil: future52 }, importAllowanceUsed: 3, sampleAllowanceUsed: 20 });
    await setDoc(doc(db, 'subscriptions/co-capfull'), { plan: 'free', leadCap: { plan: 'free', blockedUntil: future52 }, importAllowanceUsed: 1000 });
    await setDoc(doc(db, 'subscriptions/co-upg'), { plan: 'growth', leadCap: { plan: 'free', blockedUntil: future52 } });
    await setDoc(doc(db, 'subscriptions/co-newmonth'), { plan: 'free', leadCap: { plan: 'free', blockedUntil: past52 } });
    await setDoc(doc(db, 'subscriptions/co-ro'), { plan: 'free', status: 'cancelled', readOnlyUntil: future52 });
    await setDoc(doc(db, 'subscriptions/co-open'), { plan: 'free', usage: { leads: 2 } });
  });
  const rep52 = (cid) => env.authenticatedContext('rep52-' + cid, { role: 'sales_rep', companyId: cid }).firestore();
  const L52 = (cid, extra) => Object.assign({ userId: 'rep52-' + cid, companyId: cid, firstName: 'ZZ_QA', lastName: 'Cap' }, extra || {});
  let n52 = 0;
  const create52 = (cid, extra) => setDoc(doc(rep52(cid), 'leads/cap52-' + (++n52)), L52(cid, extra));
  await x52('a client lead with NO meter is refused', 'deny', create52('co-open'));
  await x52('an unknown meter is refused', 'deny', create52('co-open', { meter: 'free-pass' }));
  await x52('meter manual under the cap is allowed', 'allow', create52('co-open', { meter: 'manual' }));
  await x52('a company with no subscription doc yet is allowed', 'allow', create52('co-nosub', { meter: 'manual' }));
  await x52('at the cap: a manual lead is refused', 'deny', create52('co-cap', { meter: 'manual' }));
  await x52('at the cap: an import inside the allowance is allowed', 'allow', create52('co-cap', { meter: 'import' }));
  await x52('at the cap: a sample past its allowance is refused', 'deny', create52('co-cap', { meter: 'sample' }));
  await x52('at the cap with the import allowance used up: import refused', 'deny', create52('co-capfull', { meter: 'import' }));
  await x52('upgraded since the block (plan changed): allowed', 'allow', create52('co-upg', { meter: 'manual' }));
  await x52('a new month (blockedUntil passed): allowed', 'allow', create52('co-newmonth', { meter: 'manual' }));
  await x52('read-only grace: a manual lead is refused', 'deny', create52('co-ro', { meter: 'manual' }));
  await x52('read-only grace: even an import is refused', 'deny', create52('co-ro', { meter: 'import' }));
  // Cross-tenant: co-cap's block never reaches co-open, and a rep cannot
  // borrow another company's open allowance (companyId is pinned to the claim).
  await x52('cross-tenant: another company is unaffected by co-cap\'s block', 'allow', create52('co-open', { meter: 'manual' }));
  await x52('cross-tenant: a co-cap rep cannot file the lead under co-open', 'deny',
    setDoc(doc(rep52('co-cap'), 'leads/cap52-x'), Object.assign(L52('co-cap', { meter: 'manual' }), { companyId: 'co-open' })));
  // NBD control: NBD's own company is never metered — a lead without a meter
  // (an old cached page) still saves, exactly as before.
  const nbd52 = env.authenticatedContext(NBD_UID, { companyId: NBD_UID, owner: true }).firestore();
  await x52('NBD (control): a lead with no meter still saves', 'allow',
    setDoc(doc(nbd52, 'leads/cap52-nbd'), { userId: NBD_UID, companyId: NBD_UID, firstName: 'ZZ_QA' }));
  // Clients can never write the meter state themselves.
  await x52('a company owner cannot clear their own leadCap', 'deny',
    setDoc(doc(env.authenticatedContext('co-cap', { companyId: 'co-cap' }).firestore(), 'subscriptions/co-cap'), { leadCap: null }, { merge: true }));
  console.log('  52: ' + s52Pass + ' plan lead-cap checks passed, ' + s52Fail.length + ' failed');
  if (s52Fail.length) {
    throw new Error('52 plan lead cap: ' + s52Fail.length + ' check(s) went the wrong way:\n    ' + s52Fail.join('\n    '));
  }

  // 53. documents.htmlPath confinement (2026-10-05 security review). Remote
  // signing serves the htmlPath object to a no-login signer and overwrites
  // it with the executed record, so a client must not be able to aim it at
  // another tenant's object (or any object). A NEW or CHANGED htmlPath must
  // be documents/<auth uid>/<leadId>/<file>.html; an UNCHANGED one passes
  // (existing rows, whoever generated them, keep updating). CREATE and UPDATE.
  const s53Fail = [];
  let s53Pass = 0;
  async function x53(label, want, promise) {
    try { if (want === 'allow') await assertSucceeds(promise); else await assertFails(promise); s53Pass++; }
    catch (_) { s53Fail.push(label + ' (wanted ' + want + ')'); }
  }
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // An existing row generated by a teammate (uid segment != the owner),
    // and a legacy row whose path shape predates nothing we know of.
    await setDoc(doc(db, 'leads/leadA2/documents/d53-team'), { type: 'contract', status: 'draft', htmlPath: 'documents/mia/leadA2/d-1.html', userId: 'mia' });
    await setDoc(doc(db, 'leads/leadA2/documents/d53-odd'), { type: 'contract', status: 'draft', htmlPath: 'legacy/odd-shape.html', userId: 'alice' });
    await setDoc(doc(db, 'leads/leadA2/documents/d53-own'), { type: 'contract', status: 'draft', htmlPath: 'documents/alice/leadA2/d-2.html', userId: 'alice' });
  });
  const d53 = (ctx, id) => doc(ctx, 'leads/leadA2/documents/' + id);
  const row53 = (p) => ({ type: 'contract', typeName: 'Contract', status: 'draft', htmlPath: p, userId: 'alice' });
  // CREATE
  await x53('owner creates with own documents/<uid>/<lead>/ path', 'allow', setDoc(d53(alice, 'c53-ok'), row53('documents/alice/leadA2/d-9.html')));
  await x53('manager creates with own uid path (teammate generator)', 'allow', setDoc(d53(mgrA, 'c53-mgr'), Object.assign(row53('documents/mia/leadA2/d-9.html'), { userId: 'mia' })));
  await x53('create with htmlPath null (upload failed) still allowed', 'allow', setDoc(d53(alice, 'c53-null'), row53(null)));
  await x53('create without htmlPath (uploaded PDF row) still allowed', 'allow', setDoc(d53(alice, 'c53-none'), { name: 'x.pdf', url: 'https://x/y.pdf' }));
  await x53('create naming another tenant\'s object is refused', 'deny', setDoc(d53(alice, 'c53-xt'), row53('documents/bob/leadB/d-1.html')));
  await x53('create naming another lead is refused', 'deny', setDoc(d53(alice, 'c53-lead'), row53('documents/alice/leadOther/d-1.html')));
  await x53('create naming a teammate\'s uid is refused', 'deny', setDoc(d53(alice, 'c53-mate'), row53('documents/mia/leadA2/d-1.html')));
  await x53('create naming a deal room page is refused', 'deny', setDoc(d53(alice, 'c53-deal'), row53('deal_rooms/alice/x.html')));
  await x53('create with a nested path is refused', 'deny', setDoc(d53(alice, 'c53-nest'), row53('documents/alice/leadA2/a/b.html')));
  await x53('create with a non-html object is refused', 'deny', setDoc(d53(alice, 'c53-pdf'), row53('documents/alice/leadA2/d-1.pdf')));
  await x53('create with a non-string htmlPath is refused', 'deny', setDoc(d53(alice, 'c53-num'), row53(42)));
  // UPDATE
  await x53('update that leaves a teammate\'s htmlPath unchanged is allowed', 'allow', updateDoc(d53(alice, 'd53-team'), { status: 'sent' }));
  await x53('update that leaves an odd legacy htmlPath unchanged is allowed', 'allow', updateDoc(d53(alice, 'd53-odd'), { sharedWithHomeowner: true }));
  await x53('update re-pointing htmlPath to another tenant is refused', 'deny', updateDoc(d53(alice, 'd53-own'), { htmlPath: 'documents/bob/leadB/d-1.html' }));
  await x53('update re-pointing htmlPath to a photo is refused', 'deny', updateDoc(d53(mgrA, 'd53-team'), { htmlPath: 'photos/bob/leadB/1.jpg' }));
  await x53('update re-pointing htmlPath to the writer\'s own upload for this lead is allowed', 'allow', updateDoc(d53(alice, 'd53-own'), { htmlPath: 'documents/alice/leadA2/d-3.html' }));
  console.log('  53: ' + s53Pass + ' documents.htmlPath checks passed, ' + s53Fail.length + ' failed');
  if (s53Fail.length) {
    throw new Error('53 documents.htmlPath: ' + s53Fail.length + ' check(s) went the wrong way:\n    ' + s53Fail.join('\n    '));
  }

  // ─── 54. deal_rooms.leadId names only the writer's own / company's lead (2026-10-05) ───
  // An accepted deal writes to its lead (cancelBy, install date, tier, job
  // stage), so a deal must never point at another tenant's lead. CREATE and
  // UPDATE (re-pointing leadId) both checked.
  const s54Fail = []; let s54Pass = 0;
  async function x54(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s54Pass++;
    } catch (e) { s54Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const a54 = env.authenticatedContext('a54', { role: 'sales_rep', companyId: 'co-a54' }).firestore();
  const t54 = env.authenticatedContext('t54', { role: 'sales_rep', companyId: 'co-a54' }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'leads/lead54-own'), { userId: 'a54', companyId: 'co-a54', name: 'own' });
    await setDoc(doc(d, 'leads/lead54-mate'), { userId: 't54', companyId: 'co-a54', name: 'teammate' });
    await setDoc(doc(d, 'leads/lead54-victim'), { userId: 'v54', companyId: 'co-v54', name: 'victim' });
    await setDoc(doc(d, 'leads/lead54-legacy'), { userId: 'v54', name: 'victim, no companyId' });
    await setDoc(doc(d, 'deal_rooms/d54-open'), { userId: 'a54', leadId: 'lead54-own', status: 'sent', notes: '' });
  });
  await x54('create: deal on own lead', 'allow', setDoc(doc(a54, 'deal_rooms/d54-1'), { userId: 'a54', leadId: 'lead54-own', status: 'draft' }));
  await x54('create: deal on a teammate\'s lead (same company)', 'allow', setDoc(doc(a54, 'deal_rooms/d54-2'), { userId: 'a54', leadId: 'lead54-mate', status: 'draft' }));
  await x54('create: deal with no lead', 'allow', setDoc(doc(a54, 'deal_rooms/d54-3'), { userId: 'a54', leadId: null, status: 'draft' }));
  await x54('create: deal naming a lead id with no doc', 'allow', setDoc(doc(a54, 'deal_rooms/d54-4'), { userId: 'a54', leadId: 'lead54-none', status: 'draft' }));
  await x54('create: deal on another tenant\'s lead', 'deny', setDoc(doc(a54, 'deal_rooms/d54-5'), { userId: 'a54', leadId: 'lead54-victim', status: 'draft' }));
  await x54('create: deal on another tenant\'s legacy lead (no companyId)', 'deny', setDoc(doc(a54, 'deal_rooms/d54-6'), { userId: 'a54', leadId: 'lead54-legacy', status: 'draft' }));
  await x54('create: spoofed deal companyId does not help', 'deny', setDoc(doc(a54, 'deal_rooms/d54-7'), { userId: 'a54', companyId: 'co-v54', leadId: 'lead54-victim', status: 'draft' }));
  await x54('create: a leadId with a slash', 'deny', setDoc(doc(a54, 'deal_rooms/d54-8'), { userId: 'a54', leadId: 'a/b', status: 'draft' }));
  await x54('update: edit an open deal, lead unchanged', 'allow', updateDoc(doc(a54, 'deal_rooms/d54-open'), { notes: 'x' }));
  await x54('update: full re-sync, same lead', 'allow', setDoc(doc(a54, 'deal_rooms/d54-open'), { userId: 'a54', leadId: 'lead54-own', status: 'viewed', notes: 'y' }));
  await x54('update: re-point leadId at another tenant\'s lead', 'deny', updateDoc(doc(a54, 'deal_rooms/d54-open'), { leadId: 'lead54-victim' }));
  await x54('update: re-point leadId at a teammate\'s lead', 'allow', updateDoc(doc(a54, 'deal_rooms/d54-open'), { leadId: 'lead54-mate' }));
  await x54('teammate reads nothing new (owner-only read stands)', 'deny', getDoc(doc(t54, 'deal_rooms/d54-open')));
  console.log('  54: ' + s54Pass + ' deal leadId checks passed, ' + s54Fail.length + ' failed');
  if (s54Fail.length) {
    throw new Error('54 deal leadId: ' + s54Fail.length + ' check(s) went the wrong way:\n    ' + s54Fail.join('\n    '));
  }

  // 55. sms_dnc — a company's internal Do Not Text list (2026-10-05). Server
  //     only (manageSmsCompliance + incomingSMS); enforced in sms-optout.js
  //     isOptedOut. No client may read it, or write it as CREATE (plant a
  //     number on a list) or UPDATE / DELETE (take one off — then text someone
  //     who asked not to be texted), not even the company's own admin.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sms_dnc/co-a__8595550134'), { companyId: 'co-a', key: '8595550134', source: 'manual', addedAt: 1 });
  });
  await assertFails(getDoc(doc(alice,   'sms_dnc/co-a__8595550134')));
  await assertFails(getDoc(doc(coAdmin, 'sms_dnc/co-a__8595550134')));
  await assertFails(getDocs(query(collection(coAdmin, 'sms_dnc'), where('companyId', '==', 'co-a'))));
  await assertFails(setDoc(doc(alice,   'sms_dnc/co-a__5135550123'), { companyId: 'co-a', key: '5135550123', source: 'manual', addedAt: 1 }));
  await assertFails(setDoc(doc(coAdmin, 'sms_dnc/co-b__5135550123'), { companyId: 'co-b', key: '5135550123', source: 'manual', addedAt: 1 }));
  await assertFails(updateDoc(doc(coAdmin, 'sms_dnc/co-a__8595550134'), { source: 'manual' }));
  await assertFails(updateDoc(doc(alice,   'sms_dnc/co-a__8595550134'), { companyId: 'co-z' }));
  await assertFails(deleteDoc(doc(coAdmin, 'sms_dnc/co-a__8595550134')));
  console.log('  55: sms_dnc client read / create / update / delete all denied');

  // 56. sms_settings — the per-company texting master switch (2026-10-05).
  //     Server only. A client CREATE (registered: true on a company that has
  //     no registration) or UPDATE (switch it back on) must both fail, even
  //     for the company's own admin.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'sms_settings/co-a'), { enabled: false });
  });
  await assertFails(getDoc(doc(coAdmin, 'sms_settings/co-a')));
  await assertFails(setDoc(doc(coAdmin, 'sms_settings/co-b'), { registered: true, enabled: true }));
  await assertFails(setDoc(doc(solo,    'sms_settings/solo1'), { registered: true }));
  await assertFails(updateDoc(doc(coAdmin, 'sms_settings/co-a'), { enabled: true }));
  await assertFails(updateDoc(doc(coAdmin, 'sms_settings/co-a'), { registered: true }));
  await assertFails(deleteDoc(doc(coAdmin, 'sms_settings/co-a')));
  console.log('  56: sms_settings client read / create / update / delete all denied');

  // 56b. text_senders / text_sender_audit — a company's own texting sender
  //      (its EIN, its Twilio subaccount and number) and the admin step log
  //      (2026-12-12). Server only (textSender). A client write could point a
  //      company's texts at another number or skip the review; a read would
  //      show the EIN. Denied for everyone, the company's own admin included.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'text_senders/co-a'), { companyId: 'co-a', application: { ein: '123456789' } });
    await setDoc(doc(ctx.firestore(), 'text_sender_audit/a1'), { companyId: 'co-a', action: 'approve' });
  });
  await assertFails(getDoc(doc(coAdmin, 'text_senders/co-a')));
  await assertFails(getDoc(doc(alice,   'text_senders/co-a')));
  await assertFails(setDoc(doc(coAdmin, 'text_senders/co-b'), { companyId: 'co-b', approvedAtMs: 1 }));
  await assertFails(updateDoc(doc(coAdmin, 'text_senders/co-a'), { approvedAtMs: 1, fromE164: '+18595550100' }));
  await assertFails(deleteDoc(doc(coAdmin, 'text_senders/co-a')));
  await assertFails(getDoc(doc(coAdmin, 'text_sender_audit/a1')));
  await assertFails(setDoc(doc(coAdmin, 'text_sender_audit/a2'), { companyId: 'co-a', action: 'approve' }));
  // text_sender_fees: the fees billed back to each company, one row each.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'text_sender_fees/co-a__brand__setup'), { companyId: 'co-a', amountCents: 4600, status: 'billed' });
  });
  await assertFails(getDoc(doc(coAdmin, 'text_sender_fees/co-a__brand__setup')));
  await assertFails(deleteDoc(doc(coAdmin, 'text_sender_fees/co-a__brand__setup')));
  await assertFails(setDoc(doc(coAdmin, 'text_sender_fees/co-a__number__2027-01'), { companyId: 'co-a', amountCents: 0, status: 'billed' }));
  console.log('  56b: text_senders, text_sender_audit and text_sender_fees client read / write all denied');

  // 57. ai_drafts status moves (review R2-3-3, 2026-10-06). onAiDraftApproved
  //     texts the homeowner on → approved, so a rep may set 'approved' ONLY
  //     from 'pending' — never from sent / failed / approved / dismissed (a
  //     stale tab re-approving a sent draft texted them twice). A failed draft
  //     may go back to 'pending' (the panel's "edit and try again") or be
  //     dismissed; nothing else moves it. Every transition below.
  const s57Fail = []; let s57Pass = 0;
  async function x57(label, want, promise) {
    try { if (want === 'allow') await assertSucceeds(promise); else await assertFails(promise); s57Pass++; }
    catch (_) { s57Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const STATUSES57 = ['pending', 'approved', 'sent', 'failed', 'dismissed', 'send_uncertain'];
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'leads/lead57'), { userId: 'alice', companyId: 'co-a', name: 'Sam' });
    await setDoc(doc(d, 'leads/lead57v'), { userId: 'vic', companyId: 'co-v', name: 'Vee' });
    for (const from of STATUSES57) {
      for (const to of STATUSES57) {
        await setDoc(doc(d, 'leads/lead57/ai_drafts/' + from + '-' + to), { userId: 'alice', leadId: 'lead57', status: from, draftText: 'Thanks Sam' });
      }
    }
    await setDoc(doc(d, 'leads/lead57/ai_drafts/bob-pending'), { userId: 'alice', leadId: 'lead57', status: 'pending', draftText: 'x' });
    await setDoc(doc(d, 'leads/lead57v/ai_drafts/vic-pending'), { userId: 'vic', leadId: 'lead57v', status: 'pending', draftText: 'x' });
    await setDoc(doc(d, 'leads/lead57/ai_drafts/edit-pending'), { userId: 'alice', leadId: 'lead57', status: 'pending', draftText: 'x' });
    await setDoc(doc(d, 'leads/lead57/ai_drafts/nostatus'), { userId: 'alice', leadId: 'lead57', draftText: 'x' });
  });
  // send_uncertain (R6-3-3, 2026-10-07): Twilio may have taken it. Only the rep
  // re-queues it (→ pending) or dismisses it; it is never approved directly.
  const ALLOWED57 = { 'pending-approved': 1, 'pending-dismissed': 1, 'failed-pending': 1, 'failed-dismissed': 1,
    'send_uncertain-pending': 1, 'send_uncertain-dismissed': 1 };
  for (const from of STATUSES57) {
    for (const to of STATUSES57) {
      const key = from + '-' + to;
      const patch = to === 'approved'
        ? { status: 'approved', draftText: 'Thanks Sam!', editedByRep: true, approvedBy: 'alice', approvedAt: 1 }
        : (to === 'dismissed' ? { status: 'dismissed', dismissedAt: 1 } : { status: to });
      await x57(from + ' → ' + to, ALLOWED57[key] ? 'allow' : 'deny', updateDoc(doc(alice, 'leads/lead57/ai_drafts/' + key), patch));
    }
  }
  await x57('pending → approved by another tenant\'s rep', 'deny', updateDoc(doc(bob, 'leads/lead57/ai_drafts/bob-pending'), { status: 'approved' }));
  await x57('pending → approved by a viewer on their own lead', 'deny', updateDoc(doc(viewer, 'leads/lead57v/ai_drafts/vic-pending'), { status: 'approved' }));
  await x57('an edit that keeps status pending (no transition) is refused', 'deny', updateDoc(doc(alice, 'leads/lead57/ai_drafts/edit-pending'), { draftText: 'y' }));
  await x57('a draft with no status cannot be approved', 'deny', updateDoc(doc(alice, 'leads/lead57/ai_drafts/nostatus'), { status: 'approved' }));
  await x57('pending → approved may not smuggle a server field (twilioSid)', 'deny', updateDoc(doc(alice, 'leads/lead57/ai_drafts/edit-pending'), { status: 'approved', twilioSid: 'SM1' }));
  console.log('  57: ' + s57Pass + ' ai_drafts status-move checks passed, ' + s57Fail.length + ' failed');
  if (s57Fail.length) {
    throw new Error('57 ai_drafts status moves: ' + s57Fail.length + ' check(s) went the wrong way:\n    ' + s57Fail.join('\n    '));
  }

  // ─── 59. invoices.leadId + referrals stay inside the writer's company (2026-10-06, R3-5/R3-6) ───
  // payment-timeline.js writes a "Payment received" note onto an invoice's
  // lead, and onReferralLeadWrite trusts a referral doc's companyId / code /
  // referrerLeadId. So an invoice may only name a lead of the writer's own
  // company, and a referral doc is pinned to the writer's company and lead.
  // CREATE and UPDATE both checked.
  const s59Fail = []; let s59Pass = 0;
  async function x59(label, want, promise) {
    try {
      if (want === 'deny') await assertFails(promise); else await assertSucceeds(promise);
      s59Pass++;
    } catch (e) { s59Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const a58 = env.authenticatedContext('a58', { role: 'sales_rep', companyId: 'co-a58' }).firestore();
  const t58 = env.authenticatedContext('t58', { role: 'sales_rep', companyId: 'co-a58' }).firestore();
  const b58 = env.authenticatedContext('b58', { role: 'sales_rep', companyId: 'co-b58' }).firestore();
  const s58 = env.authenticatedContext('s58', {}).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'leads/lead58-own'), { userId: 'a58', companyId: 'co-a58', name: 'own' });
    await setDoc(doc(d, 'leads/lead58-mate'), { userId: 't58', companyId: 'co-a58', name: 'teammate' });
    await setDoc(doc(d, 'leads/lead58-victim'), { userId: 'b58', companyId: 'co-b58', name: 'victim' });
    await setDoc(doc(d, 'leads/lead58-solo'), { userId: 's58', name: 'solo legacy' });
    await setDoc(doc(d, 'invoices/inv58'), { createdBy: 'a58', companyId: 'co-a58', leadId: 'lead58-own', jobId: 'job1', createdAt: 1, total: 100, status: 'sent' });
    await setDoc(doc(d, 'invoices/inv58-b'), { createdBy: 'a58', companyId: 'co-a58', leadId: 'lead58-own', jobId: 'job1', createdAt: 1, total: 100, status: 'sent' });
    await setDoc(doc(d, 'referrals/ref58'), { userId: 'a58', companyId: 'co-a58', code: 'OWNN-1111', referrerLeadId: 'lead58-own', status: 'active', rewardsPaid: 0 });
  });
  const inv58 = (lead) => ({ createdBy: 'a58', companyId: 'co-a58', leadId: lead, createdAt: 2, total: 100, status: 'sent' });
  // invoices — CREATE
  await x59('invoice create: own lead', 'allow', setDoc(doc(a58, 'invoices/i58-1'), inv58('lead58-own')));
  // A sales_rep cannot reach a teammate's lead (leadReachable, #2220 — reps
  // are deliberately not company pipeline readers; a manager can, see §58).
  await x59('invoice create: a sales rep on a teammate\'s lead', 'deny', setDoc(doc(a58, 'invoices/i58-2'), inv58('lead58-mate')));
  await x59('invoice create: no lead', 'allow', setDoc(doc(a58, 'invoices/i58-3'), { createdBy: 'a58', companyId: 'co-a58', createdAt: 2, total: 1 }));
  await x59('invoice create: another company\'s lead', 'deny', setDoc(doc(a58, 'invoices/i58-4'), inv58('lead58-victim')));
  await x59('invoice create: a leadId with a slash', 'deny', setDoc(doc(a58, 'invoices/i58-5'), inv58('a/b')));
  await x59('invoice create: solo owner on own legacy lead', 'allow', setDoc(doc(s58, 'invoices/i58-6'), { createdBy: 's58', companyId: 's58', leadId: 'lead58-solo', createdAt: 2, total: 1 }));
  // invoices — UPDATE
  await x59('invoice update: money fields, lead unchanged', 'allow', updateDoc(doc(a58, 'invoices/inv58'), { status: 'paid', balanceDue: 0, amountPaid: 100, payments: [{ amount: 100, at: new Date(), method: 'check', recordedBy: 'a58' }] }));
  await x59('invoice update: "paid" with nothing paid (2026-10-20: refused)', 'deny', updateDoc(doc(a58, 'invoices/inv58-b'), { status: 'paid', balanceDue: 0 }));
  await x59('invoice update: re-point leadId at another company\'s lead', 'deny', updateDoc(doc(a58, 'invoices/inv58'), { leadId: 'lead58-victim' }));
  await x59('invoice update: re-point leadId at a teammate\'s lead (frozen)', 'deny', updateDoc(doc(a58, 'invoices/inv58'), { leadId: 'lead58-mate' }));
  await x59('invoice update: change jobId (frozen)', 'deny', updateDoc(doc(a58, 'invoices/inv58'), { jobId: 'job2' }));
  // referrals — CREATE
  const ref58 = (o) => Object.assign({ userId: 'a58', companyId: 'co-a58', code: 'OWNN-2222', referrerLeadId: 'lead58-own', status: 'active', referredLeads: [], rewardsPaid: 0 }, o || {});
  await x59('referral create: own company, own lead', 'allow', setDoc(doc(a58, 'referrals/r58-1'), ref58()));
  await x59('referral create: a teammate\'s lead', 'allow', setDoc(doc(a58, 'referrals/r58-2'), ref58({ referrerLeadId: 'lead58-mate' })));
  await x59('referral create: stamped with another company\'s companyId', 'deny', setDoc(doc(b58, 'referrals/000r58forged'), ref58({ userId: 'b58', companyId: 'co-a58', referrerLeadId: 'lead58-victim' })));
  await x59('referral create: own companyId, another company\'s lead', 'deny', setDoc(doc(a58, 'referrals/r58-3'), ref58({ referrerLeadId: 'lead58-victim' })));
  await x59('referral create: a lead that does not exist', 'deny', setDoc(doc(a58, 'referrals/r58-4'), ref58({ referrerLeadId: 'lead58-nope' })));
  await x59('referral create: no companyId', 'deny', setDoc(doc(a58, 'referrals/r58-5'), ref58({ companyId: null })));
  await x59('referral create: for someone else', 'deny', setDoc(doc(a58, 'referrals/r58-6'), ref58({ userId: 't58' })));
  await x59('referral create: a solo owner keyed on their uid', 'allow', setDoc(doc(s58, 'referrals/r58-7'), ref58({ userId: 's58', companyId: 's58', referrerLeadId: 'lead58-solo' })));
  // referrals — UPDATE
  await x59('referral update: ledger fields', 'allow', updateDoc(doc(a58, 'referrals/ref58'), { rewardsPaid: 100, rewardsOwedTotal: 0 }));
  await x59('referral update: change companyId', 'deny', updateDoc(doc(a58, 'referrals/ref58'), { companyId: 'co-b58' }));
  await x59('referral update: change code', 'deny', updateDoc(doc(a58, 'referrals/ref58'), { code: 'ALIC-7K2Q' }));
  await x59('referral update: change referrerLeadId', 'deny', updateDoc(doc(a58, 'referrals/ref58'), { referrerLeadId: 'lead58-mate' }));
  await x59('referral update: hand to another user', 'deny', updateDoc(doc(a58, 'referrals/ref58'), { userId: 't58' }));
  console.log('  59: ' + s59Pass + ' invoice/referral tenant checks passed, ' + s59Fail.length + ' failed');
  if (s59Fail.length) {
    throw new Error('59 invoice/referral tenant: ' + s59Fail.length + ' check(s) went the wrong way:\n    ' + s59Fail.join('\n    '));
  }

  // ─── 60. estimates.signedPrice is server-only (review R6-2-2, Jo 2026-10-07) ───
  // The price the homeowner SIGNED, which every bill charges until they
  // re-sign. functions/signed-price.js stamps it (admin SDK) when a signature
  // lands; a rep's edit re-prices the estimate but can never move, remove or
  // forge what was signed.
  const a60 = env.authenticatedContext('a60', { companyId: 'co-a60' }).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'estimates/est60-signed'), { userId: 'a60', companyId: 'co-a60', leadId: 'lead60', grandTotal: 14500,
      signedPrice: { fields: { grandTotal: 14500 }, fingerprint: 'p1-x', totalCents: 1450000, source: 'contract_signed', sourceId: 'doc_1', at: 1 } });
    await setDoc(doc(d, 'estimates/est60-plain'), { userId: 'a60', companyId: 'co-a60', leadId: 'lead60', grandTotal: 9000 });
  });
  const s60Fail = []; let s60Pass = 0;
  async function x60(label, want, promise) {
    try { await (want === 'allow' ? assertSucceeds(promise) : assertFails(promise)); s60Pass++; }
    catch (e) { s60Fail.push(label + ' (wanted ' + want + ')'); }
  }
  await x60('signed estimate: re-price it (the edit stands)', 'allow', updateDoc(doc(a60, 'estimates/est60-signed'), { grandTotal: 16200, subtotal: 16200 }));
  await x60('signed estimate: change the signed price', 'deny', updateDoc(doc(a60, 'estimates/est60-signed'), { 'signedPrice.totalCents': 1620000 }));
  await x60('signed estimate: replace the signed price', 'deny', updateDoc(doc(a60, 'estimates/est60-signed'), { signedPrice: { fields: { grandTotal: 16200 }, totalCents: 1620000 } }));
  await x60('signed estimate: remove the signed price', 'deny', updateDoc(doc(a60, 'estimates/est60-signed'), { signedPrice: deleteField() }));
  await x60('unsigned estimate: forge a signed price', 'deny', updateDoc(doc(a60, 'estimates/est60-plain'), { signedPrice: { fields: { grandTotal: 1 }, totalCents: 100 } }));
  await x60('create an estimate carrying a signed price', 'deny', setDoc(doc(a60, 'estimates/est60-new1'), { userId: 'a60', companyId: 'co-a60', grandTotal: 5000, signedPrice: { totalCents: 500000 } }));
  await x60('create an estimate without one', 'allow', setDoc(doc(a60, 'estimates/est60-new2'), { userId: 'a60', companyId: 'co-a60', grandTotal: 5000 }));
  console.log('  60: ' + s60Pass + ' signed-price checks passed, ' + s60Fail.length + ' failed');
  if (s60Fail.length) {
    throw new Error('60 estimates.signedPrice: ' + s60Fail.length + ' check(s) went the wrong way:\n    ' + s60Fail.join('\n    '));
  }

  // ─── 61. companies/{id}/settings/layout — the admin's layout default / lock (2026-10-11, D2) ───
  // Read by the whole tenant (the engine resolves a layout at boot); written
  // by the solo owner or a company_admin of that company ONLY. Positive
  // control on every write path, negative on every other role / tenant, plus
  // the shape checks (unknown keys, non-bool lock, junk default id, someone
  // else's updatedBy) and "no other doc id under settings".
  const s61Fail = []; let s61Pass = 0;
  async function x61(label, want, promise) {
    try { await (want === 'allow' ? assertSucceeds(promise) : assertFails(promise)); s61Pass++; }
    catch (e) { s61Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const solo61  = env.authenticatedContext('solo61', {}).firestore();
  const adm61   = env.authenticatedContext('adm61', { role: 'company_admin', companyId: 'co-61' }).firestore();
  const adm61x  = env.authenticatedContext('adm61x', { role: 'company_admin', companyId: 'co-61-other' }).firestore();
  const mgr61   = env.authenticatedContext('mgr61', { role: 'manager', companyId: 'co-61' }).firestore();
  const rep61   = env.authenticatedContext('rep61', { role: 'sales_rep', companyId: 'co-61' }).firestore();
  const view61  = env.authenticatedContext('view61', { role: 'viewer', companyId: 'co-61' }).firestore();
  const own61   = env.authenticatedContext('co-61', { role: 'company_admin', companyId: 'co-61' }).firestore();
  const anon61  = env.unauthenticatedContext().firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'companies/solo61/settings/layout'), { defaultLayout: 'focus', locked: false });
    await setDoc(doc(d, 'companies/co-61/settings/layout'), { defaultLayout: 'focus', defaultByDevice: { phone: 'field' }, allowed: ['classic', 'focus', 'field'], locked: true });
  });
  const L61 = { defaultLayout: 'bento', defaultByDevice: { phone: 'field' }, allowed: ['classic', 'bento', 'field'], locked: false };
  await x61('solo owner reads their own layout settings', 'allow', getDoc(doc(solo61, 'companies/solo61/settings/layout')));
  await x61('solo owner writes their layout default', 'allow', setDoc(doc(solo61, 'companies/solo61/settings/layout'), L61));
  await x61('solo owner locks it (locked: true)', 'allow', setDoc(doc(solo61, 'companies/solo61/settings/layout'), Object.assign({}, L61, { locked: true, updatedBy: 'solo61', updatedAt: '2026-10-11T00:00:00Z' })));
  await x61('solo owner can delete the setting (back to no company default)', 'allow', deleteDoc(doc(solo61, 'companies/solo61/settings/layout')));
  await x61('company_admin writes their company default', 'allow', setDoc(doc(adm61, 'companies/co-61/settings/layout'), L61));
  await x61('the company-keyed owner (uid == companyId) writes it', 'allow', setDoc(doc(own61, 'companies/co-61/settings/layout'), L61));
  await x61('company_admin of ANOTHER company cannot write it', 'deny', setDoc(doc(adm61x, 'companies/co-61/settings/layout'), L61));
  await x61('...nor read it', 'deny', getDoc(doc(adm61x, 'companies/co-61/settings/layout')));
  await x61('manager reads (members see the lock)', 'allow', getDoc(doc(mgr61, 'companies/co-61/settings/layout')));
  await x61('sales_rep reads it', 'allow', getDoc(doc(rep61, 'companies/co-61/settings/layout')));
  await x61('viewer reads it', 'allow', getDoc(doc(view61, 'companies/co-61/settings/layout')));
  await x61('manager cannot write it', 'deny', setDoc(doc(mgr61, 'companies/co-61/settings/layout'), L61));
  await x61('sales_rep cannot lift the lock', 'deny', setDoc(doc(rep61, 'companies/co-61/settings/layout'), { locked: false }));
  await x61('sales_rep cannot update one field either', 'deny', updateDoc(doc(rep61, 'companies/co-61/settings/layout'), { locked: false }));
  await x61('viewer cannot write it', 'deny', setDoc(doc(view61, 'companies/co-61/settings/layout'), L61));
  await x61('sales_rep cannot delete it', 'deny', deleteDoc(doc(rep61, 'companies/co-61/settings/layout')));
  await x61('another solo tenant cannot read it', 'deny', getDoc(doc(solo61, 'companies/co-61/settings/layout')));
  await x61('another solo tenant cannot write someone else\'s', 'deny', setDoc(doc(solo61, 'companies/co-61/settings/layout'), L61));
  await x61('signed-out reads nothing', 'deny', getDoc(doc(anon61, 'companies/co-61/settings/layout')));
  await x61('an unknown key is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { admins: ['x'] })));
  await x61('locked must be a boolean', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { locked: 'yes' })));
  await x61('a junk default layout id is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultLayout: '../../x' })));
  await x61('an over-long default layout id is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultLayout: 'a'.repeat(40) })));
  await x61('defaultByDevice with a surface that does not exist is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultByDevice: { watch: 'field' } })));
  await x61('allowed over the cap is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { allowed: new Array(41).fill('classic') })));
  await x61('updatedBy must be the writer', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { updatedBy: 'someone-else' })));
  // D5 Bento: the company default board lives at defaultWidgets.bento
  const BENTO61 = [{ widgetId: 'revenue', x: 0, y: 0, w: 1, h: 1 }, { widgetId: 'pipeline', x: 1, y: 0, w: 2, h: 1 }];
  await x61('company_admin writes a default Bento board', 'allow', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: BENTO61 } })));
  await x61('solo owner writes a default Bento board', 'allow', setDoc(doc(solo61, 'companies/solo61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: BENTO61 } })));
  await x61('a rep cannot set the default board', 'deny', setDoc(doc(rep61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: BENTO61 } })));
  await x61('a manager cannot set the default board', 'deny', setDoc(doc(mgr61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: BENTO61 } })));
  await x61('another company admin cannot set the default board', 'deny', setDoc(doc(adm61x, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: BENTO61 } })));
  await x61('a board of 24 tiles is accepted (the cap itself)', 'allow', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: new Array(24).fill(BENTO61[0]) } })));
  await x61('a board of 25 tiles is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: new Array(25).fill(BENTO61[0]) } })));
  await x61('a board that is not a list is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { bento: 'all of them' } })));
  await x61('defaultWidgets that is not a map is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: BENTO61 })));
  await x61('defaultWidgets with more than 8 layouts is refused', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/layout'), Object.assign({}, L61, { defaultWidgets: { a: [], b: [], c: [], d: [], e: [], f: [], g: [], h: [], i: [] } })));
  await x61('no other doc id under settings', 'deny', setDoc(doc(adm61, 'companies/co-61/settings/other'), { locked: true }));
  console.log('  61: ' + s61Pass + ' layout-setting checks passed, ' + s61Fail.length + ' failed');
  if (s61Fail.length) {
    throw new Error('61 companies/settings/layout: ' + s61Fail.length + ' check(s) went the wrong way:\n    ' + s61Fail.join('\n    '));
  }

  // ─── 62. away_mode / away_private / away_windows (never-forget lane, 2026-10-12) ───
  // Admin-SDK-write only. away_mode (status, no PII) is readable by the whole
  // company incl. viewers + the owner; away_private (external backup contact,
  // wording draft) by nobody; away_windows (names + numbers) only by the owner
  // or the company's company_admin, never the backup / a rep / a viewer.
  const s62Fail = []; let s62Pass = 0;
  async function x62(label, want, promise) {
    try { await (want === 'allow' ? assertSucceeds(promise) : assertFails(promise)); s62Pass++; }
    catch (e) { s62Fail.push(label + ' (wanted ' + want + ')'); }
  }
  const own62  = env.authenticatedContext('co-62', {}).firestore();                                   // solo owner (uid == companyId, no claims)
  const ownC62 = env.authenticatedContext('co-62b', { role: 'company_admin', companyId: 'co-62b' }).firestore();
  const adm62  = env.authenticatedContext('adm62', { role: 'company_admin', companyId: 'co-62' }).firestore();
  const mgr62  = env.authenticatedContext('mgr62', { role: 'manager', companyId: 'co-62' }).firestore();
  const bak62  = env.authenticatedContext('bak62', { role: 'sales_rep', companyId: 'co-62' }).firestore(); // the backup person
  const vw62   = env.authenticatedContext('vw62', { role: 'viewer', companyId: 'co-62' }).firestore();
  const oth62  = env.authenticatedContext('oth62', { role: 'company_admin', companyId: 'co-62-other' }).firestore();
  const anon62 = env.unauthenticatedContext().firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'away_mode/co-62'), { companyId: 'co-62', away: { on: true, untilMs: 1 }, backup: { kind: 'member', name: 'Sam' }, backupState: 'ok', active: true });
    await setDoc(doc(d, 'away_private/co-62'), { companyId: 'co-62', backup: { external: { phone: '8595550100' } }, playbook: { draft: 'x' } });
    await setDoc(doc(d, 'away_windows/co-62__w1'), { companyId: 'co-62', status: 'active', items: { 'num:8595550100': { who: 'Maria S.', phone10: '8595550100' } } });
    await setDoc(doc(d, 'away_windows/co-62b__w1'), { companyId: 'co-62b', status: 'active', items: {} });
  });
  await x62('solo owner reads their status doc', 'allow', getDoc(doc(own62, 'away_mode/co-62')));
  await x62('company_admin reads it', 'allow', getDoc(doc(adm62, 'away_mode/co-62')));
  await x62('manager reads it (status line)', 'allow', getDoc(doc(mgr62, 'away_mode/co-62')));
  await x62('the backup (a rep) reads it', 'allow', getDoc(doc(bak62, 'away_mode/co-62')));
  await x62('a viewer reads it', 'allow', getDoc(doc(vw62, 'away_mode/co-62')));
  await x62('another company cannot read it', 'deny', getDoc(doc(oth62, 'away_mode/co-62')));
  await x62('signed-out reads nothing', 'deny', getDoc(doc(anon62, 'away_mode/co-62')));
  await x62('platform admin reads it', 'allow', getDoc(doc(admin, 'away_mode/co-62')));
  await x62('owner cannot write the status doc (server-only)', 'deny', setDoc(doc(own62, 'away_mode/co-62'), { away: { on: false } }));
  await x62('company_admin cannot write it either', 'deny', updateDoc(doc(adm62, 'away_mode/co-62'), { backupState: 'ok' }));
  await x62('a rep cannot name themselves backup', 'deny', setDoc(doc(bak62, 'away_mode/co-62'), { backup: { kind: 'member', name: 'Me' } }));
  await x62('a rep cannot create a status doc for a company', 'deny', setDoc(doc(bak62, 'away_mode/co-62-new'), { away: { on: true } }));
  await x62('nobody deletes it from the client', 'deny', deleteDoc(doc(own62, 'away_mode/co-62')));
  await x62('away_private: owner cannot read (callable only)', 'deny', getDoc(doc(own62, 'away_private/co-62')));
  await x62('away_private: company_admin cannot read', 'deny', getDoc(doc(adm62, 'away_private/co-62')));
  await x62('away_private: the backup cannot read', 'deny', getDoc(doc(bak62, 'away_private/co-62')));
  await x62('away_private: owner cannot write (forged consent / approval)', 'deny', setDoc(doc(own62, 'away_private/co-62'), { playbook: { approvedHash: 'x' } }));
  await x62('away_windows: solo owner reads the ledger', 'allow', getDoc(doc(own62, 'away_windows/co-62__w1')));
  await x62('away_windows: company_admin of that company reads it', 'allow', getDoc(doc(adm62, 'away_windows/co-62__w1')));
  await x62('away_windows: company-keyed owner with a role claim reads its own', 'allow', getDoc(doc(ownC62, 'away_windows/co-62b__w1')));
  await x62('away_windows: the BACKUP cannot read the ledger', 'deny', getDoc(doc(bak62, 'away_windows/co-62__w1')));
  await x62('away_windows: a manager cannot', 'deny', getDoc(doc(mgr62, 'away_windows/co-62__w1')));
  await x62('away_windows: a viewer cannot', 'deny', getDoc(doc(vw62, 'away_windows/co-62__w1')));
  await x62('away_windows: another company cannot', 'deny', getDoc(doc(oth62, 'away_windows/co-62__w1')));
  await x62('away_windows: company_admin of another company cannot read mine', 'deny', getDoc(doc(adm62, 'away_windows/co-62b__w1')));
  await x62('away_windows: signed-out cannot', 'deny', getDoc(doc(anon62, 'away_windows/co-62__w1')));
  await x62('cross-tenant company_admin cannot update the status doc', 'deny', updateDoc(doc(oth62, 'away_mode/co-62'), { backupState: 'ok' }));
  await x62('cross-tenant company_admin cannot read the ledger', 'deny', getDoc(doc(oth62, 'away_windows/co-62__w1')));
  await x62('cross-tenant company_admin cannot write the ledger', 'deny', setDoc(doc(oth62, 'away_windows/co-62__w1'), { reviewedAtMs: 1 }, { merge: true }));
  await x62('cross-tenant company_admin cannot read the private config', 'deny', getDoc(doc(oth62, 'away_private/co-62')));
  await x62('away_windows: owner cannot write (touches are server-recorded)', 'deny', updateDoc(doc(own62, 'away_windows/co-62__w1'), { reviewedAtMs: 1 }));
  await x62('away_windows: the backup cannot write a touch directly', 'deny', setDoc(doc(bak62, 'away_windows/co-62__w1'), { items: {} }, { merge: true }));
  console.log('  62: ' + s62Pass + ' away-mode checks passed, ' + s62Fail.length + ' failed');
  if (s62Fail.length) {
    throw new Error('62 away_mode/away_private/away_windows: ' + s62Fail.length + ' check(s) went the wrong way:\n    ' + s62Fail.join('\n    '));
  }

  // ─── 63. lead-alert provenance (2026-10-13): a client cannot mint a lead
  // that LOOKS like a webhook/bridge intake. functions/lead-alert.js pages the
  // alert contacts (on NBD's Resend/Twilio senders) from these fields, and any
  // signed-in tenant can set its own contacts, so a client-asserted
  // publicLeadKind/webLead/calcomBookingId or a reserved calcom__ /
  // thumbtack_leads__ doc id was an open relay. Server writes (admin SDK) are
  // unaffected and not exercised here.
  let s63Pass = 0; const s63Fail = [];
  const x63 = async (label, want, p) => {
    let got;
    try { await (want === 'allow' ? assertSucceeds(p) : assertFails(p)); got = want; } catch (_) { got = want === 'allow' ? 'deny' : 'allow'; }
    if (got === want) s63Pass++; else s63Fail.push(label + ' (wanted ' + want + ')');
  };
  const t63 = env.authenticatedContext('t63', { role: 'company_admin', companyId: 'co-63' }).firestore();
  const base63 = { userId: 't63', companyId: 'co-63', name: 'ZZ_QA relay', meter: 'manual' };
  await x63('control: a plain lead create in own tenant', 'allow', setDoc(doc(t63, 'leads/s63-plain'), base63));
  await x63('control: a doc id that merely starts with calcom_ (single underscore)', 'allow', setDoc(doc(t63, 'leads/calcom_notes63'), base63));
  await x63('control: customer-style extra fields still create', 'allow', setDoc(doc(t63, 'leads/s63-extra'), Object.assign({}, base63, { source: 'Door knock', needsPhone: false })));
  await x63('webLead:true', 'deny', setDoc(doc(t63, 'leads/s63-a'), Object.assign({}, base63, { webLead: true })));
  await x63('publicLeadKind calcom_booking', 'deny', setDoc(doc(t63, 'leads/s63-b'), Object.assign({}, base63, { publicLeadKind: 'calcom_booking' })));
  await x63('full forged booking shape', 'deny', setDoc(doc(t63, 'leads/s63-c'), Object.assign({}, base63, { webLead: true, publicLeadKind: 'calcom_booking', calcomBookingId: 'bk1', calcomEventTitle: 'x' })));
  await x63('calcomBookingId alone', 'deny', setDoc(doc(t63, 'leads/s63-d'), Object.assign({}, base63, { calcomBookingId: 'bk1' })));
  await x63('publicLeadCollection/publicLeadId (thumbtack bridge shape)', 'deny', setDoc(doc(t63, 'leads/s63-e'), Object.assign({}, base63, { publicLeadKind: 'thumbtack', publicLeadCollection: 'thumbtack_leads', publicLeadId: 'r1' })));
  await x63('backfilledBy', 'deny', setDoc(doc(t63, 'leads/s63-f'), Object.assign({}, base63, { backfilledBy: 'x' })));
  await x63('reserved id calcom__<booking> with a plain body', 'deny', setDoc(doc(t63, 'leads/calcom__bk63'), base63));
  await x63('reserved id thumbtack_leads__<raw> with a plain body', 'deny', setDoc(doc(t63, 'leads/thumbtack_leads__r63'), base63));
  await x63('reserved id yelp_leads__<raw> with a plain body', 'deny', setDoc(doc(t63, 'leads/yelp_leads__r63'), base63));
  await x63('yelp_leads (raw webhook store): no client write', 'deny', setDoc(doc(t63, 'yelp_leads/r63'), { firstName: 'x' }));
  await x63('yelp_leads (raw webhook store): no client read', 'deny', getDoc(doc(t63, 'yelp_leads/r63')));
  // An id the prefix regex's '.*' would not span (a newline) still cannot
  // carry the claim: the provenance FIELDS are refused on their own.
  await x63('forged booking shape at a newline-suffixed calcom__ id', 'deny', setDoc(doc(t63, 'leads/' + 'calcom__bk63nl' + String.fromCharCode(10)),
    Object.assign({}, base63, { webLead: true, publicLeadKind: 'calcom_booking', calcomBookingId: 'bk63nl' + String.fromCharCode(10) })));
  // Provenance is frozen on UPDATE too (review-ask guardrail plan S0, 2026-11-26): a rep who
  // owns a hand-typed lead must not stamp it as a website / Cal.com / bridge intake afterwards
  // (lead-alert reads these, and the review ask for other companies will).
  const s63Rep = env.authenticatedContext('t63rep', { role: 'sales_rep', companyId: 'co-63' }).firestore();
  await x63('control: a sales_rep creates its own plain lead', 'allow', setDoc(doc(s63Rep, 'leads/s63-rep'), Object.assign({}, base63, { userId: 't63rep' })));
  await x63('control: company_admin edits an ordinary field on its own lead', 'allow', updateDoc(doc(t63, 'leads/s63-plain'), { name: 'ZZ_QA relay renamed' }));
  await x63('control: sales_rep edits an ordinary field on its own lead', 'allow', updateDoc(doc(s63Rep, 'leads/s63-rep'), { name: 'ZZ_QA rep renamed' }));
  for (const [k, v] of [['webLead', true], ['publicLeadKind', 'inspect'], ['publicLeadCollection', 'thumbtack_leads'], ['publicLeadId', 'r1'], ['calcomBookingId', 'bk9'], ['backfilledBy', 'x']]) {
    await x63('update adds ' + k + ' (company_admin)', 'deny', updateDoc(doc(t63, 'leads/s63-plain'), { [k]: v }));
    await x63('update adds ' + k + ' (sales_rep, own lead)', 'deny', updateDoc(doc(s63Rep, 'leads/s63-rep'), { [k]: v }));
  }
  const s63Own = env.authenticatedContext('t63', { role: 'sales_rep', companyId: 'co-63' }).firestore();
  const s63Mgr = env.authenticatedContext('t63mgr', { role: 'manager', companyId: 'co-63' }).firestore();
  const s63Plat = env.authenticatedContext('t63plat', { role: 'admin' }).firestore();
  await x63('control: the owner of a website lead edits its name', 'allow', updateDoc(doc(s63Own, 'leads/s63-web'), { name: 'ZZ_QA web renamed' }));
  await x63('control: re-saving webLead unchanged is not a change', 'allow', updateDoc(doc(s63Own, 'leads/s63-web'), { webLead: true, name: 'ZZ_QA web again' }));
  await x63('owner flips webLead to false', 'deny', updateDoc(doc(s63Own, 'leads/s63-web'), { webLead: false }));
  await x63('owner deletes publicLeadKind', 'deny', updateDoc(doc(s63Own, 'leads/s63-web'), { publicLeadKind: deleteField() }));
  await x63('control: a same-company manager edits a teammate lead', 'allow', updateDoc(doc(s63Mgr, 'leads/s63-mate'), { name: 'ZZ_QA mate renamed' }));
  await x63('a same-company manager adds calcomBookingId to a teammate lead', 'deny', updateDoc(doc(s63Mgr, 'leads/s63-mate'), { calcomBookingId: 'bk63m' }));
  await x63('the platform admin may still set provenance (exempt by design)', 'allow', updateDoc(doc(s63Plat, 'leads/s63-mate'), { webLead: true }));
  console.log('  63: ' + s63Pass + ' lead-alert provenance checks passed, ' + s63Fail.length + ' failed');
  if (s63Fail.length) {
    throw new Error('63 lead-alert provenance: ' + s63Fail.length + ' check(s) went the wrong way:\n    ' + s63Fail.join('\n    '));
  }

  // ─── 64. confirmed lead-alert recipients (2026-10-13): alertRecipients/{co} is
  // the server's record that an owner confirmed a custom alert address, and
  // alertRecipientTokens/{hash} holds the pending one-time links. A client that
  // could write the first could "confirm" any inbox for NBD's sender; one that
  // could read the second could confirm an address it does not own. Both are
  // admin-SDK only — owner, company_admin and platform admin alike.
  let s64Pass = 0; const s64Fail = [];
  const x64 = async (label, want, p) => {
    let got;
    try { await (want === 'allow' ? assertSucceeds(p) : assertFails(p)); got = want; } catch (_) { got = want === 'allow' ? 'deny' : 'allow'; }
    if (got === want) s64Pass++; else s64Fail.push(label + ' (wanted ' + want + ')');
  };
  const own64 = env.authenticatedContext('co-64', { role: 'owner', companyId: 'co-64' }).firestore();
  const adm64 = env.authenticatedContext('t64adm', { role: 'company_admin', companyId: 'co-64' }).firestore();
  const plat64 = env.authenticatedContext('plat64', { role: 'admin' }).firestore();
  await x64('control: the same tenant can still create a plain lead (harness wired)', 'allow',
    setDoc(doc(adm64, 'leads/s64-ok'), { userId: 't64adm', companyId: 'co-64', name: 'ZZ_QA recipients', meter: 'manual' }));
  for (const [label, db64] of [['owner', own64], ['company_admin', adm64], ['platform admin', plat64]]) {
    await x64(label + ' cannot write alertRecipients/{own company}', 'deny',
      setDoc(doc(db64, 'alertRecipients/co-64'), { confirmed: { k: { email: 'x@example.test' } } }));
    await x64(label + ' cannot update alertRecipients/{own company}', 'deny',
      updateDoc(doc(db64, 'alertRecipients/co-64'), { confirmed: {} }));
    await x64(label + ' cannot read alertRecipients/{own company}', 'deny', getDoc(doc(db64, 'alertRecipients/co-64')));
    await x64(label + ' cannot write a pending token', 'deny',
      setDoc(doc(db64, 'alertRecipientTokens/abc64'), { companyId: 'co-64', email: 'x@example.test', expiresAtMs: 9e15 }));
    await x64(label + ' cannot read a pending token', 'deny', getDoc(doc(db64, 'alertRecipientTokens/abc64')));
    await x64(label + ' cannot delete a confirmed-recipients doc', 'deny', deleteDoc(doc(db64, 'alertRecipients/co-64')));
    await x64(label + ' cannot update a pending token', 'deny', updateDoc(doc(db64, 'alertRecipientTokens/abc64'), { expiresAtMs: 9e15 }));
    await x64(label + ' cannot delete a pending token', 'deny', deleteDoc(doc(db64, 'alertRecipientTokens/abc64')));
  }
  console.log('  64: ' + s64Pass + ' confirmed-alert-recipient checks passed, ' + s64Fail.length + ' failed');
  if (s64Fail.length) {
    throw new Error('64 confirmed alert recipients: ' + s64Fail.length + ' check(s) went the wrong way:\n    ' + s64Fail.join('\n    '));
  }

  // ─── 65. review ask for other companies (2026-11-26, review-ask-tenant.js): every
  // review_ask_* collection is admin-SDK only (the catch-all deny). A company that
  // could write review_ask_tenants could approve itself, lift its pause or caps,
  // or swap the approved name / link / Reply-To; one that could read the send log,
  // windows or recipient cap would learn who other companies asked.
  let s65Pass = 0; const s65Fail = [];
  const x65 = async (label, want, p) => {
    let got;
    try { await (want === 'allow' ? assertSucceeds(p) : assertFails(p)); got = want; } catch (_) { got = want === 'allow' ? 'deny' : 'allow'; }
    if (got === want) s65Pass++; else s65Fail.push(label + ' (wanted ' + want + ')');
  };
  const own65 = env.authenticatedContext('co-65', {}).firestore();
  const adm65 = env.authenticatedContext('t65adm', { role: 'company_admin', companyId: 'co-65' }).firestore();
  await x65('control: the same tenant can still create a plain lead (harness wired)', 'allow',
    setDoc(doc(adm65, 'leads/s65-ok'), { userId: 't65adm', companyId: 'co-65', name: 'ZZ_QA review ask', meter: 'manual' }));
  const docs65 = ['review_ask_tenants/co-65', 'review_ask_profile/co-65', 'review_ask_sends/s1', 'review_ask_audit/a1',
    'review_ask_emails/co-65_h1', 'review_ask_recipient/h1', 'review_ask_counters/co-65_d20261126', 'review_ask_jobs/co-65_L1__lead',
    // S3 (2026-11-26, review-ask-health.js): the health counters, the count-once marks and the callback heartbeat.
    'review_ask_health/co-65_2026-11-26', 'review_ask_counted/s1_undelivered', 'review_ask_heartbeat/co-65'];
  const adm66 = env.authenticatedContext('t66adm', { role: 'company_admin', companyId: 'co-66' }).firestore();
  const mgr65 = env.authenticatedContext('t65mgr', { role: 'manager', companyId: 'co-65' }).firestore();
  for (const [label, db65] of [['solo owner', own65], ['company_admin', adm65], ['another company admin', adm66], ['manager', mgr65]]) {
    for (const p of docs65) {
      await x65(label + ' cannot update ' + p, 'deny', updateDoc(doc(db65, p), { enabled: true, paused: false, rampStage: 3 }));
      await x65(label + ' cannot delete ' + p, 'deny', deleteDoc(doc(db65, p)));
      await x65(label + ' cannot create ' + p, 'deny', setDoc(doc(db65, p), { enabled: true, paused: false, rampStage: 3, companyId: 'co-65' }));
      await x65(label + ' cannot read ' + p, 'deny', getDoc(doc(db65, p)));
    }
  }
  // 2026-11-27 (Jo: "use each company's own link from their profile"): the company edits the
  // link in its own profile, but only a platform admin's approve (server, review_ask_tenants)
  // makes it the link sends use. A company can never write the approved copy itself.
  await x65('company_admin may set its own profile review link (the request source)', 'allow',
    setDoc(doc(adm65, 'companyProfile/co-65'), { brand: { integrations: { reviewUrl: 'https://g.page/r/Co65Place1/review' } } }, { merge: true }));
  const rep65 = env.authenticatedContext('t65rep', { role: 'sales_rep', companyId: 'co-65' }).firestore();
  await x65('a sales rep cannot set the company profile review link', 'deny',
    setDoc(doc(rep65, 'companyProfile/co-65'), { brand: { integrations: { reviewUrl: 'https://g.page/r/RepPlace1/review' } } }, { merge: true }));
  for (const [label, db65] of [['solo owner', own65], ['company_admin', adm65], ['sales rep', rep65]]) {
    await x65(label + ' cannot approve its own link (create the approved copy)', 'deny',
      setDoc(doc(db65, 'review_ask_tenants/co-65'), { companyId: 'co-65', approved: { reviewUrl: 'https://g.page/r/Co65Place1/review', displayName: 'Co Sixty Five' } }));
    await x65(label + ' cannot approve its own link (merge into the approved copy)', 'deny',
      setDoc(doc(db65, 'review_ask_tenants/co-65'), { approved: { reviewUrl: 'https://g.page/r/Co65Place1/review' } }, { merge: true }));
  }
  console.log('  65: ' + s65Pass + ' review-ask-for-companies checks passed, ' + s65Fail.length + ' failed');
  if (s65Fail.length) {
    throw new Error('65 review ask for companies: ' + s65Fail.length + ' check(s) went the wrong way:\n    ' + s65Fail.join('\n    '));
  }

  // ─── 66. the estimate's customer (2026-12-10, docs/pro/js/estimate-customer-link.js
  // applyContact): an email or phone typed in an estimate is saved on the customer by
  // ONE small update: { email | phone + phoneDigits (+ altPhone or phone2) | address,
  // altEmails: arrayUnion(…), updatedAt }. The leads update rule runs close to the
  // 1000-expression limit, so every shape is written to a FULLY populated customer by
  // each kind of writer the builder has. The deny is one the role guard decides
  // (a rejection that reports the limit is counted apart and never passes as a deny),
  // paired with an allow by the same writer.
  function s66Lead(userId, companyId) {
    return {
      userId, companyId, name: 'ZZ_QA Pat Example', firstName: 'Pat', lastName: 'Example', stage: 'closed', stageRole: 'won', jobValue: 18250,
      address: '12 Sample St, Cincinnati, OH 45202', phone: '5135550100', phoneDigits: '5135550100', email: 'pat@example.test',
      source: 'Referral', jobType: 'insurance', customerId: 'ZZQ-0066', archived: false, deleted: false, meter: 'manual',
      closedAt: new Date('2026-10-22T15:00:00Z'), stageStartedAt: new Date('2026-11-09T15:00:00Z'), soldTier: 'preferred', claimNumber: 'CLM-66', notes: 'x'.repeat(400),
      scheduledStart: '08:00', scheduledEndDate: '2026-11-04', scheduledWeek: '2026-11-02', scheduledDurationMin: 480,
      adjusterMeetingDate: '2026-10-20', adjusterMeetingStart: '13:30', portalNote: { text: 'Crew arrives Tuesday morning.', atMs: 1780000000000 },
      contractFiledAt: '2026-10-22', permitFiledAt: '2026-10-25', aobFiledAt: '2026-10-22', warrantyCertFiledAt: '2026-11-10', cocFiledAt: '2026-11-09',
      scope: 'reroof', openWarrantyClaimId: null, referralRewardStatus: 'paid', referralCode: 'PAT66', projectConsent: null,
      primaryEstimateId: 'est66', lastEstimateAt: new Date('2026-10-01T15:00:00Z'), altPhone: '', lat: 39.1, lng: -84.5,
      insCarrier: 'Sample Mutual', damageType: 'hail', claimStatus: 'Approved', followUp: '', secondOwnerName: 'Sam Example',
      confirmedSource: 'referral', confirmedSourceBy: userId, confirmedSourceAt: new Date('2026-10-02T15:00:00Z'),
      altEmails: ['older@example.test'],
    };
  }
  let s66Pass = 0; const s66Fail = [];
  const x66 = async (label, want, p) => {
    let got;
    try { await p; got = 'allow'; } catch (e) { got = /maximum of 1000 expressions/.test(String(e && e.message)) ? 'limit' : 'deny'; }
    if (got === want) s66Pass++; else s66Fail.push(label + ' (wanted ' + want + ', got ' + got + ')');
    console.log('    ' + got.toUpperCase() + '  ' + label);
  };
  const { arrayUnion: au66, serverTimestamp: now66 } = require('firebase/firestore');
  const solo66 = env.authenticatedContext('s66solo', {}).firestore();
  const rep66 = env.authenticatedContext('t66rep', { role: 'sales_rep', companyId: 'co-66x' }).firestore();
  const mgr66 = env.authenticatedContext('t66mgr', { role: 'manager', companyId: 'co-66x' }).firestore();
  const adm66x = env.authenticatedContext('t66adm', { role: 'company_admin', companyId: 'co-66x' }).firestore();
  const vic66 = env.authenticatedContext('t66vic', { role: 'viewer', companyId: 'co-66x' }).firestore();
  const writes66 = [
    ['an email typed in the estimate: { email, updatedAt }', (n) => ({ email: 'typed' + n + '@example.test', updatedAt: now66() })],
    ['a different email, the old one kept: { email, altEmails: arrayUnion, updatedAt }', (n) => ({ email: 'newer' + n + '@example.test', altEmails: au66('typed' + n + '@example.test'), updatedAt: now66() })],
    ['a co-owner\'s email: { altEmails: arrayUnion, updatedAt }', (n) => ({ altEmails: au66('co' + n + '@example.test'), updatedAt: now66() })],
    ['a different phone, the old one kept: { phone, phoneDigits, altPhone, updatedAt }', () => ({ phone: '(513) 555-0199', phoneDigits: '5135550199', altPhone: '5135550100', updatedAt: now66() })],
    ['…or kept in the second slot: { phone, phoneDigits, phone2, updatedAt }', () => ({ phone: '(513) 555-0188', phoneDigits: '5135550188', phone2: '(513) 555-0199', updatedAt: now66() })],
    ['an address typed in the estimate: { address, updatedAt }', () => ({ address: '14 Sample St, Cincinnati, OH 45202', updatedAt: now66() })],
    ['all of it at once: { email, altEmails, phone, phoneDigits, altPhone, address, updatedAt }', (n) => ({ email: 'all' + n + '@example.test', altEmails: au66('newer' + n + '@example.test', 'co2-' + n + '@example.test'),
      phone: '(513) 555-0177', phoneDigits: '5135550177', altPhone: '(513) 555-0188', address: '16 Sample St, Cincinnati, OH 45202', updatedAt: now66() })],
  ];
  let n66 = 0;
  for (const [who, db66, id] of [['solo owner (no claims), own customer', solo66, 's66-solo'], ['sales_rep, own customer', rep66, 's66-rep'],
    ['manager, a rep\'s customer', mgr66, 's66-rep'], ['company_admin, a rep\'s customer', adm66x, 's66-rep']]) {
    n66++;
    for (const [label, make] of writes66) await x66(who + ': ' + label, 'allow', updateDoc(doc(db66, 'leads/' + id), make(n66)));
  }
  // The write is not a way round the role guard: a viewer cannot make it, even on a
  // customer it owns and can read. (A teammate's or another company's customer is
  // rejected too, but today's rules answer that with the expression limit, which is
  // not asserted here.)
  const small66 = () => ({ email: 'typed@example.test', altEmails: au66('old@example.test'), updatedAt: now66() });
  await x66('control: a sales_rep makes that write on its own (small) customer', 'allow', updateDoc(doc(rep66, 'leads/s66-rep-small'), small66()));
  await x66('control: a viewer reads the customer it owns', 'allow', getDoc(doc(vic66, 'leads/s66-vic-small')));
  await x66('a viewer cannot make that write on it', 'deny', updateDoc(doc(vic66, 'leads/s66-vic-small'), small66()));
  console.log('  66: ' + s66Pass + ' estimate-customer write-back checks passed, ' + s66Fail.length + ' failed');
  if (s66Fail.length) {
    throw new Error('66 the estimate\'s customer: ' + s66Fail.length + ' check(s) went the wrong way:\n    ' + s66Fail.join('\n    '));
  }

  // ─── 67. Assign, Unassign and Duplicate (2026-12-10, docs/pro/js/estimate-customer-link.js
  // assign and docs/pro/js/estimate-crm-ops.js): the writes they add to the ones the list
  // already made. On the customer an estimate LEFT: { primaryEstimateId, jobValue } (the
  // same two keys Archive writes), on a FULLY populated customer because the leads rule
  // runs close to the 1000-expression limit. On the estimate: the customer's email and
  // phone, or all four customer fields emptied on a copy. On the open deal: the customer.
  // Every deny is decided by a guard (the estimate's company and role guard, the role guard,
  // the deal's customer check) and is paired with an allow by the same writer.
  let s67Pass = 0; const s67Fail = [];
  const x67 = async (label, want, p) => {
    let got;
    try { await p; got = 'allow'; } catch (e) { got = /maximum of 1000 expressions/.test(String(e && e.message)) ? 'limit' : 'deny'; }
    if (got === want) s67Pass++; else s67Fail.push(label + ' (wanted ' + want + ', got ' + got + ')');
    console.log('    ' + got.toUpperCase() + '  ' + label);
  };
  const solo67 = env.authenticatedContext('s67solo', {}).firestore();
  const rep67 = env.authenticatedContext('t67rep', { role: 'sales_rep', companyId: 'co-67' }).firestore();
  const mgr67 = env.authenticatedContext('t67mgr', { role: 'manager', companyId: 'co-67' }).firestore();
  const adm67 = env.authenticatedContext('t67adm', { role: 'company_admin', companyId: 'co-67' }).firestore();
  const vic67 = env.authenticatedContext('t67vic', { role: 'viewer', companyId: 'co-67' }).firestore();
  const leadWrites67 = [
    ['the old customer\'s job value came from that estimate: { primaryEstimateId: null, jobValue: null }', () => ({ primaryEstimateId: null, jobValue: null })],
    ['its next estimate becomes the main one: { primaryEstimateId, jobValue }', () => ({ primaryEstimateId: 's67-next', jobValue: 12000 })],
    ['only the pointer: { primaryEstimateId: null }', () => ({ primaryEstimateId: null })],
  ];
  for (const [who, db67, id] of [['solo owner (no claims), own customer', solo67, 's67-solo'], ['sales_rep, own customer', rep67, 's67-rep'],
    ['manager, a rep\'s customer', mgr67, 's67-rep'], ['company_admin, a rep\'s customer', adm67, 's67-rep']]) {
    for (const [label, make] of leadWrites67) await x67(who + ': ' + label, 'allow', updateDoc(doc(db67, 'leads/' + id), make()));
  }
  await x67('control: a viewer reads the customer it owns', 'allow', getDoc(doc(vic67, 'leads/s67-vic-small')));
  await x67('a viewer cannot clear a job value, even on a customer it owns', 'deny', updateDoc(doc(vic67, 'leads/s67-vic-small'), { primaryEstimateId: null, jobValue: null }));

  const estWrites67 = [
    ['Assign carries the customer\'s contact: { customerEmail, customerPhone, updatedAt }', () => ({ customerEmail: 'glen@example.test', customerPhone: '(513) 555-0102', updatedAt: now66() })],
    ['Unassign clears it: { customerEmail: \'\', customerPhone: \'\', updatedAt }', () => ({ customerEmail: '', customerPhone: '', updatedAt: now66() })],
    ['a copy starts with no customer details: { owner, addr, customerEmail, customerPhone } all empty', () => ({ owner: '', addr: '', customerEmail: '', customerPhone: '' })],
    // Repair pass (2026-12-11): a copy or an unassigned estimate also drops the first customer's claim,
    // photos and a name that only repeats them; Assign puts the card's customer on the estimate.
    ['a copy or Unassign leaves nothing of the first customer: { owner, addr, customerEmail, customerPhone, claim: null, photos: [], name: \'\', updatedAt }', () => ({ owner: '', addr: '', customerEmail: '', customerPhone: '', claim: null, photos: [], name: '', updatedAt: now66() })],
    ['Assign puts the customer on it: { owner, addr, customerEmail, customerPhone, claim: null, photos: [], updatedAt }', () => ({ owner: 'Glen Hartley', addr: '2 Oak St, Dayton, OH 45402', customerEmail: 'glen@example.test', customerPhone: '(513) 555-0102', claim: null, photos: [], updatedAt: now66() })],
  ];
  for (const [who, db67, id] of [['solo owner, own estimate', solo67, 's67-est-solo'], ['sales_rep, own estimate', rep67, 's67-est-rep']]) {
    for (const [label, make] of estWrites67) await x67(who + ': ' + label, 'allow', updateDoc(doc(db67, 'estimates/' + id), make()));
  }
  // D5 (the owner, 2026-12-10; rule estimateStaffEdit, PR #3440): a manager and a company_admin
  // edit ANY estimate of their own company, so each write above is allowed to them on a rep's
  // estimate. The denials below keep that meaningful: each is decided by a guard of its own and
  // is paired with an allow by the same writer on the same kind of record.
  for (const [who, db67] of [['manager', mgr67], ['company_admin', adm67]]) {
    await x67('control: a ' + who + ' reads a rep\'s estimate', 'allow', getDoc(doc(db67, 'estimates/s67-est-rep')));
    for (const [label, make] of estWrites67) await x67('a ' + who + ' on a rep\'s estimate is allowed (D5): ' + label, 'allow', updateDoc(doc(db67, 'estimates/s67-est-rep'), make()));
  }
  // (a) the company line: a manager or company_admin of ANOTHER company edits its own company's
  // rep estimate (allow) and the same write on this company's estimate is refused.
  const mgr67z = env.authenticatedContext('t67mgrz', { role: 'manager', companyId: 'co-67z' }).firestore();
  const adm67z = env.authenticatedContext('t67admz', { role: 'company_admin', companyId: 'co-67z' }).firestore();
  for (const [who, db67z] of [['manager', mgr67z], ['company_admin', adm67z]]) {
    for (const [label, make] of estWrites67) {
      await x67('control: a ' + who + ' of co-67z on a co-67z rep\'s estimate is allowed: ' + label, 'allow', updateDoc(doc(db67z, 'estimates/s67-est-z'), make()));
      await x67('a ' + who + ' of ANOTHER company cannot write a co-67 rep\'s estimate: ' + label, 'deny', updateDoc(doc(db67z, 'estimates/s67-est-rep'), make()));
    }
  }
  // (b) staff edit the estimate, never who owns it or what the signing says: the same writer changes
  // the contact on that estimate (allow) but cannot take it over or set the signing state.
  for (const [who, db67, uid] of [['manager', mgr67, 't67mgr'], ['company_admin', adm67, 't67adm']]) {
    await x67('control: a ' + who + ' edits the contact on an estimate that is out for signature', 'allow', updateDoc(doc(db67, 'estimates/s67-est-signed'), estWrites67[0][1]()));
    await x67('a ' + who + ' cannot mark an estimate signed (signatureStatus is read-only for staff)', 'deny', updateDoc(doc(db67, 'estimates/s67-est-signed'), { signatureStatus: 'signed', updatedAt: now66() }));
    await x67('a ' + who + ' cannot take an estimate over (userId is frozen)', 'deny', updateDoc(doc(db67, 'estimates/s67-est-signed'), { userId: uid, updatedAt: now66() }));
  }
  // (c) a viewer reads the company's estimates and writes none: not a rep's, not even its own.
  await x67('control: a viewer reads a rep\'s estimate', 'allow', getDoc(doc(vic67, 'estimates/s67-est-rep')));
  await x67('control: a viewer reads the estimate it owns', 'allow', getDoc(doc(vic67, 'estimates/s67-est-vic')));
  for (const [label, make] of estWrites67) await x67('a viewer cannot write a rep\'s estimate: ' + label, 'deny', updateDoc(doc(vic67, 'estimates/s67-est-rep'), make()));
  await x67('a viewer cannot write the estimate it owns', 'deny', updateDoc(doc(vic67, 'estimates/s67-est-vic'), estWrites67[0][1]()));
  // (d) a rep still changes only its own: the manager above is allowed the same write on the rep's
  // estimate, and the rep (allowed on its own estimate in the loop above) is refused a teammate's.
  for (const [label, make] of estWrites67) await x67('a sales_rep cannot write a teammate\'s estimate: ' + label, 'deny', updateDoc(doc(rep67, 'estimates/s67-est-mate'), make()));

  const dealTo67 = (leadId) => ({ leadId, updatedAt: '2026-12-10T15:00:00.000Z' });
  await x67('solo owner: its open deal takes its own customer', 'allow', updateDoc(doc(solo67, 'deal_rooms/s67-deal-solo'), dealTo67('s67-solo')));
  await x67('sales_rep: its open deal takes its own customer', 'allow', updateDoc(doc(rep67, 'deal_rooms/s67-deal-rep'), dealTo67('s67-rep')));
  await x67('sales_rep: …or a teammate\'s customer in the same company', 'allow', updateDoc(doc(rep67, 'deal_rooms/s67-deal-rep'), dealTo67('s67-mate')));
  await x67('sales_rep: never a customer of another company', 'deny', updateDoc(doc(rep67, 'deal_rooms/s67-deal-rep'), dealTo67('s67-other')));
  await x67('solo owner: never someone else\'s customer', 'deny', updateDoc(doc(solo67, 'deal_rooms/s67-deal-solo'), dealTo67('s67-other')));
  // Unassign takes the customer off the open deal (repair pass, 2026-12-11): no customer, no contact.
  const dealClear67 = () => ({ leadId: null, customerEmail: '', customerPhone: '', updatedAt: '2026-12-11T15:00:00.000Z' });
  await x67('solo owner: Unassign takes the customer off its open deal: { leadId: null, customerEmail, customerPhone, updatedAt }', 'allow', updateDoc(doc(solo67, 'deal_rooms/s67-deal-solo'), dealClear67()));
  await x67('sales_rep: the same on its open deal', 'allow', updateDoc(doc(rep67, 'deal_rooms/s67-deal-rep'), dealClear67()));
  console.log('  67: ' + s67Pass + ' assign / unassign / duplicate checks passed, ' + s67Fail.length + ' failed');
  if (s67Fail.length) {
    throw new Error('67 assign, unassign and duplicate: ' + s67Fail.length + ' check(s) went the wrong way:\n    ' + s67Fail.join('\n    '));
  }

  console.log('✓ All firestore rules tests passed');
  await env.cleanup();
}

run().catch((e) => {
  console.error('✗ firestore rules tests failed:', e);
  process.exit(1);
});

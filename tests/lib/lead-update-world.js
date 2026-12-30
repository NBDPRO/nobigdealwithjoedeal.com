'use strict';
/**
 * tests/lib/lead-update-world.js — the leads/{id} UPDATE world for the rules suites.
 *
 * One table of every client writer of a lead (the write shape each one sends,
 * taken from the file named in `writer`), the actors who may or may not send
 * it, the records it lands on (from a six-field doc to a fully worked job),
 * and the writes that must be denied. firestore-rules.lead-update-budget.test.js
 * replays the table; a differential runner can replay it against two rules
 * files. Emulator only: nothing here names or reaches a real project.
 *
 * Also the two bits of rules-text surgery the budget guard needs: find the
 * lead's `allow update` condition, and append an exact number of extra
 * expressions to it.
 */
const { serverTimestamp, arrayUnion, deleteField } = require('firebase/firestore');

// ── rules text ────────────────────────────────────────────────────────────────
// The condition of the first `allow update: if <cond>;` directly inside
// `match /leads/{leadId} {` (the lead doc itself, not a subcollection, and not
// a function body). Comments and quoted strings are skipped.
const LEADS_MATCH = 'match /leads/{leadId} {';
const UPDATE_HEAD = 'allow update: if';
function skipInert(src, j) {
  if (src.startsWith('//', j)) { const e = src.indexOf('\n', j); return e < 0 ? src.length : e; }
  if (src[j] === "'" || src[j] === '"') {
    const q = src[j]; let k = j + 1;
    while (k < src.length && src[k] !== q) { if (src[k] === '\\') k++; k++; }
    return k + 1;
  }
  return j;
}
function findLeadsUpdate(src) {
  const matchStart = src.indexOf(LEADS_MATCH);
  if (matchStart < 0) throw new Error('lead-update-world: no `' + LEADS_MATCH + '` in the rules');
  let i = matchStart + LEADS_MATCH.length;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const s = skipInert(src, i); if (s !== i) { i = s; continue; }
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
    else if (depth === 1 && src.startsWith(UPDATE_HEAD, i)) {
      const condStart = i + UPDATE_HEAD.length;
      let k = condStart; let par = 0;
      while (k < src.length) {
        const s2 = skipInert(src, k); if (s2 !== k) { k = s2; continue; }
        if (src[k] === '(' || src[k] === '[') par++;
        else if (src[k] === ')' || src[k] === ']') par--;
        else if (src[k] === ';' && par === 0) return { condStart, condEnd: k, matchStart };
        k++;
      }
      throw new Error('lead-update-world: unterminated lead `allow update`');
    }
    i++;
  }
  throw new Error('lead-update-world: no lead-level `' + UPDATE_HEAD + '` found');
}
// The same rules with exactly `extra` more expressions to evaluate on every
// lead update that would otherwise be ALLOWED (the filler runs only after the
// whole original condition passed, so it never changes a deny):
//   `(<cond>) && !('zq' in ['b', … n times])`  costs  2 (&&) + 1 (!) + 1 ('zq') + 1 (in) + 1 (list) + n.
// Measured in the emulator against 52 static sizes, 0 mismatches (2026-12-10).
function withExtraExpressions(src, extra) {
  if (!extra) return src;
  if (extra < 6) throw new Error('lead-update-world: extra must be 0 or at least 6');
  const { condStart, condEnd } = findLeadsUpdate(src);
  const list = '[' + Array.from({ length: extra - 6 }, () => "'b'").join(',') + ']';
  return src.slice(0, condStart) + ' (' + src.slice(condStart, condEnd) + ")\n        && !('zq' in " + list + ')' + src.slice(condEnd);
}

// ── tenants ───────────────────────────────────────────────────────────────────
// Each tenant has reserved one customer-id prefix (docPrefixes/{PREFIX}); OAK
// belongs to a tenant nobody here is in, QQX is reserved by nobody.
const PREFIX_OF = { co1: 'ZZQ', solo1: 'ZSA', solo2: 'ZSB', solo3: 'ZSC', anon1: 'ZAN' };
const FOREIGN_PREFIX = 'OAK';
const FREE_PREFIX = 'QQX';
const OFF_SHAPE_PREFIXES = ['oak', 'ABCDEFGHIJKLM'];   // lower case; 13 characters (the shape is 2 to 12 of A-Z, 0-9)
function tenantDocs() {
  const out = {};
  Object.keys(PREFIX_OF).forEach((cid) => { out['docPrefixes/' + PREFIX_OF[cid]] = { companyId: cid }; });
  out['docPrefixes/' + FOREIGN_PREFIX] = { companyId: 'another-tenant' };
  // Docs that exist under ids the prefix shape filter (customerIdTenantOk: ^[A-Z0-9]{2,12}$) turns away, owned by
  // another tenant: a customer id that leads with one must still be allowed (the filter never lets it reach the lookup).
  OFF_SHAPE_PREFIXES.forEach((p) => { out['docPrefixes/' + p] = { companyId: 'another-tenant' }; });
  out['companies/co1'] = { ownerId: 'co1', status: 'active', name: 'Oak Roofing' };
  out['companies/solo2'] = { ownerId: 'solo2', status: 'active', name: 'Solo Two Roofing' };
  out['companies/solo3'] = { ownerId: 'solo3', status: 'active', name: 'Solo Three Roofing' };
  return out;
}

// ── records ───────────────────────────────────────────────────────────────────
const D = (s) => new Date(s);
const FULLNESS = ['minimal', 'typical', 'scheduled', 'full'];
// companyId undefined = a legacy lead with no companyId key at all (null is a stored null).
function record(fullness, owner, companyId) {
  const rec = recordOf(fullness, owner, companyId);
  if (companyId === undefined) delete rec.companyId;
  return rec;
}
function recordOf(fullness, owner, companyId) {
  const prefix = PREFIX_OF[companyId] || FREE_PREFIX;
  // minimal: the six-field doc the other rules suites seed.
  const minimal = { userId: owner, companyId, name: 'Pat Example', stage: 'closed', stageRole: 'won', jobValue: 18250 };
  if (fullness === 'minimal') return minimal;
  // typical: what Add Lead + one Save in the lead modal leave behind (crm-leads.js writes every form key, '' / 0 /
  // null when unset: the five *FiledAt stamps as '', the schedule-window keys as null).
  const typical = Object.assign({}, minimal, {
    meter: 'manual', createdAt: D('2026-09-01T14:00:00Z'), updatedAt: D('2026-11-09T15:00:00Z'),
    firstName: 'Pat', lastName: 'Example', address: '12 Oak St, Cincinnati, OH 45202', phone: '(513) 555-0100', phoneDigits: '5135550100',
    email: 'pat@example.com', jobType: 'cash', subType: '', trades: ['roofing'], source: 'Referral', redeemReferralCode: '',
    damageType: '', claimStatus: 'No Claim', leadCost: 0, followUp: '', insCarrier: '', claimNumber: '', claimFiledBy: '', policyNumber: '',
    dateOfLoss: '', carrierDecisionAt: '', estimateAmount: 0, deductibleOrOwedByHO: 0, supplementStatus: '', scopeOfWork: '',
    financeCompany: '', loanAmount: 0, loanStatus: '', preQualLink: '',
    scheduledDate: '', scheduledStart: null, scheduledDurationMin: null, scheduledEndDate: null, scheduledWeek: null, subId: '', crew: '',
    contractFiledAt: '', permitFiledAt: '', aobFiledAt: '', warrantyCertFiledAt: '', cocFiledAt: '',
    notes: 'x'.repeat(300), driveFolderUrl: '', customerId: prefix + '-0042', lat: 39.1, lng: -84.5,
    closedAt: D('2026-10-22T15:00:00Z'), stageStartedAt: D('2026-11-09T15:00:00Z'),
    stageHistory: [{ from: 'new', to: 'closed', timestamp: '2026-10-22T15:00:00.000Z', user: 'pat@example.com', by: owner }],
    primaryEstimateId: 'est_primary', lastEstimateAt: D('2026-10-01T15:00:00Z'), activeJobId: 'job_1', soldTier: 'better', soldTierSource: 'deal_room',
  });
  if (fullness === 'typical') return typical;
  // scheduled: + an install booked with a time window, a sub on it, the contract filed.
  const scheduled = Object.assign({}, typical, {
    scheduledDate: '2026-11-03', scheduledStart: '08:00', scheduledDurationMin: 480, scheduledEndDate: '2026-11-04', scheduledWeek: null,
    subId: 'sub_1', crew: 'Lopez Roofing', contractFiledAt: '2026-10-22T15:04:05.123Z',
  });
  if (fullness === 'scheduled') return scheduled;
  // full: a fully worked insurance job a year in, and on purpose a COSTLIEST record for the update rule: every
  // field a validator looks at holds a real value (the week plan as well as the booked day, the adjuster meeting,
  // the portal note, all five paperwork dates, an open warranty claim, a customer id, a scope), plus the
  // server-owned fields a real lead carries, so the "did not change" freezes compare real values.
  const full = Object.assign({}, scheduled, {
    scheduledWeek: '2026-11-02',
    jobType: 'insurance', claimStatus: 'Approved', insCarrier: 'State Farm', claimNumber: 'CLM-1', policyNumber: 'P-1', dateOfLoss: '2026-08-14',
    adjusterName: 'Alex Adjuster', adjusterMeetingDate: '2026-10-20', adjusterMeetingStart: '13:30',
    portalNote: { text: 'Crew arrives Tuesday morning.', atMs: 1780000000000 },
    permitFiledAt: '2026-10-25T15:04:05.123Z', aobFiledAt: '2026-10-22T15:04:05.123Z', warrantyCertFiledAt: '2026-11-10T15:04:05.123Z', cocFiledAt: '2026-11-09T15:04:05.123Z',
    openWarrantyClaimId: 'wc_open_1', scope: 'repair', secondOwnerName: 'Sam Example',
    referralCode: 'PAT42', referralCodeCreatedAt: D('2026-11-10T15:00:00Z'), referralRewardStatus: 'owed', referralRewardAmount: 100, referredBy: 'lead_ref_1',
    referrerLeadId: 'lead_ref_1', referralDocId: 'ref_1', referralRewardOwedAt: D('2026-11-12T15:00:00Z'), referralAttributedAt: D('2026-09-02T15:00:00Z'), referralRewardJobCount: 1,
    confirmedSource: 'referral', confirmedSourceNote: 'Neighbor two doors down', confirmedSourceBy: owner, confirmedSourceAt: D('2026-11-01T15:00:00Z'),
    projectConsent: { on: true, by: owner, at: D('2026-11-12T15:00:00Z') },
    deleted: false, deletedAt: null, archived: false, archivedAt: null, archivedBy: null,
    carePlan: { status: 'active', tier: 'standard' }, atticScopeFloor: 'repair', stripeCustomerId: 'cus_123', paymentBackfill: false,
    tcpaConsent: true, tcpaConsentAt: D('2026-09-01T14:00:00Z'), tcpaConsentText: 'I agree to texts', tcpaConsentSource: 'web', tcpaConsentIp: '203.0.113.9', tcpaConsentVersion: 'v3',
    webLead: true, publicLeadKind: 'inspect', publicLeadCollection: 'inspect_leads', publicLeadId: 'pl_1',
    atticCheck: { status: 'inspected', notes: 'dry' }, stormEvents: [{ zoneName: 'Hamilton', alertType: 'Hail' }], lastStormEventAt: '2026-08-14T20:00:00.000Z',
    warranty: { tier: 'gold', certNumber: 'W-1' }, completedAt: D('2026-11-05T17:00:00Z'), installCompletedAt: D('2026-11-05T17:00:00Z'),
    invoices: ['inv_1'], lastContactedAt: D('2026-11-08T15:00:00Z'), lastContactType: 'call', coverPhotoId: 'ph_1', coverPhotoUrl: 'https://example.com/p.jpg',
    jobChecklist: { tarp: true }, costAudit: { note: 'ok' }, reviewRequested: true, reviewRequestedAt: D('2026-11-12T15:00:00Z'),
  });
  if (fullness !== 'fullBlank') return full;
  // fullBlank: the full record with its five time/date fields cleared to ''. A valid stored state (the schedule
  // checks accept '' on purpose) and, since 2026-12-10, the costliest one: those checks try "a well-formed value"
  // first, so '' costs 4 expressions more per field than a real time does. Not in FULLNESS: only the headroom
  // line of the budget suite asks for it.
  return Object.assign({}, full, { scheduledStart: '', scheduledEndDate: '', scheduledWeek: '', adjusterMeetingDate: '', adjusterMeetingStart: '' });
}

// ── actors ────────────────────────────────────────────────────────────────────
// cls decides which writes are EXPECTED to be allowed (expectAllow below).
const ADMIN = { companyId: 'co1', role: 'company_admin' };
const MGR = { companyId: 'co1', role: 'manager' };
const REP = { companyId: 'co1', role: 'sales_rep' };
const VIEWER = { companyId: 'co1', role: 'viewer' };
const ACTORS = [
  { id: 'solo', label: 'solo owner, no claims, no companies doc', uid: 'solo1', claims: {}, leadOwner: 'solo1', companyId: 'solo1', cls: 'solo' },
  { id: 'soloDoc', label: 'solo owner, no claims, companies doc exists', uid: 'solo2', claims: {}, leadOwner: 'solo2', companyId: 'solo2', cls: 'solo' },
  { id: 'soloClaim', label: 'solo owner, companyId claim == uid, no role', uid: 'solo3', claims: { companyId: 'solo3' }, leadOwner: 'solo3', companyId: 'solo3', cls: 'solo' },
  { id: 'adminOwn', label: 'company_admin (the keyed owner) on their own record', uid: 'co1', claims: ADMIN, leadOwner: 'co1', companyId: 'co1', cls: 'admin' },
  { id: 'adminRep', label: "company_admin on a rep's record", uid: 'co1', claims: ADMIN, leadOwner: 'rep9', companyId: 'co1', cls: 'admin' },
  { id: 'manager', label: "manager on a rep's record", uid: 'mgr1', claims: MGR, leadOwner: 'rep9', companyId: 'co1', cls: 'manager' },
  { id: 'managerOwn', label: 'manager on their own record', uid: 'mgr1', claims: MGR, leadOwner: 'mgr1', companyId: 'co1', cls: 'managerOwn' },
  { id: 'repOwn', label: 'sales_rep on their own record', uid: 'rep9', claims: REP, leadOwner: 'rep9', companyId: 'co1', cls: 'rep' },
  { id: 'platform', label: 'platform admin (role admin) on a tenant record', uid: 'plat1', claims: { role: 'admin' }, leadOwner: 'rep9', companyId: 'co1', cls: 'platform' },
  // Owners whose claims are not the usual shape. Each holds one line of the rule that the accounts above cannot
  // reach (repair round 2026-12-11: four of those lines could be deleted without a single cell going red):
  //   soloOtherCo / soloNullCo    confirmedSourceRoleOk's solo test: the companyId claim must be the caller's own uid
  //   mgrSelfCo / repSelfCo       the same test, but only for an account with NO role claim
  //   mgrLegacyOwn / mgrNoCoOwn   the owner branch alone lets a manager edit what they own (the record is not their
  //   / mgrNullCoOwn              company's, so the staff branch cannot): `role != 'viewer'`, not `!(role in [viewer, manager])`
  { id: 'soloOtherCo', label: "solo owner (no role) whose companyId claim is another tenant's id", uid: 'solo4', claims: { companyId: 'another-tenant' }, leadOwner: 'solo4', companyId: 'solo4', cls: 'soloNoSrc' },
  { id: 'soloNullCo', label: 'solo owner (no role) whose companyId claim is null', uid: 'solo5', claims: { companyId: null }, leadOwner: 'solo5', companyId: 'solo5', cls: 'soloNoSrc' },
  { id: 'mgrSelfCo', label: 'manager whose companyId claim is their own uid, on their own record', uid: 'mgr3', claims: { companyId: 'mgr3', role: 'manager' }, leadOwner: 'mgr3', companyId: 'mgr3', cls: 'managerOwn' },
  { id: 'repSelfCo', label: 'sales_rep whose companyId claim is their own uid, on their own record', uid: 'rep3', claims: { companyId: 'rep3', role: 'sales_rep' }, leadOwner: 'rep3', companyId: 'rep3', cls: 'rep' },
  { id: 'mgrLegacyOwn', label: "manager on their own record that belongs to another tenant (companyId 'legacy-co')", uid: 'mgr4', claims: MGR, leadOwner: 'mgr4', companyId: 'legacy-co', cls: 'managerOwnLoose' },
  { id: 'mgrNoCoOwn', label: 'manager on their own legacy record with no companyId key at all', uid: 'mgr5', claims: MGR, leadOwner: 'mgr5', companyId: undefined, cls: 'managerOwnLoose' },
  { id: 'mgrNullCoOwn', label: 'manager whose companyId claim is null, on their own record (companyId null)', uid: 'mgr6', claims: { role: 'manager', companyId: null }, leadOwner: 'mgr6', companyId: null, cls: 'managerOwnLoose' },
  { id: 'adminNullCoOwn', label: 'company_admin whose companyId claim is null, on their own record (companyId null)', uid: 'adm6', claims: { role: 'company_admin', companyId: null }, leadOwner: 'adm6', companyId: null, cls: 'adminOwnLoose' },
  // never allowed to update:
  { id: 'repOther', label: "sales_rep on a team-mate's record", uid: 'rep9', claims: REP, leadOwner: 'rep8', companyId: 'co1', cls: 'deny' },
  { id: 'viewerOwn', label: 'viewer on their own record', uid: 'view1', claims: VIEWER, leadOwner: 'view1', companyId: 'co1', cls: 'deny' },
  { id: 'viewerCo', label: 'viewer on a company record', uid: 'view1', claims: VIEWER, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
  { id: 'otherAdmin', label: 'company_admin of another company', uid: 'co2', claims: { companyId: 'co2', role: 'company_admin' }, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
  { id: 'otherMgr', label: 'manager of another company', uid: 'mgr2', claims: { companyId: 'co2', role: 'manager' }, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
  { id: 'otherSolo', label: 'solo user from elsewhere (no claims)', uid: 'solo9', claims: {}, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
  { id: 'anon', label: 'anonymous-provider token that owns the record', uid: 'anon1', claims: { firebase: { sign_in_provider: 'anonymous' } }, leadOwner: 'anon1', companyId: 'anon1', cls: 'deny' },
  { id: 'signedOut', label: 'signed out', uid: null, claims: null, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
  // A claim of JSON null is not an absent claim: myCompanyId() returns null, and a record whose companyId is null
  // would "match" it. The staff branch's `r.companyId != null` is the only thing between these two and every orphan lead.
  { id: 'mgrNullCo', label: "manager whose companyId claim is null, on a team-mate's record whose companyId is null", uid: 'mgr7', claims: { role: 'manager', companyId: null }, leadOwner: 'rep9', companyId: null, cls: 'deny' },
  { id: 'adminNullCo', label: "company_admin whose companyId claim is null, on a team-mate's record whose companyId is null", uid: 'adm7', claims: { role: 'company_admin', companyId: null }, leadOwner: 'rep9', companyId: null, cls: 'deny' },
  // No role claim is not staff, whatever the company claim says (the role is read once at the top of leadUpdateOk).
  { id: 'roleLessCo', label: "account with a companyId claim but no role, on a company record it does not own", uid: 'rl1', claims: { companyId: 'co1' }, leadOwner: 'rep9', companyId: 'co1', cls: 'deny' },
];
// Which actor classes a write is meant for.
//   any          every writer of the update rule: the owner unless a viewer; a company_admin / manager of the
//                lead's company; a platform admin
//   ownerSide    the soft-delete markers: the owner unless a manager or viewer; a company_admin; a platform admin
//   src          confirmedSource / projectConsent: a platform admin; a company_admin; a solo operator who owns the lead
//   ownerOrAdmin secondOwnerName: the lead's owner, a company_admin, a platform admin (a manager only on a lead they own)
//   staff / staffAdmin   company staff only (the record has no owner uid)
//   platformOnly a platform admin skips every tenant check except the _test freeze
//   The loose classes own their record but are not in its company (so the staff branch does not apply):
//   soloNoSrc (no role, companyId claim is not their uid), managerOwnLoose, adminOwnLoose (a company_admin owner
//   still passes the role tests).
function expectAllow(audience, cls) {
  if (cls === 'deny') return false;
  if (audience === 'any') return true;
  if (audience === 'ownerSide') return ['solo', 'soloNoSrc', 'admin', 'adminOwnLoose', 'rep', 'platform'].includes(cls);
  if (audience === 'src') return ['solo', 'admin', 'adminOwnLoose', 'platform'].includes(cls);
  if (audience === 'ownerOrAdmin') return ['solo', 'soloNoSrc', 'admin', 'adminOwnLoose', 'rep', 'managerOwn', 'managerOwnLoose', 'platform'].includes(cls);
  if (audience === 'staffAdmin') return ['admin', 'platform'].includes(cls);
  if (audience === 'staff') return ['admin', 'manager', 'managerOwn', 'platform'].includes(cls);
  if (audience === 'platformOnly') return cls === 'platform';
  throw new Error('lead-update-world: unknown audience ' + audience);
}
// What a write's patch() and prep() are given: the caller, the seeded record, the lead's tenant and its prefix.
function contextFor(actor, rec) {
  return { uid: actor.uid, rec, owner: actor.leadOwner, companyId: actor.companyId, prefix: PREFIX_OF[actor.companyId] || FREE_PREFIX };
}

// ── valid writes: one row per client writer shape ─────────────────────────────
// patch(c) builds the update; prep(rec, c) adjusts the seeded record first so the write is a real one (a restore
// needs a deleted lead). Paths are docs/pro/js/ files at origin/main 535a6aeb2; the rows added or re-cited on
// 2026-12-15 (the #3424 / #3427 / #3461 / #3481 shapes) cite origin/main bb6d977e443.
const ts = () => serverTimestamp();
const ISO = '2026-12-10T16:00:00.000Z';
const HIST = (c, to) => arrayUnion({ from: c.rec.stage, to, timestamp: ISO, user: 'x@example.com', by: c.uid });
function modalPayload(c, over) {
  const r = c.rec; const g = (k, d) => (r[k] === undefined ? d : r[k]);
  return Object.assign({
    firstName: g('firstName', 'Pat'), lastName: g('lastName', 'Example'), address: g('address', '12 Oak St'), phone: g('phone', '(513) 555-0100'), email: g('email', 'pat@example.com'),
    stage: r.stage, stageRole: r.stageRole, jobType: g('jobType', 'cash'), subType: g('subType', ''), trades: g('trades', ['roofing']), source: g('source', 'Referral'),
    redeemReferralCode: g('redeemReferralCode', ''), damageType: g('damageType', ''), claimStatus: g('claimStatus', 'No Claim'), jobValue: r.jobValue, leadCost: g('leadCost', 0),
    followUp: '2026-12-15', insCarrier: g('insCarrier', ''), claimNumber: g('claimNumber', ''), claimFiledBy: g('claimFiledBy', ''), policyNumber: g('policyNumber', ''),
    dateOfLoss: g('dateOfLoss', ''), carrierDecisionAt: g('carrierDecisionAt', ''), estimateAmount: g('estimateAmount', 0), deductibleOrOwedByHO: g('deductibleOrOwedByHO', 0),
    supplementStatus: g('supplementStatus', ''), scopeOfWork: g('scopeOfWork', ''), financeCompany: g('financeCompany', ''), loanAmount: g('loanAmount', 0), loanStatus: g('loanStatus', ''),
    preQualLink: g('preQualLink', ''), scheduledDate: g('scheduledDate', ''), scheduledStart: g('scheduledStart', null), scheduledDurationMin: g('scheduledDurationMin', null),
    scheduledEndDate: g('scheduledEndDate', null), scheduledWeek: g('scheduledWeek', null), subId: g('subId', ''), crew: g('crew', ''),
    contractFiledAt: g('contractFiledAt', ''), permitFiledAt: g('permitFiledAt', ''), aobFiledAt: g('aobFiledAt', ''), warrantyCertFiledAt: g('warrantyCertFiledAt', ''), cocFiledAt: g('cocFiledAt', ''),
    notes: 'edited in the lead modal', driveFolderUrl: g('driveFolderUrl', ''), updatedAt: ts(),
  }, over || {});
}
const W = (id, writer, audience, patch, opts) => Object.assign({ id, writer, audience, patch }, opts || {});
// 'yelp' was the default answer until #3461 dropped it as a source; it is a source again since 2026-12-16 (Joe), see the Yelp writes below.
const srcAnswer = (c, over) => Object.assign({ confirmedSource: 'thumbtack_paid', confirmedSourceNote: null, confirmedSourceBy: c.uid, confirmedSourceAt: ts() }, over || {});
// A stored answer with a referrer name (door_knock / referral only, #3424), and a stored 'yelp' answer (folded into Other by #3461, a source again 2026-12-16).
const REFERRER_STORED = (r, c) => { r.confirmedSource = 'referral'; r.confirmedSourceNote = null; r.confirmedSourceReferrer = 'Pat Neighbor'; r.confirmedSourceBy = c.owner; r.confirmedSourceAt = D('2026-11-01T15:00:00Z'); };
const YELP_STORED = (r, c) => { r.confirmedSource = 'yelp'; r.confirmedSourceNote = null; r.confirmedSourceBy = c.owner; r.confirmedSourceAt = D('2026-11-01T15:00:00Z'); };
const WRITES = [
  // ── plain edits (no validated field in the patch) ──
  W('notes edit {notes, updatedAt}', 'repos.js:162 NBDRepos.leads.update; generic', 'any', () => ({ notes: 'edited', updatedAt: ts() })),
  W('touch {updatedAt}', 'quick-capture.js:878', 'any', () => ({ updatedAt: ts() })),
  W('follow-up date {followUp, updatedAt}', 'followup-deck.js:43, today-home.js:623', 'any', () => ({ followUp: '2026-12-20', updatedAt: ts() })),
  W('job type {jobType, updatedAt}', 'crm-pipeline.js:2420, sort-customers.js:97/272 (batch), insurance-claim.js:224', 'any', () => ({ jobType: 'insurance', updatedAt: ts() })),
  W('bulk set tags {tags, updatedAt}', 'crm-portal-bridge.js:391 bulkAssignField (batch)', 'any', () => ({ tags: 'hail-2026', updatedAt: ts() })),
  W('bulk set source {source, updatedAt}', 'crm-portal-bridge.js:391 bulkAssignField (batch)', 'any', () => ({ source: 'Spring Hailstorm', updatedAt: ts() })),
  W('coords {lat, lng}', 'dashboard-bootstrap.module.js:4204 _saveLeadCoords', 'any', () => ({ lat: 39.2, lng: -84.4 })),
  W('activity log {activityLog: arrayUnion, updatedAt}', 'dashboard-bootstrap.module.js:698', 'any', () => ({ activityLog: arrayUnion({ type: 'next_action', actionId: 'call', label: 'Call', ts: ISO, user: 'x@example.com' }), updatedAt: ts() })),
  W('supplement requested {supplementStatus, updatedAt}', 'dashboard-bootstrap.module.js:763', 'any', () => ({ supplementStatus: 'requested', updatedAt: ts() })),
  W('snooze {snoozedUntil, snoozedReason, snoozeCount, updatedAt}', 'lead-snooze.js:125/698 (batch), push-actions.js:106', 'any', () => ({ snoozedUntil: new Date('2026-12-20T15:00:00Z'), snoozedReason: 'on vacation', snoozeCount: 1, updatedAt: ts() })),
  W('un-snooze {snoozedUntil:null, snoozedReason:null, updatedAt}', 'lead-snooze.js:161', 'any', () => ({ snoozedUntil: null, snoozedReason: null, updatedAt: ts() })),
  W('storm proof {stormEvents: arrayUnion, lastStormEventAt}', 'storm-integration.js:175', 'any', () => ({ stormEvents: arrayUnion({ zoneName: 'Clermont', alertType: 'Hail' }), lastStormEventAt: ISO })),
  W('contact logged {lastContactedAt, lastContactType}', 'customer-bootstrap.module.js:1209', 'any', () => ({ lastContactedAt: ts(), lastContactType: 'call' })),
  W('next-step hold {nextStepHold, lastContactedAt}', 'call-center-view.js:1908', 'any', () => ({ nextStepHold: { kind: 'done', atMs: 1781000000000 }, lastContactedAt: ts() })),
  W('review asked {reviewRequested, reviewRequestedAt}', 'review-engine.js:276', 'any', () => ({ reviewRequested: true, reviewRequestedAt: ts() })),
  W('review declined {reviewAskDeclined, updatedAt}', 'review-deck.js:86', 'any', () => ({ reviewAskDeclined: true, updatedAt: ts() })),
  W('winback sent {lastWinbackAt, lastWinbackKind, winbackCount}', 'winback.js:266', 'any', () => ({ lastWinbackAt: new Date(), lastWinbackKind: 'sms', winbackCount: 1 })),
  W('estimate nudge {lastEstimateNudgeAt, lastEstimateNudgeVia, estimateNudgeCount}', 'estimate-followups.js:327', 'any', () => ({ lastEstimateNudgeAt: ts(), lastEstimateNudgeVia: 'phone_share', estimateNudgeCount: 2 })),
  W('follow-up board {lastOutboundAt}', 'follow-up-board.js:102/112', 'any', () => ({ lastOutboundAt: ts() })),
  W('share stamp {lastSharedAt, lastSharedVia}', 'portal-link-helpers.js:83, customer-documents.js:777', 'any', () => ({ lastSharedAt: ts(), lastSharedVia: 'sms' })),
  W('cover photo {coverPhotoId, coverPhotoUrl, updatedAt}', 'customer-tasks-ui.js:79, customer-photo-hub.js:447', 'any', () => ({ coverPhotoId: 'ph_2', coverPhotoUrl: 'https://example.com/q.jpg', updatedAt: new Date() })),
  W('job costs {materialCost.. costNotes}', 'profit-tracker.js:45', 'any', () => ({ materialCost: 5200, laborCost: 4100, overheadPct: 10, miscCosts: 150, costNotes: 'final' })),
  W('cost audit nested {costAudit.note, costAudit.updatedBy, costAudit.updatedAt}', 'job-cost-audit.js:463', 'any', (c) => ({ 'costAudit.note': 'checked', 'costAudit.updatedBy': c.uid, 'costAudit.updatedAt': ts() })),
  W('job checklist while ANOTHER of the customer\'s jobs is locked', 'customer-checklist.js toggleJobChecklistItem', 'any', () => ({ 'jobChecklist.magnet_sweep': true, updatedAt: new Date() }), { prep: (r) => { r.activeJobId = 'job_2'; r.lockedJobs = ['job_1']; } }),
  W('job checklist nested {jobChecklist.<key>, updatedAt}', 'customer-checklist.js:165', 'any', () => ({ 'jobChecklist.magnet_sweep': true, updatedAt: new Date() })),
  W('claim checklist {checklist_<stage>: arrayUnion}', 'insurance-claim.js:462', 'any', () => ({ checklist_filed: arrayUnion('Photos uploaded') })),
  W('claim stage advance {claimStage, claimStatus, claimHistory, checklist_<stage>}', 'insurance-claim.js:173', 'any', () => ({ claimStage: 'adjuster_scheduled', claimStatus: 'Filed', claimHistory: arrayUnion({ stage: 'adjuster_scheduled', timestamp: ISO, notes: '', completedAt: new Date() }), checklist_adjuster_scheduled: [] })),
  W('do not record {doNotRecord}', 'visit-recorder-launcher.js:365', 'any', () => ({ doNotRecord: true })),
  W('prospect hidden {prospectHidden, updatedAt}', 'dashboard-actions.js:2776', 'any', () => ({ prospectHidden: true, updatedAt: ts() })),
  W('lien clock {lienLastWorkDate, lienFiledDate}', 'customer-lien-clock.js:126', 'any', () => ({ lienLastWorkDate: '2026-11-05', lienFiledDate: null })),
  W('date of loss {dateOfLoss, dateOfLossSource, stormId.., updatedAt}', 'dol-fill.js:198', 'any', () => ({ dateOfLoss: '2026-08-14', dateOfLossSource: 'storm_report_suggested', stormId: 'storm-2026-08-14', stormDate: '2026-08-14', stormTaggedBy: 'date_of_loss', updatedAt: ts() })),
  W('speed-to-lead stamp {firstRespondedAt, firstRespondedChannel, firstRespondedSource} (transaction)', 'speed-to-lead.js:281/345', 'any', () => ({ firstRespondedAt: ts(), firstRespondedChannel: 'call', firstRespondedSource: 'manual' })),
  W('invoice sent {invoices: arrayUnion, updatedAt} (batch with the invoice)', 'invoice-pipeline.js:2834', 'any', () => ({ invoices: arrayUnion('inv_2'), updatedAt: new Date() })),
  W('cancel forms {cancelBy, cancelPacketStale}', 'document-generator.js:1158/1330', 'any', () => ({ cancelBy: '2026-12-15', cancelPacketStale: false })),
  W('warranty cert {warranty:{..}, warrantyIssuedAt}', 'warranty-cert.js:721', 'any', () => ({ warranty: { tier: 'gold', tierLabel: 'Gold', work: 'Reroof', ownerName: 'Pat', address: '12 Oak St', installDate: null, certNumber: 'W-2' }, warrantyIssuedAt: ts() })),
  W('before/after flag {beforeAfterReportAt}', 'photo-report.js:1688', 'any', () => ({ beforeAfterReportAt: ts() })),
  W('production patch {accessNotes, updatedAt}', 'production.js:468', 'any', () => ({ accessNotes: 'gate code 1234', updatedAt: ts() })),
  W('sub on the job {subId, crew, updatedAt}', 'sub-job-board.js:219, production.js:511', 'any', () => ({ subId: 'sub_2', crew: 'Ace Crew', updatedAt: ts() })),
  W('doc preflight edits {address, docOverrides.<type>, phone, phoneDigits, updatedAt}', 'doc-preflight.js:3103', 'any', () => ({ address: '12 Oak Street', 'docOverrides.contract': { deposit: 500 }, phone: '(513) 555-0101', phoneDigits: '5135550101', updatedAt: ts() })),
  W('promote prospect {isProspect:false, promotedAt, updatedAt}', 'crm-portal-bridge.js:1007', 'any', () => ({ isProspect: false, promotedAt: ts(), updatedAt: ts() })),
  // ── estimate → customer link (none of these carries updatedAt) ──
  W('ESTIMATE stamp-back, first estimate {primaryEstimateId, lastEstimateAt, jobValue}', 'dashboard-bootstrap.module.js:4441/4506 _saveEstimate; :4712 _assignEstimateToLead', 'any', () => ({ primaryEstimateId: 'est_new', lastEstimateAt: ts(), jobValue: 21400 }), { prep: (r) => { delete r.primaryEstimateId; } }),
  W('ESTIMATE stamp-back, no trusted total {primaryEstimateId, lastEstimateAt}', 'dashboard-bootstrap.module.js:4441/4532/4729', 'any', () => ({ primaryEstimateId: 'est_new', lastEstimateAt: ts() }), { prep: (r) => { delete r.primaryEstimateId; } }),
  W('ESTIMATE replace primary after confirm {jobValue, primaryEstimateId, lastEstimateAt}', 'dashboard-bootstrap.module.js:4543/4740; customer-bootstrap.module.js:2003; customer-estimate-hub.js:513', 'any', () => ({ jobValue: 23900, primaryEstimateId: 'est_new', lastEstimateAt: ts() })),
  W('ESTIMATE re-save of the primary {jobValue, lastEstimateAt}', 'dashboard-bootstrap.module.js:4438; dashboard-widgets.js:325; doc-preflight.js:3145', 'any', () => ({ jobValue: 19990, lastEstimateAt: ts() })),
  W('ESTIMATE un-dangle {primaryEstimateId: null}', 'dashboard-bootstrap.module.js:4456/4765; estimate-lead-sync.js', 'any', () => ({ primaryEstimateId: null })),
  W('ESTIMATE claim-back {insCarrier, claimNumber, policyNumber, dateOfLoss, adjusterName}', 'dashboard-bootstrap.module.js:4562', 'any', () => ({ insCarrier: 'Allstate', claimNumber: 'CLM-9', policyNumber: 'P-9', dateOfLoss: '2026-08-14', adjusterName: 'Alex Adjuster' })),
  W('ESTIMATE bump New to Contacted (commitStageChange, transaction)', 'dashboard-bootstrap.module.js _estimateBumpToContacted -> stage-write.js:281', 'any', (c) => ({ stage: 'contacted', stageRole: 'active', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'contacted') }), { prep: (r) => { r.stage = 'new'; r.stageRole = 'new'; delete r.primaryEstimateId; } }),
  // ── stage moves and their stamps ──
  W('stage move {stage, stageRole, updatedAt, stageStartedAt, stageHistory} (transaction)', 'stage-write.js:281 commitStageChange (kanban, customer page, lead modal)', 'any', (c) => ({ stage: 'inspected', stageRole: 'active', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'inspected') })),
  W('stage move into a sale {.., closedAt, soldTier, soldTierSource}', 'stage-write.js:281', 'any', (c) => ({ stage: 'contract_signed', stageRole: 'job', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'contract_signed'), closedAt: ts(), soldTier: 'better', soldTierSource: 'deal_room' })),
  W('stage move to Install Done {.., installCompletedAt}', 'stage-write.js:281', 'any', (c) => ({ stage: 'install_complete', stageRole: 'won', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'install_complete'), installCompletedAt: ts() })),
  W('stage move to Lost {.., closedAt, lostReason, lostReasonKey, lostReasonNote}', 'stage-write.js:281; stale-leads-cleanup.js', 'any', (c) => ({ stage: 'lost', stageRole: 'lost', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'lost'), closedAt: ts(), lostReason: 'Went with another roofer', lostReasonKey: 'competitor', lostReasonNote: null })),
  W('backfilled completion {.., completedAt, completedBackfill}', 'stage-write.js:281 (opts.backfill)', 'any', (c) => ({ stage: 'install_complete', stageRole: 'won', updatedAt: ts(), stageStartedAt: new Date('2026-11-05T17:00:00Z'), stageHistory: HIST(c, 'install_complete'), completedAt: new Date('2026-11-05T17:00:00Z'),
    completedBackfill: { date: '2026-11-05', quiet: true, reason: 'missed_scheduling', by: 'x@example.com', byUid: c.uid, at: ts(), token: ISO, fromStage: c.rec.stage } })),
  W('stale-cleanup undo {stage, stageRole, stageStartedAt, closedAt.., stageHistory} (transaction)', 'stale-leads-cleanup.js:469', 'any', (c) => ({ stage: 'contacted', stageRole: 'active', stageStartedAt: ts(), closedAt: null, lostReason: null, lostReasonKey: null, lostReasonNote: null, updatedAt: ts(), stageHistory: HIST(c, 'contacted') })),
  W('prospect promoted onto the board {isProspect, promotedAt, updatedAt, stage:new}', 'crm-portal-bridge.js:1009', 'any', () => ({ isProspect: false, promotedAt: ts(), updatedAt: ts(), stage: 'new' })),
  // ── the big forms ──
  W('LEAD MODAL save (every form field: stage, schedule window, 5 paperwork stamps, ...)', 'crm-leads.js:586 saveLead -> dashboard-bootstrap.module.js:4156 _saveLead', 'any', (c) => modalPayload(c)),
  W('LEAD MODAL save that books the install and ticks all five paperwork boxes', 'crm-leads.js:586 -> dashboard-bootstrap.module.js:4156', 'any', (c) => modalPayload(c, { scheduledDate: '2026-12-14', scheduledStart: '09:30', scheduledDurationMin: 240, scheduledEndDate: '2026-12-15', scheduledWeek: null,
    contractFiledAt: ISO, permitFiledAt: ISO, aobFiledAt: ISO, warrantyCertFiledAt: ISO, cocFiledAt: ISO, lat: 39.3, lng: -84.3 })),
  W('customer edit modal {name, phone, email, address, jobValue, schedule window, phoneDigits, updatedAt}', 'customer-edit-modal.js:169', 'any', () => ({ firstName: 'Pat', lastName: 'Example', address: '12 Oak St, Cincinnati, OH 45202', phone: '(513) 555-0100', email: 'pat@example.com', jobValue: 18250, updatedAt: new Date(),
    scheduledDate: '2026-12-14', scheduledStart: '09:30', scheduledDurationMin: 240, scheduledEndDate: '2026-12-15', scheduledWeek: null, phoneDigits: '5135550100' })),
  W('claim editor status change {claimStatus, claimStatusChangedAtMs, updatedAt}', 'claim-core.js saveClaimEdits (stamp when the status changes)', 'any', () => ({ claimNumber: 'CLM-2', claimStatus: 'Supplementing', claimStatusChangedAtMs: 1781000000000, updatedAt: new Date() })),
  W('claim editor {28 claim fields incl. adjusterMeetingDate/Start, updatedAt}', 'claim-core.js:396', 'any', () => ({ claimNumber: 'CLM-2', claimStatus: 'Filed', insCarrier: 'State Farm', claimFiledBy: 'homeowner', policyNumber: 'P-2', policyHolder: 'Pat Example', dateOfLoss: '2026-08-14',
    dateOfLossSource: 'entered', dateDiscovered: '2026-08-15', damageType: 'Hail', supplementStatus: '', deductibleOrOwedByHO: 1000, estimateAmount: 18250, approvedAmount: 17000, scopeOfWork: 'Full reroof',
    adjusterName: 'Alex Adjuster', adjusterPhone: '5135550111', adjusterEmail: 'alex@example.com', adjusterMeetingDate: '2026-12-16', adjusterMeetingStart: '10:00', claimHandlerName: '', claimHandlerPhone: '', claimHandlerEmail: '',
    mortgageCompanyName: '', mortgageCompanyPhone: '', updatedAt: new Date() })),
  W('claim editor clearing the adjuster meeting {adjusterMeetingDate:"", adjusterMeetingStart:""}', 'claim-core.js:396', 'any', () => ({ claimNumber: 'CLM-2', adjusterMeetingDate: '', adjusterMeetingStart: '', updatedAt: new Date() })),
  W('claim evidence editor {claimEvidence:{4 pillars + checkpoint}, updatedAt}', 'claim-evidence-log.js saveClaimEvidence', 'any', () => ({ claimEvidence: {
    dateOfLoss: { done: true, date: '2026-08-14', ref: 'Docs/storm-report.pdf' }, causeOfLoss: { done: true, date: '2026-08-20', ref: 'Photos/2026-08-20' },
    productSpecs: { done: false, date: '', ref: '' }, detailedEstimate: { done: true, date: '2026-08-22', ref: 'Docs/estimate.pdf' },
    estimateInCarrierFile: { done: false, date: '', ref: '' }, updatedAtMs: 1781000000000 }, updatedAt: new Date() })),
  W('carrier log entry {carrierLog:[..., {id, date, kind, outcome, requestedCents, approvedCents, note, atMs}], updatedAt}', 'claim-evidence-log.js saveCarrierLogEntry', 'any', () => ({ carrierLog: [
    { id: 'cl_a', date: '2026-08-22', kind: 'submitted', outcome: '', requestedCents: 1825000, approvedCents: null, note: 'Estimate submitted', atMs: 1781000000000 },
    { id: 'cl_b', date: '2026-09-10', kind: 'outcome', outcome: 'partial', requestedCents: 1825000, approvedCents: 1500000, note: '', atMs: 1781000001000 }], updatedAt: new Date() })),
  // ── schedule ──
  W('schedule planner: book a day {scheduledDate, scheduledStart, scheduledDurationMin, scheduledEndDate, scheduledWeek, subId, crew}', 'schedule-planner.js:323; layouts/crew.js:707; production.js:521/672 (rain push)', 'any', () => ({ scheduledDate: '2026-12-14', scheduledStart: '07:30', scheduledDurationMin: 600, scheduledEndDate: '2026-12-15', scheduledWeek: null, subId: 'sub_1', crew: 'Lopez Roofing' })),
  W('schedule planner: plan a week {scheduledDate:"", .., scheduledWeek}', 'schedule-planner.js:323', 'any', () => ({ scheduledDate: '', scheduledStart: null, scheduledDurationMin: null, scheduledEndDate: null, scheduledWeek: '2026-12-14' })),
  W('schedule planner: clear {scheduledDate:"", all null}', 'schedule-planner.js:323', 'any', () => ({ scheduledDate: '', scheduledStart: null, scheduledDurationMin: null, scheduledEndDate: null, scheduledWeek: null })),
  // ── portal note ──
  W('portal note set {portalNote:{text, atMs}}', 'customer-gallery-share.js:267', 'any', () => ({ portalNote: { text: 'Dumpster arrives Monday.', atMs: 1781000000000 } })),
  W('portal note clear {portalNote:null}', 'customer-gallery-share.js:267', 'any', () => ({ portalNote: null })),
  // ── paperwork filed dates ──
  W('paperwork tick {contractFiledAt: ISO}', 'paperwork-write.js:49; document-generator.js:1346; customer-bootstrap.module.js:2607 (stage gate sheet)', 'any', () => ({ contractFiledAt: ISO })),
  W('paperwork untick {cocFiledAt: ""}', 'paperwork-write.js:49', 'any', () => ({ cocFiledAt: '' })),
  W('stage gate sheet {permitFiledAt, warrantyCertFiledAt, cocFiledAt, claimNumber, updatedAt}', 'customer-bootstrap.module.js:2607', 'any', () => ({ permitFiledAt: ISO, warrantyCertFiledAt: ISO, cocFiledAt: ISO, claimNumber: 'CLM-3', updatedAt: ts() })),
  // ── claim timing strip (2026-12-17): the dates the rep recorded, a key per entered date ──
  W('claim timing editor {claimTiming:{roofCheckDate, estimateDeliveredDate, carrierFileDate, updatedAtMs}, updatedAt}', 'claim-timing.js saveClaimTiming', 'any', () => ({ claimTiming: {
    roofCheckDate: '2026-12-16', estimateDeliveredDate: '2026-12-18', carrierFileDate: '2026-12-19', updatedAtMs: 1781000000000 }, updatedAt: new Date() })),
  // ── soft delete / restore / archive ──
  W('soft delete {deleted:true, deletedAt}', 'dashboard-bootstrap.module.js:4221 _deleteLead; crm-portal-bridge.js:342 bulk (batch); repos.js:174 (+updatedAt)', 'ownerSide', () => ({ deleted: true, deletedAt: ts() })),
  W('restore {deleted:false, deletedAt:null}', 'dashboard-bootstrap.module.js:4243 _restoreLead', 'ownerSide', () => ({ deleted: false, deletedAt: null }), { prep: (r) => { r.deleted = true; r.deletedAt = D('2026-11-20T15:00:00Z'); } }),
  W('archive {archived:true, archivedAt, archivedBy, updatedAt}', 'crm-portal-bridge.js:767', 'any', (c) => ({ archived: true, archivedAt: ts(), archivedBy: c.uid, updatedAt: ts() })),
  W('un-archive {archived:false, archivedAt:null, archivedBy:null, updatedAt}', 'crm-portal-bridge.js:767', 'any', () => ({ archived: false, archivedAt: null, archivedBy: null, updatedAt: ts() }), { prep: (r) => { r.archived = true; r.archivedAt = D('2026-11-20T15:00:00Z'); r.archivedBy = 'someone'; } }),
  // ── Lead Source Fixer, catch-up screens ──
  W('Lead Source Fixer answer with note {confirmedSource, confirmedSourceNote, confirmedSourceBy, confirmedSourceAt}', 'lead-source-fixer.js:529 answerPatch', 'src', (c) => srcAnswer(c, { confirmedSourceNote: 'n'.repeat(300) })),
  W('Lead Source Fixer answer, no note', 'lead-source-fixer.js:529', 'src', (c) => srcAnswer(c, { confirmedSource: 'google' })),
  W('Lead Source Fixer clear {confirmedSource:null, ..}', 'lead-source-fixer.js:529', 'src', (c) => srcAnswer(c, { confirmedSource: null })),
  W('catch-up / week review / numbers: close date {closedAt, closedAtSource, updatedAt}', 'catchup.js:122; week-review.js:315; customer-numbers.js:153', 'any', () => ({ closedAt: new Date('2026-10-22T16:00:00Z'), closedAtSource: 'manual', updatedAt: ts() })),
  W('catch-up / week review / numbers: package {soldTier, soldTierSource, soldTierAt, updatedAt}', 'catchup.js:122; week-review.js:315; customer-numbers.js:153', 'any', () => ({ soldTier: 'best', soldTierSource: 'manual', soldTierAt: new Date(), updatedAt: ts() })),
  W('catch-up / week review / numbers: lost reason {lostReason, lostReasonKey, lostReasonNote, updatedAt}', 'catchup.js:138; week-review.js:315; customer-numbers.js:153', 'any', () => ({ lostReason: 'Price', lostReasonKey: 'price', lostReasonNote: null, updatedAt: ts() })),
  W('catch-up undo {<prior values>, updatedAt}', 'catchup.js:243/247', 'any', () => ({ soldTier: null, soldTierSource: null, soldTierAt: null, updatedAt: ts() })),
  W('(PR 3427) catch-up change order {changeOrders, originalJobValue, jobValue, updatedAt}', 'catchup.js:122 / :146 (PR 3427)', 'any', () => ({ changeOrders: [{ label: 'Two sheets of decking', cents: 17000, at: 1781000000000 }], originalJobValue: 18250, jobValue: 18420, updatedAt: ts() })),
  W('catch-up change order marked signed {changeOrders, updatedAt}', 'catchup.js co-signed', 'any', () => ({ changeOrders: [{ label: 'Two sheets of decking', cents: 17000, at: 1781000000000, signed: true, signedAt: 1781000000000 }], updatedAt: ts() })),
  W('(PR 3427) catch-up source answer {confirmedSource.., updatedAt}', 'catchup.js:802-803 (PR 3427)', 'src', (c) => srcAnswer(c, { confirmedSource: 'referral', updatedAt: ts() })),
  W('(PR 3427) catch-up "Not a win" {stage:lost, stageRole, stageStartedAt, closedAt, lostReason.., updatedAt}', 'catchup.js:261 moveToLost (PR 3427)', 'any', () => ({ stage: 'lost', stageRole: 'lost', stageStartedAt: ts(), closedAt: ts(), lostReason: 'Went with another roofer', lostReasonKey: 'competitor', lostReasonNote: null, updatedAt: ts() })),
  // ── Lead Source Fixer on today's main (#3424: nine more sources and a referrer name; #3461: Yelp dropped) ──
  //    answerPatch (lead-source-fixer.js:265-273) sends the four keys, plus confirmedSourceReferrer only when the answer carries a name
  //    (Door knock / Referral) or the lead already holds one (then null clears it). write() sends it at :750-752; Undo is write(id, null, '') at :778.
  W('Lead Source Fixer answer, Referral with a 300 character note and a 100 character referrer {…, confirmedSourceReferrer}', 'lead-source-fixer.js:265-273 answerPatch, sent by write() :750-752', 'src', (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceNote: 'n'.repeat(300), confirmedSourceReferrer: 'r'.repeat(100) })),
  W('Lead Source Fixer answer, Door knock with a referrer, no note', 'lead-source-fixer.js:265-273, :750-752', 'src', (c) => srcAnswer(c, { confirmedSource: 'door_knock', confirmedSourceReferrer: 'Pat Neighbor' })),
  W('Lead Source Fixer answer, one of the nine added sources with a note, referrer key absent', 'lead-source-fixer.js:265-273, :750-752', 'src', (c) => srcAnswer(c, { confirmedSource: 'google_lsa', confirmedSourceNote: 'n'.repeat(300) })),
  W('Lead Source Fixer answer over a stored referrer: the referrer is cleared {…, confirmedSourceReferrer:null}', 'lead-source-fixer.js:271 (clearReferrer: the lead already holds one), sent at :750-752', 'src', (c) => srcAnswer(c, { confirmedSource: 'google', confirmedSourceReferrer: null }), { prep: REFERRER_STORED }),
  W('Lead Source Fixer answer, Referral with a new referrer over a stored one', 'lead-source-fixer.js:265-273, :750-752', 'src', (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: 'Dana Whitfield' }), { prep: REFERRER_STORED }),
  W('Lead Source Fixer Undo over a stored referrer, all five keys {confirmedSource:null, …, confirmedSourceReferrer:null}', 'lead-source-fixer.js:271 + Undo :774-781', 'src', (c) => srcAnswer(c, { confirmedSource: null, confirmedSourceReferrer: null }), { prep: REFERRER_STORED }),
  W('(PR 3427) catch-up source Undo {confirmedSource:null, ..., updatedAt}', 'catchup.js:367 (kind source), sent :373', 'src', (c) => srcAnswer(c, { confirmedSource: null, updatedAt: ts() })),
  W('PIN: plain edit of a record that stores "yelp" {notes}', 'a stored Yelp answer stays writable (the shape check runs only when a confirmedSource key changes)', 'any', () => ({ notes: 'edited', updatedAt: ts() }), { prep: YELP_STORED }),
  W('PIN: a stored "yelp" answered again with a current source', 'the owner re-answers a stored Yelp (any source, here Other)', 'src', (c) => srcAnswer(c, { confirmedSource: 'other' }), { prep: YELP_STORED }),
  W('PIN: a stored "yelp" cleared', 'Undo of a stored Yelp answer', 'src', (c) => srcAnswer(c, { confirmedSource: null }), { prep: YELP_STORED }),
  W('Lead Source Fixer answer, Yelp, no note (Yelp a source again 2026-12-16)', 'lead-source-fixer.js answerPatch, sent by write()', 'src', (c) => srcAnswer(c, { confirmedSource: 'yelp' })),
  W('Lead Source Fixer answer, Yelp stamped again over a stored "yelp"', 'lead-source-fixer.js answerPatch over a stored Yelp answer', 'src', (c) => srcAnswer(c, { confirmedSource: 'yelp' }), { prep: YELP_STORED }),
  // ── a typed email / phone written onto the customer, and a secondary contact (plain edits; no validated field) ──
  W('estimate link: typed contact onto the customer {email, phone, phoneDigits, altEmails: arrayUnion, updatedAt}', 'estimate-customer-link.js:731 applyContact (#3481)', 'any', () => ({ email: 'pat.new@example.test', phone: '(513) 555-0102', phoneDigits: '5135550102', altEmails: arrayUnion('pat@example.test'), updatedAt: ts() })),
  W('secondary contact {secondaryContactName, secondaryContactRole, secondaryContactPhone}', 'customer-live-fixes.js:194 patchLead (:61-62)', 'any', () => ({ secondaryContactName: 'Robin Example', secondaryContactRole: 'spouse', secondaryContactPhone: '(513) 555-0103' })),
  // ── referral toggles ──
  W('referral bonus: mark paid {referralRewardStatus:paid, referralRewardPaidAt, updatedAt}', 'referral-rewards-ui.js:158', 'any', () => ({ referralRewardStatus: 'paid', referralRewardPaidAt: ts(), updatedAt: ts() }), { prep: (r) => { r.referralRewardStatus = 'owed'; } }),
  W('referral bonus: back to owed {referralRewardStatus:owed, referralRewardPaidAt:null, updatedAt}', 'referral-rewards-ui.js:183', 'any', () => ({ referralRewardStatus: 'owed', referralRewardPaidAt: null, updatedAt: ts() }), { prep: (r) => { r.referralRewardStatus = 'paid'; r.referralRewardPaidAt = D('2026-11-20T15:00:00Z'); } }),
  W('referral code mint {referralCode, referralCodeCreatedAt}', 'review-engine.js:437', 'any', () => ({ referralCode: 'PAT77', referralCodeCreatedAt: ts() })),
  // ── customer id mint (the one write that reads another document: docPrefixes) ──
  W('customer id mint, own reserved prefix {customerId}', 'dashboard-bootstrap.module.js:4009/4107; customer-bootstrap.module.js:642; data-import.js:596; payment-backfill.js:293', 'any', (c) => ({ customerId: c.prefix + '-0099' }), { prep: (r) => { delete r.customerId; } }),
  W('customer id mint, unreserved prefix {customerId}', 'same writers, tenant with no reserved prefix', 'any', () => ({ customerId: FREE_PREFIX + '-0099' }), { prep: (r) => { delete r.customerId; } }),
  W('customer id re-save, unchanged {customerId: same}', 'lead modal / import re-save', 'any', (c) => ({ customerId: c.rec.customerId, notes: 'same id' }), { prep: (r, c) => { r.customerId = c.prefix + '-0042'; } }),
  // ── project consent, second owner, warranty claim, attic ──
  W('project page consent {projectConsent:{on, by, at}, updatedAt}', 'project-consent.js:144', 'src', (c) => ({ projectConsent: { on: true, by: c.uid, at: ts() }, updatedAt: ts() })),
  W('project page consent removed {projectConsent: deleteField()}', 'rule comment: "(or removed)"; no client writer', 'src', () => ({ projectConsent: deleteField() }), { prep: (r, c) => { r.projectConsent = { on: true, by: c.owner, at: D('2026-11-12T15:00:00Z') }; } }),
  W('second owner name {secondOwnerName, updatedAt}', 'doc-preflight.js:3103', 'ownerOrAdmin', () => ({ secondOwnerName: 'Robin Example', updatedAt: ts() })),
  W('warranty claim opened {openWarrantyClaimId, updatedAt} (batch with the claim row)', 'warranty-claim.js:201', 'any', () => ({ openWarrantyClaimId: 'wc_new_2', updatedAt: ts() })),
  W('warranty claim resolved {openWarrantyClaimId:null, updatedAt} (batch)', 'warranty-claim.js:251', 'any', () => ({ openWarrantyClaimId: null, updatedAt: ts() })),
  W('attic record, scope raised {atticCheck, scope:reroof}', 'attic-panel.js:163', 'any', () => ({ atticCheck: { status: 'inspected', notes: 'two soft spots' }, scope: 'reroof' })),
  W('attic task flag nested {atticCheck.freeCheckTaskCreated}', 'attic-panel.js:204', 'any', () => ({ 'atticCheck.freeCheckTaskCreated': true })),
  W('re-save of server-owned values, unchanged {activeJobId: same, notes}', 'any form that echoes the loaded lead', 'any', (c) => ({ activeJobId: c.rec.activeJobId, notes: 'echo' }), { prep: (r) => { r.activeJobId = 'job_1'; } }),
  // ── a platform admin (role 'admin') skips every validator except the _test freeze: pinned, so a restructure
  //    cannot quietly start (or stop) applying the tenant checks to support staff. Everyone else is denied these. ──
  W('PLATFORM ONLY: reassign userId', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ userId: 'rep8' })),
  W('PLATFORM ONLY: change activeJobId', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ activeJobId: 'job_fix' })),
  W('PLATFORM ONLY: change carePlan and referral money', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ carePlan: { status: 'cancelled' }, referralRewardAmount: 50 })),
  W('PLATFORM ONLY: free-form stageRole and bad schedule value', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ stageRole: 'boss', scheduledStart: '25:00' })),
  W('PLATFORM ONLY: confirmedSource stamped for someone else', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ confirmedSource: 'billboard', confirmedSourceBy: 'someone-else' })),
  W('PLATFORM ONLY: customerId repoint', 'no client writer; the rule\'s platform branch', 'platformOnly', () => ({ customerId: FOREIGN_PREFIX + '-0001' })),
  // ── PINNED CORNERS the rule allows today: a restructure must keep every one (these are where shortcuts change outcomes) ──
  W('PIN: write that repairs a stored invalid schedule time {scheduledStart: 08:00} (stored "8:00")', 'the validators look at the post-write document', 'any', () => ({ scheduledStart: '08:00' }), { prep: (r) => { r.scheduledStart = '8:00'; } }),
  W('PIN: write that repairs a stored invalid stageRole {stageRole: lost} (stored "dead")', 'the validators look at the post-write document', 'any', () => ({ stageRole: 'lost' }), { prep: (r) => { r.stageRole = 'dead'; } }),
  W('PIN: referralRewardStatus "" written onto a lead that has none', 'referralStatusTransitionOk compares with a "" default', 'any', () => ({ referralRewardStatus: '', notes: 'x' }), { prep: (r) => { delete r.referralRewardStatus; } }),
  W('PIN: record with no userId, plain edit by company staff', 'the owner test errors, the company clause still passes', 'staff', () => ({ notes: 'x' }), { prep: (r) => { delete r.userId; } }),
  W('PIN: record with no userId, soft delete by a company_admin', 'ownerSideDeleter passes on the role before it needs the owner uid', 'staffAdmin', () => ({ deleted: true, deletedAt: ts() }), { prep: (r) => { delete r.userId; } }),
  W('PIN: record with no userId, second owner name by a company_admin', 'the company_admin branch does not need the owner uid', 'staffAdmin', () => ({ secondOwnerName: 'Sam', updatedAt: ts() }), { prep: (r) => { delete r.userId; } }),
  W('PIN: record with no userId, confirmedSource by a company_admin', 'confirmedSourceRoleOk passes on the role', 'staffAdmin', (c) => srcAnswer(c), { prep: (r) => { delete r.userId; delete r.confirmedSource; delete r.confirmedSourceNote; delete r.confirmedSourceBy; delete r.confirmedSourceAt; r.adjusterMeetingDate = ''; r.adjusterMeetingStart = ''; r.portalNote = null; } }),
  // ── the permissive side of the checks the must-deny rows pin: valid writes a stricter rule would refuse (repair
  //    round 2026-12-11: each of these was a hole in the suite, a mutant of the rule that refused it passed every cell) ──
  W('PIN: scope changed within a rank {scope: gutters} (stored siding)', 'atticScopeNotLowered is >=, not >: siding and gutters rank alike', 'any', () => ({ scope: 'gutters' }), { prep: (r) => { r.scope = 'siding'; } }),
  W('PIN: scope raised one rank {scope: repair} (stored gutters)', 'atticScopeNotLowered: gutters 1 < repair 2', 'any', () => ({ scope: 'repair' }), { prep: (r) => { r.scope = 'gutters'; } }),
  W('PIN: scope first set on a lead that has none {scope: repair}', 'an absent scope ranks 0, not reroof', 'any', () => ({ scope: 'repair' }), { prep: (r) => { delete r.scope; } }),
  W('PIN: plain edit of a legacy record with no stageRole {notes}', 'stageWriteOk: an absent stageRole is fine', 'any', () => ({ notes: 'edited', updatedAt: ts() }), { prep: (r) => { delete r.stageRole; } }),
  W('PIN: plain edit of a legacy record with no stage {notes}', 'stageWriteOk: an absent stage is fine', 'any', () => ({ notes: 'edited', updatedAt: ts() }), { prep: (r) => { delete r.stage; } }),
  W('PIN: plain edit of a record whose stage and stageRole are null {notes}', 'stageWriteOk: a null stage / stageRole is fine', 'any', () => ({ notes: 'edited', updatedAt: ts() }), { prep: (r) => { r.stage = null; r.stageRole = null; } }),
  W('PIN: stage move into the "new" role {stage:new, stageRole:new}', 'stageWriteOk: new is one of the five roles', 'any', (c) => ({ stage: 'new', stageRole: 'new', updatedAt: ts(), stageStartedAt: ts(), stageHistory: HIST(c, 'new') }), { prep: (r) => { r.stage = 'contacted'; r.stageRole = 'active'; } }),
  W('PIN: customer id mint whose lead-in is lower case, a prefix doc exists under it {customerId: oak-0099}', 'customerIdTenantOk: a lead-in that cannot be a prefix never reaches the lookup', 'any', () => ({ customerId: 'oak-0099' }), { prep: (r) => { delete r.customerId; } }),
  W('PIN: customer id mint whose lead-in is 13 characters, a prefix doc exists under it', 'customerIdTenantOk: a lead-in that cannot be a prefix never reaches the lookup', 'any', () => ({ customerId: 'ABCDEFGHIJKLM-0099' }), { prep: (r) => { delete r.customerId; } }),
  W('PIN: customer id that is not a string {customerId: 4711}', 'customerIdTenantOk: a value that is not a string can never match a prefix, so it passes (the rule comment)', 'any', () => ({ customerId: 4711 }), { prep: (r) => { delete r.customerId; } }),
  W('PIN: open warranty claim id of exactly 60 characters {openWarrantyClaimId}', 'openClaimIdOk: 60 is the longest allowed', 'any', () => ({ openWarrantyClaimId: 'w'.repeat(60), updatedAt: ts() })),
  W('PIN: paperwork stamp of exactly 40 characters {contractFiledAt}', 'paperworkFieldsOk: 40 is the longest allowed', 'any', () => ({ contractFiledAt: 'z'.repeat(40) })),
];

// ── writes that MUST be denied ────────────────────────────────────────────────
// Each: id, why (the reason the rule's own comments give), actors (ids), patch(c), prep.
// control says how the suite proves the deny is caused by THIS write and not by the actor or the record:
//   'plain'  (default) the same actor's plain {notes} edit of the same prepared record is allowed
//   'record' the stored record is itself the reason: the same write on the unprepared record is allowed
//   'none'   the actor / record pairing is the reason (a legacy record staff cannot edit at all)
const X = (id, why, actors, patch, opts) => Object.assign({ id, why, actors, patch, control: 'plain' }, opts || {});
const WRITERS = ['solo', 'adminOwn', 'adminRep', 'manager', 'repOwn'];       // every non-platform class that may update
const SRC_OK = ['solo', 'adminRep'];                                         // may write confirmedSource / projectConsent
const frozen = (field, value, why) => X('change ' + field, why, WRITERS, () => ({ [field]: value, notes: 'x' }));
const storedInvalid = (id, why, prep) => X('PIN stored-invalid: plain edit, ' + id, why, WRITERS, () => ({ notes: 'x' }), { prep, control: 'record' });
// Records that already carry a source answer / are archived, so that a one-key write below changes a real stored key.
const SOURCE_STORED = (r, c) => { r.confirmedSource = 'thumbtack_paid'; r.confirmedSourceNote = null; r.confirmedSourceBy = c.owner; r.confirmedSourceAt = D('2026-11-01T15:00:00Z'); };
const ARCHIVED_STORED = (r) => { r.archived = true; r.archivedAt = D('2026-11-20T15:00:00Z'); r.archivedBy = 'someone'; };
const NOT_ARCHIVED = (r) => { r.archived = false; delete r.archivedAt; delete r.archivedBy; };
const MUST_DENY = [
  frozen('userId', 'someone-else', 'provenance is frozen (userId, companyId)'),
  frozen('companyId', 'co2', 'provenance is frozen (userId, companyId)'),
  X('remove companyId', 'provenance is frozen (a removed key is a changed key)', WRITERS, () => ({ companyId: deleteField(), notes: 'x' })),
  X('set _test', '_test is frozen for every role, platform admin included', WRITERS.concat(['platform']), () => ({ _test: true })),
  X('clear _test', '_test is frozen for every role, platform admin included', WRITERS.concat(['platform']), () => ({ _test: false }), { prep: (r) => { r._test = true; } }),
  X('remove _test', '_test is frozen for every role, platform admin included', WRITERS.concat(['platform']), () => ({ _test: deleteField() }), { prep: (r) => { r._test = true; } }),
  X('change activeJobId', 'activeJobId is server-owned', WRITERS, () => ({ activeJobId: 'job_other' })),
  X('set activeJobId on a lead without one', 'activeJobId is server-owned', WRITERS, () => ({ activeJobId: 'job_new' }), { prep: (r) => { delete r.activeJobId; } }),
  X('remove activeJobId', 'activeJobId is server-owned', WRITERS, () => ({ activeJobId: deleteField() }), { prep: (r) => { r.activeJobId = 'job_1'; } }),
  frozen('paymentBackfill', true, 'paymentBackfill is set once at create'),
  // The finished-job lock (functions/job-lock.js, 2026-12-29).
  X('change lockedJobs', 'lockedJobs is server-owned, the platform admin included', WRITERS.concat(['platform']), () => ({ lockedJobs: ['job_1'] })),
  X('clear lockedJobs', 'only the logged unlock lifts a lock', WRITERS.concat(['platform']), () => ({ lockedJobs: [] }), { prep: (r) => { r.activeJobId = 'job_1'; r.lockedJobs = ['job_1']; } }),
  ...['jobChecklist', 'roofCheckList', 'afterChecklist'].map((f) => X('change ' + f + ' on a locked job', 'a locked job keeps its checklists', WRITERS.concat(['platform']),
    () => ({ [f]: { forged: true } }), { prep: (r) => { r.activeJobId = 'job_1'; r.lockedJobs = ['job_1']; } })),
  frozen('carePlan', { status: 'active', tier: 'gold' }, 'carePlan is server-owned'),
  frozen('atticScopeFloor', 'none', 'atticScopeFloor is server-owned'),
  frozen('stripeCustomerId', 'cus_evil', 'stripeCustomerId is server-only'),
  ...['tcpaConsent', 'tcpaConsentAt', 'tcpaConsentText', 'tcpaConsentSource', 'tcpaConsentIp', 'tcpaConsentVersion'].map((f) => frozen(f, 'forged', 'texting consent evidence is server-captured')),
  ...['webLead', 'publicLeadKind', 'publicLeadCollection', 'publicLeadId', 'calcomBookingId', 'backfilledBy'].map((f) => frozen(f, 'forged', 'intake provenance is server-only')),
  ...['referralRewardAmount', 'referralAttributedAt', 'referrerLeadId', 'referralDocId', 'referralRewardOwedAt', 'referredBy', 'referralCodeInvalid', 'referralRewardJobCount'].map((f) => frozen(f, 999, 'server-owned referral money field')),
  X('referralRewardStatus forged pending to owed', 'only owed<->paid is a client transition', WRITERS, () => ({ referralRewardStatus: 'owed' }), { prep: (r) => { r.referralRewardStatus = 'pending'; } }),
  X('referralRewardStatus owed reset to pending', 'only owed<->paid is a client transition', WRITERS, () => ({ referralRewardStatus: 'pending' }), { prep: (r) => { r.referralRewardStatus = 'owed'; } }),
  X('referralRewardStatus set to paid on a lead with none', 'only owed<->paid is a client transition', WRITERS, () => ({ referralRewardStatus: 'paid' }), { prep: (r) => { delete r.referralRewardStatus; } }),
  X('customerId repointed', 'customerId is write-once', WRITERS, (c) => ({ customerId: c.prefix + '-0001' }), { prep: (r, c) => { r.customerId = c.prefix + '-0042'; } }),
  X('customerId removed', 'customerId is write-once (a removed id reads as blank, not as the stored one)', WRITERS, () => ({ customerId: deleteField() }), { prep: (r, c) => { r.customerId = c.prefix + '-0042'; } }),
  X("customerId minted with another tenant's reserved prefix", 'customerIdTenantOk', WRITERS, () => ({ customerId: FOREIGN_PREFIX + '-0001' }), { prep: (r) => { delete r.customerId; } }),
  X('secondOwnerName by a manager on a rep record', 'owner or company_admin only', ['manager'], () => ({ secondOwnerName: 'Wrong Name' })),
  X('scope lowered reroof to repair', 'the scope is never lowered by a client', WRITERS, () => ({ scope: 'repair' }), { prep: (r) => { r.scope = 'reroof'; } }),
  X('scope set to a non-string', 'the scope is never lowered by a client', WRITERS, () => ({ scope: 5 }), { prep: (r) => { r.scope = 'repair'; } }),
  X('scope removed from a repair', 'the scope is never lowered by a client (removed reads as none)', WRITERS, () => ({ scope: deleteField() }), { prep: (r) => { r.scope = 'repair'; } }),
  X('stageRole outside the five roles', 'stageWriteOk', WRITERS, () => ({ stage: 'closed', stageRole: 'boss' })),
  X('stage empty string', 'stageWriteOk', WRITERS, () => ({ stage: '' })),
  X('stage over 60 chars', 'stageWriteOk', WRITERS, () => ({ stage: 's'.repeat(61) })),
  X('stage a number', 'stageWriteOk', WRITERS, () => ({ stage: 7 })),
  ...['contractFiledAt', 'permitFiledAt', 'aobFiledAt', 'warrantyCertFiledAt', 'cocFiledAt'].map((f) => X(f + ' over 40 chars', 'paperworkFieldsOk', WRITERS, () => ({ [f]: 'z'.repeat(41) }))),
  X('contractFiledAt a boolean', 'paperworkFieldsOk', WRITERS, () => ({ contractFiledAt: true })),
  X('cocFiledAt a number', 'paperworkFieldsOk', WRITERS, () => ({ cocFiledAt: 20261109 })),
  X('permitFiledAt a short list', 'paperworkFieldsOk needs a string (a list also has a size)', WRITERS, () => ({ permitFiledAt: ['a', 'b'] })),
  X('confirmedSource by a manager', 'owner side only', ['manager', 'managerOwn'], (c) => srcAnswer(c)),
  X('confirmedSource by a sales_rep on their own record', 'owner side only', ['repOwn'], (c) => srcAnswer(c)),
  X('confirmedSource cleared by a manager', 'owner side only', ['manager'], (c) => srcAnswer(c, { confirmedSource: null }), { prep: (r) => { r.confirmedSource = 'thumbtack_paid'; } }),
  X('confirmedSource unknown value', 'confirmedSourceShapeOk', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'billboard' })),
  X('confirmedSource a number', 'confirmedSourceShapeOk', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 7 })),
  X('confirmedSourceNote over 300 chars', 'confirmedSourceShapeOk', SRC_OK, (c) => srcAnswer(c, { confirmedSourceNote: 'n'.repeat(301) })),
  X('confirmedSourceBy someone else', 'confirmedSourceShapeOk', SRC_OK, (c) => srcAnswer(c, { confirmedSourceBy: 'someone-else' })),
  X('confirmedSourceAt backdated', 'confirmedSourceShapeOk', SRC_OK, (c) => srcAnswer(c, { confirmedSourceAt: new Date('2026-01-01T00:00:00Z') })),
  X('confirmedSourceNote alone, no By/At', 'confirmedSourceShapeOk', SRC_OK, () => ({ confirmedSourceNote: 'sneaky' }), { prep: (r) => { delete r.confirmedSourceBy; delete r.confirmedSourceAt; delete r.confirmedSource; delete r.confirmedSourceNote; } }),
  X('openWarrantyClaimId over 60 chars', 'openClaimIdOk', WRITERS, () => ({ openWarrantyClaimId: 'w'.repeat(61) })),
  X('openWarrantyClaimId a map', 'openClaimIdOk', WRITERS, () => ({ openWarrantyClaimId: { id: 'x' } })),
  X('projectConsent by a manager', 'owner side only', ['manager', 'managerOwn'], (c) => ({ projectConsent: { on: true, by: c.uid, at: ts() } })),
  X('projectConsent by a sales_rep on their own record', 'owner side only', ['repOwn'], (c) => ({ projectConsent: { on: true, by: c.uid, at: ts() } })),
  X('projectConsent removed by a manager', 'owner side only (a removed key is a changed key)', ['manager', 'managerOwn'], () => ({ projectConsent: deleteField() }), { prep: (r, c) => { r.projectConsent = { on: true, by: c.owner, at: D('2026-11-12T15:00:00Z') }; } }),
  X('projectConsent with an extra key', 'projectConsentWriteOk shape', SRC_OK, (c) => ({ projectConsent: { on: true, by: c.uid, at: ts(), note: 'x' } })),
  X('projectConsent by someone else', 'projectConsentWriteOk shape', SRC_OK, () => ({ projectConsent: { on: true, by: 'someone-else', at: ts() } })),
  X('projectConsent backdated', 'projectConsentWriteOk shape', SRC_OK, (c) => ({ projectConsent: { on: true, by: c.uid, at: new Date('2026-01-01T00:00:00Z') } })),
  X('projectConsent.on not a bool', 'projectConsentWriteOk shape', SRC_OK, (c) => ({ projectConsent: { on: 'yes', by: c.uid, at: ts() } })),
  X('projectConsent a string', 'projectConsentWriteOk shape', SRC_OK, () => ({ projectConsent: 'yes' })),
  X('manager soft-deletes a rep record', 'managers do not delete leads', ['manager'], () => ({ deleted: true, deletedAt: ts() })),
  X('manager soft-deletes their own record', 'managers do not delete leads, not even their own', ['managerOwn'], () => ({ deleted: true, deletedAt: ts() })),
  X('manager restores from the bin', 'restore is held to the same writers', ['manager', 'managerOwn'], () => ({ deleted: false, deletedAt: null }), { prep: (r) => { r.deleted = true; r.deletedAt = D('2026-11-20T15:00:00Z'); } }),
  X('manager sets isDeleted', 'isDeleted is a soft-delete marker', ['manager', 'managerOwn'], () => ({ isDeleted: true })),
  X('manager sets e2eTestData', 'e2eTestData is a soft-delete marker', ['manager', 'managerOwn'], () => ({ e2eTestData: true })),
  X('manager sets deletedAt only', 'deletedAt is a soft-delete marker', ['manager'], () => ({ deletedAt: ts() })),
  X('deleted set to a string', '`deleted` must be a bool', ['solo', 'adminRep', 'repOwn'], () => ({ deleted: 'yes', deletedAt: ts() })),
  X('deleted set to a number', '`deleted` must be a bool', ['solo', 'adminRep', 'repOwn'], () => ({ deleted: 1 })),
  X('archive without archivedBy', 'archiveWriteOk shape', WRITERS, () => ({ archived: true, archivedAt: ts() }), { prep: (r) => { delete r.archivedBy; delete r.archivedAt; r.archived = false; } }),
  X('archive stamped as someone else', 'archiveWriteOk shape', WRITERS, () => ({ archived: true, archivedAt: ts(), archivedBy: 'someone-else' })),
  X('archive backdated', 'archiveWriteOk shape', WRITERS, (c) => ({ archived: true, archivedAt: new Date('2026-01-01T00:00:00Z'), archivedBy: c.uid })),
  X('archived set to a string', 'archiveWriteOk shape', WRITERS, (c) => ({ archived: 'yes', archivedAt: ts(), archivedBy: c.uid })),
  X('un-archive leaving archivedAt', 'archiveWriteOk shape', WRITERS, () => ({ archived: false, archivedBy: null }), { prep: (r) => { r.archived = true; r.archivedAt = D('2026-11-20T15:00:00Z'); r.archivedBy = 'someone'; } }),
  X('archivedBy changed alone', 'archiveWriteOk shape', WRITERS, () => ({ archivedBy: 'someone-else' }), { prep: (r) => { r.archived = true; r.archivedAt = D('2026-11-20T15:00:00Z'); r.archivedBy = 'someone'; } }),
  X('scheduledStart 25:00', 'scheduleWindowOk', WRITERS, () => ({ scheduledStart: '25:00' })),
  X('scheduledStart a number', 'scheduleWindowOk', WRITERS, () => ({ scheduledStart: 800 })),
  X('scheduledEndDate not a date', 'scheduleWindowOk', WRITERS, () => ({ scheduledEndDate: 'next week' })),
  X('scheduledWeek not a date', 'scheduleWindowOk', WRITERS, () => ({ scheduledWeek: '2026-W50' })),
  X('scheduledDurationMin 0', 'scheduleWindowOk', WRITERS, () => ({ scheduledDurationMin: 0 })),
  X('scheduledDurationMin 1441', 'scheduleWindowOk', WRITERS, () => ({ scheduledDurationMin: 1441 })),
  X('scheduledDurationMin a float', 'scheduleWindowOk', WRITERS, () => ({ scheduledDurationMin: 90.5 })),
  X('scheduledDurationMin a string', 'scheduleWindowOk', WRITERS, () => ({ scheduledDurationMin: '480' })),
  X('adjusterMeetingDate not a date', 'scheduleWindowOk', WRITERS, () => ({ adjusterMeetingDate: '12/16/2026' })),
  X('adjusterMeetingStart not a time', 'scheduleWindowOk', WRITERS, () => ({ adjusterMeetingStart: '10am' })),
  X('portalNote with an extra key', 'portalNoteOk', WRITERS, () => ({ portalNote: { text: 'hi', atMs: 1, by: 'x' } })),
  X('portalNote empty text', 'portalNoteOk', WRITERS, () => ({ portalNote: { text: '', atMs: 1 } })),
  X('portalNote over 160 chars', 'portalNoteOk', WRITERS, () => ({ portalNote: { text: 't'.repeat(161), atMs: 1 } })),
  X('portalNote atMs a string', 'portalNoteOk', WRITERS, () => ({ portalNote: { text: 'hi', atMs: 'now' } })),
  X('portalNote a string', 'portalNoteOk', WRITERS, () => ({ portalNote: 'hi' })),
  X('portalNote missing text', 'portalNoteOk', WRITERS, () => ({ portalNote: { atMs: 1 } })),
  X('company staff edit a legacy record with no companyId they do not own', 'legacy docs stay owner-only', ['adminRep', 'manager'], () => ({ notes: 'x' }), { prep: (r) => { delete r.companyId; }, control: 'none' }),
  X('company staff edit a record whose companyId is null', 'the company clause needs a non-null companyId', ['adminRep', 'manager'], () => ({ notes: 'x' }), { prep: (r) => { r.companyId = null; }, control: 'none' }),
  // ── repair round 2026-12-11: protections whose lines could be deleted or loosened with every cell still green ──
  // The scope: a string, and never lowered. Ranks: reroof 3, repair 2, siding and gutters 1, anything else 0.
  X('scope lowered repair to siding', 'the scope is never lowered by a client (repair 2 > siding 1)', WRITERS, () => ({ scope: 'siding' }), { prep: (r) => { r.scope = 'repair'; } }),
  X('scope lowered siding to other', 'the scope is never lowered by a client (siding 1 > anything else 0)', WRITERS, () => ({ scope: 'other' }), { prep: (r) => { r.scope = 'siding'; } }),
  X('scope lowered gutters to other', 'the scope is never lowered by a client (gutters 1 > anything else 0)', WRITERS, () => ({ scope: 'other' }), { prep: (r) => { r.scope = 'gutters'; } }),
  X('scope set to null on a lead with none', 'the scope must be a string', WRITERS, () => ({ scope: null }), { prep: (r) => { delete r.scope; } }),
  X('scope set to a number on a lead with none', 'the scope must be a string', WRITERS, () => ({ scope: 5 }), { prep: (r) => { delete r.scope; } }),
  X('scope set to a map on a lead with none', 'the scope must be a string', WRITERS, () => ({ scope: { level: 'repair' } }), { prep: (r) => { delete r.scope; } }),
  X('scope set to a list on a lead with none', 'the scope must be a string', WRITERS, () => ({ scope: ['repair'] }), { prep: (r) => { delete r.scope; } }),
  // The source answer travels as four keys that move together; a write that touches ONE of them is still checked.
  X('confirmedSource changed alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSource: 'google' }), { prep: SOURCE_STORED }),
  X('confirmedSource removed alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSource: deleteField() }), { prep: SOURCE_STORED }),
  X('confirmedSourceBy changed alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSourceBy: 'someone-else' }), { prep: SOURCE_STORED }),
  X('confirmedSourceBy removed alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSourceBy: deleteField() }), { prep: SOURCE_STORED }),
  X('confirmedSourceAt backdated alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSourceAt: new Date('2026-01-01T00:00:00Z') }), { prep: SOURCE_STORED }),
  X('confirmedSourceAt removed alone', 'confirmedSourceWriteOk guards all four keys', WRITERS, () => ({ confirmedSourceAt: deleteField() }), { prep: SOURCE_STORED }),
  // ...and the same for the three archive keys.
  X('archived true alone, no archivedBy / archivedAt stamp', 'archiveWriteOk: archiving stamps who and when', WRITERS, () => ({ archived: true }), { prep: NOT_ARCHIVED }),
  X('archived removed alone', 'archiveWriteOk guards all three keys', WRITERS, () => ({ archived: deleteField() }), { prep: ARCHIVED_STORED }),
  X('archivedAt changed alone', 'archiveWriteOk guards all three keys', WRITERS, () => ({ archivedAt: new Date('2026-01-01T00:00:00Z') }), { prep: ARCHIVED_STORED }),
  X('archivedAt removed alone', 'archiveWriteOk guards all three keys', WRITERS, () => ({ archivedAt: deleteField() }), { prep: ARCHIVED_STORED }),
  X('archivedBy removed alone', 'archiveWriteOk guards all three keys', WRITERS, () => ({ archivedBy: deleteField() }), { prep: ARCHIVED_STORED }),
  X('un-archive leaving archivedBy', 'archiveWriteOk: un-archiving clears both stamps', WRITERS, () => ({ archived: false, archivedAt: null }), { prep: ARCHIVED_STORED }),
  // A value of the wrong TYPE that a length test alone would pass (a map or a list has a size too).
  X('stage a map', 'stageWriteOk: the stage is a string', WRITERS, () => ({ stage: { a: 1 } })),
  X('stage a list', 'stageWriteOk: the stage is a string', WRITERS, () => ({ stage: ['a'] })),
  X('confirmedSourceNote a map', 'confirmedSourceShapeOk: the note is a string', SRC_OK, (c) => srcAnswer(c, { confirmedSourceNote: { a: 1 } })),
  X('confirmedSourceNote a list', 'confirmedSourceShapeOk: the note is a string', SRC_OK, (c) => srcAnswer(c, { confirmedSourceNote: ['a'] })),
  X('portalNote text a map', 'portalNoteOk: the text is a string', WRITERS, () => ({ portalNote: { text: { a: 1 }, atMs: 1 } })),
  X('portalNote text a list', 'portalNoteOk: the text is a string', WRITERS, () => ({ portalNote: { text: ['a'], atMs: 1 } })),
  // Who may answer the source: a role-less owner whose companyId claim is their own uid (a solo operator), a
  // company_admin, a platform admin. Not an owner whose claim is someone else's / null, and not a manager or
  // sales_rep whose claim happens to be their own uid.
  X('confirmedSource answer by an owner whose companyId claim is not their own uid', 'confirmedSourceRoleOk: a solo operator carries no foreign companyId claim', ['soloOtherCo', 'soloNullCo'], (c) => srcAnswer(c)),
  X('confirmedSource answer plus an innocent edit, by the same accounts', 'confirmedSourceRoleOk: a solo operator carries no foreign companyId claim', ['soloOtherCo', 'soloNullCo'], (c) => srcAnswer(c, { notes: 'edited', updatedAt: ts() })),
  X('confirmedSource answer by a manager or sales_rep whose companyId claim is their own uid', 'confirmedSourceRoleOk: only an account with no role claim is a solo operator', ['mgrSelfCo', 'repSelfCo'], (c) => srcAnswer(c)),
  X('confirmedSource answer plus an innocent edit, by a manager or sales_rep with their own uid as claim', 'confirmedSourceRoleOk: only an account with no role claim is a solo operator', ['mgrSelfCo', 'repSelfCo'], (c) => srcAnswer(c, { notes: 'edited', updatedAt: ts() })),
  X('projectConsent by an owner whose claims are not a solo operator\'s', 'projectConsentWriteOk shares confirmedSourceRoleOk', ['soloOtherCo', 'soloNullCo', 'mgrSelfCo', 'repSelfCo'], (c) => ({ projectConsent: { on: true, by: c.uid, at: ts() }, updatedAt: ts() })),
  // The staff branch (company_admin / manager of the lead's company) needs a lead with a companyId; null is not one.
  // (control 'none': these accounts can edit no lead but their own, see the owner-side rows in the writer table.)
  X('company staff with a null companyId claim edit a record whose companyId is null', 'the staff clause needs a non-null companyId (null == null is true)', ['mgrNullCo', 'adminNullCo'], () => ({ notes: 'x' }), { control: 'none' }),
  X('account with a companyId claim but no role edits a company record it does not own', 'no role claim is not company staff', ['roleLessCo'], () => ({ notes: 'x' }), { control: 'none' }),
  // Shapes that are close to valid: the regexes match the whole string, so a stray lead-in character is refused too.
  X('scheduledStart with a stray lead-in character', 'scheduleWindowOk: HH:MM, matched against the whole string', WRITERS, () => ({ scheduledStart: 'x09:30' })),
  X('scheduledEndDate with a stray lead-in character', 'scheduleWindowOk: YYYY-MM-DD, matched against the whole string', WRITERS, () => ({ scheduledEndDate: 'x2026-12-01' })),
  // ── PINNED CORNERS the rule denies today: a plain edit of a record whose STORED value already fails a validator.
  //    The validators check the post-write document, so every client edit of such a record is refused until the same
  //    write repairs the value. A restructure that only ran a validator when its field changed would start allowing
  //    these: that is a behaviour change, not an equivalent rewrite. ──
  storedInvalid('stored stageRole "dead"', 'stageWriteOk checks the post-write document', (r) => { r.stageRole = 'dead'; }),
  storedInvalid('stored stage ""', 'stageWriteOk checks the post-write document', (r) => { r.stage = ''; }),
  storedInvalid('stored contractFiledAt is a Timestamp', 'paperworkFieldsOk checks the post-write document', (r) => { r.contractFiledAt = D('2026-10-22T15:00:00Z'); }),
  storedInvalid('stored cocFiledAt is a 2-item list', 'paperworkFieldsOk needs a string (a list also has a size)', (r) => { r.cocFiledAt = ['a', 'b']; }),
  storedInvalid('stored scheduledStart "8:00"', 'scheduleWindowOk checks the post-write document', (r) => { r.scheduledStart = '8:00'; }),
  storedInvalid('stored scheduledStart a number', 'scheduleWindowOk checks the post-write document', (r) => { r.scheduledStart = 800; }),
  storedInvalid('stored scheduledDurationMin 0', 'scheduleWindowOk checks the post-write document', (r) => { r.scheduledDurationMin = 0; }),
  storedInvalid('stored adjusterMeetingDate "12/16/2026"', 'scheduleWindowOk checks the post-write document', (r) => { r.adjusterMeetingDate = '12/16/2026'; }),
  storedInvalid('stored scheduledWeek "2026-W50"', 'scheduleWindowOk checks the post-write document', (r) => { r.scheduledWeek = '2026-W50'; }),
  storedInvalid('stored portalNote a string', 'portalNoteOk checks the post-write document', (r) => { r.portalNote = 'hi'; }),
  storedInvalid('stored openWarrantyClaimId a number', 'openClaimIdOk checks the post-write document', (r) => { r.openWarrantyClaimId = 7; }),
  storedInvalid('stored customerId is NaN', 'writeOnce compares the value with itself; NaN is never equal', (r) => { r.customerId = NaN; }),
  X('PIN stored-invalid: ESTIMATE stamp-back on a record whose stored scheduledStart is "8:00"', 'same: the estimate link is refused on such a record', WRITERS, () => ({ primaryEstimateId: 'est_new', lastEstimateAt: ts(), jobValue: 21400 }), { prep: (r) => { r.scheduledStart = '8:00'; }, control: 'record' }),
  X('PIN: record with no userId, plain edit by a solo owner or a rep', 'the owner test errors and no company clause applies', ['solo', 'repOwn'], () => ({ notes: 'x' }), { prep: (r) => { delete r.userId; }, control: 'none' }),
  X('PIN: record with no userId, soft delete by a manager', 'delete is owner side only', ['manager'], () => ({ deleted: true, deletedAt: ts() }), { prep: (r) => { delete r.userId; } }),
  // ── main since 2026-12-10: #3424 (a referrer name, nine more sources, one whole-string pattern); #3461 dropped Yelp, back 2026-12-16 ──
  X('confirmedSourceReferrer on a source that is not Door knock or Referral', 'confirmedSourceShapeOk: a referrer only with door_knock / referral (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'thumbtack_paid', confirmedSourceReferrer: 'Pat Neighbor' })),
  X('confirmedSourceReferrer on an answer that clears the source', 'confirmedSourceShapeOk: a referrer only with door_knock / referral (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: null, confirmedSourceReferrer: 'Pat Neighbor' })),
  X('confirmedSourceReferrer over 100 chars', 'confirmedSourceShapeOk: 100 at most (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: 'r'.repeat(101) })),
  X('confirmedSourceReferrer a number', 'confirmedSourceShapeOk: a string (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: 7 })),
  X('confirmedSourceReferrer a list', 'confirmedSourceShapeOk: a string, and a list has a size too (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: ['Pat'] })),
  X('confirmedSourceReferrer a map', 'confirmedSourceShapeOk: a string, and a map has a size too (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: { name: 'Pat' } })),
  X('confirmedSourceReferrer by a manager', 'owner side only (#3424)', ['manager', 'managerOwn'], (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: 'Pat Neighbor' })),
  X('confirmedSourceReferrer by a sales_rep on their own record', 'owner side only (#3424)', ['repOwn'], (c) => srcAnswer(c, { confirmedSource: 'referral', confirmedSourceReferrer: 'Pat Neighbor' })),
  X('confirmedSourceReferrer changed alone', 'confirmedSourceWriteOk guards the referrer key too (#3424)', WRITERS, () => ({ confirmedSourceReferrer: 'Someone Else' }), { prep: REFERRER_STORED }),
  X('confirmedSourceReferrer removed alone', 'confirmedSourceWriteOk guards the referrer key too (#3424)', WRITERS, () => ({ confirmedSourceReferrer: deleteField() }), { prep: REFERRER_STORED }),
  X('confirmedSourceReferrer added alone to an answered lead', 'confirmedSourceWriteOk guards the referrer key too (#3424)', WRITERS, () => ({ confirmedSourceReferrer: 'Pat Neighbor' }), { prep: SOURCE_STORED }),
  X('source changed to Google while the stored referrer stays', 'confirmedSourceShapeOk reads the post-write document: the old referrer would sit on Google (#3424; the client sends null, lead-source-fixer.js:271)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'google' }), { prep: REFERRER_STORED }),
  X('confirmedSource "yelp" with a referrer', 'confirmedSourceShapeOk: a referrer only with door_knock / referral (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'yelp', confirmedSourceReferrer: 'Pat Neighbor' })),
  X('confirmedSource "Yelp" in capitals', 'confirmedSourceShapeOk: the keys are lower case', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'Yelp' })),
  // The nine added sources and the old ones are ONE pattern now (matches() tests the whole string): near misses are refused.
  X('confirmedSource with a trailing newline', 'confirmedSourceShapeOk: a whole-string pattern, so "referral\\n" is not "referral" (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral\n' })),
  X('confirmedSource with a leading space', 'confirmedSourceShapeOk: a whole-string pattern (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: ' google_lsa' })),
  X('confirmedSource in capitals', 'confirmedSourceShapeOk: the keys are lower case (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'Referral' })),
  X('confirmedSource an empty string', 'confirmedSourceShapeOk: "" is not a source, and not null either (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: '' })),
  X('confirmedSource two sources joined', 'confirmedSourceShapeOk: one whole key, not two (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'referral|google' })),
  X('confirmedSource a prefix of a source', 'confirmedSourceShapeOk: a whole-string pattern (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'google_' })),
  X('confirmedSource a source with a tail', 'confirmedSourceShapeOk: a whole-string pattern (#3424)', SRC_OK, (c) => srcAnswer(c, { confirmedSource: 'otherwise' })),
];

module.exports = {
  findLeadsUpdate, withExtraExpressions,
  PREFIX_OF, FOREIGN_PREFIX, FREE_PREFIX, tenantDocs,
  FULLNESS, record, ACTORS, expectAllow, contextFor,
  WRITES, MUST_DENY,
};

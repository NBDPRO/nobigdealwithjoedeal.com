/**
 * functions/tenant-text-sender-logic.js — each company's OWN texting sender
 * (pure logic: no Firestore, no network). 2026-12-12.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Why: since S0 (#3291, 2026-11-26) every company but NBD answers
 * `no_own_sender` — one Twilio number and one A2P campaign (NBD's) served the
 * whole platform, and texting another business's customers under NBD's brand
 * breaks the A2P rules for platforms. This module is the model for the fix the
 * guardrail plan picked (documentation/projects/REVIEW-ASK-MULTITENANT-
 * GUARDRAIL-PLAN-2026-11-26.md §2, route (a)): one Twilio SUBACCOUNT per
 * company under a NEW, separate ISV parent account, holding that company's own
 * Secondary Customer Profile, A2P Messaging Profile, Brand (its own EIN),
 * Messaging Service, campaign and number. NBD's account, brand, campaign and
 * number are never touched and never read from here.
 *
 * The record: text_senders/{companyId} — admin-SDK only (firestore.rules), so
 * no company can write its own status, SIDs or number. The company's answers
 * arrive through the textSender callable (validated here), and every Twilio
 * step is run by a PLATFORM admin, one step at a time; a step that costs money
 * needs the admin to confirm that step by name.
 *
 * Twilio's ISV guide (Standard / Low-Volume Standard brands, checked
 * 2026-12-12): twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv-api
 * and .../collect-business-info for the allowed values below.
 */
'use strict';

const COLLECTION = 'text_senders';
const AUDIT_COLLECTION = 'text_sender_audit';

// ── Twilio's own constants (from the ISV guide) ─────────────────────────────
const SECONDARY_PROFILE_POLICY_SID = 'RNdfbf3fae0e1107f8aded0e7cead80bf5';
const A2P_TRUST_PRODUCT_POLICY_SID = 'RNb0d4771c2c98518d916a3d4cd70a8f8b';

const BUSINESS_TYPES = Object.freeze(['Corporation', 'Limited Liability Corporation', 'Partnership', 'Co-operative', 'Non-profit Corporation']);
const JOB_POSITIONS = Object.freeze(['CEO', 'GM', 'VP', 'Director', 'CFO', 'General Counsel', 'Other']);
const COMPANY_TYPES = Object.freeze(['private', 'public', 'non-profit']);
const BUSINESS_INDUSTRY = 'CONSTRUCTION';
const US_STATES = new Set(('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' '));

// The campaign use case. A platform choice, not a company's (plan T2: Twilio
// support to confirm which fits rep replies + project updates best).
const CAMPAIGN_USECASE = 'CUSTOMER_CARE';

// ── The provisioning steps, in order ────────────────────────────────────────
// cost: what Twilio charges for the step (plan §2, Twilio's Aug 2025 table —
// check the live price page). A step with cost is run only when the platform
// admin confirms that step by name (adminRunStep { confirmCost: '<step>' }).
const STEPS = Object.freeze([
  { key: 'subaccount', label: 'Create the company\'s Twilio subaccount', cost: null },
  { key: 'customerProfile', label: 'Submit the business profile (Trust Hub)', cost: null },
  { key: 'trustProduct', label: 'Submit the A2P messaging profile (Trust Hub)', cost: null },
  { key: 'brand', label: 'Register the brand with the carriers', cost: '$46.00 one time, billed to the company (standard brand with vetting)' },
  { key: 'messagingService', label: 'Create the Messaging Service', cost: null },
  { key: 'campaign', label: 'Submit the texting campaign', cost: '$15.00 one time, then $10.00 a month once approved, billed to the company' },
  { key: 'number', label: 'Buy the number and attach it', cost: '$1.15 a month, billed to the company from the day it is bought' },
]);
const STEP_KEYS = STEPS.map((s) => s.key);
const PAID_STEPS = new Set(STEPS.filter((s) => s.cost).map((s) => s.key));

// ── Who pays: the company does (Joe, 2026-12-12: "Roofer pays") ─────────────
// Twilio bills the ISV parent for each company's brand, campaign and number.
// Each company is billed back exactly those fees, at Twilio's list price, on
// its own NBD Pro bill (a Stripe invoice item on its platform subscription).
// No markup. Amounts in cents, from the plan's Aug 2025 table (standard
// brand): CHECK twilio.com/en-us/sms/pricing/us before the switches go on, and
// bump FEES_VERSION whenever a figure changes, so every company accepts the
// new figures before anything more is billed.
const FEES_VERSION = '2026-12-12';
const FEES_COLLECTION = 'text_sender_fees';
const FEES = Object.freeze({
  brand: Object.freeze({ label: 'Brand registration with the carriers', oneTimeCents: 4600, monthlyCents: 0 }),
  campaign: Object.freeze({ label: 'Texting campaign review and upkeep', oneTimeCents: 1500, monthlyCents: 1000 }),
  number: Object.freeze({ label: 'Your texting number', oneTimeCents: 0, monthlyCents: 115 }),
});
const BILLABLE_SUB_STATUSES = new Set(['active', 'trialing']);

/** YYYY-MM in UTC: the month a recurring fee is for. */
function monthKey(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}

function dollars(cents) { return '$' + (cents / 100).toFixed(2); }

/**
 * The fee lines a paid step bills when it runs for real: the one-time fee,
 * and the number's first month (Twilio charges it at purchase). The campaign's
 * monthly fee starts with the monthly run once the carriers approve it.
 * feeKey is the line's id: each is billed at most once.
 */
function feeLinesForStep(step, nowMs) {
  const f = FEES[step];
  if (!f) return [];
  const out = [];
  if (f.oneTimeCents) out.push({ feeKey: step + '__setup', step, kind: 'one_time', amountCents: f.oneTimeCents, description: 'Texting setup: ' + f.label.toLowerCase() + ' (Twilio fee, ' + dollars(f.oneTimeCents) + ')' });
  if (step === 'number' && f.monthlyCents) out.push(monthlyLine('number', monthKey(nowMs)));
  return out;
}

function monthlyLine(step, month) {
  const f = FEES[step];
  return { feeKey: step + '__' + month, step, kind: 'monthly', month, amountCents: f.monthlyCents, description: 'Texting, ' + month + ': ' + f.label.toLowerCase() + ' (Twilio fee, ' + dollars(f.monthlyCents) + ' a month)' };
}

/**
 * The recurring lines for one month: the campaign once the carriers have
 * VERIFIED it, the number once it is bought. A suspended sender still pays:
 * Twilio keeps charging for a held number and campaign until they are released.
 */
function monthlyLinesFor(doc, nowMs) {
  const d = doc || {};
  const month = monthKey(nowMs);
  const out = [];
  if (String(stepState(d, 'campaign').status || '').toUpperCase() === 'VERIFIED') out.push(monthlyLine('campaign', month));
  if (stepState(d, 'number').done === true) out.push(monthlyLine('number', month));
  return out;
}

/**
 * May this company be billed? It accepted today's fee figures, and its NBD
 * Pro plan is a card-billed Stripe subscription in good standing (a fee is an
 * invoice item on that subscription). Checked before any paid step runs for
 * real, so nothing is bought that the company cannot be billed for.
 */
function billingReady(doc, sub) {
  const app = (doc && doc.application) || {};
  if (app.feesVersion !== FEES_VERSION) return { ok: false, reason: 'fees_not_accepted' };
  const s = sub || {};
  if (!/^cus_[A-Za-z0-9]+$/.test(String(s.stripeCustomerId || '')) || !/^sub_[A-Za-z0-9]+$/.test(String(s.stripeSubscriptionId || ''))) return { ok: false, reason: 'no_card_plan' };
  if (!BILLABLE_SUB_STATUSES.has(String(s.status || '').toLowerCase())) return { ok: false, reason: 'plan_not_in_good_standing' };
  return { ok: true, customer: s.stripeCustomerId, subscription: s.stripeSubscriptionId };
}

/** The fee table as the company's form shows it. */
function feesView() {
  return {
    version: FEES_VERSION,
    lines: Object.keys(FEES).map((k) => ({ step: k, label: FEES[k].label, oneTimeCents: FEES[k].oneTimeCents, monthlyCents: FEES[k].monthlyCents })),
    oneTimeCents: Object.keys(FEES).reduce((n, k) => n + FEES[k].oneTimeCents, 0),
    monthlyCents: Object.keys(FEES).reduce((n, k) => n + FEES[k].monthlyCents, 0),
  };
}

// Overall status of a company's sender.
//   none        nothing asked for
//   applied     the company sent its answers; waits for a platform admin
//   approved    a platform admin checked the answers; steps may run
//   provisioning some steps done
//   in_review   every step submitted; the carriers are reviewing brand/campaign
//   active      campaign approved and the number attached: texts may go
//   failed      Twilio or the carriers refused a step (reason kept)
//   suspended   a platform admin stopped the sender (texts refused)
const STATUSES = Object.freeze(['none', 'applied', 'approved', 'provisioning', 'in_review', 'active', 'failed', 'suspended']);

// ── Validation of the company's answers ─────────────────────────────────────

function str(v, max) {
  if (typeof v !== 'string') return '';
  // Control characters out, whitespace squeezed.
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max + 1);
}

function digits(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

/** +1XXXXXXXXXX for a 10-digit US number, '' otherwise. */
function e164(v) {
  const d = digits(v);
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? '+1' + ten : '';
}

function httpsUrl(v) {
  const s = str(v, 300);
  if (!s || s.length > 300) return '';
  let u;
  try { u = new URL(s); } catch (_) { return ''; }
  if (u.protocol !== 'https:' || !u.hostname || u.hostname.indexOf('.') === -1) return '';
  if (u.username || u.password) return '';
  return u.toString();
}

function email(v) {
  const s = str(v, 200).toLowerCase();
  return /^[^\s@<>"']{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) && s.length <= 200 ? s : '';
}

const NAME_RE = /^[A-Za-z0-9&'.,\- ]{2,100}$/;
const PERSON_RE = /^[A-Za-z'\- ]{1,50}$/;

/**
 * Check the company's answers. Returns { ok, value, errors } — `value` holds
 * only the known keys, cleaned; any other key is ignored (never stored).
 * Every field is required unless noted: Twilio refuses a profile without it.
 */
function validateApplication(input) {
  const a = input && typeof input === 'object' ? input : {};
  const errors = [];
  const v = {};

  v.legalName = str(a.legalName, 100);
  if (!NAME_RE.test(v.legalName)) errors.push('legalName');
  // EIN: 9 digits, not a placeholder.
  const ein = digits(a.ein);
  if (!/^\d{9}$/.test(ein) || /^(\d)\1{8}$/.test(ein) || ein.slice(0, 2) === '00') errors.push('ein');
  else v.ein = ein;
  v.businessType = BUSINESS_TYPES.indexOf(a.businessType) !== -1 ? a.businessType : '';
  if (!v.businessType) errors.push('businessType');
  v.companyType = COMPANY_TYPES.indexOf(a.companyType) !== -1 ? a.companyType : 'private';
  if (v.companyType === 'public') {
    // A public company needs its exchange and ticker; not supported in the
    // first version (no roofer on the platform is listed).
    errors.push('companyType');
  }
  v.website = httpsUrl(a.website);
  if (!v.website) errors.push('website');

  const ad = a.address && typeof a.address === 'object' ? a.address : {};
  v.address = {
    street: str(ad.street, 120),
    streetSecondary: str(ad.streetSecondary, 60),
    city: str(ad.city, 60),
    region: str(ad.region, 2).toUpperCase(),
    postalCode: digits(ad.postalCode).slice(0, 5),
  };
  if (!/^\d+[A-Za-z]?\s+\S/.test(v.address.street) || v.address.street.length > 120) errors.push('address.street');
  if (!/^[A-Za-z .'-]{2,60}$/.test(v.address.city)) errors.push('address.city');
  if (!US_STATES.has(v.address.region)) errors.push('address.region');
  if (!/^\d{5}$/.test(v.address.postalCode)) errors.push('address.postalCode');
  if (!v.address.streetSecondary) delete v.address.streetSecondary;

  const r = a.rep && typeof a.rep === 'object' ? a.rep : {};
  v.rep = {
    firstName: str(r.firstName, 50),
    lastName: str(r.lastName, 50),
    title: str(r.title, 60),
    jobPosition: JOB_POSITIONS.indexOf(r.jobPosition) !== -1 ? r.jobPosition : '',
    email: email(r.email),
    phone: e164(r.phone),
  };
  if (!PERSON_RE.test(v.rep.firstName)) errors.push('rep.firstName');
  if (!PERSON_RE.test(v.rep.lastName)) errors.push('rep.lastName');
  if (!/^[A-Za-z&'.,\- ]{2,60}$/.test(v.rep.title)) errors.push('rep.title');
  if (!v.rep.jobPosition) errors.push('rep.jobPosition');
  if (!v.rep.email) errors.push('rep.email');
  if (!v.rep.phone) errors.push('rep.phone');

  // Where homeowners give texting consent, and the two pages campaign review
  // requires (plan §2 item 2-3). All three must be the company's own pages.
  v.optInUrl = httpsUrl(a.optInUrl);
  if (!v.optInUrl) errors.push('optInUrl');
  v.privacyPolicyUrl = httpsUrl(a.privacyPolicyUrl);
  if (!v.privacyPolicyUrl) errors.push('privacyPolicyUrl');
  v.termsUrl = httpsUrl(a.termsUrl);
  if (!v.termsUrl) errors.push('termsUrl');

  // Optional: the area code to look for when buying the number.
  const ac = digits(a.areaCode);
  if (ac) {
    if (/^[2-9]\d{2}$/.test(ac)) v.areaCode = ac;
    else errors.push('areaCode');
  }

  // The company agrees to pay its own Twilio fees (the figures it was shown).
  if (a.feesAccepted !== true) errors.push('feesAccepted');

  // The applicant attests nothing here: the form only collects facts. The
  // brand is filed by a platform admin after checking them (S4, by hand).
  return { ok: errors.length === 0, value: v, errors };
}

/** The NBD Pro platform's own wording for the campaign. Company name only; no free text. */
function campaignFor(app) {
  const name = app.legalName;
  return {
    usAppToPersonUsecase: CAMPAIGN_USECASE,
    description: name + ' texts homeowners who asked for a roofing, siding or gutter estimate or are '
      + 'customers with an open project: replies to their questions, appointment times and project updates. '
      + 'Messages are sent one at a time by the company\'s staff from its CRM. When a consenting customer\'s call '
      + 'to the company is missed, the CRM sends one automatic text asking how the company can help (at most one a day).',
    messageFlow: 'Homeowners opt in on ' + name + '\'s own web form at ' + app.optInUrl + ', which has an unticked '
      + 'checkbox naming ' + name + ' and saying they agree to receive texts about their project; message '
      + 'frequency varies; msg & data rates may apply; reply STOP to opt out, HELP for help. Consent is stored '
      + 'with the time it was given. Texting is never a condition of service.',
    messageSamples: [
      'Hi Sam, this is ' + name + '. Thanks for your estimate request. Does Tuesday at 10am work to look at the roof? Reply STOP to opt out.',
      name + ': your project is scheduled for Thursday. The crew will arrive between 8 and 9am. Reply STOP to opt out.',
      // The missed-call text (2026-12-15, missed-call-reply-logic.js tenantAutoBody).
      'Hi, this is ' + name + '. Sorry we missed your call. What can we help with? Reply STOP to opt out.',
    ],
    hasEmbeddedLinks: false,
    hasEmbeddedPhone: false,
    optInKeywords: ['START'],
    optOutKeywords: ['STOP', 'QUIT', 'END', 'REVOKE', 'OPT OUT', 'CANCEL', 'UNSUBSCRIBE'],
    helpKeywords: ['HELP'],
    privacyPolicyUrl: app.privacyPolicyUrl,
    termsAndConditionsUrl: app.termsUrl,
  };
}

// ── The record ──────────────────────────────────────────────────────────────

const SID = {
  account: /^AC[0-9a-f]{32}$/,
  messagingService: /^MG[0-9a-f]{32}$/,
  bundle: /^BU[0-9a-f]{32}$/,
  brand: /^BN[0-9a-f]{32}$/,
  campaign: /^QE[0-9a-f]{32}$/,
  number: /^PN[0-9a-f]{32}$/,
};

function stepState(doc, key) {
  const s = doc && doc.steps && doc.steps[key];
  return s && typeof s === 'object' ? s : {};
}

/**
 * The next step to run, or null when every step is submitted. A step whose
 * Twilio answer is pending (brand / campaign in review) is not re-run: the
 * admin refreshes instead.
 */
function nextStep(doc) {
  for (const key of STEP_KEYS) {
    const s = stepState(doc, key);
    if (s.done === true) continue;
    // The campaign waits for the brand to be APPROVED (Twilio's ISV guide, Step 4/5).
    if (key === 'campaign' && String(stepState(doc, 'brand').status || '').toUpperCase() !== 'APPROVED') {
      return { key, blocked: 'brand_not_approved' };
    }
    return { key, blocked: null };
  }
  return null;
}

/** Overall status from the steps (never 'active' without every piece). */
function deriveStatus(doc) {
  const d = doc || {};
  if (d.suspended === true) return 'suspended';
  if (!d.application) return 'none';
  if (!d.approvedAtMs) return 'applied';
  const failed = STEP_KEYS.find((k) => stepState(d, k).failed === true);
  if (failed) return 'failed';
  if (isActiveShape(d)) return 'active';
  const anyDone = STEP_KEYS.some((k) => stepState(d, k).done === true);
  if (!anyDone) return 'approved';
  if (!nextStep(d)) return 'in_review';
  return 'provisioning';
}

/**
 * Every piece a send needs, and the carriers' yes. The ONE test that decides
 * whether this company may text (resolveTextSender in tenant-text-sender.js).
 */
function isActiveShape(d, nbdFromE164) {
  if (!d || d.suspended === true || !d.approvedAtMs) return false;
  if (!senderShapeOk(d, nbdFromE164)) return false;
  if (String(stepState(d, 'brand').status || '').toUpperCase() !== 'APPROVED') return false;
  if (String(stepState(d, 'campaign').status || '').toUpperCase() !== 'VERIFIED') return false;
  if (stepState(d, 'number').done !== true) return false;
  return true;
}

/** The send-time pieces: a subaccount, a Messaging Service, a US number that is not NBD's. */
function senderShapeOk(d, nbdFromE164) {
  if (!d) return false;
  if (!SID.account.test(String(d.subaccountSid || ''))) return false;
  if (!SID.messagingService.test(String(d.messagingServiceSid || ''))) return false;
  const from = e164(d.fromE164);
  if (!from || from !== d.fromE164) return false;
  if (nbdFromE164 && e164(nbdFromE164) === from) return false;   // never NBD's number
  return true;
}

function maskEin(ein) {
  const e = digits(ein);
  return e.length === 9 ? '••-•••' + e.slice(5) : '';
}

/** What the company's own Texting screen may see. No SIDs, no full EIN. */
function publicView(doc) {
  const d = doc || {};
  const status = deriveStatus(d);
  const app = d.application || null;
  const steps = STEPS.map((s) => {
    const st = stepState(d, s.key);
    return {
      key: s.key, label: s.label,
      state: st.failed ? 'failed' : (st.done ? (st.status && /^(PENDING|IN_REVIEW|IN_PROGRESS|PENDING-REVIEW|IN-REVIEW)$/i.test(st.status) ? 'in_review' : 'done') : 'waiting'),
    };
  });
  return {
    status,
    fromE164: status === 'active' ? d.fromE164 : null,
    appliedAtMs: d.appliedAtMs || null,
    application: app ? {
      legalName: app.legalName, einMasked: maskEin(app.ein), businessType: app.businessType,
      website: app.website, address: app.address,
      rep: { firstName: app.rep.firstName, lastName: app.rep.lastName, title: app.rep.title, email: app.rep.email },
      optInUrl: app.optInUrl, privacyPolicyUrl: app.privacyPolicyUrl, termsUrl: app.termsUrl,
      areaCode: app.areaCode || null,
      feesAccepted: app.feesVersion === FEES_VERSION,
    } : null,
    fees: feesView(),
    steps,
    // A refusal the company can act on (e.g. "the website did not load").
    // Written by a platform admin in plain words, never Twilio's raw error.
    note: typeof d.companyNote === 'string' ? d.companyNote.slice(0, 300) : null,
    canApply: status === 'none' || status === 'applied' || status === 'failed',
  };
}

/** Feature flag: per-company senders on at all. Off = every non-NBD company stays email only. */
function flagOn(env) {
  return !!env && env.TENANT_TEXT_SENDERS_ENABLED === 'true';
}

/** Real Twilio calls from the admin's step runner. Off = the runner refuses and shows the plan. */
function liveOn(env) {
  return !!env && env.TWILIO_ISV_LIVE_ENABLED === 'true';
}

module.exports = {
  COLLECTION,
  AUDIT_COLLECTION,
  SECONDARY_PROFILE_POLICY_SID,
  A2P_TRUST_PRODUCT_POLICY_SID,
  BUSINESS_TYPES,
  JOB_POSITIONS,
  BUSINESS_INDUSTRY,
  CAMPAIGN_USECASE,
  STEPS,
  STEP_KEYS,
  PAID_STEPS,
  STATUSES,
  FEES_VERSION,
  FEES_COLLECTION,
  FEES,
  monthKey,
  feeLinesForStep,
  monthlyLinesFor,
  billingReady,
  feesView,
  SID,
  e164,
  validateApplication,
  campaignFor,
  nextStep,
  deriveStatus,
  isActiveShape,
  senderShapeOk,
  maskEin,
  publicView,
  flagOn,
  liveOn,
};

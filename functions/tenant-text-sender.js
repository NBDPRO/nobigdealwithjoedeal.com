/**
 * functions/tenant-text-sender.js — the Twilio side of each company's own
 * texting sender: the ISV parent client, the provisioning steps, and the
 * credentials a send or an inbound webhook needs. 2026-12-12.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The model and the rules are in tenant-text-sender-logic.js. This file only
 * talks to Twilio, and only through an injected transport, so tests never
 * reach the network.
 *
 * LIVE vs DRY RUN. A step reaches Twilio only when TWILIO_ISV_LIVE_ENABLED is
 * 'true' (functions env) AND the ISV parent secrets exist. Otherwise runStep
 * answers the request it WOULD make (method, URL, parameter names; never a
 * value such as an EIN) and writes nothing.
 *
 * WHO PAYS. Three steps cost money on the ISV parent's Twilio bill (brand,
 * campaign, number: logic STEPS[].cost). The callable runs each only when a
 * platform admin names that step in confirmCost. Nothing here runs on a
 * schedule or by itself.
 *
 * CREDENTIALS. Nothing secret is stored in Firestore. The parent's SID and
 * token are the TWILIO_ISV_ACCOUNT_SID / TWILIO_ISV_AUTH_TOKEN secrets. A
 * subaccount's own token (needed for its Trust Hub / Messaging calls and to
 * check the signature on its inbound texts) is read from the parent at run
 * time and kept in memory for ten minutes.
 */
'use strict';

const https = require('https');
const L = require('./tenant-text-sender-logic');

const API = 'api.twilio.com';
const TRUSTHUB = 'trusthub.twilio.com';
const MESSAGING = 'messaging.twilio.com';

// ── Transport ───────────────────────────────────────────────────────────────

function formEncode(params) {
  const parts = [];
  for (const k of Object.keys(params || {})) {
    const v = params[k];
    if (v === undefined || v === null) continue;
    const vals = Array.isArray(v) ? v : [v];
    for (const one of vals) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(typeof one === 'object' ? JSON.stringify(one) : String(one)));
  }
  return parts.join('&');
}

/** The real transport. Basic auth; form body; JSON answer. Never logs the body. */
function httpsTransport(req) {
  return new Promise((resolve, reject) => {
    const body = req.method === 'GET' ? '' : formEncode(req.params);
    const qs = req.method === 'GET' && req.params ? formEncode(req.params) : '';
    const r = https.request({
      host: req.host,
      path: req.path + (qs ? '?' + qs : ''),
      method: req.method,
      headers: Object.assign({
        Authorization: 'Basic ' + Buffer.from(req.auth.user + ':' + req.auth.pass).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      }, req.headers || {}),
      timeout: 15000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; if (data.length > 1e6) r.destroy(new Error('answer too large')); });
      res.on('end', () => {
        let json = null;
        try { json = data ? JSON.parse(data) : {}; } catch (_) { json = null; }
        if (res.statusCode >= 200 && res.statusCode < 300 && json) return resolve(json);
        const e = new Error('Twilio answered ' + res.statusCode + (json && json.message ? ': ' + String(json.message).slice(0, 200) : ''));
        e.status = res.statusCode; e.twilioCode = json && json.code;
        reject(e);
      });
    });
    r.on('timeout', () => r.destroy(new Error('Twilio request timed out')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

// ── Credentials ─────────────────────────────────────────────────────────────

const TOKEN_TTL_MS = 10 * 60 * 1000;
const tokenCache = new Map();   // subaccountSid → { token, at }

/** A subaccount's own auth token, read from the ISV parent. */
async function subaccountToken(parent, subSid, opts) {
  if (!L.SID.account.test(String(subSid || ''))) throw new Error('not a subaccount SID');
  const now = (opts && opts.nowMs) || Date.now();
  const hit = tokenCache.get(subSid);
  if (hit && now - hit.at < TOKEN_TTL_MS) return hit.token;
  const transport = (opts && opts.transport) || httpsTransport;
  const acct = await transport({ method: 'GET', host: API, path: '/2010-04-01/Accounts/' + subSid + '.json', auth: { user: parent.accountSid, pass: parent.authToken } });
  // The parent answers for its own subaccounts only; any other answer is refused.
  if (!acct || acct.sid !== subSid || acct.owner_account_sid !== parent.accountSid || typeof acct.auth_token !== 'string') {
    throw new Error('subaccount does not belong to the ISV parent');
  }
  if (acct.status && acct.status !== 'active') throw new Error('subaccount is ' + acct.status);
  tokenCache.set(subSid, { token: acct.auth_token, at: now });
  return acct.auth_token;
}

function clearTokenCache() { tokenCache.clear(); }

// ── The provisioning operations ─────────────────────────────────────────────
//
// Each step is a list of operations. An operation's result id is saved to
// text_senders/{companyId}.steps.<step>.sids.<op> as soon as Twilio answers,
// so a step stopped halfway resumes at the next operation instead of creating
// a second profile, brand or number.

function businessInfoAttributes(app) {
  return {
    business_name: app.legalName,
    business_identity: 'direct_customer',
    business_type: app.businessType,
    business_industry: L.BUSINESS_INDUSTRY,
    business_registration_identifier: 'EIN',
    business_registration_number: app.ein,
    business_regions_of_operation: 'USA_AND_CANADA',
    website_url: app.website,
  };
}

function repAttributes(app) {
  return {
    first_name: app.rep.firstName,
    last_name: app.rep.lastName,
    business_title: app.rep.title,
    job_position: app.rep.jobPosition,
    email: app.rep.email,
    phone_number: app.rep.phone,
  };
}

/**
 * The operations of one step. ctx: { doc, companyId, env, inboundUrl, statusUrl }.
 * Each op: { id, req(ctx, sids) → request, take(answer) → saved id or object }.
 * `as` picks whose credentials the request uses: 'parent' or 'sub'.
 */
function opsFor(step, ctx) {
  const app = ctx.doc.application;
  const sub = ctx.doc.subaccountSid;
  const name = app.legalName;
  const sidOf = (a) => a && a.sid;
  switch (step) {
    case 'subaccount':
      return [{
        id: 'account', as: 'parent',
        req: () => ({ method: 'POST', host: API, path: '/2010-04-01/Accounts.json', params: { FriendlyName: (name + ' (NBD Pro ' + ctx.companyId + ')').slice(0, 64) } }),
        take: sidOf,
      }];
    case 'customerProfile':
      return [
        { id: 'profile', as: 'sub', req: () => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles', params: { FriendlyName: name + ' business profile', Email: app.rep.email, PolicySid: L.SECONDARY_PROFILE_POLICY_SID, StatusCallback: ctx.statusUrl } }), take: sidOf },
        { id: 'businessInfo', as: 'sub', req: () => ({ method: 'POST', host: TRUSTHUB, path: '/v1/EndUsers', params: { FriendlyName: name + ' business information', Type: 'customer_profile_business_information', Attributes: businessInfoAttributes(app) } }), take: sidOf },
        { id: 'assignBusinessInfo', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile + '/EntityAssignments', params: { ObjectSid: s.businessInfo } }), take: sidOf },
        { id: 'rep', as: 'sub', req: () => ({ method: 'POST', host: TRUSTHUB, path: '/v1/EndUsers', params: { FriendlyName: name + ' authorized representative', Type: 'authorized_representative_1', Attributes: repAttributes(app) } }), take: sidOf },
        { id: 'assignRep', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile + '/EntityAssignments', params: { ObjectSid: s.rep } }), take: sidOf },
        { id: 'address', as: 'sub', req: () => ({ method: 'POST', host: API, path: '/2010-04-01/Accounts/' + sub + '/Addresses.json', params: { CustomerName: name, FriendlyName: name + ' business address', Street: app.address.street, StreetSecondary: app.address.streetSecondary, City: app.address.city, Region: app.address.region, PostalCode: app.address.postalCode, IsoCountry: 'US' } }), take: sidOf },
        { id: 'addressDoc', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/SupportingDocuments', params: { FriendlyName: name + ' address', Type: 'customer_profile_address', Attributes: { address_sids: s.address } } }), take: sidOf },
        { id: 'assignAddressDoc', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile + '/EntityAssignments', params: { ObjectSid: s.addressDoc } }), take: sidOf },
        { id: 'assignPrimary', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile + '/EntityAssignments', params: { ObjectSid: ctx.env.TWILIO_ISV_PRIMARY_PROFILE_SID } }), take: sidOf, needs: 'TWILIO_ISV_PRIMARY_PROFILE_SID' },
        { id: 'evaluation', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile + '/Evaluations', params: { PolicySid: L.SECONDARY_PROFILE_POLICY_SID } }), take: evaluationOf },
        { id: 'submit', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/CustomerProfiles/' + s.profile, params: { Status: 'pending-review' } }), take: (a) => (a && a.status) || 'pending-review' },
      ];
    case 'trustProduct':
      return [
        { id: 'product', as: 'sub', req: () => ({ method: 'POST', host: TRUSTHUB, path: '/v1/TrustProducts', params: { FriendlyName: name + ' A2P messaging profile', Email: app.rep.email, PolicySid: L.A2P_TRUST_PRODUCT_POLICY_SID, StatusCallback: ctx.statusUrl } }), take: sidOf },
        { id: 'messagingInfo', as: 'sub', req: () => ({ method: 'POST', host: TRUSTHUB, path: '/v1/EndUsers', params: { FriendlyName: name + ' A2P information', Type: 'us_a2p_messaging_profile_information', Attributes: { company_type: app.companyType, brand_contact_email: app.rep.email } } }), take: sidOf },
        { id: 'assignMessagingInfo', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/TrustProducts/' + s.product + '/EntityAssignments', params: { ObjectSid: s.messagingInfo } }), take: sidOf },
        { id: 'assignProfile', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/TrustProducts/' + s.product + '/EntityAssignments', params: { ObjectSid: stepSid(ctx.doc, 'customerProfile', 'profile') } }), take: sidOf },
        { id: 'evaluation', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/TrustProducts/' + s.product + '/Evaluations', params: { PolicySid: L.A2P_TRUST_PRODUCT_POLICY_SID } }), take: evaluationOf },
        { id: 'submit', as: 'sub', req: (s) => ({ method: 'POST', host: TRUSTHUB, path: '/v1/TrustProducts/' + s.product, params: { Status: 'pending-review' } }), take: (a) => (a && a.status) || 'pending-review' },
      ];
    case 'brand':
      return [{
        id: 'brand', as: 'sub',
        req: () => ({ method: 'POST', host: MESSAGING, path: '/v1/a2p/BrandRegistrations', params: { CustomerProfileBundleSid: stepSid(ctx.doc, 'customerProfile', 'profile'), A2PProfileBundleSid: stepSid(ctx.doc, 'trustProduct', 'product') } }),
        take: (a) => a && a.sid ? { sid: a.sid, status: a.status || 'PENDING' } : null,
      }];
    case 'messagingService':
      return [{
        id: 'service', as: 'sub',
        req: () => ({ method: 'POST', host: MESSAGING, path: '/v1/Services', params: { FriendlyName: (name + ' texting').slice(0, 64), InboundRequestUrl: ctx.inboundUrl, InboundMethod: 'POST', StatusCallback: ctx.statusUrl, UseInboundWebhookOnNumber: false } }),
        take: sidOf,
      }];
    case 'campaign': {
      const c = L.campaignFor(app);
      return [{
        id: 'campaign', as: 'sub',
        headers: { 'X-Twilio-Api-Version': 'v1.2' },
        req: () => ({ method: 'POST', host: MESSAGING, path: '/v1/Services/' + ctx.doc.messagingServiceSid + '/Compliance/Usa2p', params: {
          BrandRegistrationSid: stepSid(ctx.doc, 'brand', 'brand'),
          Description: c.description, MessageFlow: c.messageFlow, MessageSamples: c.messageSamples,
          UsAppToPersonUsecase: c.usAppToPersonUsecase, HasEmbeddedLinks: c.hasEmbeddedLinks, HasEmbeddedPhone: c.hasEmbeddedPhone,
          OptInKeywords: c.optInKeywords, OptOutKeywords: c.optOutKeywords, HelpKeywords: c.helpKeywords,
          PrivacyPolicyUrl: c.privacyPolicyUrl, TermsAndConditionsUrl: c.termsAndConditionsUrl,
        } }),
        take: (a) => a && a.sid ? { sid: a.sid, status: a.campaign_status || 'IN_PROGRESS' } : null,
      }];
    }
    case 'number':
      return [
        { id: 'pick', as: 'sub', req: () => ({ method: 'GET', host: API, path: '/2010-04-01/Accounts/' + sub + '/AvailablePhoneNumbers/US/Local.json', params: Object.assign({ SmsEnabled: true, PageSize: 1 }, app.areaCode ? { AreaCode: app.areaCode } : { InRegion: app.address.region }) }),
          take: (a) => { const n = a && Array.isArray(a.available_phone_numbers) && a.available_phone_numbers[0]; return n && L.e164(n.phone_number) === n.phone_number ? n.phone_number : null; } },
        { id: 'buy', as: 'sub', req: (s) => ({ method: 'POST', host: API, path: '/2010-04-01/Accounts/' + sub + '/IncomingPhoneNumbers.json', params: { PhoneNumber: s.pick, FriendlyName: (name + ' texting').slice(0, 64) } }),
          take: (a) => a && a.sid && L.e164(a.phone_number) === a.phone_number ? { sid: a.sid, phone: a.phone_number } : null },
        { id: 'attach', as: 'sub', req: (s) => ({ method: 'POST', host: MESSAGING, path: '/v1/Services/' + ctx.doc.messagingServiceSid + '/PhoneNumbers', params: { PhoneNumberSid: (s.buy && s.buy.sid) || s.buy } }), take: sidOf },
      ];
    default:
      return [];
  }
}

function evaluationOf(a) {
  if (!a) return null;
  if (a.status === 'compliant') return { sid: a.sid || 'evaluated', status: 'compliant' };
  // Twilio names what is missing; keep only the field names for the admin.
  const missing = [];
  for (const r of (Array.isArray(a.results) ? a.results : [])) {
    for (const f of (Array.isArray(r && r.fields) ? r.fields : [])) if (f && f.passed === false && f.object_field) missing.push(String(f.object_field).slice(0, 60));
  }
  const e = new Error('Twilio found the profile incomplete' + (missing.length ? ': ' + missing.slice(0, 8).join(', ') : ''));
  e.evaluationFailed = true;
  throw e;
}

function stepSid(doc, step, op) {
  const s = doc && doc.steps && doc.steps[step] && doc.steps[step].sids;
  const v = s && s[op];
  return v && typeof v === 'object' ? v.sid : v;
}

/** What a dry run shows: the request with parameter NAMES only. */
function describe(req) {
  return { method: req.method, url: 'https://' + req.host + req.path, paramKeys: Object.keys(req.params || {}).filter((k) => req.params[k] !== undefined && req.params[k] !== null).sort() };
}

/**
 * Run one provisioning step for one company. Resumes at the first operation
 * whose id is not yet saved.
 *
 * @param {object} a
 *   doc        text_senders/{companyId} as read
 *   companyId
 *   step       the step key (must be logic nextStep(doc).key)
 *   live       true = reach Twilio (TWILIO_ISV_LIVE_ENABLED and secrets present)
 *   parent     { accountSid, authToken } of the ISV parent (live only)
 *   env        process.env (TWILIO_ISV_PRIMARY_PROFILE_SID)
 *   inboundUrl, statusUrl
 *   transport  injected (tests); default httpsTransport
 *   save(patch) persists { 'steps.<step>.sids.<op>': id, ... } — called after every operation
 * @returns {Promise<{dryRun?: true, plan?: object[], done?: boolean, patch: object}>}
 */
async function runStep(a) {
  const ctx = { doc: a.doc, companyId: a.companyId, env: a.env || {}, inboundUrl: a.inboundUrl, statusUrl: a.statusUrl };
  const ops = opsFor(a.step, ctx);
  if (!ops.length) throw new Error('unknown step');
  const st = (a.doc.steps && a.doc.steps[a.step]) || {};
  const sids = Object.assign({}, st.sids || {});
  const pending = ops.filter((o) => sids[o.id] == null);

  if (!a.live) {
    // Requests that depend on an earlier answer show a placeholder id.
    const plan = pending.map((o) => describe(o.req(new Proxy(sids, { get: (t, k) => (t[k] != null ? t[k] : '{' + String(k) + '}') }))));
    return { dryRun: true, plan, patch: {} };
  }

  for (const o of pending) {
    if (o.needs && !ctx.env[o.needs]) throw new Error('missing setting ' + o.needs);
    const req = o.req(sids);
    if (o.as === 'parent') req.auth = { user: a.parent.accountSid, pass: a.parent.authToken };
    else {
      const subSid = a.step === 'subaccount' ? null : a.doc.subaccountSid;
      if (!subSid) throw new Error('no subaccount yet');
      req.auth = { user: subSid, pass: await subaccountToken(a.parent, subSid, { transport: a.transport, nowMs: a.nowMs }) };
    }
    if (o.headers) req.headers = o.headers;
    const answer = await (a.transport || httpsTransport)(req);
    const id = o.take(answer);
    if (id == null) throw new Error('Twilio gave no id for ' + a.step + '.' + o.id);
    sids[o.id] = id;
    const patch = { ['steps.' + a.step + '.sids.' + o.id]: id };
    await a.save(patch);
  }

  // The step is submitted. Its top-level results, for the record.
  const patch = { ['steps.' + a.step + '.done']: true };
  if (a.step === 'subaccount') patch.subaccountSid = sids.account;
  if (a.step === 'messagingService') patch.messagingServiceSid = sids.service;
  if (a.step === 'brand') patch['steps.brand.status'] = String(sids.brand.status || 'PENDING').toUpperCase();
  if (a.step === 'campaign') patch['steps.campaign.status'] = String(sids.campaign.status || 'IN_PROGRESS').toUpperCase();
  if (a.step === 'number') patch.fromE164 = sids.buy.phone;
  await a.save(patch);
  return { done: true, patch };
}

/**
 * Read-only: ask Twilio where the brand and the campaign stand. Never creates
 * anything. Returns the patch to save (statuses, and a failure note for the
 * platform admin when the carriers refused).
 */
async function refreshStatus(a) {
  const doc = a.doc;
  const patch = {};
  if (!a.live || !doc.subaccountSid) return { dryRun: !a.live, patch };
  const transport = a.transport || httpsTransport;
  const auth = { user: doc.subaccountSid, pass: await subaccountToken(a.parent, doc.subaccountSid, { transport, nowMs: a.nowMs }) };
  const brandSid = stepSid(doc, 'brand', 'brand');
  if (brandSid) {
    const b = await transport({ method: 'GET', host: MESSAGING, path: '/v1/a2p/BrandRegistrations/' + brandSid, auth });
    const status = String((b && b.status) || '').toUpperCase();
    if (status) patch['steps.brand.status'] = status;
    if (status === 'FAILED') { patch['steps.brand.failed'] = true; patch['steps.brand.failureReason'] = String((b && b.failure_reason) || 'refused').slice(0, 300); }
  }
  const campaignSid = stepSid(doc, 'campaign', 'campaign');
  if (campaignSid && doc.messagingServiceSid) {
    const c = await transport({ method: 'GET', host: MESSAGING, path: '/v1/Services/' + doc.messagingServiceSid + '/Compliance/Usa2p/' + campaignSid, auth, headers: { 'X-Twilio-Api-Version': 'v1.2' } });
    const status = String((c && c.campaign_status) || '').toUpperCase();
    if (status) patch['steps.campaign.status'] = status;
    if (status === 'FAILED') {
      patch['steps.campaign.failed'] = true;
      const errs = Array.isArray(c && c.errors) ? c.errors.map((x) => x && x.description).filter(Boolean) : [];
      patch['steps.campaign.failureReason'] = (errs.join('; ') || 'refused').slice(0, 300);
    }
  }
  return { patch };
}

module.exports = {
  API, TRUSTHUB, MESSAGING,
  formEncode,
  httpsTransport,
  subaccountToken,
  clearTokenCache,
  opsFor,
  describe,
  runStep,
  refreshStatus,
};

// Fake firebase-functions.js for the browser-only sample account (Pro demo
// phase 2). httpsCallable never reaches Cloud Functions. A short list of
// callables gets a canned, honest answer; every other name rejects with a
// clear "not in the sample account" error (and a visible notice) instead of
// hanging, so a screen that needs a server says so.
import { ready, demoNotice, rawGet, rawSet, rawUpdate, autoId, seedMeta, reviveSeed, Timestamp, DEMO_UID } from './_store.js';
import { previewFor, showSendPreview } from './send-preview.js';
import { getStorage, ref, getBlob } from './firebase-storage.js';

const FUNCTIONS = { __nbdDemo: true, region: 'us-central1', app: null };

// Canned answers. Each returns { data } like the real SDK. Nothing here sends,
// charges, texts or emails anyone.
const CANNED = {
  // Usage counters only feed plan limits; the sample account has none.
  trackUsage: () => ({ ok: true, sample: true }),
  // Owner-claim healing is a real-account login step.
  mintOwnerClaims: () => ({ ok: true, changed: false, sample: true }),
  backfillAnalytics: () => ({ ok: true, sample: true }),
  // Boot-time checks the dashboard makes on every load. The sample owner has
  // no pending team invite and no third-party integrations connected.
  claimInvite: () => ({ claimed: false, reason: 'no_invite', sample: true }),
  integrationAvailability: () => ({ configured: {}, sample: true }),
  // Live feature flags are an owner/admin readout of the real deploy; the sample has none.
  flagStatus: () => ({ flags: [], groups: [], committedAvailable: false, sample: true }),
  // What the customer can see (customer-share-panel.js): sample customers have no page, so the panel stays off.
  getPortalStatus: () => ({ sample: true }),
  // The Home game card (game-card.js). The real callable scores the rep's own
  // tasks, calls, leads and payments (functions/game-logic.js); the sample
  // owner's week is fixed here, on the same ladder (50·L·(L+1) XP per level,
  // the same rule labels), and the card says it is a sample.
  getGameCard: () => sampleGameCard(),
  // Wave 2: reopening a generated document from the customer's Documents
  // list. The real callable reads the saved HTML out of Storage after an
  // ownership check; here the CRM's own upload is still in this tab's fake
  // Storage (memory only, like every sample upload).
  getDocumentHtml: async (p) => {
    const meta = (p && p.leadId && p.docId) ? rawGet('leads/' + p.leadId + '/documents/' + p.docId) : null;
    let html = '';
    if (meta && meta.htmlPath) {
      try { html = await (await getBlob(ref(getStorage(), meta.htmlPath))).text(); } catch (_) { html = ''; }
    }
    if (!html) {
      const e = new Error('The sample account keeps generated documents in this tab only. Generate it again to see it.');
      e.code = 'functions/not-found';
      throw e;
    }
    return { html, typeName: meta.typeName || 'Document', filename: meta.filename || 'document.pdf', sample: true };
  },
  // Wave 3: the Agent inbox's drafts. 'check' is the recipient check the real
  // server makes when the inbox opens (Do-Not-Text / unsubscribe lists); here
  // the sample customers are all reachable. 'sent' is the owner's one tap:
  // in a real account the text has already opened in their own Messages app
  // and the server only logs it. Here nothing opens and nothing is sent: the
  // "Nothing was sent" sheet shows exactly what would have gone out, and the
  // item is filed with a note on the customer's card that says so.
  agentDraftAction: (p) => agentDraftAction(p || {}),
  // 2026-10-07 (main #2246 / #2298): every text from the owner's phone now
  // asks the server "ok to text?" first (STOP register, Do Not Text list,
  // consent, texting hours). The sample customers are all reachable, so
  // 'check' says yes; the text itself still never leaves (demo-mode.js stops
  // the share sheet and sms: links, with "Nothing was sent"). 'sent' and
  // 'stop' only log on the real server; nothing to log here.
  phoneTextAction: (p) => {
    const action = String((p && p.action) || '');
    if (action === 'check') return { ok: true, sample: true };
    return { ok: true, sample: true, logged: false };
  },
  // Wave 3, door-knocking map: the server's Google / county-parcel address
  // check. The sample map's own addresses answer instead (offline.js), so
  // this adds nothing and never fails.
  resolveAddress: () => ({ sample: true }),
  // Wave 3: the hail lookup behind the map's Hail and Storm-zone buttons:
  // the seed's sample hail reports (the story's storm), with its swath.
  getHailHistory: (p) => hailHistory(p || {}),
  // Call Center (2026-10-26): the pipeline-health strip and the "said you'd do"
  // list read the owner's recorded phone calls (Cube ACR, then Drive, then the
  // server), and the sample has no phone. They used to refuse like any server
  // callable, so the screen opened on two red "Could not ... just now" banners
  // whose Try again could never work. call-center-view.js already has a quiet
  // path for an owner-only panel that is not this account's (a permission-denied
  // answer hides the strip and the Match / Said-you'd-do buttons, no banner):
  // the sample takes it, instead of canning a "healthy" it does not have.
  // NBD OS P2 pre-flight peek (os/peek.js) and the customer page's Brief me: the real
  // callable is a paid AI summary (functions/lead-brief.js). The sample answers from the
  // sample lead's own fields only, says it is a sample, and adds no number of its own: any
  // figure in it (the notes' "26 squares, 7/12 pitch") is the sample record's own field, echoed.
  leadBrief: (p) => sampleLeadBrief(p || {}),
  callPipelineHealth: () => { throw noPhoneInSample('callPipelineHealth'); },
  callPromisesList: () => { throw noPhoneInSample('callPromisesList'); },
  // Call to Close P0 (2026-11-09): the Call Brief reads a recorded call's
  // transcript, and the sample has none, so no "Draft from this call" button
  // renders. Canned anyway, the same quiet answer, so nothing ever leaves.
  // P2: a walkthrough brief ({ visitId }) reads a visit recording, and the
  // sample has none either, so no "Brief this walkthrough" button renders.
  callBrief: (p) => { throw (p && p.visitId ? noVisitInSample : noPhoneInSample)('callBrief'); },
  callBriefDecide: (p) => { throw (p && p.visitId ? noVisitInSample : noPhoneInSample)('callBriefDecide'); },
  // NBD OS Coach's AI focus line (2026-11-09, P2). The real callable asks Claude
  // Haiku for one sentence from the rules Coach's counts (functions/coach-line.js);
  // the sample answers from the top rule's id with a fixed sentence that states no
  // number, so nothing leaves the tab and nothing is made up.
  coachLine: (p) => sampleCoachLine(p || {}),
  // Call to Close P1 (2026-11-09): "Transcribe now" sends a recording to the
  // transcriber, and the sample has no recordings. The same quiet answer.
  callTranscribeNow: () => { throw noPhoneInSample('callTranscribeNow'); }
};

const SAMPLE_COACH_LINES = {
  'missed-calls': 'Call back the missed calls before anything else, while they still remember you.',
  overdue: 'Keep the promises you already made before you start anything new today.',
  estimates: 'Chase the estimates waiting on an answer; a quick check-in often closes them.',
  'ds-warned': 'Hit your daily floors early today so yesterday stays a blip.',
  'stuck-new': 'Give the leads sitting in your first stage a real touch today.',
};
function sampleCoachLine(p) {
  const top = Array.isArray(p.rules) && p.rules[0] ? String(p.rules[0].id || '') : '';
  const line = Object.prototype.hasOwnProperty.call(SAMPLE_COACH_LINES, top) ? SAMPLE_COACH_LINES[top] : null;
  return line ? { line, cached: false, sample: true } : { line: null, cached: false, reason: 'no-facts', sample: true };
}

function haversineMi(la1, lo1, la2, lo2) {
  const R = 3958.8, dLa = (la2 - la1) * Math.PI / 180, dLo = (lo2 - lo1) * Math.PI / 180;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * Math.PI / 180) * Math.cos(la2 * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function hailHistory(p) {
  const o = (seedMeta() && seedMeta().offline) || {};
  const lat = Number(p.lat), lng = Number(p.lng), r = Number(p.radiusMi) || 3;
  const swath = Array.isArray(o.swath) ? o.swath.map((q) => [q[1], q[0]]) : null; // GeoJSON [lng, lat]
  const hits = reviveSeed(o.hail || []).filter((h) => !isFinite(lat) || !isFinite(lng) || haversineMi(lat, lng, h.lat, h.lng) <= r);
  // The swath travels on the first hit, the way a provider swath does.
  if (hits.length && swath) hits[0] = Object.assign({}, hits[0], { polygon: { type: 'Polygon', coordinates: [swath] } });
  return { hits, sample: true, source: 'Sample storm reports (not real NWS data)' };
}

function sampleLeadBrief(p) {
  const id = typeof p.leadId === 'string' ? p.leadId : '';
  const l = id ? rawGet('leads/' + id) : null;
  if (!l || l.deleted === true) {
    const e = new Error('That customer is not in the sample account.');
    e.code = 'functions/not-found';
    throw e;
  }
  const name = nameOf(l) || 'This customer';
  const stage = String(l.stage || '').replace(/_/g, ' ');
  const bullets = [];
  if (l.notes) bullets.push('Notes on file: ' + String(l.notes).slice(0, 240));
  if (l.damageType) bullets.push('Damage: ' + String(l.damageType));
  if (l.insuranceCarrier || l.insCarrier) bullets.push('Carrier: ' + String(l.insuranceCarrier || l.insCarrier));
  return {
    oneLine: 'Sample brief for ' + name + (stage ? ' (' + stage + ')' : '') + '. In your real account this sums up the calls, promises, estimates and money on file.',
    bullets, source: 'sample', generatedAtMs: Date.now(), cached: false, sample: true,
  };
}

function nameOf(l) { return l ? (l.name || ((l.firstName || '') + ' ' + (l.lastName || '')).trim()) : ''; }
function agentDraftAction(p) {
  const action = String(p.action || '');
  if (action === 'check') {
    const results = {};
    (Array.isArray(p.ids) ? p.ids : []).forEach((id) => {
      const it = rawGet('agent_inbox/' + id);
      const l = it && it.leadId ? rawGet('leads/' + it.leadId) : null;
      if (!it || !l) { results[id] = { ok: false, reason: 'No customer on this draft.' }; return; }
      const to = it.kind === 'draft_email' ? (l.email || '') : (l.phoneDigits ? '+1' + l.phoneDigits : '');
      results[id] = to ? { ok: true, to, name: nameOf(l), consentOnFile: !!it.consentOnFile, sample: true }
        : { ok: false, reason: 'No ' + (it.kind === 'draft_email' ? 'email' : 'phone') + ' on this sample customer.', name: nameOf(l) };
    });
    return { results, sample: true };
  }
  if (action === 'sent') {
    const it = p.id ? rawGet('agent_inbox/' + p.id) : null;
    if (!it || it.status !== 'pending') return { ok: true, already: true, sample: true };
    const l = it.leadId ? rawGet('leads/' + it.leadId) : null;
    const isEmail = it.kind === 'draft_email';
    const body = String(p.body != null ? p.body : it.text || '').slice(0, 2000);
    const subject = String(p.subject != null ? p.subject : it.title || '').slice(0, 200);
    const who = nameOf(l) || 'the customer';
    showSendPreview({
      kind: isEmail ? 'agent-email' : 'agent-text',
      would: isEmail ? 'open this email in your own Mail app for you to send, then log it on ' + who + '’s card'
        : 'open this text in your own Messages app for you to send from your phone, then log it on ' + who + '’s card',
      channel: isEmail ? 'Email (from your own Mail app)' : 'Text message (from your own phone)',
      to: [who + (l ? (isEmail ? (l.email ? ' <' + l.email + '>' : '') : (l.phone ? ' · ' + l.phone : '')) : '')],
      subject: isEmail ? subject : '',
      from: isEmail ? 'Your own email (' + ((seedMeta().user || {}).displayName || 'the owner') + ')' : 'Your own phone (' + ((seedMeta().user || {}).displayName || 'the owner') + ')',
      pageTitle: 'Who wrote it',
      message: body,
      pageNote: 'Drafted by ' + (it.bot || 'a bot') + '. Bots never contact a customer: a draft waits here until you send it yourself.'
    });
    const now = Timestamp.now();
    rawUpdate('agent_inbox/' + p.id, { status: 'approved', decidedAt: now, decidedBy: DEMO_UID, result: 'sample:not-sent', text: body });
    if (it.leadId) {
      rawSet('notes/' + autoId(), {
        leadId: it.leadId, userId: DEMO_UID, companyId: DEMO_UID, type: 'note', source: 'agent_inbox', agentItemId: p.id, isSample: true,
        text: 'Approved ' + (it.bot || 'the bot') + '’s ' + (isEmail ? 'email' : 'text') + ' draft in the sample account. Nothing was sent.\n\n' + body,
        createdBy: 'Agent inbox', createdAt: now
      });
    }
    try {
      const st = window.__NBD_DEMO__;
      if (st) { st.previews = st.previews || []; st.previews.push({ callable: 'agentDraftAction', kind: isEmail ? 'agent-email' : 'agent-text', to: [who], at: Date.now() }); }
    } catch (_) { /* no demo state */ }
    return { ok: true, sample: true, sent: false };
  }
  const e = new Error('That draft action is not in the sample account.');
  e.code = 'functions/invalid-argument';
  throw e;
}

// Callables whose real job is to contact someone, publish something or move
// money: answered with an explanation, never a fake success.
const WOULD = {
  stormTipsAdmin: 'send storm-season tips email to guide subscribers',
  workoutCoachRead: 'ask the AI coach for a read of your workout log',
  supplementDraft: 'draft the words on this supplement',
  estimateCoverNote: 'write a cover note for this estimate',
  sendEstimateEnvelope: 'email the estimate to the homeowner',
  sendEsignEnvelope: 'send the contract for e-signature',
  createEsignEnvelope: 'create an e-signature envelope',
  createPdfTemplate: 'save this PDF as one of your templates',
  savePdfTemplate: 'save the fields on this template',
  listPdfTemplates: 'list your PDF templates',
  getPdfTemplateForOwner: 'open this template',
  fillPdfTemplate: 'fill this template for the customer',
  createSignRequest: 'send a signing request',
  cancelSignRequest: 'turn off a signing link',
  countersignDocument: 'sign your side of a document the homeowner signed',
  signerStamp: 'save your own signature',
  createTeamInvite: 'email a team invite',
  crewLogins: 'give a crew its own login',
  createPortalToken: 'create a customer portal link',
  crewPhotoLink: 'make a photo link for a crew',
  subSignoffLink: 'make a job sheet link for a sub',
  createReportShareToken: 'create a shareable report link',
  createDealAcceptToken: 'create a deal acceptance link',
  replyToPortalMessage: 'reply to the homeowner in their portal',
  requestMeasurement: 'order a roof measurement report',
  analyzePhotoVision: 'run AI photo analysis',
  dictate: 'transcribe a voice note',
  transcribeVoiceMemo: 'transcribe a voice memo',
  extractReceiptData: 'read a receipt with AI',
  expenseImport: 'save the costs from this file',
  yearEndPackage: 'build one spreadsheet for your CPA',
  jobCommissions: 'work out commissions on a finished job',
  progressBills: 'set or bill the stages of this job',
  submitInboxReceipt: 'read a receipt into your inbox with AI',
  priceLedgerSave: 'save a store, a supplier item or its pack size',
  priceLedgerRecord: 'record a supplier price in your price history',
  priceDocRead: 'read a supplier PDF or photo into price lines for you to check',
  carrierPageRead: 'read a scanned page with AI',
  renderPdf: 'render the PDF on the server',
  getDocumentPdfUrl: 'render the PDF on the server',
  exportMyData: 'export your company data',
  requestAccountErasure: 'erase an account',
  createCompany: 'create a company',
  claimInvite: 'join a company',
  publishTenantSite: 'publish your website',
  setJobLock: 'lock or unlock the finished job',
  setSiteSlug: 'reserve your website address',
  previewAiPersona: 'preview the AI texting persona',
  recordInPersonSignature: 'record the in-person signature on NBD Pro servers',
  attestWetSigned: 'certify a paper-signed document on NBD Pro servers',
  recordAtticOverride: 'record that a job proceeds without a signed attic page, on NBD Pro servers',
  // Wave 3: on a real address only.
  propertyFacts: 'look up the FEMA flood zone and city building permits for this address',
  attachStormProof: 'look up verified hail reports near this address and attach a server-stamped storm proof to the customer',
  reverifyCompanyKnocks: 're-check every door address against Google and county parcel records',
  lookupParcel: 'look up the county parcel record for this door',
  // Wave 4: money and production.
  stripeLedgerSync: 'bring your Stripe payment history into the ledger',
  assignStripeTransaction: 'attach this Stripe payment to a customer',
  createConnectAccount: 'set up Stripe payouts for your company',
  createConnectOnboardingLink: 'open Stripe to finish setting up payouts',
  createConnectDashboardLink: 'open your Stripe dashboard',
  createAgentKey: 'make an API key for a bot',
  getJobWeather: 'check the weather.gov forecast for each scheduled job',
  // UI sweep (2026-10-24): every callable the CRM names, so a visitor never sees a function name.
  callPipelineHealth: 'check your pipeline for stuck leads',
  getAdjusterTacticBoard: 'load the adjuster tactic board',
  listTeamMembers: 'list your team',
  activateInvitedRep: 'activate an invited rep',
  alertRecipients: 'look up who gets alerts',
  backfillAnalytics: 'rebuild your analytics',
  getEsignEnvelopeForOwner: 'open this signing request',
  getGameCard: 'load your rep scorecard',
  manageAway: 'turn Away mode on or off',
  manageSmsCompliance: 'change your texting compliance settings',
  textSender: 'send your company\'s texting registration for review',
  markEmailUnsubscribed: 'mark this email unsubscribed',
  createSupplementInvoice: 'make this invoice with its insurance supplements',
  reversePayment: 'reverse this payment',
  removeDuplicateStripeEntry: 'remove this duplicate payment',
  checkCustomerMatch: 'check for this customer',
  mergeCustomers: 'merge these customers',
  messagingCenter: 'load your text threads',
  mintOwnerClaims: 'refresh your sign-in permissions',
  resolveAddress: 'look up this address',
  revokeMySessions: 'sign you out everywhere',
  revokePortalToken: "turn off this customer's portal link",
  setPortalVisibility: 'change what this customer can see',
  setPhotoOrder: 'put the shared photos in order',
  routeDrive: "plan the drive between today's stops",
  saveEsignFields: 'save the signature fields on this document',
  voidEsignEnvelope: 'void this signing request',
  callCenterAction: 'file this call on a customer',
  callPromisesList: 'list the promises you made on calls',
  callTaggedMatch: 'match this call to a customer',
  carePlanAdmin: 'change a Roof Care Plan membership',
  convertUnmatchedSms: 'file this text on a customer',
  createCalendarFeedToken: 'make your calendar feed link',
  createTeamMember: 'add a team member',
  deactivateUser: 'deactivate a team member',
  deleteAgentBot: 'remove a bot',
  exportCompanyData: 'export your company data',
  fileStormDrafts: 'file storm outreach drafts into your Agent inbox',
  fileStormOutreachDrafts: 'file storm outreach drafts into your Agent inbox',
  freshEstimateLink: 'make a fresh estimate link',
  getAdminAnalytics: 'load admin analytics',
  getAiTextingStats: 'load your AI texting stats',
  getBusyTimes: 'read your calendar busy times',
  getGoogleCalendarStatus: 'check your Google Calendar connection',
  getThursdayRecording: "load Thursday's recording",
  leadBrief: 'write a brief on this customer',
  listStormOutreach: 'list your storm outreach',
  recordEstimateShared: 'note that this estimate was shared',
  reserveCompanyPrefix: 'reserve your company web address',
  revokeAgentKey: "revoke a bot's API key",
  rotateAccessCodes: 'rotate your access codes',
  runMigrations: 'run data migrations',
  saveAgentBot: 'save a bot',
  saveAgentSettings: 'save your bot settings',
  setupGoogleCalendar: 'connect your Google Calendar',
  thursdayCallAction: 'file a Thursday call',
  updateUserRole: "change a team member's role",
  uploadCompanyLogo: 'upload your company logo',
  validateAccessCode: 'check an access code'
};

// Wave 4: callables that a screen the sample account covers with an
// "available in your real account" card (real-account.js) makes as it opens:
// billing's Stripe payout status, the Bots & API key list, the AI texting
// persona, and the Money view's Stripe balance (which already says inline
// that it is not in the sample account). They still refuse, but without a
// second notice on top of the card: nothing to tell the visitor that the
// screen does not already say.
const QUIET = new Set(['getConnectStatus', 'listAgentKeys', 'previewAiPersona', 'getStripeOverview', 'getJobWeather', 'healthShortcutManage', 'trackUsage', 'flagStatus']); // trackUsage / flagStatus: background pings, nothing to tell the visitor

function sampleGameCard() {
  // Mondays, Eastern-agnostic: the card never shows the dates, the ladder only
  // needs them to be real week starts.
  const d = new Date(); const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  const ymd = (t) => t.toISOString().slice(0, 10);
  const lastMonday = new Date(monday.getTime() - 7 * 86400000);
  const breakdown = [
    { kind: 'task', label: 'Follow-ups done', count: 6, xp: 60 },
    { kind: 'filed', label: 'Calls filed on a customer', count: 3, xp: 30 },
    { kind: 'handled', label: 'Calls handled', count: 5, xp: 15 },
    { kind: 'lead', label: 'New leads', count: 2, xp: 20 },
    { kind: 'review', label: 'Review asks sent', count: 2, xp: 30 },
    { kind: 'collected', label: 'Money collected', count: 3000, xp: 30 },
  ];
  const week = breakdown.reduce((s, b) => s + b.xp, 0); // 185
  // 1,240 XP all time: level 5 "Installer" (floor 1,000, next 1,500)
  return {
    sample: true,
    totalXp: 1240, level: 5, title: 'Installer', levelFloor: 1000, levelNext: 1500,
    week: { start: ymd(monday), xp: week }, lastWeek: { start: ymd(lastMonday), xp: 140 },
    streak: { current: 3, best: 9, activeToday: true },
    breakdown,
  };
}

// One callable, several actions: the action's own words (Call to Close P2,
// 2026-11-09: a Merge tap said it would file the call on a customer).
const WOULD_ACTION = {
  callCenterAction: {
    merge: 'merge these two calls into one (both recordings and notes stay)',
    unmerge: 'split this call back into two',
  },
};

export function sampleCallableMessage(name, payload) {
  const act = payload && typeof payload === 'object' ? String(payload.action || '') : '';
  const byAct = WOULD_ACTION[name];
  const doing = (byAct && Object.prototype.hasOwnProperty.call(byAct, act) && byAct[act]) || WOULD[name];
  return doing
    ? 'In your real account this would ' + doing + '. The sample account never contacts anyone.'
    // Plain words, no function name (UI sweep 2026-10-24: visitors saw '"getAdjusterTacticBoard" runs on…').
    : 'That runs on NBD Pro servers, so it is not in the sample account.';
}

function callableError(name, payload) {
  const e = new Error(sampleCallableMessage(name, payload));
  e.code = 'functions/failed-precondition';
  e.name = 'FirebaseError';
  e.details = { sampleAccount: true, callable: name };
  return e;
}

// The answer for a panel that reads recorded phone calls (see CANNED): "not
// this account's", in the code the real server uses for an owner-only panel.
function noPhoneInSample(name) {
  const e = new Error('The sample account has no phone recordings, so there is no call pipeline or promise list here.');
  e.code = 'functions/permission-denied';
  e.name = 'FirebaseError';
  e.details = { sampleAccount: true, callable: name };
  return e;
}

// The same quiet answer for a walkthrough brief: the sample has no visit recordings.
function noVisitInSample(name) {
  const e = noPhoneInSample(name);
  e.message = 'The sample account has no visit recordings, so there is no walkthrough to brief here.';
  return e;
}

export function getFunctions(app, region) { if (app) FUNCTIONS.app = app; if (region) FUNCTIONS.region = region; return FUNCTIONS; }
export function connectFunctionsEmulator() {}

export function httpsCallable(_functions, name) {
  const fn = async (payload) => {
    await ready();
    if (Object.prototype.hasOwnProperty.call(CANNED, name)) return { data: await CANNED[name](payload) };
    // Wave 2: a send-to-sign callable shows exactly what it would have sent
    // (read-only) before it says no. send-preview.js.
    const shown = await previewFor(name, payload);
    const e = callableError(name, payload);
    // The preview already says it; a second toast on top of it is noise.
    if (!shown && !QUIET.has(name)) demoNotice(e.message, { kind: 'callable', callable: name });
    throw e;
  };
  fn.stream = async () => { throw callableError(name); };
  return fn;
}
export function httpsCallableFromURL(_functions, url) {
  return httpsCallable(_functions, String(url).split('/').pop() || 'callable');
}
export const __nbdDemo = true;

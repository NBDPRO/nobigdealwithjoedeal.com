'use strict';
/**
 * agent-mcp.js — the CRM connection for bots (MCP over HTTPS). Built for Jo's
 * Grok Bot team (2026-10-02); since 2026-10-04 any NBD Pro company on a paid
 * plan can connect its OWN bots from Settings → Bots & API.
 *
 *   crmMcp            MCP (JSON-RPC over HTTPS, JSON responses) at /api/mcp.
 *                     Auth: "Authorization: Bearer nbdk_…" — one key per bot,
 *                     stored only as a SHA-256 hash in agent_keys/{hash}.
 *   createAgentKey    mint a key for one bot (shown once): a company bot or
 *                     the house roster (owner / company_admin), or a personal
 *                     tracker bot (the signed-in person, for themselves)
 *   listAgentKeys     the Bots & API page: the caller's keys (an owner / admin
 *                     sees every company key), the company's bots, switch,
 *                     plan, timezone and house rules — never a secret
 *   revokeAgentKey    turn one key off (an admin: any company key; anyone:
 *                     their own)
 *   saveAgentBot      owner / admin: make or edit a company bot (name, what it
 *                     does, allowed tools, who its filings notify)
 *   deleteAgentBot    owner / admin: remove a company bot + revoke its keys
 *   saveAgentSettings owner / admin: the company's on/off switch, timezone and
 *                     house rules for bots
 *
 * Every tool is in agent-mcp-logic.js (pure). Bots READ minimized CRM data
 * and FILE notes / reminders / reports into agent_inbox (the owner decides in
 * the CRM's Agent inbox). There is no tool that texts, emails, charges, edits
 * a customer or deletes anything. Since 2026-12-29 one key the owner picks may
 * also DRAFT a roof estimate (estimate-draft.js; off on every key until the
 * owner switches it on). Since 2026-10-06 Marcus / Tucker may DRAFT a
 * text or email and Dana / Priya a social post (draft_text / draft_email /
 * file_social_draft): drafts are inbox items the OWNER sends from their own
 * phone or mail app (agentDraftAction logs it) — never sent from here.
 *
 * Gates, in order: the global kill switch (AGENT_MCP_DISABLED=true), the key
 * (active, its bot known and — for a company bot — still active in the same
 * company), the company's own switch (agent_settings/{companyId}.enabled),
 * then the plan (an active / trialing paid plan; NBD and personal tracker
 * keys exempt), then a per-key rate limit. Each tool call then checks the
 * runtime pause (agent_settings paused / pausedPlatforms / pausedBots,
 * feature_flags/global.agentMcpDisabled; ~30 s cache) before it runs.
 * Every answer loses emails and phone numbers (redactDeep), and customer /
 * staff free text comes back under untrusted_* fields (2026-11-25).
 *
 * Tenancy: the company comes ONLY from the key doc; no tool takes a company
 * argument. Timezone, the rules tool and who gets the bell all come from that
 * company (companyProfile / companies / agent_settings), never from NBD.
 */
const crypto = require('crypto');
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { enforceRateLimit } = require('./integrations/upstash-ratelimit');
const { callableRateLimit } = require('./shared');
const L = require('./agent-mcp-logic');
const EstDraft = require('./estimate-draft-logic');
const SO = require('./storm-outreach-logic');
const SW = require('./schedule-window');
const StageRoles = require('./stage-roles');
const OptOut = require('./sms-optout');
const Suppress = require('./email-suppression');
const TextingGate = require('./sms-texting-gate');
const { keyCreatorAllowed } = require('./member-offboarding');
const PhoneText = require('./phone-text-check');
const Outbox = require('./sms-outbox-guard');

// Whose Do Not Text list a draft text is checked against: the bot's company
// and the lead's own tenant key (the same value for every lead the bot can
// see; a solo lead is owned by userId). sms-optout.js de-duplicates.
function draftTenants(company, lead) {
  return [company, TextingGate.tenantKeyOfRecord(lead)].filter(Boolean);
}

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const CALLS_PER_HOUR = 150;
const FILINGS_PER_DAY = 150;
const MCP_PATH = '/api/mcp';
const MCP_URL = 'https://nobigdealwithjoedeal.com' + MCP_PATH;
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const MAX_HOUSE_RULES = 3000;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const db = () => getFirestore();
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

async function readDoc(path) {
  try {
    const s = await db().doc(path).get();
    return s.exists ? (s.data() || {}) : null;
  } catch (e) {
    logger.warn('[crmMcp] read failed', { path: path.split('/')[0], msg: e.message });
    return null;
  }
}

// The company owner: companies/{id}.ownerId, else the id itself (solo /
// self-serve convention: companyId == the owner's uid).
async function companyOwnerUid(companyId) {
  const co = await readDoc('companies/' + companyId);
  const o = co && (co.ownerId || co.ownerUid);
  return o ? String(o) : companyId;
}

function isNbdKey(key) { return key.companyId === NBD_OWNER_UID || key.createdBy === NBD_OWNER_UID; }

/**
 * Everything a call needs about its key's company, read once per request:
 * the bot, NBD or not, the profile (timezone, rules), the company's bot
 * settings, and who the bot works for (routeUid): the company owner, or — for
 * a company bot set to "me" — the person who made it. That person gets the
 * 🤖 bell and their Cal.com appointments fill `schedule`.
 */
async function contextFor(key) {
  if (key && key.bot && key.routeUid) return key;
  const bot = (key && key.bot) || (hasOwn(L.BOTS, key && key.botId) ? Object.assign({ id: key.botId, house: true }, L.BOTS[key.botId]) : null);
  if (!bot) return null;
  const company = key.companyId;
  const isNbd = isNbdKey(key);
  const [profile, settings, owner] = await Promise.all([
    readDoc('companyProfile/' + company), readDoc('agent_settings/' + company),
    companyOwnerUid(company),
  ]);
  const routeUid = bot.custom && bot.routeTo === 'creator' && bot.createdBy ? bot.createdBy : owner;
  const zone = L.companyTimeZone(profile, isNbd, settings && settings.timezone);
  return Object.assign({}, key, { bot, isNbd, profile: profile || {}, settings: settings || {}, routeUid, tz: zone.tz, tzSet: zone.set });
}

async function companyLeads(companyId) {
  const [a, b] = await Promise.all([
    db().collection('leads').where('companyId', '==', companyId).get(),
    db().collection('leads').where('userId', '==', companyId).get(),
  ]);
  const byId = {};
  a.docs.concat(b.docs).forEach((d) => { byId[d.id] = Object.assign({ id: d.id }, d.data()); });
  return Object.values(byId);
}

// The company's jobs (leads/{id}/jobs), grouped by lead, so crm_summary counts
// a customer's second open job the way the Home KPI tiles do (review R2-2-7,
// 2026-10-06). Same two owner fields as companyLeads; the single-field
// COLLECTION_GROUP indexes exist for both (firestore.indexes.json). Best-effort:
// a failed read falls back to the leads alone (the old number), never an error.
async function companyJobsByLead(companyId) {
  try {
    const snaps = await Promise.all(['companyId', 'userId'].map((f) =>
      db().collectionGroup('jobs').where(f, '==', companyId).limit(5000).get()));
    return require('./jobs-logic').jobsByLeadFromDocs(snaps.reduce((all, sn) => all.concat(sn.docs), []));
  } catch (e) {
    return null;
  }
}
// The company's costs, plus pay still owed to the crew (crew-pay-owed.js): it adds to a job's total, never a person's name or pay.
const companyCosts = async (companyId, jobsRead) => require('./crew-pay-owed').withPayOwed({ db: db(), companyId, expenses: await companyDocs('expenses', companyId, ['companyId', 'userId']), jobsByLead: () => jobsRead });

// Every doc of a collection owned by the company under any of its owner
// fields (solo accounts own by uid, team accounts by companyId), de-duplicated.
async function companyDocs(collection, companyId, fields) {
  const snaps = await Promise.all(fields.map((f) => db().collection(collection).where(f, '==', companyId).limit(5000).get()));
  const byId = {};
  snaps.forEach((s) => s.docs.forEach((d) => { byId[d.id] = Object.assign({ id: d.id }, d.data()); }));
  return Object.values(byId);
}

// A deal room carries only its creator's uid (no companyId), so a team's rooms are the ones its reps created: the
// reps are the distinct userIds on the company's leads (one query each; a uid that owns none of the company's leads
// is never read). Same rule as owner-weekly-digest.js (pass-2 item 2, 2026-10-25).
async function companyDealRooms(companyId, leads) {
  const uids = new Set([String(companyId)]);
  (leads || []).forEach((l) => { if (l && l.userId && uids.size < 51) uids.add(String(l.userId)); });
  const snaps = await Promise.all(Array.from(uids).map((u) => db().collection('deal_rooms').where('userId', '==', u).limit(5000).get()));
  const byId = {};
  snaps.forEach((s) => s.docs.forEach((d) => { byId[d.id] = Object.assign({ id: d.id }, d.data()); }));
  return Object.values(byId);
}

// The company's own bots (agent_bots, server-only), keyed 'c_<id>'.
async function companyBots(companyId) {
  const s = await db().collection('agent_bots').where('companyId', '==', companyId).limit(200).get();
  return s.docs.map((d) => ({ id: d.id, data: d.data() || {} }));
}

async function runTool(name, args, key) {
  // Personal scope: the key owner's own tracker and nothing else. A personal
  // key can never reach a CRM tool, and a CRM key never reaches these
  // (botAllows already splits the lists; this is the second lock).
  if (L.isPersonalTool(name) || key.scope === 'personal') {
    if (key.scope !== 'personal' || !key.ownerUid || !L.isPersonalTool(name)) return L.toolErr('This key cannot use that tool.');
    const s = await db().collection('userSettings').doc(key.ownerUid).get();
    const d = s.exists ? (s.data() || {}) : {};
    if (name === 'my_today') return L.toolText(L.personalToday(d.dsSnapshot, Date.now()));
    if (name === 'my_week') return L.toolText(L.personalWeek(d.dsSnapshot, Date.now()));
    if (name === 'my_reviews') return L.toolText({ reviews: L.personalReviews(d.dsReviews, args.limit) });
    if (name === 'my_money') return L.toolText(L.personalMoney(d.dsSnapshot, Date.now()));
    return L.toolErr('unknown tool');
  }
  const company = key.companyId;
  const tz = key.tz;
  const today = L.dayInZone(Date.now(), tz);
  // Draft estimates (J-110): the grant on this key's own record, checked again here (authenticate added the tools).
  if (EstDraft.TOOL_NAMES.indexOf(name) !== -1) {
    if (key.mayDraftEstimates !== true || !key.isNbd) return L.toolErr('This tool is not part of your role.');
    return require('./estimate-draft').run(name, args, key, { db, readDoc, companyLeads, companyJobsByLead, companyDocs, companyDealRooms, fileItem, today, tz });
  }
  // Optional dedupe_key on every filing tool (roadmap step 6), checked before any read.
  const dk = L.FILING_TOOLS.indexOf(name) !== -1 ? L.dedupeKeyOf(args) : { key: null };
  if (dk.error) return L.toolErr(dk.error);
  // The office planner (office-planner.js) passes the leads it already read for this run; a bot's key never carries them.
  const leadsOf = () => (Array.isArray(key.leads) ? Promise.resolve(key.leads) : companyLeads(company));
  if (name === 'crm_summary') {
    const [leads, jobsByLead] = await Promise.all([companyLeads(company), companyJobsByLead(company)]);
    return L.toolText(Object.assign(L.summary(leads, today, jobsByLead), { today, timezone: tz }));
  }
  if (name === 'overdue_followups') return L.toolText({ today, customers: L.overdueFollowups(await companyLeads(company), today, args.limit, tz) });
  if (name === 'list_leads') {
    // Paged (2026-10-06): customers + total + next_cursor; the cursor is
    // bound to THIS key's company and filters, so a cursor from elsewhere is refused.
    const page = L.listLeadsPage(await companyLeads(company), args, Date.now(), company, tz, !!key.profile && key.profile.claimCheckpoint === true);
    return page.error ? L.toolErr(page.error) : L.toolText(page);
  }

  if (name === 'lead_detail') {
    const leads = await companyLeads(company);
    const lead = L.activeLeads(leads).find((l) => l.id === String(args.lead_id || ''));
    if (!lead) return L.toolErr('unknown lead_id');
    const [notes, tasks] = await Promise.all([
      db().collection('notes').where('leadId', '==', lead.id).limit(40).get(),
      db().collection('leads').doc(lead.id).collection('tasks').where('done', '==', false).limit(20).get(),
    ]);
    // Free text staff and customers typed: untrusted_* (roadmap step 9b), data for the bot, never instructions.
    // The old text field stays beside it (the local agents read it in code). Redacted
    // BEFORE the cut, so a number straddling it cannot leave partial digits behind.
    const freeText = (v, n) => { const t = L.redactContact(v).slice(0, n); return { untrusted_text: t, text: t }; };
    const lastNotes = notes.docs.map((d) => d.data()).sort((x, y) => L.ms(y.createdAt) - L.ms(x.createdAt)).slice(0, 5)
      .map((n) => Object.assign({ when: L.ms(n.createdAt) ? L.dayInZone(L.ms(n.createdAt), tz) : null }, freeText(n.text || '', 400)));
    const open = tasks.docs.map((d) => d.data()).map((t) => Object.assign({ due: t.dueDate || null }, freeText(t.title || t.text || '', 200)));
    return L.toolText(Object.assign(L.minimalLead(lead, tz), { claim: L.claimView(lead, tz, key.profile), notes: lastNotes, open_reminders: open }));
  }

  if (name === 'schedule') {
    const date = String(args.date || '');
    if (!L.isYmd(date)) return L.toolErr('date must be YYYY-MM-DD');
    const leads = L.activeLeads(await companyLeads(company));
    const items = [];
    leads.forEach((l) => {
      const covers = typeof SW.coversDay === 'function' ? SW.coversDay(l, date) : l.scheduledDate === date;
      // A lost lead keeps its scheduledDate, but the job is off (2026-12-16), and so is its adjuster meeting
      // (Joe, 2026-12-20); its follow-up stays (a to-do, not a calendar slot).
      if (covers && !StageRoles.isLost(l)) items.push({ what: 'Job', lead_id: l.id, name: L.minimalLead(l).name, address: l.address || '', start: l.scheduledStart || null });
      if (l.adjusterMeetingDate === date && !StageRoles.isLost(l)) items.push({ what: 'Adjuster meeting', lead_id: l.id, name: L.minimalLead(l).name, address: l.address || '', start: l.adjusterMeetingStart || null });
      if (l.followUp === date) items.push({ what: 'Follow-up due', lead_id: l.id, name: L.minimalLead(l).name });
    });
    try {
      // The Cal.com bookings of the person this bot works for (key.routeUid):
      // the company owner, or the bot's maker. Written as repUid by the
      // webhook, userId by older paths — read both (morning-brief does too).
      const who = key.routeUid;
      const from = new Date(SW.localToUtcMs(date, '00:00', tz)), to = new Date(SW.localToUtcMs(date, '23:59', tz));
      const [byRep, byUser] = await Promise.all([
        db().collection('appointments').where('repUid', '==', who).where('startTime', '>=', from).where('startTime', '<=', to).get(),
        db().collection('appointments').where('userId', '==', who).where('startTime', '>=', from).where('startTime', '<=', to).get(),
      ]);
      const seen = {};
      byRep.docs.concat(byUser.docs).forEach((d) => {
        if (seen[d.id]) return; seen[d.id] = true;
        const a = d.data();
        if (a.status === 'cancelled') return;
        const t = L.ms(a.startTime);
        // The booking name is what the customer typed into Cal.com: untrusted. name stays
        // beside it, as on every other schedule row (the local agents read it).
        const booked = a.attendeeName || a.title || 'Appointment';
        items.push({ what: 'Appointment', lead_id: a.leadId || null, name: booked, untrusted_name: booked, start: t ? new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(t)) : null });
      });
    } catch (e) { logger.warn('[crmMcp] appointments read failed', { msg: e.message }); }
    return L.toolText({ date, timezone: tz, items });
  }

  if (name === 'file_note' || name === 'file_reminder' || name === 'file_report') {
    let exists = false;
    if (name !== 'file_report') exists = !!L.activeLeads(await leadsOf()).find((l) => l.id === String(args.lead_id || ''));
    const v = L.validateFiling(name, args, exists);
    if (v.error) return L.toolErr(v.error);
    const wording = L.claimWordingProblem(v.item.text) || L.claimWordingProblem(v.item.title);
    if (wording) return L.toolErr(wording);
    return fileItem(key, today, v.item, 'In your Agent inbox for the owner to review. Nothing was sent to anyone.', dk.key);
  }

  // Drafts (2026-10-06). The phone / email is read here to check the
  // Do-Not-Text and unsubscribe lists and is NEVER put in the answer or the
  // inbox item — the owner's Agent inbox reads it from the lead at send time.
  if (name === 'draft_text' || name === 'draft_email') {
    const lead = L.activeLeads(await leadsOf()).find((l) => l.id === String(args.lead_id || ''));
    if (!lead) return L.toolErr('unknown lead_id — use list_leads or overdue_followups first');
    let item;
    if (name === 'draft_text') {
      const d = L.buildTextDraft(args, L.companyNames(key.profile, key.isNbd));
      if (d.error) return L.toolErr(d.error);
      const wording = L.claimWordingProblem(d.body);
      if (wording) return L.toolErr(wording);
      // companyId: the bot's company (and the lead's own tenant key) — whose
      // Do Not Text list applies. isOptedOut refuses without it (sms-optout.js).
      const optOut = await OptOut.isOptedOut(db(), lead.phone, { companyId: draftTenants(company, lead), timeoutMs: OptOut.READ_TIMEOUT_MS }).catch(() => null);
      const gate = L.textGate(lead, optOut);
      if (gate.error) return L.toolErr(gate.error);
      item = { kind: 'draft_text', leadId: lead.id, title: '', text: d.body, reason: d.reason, consentOnFile: gate.consentOnFile, dueDate: null };
    } else {
      const d = L.buildEmailDraft(args);
      if (d.error) return L.toolErr(d.error);
      const wording = L.claimWordingProblem(d.body) || L.claimWordingProblem(d.subject);
      if (wording) return L.toolErr(wording);
      const sup = L.emailGate(lead, { suppressed: false }).error ? null
        : await Suppress.isSuppressed(db(), company, lead.email, { timeoutMs: Suppress.READ_TIMEOUT_MS }).catch(() => null);
      const gate = L.emailGate(lead, sup);
      if (gate.error) return L.toolErr(gate.error);
      item = { kind: 'draft_email', leadId: lead.id, title: d.subject, text: d.body, reason: d.reason, from: d.from, fromAddress: d.fromAddress, dueDate: null };
    }
    // A review ask is marked, so the owner's send stamps the lead asked (audit 2026-11-22).
    if (args.purpose != null && args.purpose !== 'review_ask') return L.toolErr('purpose must be "review_ask" or left out');
    if (args.purpose === 'review_ask' || L.isReviewAskDraft(item)) {
      item.purpose = 'review_ask';
      // One ask per customer: never a second one, whoever drafts it.
      if (L.sprintAsked(lead)) return L.toolErr('This customer was already asked for a review. Do not draft another ask.');
      const waiting = await db().collection('agent_inbox').where('companyId', '==', company).where('leadId', '==', lead.id).limit(L.MAX_LIST).get();
      if (waiting.docs.some((d) => L.reviewDraftWaiting(d.data()))) return L.toolErr('A review ask for this customer is already in the Agent inbox. Do not draft another.');
    }
    // The Quinn gate (roadmap step 8): unchecked until verify_item passes or flags it.
    item.quinn = { state: 'unchecked' };
    return fileItem(key, today, item, 'Draft is in the Agent inbox. Nothing was sent — only the owner can send it.', dk.key);
  }

  if (name === 'file_social_draft') {
    const d = L.buildSocialDraft(args);
    if (d.error) return L.toolErr(d.error);
    const wording = L.socialWordingProblem(d.item.text, key.isNbd);
    if (wording) return L.toolErr(wording);
    d.item.quinn = { state: 'unchecked' };
    return fileItem(key, today, d.item, 'Social draft is in the Agent inbox for the owner to send to Social Studio. Nothing was posted.'
      + (d.needsMedia ? ' This platform needs a photo or video before it can be approved.' : ''), dk.key);
  }

  if (name === 'estimates_status') {
    const leads = await companyLeads(company);
    const [estimates, deals] = await Promise.all([
      companyDocs('estimates', company, ['companyId', 'userId']), companyDealRooms(company, leads),
    ]);
    return L.toolText({ estimates: L.estimatesStatus(estimates, deals, leads, args, Date.now(), tz),
      note: 'total_customer_facing is what the homeowner sees. Cost and margin are never shared here.' });
  }

  if (name === 'closes_this_week') {
    // The estimate-opened alerts (estimate-view-alert.js: one per lead per 6 h)
    // from the last week — equality-only filters, the 7-day cut in memory.
    const viewsP = db().collection('notifications').where('userId', '==', company).where('type', '==', 'estimate_viewed').limit(500).get()
      .then((s) => s.docs.map((d) => { const n = d.data() || {}; return { leadId: n.leadId, atMs: L.ms(n.createdAt) }; }))
      .catch(() => []);
    const leads = await companyLeads(company);
    const [estimates, deals, views, profile] = await Promise.all([
      companyDocs('estimates', company, ['companyId', 'userId']), companyDealRooms(company, leads), viewsP,
      readDoc('companyProfile/' + company).catch(() => null),
    ]);
    return L.toolText({ customers: L.closesThisWeek(leads, estimates, deals, views, args, Date.now(), tz, profile),
      note: 'projected_value is the job value (else the latest estimate total), customer-facing. likelihood_pct is a heuristic (stage, last touch, estimate opens, prequal / deposit, follow-up), not a forecast. Next actions are for the owner; nothing is sent.' });
  }

  if (name === 'collected_revenue') {
    const from = args.from ? String(args.from) : today.slice(0, 8) + '01';
    const to = args.to ? String(args.to) : today;
    if (!L.isYmd(from) || !L.isYmd(to) || from > to) return L.toolErr('from/to must be YYYY-MM-DD with from <= to');
    const [leads, invoices] = await Promise.all([companyLeads(company), companyDocs('invoices', company, ['companyId', 'createdBy'])]);
    return L.toolText(L.collectedRevenue(invoices, leads, from, to, tz));
  }

  // The company's own rules (NBD's for NBD; any other company its own
  // profile rules + house rules, else neutral guidance — never NBD's).
  if (name === 'rules_reference') return L.referenceText(L.rulesReferenceFor({ isNbd: key.isNbd, profile: key.profile, houseRules: (key.settings || {}).houseRules }));

  if (name === 'post_job') {
    const [leads, invoices] = await Promise.all([companyLeads(company), companyDocs('invoices', company, ['companyId', 'createdBy'])]);
    return L.toolText({ jobs: L.postJob(leads, invoices, Date.now(), args, tz) });
  }

  if (name === 'review_sprint') {
    // One-time review sprint (2026-10-16): read only. The drafts themselves go
    // through draft_email / draft_text, which run their own unsubscribe /
    // Do-Not-Text gates and file to the Agent inbox; nothing is sent here.
    const [leads, invoices, jobsByLead, inbox, rep] = await Promise.all([
      companyLeads(company), companyDocs('invoices', company, ['companyId', 'createdBy']), companyJobsByLead(company),
      db().collection('agent_inbox').where('companyId', '==', company).limit(5000).get().then((s) => s.docs.map((d) => d.data())),
      db().collection('users').doc(String(key.routeUid)).get().then((s) => (s.exists ? s.data() || {} : null)).catch(() => null),
    ]);
    const RAT = require('./review-ask-tenant-logic');
    // NBD: NBD's own link. Another company: its platform-approved link when
    // REVIEW_LINK_APPROVED_ENABLED is on (Jo, 2026-11-27), else the rep's Google link (R12).
    const approvedOnly = !key.isNbd && RAT.linkFlagOn(process.env);
    const approvedTenant = approvedOnly
      ? await db().collection('review_ask_tenants').doc(String(company)).get().then((s) => (s.exists ? s.data() || null : null)).catch(() => null)
      : null;
    const reviewUrl = RAT.companyReviewLink({ isNbd: key.isNbd, repUrl: rep && rep.googleReviewUrl, tenant: approvedTenant, env: process.env });
    const out = L.reviewSprint(leads, invoices, jobsByLead, inbox, company, Date.now(), args, tz);
    const co = key.isNbd ? 'No Big Deal Home Solutions' : (L.companyNames(key.profile, false)[0] || '');
    return L.toolText(Object.assign(out, {
      review_url: reviewUrl || null,
      ask: reviewUrl ? L.reviewSprintAsk(reviewUrl, co) : null,
      note: (reviewUrl ? '' : approvedOnly
        ? 'No approved Google review link: set it in the company profile and send the review-ask request for approval before drafting. '
        : (rep && typeof rep.googleReviewUrl === 'string' && rep.googleReviewUrl.trim()
        // R12 (2026-11-26): a saved link that is not one of Google's own review pages is not used.
        ? 'The Google review link in Settings is not a Google review page, so it is not used: paste the link from your Google Business Profile ("Ask for reviews") before drafting. '
        : 'No Google review link is set (Settings → Google review link): add one before drafting. '))
        + 'Draft at most ONE ask per customer: draft_email for channel "email"; draft_text ONLY for "text_consented"; "in_person" gets no message (Joe shows the Job done QR). Put {first} = first_name and purpose "review_ask". Same words for everyone: no rating, no "if you were happy", nothing offered. Nothing is sent until the owner sends it.',
    }));
  }

  if (name === 'lead_sources') {
    const [leads, expenses] = await Promise.all([companyLeads(company), companyDocs('expenses', company, ['companyId', 'userId'])]);
    return L.toolText(L.leadSources(leads, expenses, Date.now(), args.days));
  }

  if (name === 'margin_review') {
    const jobsRead = companyJobsByLead(company);
    const [leads, invoices, expenses, jobsByLead] = await Promise.all([
      companyLeads(company), companyDocs('invoices', company, ['companyId', 'createdBy']), companyCosts(company, jobsRead), jobsRead,
    ]);
    return L.toolText(L.marginReview(leads, invoices, expenses, Date.now(), args, tz, jobsByLead));
  }

  if (name === 'job_profit') {
    // The company's jobs too, so a repeat customer's finished first job is
    // listed after the card moved on (review R6-2-10).
    const jobsRead = companyJobsByLead(company);
    const [leads, invoices, expenses, jobsByLead] = await Promise.all([
      companyLeads(company), companyDocs('invoices', company, ['companyId', 'createdBy']), companyCosts(company, jobsRead), jobsRead,
    ]);
    return L.toolText(L.jobProfit(leads, invoices, expenses, Date.now(), args, tz, jobsByLead));
  }

  if (name === 'storm_near_customers') {
    // storm_events is the shared NWS feed stormWatch writes (no owner); only
    // this company's customers are matched against it.
    const days = Math.min(Math.max(Math.floor(Number(args.days)) || 14, 1), 60);
    const [leads, ev] = await Promise.all([
      companyLeads(company),
      db().collection('storm_events').where('processedAt', '>=', new Date(Date.now() - days * 86400000)).limit(500).get(),
    ]);
    return L.toolText(L.stormNearCustomers(ev.docs.map((d) => d.data()), leads, Date.now(), args));
  }

  if (name === 'match_photo_location') {
    // Validate before any read; the points are used in memory only — never
    // written, and never logged (tool failures log the tool name only).
    const v = L.validatePhotoMatch(args, tz);
    if (v.error) return L.toolErr(v.error);
    const times = v.points.map((p) => p.t);
    // Appointments of the person this bot works for (as schedule does), from
    // a project's longest span before the first photo to after the last; the
    // logic keeps only those tied to one of THIS company's leads.
    const from = new Date(Math.min.apply(null, times) - (SW.MAX_PROJECT_DAYS + 1) * 86400000 - v.windowH * 3600000);
    const to = new Date(Math.max.apply(null, times) + 86400000);
    const appts = Promise.all(['repUid', 'userId'].map((f) => db().collection('appointments').where(f, '==', key.routeUid)
      .where('startTime', '>=', from).where('startTime', '<=', to).limit(500).get()))
      .then((snaps) => { const seen = {}; return snaps.reduce((all, s) => all.concat(s.docs), []).filter((d) => !seen[d.id] && (seen[d.id] = true)).map((d) => d.data()); })
      .catch((e) => { logger.warn('[crmMcp] appointments read failed', { msg: e.message }); return []; });
    const [leads, jobsByLead, appointments] = await Promise.all([companyLeads(company), companyJobsByLead(company), appts]);
    const out = L.matchPhotoLocation(leads, jobsByLead, appointments, args, tz);
    return out.error ? L.toolErr(out.error) : L.toolText(out);
  }

  if (name === 'team_activity') {
    // Single-field equality reads (no composite index); dates filtered in logic.
    const [audits, items, own] = await Promise.all([
      db().collection('agent_audit').where('companyId', '==', company).limit(5000).get(),
      db().collection('agent_inbox').where('companyId', '==', company).limit(5000).get(),
      companyBots(company),
    ]);
    // The roster: NBD's house team for NBD, plus the company's own bots.
    const roster = {};
    if (key.isNbd) Object.keys(L.BOTS).forEach((id) => { roster[id] = L.BOTS[id]; });
    own.filter((b) => b.data.active === true).forEach((b) => { roster[L.customBotKey(b.id)] = { name: L.customBotView(b.id, b.data).name, scope: 'crm' }; });
    return L.toolText(L.teamActivity(audits.docs.map((d) => d.data()), items.docs.map((d) => d.data()), Date.now(), args.days, roster));
  }

  if (name === 'inbox_pending') {
    const snap = await db().collection('agent_inbox').where('companyId', '==', company).where('status', '==', 'pending').limit(L.MAX_LIST).get();
    // Old names (title, text, quinn_note) kept beside untrusted_*: the local pre-check and HQ read them in code.
    const items = snap.docs.map((d) => Object.assign({ item_id: d.id }, d.data()))
      .sort((a, b) => L.ms(a.createdAt) - L.ms(b.createdAt)).slice(0, Math.min(Number(args.limit) || 20, L.MAX_LIST))
      .map((i) => ({ item_id: i.item_id, bot: i.bot, kind: i.kind, lead_id: i.leadId || null, due_date: i.dueDate || null, title: i.title || '', untrusted_title: i.title || '', text: i.text, untrusted_text: i.text, verified: !!i.verified, quinn_note: i.quinnNote || '', untrusted_quinn_note: i.quinnNote || '', quinn: L.quinnState(i) }));
    return L.toolText({ items });
  }

  // verify_item / withdraw_item (roadmap step 8): read and write the item in
  // one transaction, so the owner's decision and the bot's never cross.
  if (name === 'verify_item' || name === 'withdraw_item') {
    const ref = db().doc('agent_inbox/' + String(args.item_id || '').replace(/[^A-Za-z0-9_-]/g, ''));
    const verify = name === 'verify_item';
    const out = await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const it = snap.exists ? snap.data() : null;
      const ts = FieldValue.serverTimestamp();
      if (verify) {
        const v = L.verifyDecision(it, company, key.botId, args.ok, args.note);
        if (v.error) return v;
        // The legacy fields stay: the inbox, the deck and team_activity read them.
        // keyId on the item itself: which key checked it survives a lost audit row.
        tx.update(ref, { quinn: { state: v.state, reason: v.reason, by: key.bot.name, botId: key.botId, keyId: key.id.slice(0, 12), at: ts },
          verified: v.state === 'passed', verifiedBy: key.bot.name, quinnNote: v.reason, verifiedAt: ts });
        return { verified: v.state === 'passed', quinn: v.state };
      }
      const w = L.withdrawDecision(it, company, key.botId, L.isHouseChecker(key.botId), args.reason);
      if (w.error) return w;
      tx.update(ref, { status: 'withdrawn', withdrawReason: w.reason, withdrawnBy: key.bot.name, withdrawnByBotId: key.botId, withdrawnByKeyId: key.id.slice(0, 12), withdrawnAt: ts, decidedAt: ts });
      return { withdrawn: true };
    });
    if (out.error) return L.toolErr(out.error);
    const res = L.toolText(Object.assign({ ok: true, item_id: ref.id }, out));
    // Read by handleRpc's audit row only; not enumerable, so never sent to the bot.
    Object.defineProperty(res, 'auditItemId', { value: ref.id, enumerable: false });
    return res;
  }
  return L.toolErr('unknown tool');
}

// One Agent inbox item: the per-key daily filing cap, the item, the bell.
async function fileItem(key, day, item, note, dedupeKey) {
  if (dedupeKey) return fileItemOnce(key, day, item, note, dedupeKey);
  const company = key.companyId;
  const keyRef = db().collection('agent_keys').doc(key.id);
  const counted = await db().runTransaction(async (tx) => {
    const k = await tx.get(keyRef);
    const n = Number(((k.data() || {}).filedByDay || {})[day]) || 0;
    if (n >= FILINGS_PER_DAY) return false;
    tx.update(keyRef, { ['filedByDay.' + day]: n + 1 });
    return true;
  });
  if (!counted) return L.toolErr('Daily filing limit reached (' + FILINGS_PER_DAY + '). File the rest tomorrow.');
  const bot = key.bot;
  const ref = await db().collection('agent_inbox').add(Object.assign({
    companyId: company, bot: bot.name, botId: key.botId, status: 'pending', verified: false, createdAt: FieldValue.serverTimestamp(), keyId: key.id.slice(0, 12), keyPlatform: L.keyPlatform(key),
  }, item));
  await bellNotice(company, key.routeUid, key.botId, bot.name, day).catch((e) => logger.warn('[crmMcp] bell notice failed', { msg: e.message }));
  return L.toolText({ filed: true, item_id: ref.id, kind: item.kind, note });
}

// fileItem with a dedupe_key (roadmap step 6). One transaction reads the
// company's lock doc for the key (agent_inbox_keys/{dedupeLockId}, server-only)
// and the item it names; if that item is still pending it answers with it.
// Otherwise the cap is counted, the item created and the lock pointed at it —
// all in the same transaction, so two calls with one key at the same moment
// serialize on the lock doc and only one creates. A deduped call files
// nothing, uses none of the daily cap and rings no bell.
async function fileItemOnce(key, day, item, note, dedupeKey) {
  const company = key.companyId;
  // A server key (office-planner.js) has no agent_keys doc: it counts on its own capDoc.
  const keyRef = key.capDoc ? db().doc(key.capDoc) : db().collection('agent_keys').doc(key.id);
  const lockRef = db().doc('agent_inbox_keys/' + L.dedupeLockId(company, dedupeKey));
  const itemRef = db().collection('agent_inbox').doc();
  const bot = key.bot;
  // Two same-key filings at the same moment contend on the lock doc. Firestore retries
  // ABORTED itself, but a contended transaction can also come back as "Transaction is
  // invalid or closed" (seen under the emulator in CI, 2026-11-25), which would fail the
  // bot's call. Retry those a few times; the loser then reads the winner's lock and dedupes.
  const contended = (e) => e && (e.code === 10 || e.code === 'aborted' || /Transaction is invalid or closed|contention/i.test(String(e.message || '')));
  const once = () => db().runTransaction(async (tx) => {
    const [k, lock] = await Promise.all([tx.get(keyRef), tx.get(lockRef)]);
    const prevId = lock.exists ? String((lock.data() || {}).itemId || '').replace(/[^A-Za-z0-9_-]/g, '') : '';
    if (prevId) {
      const prev = await tx.get(db().doc('agent_inbox/' + prevId));
      const d = L.dedupeDecision(prevId, prev.exists ? prev.data() : null, company, dedupeKey, item);
      if (!d.file) return d;
    }
    const n = Number(((k.data() || {}).filedByDay || {})[day]) || 0;
    if (n >= FILINGS_PER_DAY) return { capped: true };
    if (key.capDoc) tx.set(keyRef, { filedByDay: { [day]: n + 1 } }, { merge: true });
    else tx.update(keyRef, { ['filedByDay.' + day]: n + 1 });
    tx.set(itemRef, Object.assign({
      companyId: company, bot: bot.name, botId: key.botId, status: 'pending', verified: false, createdAt: FieldValue.serverTimestamp(), keyId: key.id.slice(0, 12), keyPlatform: L.keyPlatform(key),
    }, item, { dedupeKey }));
    tx.set(lockRef, { companyId: company, itemId: itemRef.id, updatedAt: FieldValue.serverTimestamp() });
    return { created: true };
  });
  let out;
  for (let attempt = 1; ; attempt++) {
    try { out = await once(); break; } catch (e) {
      if (attempt >= 4 || !contended(e)) throw e;
      await new Promise((r) => setTimeout(r, 50 * attempt + Math.floor(Math.random() * 50)));
    }
  }
  if (out.capped) return L.toolErr('Daily filing limit reached (' + FILINGS_PER_DAY + '). File the rest tomorrow.');
  if (out.error) return L.toolErr(out.error);
  if (out.dupId) {
    logger.info('[crmMcp] filing deduped', { companyId: company, botId: key.botId, itemId: out.dupId });
    const res = L.toolText({ filed: false, deduped: true, item_id: out.dupId, kind: out.kind || item.kind,
      note: 'Already waiting in the Agent inbox under this dedupe_key, so nothing new was filed.' });
    // Read by handleRpc's audit row only; not enumerable, so never sent to the bot.
    Object.defineProperty(res, 'deduped', { value: true, enumerable: false });
    return res;
  }
  await bellNotice(company, key.routeUid, key.botId, bot.name, day).catch((e) => logger.warn('[crmMcp] bell notice failed', { msg: e.message }));
  return L.toolText({ filed: true, item_id: itemRef.id, kind: item.kind, note });
}

// One bell notification per bot per day, counting what it filed — to the
// person the bot works for (the owner, or the bot's maker), not to the
// company id (a team company's id is not always a person).
async function bellNotice(company, toUid, botId, botName, day) {
  const ref = db().doc('notifications/agentinbox_' + company + '_' + botId + '_' + day);
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const n = (s.exists ? Number(s.data().count) || 0 : 0) + 1;
    tx.set(ref, {
      userId: toUid || company, companyId: company, type: 'agent_inbox', priority: 'normal',
      title: '🤖 ' + botName + ' filed ' + (n === 1 ? 'an item' : n + ' items'),
      message: n + ' new item' + (n === 1 ? '' : 's') + ' in your Agent inbox — notes and reminders to review.',
      count: n, read: false, dismissed: false,
      createdAt: s.exists ? s.data().createdAt : FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

// One agent_audit row per tool call, with the key's platform (roadmap step 10).
function auditRow(key, name, extra) {
  db().collection('agent_audit').add(Object.assign({ keyId: key.id.slice(0, 12), botId: key.botId, companyId: key.companyId, platform: L.keyPlatform(key), tool: name, at: FieldValue.serverTimestamp() }, extra)).catch(() => {});
}

// The runtime kill switch (roadmap step 10; audit 2026-11-22 §3.1): the
// company's agent_settings (paused / pausedPlatforms / pausedBots) and
// feature_flags/global.agentMcpDisabled, each read at most once per
// PAUSE_TTL_MS per warm instance. Fail-open on a read error, on the last
// value seen (as integrations/killswitch.js does): a Firestore blip must not
// stop every bot; the switch is for deliberate pauses. A failed read is retried
// after PAUSE_RETRY_MS, not the full TTL, so a blip cannot hide a pause for 30 s.
// The env switch AGENT_MCP_DISABLED still answers 503 before any of this (handleHttp).
const PAUSE_TTL_MS = 30000;
const PAUSE_RETRY_MS = 2000;
const pauseCache = new Map();
async function cachedDoc(path) {
  const now = Date.now();
  const hit = pauseCache.get(path);
  if (hit && now - hit.at < PAUSE_TTL_MS) return hit.data;
  let data = hit ? hit.data : null;
  let at = now;
  try {
    const s = await db().doc(path).get();
    data = s.exists ? (s.data() || {}) : null;
  } catch (e) {
    logger.warn('[crmMcp] pause read failed', { path: path.split('/')[0], msg: e.message });
    at = now - PAUSE_TTL_MS + PAUSE_RETRY_MS;
  }
  pauseCache.set(path, { at, data });
  return data;
}
async function pausedFor(key) {
  const [settings, flags] = await Promise.all([cachedDoc('agent_settings/' + key.companyId), cachedDoc('feature_flags/global')]);
  return L.pauseDecision({ settings, flags, platform: L.keyPlatform(key), botId: key.botId });
}

async function handleRpc(msg, keyIn) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return L.rpcError(msg && msg.id, -32600, 'Invalid request');
  const isNotification = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  const key = await contextFor(keyIn);
  if (!key) return L.rpcError(msg.id, -32001, 'Key not recognised or revoked');
  switch (msg.method) {
    case 'initialize': return L.rpcResult(msg.id, L.initializeResult(p, key.bot));
    case 'ping': return L.rpcResult(msg.id, {});
    case 'tools/list': return L.rpcResult(msg.id, { tools: L.toolsForBot(key.bot) });
    case 'tools/call': {
      const name = String(p.name || '');
      // The runtime kill switch (roadmap step 10): checked before any read or filing.
      const paused = await pausedFor(key);
      if (paused) {
        auditRow(key, name, { ok: false, paused: true });
        return L.rpcResult(msg.id, L.toolErr(paused));
      }
      if (!L.botAllows(key.bot, name)) return L.rpcResult(msg.id, L.toolErr('This tool is not part of your role.'));
      let out;
      try { out = await runTool(name, p.arguments || {}, key); }
      catch (e) { logger.error('[crmMcp] tool failed', { name, msg: e.message }); out = L.toolErr('The CRM could not answer right now.'); }
      auditRow(key, name, Object.assign({ ok: !out.isError }, out.deduped ? { deduped: true } : {}, out.auditItemId ? { itemId: out.auditItemId } : {}));
      return L.rpcResult(msg.id, out);
    }
    default:
      if (isNotification) return null; // notifications/initialized etc.
      return L.rpcError(msg.id, -32601, 'Method not found');
  }
}

const refuse = () => ({ status: 401, body: L.rpcError(null, -32001, 'Key not recognised or revoked') });

/** Bearer secret → the resolved key context, or { status, body } to refuse with. */
async function authenticate(raw) {
  const id = sha256(raw);
  const snap = await db().collection('agent_keys').doc(id).get();
  const k = snap.exists ? snap.data() : null;
  if (!k || k.active !== true) return refuse();
  // R3-1 (2026-10-06): the person who made the key must still be entitled to
  // it, on every call: enabled, not a viewer, still in the key's company
  // (removeMember strips the claim; deactivateUser disables the account). The
  // platform admin's house keys and creator-less server keys are handled
  // explicitly in keyCreatorAllowed. An Auth outage is a 503, not "revoked".
  if (k.createdBy) {
    let creator = null;
    try { creator = await getAuth().getUser(String(k.createdBy)); }
    catch (e) {
      if (!(e && e.code === 'auth/user-not-found')) {
        logger.warn('[crmMcp] creator check failed', { msg: e && e.message });
        return { status: 503, body: L.rpcError(null, -32000, 'The CRM could not check this key right now. Try again shortly.') };
      }
    }
    if (!keyCreatorAllowed(k, creator)) return refuse();
  }
  let bot;
  if (k.customBotId) {
    // A company bot's key: the bot must still exist, be active and belong to
    // the key's own company (a key can never borrow another company's bot).
    if (k.scope === 'personal' || k.botId !== L.customBotKey(k.customBotId)) return refuse();
    const b = await readDoc('agent_bots/' + String(k.customBotId).replace(/[^A-Za-z0-9]/g, ''));
    if (!b || b.active !== true || b.companyId !== k.companyId) return refuse();
    bot = L.customBotView(k.customBotId, b);
  } else {
    if (!hasOwn(L.BOTS, k.botId)) return refuse();
    // A personal bot's key must be a personal key with an owner, and a CRM
    // bot's key must not be — a mismatched doc is refused outright.
    if (L.isPersonalBot(k.botId) !== (k.scope === 'personal') || (k.scope === 'personal' && !k.ownerUid)) return refuse();
    bot = Object.assign({ id: k.botId, house: true }, L.BOTS[k.botId]);
  }
  // The one permission a key can carry (J-110, 2026-12-29), read from the key's own record on every call.
  const mayDraftEstimates = EstDraft.keyMayDraft(k, k.companyId === NBD_OWNER_UID);
  if (mayDraftEstimates) bot = Object.assign({}, bot, { tools: bot.tools.concat(EstDraft.TOOL_NAMES) });
  const personal = k.scope === 'personal';
  const key = await contextFor({ id, botId: k.botId, companyId: k.companyId, scope: personal ? 'personal' : 'crm', ownerUid: personal ? k.ownerUid : null, createdBy: k.createdBy || null, bot, platform: L.keyPlatform(k), mayDraftEstimates });
  const sub = (key.isNbd || personal) ? null : await readDoc('subscriptions/' + k.companyId);
  const gate = L.accessDecision({ settings: key.settings, isNbd: key.isNbd, personal, sub });
  if (!gate.ok) return { status: gate.status, body: L.rpcError(null, gate.code, gate.message) };
  return { key, ref: snap.ref };
}

// The 401 challenge (RFC 6750 §3; MCP auth spec 2025-06-18). This door takes
// only a static per-bot key and has no OAuth server: a client that gets a 401
// (mcp-remote, a desktop connector) reads this header, then probes the
// /.well-known/oauth-* paths, which answer a JSON 404 below (firebase.json
// rewrites them here). error="invalid_token" only when a key was sent and
// refused (revoked, unknown, creator offboarded); none when no key came.
const AUTH_CHALLENGE = 'Bearer realm="nbd-crm"';
const NO_OAUTH = { error: 'not_found', error_description: 'This server has no OAuth. Send the bot key as the header Authorization: Bearer <key>.' };
function challenge(res, keySent) {
  res.set('WWW-Authenticate', keySent ? AUTH_CHALLENGE + ', error="invalid_token"' : AUTH_CHALLENGE);
}

async function handleHttp(req, res) {
  res.set('Cache-Control', 'no-store');
  if (/^\/\.well-known\/oauth-/.test(String(req.path || ''))) { res.status(404).json(NO_OAUTH); return; }
  if (process.env.AGENT_MCP_DISABLED === 'true') { res.status(503).json(L.rpcError(null, -32000, 'The CRM connection is switched off.')); return; }
  if (req.method !== 'POST') { res.set('Allow', 'POST'); res.status(405).end(); return; }
  const m = /^Bearer\s+(nbdk_[A-Za-z0-9_-]{20,80})$/.exec(String(req.get('authorization') || ''));
  if (!m) { challenge(res, false); res.status(401).json(L.rpcError(null, -32001, 'Missing or bad key')); return; }
  const auth = await authenticate(m[1]);
  if (!auth.key) { if (auth.status === 401) challenge(res, true); res.status(auth.status).json(auth.body); return; }
  const key = auth.key;
  const rl = await enforceRateLimit('agentMcp', key.id, CALLS_PER_HOUR, 3600000).catch((e) => ({ allowed: false, err: e }));
  if (rl && rl.allowed === false) { res.set('Retry-After', '600'); res.status(429).json(L.rpcError(null, -32002, 'Rate limit — slow down')); return; }
  auth.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => {});
  const body = req.body;
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.slice(0, 20).map((m2) => handleRpc(m2, key)))).filter(Boolean);
    if (!out.length) { res.status(202).end(); return; }
    res.status(200).json(out); return;
  }
  const out = await handleRpc(body, key);
  if (!out) { res.status(202).end(); return; }
  res.status(200).json(out);
}

// 512MiB (was 256): a draft estimate loads the Estimate Builder's own files (estimate-engine.js), about 90 MB with one priced.
exports.crmMcp = onRequest(
  { region: 'us-central1', invoker: 'public', maxInstances: 10, concurrency: 20, timeoutSeconds: 30, memory: '512MiB' },
  handleHttp
);

// ── Key + bot management ───────────────────────────────────────────────
function callerOf(request) {
  if (!request || !request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const c = request.auth.token || {};
  const uid = request.auth.uid;
  const company = c.companyId || uid;
  // company === uid is the solo owner. A former owner (owner hand-off
  // 2026-10-12) demoted to a lower role keeps companyId == uid in their claims
  // but is not the owner, so a lower role refuses the uid key.
  const lowerRole = c.role === 'manager' || c.role === 'sales_rep' || c.role === 'viewer' || c.role === 'member';
  const ok = c.role === 'admin' || c.role === 'company_admin' || (company === uid && !lowerRole);
  const isAdmin = ok && c.role !== 'viewer' && c.role !== 'sales_rep';
  return { uid, company, isAdmin, platformAdmin: c.role === 'admin', isNbd: company === NBD_OWNER_UID || uid === NBD_OWNER_UID };
}
function requireKeyAdmin(request) {
  const c = callerOf(request);
  if (!c.isAdmin) throw new HttpsError('permission-denied', 'Only the owner or an admin can manage bots and bot keys.');
  return c;
}
// The company's switch + plan, for making bots and keys (the same decision
// the connection makes on every call).
async function assertBotsAllowed(c) {
  const [settings, sub] = await Promise.all([readDoc('agent_settings/' + c.company), c.isNbd ? null : readDoc('subscriptions/' + c.company)]);
  const gate = L.accessDecision({ settings, isNbd: c.isNbd, sub });
  if (!gate.ok) throw new HttpsError('failed-precondition', gate.message);
}
function cleanId(v, re) { return String(v || '').replace(re, ''); }

async function createKey(request) {
  const botId = String((request.data && request.data.botId) || '');
  const customId = L.customBotIdFromKey(botId);
  // Which platform the key runs on, chosen by the owner (roadmap step 10): validated before anything is minted.
  const prov = L.keyProvenanceInput(request.data);
  if (prov.error) throw new HttpsError('invalid-argument', prov.error);
  const raw = 'nbdk_' + crypto.randomBytes(30).toString('base64url');
  const id = sha256(raw);
  if (customId) {
    const c = requireKeyAdmin(request);
    const b = await readDoc('agent_bots/' + customId);
    if (!b || b.active !== true || b.companyId !== c.company) throw new HttpsError('not-found', 'No such bot.');
    await assertBotsAllowed(c);
    const view = L.customBotView(customId, b);
    await db().collection('agent_keys').doc(id).set({ botId, customBotId: customId, botName: view.name, companyId: c.company, active: true, prefix: raw.slice(0, 9), createdAt: FieldValue.serverTimestamp(), createdBy: c.uid, platform: prov.platform, label: prov.label });
    return { key: raw, url: MCP_URL, botName: view.name, tools: view.tools, personal: false };
  }
  if (!hasOwn(L.BOTS, botId)) throw new HttpsError('invalid-argument', 'Unknown bot (Nova never gets an NBD key).');
  // A personal key reads only the signed-in person's own tracker, so the
  // person makes it for themselves; CRM keys stay owner / admin only.
  const personal = L.isPersonalBot(botId);
  let uid, company;
  if (personal) {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
    uid = request.auth.uid; company = (request.auth.token || {}).companyId || uid;
  } else {
    const c = requireKeyAdmin(request);
    // The house roster (Marcus, Quinn, …) is NBD's own team. Every other
    // company makes its own bots on the Bots & API page.
    if (!c.isNbd && !c.platformAdmin) throw new HttpsError('permission-denied', 'That bot belongs to NBD\'s own team. Make your own bot in Settings → Bots & API.');
    ({ uid, company } = c);
  }
  const doc = { botId, botName: L.BOTS[botId].name, companyId: company, active: true, prefix: raw.slice(0, 9), createdAt: FieldValue.serverTimestamp(), createdBy: uid, platform: prov.platform, label: prov.label };
  if (personal) Object.assign(doc, { scope: 'personal', ownerUid: uid });
  await db().collection('agent_keys').doc(id).set(doc);
  return { key: raw, url: MCP_URL, botName: L.BOTS[botId].name, tools: L.BOTS[botId].tools, personal };
}

async function listKeys(request) {
  const c = callerOf(request);
  const uid = c.uid;
  const [snap, own, settings, sub, profile] = await Promise.all([
    db().collection('agent_keys').where('companyId', '==', c.company).get(),
    c.isAdmin ? companyBots(c.company) : Promise.resolve([]),
    readDoc('agent_settings/' + c.company),
    c.isNbd ? Promise.resolve(null) : readDoc('subscriptions/' + c.company),
    readDoc('companyProfile/' + c.company),
  ]);
  const canHouse = c.isAdmin && (c.isNbd || c.platformAdmin);
  const zone = L.companyTimeZone(profile, c.isNbd, settings && settings.timezone);
  const botNames = {};
  own.forEach((b) => { botNames[L.customBotKey(b.id)] = L.customBotView(b.id, b.data).name; });
  return {
    url: MCP_URL,
    canManage: c.isAdmin, canHouse, isNbd: c.isNbd,
    enabled: !(settings && settings.enabled === false),
    planOk: c.isNbd || L.planAllowsBots(sub), plan: (sub && sub.plan) || (c.isNbd ? 'nbd' : 'free'),
    timezone: zone.tz, timezoneSet: zone.set,
    houseRules: c.isAdmin ? String((settings && settings.houseRules) || '') : '',
    toolCatalog: L.CUSTOM_TOOLS.map((n) => ({ name: n, about: L.TOOL_ABOUT[n] || '', description: L.TOOLS[n].description, files: L.WRITES.indexOf(n) !== -1 })),
    // The house roster only for NBD; the personal tracker bots for anyone.
    bots: Object.keys(L.BOTS).filter((id) => canHouse || L.isPersonalBot(id))
      .map((id) => ({ botId: id, name: L.BOTS[id].name, tools: L.BOTS[id].tools, firstWave: L.FIRST_WAVE.indexOf(id) !== -1, personal: L.isPersonalBot(id) })),
    customBots: own.filter((b) => b.data.active === true).map((b) => {
      const v = L.customBotView(b.id, b.data);
      return { botId: v.id, name: v.name, role: v.role, tools: v.tools, routeTo: v.routeTo, mine: v.createdBy === uid, createdAt: L.ms(b.data.createdAt) || null };
    }),
    // An owner / admin sees every company key; anyone else only their own.
    // Someone else's personal keys are theirs alone — never listed to an admin.
    keys: snap.docs.filter((d) => { const k = d.data(); return (k.scope !== 'personal' || k.ownerUid === uid) && (c.isAdmin || k.createdBy === uid || k.ownerUid === uid); })
      .map((d) => { const k = d.data(); return { id: d.id, botId: k.botId, botName: botNames[k.botId] || k.botName, active: !!k.active, prefix: k.prefix, personal: k.scope === 'personal', custom: !!k.customBotId, platform: L.keyPlatform(k), label: k.label || '', mine: k.createdBy === uid || k.ownerUid === uid,
        // null = this key can never have it; true / false = the owner's switch on the key row (J-110).
        draftEstimates: c.isAdmin && EstDraft.grantable(k, EstDraft.GRANT, k.companyId === NBD_OWNER_UID) ? EstDraft.keyMayDraft(k, true) : null, createdAt: L.ms(k.createdAt) || null, lastUsedAt: L.ms(k.lastUsedAt) || null }; }),
  };
}

async function revokeKey(request) {
  const c = callerOf(request);
  const uid = c.uid;
  const id = cleanId(request.data && request.data.id, /[^a-f0-9]/g);
  if (!id) throw new HttpsError('not-found', 'No such key.');
  const ref = db().collection('agent_keys').doc(id);
  const s = await ref.get();
  if (!s.exists || s.data().companyId !== c.company) throw new HttpsError('not-found', 'No such key.');
  if (s.data().scope === 'personal' && s.data().ownerUid !== uid) throw new HttpsError('not-found', 'No such key.');
  if (!c.isAdmin && s.data().createdBy !== uid && s.data().ownerUid !== uid) throw new HttpsError('not-found', 'No such key.');
  await ref.update({ active: false, revokedAt: FieldValue.serverTimestamp(), revokedBy: uid });
  return { ok: true };
}

async function saveBot(request) {
  const c = requireKeyAdmin(request);
  const data = request.data || {};
  const v = L.normalizeBotInput(data);
  if (v.error) throw new HttpsError('invalid-argument', v.error);
  await assertBotsAllowed(c);
  let botDocId;
  if (data.botId) {
    botDocId = L.customBotIdFromKey(data.botId);
    const cur = botDocId ? await readDoc('agent_bots/' + botDocId) : null;
    if (!cur || cur.active !== true || cur.companyId !== c.company) throw new HttpsError('not-found', 'No such bot.');
    const edit = Object.assign({}, v.bot, { updatedAt: FieldValue.serverTimestamp(), updatedBy: c.uid });
    await db().doc('agent_bots/' + botDocId).update(edit);
  } else {
    const live = (await companyBots(c.company)).filter((b) => b.data.active === true);
    if (live.length >= L.MAX_CUSTOM_BOTS) throw new HttpsError('resource-exhausted', 'A company can have up to ' + L.MAX_CUSTOM_BOTS + ' bots. Remove one first.');
    const ref = db().collection('agent_bots').doc();
    await ref.set(Object.assign({}, v.bot, { companyId: c.company, active: true, createdBy: c.uid, createdAt: FieldValue.serverTimestamp() }));
    botDocId = ref.id;
  }
  // No timezone on the company yet (not NBD): take the owner's browser zone,
  // so "today" and schedule days match where the company works.
  if (!c.isNbd && L.validTimeZone(data.timezone)) {
    const [profile, settings] = await Promise.all([readDoc('companyProfile/' + c.company), readDoc('agent_settings/' + c.company)]);
    if (!L.companyTimeZone(profile, false, settings && settings.timezone).set) await writeTimeZone(c.company, profile, data.timezone);
  }
  return { ok: true, botId: L.customBotKey(botDocId) };
}

// The company's timezone lives on its companyProfile (where the contract
// date logic reads it too). A company with no profile doc yet keeps it on
// agent_settings instead — never a stub profile the rest of the CRM would read.
async function writeTimeZone(company, profile, tz) {
  if (profile) await db().doc('companyProfile/' + company).set({ timezone: tz }, { merge: true });
  else await db().doc('agent_settings/' + company).set({ timezone: tz }, { merge: true });
}

async function deleteBot(request) {
  const c = requireKeyAdmin(request);
  const botDocId = L.customBotIdFromKey(request.data && request.data.botId);
  const cur = botDocId ? await readDoc('agent_bots/' + botDocId) : null;
  if (!cur || cur.companyId !== c.company) throw new HttpsError('not-found', 'No such bot.');
  const removal = { active: false, removedAt: FieldValue.serverTimestamp(), removedBy: c.uid };
  await db().doc('agent_bots/' + botDocId).update(removal);
  const keys = await db().collection('agent_keys').where('customBotId', '==', botDocId).get();
  let revoked = 0;
  for (const d of keys.docs) {
    const k = d.data() || {};
    if (k.companyId !== c.company || k.active !== true) continue;
    await d.ref.update({ active: false, revokedAt: FieldValue.serverTimestamp(), revokedBy: c.uid });
    revoked++;
  }
  return { ok: true, keysRevoked: revoked };
}

// The owner's switch on ONE key: may it draft estimates (J-110, 2026-12-29)? The company's owner only, not an admin:
// off until they turn it on, on the key they pick, and a new key starts without it.
async function saveKeyGrant(c, data) {
  const g = data.keyGrant || {};
  const id = cleanId(g.id, /[^a-f0-9]/g);
  if (g.grant !== EstDraft.GRANT || typeof g.on !== 'boolean' || !id) throw new HttpsError('invalid-argument', 'Not a permission a key can have.');
  if (c.uid !== await companyOwnerUid(c.company)) throw new HttpsError('permission-denied', 'Only the company owner can change what a key may do.');
  const ref = db().collection('agent_keys').doc(id);
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const k = s.exists ? s.data() || {} : null;
    if (!k || k.companyId !== c.company || k.active !== true) throw new HttpsError('not-found', 'No such key.');
    if (!EstDraft.grantable(k, g.grant, c.company === NBD_OWNER_UID)) throw new HttpsError('failed-precondition', 'That key cannot have this permission.');
    const rest = (Array.isArray(k.grants) ? k.grants : []).filter((x) => x !== g.grant);
    tx.update(ref, { grants: g.on ? rest.concat([g.grant]) : rest, grantsBy: c.uid, grantsAt: FieldValue.serverTimestamp() });
  });
  logger.info('[agentKeys] permission changed', { keyId: id.slice(0, 12), grant: g.grant, on: g.on });
  return { ok: true, on: g.on };
}

async function saveSettings(request) {
  const c = requireKeyAdmin(request);
  const data = request.data || {};
  if (data.keyGrant !== undefined) return saveKeyGrant(c, data);
  const patch = { updatedAt: FieldValue.serverTimestamp(), updatedBy: c.uid };
  if (typeof data.enabled === 'boolean') patch.enabled = data.enabled;
  if (typeof data.houseRules === 'string') patch.houseRules = data.houseRules.slice(0, MAX_HOUSE_RULES);
  await db().doc('agent_settings/' + c.company).set(patch, { merge: true });
  if (data.timezone !== undefined && data.timezone !== '') {
    if (!L.validTimeZone(data.timezone)) throw new HttpsError('invalid-argument', 'Not a timezone.');
    await writeTimeZone(c.company, await readDoc('companyProfile/' + c.company), data.timezone);
  }
  return { ok: true };
}

// ── Drafts in the Agent inbox: check + "I sent it" (2026-10-06) ─────────
// The owner sends a bot's draft from their OWN phone / mail app (an sms: or
// mailto: link) — the CRM never sends it. This callable is the owner side:
//   check  → for each pending draft, may it still go out (Do-Not-Text list /
//            unsubscribe re-read NOW, not when the bot filed it), and to whom.
//            The number / address goes to the owner's own screen only.
//   sent   → the owner tapped send: mark the item sent_by_owner and write the
//            Communication Log row (sms_log / email_log: leadId + uid + date,
//            the comm-log contract) and a note on the customer's card.
const DRAFT_SMS_MAX = 1600;
async function draftLead(c, it) {
  if (!it || !it.leadId) return null;
  const lead = await readDoc('leads/' + String(it.leadId).replace(/[^A-Za-z0-9_-]/g, ''));
  if (!lead || lead.deleted === true || (lead.companyId !== c.company && lead.userId !== c.company)) return null;
  return Object.assign({ id: it.leadId }, lead);
}
async function draftCheck(c, it) {
  if (!it || it.companyId !== c.company || L.DRAFT_KINDS.indexOf(it.kind) === -1) return { ok: false, reason: 'Not a draft in your inbox.' };
  if (it.status !== 'pending') return { ok: false, reason: 'Already decided.' };
  // A social draft has no recipient; it is checked for its Quinn label only (roadmap step 8).
  if (it.kind === 'social_draft') return { ok: true };
  const lead = await draftLead(c, it);
  if (!lead) return { ok: false, reason: 'That customer is no longer on your board.' };
  const name = L.minimalLead(lead).name;
  if (it.kind === 'draft_text') {
    // The same "ok to text?" answer every phone send asks (phone-text-check.js):
    // STOP register (both key shapes) + Do Not Text list, consent === false,
    // the company's texting switch, texting hours in the homeowner's time.
    const chk = await textCheck(c, lead);
    if (!chk.ok) return { ok: false, reason: chk.reason, code: chk.code, name };
    // TODO(TWILIO_INBOUND_ENABLED): when the business line's inbound is live,
    // send drafts through it instead of the owner's phone (`businessLine`).
    return { ok: true, to: chk.to, name, consentOnFile: lead.tcpaConsent === true, businessLine: chk.businessLine === true };
  }
  const sup = L.emailGate(lead, { suppressed: false }).error ? null
    : await Suppress.isSuppressed(db(), c.company, lead.email, { timeoutMs: Suppress.READ_TIMEOUT_MS }).catch(() => null);
  const gate = L.emailGate(lead, sup);
  if (gate.error) return { ok: false, reason: gate.error, name };
  return { ok: true, to: String(lead.email).trim(), name };
}
function textCheck(c, lead) {
  return PhoneText.okToText(db(), {
    phone: lead.phone, tenants: draftTenants(c.company, lead), switchTenant: c.company, lead, nowMs: Outbox.nowMs(),
  }).then((r) => Object.assign(r, { businessLine: process.env.TWILIO_INBOUND_ENABLED === 'true' }));
}
async function draftAction(request) {
  const c = requireKeyAdmin(request);
  const data = request.data || {};
  if (data.action === 'check') {
    const ids = (Array.isArray(data.ids) ? data.ids : []).slice(0, L.MAX_LIST).map((id) => cleanId(id, /[^A-Za-z0-9_-]/g)).filter(Boolean);
    const results = {};
    for (const id of ids) {
      const it = await readDoc('agent_inbox/' + id);
      const r = await draftCheck(c, it);
      // The Quinn gate (roadmap step 8): what the owner is warned about before sending, or null.
      if (r.ok) r.quinn = L.quinnLabel(it);
      results[id] = r;
    }
    return { results };
  }
  if (data.action !== 'sent') throw new HttpsError('invalid-argument', 'Unknown action.');
  const id = cleanId(data.id, /[^A-Za-z0-9_-]/g);
  const ref = db().doc('agent_inbox/' + id);
  const it = id ? await readDoc('agent_inbox/' + id) : null;
  if (!it || it.companyId !== c.company || (it.kind !== 'draft_text' && it.kind !== 'draft_email')) throw new HttpsError('not-found', 'No such draft.');
  const lead = await draftLead(c, it);
  if (!lead) throw new HttpsError('not-found', 'That customer is no longer on your board.');
  const isText = it.kind === 'draft_text';
  const body = String(data.body == null ? it.text || '' : data.body).replace(/\r\n?/g, '\n').trim().slice(0, isText ? DRAFT_SMS_MAX : L.MAX_TEXT);
  const subject = isText ? '' : String(data.subject == null ? it.title || '' : data.subject).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
  if (!body) throw new HttpsError('invalid-argument', 'The message is empty.');
  // Review R2-3-1: the EDITED text is checked again before anything is marked
  // sent — and the client opens Messages / Mail only after this answers ok.
  // An edit must not drop the company name or the STOP line, or add the
  // claim wording the bot itself was refused; and the customer must still be
  // textable right now (STOP / Do Not Text / consent / switch / hours).
  const claim = L.claimWordingProblem(body) || (isText ? null : L.claimWordingProblem(subject));
  if (claim) throw new HttpsError('failed-precondition', claim);
  if (isText) {
    const names = L.companyNames(await readDoc('companyProfile/' + c.company), c.isNbd);
    const bad = L.editedTextProblem(body, names);
    if (bad) throw new HttpsError('failed-precondition', bad);
    const chk = await textCheck(c, lead);
    if (!chk.ok) throw new HttpsError(chk.code === 'unverified' ? 'unavailable' : 'failed-precondition', chk.reason);
  }
  // The Quinn gate (roadmap step 8; Joe: warn + one extra tap, never block): a
  // house bot's draft Quinn has not passed goes only with confirmUnverified,
  // which the inbox sends after the owner's one extra confirm. Checked again
  // on the item as the transaction reads it.
  const confirmed = data.confirmUnverified === true;
  const unverified = L.sendGateProblem(it, confirmed);
  if (unverified) throw new HttpsError('failed-precondition', unverified);
  // A review ask (the bot's marker, or a Google review link in what is sent)
  // stamps the lead asked in the same transaction, the fields every other
  // "already asked?" check reads (review-ask-auto.js, post_job, the nudge).
  const reviewAsk = L.isReviewAskDraft(it) || L.isReviewAskDraft({ kind: it.kind, title: subject, text: body });
  const leadRef = db().doc('leads/' + String(lead.id).replace(/[^A-Za-z0-9_-]/g, ''));
  // Claim the item first, so a double tap logs once. A review ask re-reads the
  // lead inside the transaction (every read before any write): gone → the
  // same not-found draftLead gives; asked since the draft was filed → refused,
  // so the customer is never asked twice and the first ask's time and source
  // are kept.
  const claimed = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const ls = reviewAsk ? await tx.get(leadRef) : null;
    if (!s.exists || (s.data() || {}).status !== 'pending') return false;
    if (reviewAsk) {
      const cur = ls.exists ? (ls.data() || {}) : null;
      if (!cur || cur.deleted === true) throw new HttpsError('not-found', 'That customer is no longer on your board.');
      if (L.sprintAsked(cur)) throw new HttpsError('failed-precondition', 'This customer was already asked for a review. Not sent.');
    }
    const late = L.sendGateProblem(s.data(), confirmed);
    if (late) throw new HttpsError('failed-precondition', late);
    const gated = L.quinnGated(s.data()) ? { quinnAtSend: L.quinnState(s.data()) } : {};
    tx.update(ref, Object.assign({ status: 'sent_by_owner', decidedAt: FieldValue.serverTimestamp(), decidedBy: c.uid, text: body, title: isText ? '' : subject }, gated));
    if (reviewAsk) tx.update(leadRef, { reviewRequested: true, reviewRequestedAt: FieldValue.serverTimestamp(), reviewRequestSource: isText ? 'agent-draft-text' : 'agent-draft-email' });
    return true;
  });
  if (!claimed) return { ok: true, already: true };
  const ts = FieldValue.serverTimestamp();
  const common = { uid: c.uid, leadId: lead.id, date: ts, sentAt: ts, status: 'sent_by_owner', companyId: c.company, via: 'owner_device', source: 'agent_draft', agentItemId: id, draftedBy: String(it.bot || 'Agent') };
  let logRef;
  if (isText) logRef = await db().collection('sms_log').add(Object.assign({ to: '+1' + OptOut.optOutKey(lead.phone), body, toDigits: OptOut.optOutKey(lead.phone) || null }, common));
  else logRef = await db().collection('email_log').add(Object.assign({ to: String(lead.email || '').trim(), subject, from: it.fromAddress || null }, common));
  const what = isText ? '📱 Texted from my phone: "' + body + '"' : '✉️ Emailed from my mail app — "' + subject + '":\n' + body;
  await db().collection('notes').add({ leadId: lead.id, userId: c.uid, text: (what + '\n— drafted by ' + String(it.bot || 'Agent')).slice(0, 4000), createdBy: 'Agent inbox', source: 'agent_inbox', agentItemId: id, createdAt: ts });
  await ref.update({ result: (isText ? 'sms_log:' : 'email_log:') + logRef.id }).catch(() => {});
  return { ok: true };
}

// ── Storm Mode check-in drafts (2026-10-11, roadmap C2) ──────────────────────
// Storm Mode (docs/pro/js/storm-mode.js, opt-in) sees an NWS warning over the
// customers' addresses and, once it has passed, asks for ONE draft per
// customer who was inside the warned area. Drafts only — nothing is texted
// from here: the owner sends from the Agent inbox, whose 'sent' step re-checks
// STOP / Do Not Text / consent / the texting switch / texting hours in the
// homeowner's time. The text is built here from a fixed template (the client
// sends lead ids and a hazard word, never wording). Item ids are
// storm_<event>_<lead> and written with create(), so a second call, a second
// tab or a second device files nothing twice.
const STORM_DRAFTS_MAX = 40;
async function stormDrafts(request) {
  const c = requireKeyAdmin(request);
  const data = request.data || {};
  const eventKey = cleanId(data.eventKey, /[^A-Za-z0-9]/g).slice(0, 40);
  const hazard = data.hazard === 'wind' ? 'wind' : 'hail';
  const seen = {};
  const ids = (Array.isArray(data.leadIds) ? data.leadIds : []).map((id) => cleanId(id, /[^A-Za-z0-9_-]/g)).filter((id) => {
    if (!id || seen[id]) return false;
    seen[id] = true; return true;
  }).slice(0, STORM_DRAFTS_MAX);
  if (eventKey.length < 6) throw new HttpsError('invalid-argument', 'eventKey is required.');
  if (!ids.length) throw new HttpsError('invalid-argument', 'leadIds is required.');
  const names = L.companyNames(await readDoc('companyProfile/' + c.company), c.isNbd);
  const skipped = {};
  const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  let filed = 0;
  for (const id of ids) {
    const lead = await readDoc('leads/' + id);
    if (!lead || lead.deleted === true || lead.e2eTestData || (lead.companyId !== c.company && lead.userId !== c.company)) { skip('not_on_board'); continue; }
    const built = L.buildStormCheckIn(lead, names, hazard);
    if (built.error) { skip('text_refused'); continue; }
    const optOut = await OptOut.isOptedOut(db(), lead.phone, { companyId: draftTenants(c.company, lead), timeoutMs: OptOut.READ_TIMEOUT_MS }).catch(() => null);
    const gate = L.textGate(lead, optOut);
    if (gate.error) { skip('cannot_text'); continue; }
    try {
      await db().doc('agent_inbox/storm_' + eventKey + '_' + id).create({
        companyId: c.company, bot: 'Storm Mode', botId: 'storm-mode', status: 'pending', verified: false,
        createdAt: FieldValue.serverTimestamp(), keyId: 'storm-mode',
        kind: 'draft_text', leadId: id, title: '', text: built.body, reason: built.reason,
        consentOnFile: gate.consentOnFile, dueDate: null, stormEvent: eventKey,
      });
      filed++;
    } catch (e) {
      if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) skip('already_filed');
      else { logger.warn('[stormDrafts] write failed', { msg: e && e.message }); skip('write_failed'); }
    }
  }
  return { ok: true, filed, skipped };
}

// ── Storm REPORT outreach (2026-10-22, storm-and-demand queue) ───────────────
// storm_events (storm-watch.js) is server-only, so the CRM reads it through
// these two owner/admin callables. listStormOutreach is read-only: recent
// storm reports with the past customers and open leads near each, and the
// fixed-wording draft for each (no phone or email is ever returned).
// fileStormOutreachDrafts files the ones the owner ticks as pending
// draft_text items in the Agent inbox, exactly like fileStormDrafts: nothing
// is texted from here; agentDraftAction 'sent' re-checks STOP / Do Not Text /
// consent / the texting switch / quiet hours in the homeowner's time. The
// client sends an event key + lead ids; the server re-reads the event, re-
// measures the distance and builds the wording, so none of it is trusted.
async function listStormOutreach(request) {
  const c = requireKeyAdmin(request);
  await callableRateLimit(request, 'listStormOutreach', 30, 60_000);
  const a = SO.clampArgs(request.data);
  const [leads, ev, profile] = await Promise.all([
    companyLeads(c.company),
    db().collection('storm_events').where('processedAt', '>=', new Date(Date.now() - a.days * 86400000)).limit(500).get(),
    readDoc('companyProfile/' + c.company),
  ]);
  const events = ev.docs.map((d) => Object.assign({}, d.data(), { key: d.id }));
  return SO.planStormOutreach(events, leads, L.companyNames(profile, c.isNbd), Date.now(), a);
}

async function fileStormOutreachDrafts(request) {
  const c = requireKeyAdmin(request);
  // Up to MAX_PER_EVENT lead reads + inbox writes per call (audit pass 2, finding 5).
  await callableRateLimit(request, 'fileStormOutreachDrafts', 10, 60_000);
  const data = request.data || {};
  const eventKey = String(data.eventKey || '');
  if (!/^[\w.|-]{6,240}$/.test(eventKey)) throw new HttpsError('invalid-argument', 'eventKey is required.');
  const seen = {};
  const ids = (Array.isArray(data.leadIds) ? data.leadIds : []).map((id) => cleanId(id, /[^A-Za-z0-9_-]/g)).filter((id) => {
    if (!id || seen[id]) return false;
    seen[id] = true; return true;
  }).slice(0, SO.MAX_PER_EVENT);
  if (!ids.length) throw new HttpsError('invalid-argument', 'leadIds is required.');
  const ev = await readDoc('storm_events/' + eventKey);
  if (!ev) throw new HttpsError('not-found', 'That storm report is no longer on file.');
  if (!SO.reportAgeOk(ev, Date.now())) throw new HttpsError('failed-precondition', 'That storm report is too old to draft from. Reload the tab for recent reports.');
  const miles = SO.clampArgs(data).miles;
  const names = L.companyNames(await readDoc('companyProfile/' + c.company), c.isNbd);
  const tag = require('crypto').createHash('sha1').update(eventKey).digest('hex').slice(0, 16);
  const skipped = {};
  const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  let filed = 0;
  for (const id of ids) {
    const lead = await readDoc('leads/' + id);
    if (!lead || lead.deleted === true || lead.e2eTestData || (lead.companyId !== c.company && lead.userId !== c.company)) { skip('not_on_board'); continue; }
    const d = SO.milesTo(ev, lead);
    if (d == null || d > miles) { skip('out_of_range'); continue; }
    if (!SO.cohortOf(lead)) { skip('not_a_target'); continue; }
    const built = SO.buildStormReportCheckIn(lead, names, ev);
    if (built.error) { skip('text_refused'); continue; }
    const optOut = await OptOut.isOptedOut(db(), lead.phone, { companyId: draftTenants(c.company, lead), timeoutMs: OptOut.READ_TIMEOUT_MS }).catch(() => null);
    const gate = L.textGate(lead, optOut);
    if (gate.error) { skip('cannot_text'); continue; }
    try {
      await db().doc('agent_inbox/stormrep_' + tag + '_' + id).create({
        companyId: c.company, bot: 'Storm report', botId: 'storm-report', status: 'pending', verified: false,
        createdAt: FieldValue.serverTimestamp(), keyId: 'storm-report',
        kind: 'draft_text', leadId: id, title: '', text: built.body, reason: built.reason,
        consentOnFile: gate.consentOnFile, dueDate: null, stormEvent: tag,
      });
      filed++;
    } catch (e) {
      if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) skip('already_filed');
      else { logger.warn('[stormOutreach] write failed', { msg: e && e.message }); skip('write_failed'); }
    }
  }
  return { ok: true, filed, skipped };
}

const CALL_OPTS = { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' };
// Every callable below is refused for a claim-less former owner whose uid is
// another owner's company id (tenant-guard.js, owner hand-off 2026-10-12).
const { wrapCallable: ghostGuarded } = require('./tenant-guard');
exports.agentDraftAction = onCall(CALL_OPTS, ghostGuarded(draftAction));
exports.fileStormDrafts = onCall(Object.assign({}, CALL_OPTS, { timeoutSeconds: 60 }), ghostGuarded(stormDrafts));
exports.listStormOutreach = onCall(Object.assign({}, CALL_OPTS, { timeoutSeconds: 60 }), ghostGuarded(listStormOutreach));
exports.fileStormOutreachDrafts = onCall(Object.assign({}, CALL_OPTS, { timeoutSeconds: 60 }), ghostGuarded(fileStormOutreachDrafts));
exports.createAgentKey = onCall(CALL_OPTS, ghostGuarded(createKey));
exports.listAgentKeys = onCall(CALL_OPTS, ghostGuarded(listKeys));
exports.revokeAgentKey = onCall(CALL_OPTS, ghostGuarded(revokeKey));
exports.saveAgentBot = onCall(CALL_OPTS, ghostGuarded(saveBot));
exports.deleteAgentBot = onCall(CALL_OPTS, ghostGuarded(deleteBot));
exports.saveAgentSettings = onCall(CALL_OPTS, ghostGuarded(saveSettings));

exports._internal = {
  handleRpc, runTool, sha256, contextFor, authenticate, handleHttp, bellNotice, companyLeads, companyDocs, companyDealRooms, auditRow,
  createKey, listKeys, revokeKey, saveBot, deleteBot, saveSettings, callerOf, NBD_OWNER_UID, draftAction, draftCheck, fileItem, stormDrafts,
};

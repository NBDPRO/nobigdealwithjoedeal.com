'use strict';
/**
 * estimate-draft.js: a bot's DRAFT estimate, the part that reads and writes (J-110, 2026-12-29).
 *
 * agent-mcp.js calls run() only for a key whose own record carries the owner's 'estimate_draft' permission. The rules
 * are in estimate-draft-logic.js, the pricing is the Estimate Builder's own code (estimate-engine.js).
 *
 * What it writes: one Agent inbox item, and changes to that same item while it waits. Nothing else. It has no call
 * that sends, deletes, edits a customer, touches `estimates`, or writes a price, a setting or a tier rate.
 */
const { logger } = require('firebase-functions/v2');
const { FieldValue } = require('firebase-admin/firestore');
const L = require('./agent-mcp-logic');
const E = require('./estimate-draft-logic');
const StageRoles = require('./stage-roles');

const BASE_URL = 'https://nobigdealwithjoedeal.com';
const cleanId = (v) => String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

// One builder window at a time per instance: each holds a few MB, and a batch may ask for twenty.
let _line = Promise.resolve();
function priceInTurn(job) {
  const mine = _line.then(() => require('./estimate-engine').priceDraft(job));
  _line = mine.catch(() => {});
  return mine;
}

/** Everything the price rests on, read fresh. A read that fails stops the price: never a fallback. */
async function price(key, lead, inputs, have, d) {
  const owner = key.routeUid;
  let profile = null, settings = null;
  try {
    const [p, s] = await Promise.all([d.db().doc('companyProfile/' + key.companyId).get(), d.db().doc('userSettings/' + owner).get()]);
    profile = p.exists ? p.data() || {} : null;
    settings = s.exists ? (s.data() || {}).estimateSettingsV2 || null : null;
  } catch (e) {
    logger.warn('[draftEstimate] prices not read', { msg: e && e.message });
    return { error: require('./estimate-engine').RATES_STOP };
  }
  const out = await priceInTurn({ companyId: key.companyId, ownerUid: owner, profile, settings, lead: E.leadForEngine(lead), inputs, have });
  if (out && out.error === undefined && !(out.total > 0)) return { error: 'The Estimate Builder gave no price. Nothing was saved.' };
  return out;
}

async function findJob(args, key, d) {
  const company = key.companyId;
  if (typeof args.id !== 'string' || args.id.trim().length < 3) return L.toolErr('id is required: a lead_id, customer ID, job ID, estimate or invoice number, or draft_id.');
  const [all, jobsByLead, estimates, invoices, drafts] = await Promise.all([
    d.companyLeads(company), d.companyJobsByLead(company), d.companyDocs('estimates', company, ['companyId', 'userId']),
    d.companyDocs('invoices', company, ['companyId', 'createdBy']),
    d.db().collection('agent_inbox').where('companyId', '==', company).where('kind', '==', E.KIND).limit(500).get().then((s) => s.docs.map((x) => Object.assign({ id: x.id }, x.data()))),
  ]);
  const leads = L.activeLeads(all);
  const hit = E.findById(args.id, { leads, jobsByLead: jobsByLead || {}, estimates, invoices, drafts });
  if (!hit) return L.toolErr(E.notFound(args.id) + (jobsByLead ? '' : ' (Jobs could not be read just now, so a job ID may still exist: try again.)'));
  if (hit.many) return L.toolErr('"' + E.clean(args.id, 80) + '" matches ' + hit.many + ' customers, so it is not enough to pick one. Use the lead_id.');
  const lead = hit.lead;
  const deals = await d.companyDealRooms(company, [lead]);
  return L.toolText({
    matched_on: hit.matched, customer: Object.assign(L.minimalLead(lead, d.tz), { customer_id: lead.customerId || null }),
    jobs: ((jobsByLead || {})[lead.id] || []).filter((j) => j.deleted !== true).slice(0, 20)
      .map((j) => ({ job_id: j.id, title: String(j.title || j.jobType || ''), stage: String(j.stage || ''), job_value: Number(j.jobValue) || 0 })),
    latest_estimate: L.estimatesStatus(estimates, deals, [lead], { lead_id: lead.id }, Date.now(), d.tz)[0] || null,
    drafts_waiting: drafts.filter((x) => x.leadId === lead.id && x.status === 'pending' && x.estimate).slice(0, 10)
      .map((x) => ({ draft_id: x.id, label: E.LABEL, package_picked: x.estimate.package, total: x.estimate.total, priced_on: x.estimate.pricedOn, by: x.bot })),
  });
}

async function leadById(leads, id) { return L.activeLeads(leads).filter((l) => l.id === String(id || ''))[0] || null; }

/** May this customer have a cash draft right now? Their record and every one of their jobs, read fresh. → a reason, or '' */
async function customerProblem(lead, d) {
  let jobs = null;
  if (lead) {
    try { jobs = (await d.db().collection('leads').doc(lead.id).collection('jobs').get()).docs.map((x) => Object.assign({ id: x.id }, x.data())); }
    catch (e) { logger.warn('[draftEstimate] jobs not read', { msg: e && e.message }); }
  }
  return E.leadProblem(lead, !!lead && StageRoles.isLost(lead), jobs);
}

async function draftEstimate(args, key, d) {
  // The schema is what a bot is told; this is what is enforced.
  const extra = Object.keys(args).filter((k) => ['work', 'lead_id', 'draft_id', 'roof', 'measured_by', 'note'].indexOf(k) === -1);
  if (extra.length) return L.toolErr(/price|rate|cost|total|discount|tax|deposit|amount/i.test(extra.join(' ')) ? E.PRICE_REFUSED : 'Not something this tool takes: ' + E.clean(extra.join(', '), 120));
  if (args.work !== 'full_roof_replacement') return L.toolErr('This tool drafts full roof replacements only (work: "full_roof_replacement"). Repairs, gutters, siding and insurance scopes stay with the owner.');
  const company = key.companyId;
  const draftId = cleanId(args.draft_id);
  const ref = draftId ? d.db().doc('agent_inbox/' + draftId) : null;
  let cur = null;
  if (args.draft_id !== undefined) {
    const s = draftId ? await ref.get() : null;
    cur = s && s.exists ? s.data() : null;
    if (!cur && draftId) {
      // A real estimate's id is worth saying plainly: it is past the point a bot may touch.
      const est = await d.readDoc('estimates/' + draftId);
      if (est && (est.companyId === company || est.userId === company)) return L.toolErr('That is a saved estimate, not a draft. A bot cannot change it.');
    }
    const why = E.draftProblem(cur, company, key.botId);
    if (why) return L.toolErr(why);
    if (args.lead_id !== undefined && args.lead_id !== cur.leadId) return L.toolErr('That draft belongs to another lead. A draft cannot be moved.');
  } else if (typeof args.lead_id !== 'string' || !args.lead_id) return L.toolErr('lead_id is required for a new draft.');
  const lead = await leadById(await d.companyLeads(company), cur ? cur.leadId : args.lead_id);
  const no = await customerProblem(lead, d);
  if (no) return L.toolErr(no);
  const wording = L.claimWordingProblem(E.clean(args.note, 500));
  if (wording) return L.toolErr(wording);

  if (!cur) {
    const waiting = await d.db().collection('agent_inbox').where('companyId', '==', company).where('leadId', '==', lead.id).limit(L.MAX_LIST).get();
    const has = waiting.docs.filter((x) => { const i = x.data(); return i.kind === E.KIND && i.status === 'pending'; })[0];
    if (has) return L.toolErr('A draft estimate for this customer is already waiting (draft_id ' + has.id + '). Change that one, or withdraw it first.');
  }
  const p = await price(key, lead, args.roof, cur ? cur.estimate.inputs : null, d);
  if (p.error) return L.toolErr(p.error);

  if (!cur) {
    const fields = Object.assign({ leadId: lead.id }, E.draftFields(p, args, d.today, 1));
    const out = await d.fileItem(key, d.today, fields, 'x', 'estimate-draft:' + lead.id);
    if (out.isError) return out;
    const r = JSON.parse(out.content[0].text);
    if (!r.filed) return L.toolErr('A draft estimate for this customer is already waiting (draft_id ' + r.item_id + '). Change that one, or withdraw it first.');
    return tag(L.toolText(E.draftView(r.item_id, fields, { saved: true })), r.item_id);
  }

  const rev = cur.estimate.revision;
  const next = E.draftFields(p, { note: args.note !== undefined ? args.note : cur.reason, measured_by: args.measured_by !== undefined ? args.measured_by : cur.estimate.measuredBy }, d.today, rev + 1);
  const bad = await d.db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const it = s.exists ? s.data() : null;
    const why = E.draftProblem(it, company, key.botId);
    if (why) return why;
    if (it.estimate.revision !== rev) return 'The draft changed while this was being priced. Look it up again, then make the change.';
    // verified / quinnNote: an earlier check was of the earlier numbers.
    tx.update(ref, Object.assign({}, next, { verified: false, quinnNote: '', updatedAt: FieldValue.serverTimestamp(), updatedByKeyId: key.id.slice(0, 12) }));
    return '';
  });
  if (bad) return L.toolErr(bad);
  return tag(L.toolText(E.draftView(ref.id, Object.assign({ leadId: cur.leadId }, next), { saved: true })), ref.id);
}

async function draftPdf(args, key, d) {
  const id = cleanId(args.draft_id);
  if (!id) return L.toolErr('draft_id is required.');
  const ref = d.db().doc('agent_inbox/' + id);
  const s = await ref.get();
  const cur = s.exists ? s.data() : null;
  const why = E.draftProblem(cur, key.companyId, key.botId);
  if (why) return L.toolErr(why);
  const lead = await leadById(await d.companyLeads(key.companyId), cur.leadId);
  const no = await customerProblem(lead, d);
  if (no) return L.toolErr(no);
  // Priced again, so a PDF never shows a number the saved draft does not.
  const p = await price(key, lead, {}, cur.estimate.inputs, d);
  if (p.error) return L.toolErr(p.error);
  const same = p.total === cur.estimate.total && JSON.stringify(p.packages.map((x) => x.total)) === JSON.stringify(cur.estimate.packages.map((x) => x.total));
  if (!same) return L.toolErr('The owner\'s prices changed since this draft was made, so a PDF would not match it. Call draft_estimate with this draft_id and roof: {} to price it again, then ask for the PDF.');
  const link = E.newLink(id, key.id, Date.now(), E.draftPayload(p.payload, id));
  const bad = await d.db().runTransaction(async (tx) => {
    const s2 = await tx.get(ref);
    const it = s2.exists ? s2.data() : null;
    const w = E.draftProblem(it, key.companyId, key.botId);
    if (w) return w;
    if (it.estimate.revision !== cur.estimate.revision) return 'The draft changed while the PDF was being made. Ask for it again.';
    tx.update(ref, { preview: link.preview });
    return '';
  });
  if (bad) return L.toolErr(bad);
  return tag(L.toolText({ draft_id: id, label: E.LABEL, pdf_url: BASE_URL + link.path, opens_until: new Date(link.preview.expiresAt).toISOString(), total: cur.estimate.total,
    note: 'Every page is stamped DRAFT. For the owner only: never send this link to a customer. It stops working when the draft is changed, decided or withdrawn.' }), id);
}

// Read by handleRpc's audit row only; not enumerable, so never sent to the bot.
function tag(res, itemId) { Object.defineProperty(res, 'auditItemId', { value: itemId, enumerable: false }); return res; }

async function run(name, args, key, d) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  if (name === 'find_job') return findJob(a, key, d);
  if (name === 'draft_estimate') return draftEstimate(a, key, d);
  if (name === 'draft_estimate_pdf') return draftPdf(a, key, d);
  return L.toolErr('unknown tool');
}

module.exports = { run };

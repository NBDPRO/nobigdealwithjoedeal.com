'use strict';
/**
 * estimate-draft-logic.js: the rules of a bot's DRAFT estimate (J-110, Joe's job for Henry's key, 2026-12-29). Pure.
 *
 * Three tools, one permission. The permission ('estimate_draft') is written on ONE key by the company owner, is off
 * on every key until then, and is read from the key's own record on every call. A bot without it does not see the
 * tools and is refused if it asks for them by name.
 *
 * What a draft is: an Agent inbox item of kind 'estimate_draft'. It is NOT in the `estimates` collection, so nothing
 * that sends, signs, bills, counts or shares an estimate can pick it up. The owner opens it in the Estimate Builder,
 * where it is priced again, and saves it there: that save is the approval, and it is the owner's.
 */
const crypto = require('crypto');
// Byte-identical copy of docs/pro/js/estimate-agent-draft.js (the ky-insurance-law.js pattern; the test holds them equal).
const D = require('./estimate-agent-draft');
const KyLaw = require('./ky-insurance-law');

const GRANT = 'estimate_draft';
const KIND = 'estimate_draft'; // not draft_*: the Messaging Control Center counts every draft_* item as a message waiting to go out
const LABEL = 'DRAFT';
// Which house bots a key's grant may be switched on for. A company's own bots: none.
const GRANT_BOTS = { [GRANT]: ['marcus'] };
const TOOL_NAMES = ['find_job', 'draft_estimate', 'draft_estimate_pdf'];
const WRITE_TOOLS = ['draft_estimate', 'draft_estimate_pdf'];
const PDF_LINK_MS = 30 * 60 * 1000;
const PDF_LINK_OPENS = 20;
const PDF_PATH = '/api/draft-estimate-pdf';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// ── The tools ──────────────────────────────────────────────────────────
function roofSchema() {
  const props = {};
  Object.keys(D.FIELDS).forEach((k) => {
    const f = D.FIELDS[k];
    props[k] = f.type === 'string' ? { type: 'string', enum: f.values, description: f.label }
      : f.type === 'boolean' ? { type: 'boolean', description: f.label }
        : { type: f.type, minimum: f.min, maximum: f.max, description: f.label + (f.unit === '/12' ? ' (rise per 12)' : f.unit ? ' (' + f.unit + ')' : '') };
  });
  props.package = { type: 'string', enum: Object.keys(D.PACKAGES), description: 'The package to mark as picked (all of them are priced)' };
  props.shingle_brand = { type: 'string', enum: D.BRANDS, description: 'Standard, Preferred and Elite only' };
  props.county = { type: 'string', maxLength: 60, description: 'County key for the permit and tax, e.g. butler-oh. An unknown key answers with the list.' };
  return { type: 'object', properties: props, additionalProperties: false };
}
const TOOLS = {
  find_job: {
    description: 'Look up ONE job, lead or estimate in the CRM by its ID: a lead_id, the customer ID printed on paperwork, a job ID, an estimate or invoice number, or a draft_id. Exact match only. Returns the customer (name, address, stage), their jobs, their latest estimate and any DRAFT estimate waiting for the owner. If nothing carries that ID it says so: never guess another one. No phone or email. Read only.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', minLength: 3, maxLength: 80 } }, required: ['id'], additionalProperties: false },
  },
  draft_estimate: {
    description: 'Make or change a DRAFT cash estimate for a FULL ROOF REPLACEMENT on an existing lead. You give facts about the roof; the CRM\'s own Estimate Builder works out every price from the owner\'s Company Prices. You can never give, set or change a price, rate, tax, discount or deposit. The draft is labeled DRAFT and waits in the Agent inbox: it is not on the customer\'s record, cannot be sent, signed or accepted, and only the owner can turn it into an estimate. New draft: lead_id + roof (roof_sqft, pitch and stories are required; never guess them). Change one: draft_id + only the roof facts that changed. Only a draft you made that is still waiting can be changed. Not for insurance jobs, repairs, gutters or siding: leave those to the owner.',
    inputSchema: { type: 'object', properties: {
      work: { type: 'string', enum: ['full_roof_replacement'], description: 'The only kind of work this tool drafts' },
      lead_id: { type: 'string', maxLength: 80, description: 'Required for a new draft' },
      draft_id: { type: 'string', maxLength: 80, description: 'The draft to change; leave out for a new one' },
      roof: roofSchema(),
      measured_by: { type: 'string', maxLength: 160, description: 'Where the measurements came from, e.g. "roof report of Dec 3" (shown to the owner)' },
      note: { type: 'string', maxLength: 500, description: 'Anything the owner should check (shown to the owner, never to the customer)' },
    }, required: ['work', 'roof'], additionalProperties: false },
  },
  draft_estimate_pdf: {
    description: 'Get a PDF preview of a DRAFT estimate you made. Every page is stamped DRAFT and it has no place to sign. Returns a private link that opens the PDF for 30 minutes. It is for the owner to look at: never send it to a customer.',
    inputSchema: { type: 'object', properties: { draft_id: { type: 'string', minLength: 3, maxLength: 80 } }, required: ['draft_id'], additionalProperties: false },
  },
};

// ── The permission ─────────────────────────────────────────────────────
/** May this key ever be given the grant? NBD's Henry key only; never a company bot, never a personal key. */
function grantable(k, grant, isNbd) {
  return !!k && isNbd === true && has(GRANT_BOTS, grant) && !k.customBotId && k.scope !== 'personal' && GRANT_BOTS[grant].indexOf(k.botId) !== -1;
}
/** Does this key's own record carry the grant right now? Anything but an exact, active, eligible yes is no. */
function keyMayDraft(k, isNbd) {
  return grantable(k, GRANT, isNbd) && k.active === true && Array.isArray(k.grants) && k.grants.indexOf(GRANT) !== -1;
}

// ── Lookup by ID ───────────────────────────────────────────────────────
const idOf = (v) => String(v == null ? '' : v).trim().toLowerCase();
/**
 * One exact ID → { lead, matched } or null. Exact match on the company's own records only.
 * leads: active leads; jobsByLead: { leadId: [jobs] }.
 */
function findById(idIn, d) {
  const id = idOf(idIn);
  if (id.length < 3) return null;
  const byId = {};
  (d.leads || []).forEach((l) => { byId[l.id] = l; });
  const lead = (d.leads || []).filter((l) => idOf(l.id) === id)[0];
  if (lead) return { lead, matched: 'lead_id' };
  const cust = (d.leads || []).filter((l) => l.customerId && idOf(l.customerId) === id);
  if (cust.length === 1) return { lead: cust[0], matched: 'customer ID' };
  if (cust.length > 1) return { many: cust.length };
  const jobs = d.jobsByLead || {};
  const hit = Object.keys(jobs).filter((lid) => byId[lid] && jobs[lid].some((j) => idOf(j.id) === id && j.deleted !== true));
  // Every first job is called the same thing, so a job ID counts only when one customer has it.
  if (hit.length === 1) return { lead: byId[hit[0]], matched: 'job ID' };
  if (hit.length > 1) return { many: hit.length };
  const pick = (list, fields, name) => {
    const m = (list || []).filter((x) => x && x.deleted !== true && byId[x.leadId] && fields.some((f) => x[f] && idOf(x[f]) === id));
    const leadsHit = m.map((x) => x.leadId).filter((x, i, a) => a.indexOf(x) === i);
    return leadsHit.length === 1 ? { lead: byId[leadsHit[0]], matched: name } : leadsHit.length > 1 ? { many: leadsHit.length } : null;
  };
  return pick(d.estimates, ['id', 'estimateNumber', 'number'], 'estimate') || pick(d.invoices, ['id', 'invoiceNumber', 'number'], 'invoice')
    || pick(d.drafts, ['id'], 'draft estimate');
}
const notFound = (id) => 'Not found: nothing in NBD Pro carries the ID "' + clean(id, 80) + '" (checked leads, customer IDs, jobs, estimates, invoices and drafts). A document number from Drive that is not in the CRM is not found here. Do not guess: use list_leads by name, or ask the owner.';

// ── May this customer have a cash roof draft? ──────────────────────────
/** jobs: every job on the customer, or null when they could not be read (then no draft: never "no insurance job"). */
function leadProblem(lead, isLost, jobs) {
  if (!lead) return 'unknown lead_id. Use find_job or list_leads first; a draft needs a customer who is already in the CRM.';
  if (isLost) return 'That lead is marked lost. Ask the owner before drafting an estimate for it.';
  if (!Array.isArray(jobs)) return 'The jobs on that customer could not be read just now, so an insurance job could not be ruled out and nothing was drafted. Try again in a few minutes.';
  const ins = D.insuranceOn(lead, jobs, KyLaw);
  if (!ins) return '';
  if (ins.why === 'title') return 'That customer has a job titled "' + clean(ins.title, 60) + '", so it may be an insurance job. Nothing was drafted. Ask the owner to check that job.';
  return 'That customer has an insurance job. Insurance scopes are priced line by line and stay with the owner, so no draft was made.';
}
/** What of the lead goes into the builder: a name and an address. Never a phone, an email or a claim. */
function leadForEngine(l) {
  const out = { id: l.id };
  ['firstName', 'lastName', 'name', 'address', 'propertyAddress', 'street', 'city', 'state', 'zip'].forEach((k) => { if (typeof l[k] === 'string') out[k] = l[k].slice(0, 300); });
  return out;
}

// ── The draft ──────────────────────────────────────────────────────────
const money = (n) => '$' + Number(n).toLocaleString('en-US');
const topPackage = (p) => (p.packages.filter((x) => x.key === p.package)[0] || {}).name || p.package;
/** Priced facts → the inbox item's own fields. No cost, no margin, no phone, no email. */
function draftFields(p, args, today, revision) {
  const a = args || {};
  const text = [LABEL + ' estimate, not approved. ' + topPackage(p) + ' ' + money(p.total) + '.',
    'Packages: ' + p.packages.map((x) => x.name + ' ' + money(x.total)).join(', ') + '.',
    p.assumed.length ? 'Not given: ' + p.assumed.join('; ') + '.' : ''].filter(Boolean).join('\n');
  return {
    kind: KIND, title: LABEL + ' roof estimate: ' + topPackage(p) + ' ' + money(p.total), text: text.slice(0, 2000), reason: clean(a.note, 500), dueDate: null,
    estimate: {
      label: LABEL, state: 'draft', revision, pricedOn: today, work: 'full_roof_replacement', inputs: p.inputs, facts: D.rows(p.inputs), measuredBy: clean(a.measured_by, 160),
      total: p.total, package: p.package, packages: p.packages, deposit: p.deposit, county: p.county, assumed: p.assumed,
      math: p.math || null, // the owner's screen shows it; a bot's answer (draftView) and the PDF do not
    },
    preview: null, quinn: { state: 'unchecked' },
  };
}
/** Why this item cannot be changed or previewed by this bot, or ''. One answer for "not there" and "not yours". */
function draftProblem(item, companyId, botId) {
  if (!item || item.companyId !== companyId || item.kind !== KIND || item.botId !== botId) return 'unknown draft_id. Only a draft you made can be used here.';
  if (item.status !== 'pending' || !item.estimate || item.estimate.state !== 'draft') {
    return 'That estimate is no longer a draft (' + clean(item.status || 'decided', 30) + '), so it cannot be changed or previewed. Only the owner can change it now.';
  }
  return '';
}
/** The answer a bot gets for one draft. */
function draftView(id, item, extra) {
  const e = item.estimate;
  return Object.assign({
    draft_id: id, label: LABEL, status: 'DRAFT, waiting for the owner. Not approved, not sent, not on the customer\'s record.', lead_id: item.leadId,
    package_picked: e.package, total: e.total, packages: e.packages.map((x) => ({ package: x.key, name: x.name, total: x.total })), deposit: e.deposit, county: e.county || null,
    roof: e.inputs, not_given: e.assumed, revision: e.revision, priced_on: e.pricedOn,
    prices_from: 'The Estimate Builder and Company Prices in NBD Pro. A bot cannot change them.',
  }, extra);
}

// ── The PDF link ───────────────────────────────────────────────────────
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function newLink(itemId, keyId, nowMs, payload) {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, preview: { hash: sha(token), key: keyId, expiresAt: nowMs + PDF_LINK_MS, opens: 0, payloadJson: JSON.stringify(payload) },
    path: PDF_PATH + '?d=' + encodeURIComponent(itemId) + '&t=' + token };
}
/** Is this link good for this item right now? Constant-time on the token. */
function linkOk(item, token, nowMs) {
  const p = item && item.preview;
  if (!p || typeof p.hash !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(String(token || ''))) return false;
  const a = Buffer.from(p.hash, 'hex'), b = Buffer.from(sha(token), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return item.kind === KIND && item.status === 'pending' && !!item.estimate && item.estimate.state === 'draft'
    && Number(p.expiresAt) > nowMs && Number(p.opens || 0) < PDF_LINK_OPENS && typeof p.payloadJson === 'string';
}
/** The builder's quote payload, turned into a preview: marked DRAFT, no estimate number, nothing to sign. */
function draftPayload(payload, itemId) {
  const p = JSON.parse(JSON.stringify(payload));
  p.draft = true;
  p.projectMeta = (p.projectMeta || []).map((m) => (m && m.label === 'Estimate No.' ? { label: 'Estimate No.', value: LABEL + '-' + String(itemId).slice(-6).toUpperCase() } : m));
  p.projectMeta.push({ label: 'Status', value: 'DRAFT, not approved' });
  delete p.docNumber;
  return p;
}

module.exports = {
  GRANT, GRANT_BOTS, KIND, LABEL, TOOLS, TOOL_NAMES, WRITE_TOOLS, PDF_LINK_MS, PDF_LINK_OPENS, PDF_PATH, PRICE_REFUSED: D.PRICE_REFUSED,
  grantable, keyMayDraft, findById, notFound, leadProblem, leadForEngine, draftFields, draftProblem, draftView, newLink, linkOk, draftPayload, clean,
};

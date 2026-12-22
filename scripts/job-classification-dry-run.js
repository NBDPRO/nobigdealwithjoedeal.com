#!/usr/bin/env node
/**
 * scripts/job-classification-dry-run.js — J-041 migration DRY RUN.
 *
 * Reads every lead (/leads/{id}) and every job under it
 * (/leads/{id}/jobs/{jobId}) and reports how each would map to the new
 * Funding / Work Type / Trades / Loss Cause fields (Jo's locked spec,
 * 2026-12-20, section 6). WRITES NOTHING. There is no --apply here on
 * purpose: the write step is built only after Jo approves this report.
 *
 * The map itself is scripts/job-classification-map.js proposeClassification:
 *   - additive only: jobType, subType and damageType are never changed, the
 *     original jobType would be kept as legacyJobType, trades only added
 *   - a field a person already set is never proposed again; a disagreement
 *     is listed as a conflict
 *   - anything that can't be mapped with confidence is left blank and listed
 *     for Jo's review
 *
 * The report names records by id only (this repo is public). --names adds
 * first name + last initial, for a private copy. No phone or email ever.
 *
 * RUN (read-only; prod via ADC, as the other admin scripts):
 *   export GOOGLE_APPLICATION_CREDENTIALS=~/.nbd/nobigdeal-pro-sa.json
 *   node scripts/job-classification-dry-run.js [--company <companyId>] [--out report.md] [--names]
 * OFFLINE, from an export ({ leads: [...], jobs: [...], estimates: [...] }):
 *   node scripts/job-classification-dry-run.js --from-json export.json --out report.md
 * NO INSTALLS (Cloud Shell, or anywhere gcloud is signed in): reads Firestore's
 * REST API with `gcloud auth print-access-token`, GET-style queries only, and
 * asks only for the fields the map reads (no phone, email or address):
 *   node scripts/job-classification-dry-run.js --rest nobigdeal-pro --companies
 *   node scripts/job-classification-dry-run.js --rest nobigdeal-pro --company <id> --names --out report.md
 */
'use strict';

const fs = require('fs');
const path = require('path');
const MAP = require('./job-classification-map.js');

function parseArgs(argv) {
  const a = { company: '', out: '', names: false, fromJson: '', rest: '', companies: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--company') a.company = argv[++i] || '';
    else if (k === '--out') a.out = argv[++i] || '';
    else if (k === '--from-json') a.fromJson = argv[++i] || '';
    else if (k === '--names') a.names = true;
    else if (k === '--rest') a.rest = argv[++i] || '';
    else if (k === '--companies') a.companies = true;
    else if (k === '--apply' || k === '--write' || k === '--yes') {
      throw new Error('This is the dry run only. The write step is scripts/job-classification-migrate.js.');
    } else throw new Error('Unknown argument: ' + k);
  }
  return a;
}

function ms(t) {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t._seconds === 'number') return t._seconds * 1000;
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  const n = Date.parse(t);
  return Number.isFinite(n) ? n : 0;
}

// The job's estimate, picked as crm-stages warrantyEstimateFor does:
// the primary, else the newest signed, else the newest.
function estimateFor(rec, leadId, byLead) {
  const list = (byLead[leadId] || []).filter((e) => e && e.deleted !== true && !e.deletedAt)
    .sort((a, b) => ms(b.updatedAt || b.createdAt) - ms(a.updatedAt || a.createdAt));
  if (rec.primaryEstimateId) {
    const p = list.find((e) => e.id === rec.primaryEstimateId);
    if (p) return p;
  }
  return list.find((e) => e.signedPrice || e.signedAt || e.status === 'signed') || list[0] || null;
}

function shortName(l) {
  const f = String(l.firstName || l.fname || '').trim();
  const last = String(l.lastName || l.lname || '').trim();
  return (f + (last ? ' ' + last[0] + '.' : '')).trim();
}

/** Pure: records in, report object out. */
function analyze(input, opts) {
  const o = opts || {};
  const leads = (input.leads || []).filter((l) => l && (!o.company || l.companyId === o.company || l.userId === o.company));
  const leadIds = new Set(leads.map((l) => l.id));
  const jobs = (input.jobs || []).filter((j) => j && leadIds.has(j.leadId));
  const byLead = {};
  (input.estimates || []).forEach((e) => {
    const k = e && (e.leadId || e.customerId);
    if (k) (byLead[k] || (byLead[k] = [])).push(e);
  });
  const rows = [];
  const visit = (rec, leadId, jobId, lead) => {
    const res = MAP.proposeClassification(rec, { estimate: estimateFor(rec, leadId, byLead) });
    rows.push({ path: jobId ? 'leads/' + leadId + '/jobs/' + jobId : 'leads/' + leadId, leadId, jobId: jobId || '',
      name: o.names ? shortName(lead) : '', companyId: lead.companyId || '',
      oldJobType: rec.jobType == null ? '' : String(rec.jobType), subType: rec.subType || '', damageType: rec.damageType || '',
      ...res });
  };
  const leadById = {};
  leads.forEach((l) => { leadById[l.id] = l; visit(l, l.id, '', l); });
  jobs.forEach((j) => visit(j, j.leadId, j.id, leadById[j.leadId] || {}));

  const count = (key) => {
    const m = {};
    rows.forEach((r) => { const k = key(r) || '(blank)'; m[k] = (m[k] || 0) + 1; });
    return m;
  };
  const fundingOf = (r) => r.proposed.fundingType || '';
  const workOf = (r) => r.proposed.workType || '';
  return {
    leads: leads.length, jobs: jobs.length, records: rows.length,
    byOldJobType: count((r) => r.oldJobType),
    byOldToFunding: count((r) => (r.oldJobType || '(blank)') + ' → ' + (fundingOf(r) || '(review)')),
    byOldToWork: count((r) => (r.oldJobType || '(blank)') + ' → ' + (workOf(r) || '(review)')),
    byLossCause: count((r) => r.proposed.lossCause),
    tradesAdded: rows.filter((r) => r.proposed.trades).length,
    legacyKept: rows.filter((r) => 'legacyJobType' in r.proposed).length,
    review: rows.filter((r) => r.review.length),
    conflicts: rows.filter((r) => r.conflicts.length),
    rows,
  };
}

function table(obj) {
  const keys = Object.keys(obj).sort((a, b) => obj[b] - obj[a] || a.localeCompare(b));
  return ['| Value | Records |', '|---|---:|'].concat(keys.map((k) => '| ' + k + ' | ' + obj[k] + ' |')).join('\n');
}

function toMarkdown(rep, meta) {
  const m = meta || {};
  const who = (r) => '`' + r.path + '`' + (r.name ? ' (' + r.name + ')' : '');
  const L = [];
  L.push('# J-041 job classification: dry-run migration report');
  L.push('');
  L.push('Source: ' + (m.source || 'unknown') + '. Run: ' + (m.at || new Date().toISOString()) + '. **Nothing was written.**');
  L.push('');
  L.push('- Records read: ' + rep.records + ' (' + rep.leads + ' leads, ' + rep.jobs + ' jobs)');
  L.push('- Would keep the old job type as legacyJobType on: ' + rep.legacyKept);
  L.push('- Would add or map trades on: ' + rep.tradesAdded);
  L.push('- Left blank for review: ' + rep.review.length);
  L.push('- Conflicts: ' + rep.conflicts.length);
  L.push('');
  L.push('## Old job type'); L.push(''); L.push(table(rep.byOldJobType)); L.push('');
  L.push('## Old job type → proposed Funding'); L.push(''); L.push(table(rep.byOldToFunding)); L.push('');
  L.push('## Old job type → proposed Work Type'); L.push(''); L.push(table(rep.byOldToWork)); L.push('');
  L.push('## Proposed Loss Cause'); L.push(''); L.push(table(rep.byLossCause)); L.push('');
  L.push('## Left blank for review'); L.push('');
  if (!rep.review.length) L.push('None.');
  rep.review.forEach((r) => L.push('- ' + who(r) + ' — old type ' + (r.oldJobType || 'blank') + ': ' + r.review.join('; ')));
  L.push('');
  L.push('## Conflicts'); L.push('');
  if (!rep.conflicts.length) L.push('None.');
  rep.conflicts.forEach((r) => L.push('- ' + who(r) + ': ' + r.conflicts.join('; ')));
  L.push('');
  return L.join('\n');
}

async function readFirestore(db, company) {
  const q = company ? db.collection('leads').where('companyId', '==', company) : db.collection('leads');
  const snap = await q.get();
  const leads = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const jobs = [];
  for (const d of snap.docs) {
    const js = await d.ref.collection('jobs').get();
    js.docs.forEach((j) => jobs.push({ id: j.id, leadId: d.id, ...j.data() }));
  }
  const es = await (company ? db.collection('estimates').where('companyId', '==', company) : db.collection('estimates')).get();
  const estimates = es.docs.map((d) => ({ id: d.id, ...d.data() }));
  return { leads, jobs, estimates };
}

// ── Read-only REST reader (runQuery is a read; nothing here writes) ─────────
// Only the fields the map reads, so no phone, email or address leaves Firestore.
const LEAD_FIELDS = ['companyId', 'userId', 'deleted', 'firstName', 'lastName', 'fname', 'lname',
  'jobType', 'subType', 'damageType', 'trades', 'notes', 'source', 'primaryEstimateId',
  'insCarrier', 'insuranceCarrier', 'insuranceCompany', 'claimNumber', 'claimStatus',
  'loanAmount', 'financeCompany', 'preQualLink', 'softPullStatus',
  'paidInFull', 'amountPaid', 'collectedCents', 'paidCents',
  'fundingType', 'workType', 'lossCause', 'lenderKind', 'legacyJobType',
  // Read only for the migrate script's safety check (a pending referral on a paid or closed job).
  'stage', 'paidInFull', 'referralRewardStatus'];
const EST_FIELDS = ['leadId', 'customerId', 'companyId', 'deleted', 'deletedAt', 'workKind', 'tier', 'selectedTier',
  'tierName', 'signedPrice', 'signedAt', 'status', 'createdAt', 'updatedAt'];

function fromValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) { const o = {}; Object.entries(v.mapValue.fields || {}).forEach(([k, x]) => { o[k] = fromValue(x); }); return o; }
  if ('referenceValue' in v) return v.referenceValue;
  return null;
}

async function restQuery(project, token, collectionId, fields, allDescendants) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents:runQuery';
  const out = [];
  let last = null;
  for (;;) {
    const q = { from: [{ collectionId, allDescendants: !!allDescendants }],
      select: { fields: fields.map((f) => ({ fieldPath: '`' + f + '`' })) },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 500 };
    if (last) q.startAt = { values: [{ referenceValue: last }], before: false };
    const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: q }) });
    if (!res.ok) throw new Error('Firestore read failed (' + res.status + '): ' + (await res.text()).slice(0, 300));
    const rows = (await res.json()).filter((r) => r.document);
    rows.forEach((r) => {
      const d = r.document;
      const o = {}; Object.entries(d.fields || {}).forEach(([k, x]) => { o[k] = fromValue(x); });
      const parts = d.name.split('/documents/')[1].split('/');
      o.id = parts[parts.length - 1];
      // For the migrate script: where the doc lives and the version that was read (a write precondition).
      Object.defineProperty(o, '_name', { value: d.name }); Object.defineProperty(o, '_updateTime', { value: d.updateTime });
      if (collectionId === 'jobs') { if (parts[0] !== 'leads' || parts.length !== 4) return; o.leadId = parts[1]; }
      out.push(o);
    });
    if (rows.length < 500) break;
    last = rows[rows.length - 1].document.name;
  }
  return out;
}

async function readRest(project) {
  const token = require('child_process').execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const leads = (await restQuery(project, token, 'leads', LEAD_FIELDS, false)).filter((l) => l.deleted !== true);
  const jobs = (await restQuery(project, token, 'jobs', LEAD_FIELDS, true)).filter((j) => j.deleted !== true);
  const estimates = await restQuery(project, token, 'estimates', EST_FIELDS, false);
  return { leads, jobs, estimates };
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    let input, source;
    if (args.rest) {
      input = await readRest(args.rest);
      source = 'Firestore ' + args.rest + ' (read only, REST)' + (args.company ? ', company ' + args.company : '');
      if (args.companies) {
        const by = {};
        input.leads.forEach((l) => { const k = l.companyId || '(none)'; by[k] = (by[k] || 0) + 1; });
        console.log('Leads per company (not deleted):'); Object.entries(by).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log('  ' + k + '  ' + n));
        return;
      }
    } else if (args.fromJson) {
      input = JSON.parse(fs.readFileSync(args.fromJson, 'utf8'));
      source = 'file ' + path.basename(args.fromJson);
    } else {
      const { initAdmin, getFirestore } = require('./_admin');
      initAdmin();
      input = await readFirestore(getFirestore(), args.company);
      source = 'Firestore (read only)' + (args.company ? ', company ' + args.company : '');
    }
    const rep = analyze(input, { company: args.company, names: args.names });
    const md = toMarkdown(rep, { source });
    if (args.out) { fs.writeFileSync(args.out, md); console.log('Wrote ' + args.out + ' (' + rep.records + ' records, ' + rep.review.length + ' for review). Nothing written to the CRM.'); }
    else console.log(md);
  })().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = { parseArgs, analyze, toMarkdown, estimateFor, readRest };

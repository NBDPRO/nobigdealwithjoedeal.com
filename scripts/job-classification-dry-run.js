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
 */
'use strict';

const fs = require('fs');
const path = require('path');
const MAP = require('./job-classification-map.js');

function parseArgs(argv) {
  const a = { company: '', out: '', names: false, fromJson: '' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--company') a.company = argv[++i] || '';
    else if (k === '--out') a.out = argv[++i] || '';
    else if (k === '--from-json') a.fromJson = argv[++i] || '';
    else if (k === '--names') a.names = true;
    else if (k === '--apply' || k === '--write' || k === '--yes') {
      throw new Error('This is the dry run only. The write step is built after Jo approves the report.');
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

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    let input, source;
    if (args.fromJson) {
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

module.exports = { parseArgs, analyze, toMarkdown, estimateFor };

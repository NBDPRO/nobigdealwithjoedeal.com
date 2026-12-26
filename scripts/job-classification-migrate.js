#!/usr/bin/env node
/**
 * scripts/job-classification-migrate.js — J-041 migration WRITE step.
 *
 * Writes the fields scripts/job-classification-map.js proposes (the same
 * proposals the dry run reports) onto one company's leads and their jobs.
 * Jo approved the run on 2026-12-21 ("Run it after merge"), after the
 * read-only dry run and his Retail pick for records with no funding details.
 *
 * DRY BY DEFAULT. Without --apply it reads, plans and writes the backup file,
 * and changes nothing in the CRM.
 *
 * Safety:
 *   - additive: only the proposed keys are written (fundingType, workType,
 *     lossCause, lenderKind, trades (only ever added), legacyJobType); the
 *     map never proposes a field a person already set
 *   - a backup of every touched field's old value (or "absent") is written to
 *     --backup BEFORE the first write; --rollback puts those values back
 *   - every write carries the doc's read updateTime as a precondition, so a
 *     record someone edited since the read is skipped, never overwritten
 *   - --apply needs --company and --expect <records to write>; a different
 *     count stops the run before any write
 *   - stops before any write if a lead with a pending referral is already paid
 *     or closed (a write would make the referral trigger credit it)
 *   - jobs are written before leads (the lead write's mirror then copies the
 *     lead's values onto its active job, as on any save)
 *   - no phone, email or address is read or written
 *
 * RUN (Cloud Shell or anywhere gcloud is signed in; Firestore REST):
 *   node scripts/job-classification-migrate.js --rest nobigdeal-pro --company <id> --backup j041-backup.json
 *   node scripts/job-classification-migrate.js --rest nobigdeal-pro --company <id> --backup j041-backup.json --apply --expect <n>
 *   node scripts/job-classification-migrate.js --rest nobigdeal-pro --rollback j041-backup.json [--apply]
 */
'use strict';

const fs = require('fs');
const DRY = require('./job-classification-dry-run.js');

const WRITE_KEYS = ['fundingType', 'workType', 'lossCause', 'lenderKind', 'trades', 'legacyJobType'];

function parseArgs(argv) {
  const a = { rest: '', company: '', backup: '', rollback: '', apply: false, expect: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--rest') a.rest = argv[++i] || '';
    else if (k === '--company') a.company = argv[++i] || '';
    else if (k === '--backup') a.backup = argv[++i] || '';
    else if (k === '--rollback') a.rollback = argv[++i] || '';
    else if (k === '--apply') a.apply = true;
    else if (k === '--expect') a.expect = Number(argv[++i]);
    else throw new Error('Unknown argument: ' + k);
  }
  if (!a.rest) throw new Error('--rest <project> is required');
  if (!a.rollback) {
    if (!a.company) throw new Error('--company <companyId> is required');
    if (!a.backup) throw new Error('--backup <file> is required');
    if (a.apply && !(Number.isInteger(a.expect) && a.expect >= 0)) throw new Error('--apply needs --expect <number of records to write>');
  }
  return a;
}

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') {
    const fields = {}; Object.keys(v).forEach((k) => { fields[k] = toValue(v[k]); });
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

/** Pure. The writes, in order (jobs first), from the dry run's analysis. */
function plan(rep, recsByPath) {
  const out = [];
  rep.rows.forEach((r) => {
    const write = {};
    WRITE_KEYS.forEach((k) => { if (Object.prototype.hasOwnProperty.call(r.proposed, k)) write[k] = r.proposed[k]; });
    if (!Object.keys(write).length) return;
    const rec = recsByPath[r.path];
    const before = {};
    Object.keys(write).forEach((k) => { before[k] = rec[k] === undefined ? { $absent: true } : rec[k]; });
    out.push({ path: r.path, name: rec._name, updateTime: rec._updateTime, isJob: !!r.jobId, before, write });
  });
  return out.filter((e) => e.isJob).concat(out.filter((e) => !e.isJob));
}

/** Pure. Leads whose pending referral a write could credit: the lead or one of its jobs is paid or closed. */
function referralRisks(leads, jobs) {
  const closed = (x) => x && (x.paidInFull === true || String(x.stage || '') === 'closed');
  const jobsByLead = {};
  jobs.forEach((j) => { (jobsByLead[j.leadId] || (jobsByLead[j.leadId] = [])).push(j); });
  return leads.filter((l) => l.referralRewardStatus === 'pending' && (closed(l) || (jobsByLead[l.id] || []).some(closed))).map((l) => l.id);
}

async function patch(token, name, fields, mask, updateTime) {
  const qs = mask.map((f) => 'updateMask.fieldPaths=' + encodeURIComponent(f)).join('&')
    + (updateTime ? '&currentDocument.updateTime=' + encodeURIComponent(updateTime) : '&currentDocument.exists=true');
  const body = { fields: {} };
  Object.keys(fields).forEach((k) => { body.fields[k] = toValue(fields[k]); });
  const res = await fetch('https://firestore.googleapis.com/v1/' + name + '?' + qs, {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.ok) return { ok: true };
  return { ok: false, status: res.status, why: (await res.text()).slice(0, 200) };
}

function token() { return require('child_process').execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim(); }

async function migrate(a) {
  const input = await DRY.readRest(a.rest);
  const rep = DRY.analyze(input, { company: a.company });
  const recsByPath = {};
  input.leads.forEach((l) => { recsByPath['leads/' + l.id] = l; });
  input.jobs.forEach((j) => { recsByPath['leads/' + j.leadId + '/jobs/' + j.id] = j; });
  const writes = plan(rep, recsByPath);
  const leadIds = new Set(rep.rows.filter((r) => !r.jobId).map((r) => r.leadId));
  const risks = referralRisks(input.leads.filter((l) => leadIds.has(l.id)), input.jobs.filter((j) => leadIds.has(j.leadId)));
  const backup = { project: a.rest, company: a.company, at: new Date().toISOString(), applied: false, entries: writes };
  fs.writeFileSync(a.backup, JSON.stringify(backup, null, 1));
  const count = (k) => writes.filter((w) => k in w.write).length;
  console.log('Read ' + rep.leads + ' leads and ' + rep.jobs + ' jobs. Records to write: ' + writes.length
    + ' (fundingType ' + count('fundingType') + ', workType ' + count('workType') + ', lossCause ' + count('lossCause')
    + ', trades ' + count('trades') + ', legacyJobType ' + count('legacyJobType') + ').');
  const retail = writes.filter((w) => !w.isJob && w.write.fundingType === 'retail').length;
  console.log('Leads set to Funding Retail: ' + retail + '. Conflicts: ' + rep.conflicts.length + '. Pending referrals at risk: ' + risks.length + '.');
  console.log('Backup of the old values: ' + a.backup);
  if (!a.apply) { console.log('Dry: nothing written to the CRM. Re-run with --apply --expect ' + writes.length + '.'); return; }
  if (writes.length !== a.expect) throw new Error('Expected ' + a.expect + ' records to write, found ' + writes.length + '. Nothing written.');
  if (risks.length) throw new Error('A pending referral on a paid or closed job: ' + risks.join(', ') + '. Nothing written.');
  const t = token();
  let done = 0; const skipped = [];
  for (const w of writes) {
    const r = await patch(t, w.name, w.write, Object.keys(w.write), w.updateTime);
    if (r.ok) { w.written = true; done++; } else { w.skipped = r.status + ' ' + r.why; skipped.push(w.path); }
  }
  backup.applied = true; backup.appliedAt = new Date().toISOString();
  fs.writeFileSync(a.backup, JSON.stringify(backup, null, 1));
  console.log('Wrote ' + done + ' of ' + writes.length + '. Skipped (changed since the read or refused): ' + skipped.length + (skipped.length ? ' — ' + skipped.join(', ') : '') + '.');
}

async function rollback(a) {
  const backup = JSON.parse(fs.readFileSync(a.rollback, 'utf8'));
  const entries = (backup.entries || []).filter((e) => e.written);
  console.log('Rollback of ' + entries.length + ' written records from ' + a.rollback + '.');
  if (!a.apply) { console.log('Dry: nothing written. Re-run with --apply.'); return; }
  const t = token();
  let done = 0;
  for (const e of entries) {
    const restore = {};
    Object.keys(e.before).forEach((k) => { const v = e.before[k]; if (!(v && v.$absent)) restore[k] = v; });
    const r = await patch(t, e.name, restore, Object.keys(e.before), null);   // a masked key missing from fields is deleted
    if (r.ok) done++; else console.log('  failed: ' + e.path + ' ' + r.status);
  }
  console.log('Restored ' + done + ' of ' + entries.length + '.');
}

if (require.main === module) {
  (async () => {
    const a = parseArgs(process.argv.slice(2));
    if (a.rollback) await rollback(a); else await migrate(a);
  })().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = { parseArgs, toValue, plan, referralRisks, WRITE_KEYS };

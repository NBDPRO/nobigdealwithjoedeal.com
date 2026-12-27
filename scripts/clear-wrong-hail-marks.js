#!/usr/bin/env node
/**
 * scripts/clear-wrong-hail-marks.js — take the impossible hail marks off leads.
 *
 * Until the fix in functions/integrations/iem-hail.js (2026-12-27) the nightly
 * hail check saved the biggest number in the country, whatever it measured, as
 * hail on every lead it could place (a 136 mph gust became "136 in hail").
 * This removes `hailHit` from a lead ONLY when its size is above 10 in, larger
 * than any US hailstone on record, so a believable mark is never touched.
 * Run it only after the fix is live, or the next night puts them back.
 *
 * DRY BY DEFAULT: without --apply it reads, counts and writes the backup file,
 * and changes nothing in the CRM. An --apply run needs Joe's OK for that run.
 *
 * Safety:
 *   - one field, `hailHit`, is removed; nothing else on the lead is written,
 *     not even updatedAt, so no customer looks freshly touched
 *   - the exact old value (as Firestore returns it) goes to --backup BEFORE
 *     the first write; --rollback puts it back wherever no newer mark exists,
 *     and a finished run's backup file is never written over
 *   - every write carries the lead's read updateTime, so a lead someone saved
 *     since the read is skipped, never overwritten
 *   - --apply needs --expect <marks to clear>; a different count stops the run
 *   - no name, address, phone or email is read or written
 *
 * RUN (Cloud Shell, or anywhere gcloud is signed in; Firestore REST):
 *   node scripts/clear-wrong-hail-marks.js --rest nobigdeal-pro --backup hail-backup.json [--company <id>]
 *   node scripts/clear-wrong-hail-marks.js --rest nobigdeal-pro --backup hail-backup.json [--company <id>] --apply --expect <n>
 *   node scripts/clear-wrong-hail-marks.js --rest nobigdeal-pro --rollback hail-backup.json [--apply]
 */
'use strict';

const fs = require('fs');

const MAX_HAIL_IN = 10;   // same limit as functions/integrations/iem-hail.js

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
  if (!a.rollback && !a.backup) throw new Error('--backup <file> is required');
  if (!a.rollback && a.apply && !(Number.isInteger(a.expect) && a.expect > 0)) throw new Error('--apply needs --expect <number of marks to clear>');
  return a;
}

const num = (v) => (v ? Number(v.doubleValue !== undefined ? v.doubleValue : v.integerValue) : NaN);
const str = (v) => (v && v.stringValue) || '';

/** Pure. Raw Firestore docs → the marks to clear, and how many stay. */
function plan(docs, company) {
  const clear = []; let kept = 0;
  docs.forEach((d) => {
    const f = d.fields || {};
    if (company && str(f.companyId) !== company) return;
    const mark = f.hailHit && f.hailHit.mapValue;
    if (!mark) return;
    const size = num((mark.fields || {}).sizeInches);
    if (!(size > MAX_HAIL_IN)) { kept++; return; }
    clear.push({ name: d.name, updateTime: d.updateTime, company: str(f.companyId) || '(none)', size, before: f.hailHit });
  });
  return { clear, kept };
}

/** `api` = { list() → docs, get(name) → doc, patch(name, fields, updateTime) → { ok, status } }; tests pass a fake one. */
async function clearMarks(a, api, log = console.log) {
  let old = null; try { old = JSON.parse(fs.readFileSync(a.backup, 'utf8')); } catch (_) { /* no such file yet */ }
  if (old && old.applied) throw new Error(a.backup + ' is the undo file of a finished run. Use another file name.');
  const docs = await api.list();
  const p = plan(docs, a.company);
  const by = (k) => { const m = {}; p.clear.forEach((e) => { m[e[k]] = (m[e[k]] || 0) + 1; }); return Object.entries(m).sort((x, y) => y[1] - x[1]).map(([v, n]) => v + ' × ' + n).join(', '); };
  const backup = { project: a.rest, company: a.company || 'all', at: new Date().toISOString(), applied: false, entries: p.clear };
  fs.writeFileSync(a.backup, JSON.stringify(backup, null, 1));
  log('Read ' + docs.length + ' leads. Impossible hail marks to clear: ' + p.clear.length + '. Believable marks left alone: ' + p.kept + '.');
  if (p.clear.length) { log('By saved size (in): ' + by('size')); log('By company: ' + by('company')); }
  log('Backup of the old marks: ' + a.backup);
  if (!a.apply) { log('Dry: nothing written to the CRM.' + (p.clear.length ? ' Re-run with --apply --expect ' + p.clear.length + '.' : '')); return backup; }
  if (p.clear.length !== a.expect) throw new Error('Expected ' + a.expect + ' marks to clear, found ' + p.clear.length + '. Nothing written.');
  let done = 0, skipped = 0;
  try {
    for (const e of p.clear) {
      const r = await api.patch(e.name, {}, e.updateTime);   // hailHit is masked but absent: Firestore deletes it
      if (r.ok) { e.cleared = true; done++; } else { e.skipped = r.status; skipped++; }
    }
  } finally {   // whatever was cleared is on file, even if the run breaks off
    backup.applied = true;
    fs.writeFileSync(a.backup, JSON.stringify(backup, null, 1));
  }
  log('Cleared ' + done + ' of ' + p.clear.length + '. Skipped (saved by someone since the read): ' + skipped + (skipped ? '. Run it again with a new backup file for those' : '') + '.');
  return backup;
}

async function rollback(a, api, log = console.log) {
  const entries = (JSON.parse(fs.readFileSync(a.rollback, 'utf8')).entries || []).filter((e) => e.cleared);
  log('Undo for ' + entries.length + ' cleared marks from ' + a.rollback + '.');
  if (!a.apply) { log('Dry: nothing written. Re-run with --apply.'); return; }
  let done = 0, newer = 0, failed = 0;
  for (const e of entries) {
    const now = await api.get(e.name);
    if (!now) { failed++; continue; }
    if (now.fields && now.fields.hailHit) { newer++; continue; }   // a real mark since: keep it
    const r = await api.patch(e.name, { hailHit: e.before }, now.updateTime);
    if (r.ok) done++; else failed++;
  }
  log('Put back ' + done + '. Left alone (a newer mark is there): ' + newer + '. Failed: ' + failed + '.');
}

function restApi(project) {
  const token = require('child_process').execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const base = 'https://firestore.googleapis.com/v1/';
  return {
    async list() {
      const out = []; let last = null;
      for (;;) {
        const q = { from: [{ collectionId: 'leads' }], select: { fields: [{ fieldPath: 'hailHit' }, { fieldPath: 'companyId' }] },
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 500 };
        if (last) q.startAt = { values: [{ referenceValue: last }], before: false };
        const res = await fetch(base + 'projects/' + project + '/databases/(default)/documents:runQuery', { method: 'POST', headers, body: JSON.stringify({ structuredQuery: q }) });
        if (!res.ok) throw new Error('Firestore read failed (' + res.status + ')');
        const rows = (await res.json()).filter((r) => r.document).map((r) => r.document);
        out.push(...rows);
        if (rows.length < 500) return out;
        last = rows[rows.length - 1].name;
      }
    },
    async get(name) {
      const res = await fetch(base + name + '?mask.fieldPaths=hailHit', { headers });
      return res.ok ? res.json() : null;
    },
    async patch(name, fields, updateTime) {
      const res = await fetch(base + name + '?updateMask.fieldPaths=hailHit&currentDocument.updateTime=' + encodeURIComponent(updateTime),
        { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
      return { ok: res.ok, status: res.status };
    },
  };
}

if (require.main === module) {
  (async () => {
    const a = parseArgs(process.argv.slice(2));
    if (a.rollback) await rollback(a, restApi(a.rest)); else await clearMarks(a, restApi(a.rest));
  })().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = { parseArgs, plan, clearMarks, rollback, MAX_HAIL_IN };

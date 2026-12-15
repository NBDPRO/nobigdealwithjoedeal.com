#!/usr/bin/env node
/**
 * scripts/audit-stage-history-actors.js — READ-ONLY list of stageHistory
 * entries that have no time or no actor (CRM-001, 2026-12-14).
 *
 * Why: until 2026-12-14 a job card moved on the board (crm-pipeline.js
 * _moveJobCard) wrote {from, to, at, by, drag}: no `timestamp`, no `user`.
 * The customer timeline read only those two, so a real board move showed as
 * a "System" change dated the moment the record was opened (Rita Pate,
 * NBD-0267, Estimate Sent → Final Payment). This lists every such entry on
 * NBD's leads and their jobs, so Joe can see which "System" changes were
 * really board moves and when they happened (the `at` field).
 *
 * It WRITES NOTHING. There is no --apply, no --write and no write call in this
 * file (tests/stage-history-actor-2026-12-14.test.js checks that). It prints
 * NBD numbers, names and stage keys only: no phone, no email, uids cut to 6.
 *
 *   node scripts/audit-stage-history-actors.js          # NBD's leads
 *   node scripts/audit-stage-history-actors.js --json   # same, as JSON
 *
 * Env: Application Default Credentials (gcloud auth application-default login)
 * with read access to Firestore; NBD_PROJECT overrides the project id,
 * NBD_OWNER_UID the company id.
 */
'use strict';

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

const _blank = (s) => typeof s !== 'string' || !s.trim() || s.trim().toLowerCase() === 'unknown';
const _iso = (v) => {
  if (v == null || v === '') return null;
  if (typeof v.toDate === 'function') { try { return v.toDate().toISOString(); } catch (_) { return null; } }
  if (typeof v === 'object' && typeof v.seconds === 'number') return new Date(v.seconds * 1000).toISOString();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * PURE. The entries of one stageHistory array that lack a timestamp or a user,
 * each as { index, from, to, missing: ['timestamp'|'user'], at, by, drag,
 * boardMove }. `at` is the board-move time when the entry carries one.
 */
function flaggedEntries(history) {
  const out = [];
  (Array.isArray(history) ? history : []).forEach((h, index) => {
    if (!h || typeof h !== 'object') return;
    const missing = [];
    if (!_iso(h.timestamp)) missing.push('timestamp');
    if (_blank(h.user) && _blank(h.byName) && _blank(h.byEmail)) missing.push('user');
    if (!missing.length) return;
    out.push({
      index,
      from: h.from == null ? null : String(h.from),
      to: h.to == null ? null : String(h.to),
      missing,
      at: _iso(h.at),
      by: typeof h.by === 'string' && h.by ? h.by.slice(0, 6) + '…' : null,
      drag: 'drag' in h ? !!h.drag : null,
      boardMove: 'drag' in h || h.via === 'board' || ('at' in h && !('timestamp' in h)),
    });
  });
  return out;
}

/** PURE. A lead doc (+ its job docs) → report rows. */
function leadRows(leadId, lead, jobs) {
  const L = lead || {};
  const name = ((L.firstName || '') + ' ' + (L.lastName || '')).trim() || String(L.name || '').trim() || '(no name)';
  const base = { leadId, nbd: L.customerId || '', name };
  const rows = flaggedEntries(L.stageHistory).map((e) => Object.assign({}, base, { where: 'lead' }, e));
  (jobs || []).forEach((j) => {
    flaggedEntries(j.data && j.data.stageHistory).forEach((e) => rows.push(Object.assign({}, base, { where: 'job ' + j.id }, e)));
  });
  return rows;
}

async function main() {
  const { initAdmin, getFirestore } = require('./_admin');
  initAdmin({ projectId: PROJECT });
  const db = getFirestore();
  const [byCompany, byOwner] = await Promise.all([
    db.collection('leads').where('companyId', '==', NBD).get(),
    db.collection('leads').where('userId', '==', NBD).get(),
  ]);
  const leads = new Map();
  byCompany.docs.concat(byOwner.docs).forEach((d) => leads.set(d.id, d.data()));
  const rows = [];
  for (const [id, lead] of leads) {
    const js = await db.collection('leads').doc(id).collection('jobs').get();
    rows.push(...leadRows(id, lead, js.docs.map((d) => ({ id: d.id, data: d.data() }))));
  }
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ project: PROJECT, leads: leads.size, entries: rows }, null, 2)); return; }
  console.log('Project ' + PROJECT + ' · ' + leads.size + ' leads read · ' + rows.length + ' stageHistory entries with no time or no actor (read-only, nothing written)');
  rows.forEach((r) => console.log('  ' + (r.nbd || r.leadId) + '  ' + r.name + '  [' + r.where + ' #' + r.index + ']  '
    + (r.from || '?') + ' → ' + (r.to || '?') + '  missing ' + r.missing.join('+')
    + (r.at ? '  board move at ' + r.at : '') + (r.by ? '  by ' + r.by : '') + (r.drag === true ? '  (drag)' : '')));
}

module.exports = { flaggedEntries, leadRows, main };

if (require.main === module) {
  main().catch((e) => { console.error('audit-stage-history-actors failed:', e && e.message); process.exit(1); });
}

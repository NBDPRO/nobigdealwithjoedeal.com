#!/usr/bin/env node
/**
 * scripts/report-duplicate-customers.js — READ-ONLY dry-run list of customer
 * records that may be the same person (CRM-012, 2026-12-14).
 *
 * Why: Brian McGlynn (NBD-0181), Janice Blanford (same phone; CRM ID not in
 * sources), Tia Jackson (NBD-0230) and Tyler / Tyler Willis were reported as
 * possible duplicates.
 * Merging is Joe's call, record by record. This only LISTS candidate pairs so
 * he can decide; it never merges, edits or deletes.
 *
 * Matching is the CRM's own rule (docs/pro/js/lead-dedup.js findDuplicates,
 * the one Add Lead and the CSV import use): same phone or same address =
 * high; same name on the same street / in the same ZIP / one with no street
 * = medium. Deleted leads are skipped.
 *
 * Joe's list is given by customer ID at run time, never by name, because this
 * repo is public: --never-duplicate=<ids> leaves those customers out of every
 * pair; --do-not-contact=<ids> flags them DO NOT CONTACT in the output, as does
 * the CRM's own doNotContact / dnc flag on a lead. An ID is the lead's document
 * id or its NBD number (NBD-0123), comma-separated. The flag is a label only:
 * this script contacts no one.
 *
 * It WRITES NOTHING. There is no --apply, no --write and no write call in this
 * file (tests/crm-g1-p0-2026-12-14.test.js runs it against a recording fake). The output
 * names each pair by NBD number and name and says WHY they matched ("Same
 * phone number"); it never prints the phone, email or address itself.
 *
 *   node scripts/report-duplicate-customers.js          # NBD's leads
 *   node scripts/report-duplicate-customers.js --json   # same, as JSON
 *   node scripts/report-duplicate-customers.js --never-duplicate=NBD-0123 --do-not-contact=NBD-0456
 *
 * Env: Application Default Credentials (gcloud auth application-default login)
 * with read access to Firestore; NBD_PROJECT overrides the project id,
 * NBD_OWNER_UID the company id.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

/** The CRM's LeadDedup, loaded from the page file (no copy of its rules). */
function loadLeadDedup() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'lead-dedup.js'), 'utf8');
  const win = {};
  const ctx = { window: win, console, document: undefined };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'lead-dedup.js' });
  if (!win.LeadDedup || typeof win.LeadDedup.findDuplicates !== 'function') throw new Error('lead-dedup.js did not load');
  return win.LeadDedup;
}

function nameOf(l) {
  return ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || String(l.name || '').trim() || '(no name)';
}

/** PURE. The IDs after --<flag>= (comma-separated, any number of times), trimmed. */
function idsFromArgv(argv, flag) {
  const pre = '--' + flag + '=';
  return (argv || []).filter((a) => String(a).startsWith(pre))
    .reduce((out, a) => out.concat(String(a).slice(pre.length).split(',')), [])
    .map((x) => x.trim()).filter(Boolean);
}

/** True when the lead's document id or NBD number is in the list (case-insensitive). */
function isListed(l, ids) {
  if (!l || !ids || !ids.length) return false;
  const mine = [l.id, l.customerId].filter(Boolean).map((x) => String(x).toLowerCase());
  return ids.some((id) => mine.includes(String(id).toLowerCase()));
}

const flagOn = (v) => v === true || v === 'true' || v === 1 || v === 'yes';
/** Do-not-contact: on the run's list, or flagged in the CRM itself. */
function isDoNotContact(l, ids) {
  return isListed(l, ids) || !!(l && (flagOn(l.doNotContact) || flagOn(l.dnc)));
}

/**
 * PURE (given findDuplicates). Each unordered pair of live leads that match,
 * once: { a: {leadId, nbd, name, stage}, b: {...}, confidence, reason }.
 * High-confidence pairs first.
 */
function duplicatePairs(leads, findDuplicates, opts) {
  const never = (opts && opts.neverDuplicate) || [];
  const dncIds = (opts && opts.doNotContact) || [];
  const live = (leads || []).filter((l) => l && l.id && !l.deleted);
  const out = [];
  const seen = new Set();
  const card = (l) => Object.assign({ leadId: l.id, nbd: l.customerId || '', name: nameOf(l), stage: l.stage || '' },
    isDoNotContact(l, dncIds) ? { doNotContact: true } : {});
  live.forEach((l, i) => {
    if (isListed(l, never)) return;
    const others = live.slice(i + 1).filter((o) => !isListed(o, never));
    (findDuplicates(l, others) || []).forEach((m) => {
      if (!m || !m.lead || !m.lead.id) return;
      const key = [l.id, m.lead.id].sort().join('|');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ a: card(l), b: card(m.lead), confidence: m.confidence, reason: m.reason });
    });
  });
  out.sort((x, y) => (x.confidence === 'high' ? 0 : 1) - (y.confidence === 'high' ? 0 : 1));
  return out;
}

async function main() {
  const { initAdmin, getFirestore } = require('./_admin');
  initAdmin({ projectId: PROJECT });
  const db = getFirestore();
  const [byCompany, byOwner] = await Promise.all([
    db.collection('leads').where('companyId', '==', NBD).get(),
    db.collection('leads').where('userId', '==', NBD).get(),
  ]);
  const byId = new Map();
  byCompany.docs.concat(byOwner.docs).forEach((d) => byId.set(d.id, Object.assign({ id: d.id }, d.data())));
  const all = Array.from(byId.values());
  const opts = { neverDuplicate: idsFromArgv(process.argv, 'never-duplicate'), doNotContact: idsFromArgv(process.argv, 'do-not-contact') };
  const pairs = duplicatePairs(all, loadLeadDedup().findDuplicates, opts);
  const dnc = all.filter((l) => l && l.id && !l.deleted && isDoNotContact(l, opts.doNotContact))
    .map((l) => ({ leadId: l.id, nbd: l.customerId || '', name: nameOf(l) }));
  if (process.argv.includes('--json')) { console.log(JSON.stringify({ project: PROJECT, leads: byId.size, pairs, doNotContact: dnc, notes: NOTES }, null, 2)); return; }
  console.log('Project ' + PROJECT + ' · ' + byId.size + ' leads read · ' + pairs.length + ' possible duplicate pairs (read-only dry run, nothing merged or written)');
  NOTES.forEach((n) => console.log('Note: ' + n));
  const who = (c) => (c.nbd || c.leadId) + ' ' + c.name + (c.stage ? ' [' + c.stage + ']' : '') + (c.doNotContact ? ' [DO NOT CONTACT]' : '');
  pairs.forEach((p) => console.log('  ' + p.confidence.toUpperCase() + '  ' + who(p.a) + '  ↔  ' + who(p.b) + '  (' + p.reason + ')'));
  dnc.forEach((c) => console.log('  DO NOT CONTACT  ' + (c.nbd || c.leadId) + ' ' + c.name + '  (no contact action)'));
}

const NOTES = [
  'Customers given with --never-duplicate are not duplicates: never reported here.',
  'Customers given with --do-not-contact, or flagged do-not-contact in the CRM, are flagged DO NOT CONTACT below, no contact action.',
];

module.exports = { duplicatePairs, loadLeadDedup, nameOf, idsFromArgv, isListed, isDoNotContact, NOTES, main };

if (require.main === module) {
  main().catch((e) => { console.error('report-duplicate-customers failed:', e && e.message); process.exit(1); });
}

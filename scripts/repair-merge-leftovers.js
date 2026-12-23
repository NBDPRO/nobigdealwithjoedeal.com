#!/usr/bin/env node
/**
 * scripts/repair-merge-leftovers.js — finish a customer merge: move the rows the OTHER rep made
 * (Joe, 2026-12-20, round 7b: "Move everything that rep created, same owner proof").
 *
 * WHY. mergeCustomers (functions/customer-merge.js) moves the duplicate's rows to the kept customer. A row a
 * teammate wrote under his own uid with no company stamp (an older dashboard quick-upload photo, a call or
 * text tap, a timeline note, an estimate, a retired task, a text or email in sms_log / email_log) used to stay behind on the
 * trashed duplicate, and a photo's row and file went with it when the duplicate left Trash. New merges move
 * them (functions/customer-merge-leftovers.js). This script does the same for merges already made, and for any
 * row a failure or an unreadable users record left behind (the merge's answer and its trail row say so).
 *
 * WHAT IT DOES. Reads every customer_merges row of one company (the server's own record of a merge: the admin
 * SDK is the only writer, so a lead that merely says `mergedInto` is never believed), oldest first, and for each
 * keeper/duplicate pair finds the rows that still name the duplicate in photos, communications, notes, tasks,
 * estimates, sms_log and email_log. A row moves only when it names no other company AND its creator uid is somebody in the
 * kept customer's company (path-owner.js uidProvenInTenant). Everything else stays and is counted, including
 * job_events markers (they carry no owner). It writes leadId, mergedFromLeadId and (for a copied job) jobId,
 * nothing else: no companyId or userId, no Storage object.
 *
 * SAFETY. DRY RUN by default: it prints what it would move and writes nothing. --apply needs --yes. --company is
 * required (no default). Idempotent: a moved row no longer names the duplicate. Output is lead ids and counts
 * only (no names, phones, emails or addresses), so it can be pasted into a chat or a ticket. At most 20,000 merges
 * per run (read 500 at a time); at most 2,000 rows per collection per pair, then the rows of the kept owner, the company
 * id and the duplicate's owner are asked for by name (a capped pair is reported: the rest needs a manual look). A pair
 * whose duplicate was restored from Trash (it is live again) or merged into another customer is reported and not touched.
 *
 *   gcloud auth application-default login
 *   node scripts/repair-merge-leftovers.js --company <companyId>                 # dry run
 *   node scripts/repair-merge-leftovers.js --company <companyId> --apply --yes   # Joe's OK first
 */
'use strict';

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';

const LEFT = require('../functions/customer-merge-leftovers');

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; }

const pairs = (o) => Object.keys(o || {}).map((k) => k + ' ' + o[k]).join(', ');

function pairLine(p, apply) {
  const head = p.keepId + ' <- ' + p.dupId + ': ';
  if (!p.leftovers) return head + p.status;
  const l = p.leftovers;
  const parts = [];
  if (Object.keys(l.repointed).length) parts.push((apply ? 'moved ' : 'would move ') + pairs(l.repointed));
  else parts.push('nothing to move');
  if (Object.keys(l.left).length) parts.push('left (nothing proves them) ' + pairs(l.left));
  if (l.unreadable) parts.push('left (a users record could not be read; run again) ' + pairs(l.unreadable));
  if (l.failed) parts.push('NOT written (run again) ' + pairs(l.failed));
  if (l.capped) parts.push('more than 2,000 rows name the duplicate in ' + l.capped.join(', ') + ': past the first 2,000 only the kept owner\'s, the company\'s and the duplicate owner\'s rows were looked up; anything else needs a manual look (running again reads the same 2,000)');
  if (l.unscanned) parts.push('could not be read: ' + l.unscanned.join(', '));
  return head + parts.join(' · ');
}

async function run(argv, deps) {
  argv = argv || [];
  const companyId = arg(argv, '--company');
  if (!companyId || companyId.startsWith('--')) throw new Error('--company <companyId> is required (this script never defaults to a company).');
  const apply = argv.includes('--apply');
  if (apply && !argv.includes('--yes')) throw new Error('--apply writes to production: add --yes (and get Joe\'s OK for that run first).');
  let db = deps && deps.db;
  if (!db) {
    const { initAdmin, getFirestore } = require('./_admin');
    initAdmin({ projectId: PROJECT });
    db = getFirestore();
  }
  const res = await LEFT.repairCompany(db, { companyId, apply });
  const out = [];
  out.push('Merge leftovers · ' + (apply ? 'APPLIED' : 'DRY RUN, nothing is written') + ' · project ' + PROJECT + ' · company ' + companyId);
  out.push(res.pairs.length + ' merge' + (res.pairs.length === 1 ? '' : 's') + ' on the trail');
  res.pairs.forEach((p) => out.push(pairLine(p, apply)));
  res.notes.forEach((n) => out.push('note: ' + n));
  const total = res.pairs.reduce((n, p) => n + (p.leftovers ? Object.keys(p.leftovers.repointed).reduce((a, k) => a + p.leftovers.repointed[k], 0) : 0), 0);
  out.push(total ? ((apply ? 'moved ' : 'would move ') + total + ' row' + (total === 1 ? '' : 's')) : 'nothing to move');
  if (!apply && total) out.push('Run again with --apply --yes to move them.');
  return out.join('\n');
}

if (require.main === module) {
  run(process.argv.slice(2)).then((s) => { console.log(s); }).catch((e) => { console.error(e.message || e); process.exit(1); });
}

module.exports = { run, pairLine };

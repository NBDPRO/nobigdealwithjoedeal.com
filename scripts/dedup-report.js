#!/usr/bin/env node
/**
 * scripts/dedup-report.js — READ-ONLY duplicate-customer report by CRM ID
 * (Joe, 2026-12-15: "First give me a dry-run duplicate report by CRM ID.
 * Don't merge anything without my OK.").
 *
 * Reads one company's customers and groups the likely duplicates with the
 * SAME rule every path now uses (functions/customer-match-logic.js
 * groupDuplicates). Prints lead IDs, customer numbers, reason codes, source,
 * stage and created date only: no names, phones, emails or addresses, so the
 * output can be pasted into a chat or a ticket. Writes nothing, ever; there is
 * no --apply. Merging is done one group at a time in Find duplicates.
 *
 *   gcloud auth application-default login
 *   node scripts/dedup-report.js                       # NBD's own company
 *   node scripts/dedup-report.js --company <companyId>
 *   node scripts/dedup-report.js --json > report.json
 *   node scripts/dedup-report.js --possible            # include "maybe" groups
 *
 * Reason codes: email, phone (a real number, incl. alternate numbers),
 * proxy-phone (a Thumbtack relay number), street (same house number and
 * street), street-near (same number, street spelled a little differently),
 * first-name, last-name, last-initial, zip.
 */
'use strict';

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
// NBD's tenant key (the solo owner's uid; it is the companyId of NBD's customers).
const NBD_COMPANY = '1phDvAVXHSg82wDLegAbQFq14Ci1';

const M = require('../functions/customer-match-logic');
const CM = require('../functions/customer-match');

function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; }
function ymd(v) {
  if (v == null) return '';
  const ms = typeof v.toDate === 'function' ? v.toDate().getTime()
    : typeof v.seconds === 'number' ? v.seconds * 1000
    : typeof v._seconds === 'number' ? v._seconds * 1000 : new Date(v).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
}

/** The report rows for a list of leads. Pure (tests feed it synthetic leads). */
function buildReport(leads, opts) {
  const o = opts || {};
  const byId = new Map((leads || []).map((l) => [String(l.id), l]));
  const groups = M.groupDuplicates(leads).filter((g) => o.possible || g.level === 'strong');
  return groups.map((g, i) => ({
    group: i + 1,
    level: g.level,
    reasons: g.reasons,
    // The oldest record is listed first; it is a suggestion for "Keep this one", not a decision.
    suggestedKeep: g.ids[0],
    records: g.ids.map((id) => {
      const l = byId.get(id) || {};
      return { leadId: id, customerId: l.customerId || '', source: String(l.source || ''), stage: String(l.stage || ''), created: ymd(l.createdAt) };
    }),
  }));
}

function formatText(rows, meta) {
  const out = [];
  out.push('Duplicate customer report · READ-ONLY, nothing is written · project ' + meta.project + ' · company ' + meta.companyId);
  out.push(meta.total + ' live customers checked · ' + rows.length + ' group' + (rows.length === 1 ? '' : 's') + (meta.possible ? ' (strong and possible)' : ' (strong matches only; add --possible for maybes)'));
  rows.forEach((g) => {
    out.push('');
    out.push('Group ' + g.group + ' · ' + g.level + ' · ' + g.reasons.join(', ') + ' · suggested keep ' + g.suggestedKeep);
    g.records.forEach((r) => out.push('  ' + r.leadId + '  ' + (r.customerId || '(no customer #)') + '  ' + (r.source || '-') + '  ' + (r.stage || '-') + '  ' + (r.created || '-')));
  });
  return out.join('\n');
}

async function run(argv, deps) {
  argv = argv || [];
  if (argv.includes('--apply') || argv.includes('--write')) {
    throw new Error('This report never writes. Merge one group at a time in Find duplicates.');
  }
  const companyId = arg(argv, '--company') || NBD_COMPANY;
  let db = deps && deps.db;
  if (!db) {
    const { initAdmin, getFirestore } = require('./_admin');
    initAdmin({ projectId: PROJECT });
    db = getFirestore();
  }
  const leads = (deps && deps.leads) || await CM.loadTenantLeads(db, companyId);
  const live = leads.filter((l) => l && l.deleted !== true && !l.mergedInto);
  const possible = argv.includes('--possible');
  const rows = buildReport(live, { possible });
  const meta = { project: PROJECT, companyId, total: live.length, possible };
  return argv.includes('--json') ? JSON.stringify({ meta, groups: rows }, null, 2) : formatText(rows, meta);
}

if (require.main === module) {
  run(process.argv.slice(2)).then((s) => { console.log(s); }).catch((e) => { console.error(e.message || e); process.exit(1); });
}

module.exports = { run, buildReport, formatText };

#!/usr/bin/env node
/**
 * scripts/link-waiting-calls.js — one-off for calls that came in before their
 * customer was in NBD Pro (2026-12-26).
 *
 * onLeadNumberWrite links a customer's waiting calls when the number is put on
 * the customer. It does not look back, so calls whose customer was added before
 * it shipped still say "No customer on file". This runs the same function
 * (functions/call-center.js linkWaitingCalls, same guards) once for every live
 * customer of NBD's. Idempotent: a second run finds nothing waiting.
 *
 * What --apply writes, per linked call: the customer on the call, the call on the
 * customer's timeline, a follow-up task only for a promise from the last 14 days
 * that is still open, and "last contacted" on the customer when the call is newer.
 * Never deletes; never moves a call that is on a customer.
 *
 * Prints counts only, never a name or a number.
 *
 * DRY RUN by default. --apply writes (production: only with Joe's OK, per run).
 *   node scripts/link-waiting-calls.js [--project nobigdeal-pro]
 *   node scripts/link-waiting-calls.js --apply
 */
'use strict';

function parseArgs(argv) {
  const a = { apply: false, project: 'nobigdeal-pro' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') a.apply = true;
    else if (argv[i] === '--project') a.project = argv[++i];
    else throw new Error('unknown argument: ' + argv[i]);
  }
  if (!/^[a-z0-9-]{4,40}$/.test(a.project || '')) throw new Error('bad --project');
  return a;
}

async function run({ db, args, nowMs = Date.now(), log = console.log }) {
  const CC = require('../functions/call-center');
  const L = require('../functions/call-center-logic');
  const leads = (await CC.ownerLeads(db)).filter((l) => l.deleted !== true);
  const counts = { customers: leads.length, withCalls: 0, calls: 0, held: {}, failures: 0 };
  for (const lead of leads) {
    try {
      const r = await CC.linkWaitingCalls({ db, leadId: lead.id, lead, numbers: L.leadNumbers(lead), nowMs, live: args.apply, leads });
      if (r.linked) { counts.withCalls++; counts.calls += r.linked; }
      for (const k of Object.keys(r.held)) counts.held[k] = (counts.held[k] || 0) + r.held[k];
    } catch (e) { counts.failures++; log('failed for one customer: ' + (e && e.message)); }
  }
  log(JSON.stringify(counts));
  if (!args.apply) log('DRY RUN: nothing written. Add --apply to write (production: only with Joe\'s OK).');
  return { counts };
}

module.exports = { parseArgs, run };

if (require.main === module) {
  (async () => {
    let args;
    try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
    const { initAdmin, getFirestore } = require('./_admin');
    initAdmin({ projectId: args.project });
    const r = await run({ db: getFirestore(), args });
    process.exit(r.counts.failures ? 1 : 0);
  })().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

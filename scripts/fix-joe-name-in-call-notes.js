#!/usr/bin/env node
/**
 * scripts/fix-joe-name-in-call-notes.js — J-043 (2026-12-20).
 *
 * NBD's call and text notes prompts called the owner "Jo" until 2026-12-20, so
 * the AI wrote "Jo called…", "Annie called Jo back" into every stored summary.
 * His name is Joe, never Jo. The prompts are fixed (call-center-logic.js,
 * text-inbox-logic.js, visit-capture-logic.js); this one-off rewrites the
 * stored AI text on NBD's own docs so old cards read right too.
 *
 * What it touches, only on docs whose userId is the NBD owner:
 *   phone_calls/{id}        summary, promises[].text, nextStep.why
 *   phone_text_days/{id}    summary, promises[].text
 * Only the whole word "Jo" (case-sensitive, so "jo" keys and names like
 * "Jordan" or "Joanne" are untouched) becomes "Joe". Nothing else changes.
 * Each write is conditional on the updateTime the page read, so a doc that
 * moved on since is skipped. Never deletes. Idempotent.
 *
 * Tenant feeds never named Jo ("the contractor"), so they are not read.
 *
 * DRY RUN by default. --apply writes (production: only with Joe's OK, per run).
 *   node scripts/fix-joe-name-in-call-notes.js [--project nobigdeal-pro]
 *   node scripts/fix-joe-name-in-call-notes.js --apply
 */
'use strict';

const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const COLLECTIONS = ['phone_calls', 'phone_text_days'];
const JO_RE = /\bJo\b(?!-)/g;

/** "Annie called Jo back" → "Annie called Joe back". Non-strings pass through. */
function fixName(s) {
  return typeof s === 'string' ? s.replace(JO_RE, 'Joe') : s;
}

/** The patch for one doc's data, or null when nothing reads "Jo". Pure. */
function patchFor(d) {
  const data = d && typeof d === 'object' ? d : {};
  const patch = {};
  if (typeof data.summary === 'string' && fixName(data.summary) !== data.summary) patch.summary = fixName(data.summary);
  if (Array.isArray(data.promises)) {
    const next = data.promises.map((p) => (p && typeof p === 'object' && typeof p.text === 'string' ? Object.assign({}, p, { text: fixName(p.text) }) : p));
    if (JSON.stringify(next) !== JSON.stringify(data.promises)) patch.promises = next;
  }
  if (data.nextStep && typeof data.nextStep === 'object' && typeof data.nextStep.why === 'string' && fixName(data.nextStep.why) !== data.nextStep.why) {
    patch.nextStep = Object.assign({}, data.nextStep, { why: fixName(data.nextStep.why) });
  }
  return Object.keys(patch).length ? patch : null;
}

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

async function run({ db, args, log = console.log }) {
  const counts = { read: 0, toFix: 0, written: 0, skipped: 0, failures: 0 };
  for (const col of COLLECTIONS) {
    const snap = await db.collection(col).where('userId', '==', OWNER).get();
    for (const doc of snap.docs) {
      counts.read++;
      const patch = patchFor(doc.data());
      if (!patch) continue;
      counts.toFix++;
      if (!args.apply) continue;
      if (!doc.updateTime) { counts.skipped++; continue; }
      try {
        await doc.ref.update(patch, { lastUpdateTime: doc.updateTime });
        counts.written++;
      } catch (e) {
        if (/FAILED_PRECONDITION|precondition/i.test(String(e && (e.code || e.message)))) counts.skipped++;
        else { counts.failures++; log('failed ' + col + '/' + doc.id + ': ' + (e && e.message)); }
      }
    }
  }
  log(JSON.stringify(counts));
  if (!args.apply) log('DRY RUN: nothing written. Add --apply to write (production: only with Joe\'s OK).');
  return { counts };
}

module.exports = { fixName, patchFor, parseArgs, run, OWNER, COLLECTIONS };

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

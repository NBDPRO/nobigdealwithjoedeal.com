/**
 * scripts/clause-set-flag-off.js — turn the contract clause set (docClauseSetV1)
 * back OFF for one account, per the Sprint 1 plan (Dec 10 2026): keep it off
 * until LegalShield Review 1 returns.
 *
 * Why: docClauseSetV1 was switched ON for Joe's account only on 2026-11-19
 * (documentation/projects/NEXT_SESSION-2026-11-18-template-liability.md,
 * "Flags as of the end of 2026-11-19"). The Sprint 1 plan and
 * documentation/projects/CONTRACT-DEFAULTS-8PCT-MEDIATION-2026-12-11.md say it
 * stays off until the attorney's Review 1 comes back. Nothing since has turned
 * it off. With it off, every contract, proposal and e-sign PDF renders exactly
 * as before the clause set (the golden hashes in
 * tests/fixtures/clause-set-v1-golden.json prove that).
 *
 * What changes for Joe's account when it is OFF:
 *   - contracts, the e-sign PDF and the deal page print the legacy wording
 *     (8% simple interest + mediation first, the Dec 11 defaults) instead of the
 *     attorney-packet clause set;
 *   - the five phase 5 forms (Property Condition & Access, Decking
 *     Authorization, Emergency Services Request, Final Walkthrough, Ohio
 *     Insurance Acknowledgment) leave the Create Document picker;
 *   - paper-upload certification (attestWetSigned) and the co-owner signer go
 *     back to the old flow.
 * What does NOT change: docEvidenceFoundation (consent tick, evidence, and the
 * server's unresolved-number gate, which runs under either flag), the attic
 * acknowledgment flag, the sign-link panel, every other account, and the
 * uploaded PDF contract templates.
 *
 * ⚠ --write WRITES TO PROD FIRESTORE. Joe runs it, or Claude only on Joe's OK
 * for that one run (CLAUDE.md rule f). Default is a read-only dry run.
 * Same result by hand: Firebase console → Firestore → feature_flags/<uid> →
 * set docClauseSetV1 to false. Rollback: set it back to true.
 *
 * Auth: GOOGLE_APPLICATION_CREDENTIALS (same as the other admin scripts).
 *
 *   node scripts/clause-set-flag-off.js                 (dry run, NBD's account)
 *   node scripts/clause-set-flag-off.js --uid=<uid>     (dry run, another account)
 *   node scripts/clause-set-flag-off.js --write         (applies)
 */
'use strict';

const FLAG = 'docClauseSetV1';
const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
// Read alongside, for the printout only. Never written here.
const RELATED = ['docEvidenceFoundation', 'docAtticAckV1', 'docSignPanelV1', 'docCardFeeV1'];

function parseArgs(argv) {
  const uidArg = argv.find((a) => a.startsWith('--uid='));
  const uid = uidArg ? uidArg.slice('--uid='.length).trim() : NBD;
  if (!uid || uid.includes('/') || uid === '_default') {
    throw new Error('--uid must be one account uid (not _default, no slashes)');
  }
  return { uid, write: argv.includes('--write') };
}

/** What to do, from the current flag doc. Pure, so the dry run is testable. */
function planFor(doc) {
  const d = doc || {};
  const current = Object.prototype.hasOwnProperty.call(d, FLAG) ? d[FLAG] : undefined;
  // Only boolean true is ON (doc-evidence.js flagOn); anything else already reads off.
  return { current, isOn: current === true, change: current === true ? { [FLAG]: false } : null };
}

async function run({ db, uid, write, log }) {
  const ref = db.doc('feature_flags/' + uid);
  const snap = await ref.get();
  const doc = snap.exists ? (snap.data() || {}) : null;
  const plan = planFor(doc);
  log('feature_flags/' + uid + (doc ? '' : ' (no doc)'));
  log('  ' + FLAG + ': ' + JSON.stringify(plan.current) + (plan.isOn ? '  (ON)' : '  (already off)'));
  for (const f of RELATED) log('  ' + f + ': ' + JSON.stringify(doc ? doc[f] : undefined) + '  (left as is)');
  // The per-account doc wins over _default (doc-evidence.js flagOn merges
  // _default first), so writing false here turns it off for this account even
  // when _default says true. Printed so a platform-wide ON is never missed.
  const dflt = await db.doc('feature_flags/_default').get();
  const dfltVal = dflt.exists ? (dflt.data() || {})[FLAG] : undefined;
  log('  feature_flags/_default.' + FLAG + ': ' + JSON.stringify(dfltVal) + (dfltVal === true ? '  (ON for every account without its own value: not changed here)' : ''));
  if (!plan.change) { log('Nothing to change.'); return { wrote: false, plan }; }
  if (!write) { log('DRY RUN: would set ' + FLAG + ' to false. Re-run with --write to apply.'); return { wrote: false, plan }; }
  await ref.set(plan.change, { merge: true });
  const after = await ref.get();
  const now = after.exists ? (after.data() || {})[FLAG] : undefined;
  log('Wrote ' + FLAG + ' = false. Read back: ' + JSON.stringify(now));
  return { wrote: true, plan, readBack: now };
}

if (require.main === module) {
  (async () => {
    const args = parseArgs(process.argv.slice(2));
    const { initAdmin, getFirestore } = require('./_admin');
    initAdmin();
    await run({ db: getFirestore(), uid: args.uid, write: args.write, log: (m) => console.log(m) });
  })().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = { FLAG, parseArgs, planFor, run };

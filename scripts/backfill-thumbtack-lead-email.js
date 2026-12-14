/**
 * scripts/backfill-thumbtack-lead-email.js
 *
 * ONE-TIME BACKFILL (J-021, 2026-12-14) — fills a BLANK `email` on CRM leads
 * that came from Thumbtack, from the raw delivery the webhook kept.
 *
 * Background
 * ──────────
 * thumbtackWebhook stores every delivery verbatim (thumbtack_leads/{id}.raw).
 * Its email mapping read five paths only, so a delivery that carried the
 * customer's email somewhere else reached the CRM card with Email blank, and
 * Edit Info showed nothing (NBD-9417 live test). normalizeLead now finds it
 * (functions/integrations/thumbtack-logic.js findEmail); this re-reads the
 * kept raw payloads through that same function for the leads already made.
 *
 * SAFETY
 *   • Dry-run by default: prints what WOULD change, writes nothing.
 *   • --apply requires --yes as well.
 *   • Fills a gap only: a lead that already has an email is skipped, whoever
 *     typed it. Never overwrites, never deletes.
 *   • Prints lead ids only, never the address itself (this output gets pasted).
 *   • Stamps emailSource:'thumbtack-backfill' so a filled value stays
 *     distinguishable from one a person typed.
 *
 * SETUP (admin-script-runner pattern — prod nobigdeal-pro via ADC).
 *   export GOOGLE_APPLICATION_CREDENTIALS=~/.nbd/nobigdeal-pro-sa.json
 *   export NBD_PROJECT=nobigdeal-pro               # optional override
 *
 * RUN
 *   node scripts/backfill-thumbtack-lead-email.js               # dry-run
 *   node scripts/backfill-thumbtack-lead-email.js --apply --yes # write (owner's OK first)
 */

const { initAdmin, getFirestore } = require('./_admin');
const { assertNotCompleted, recordCompletion } = require('./_migration-guard');
const T = require('../functions/integrations/thumbtack-logic');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const YES = args.includes('--yes');
const FORCE = args.includes('--force');
const MIGRATION = 'backfill-thumbtack-lead-email';
const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const PAGE = 300;

async function main() {
  if (APPLY && !YES) {
    console.error('Refusing to --apply without --yes. Re-run with: --apply --yes');
    process.exit(2);
  }
  initAdmin({ projectId: PROJECT });
  const db = getFirestore();
  await assertNotCompleted(MIGRATION, { apply: APPLY, force: FORCE });

  console.log('Backfill the blank lead email from kept Thumbtack deliveries');
  console.log('  project : ' + PROJECT);
  console.log('  mode    : ' + (APPLY ? 'APPLY (writing)' : 'DRY-RUN (no changes)') + '\n');

  let scanned = 0, alreadyOk = 0, noRaw = 0, noEmail = 0, toFix = 0, written = 0, failures = 0;
  let last = null;
  while (true) {
    let q = db.collection('leads').where('publicLeadCollection', '==', 'thumbtack_leads').orderBy('__name__').limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const doc of snap.docs) {
      scanned++;
      const lead = doc.data() || {};
      // Fill a gap only: a lead that already has an email is left alone.
      if (String(lead.email || '').trim()) { alreadyOk++; continue; }
      const ids = [lead.publicLeadId].concat(Array.isArray(lead.externalLeadIds) ? lead.externalLeadIds : [])
        .map((x) => String(x || '')).filter(Boolean);
      let email = '';
      let sawRaw = false;
      for (const id of ids) {
        const src = await db.collection('thumbtack_leads').doc(id).get();
        const raw = src.exists ? (src.data() || {}).raw : null;
        if (!raw) continue;
        sawRaw = true;
        email = T.normalizeLead(raw).email;
        if (email) break;
      }
      if (!sawRaw) { noRaw++; continue; }
      if (!email) { noEmail++; continue; }
      toFix++;
      if (!APPLY) { console.log('  would fill the email on ' + doc.id); continue; }
      try {
        await doc.ref.set({ email, emailSource: 'thumbtack-backfill' }, { merge: true });
        written++;
      } catch (e) {
        failures++;
        console.warn('! write failed for ' + doc.id + ' — ' + e.message);
      }
    }
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < PAGE) break;
  }

  console.log('\n  scanned              : ' + scanned);
  console.log('  already has an email : ' + alreadyOk);
  console.log('  no kept delivery     : ' + noRaw);
  console.log('  delivery has no email: ' + noEmail);
  console.log('  to fill              : ' + toFix);
  if (APPLY) {
    console.log('  written              : ' + written);
    if (failures) console.log('  FAILED               : ' + failures);
  }
  if (APPLY && !failures) await recordCompletion(MIGRATION, { scanned, filled: written });
}

main().catch((e) => { console.error(e); process.exit(1); });

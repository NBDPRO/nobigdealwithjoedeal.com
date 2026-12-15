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
 * PRICE (Joe, 2026-12-14): "Every backfilled lead must pull its price (my
 * quote or bid amount). Flag any lead where no price is found instead of
 * leaving it blank." Every Thumbtack lead gets one line by CRM ID with its
 * price (the lead's job value, else its primary or newest priced estimate,
 * Quick Quotes included) or NO PRICE FOUND. --apply fills a BLANK job value
 * from that estimate price and stamps jobValueSource:'thumbtack-backfill'.
 * What Thumbtack charged for the lead is shown as the lead cost and is never
 * used as the price (scripts/_thumbtack-backfill-price.js).
 *
 * The output holds prices. Never commit it, paste it in a PR, or put it in
 * the shared AI folder: send it to Joe directly, by CRM ID.
 *
 * SAFETY
 *   • Dry-run by default: prints what WOULD change, writes nothing.
 *   • --apply requires --yes as well.
 *   • Fills a gap only: a lead that already has an email is skipped, whoever
 *     typed it. Never overwrites, never deletes.
 *   • Prints lead ids and prices only, never a name, phone or address.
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
const Price = require('./_thumbtack-backfill-price');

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

  console.log('Backfill the blank lead email and price from kept Thumbtack deliveries');
  console.log('  project : ' + PROJECT);
  console.log('  mode    : ' + (APPLY ? 'APPLY (writing)' : 'DRY-RUN (no changes)') + '\n');

  let scanned = 0, alreadyOk = 0, noRaw = 0, noEmail = 0, toFix = 0, written = 0, failures = 0;
  let priced = 0, noPrice = 0, valueToFill = 0;
  const noPriceIds = [];
  let last = null;
  while (true) {
    let q = db.collection('leads').where('publicLeadCollection', '==', 'thumbtack_leads').orderBy('__name__').limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const doc of snap.docs) {
      scanned++;
      const lead = doc.data() || {};
      const hasEmail = !!String(lead.email || '').trim();
      const ids = [lead.publicLeadId].concat(Array.isArray(lead.externalLeadIds) ? lead.externalLeadIds : [])
        .map((x) => String(x || '')).filter(Boolean);
      let email = '';
      let leadCost = '';
      let sawRaw = false;
      for (const id of ids) {
        const src = await db.collection('thumbtack_leads').doc(id).get();
        const raw = src.exists ? (src.data() || {}).raw : null;
        if (!raw) continue;
        sawRaw = true;
        const norm = T.normalizeLead(raw);
        if (!leadCost && norm.leadPrice) leadCost = String(norm.leadPrice);
        if (!email && norm.email) email = norm.email;
      }

      // Joe's price: the lead's job value, else its estimates (Quick Quotes too).
      const estSnap = await db.collection('estimates').where('leadId', '==', doc.id).limit(50).get();
      const estimates = estSnap.docs.map((d) => {
        const e = d.data() || {};
        const c = e.createdAt;
        const ms = c && typeof c.toMillis === 'function' ? c.toMillis() : Number(e.createdAtMs || c) || 0;
        return { id: d.id, grandTotal: e.grandTotal, total: e.total, quickQuote: e.quickQuote, createdAtMs: ms };
      });
      const price = Price.pickPrice(lead, estimates);
      if (price.cents) priced++; else { noPrice++; noPriceIds.push(doc.id); }

      // Fill gaps only: an email or job value that is already there is left alone.
      const upd = {};
      let emailNote = 'has one';
      if (!hasEmail) {
        if (!sawRaw) { noRaw++; emailNote = 'no kept delivery'; }
        else if (!email) { noEmail++; emailNote = 'none in delivery'; }
        else { toFix++; emailNote = 'would fill'; upd.email = email; upd.emailSource = 'thumbtack-backfill'; }
      } else alreadyOk++;
      if (price.source === 'estimate') {
        valueToFill++;
        upd.jobValue = price.cents / 100;
        upd.jobValueSource = 'thumbtack-backfill';
      }

      console.log('  ' + Price.reportLine(doc.id, price, { email: emailNote, leadCost }));
      if (!APPLY || !Object.keys(upd).length) continue;
      try {
        await doc.ref.set(upd, { merge: true });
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
  console.log('  email to fill        : ' + toFix);
  console.log('  priced               : ' + priced);
  console.log('  job value to fill    : ' + valueToFill);
  console.log('  NO PRICE FOUND       : ' + noPrice + (noPriceIds.length ? '  (' + noPriceIds.join(', ') + ')' : ''));
  if (APPLY) {
    console.log('  leads written        : ' + written);
    if (failures) console.log('  FAILED               : ' + failures);
  }
  if (APPLY && !failures) await recordCompletion(MIGRATION, { scanned, written, noPrice });
}

main().catch((e) => { console.error(e); process.exit(1); });

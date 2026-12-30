/**
 * scripts/backfill-photo-numbers.js
 *
 * Gives the photos already on every customer their permanent numbers (J-128 C7, 2026-12-30), before the photoNumbers
 * switch is turned on. The same code as the live trigger (functions/photo-numbers.js sync), so a customer done here and
 * one done by the trigger come out the same.
 *
 * Internal numbers follow the upload time, oldest first, for each job on its own. Photos shared today get shared numbers
 * 1, 2, 3 in that same order, and "Set the order" in the Photos tab can change it until anyone outside has seen them. Nothing is written on a photo, and nothing that is shared or not shared changes.
 *
 * SAFETY
 *   • Dry-run by default: prints what WOULD change, writes nothing.
 *   • --apply requires --yes as well, and Joe's OK for that run after he has seen the dry run.
 *   • Safe to run twice: a photo that has a number keeps it.
 *   • Prints customer record ids and counts only, never a name, an address or a file name.
 *
 * SETUP (admin-script-runner pattern: prod nobigdeal-pro via ADC).
 *   export GOOGLE_APPLICATION_CREDENTIALS=~/.nbd/nobigdeal-pro-sa.json
 *   export NBD_PROJECT=nobigdeal-pro               # optional override
 *
 * RUN
 *   node scripts/backfill-photo-numbers.js                       # dry-run, every company
 *   node scripts/backfill-photo-numbers.js --company=<companyId> # one company
 *   node scripts/backfill-photo-numbers.js --lead=<leadId>       # one customer, such as the ZZ Test record
 *   node scripts/backfill-photo-numbers.js --apply --yes         # write
 */
'use strict';

const PAGE = 300;

/** io: { db, lib, apply, company, lead, log }. → counts */
async function run(io) {
  const { db, lib, apply, log } = io, n = { customers: 0, withPhotos: 0, photos: 0, toNumber: 0, toShare: 0, changed: 0, failed: 0 };
  async function one(doc) {
    const lead = doc.data() || {};
    n.customers++;
    try {
      const had = await lib.readSets(db, doc.id), out = await lib.sync({ db }, doc.id, lead, { dry: !apply }), jobs = Object.keys(out.sets);
      const was = (j, id) => ((had[j] || {}).photos || {})[id], rows = [].concat(...jobs.map((j) => Object.entries(out.sets[j].photos).map(([id, r]) => ({ r, was: was(j, id) }))));
      if (!out.photos.length && !rows.length) return;
      const fresh = rows.filter((x) => !x.was).length, share = rows.filter((x) => x.r.s && !(x.was && x.was.s)).length;
      n.withPhotos++; n.photos += out.photos.length; n.toNumber += fresh; n.toShare += share;
      if (!fresh && !out.changes.length) return;
      n.changed++;
      log(doc.id + '  ' + out.photos.length + ' photos, ' + fresh + ' get a number, ' + share + ' get a shared number' + (jobs.length > 1 ? ', on ' + jobs.length + ' jobs that each count from 1' : ''));
    } catch (e) { n.failed++; log(doc.id + '  FAILED: ' + (e && e.message)); }
  }
  if (io.lead) {
    const d = await db.doc('leads/' + io.lead).get();
    if (d.exists) await one(d); else log('No customer record ' + io.lead);
    return n;
  }
  for (let last = null; ;) {
    let q = db.collection('leads').orderBy('__name__').limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) return n;
    for (const d of snap.docs) {
      const l = d.data() || {};
      if (!io.company || (l.companyId || l.userId) === io.company) await one(d);
    }
    last = snap.docs[snap.docs.length - 1];
  }
}

async function main() {
  const args = process.argv.slice(2), arg = (k) => ((args.find((a) => a.startsWith('--' + k + '=')) || '').split('=')[1] || ''), apply = args.includes('--apply');
  if (apply && !args.includes('--yes')) { console.error('Refusing to --apply without --yes. Re-run with: --apply --yes'); process.exit(2); }
  const { initAdmin, getFirestore } = require('./_admin'), project = process.env.NBD_PROJECT || 'nobigdeal-pro';
  initAdmin({ projectId: project });
  console.log('Photo numbers for the photos already on each customer');
  console.log('  project : ' + project);
  console.log('  mode    : ' + (apply ? 'APPLY (writing)' : 'DRY-RUN (no changes)') + '\n');
  const n = await run({ db: getFirestore(), lib: require('../functions/photo-set'), apply, company: arg('company'), lead: arg('lead'), log: (s) => console.log(s) });
  console.log('\nCustomers read: ' + n.customers + ', with photos: ' + n.withPhotos + ', photos: ' + n.photos);
  console.log((apply ? 'Numbered' : 'Would number') + ': ' + n.toNumber + ' photos on ' + n.changed + ' customers, ' + n.toShare + ' with a shared number');
  if (n.failed) { console.log('Failed: ' + n.failed + '. Run it again; what is done stays as it is.'); process.exitCode = 1; }
}

module.exports = { run };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

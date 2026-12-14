/**
 * tests/data-corrections-dry-run-2026-12-14.test.js — scripts/data-corrections-2026-12-14.js
 * (section 4 of the CRM master fix list, 2026-12-14) is dry run by default,
 * refuses --apply with or without --approved, and makes no writes.
 *
 * The db is a stub: reads answer from fixtures, and every write method on it
 * (set / update / add / delete / batch / runTransaction, on the db, a
 * collection, a query or a doc) records the call. The suite fails if any is
 * recorded. Pure Node, no Firestore. Run: node tests/data-corrections-dry-run-2026-12-14.test.js
 */
'use strict';

const path = require('path');
const S = require(path.join(__dirname, '..', 'scripts', 'data-corrections-2026-12-14.js'));

let passed = 0, failed = 0;
function ok(label, cond) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label); failed++; }
}

const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const writes = [];
const reads = [];
const WRITE_METHODS = ['set', 'update', 'add', 'delete', 'create', 'batch', 'runTransaction', 'bulkWriter', 'recursiveDelete'];
function trap(obj, where) { WRITE_METHODS.forEach((m) => { obj[m] = (...a) => { writes.push(where + '.' + m); return Promise.resolve(); }; }); return obj; }

// Fixtures: one lead for NBD-0267 with an invoice and an open task; nothing else.
const FIX = {
  leads: [{ id: 'leadA', data: { customerId: 'NBD-0267', companyId: NBD, firstName: 'Test', lastName: 'Person', stage: 'final_payment', jobValue: 750, address: 'x' } },
          { id: 'leadOther', data: { customerId: 'NBD-0267', companyId: 'someone-else', stage: 'closed' } }],
  invoices: [{ id: 'inv1', data: { leadId: 'leadA', invoiceNumber: 'TEST-1', total: 750, amountPaid: 750, balanceDue: 0, status: 'paid' } }],
  estimates: [],
  tasks: [{ id: 't1', data: { leadId: 'leadA', title: 'Paid in full - not closed', done: false } }],
};
function stubQuery(name, filters) {
  const q = trap({
    where: (f, op, v) => stubQuery(name, filters.concat([[f, op, v]])),
    limit: () => q,
    orderBy: () => q,
    get: () => {
      reads.push(name);
      const docs = (FIX[name] || []).filter((d) => filters.every(([f, , v]) => d.data[f] === v))
        .map((d) => ({ id: d.id, data: () => d.data, ref: trap({}, name + '/' + d.id) }));
      return Promise.resolve({ docs, size: docs.length, empty: !docs.length });
    },
  }, name + '(query)');
  return q;
}
const db = trap({
  collection: (name) => stubQuery(name, []),
  doc: (p) => trap({ get: () => Promise.resolve({ exists: false, data: () => ({}) }) }, p),
}, 'db');

(async () => {
  console.log('\ndata corrections 2026-12-14 — dry run only');
  console.log('──────────────────────────────────────────────────');

  ok('manifest has the 22 rows of section 4, numbered 1..22', S.MANIFEST.length === 22 && S.MANIFEST.every((r, i) => r.row === i + 1));
  ok('row 13 carries its 8 records and row 22 the two duplicate candidates',
     S.MANIFEST[12].records.length === 8 && S.MANIFEST[21].records.length === 2);
  ok('row 1 (NBD-0267) proposes no stage change: JOE DECIDES',
     S.MANIFEST[0].changes.find((c) => c.field === 'stage').kind === 'decide');
  ok('every decision row (Lost vs follow-up, which duplicate) is JOE DECIDES',
     S.MANIFEST[12].changes.some((c) => c.kind === 'decide') && S.MANIFEST[21].changes.every((c) => c.kind === 'decide')
     && S.MANIFEST[7].changes.find((c) => c.field === 'duplicate').kind === 'decide');

  ok('row 1 says the stage was set by the 12/13 write-on-view, per sweep notes',
     /set by the 12\/13 write-on-view, per sweep notes/.test(S.MANIFEST[0].changes.find((c) => c.field === 'stage').current));
  ok('row 2 names the closed card "(same phone; CRM ID not in sources)", never NBD-0271',
     S.MANIFEST[1].changes.some((c) => /\(same phone; CRM ID not in sources\)/.test(c.field)) && !/NBD-0271/.test(JSON.stringify(S.MANIFEST)));
  const r9 = S.MANIFEST[8].changes;
  ok('row 9 (NBD-0223) opens with a CHECK (which invoice is void, $800 PAID 11/3, $2,500 lien) before any SET',
     r9[0].kind === 'check' && /which invoice is void/.test(r9[0].proposed) && /\$800 invoice PAID 11\/3/.test(r9[0].current)
     && /\$2,500 is the lien position per the Dec 10 log/.test(r9[0].proposed)
     && r9.findIndex((c) => c.kind === 'check') < r9.findIndex((c) => c.kind === 'set'));
  ok('note line: Morgan-McCane is not a duplicate; Hatley is do-not-contact',
     /Morgan-McCane is not a duplicate; Hatley is do-not-contact/.test(S.NOTE_LINE));

  const manifestText = JSON.stringify(S.MANIFEST);
  ok('manifest holds no phone number or email', !/@[\w-]+\.\w/.test(manifestText) && !/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/.test(manifestText));

  // 1. default (no flags) = live read path, dry run, no writes
  const out = [];
  const r = await S.run({ argv: [], db, print: (s) => out.push(s) });
  ok('default run exits 0 and says DRY RUN', r.exitCode === 0 && /DRY RUN/.test(out[0]));
  ok('default run read Firestore through the stub (leads, invoices, estimates, tasks)',
     ['leads', 'invoices', 'estimates', 'tasks'].every((c) => reads.includes(c)));
  ok('default run made NO writes (' + (writes.join(', ') || 'none') + ')', writes.length === 0);
  ok('live output shows the lead, its invoice and its open task, and skips another company\'s lead',
     out.some((l) => /leads\/leadA/.test(l)) && out.some((l) => /TEST-1/.test(l)) && out.some((l) => /Paid in full/.test(l))
     && !out.some((l) => /leadOther/.test(l)));
  ok('read-only wrapper exposes no write method',
     WRITE_METHODS.every((m) => !(m in S.readOnly(db)) && !(m in S.readOnly(db).collection('leads')) && !(m in S.readOnly(db).collection('leads').where('a', '==', 1))));

  // 2. --apply is refused, with or without --approved, before touching the db
  for (const argv of [['--apply'], ['--apply', '--approved=rows.txt'], ['--apply', '--approved', 'rows.txt'], ['--write']]) {
    const before = reads.length + writes.length;
    const o = [];
    const rr = await S.run({ argv, db, print: (s) => o.push(s) });
    ok('refuses ' + argv.join(' ') + ' (exit 1) and never touches the db',
       rr.refused === true && rr.exitCode === 1 && /REFUSED/.test(o.join('\n')) && reads.length + writes.length === before);
  }

  // 3. --offline: no db at all, the label, and the counts
  const o2 = [];
  const off = await S.run({ argv: ['--offline', '--private', path.join(__dirname, 'no-such-private-file.json')], db: null, print: (s) => o2.push(s) });
  ok('--offline needs no db and prints the offline label', off.exitCode === 0 && o2[1] === S.OFFLINE_LABEL);
  ok('--offline prints the Morgan-McCane / Hatley note line', o2.includes(S.NOTE_LINE));
  ok('--offline lists every row 1..22', [...Array(22).keys()].every((i) => o2.some((l) => l.startsWith('━━ ROW ' + (i + 1) + ' ━━'))));
  ok('--offline without the private file keeps names and surname-bearing numbers out (initials only)',
     !o2.some((l) => /PATE|Pate|Marmet/.test(l)) && o2.some((l) => /NBD-0267 · R\.P\./.test(l)));
  ok('still no writes after every mode', writes.length === 0);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

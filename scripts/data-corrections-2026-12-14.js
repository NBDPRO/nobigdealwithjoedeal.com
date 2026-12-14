#!/usr/bin/env node
/**
 * scripts/data-corrections-2026-12-14.js — DRY RUN of the 22 customer-record
 * corrections in section 4 of the CRM master fix list (2026-12-14, JFK's list
 * from the Dec 13-14 sweep). It prints, for every row, the record, the field,
 * the current value and the proposed value, so Joe can approve rows one by one.
 *
 * IT WRITES NOTHING. There is no --apply path: `--apply` is refused, with or
 * without --approved (CLAUDE.md rule f). Once Joe has approved rows, the writes
 * go in a separate, reviewed change that re-reads each current value first.
 * Every Firestore call here goes through a read-only wrapper that only knows
 * collection / doc / where / limit / get, so a write can't be reached by
 * accident either.
 *
 * Rows that are decisions (Lost vs follow-up, which duplicate to keep, a stage
 * Joe has to confirm) print "JOE DECIDES" and propose no change.
 * The stale leads and reminders in the fix list's part C are Joe's calls and
 * are not in this script.
 *
 * It creates no Stripe links (no Stripe call of any kind), sends nothing (no
 * SMS, email or document to anyone) and creates no drafts for customers. It
 * only reads, and prints to the terminal.
 *
 *   node scripts/data-corrections-2026-12-14.js                # live read (ADC), NBD's company
 *   node scripts/data-corrections-2026-12-14.js --offline      # no Firestore: current values from the fix list
 *   node scripts/data-corrections-2026-12-14.js --offline --private <file>
 *                                                              # fill names / document numbers from a local file
 *   node scripts/data-corrections-2026-12-14.js --json         # same, as JSON
 *
 * Privacy: this repo is public, so the manifest below names customers by
 * initials and NBD number only (the house style of the audit notes), and the
 * document numbers that carry a surname are placeholders. Live mode prints the
 * real names and numbers it reads, to the terminal only. `--private <file>`
 * (default .local/data-corrections-2026-12-14.private.json, gitignored) fills
 * them in offline: { "names": { "NBD-0267": "…" }, "tokens": { "inv1": "…" } }.
 * Phone numbers and emails are never read or printed.
 *
 * Env: Application Default Credentials (gcloud auth application-default login)
 * with read access to Firestore; NBD_PROJECT overrides the project id,
 * NBD_OWNER_UID the company id.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const DEFAULT_PRIVATE = path.join(__dirname, '..', '.local', 'data-corrections-2026-12-14.private.json');

const OFFLINE_LABEL = 'offline: current values are from JFK\'s fix list (Dec 13-14), not read from Firestore; ' +
  'run on Joe\'s PC with ADC for live values';

// kind: 'set'    a concrete proposal (still applied only on Joe's OK)
//       'log'    create a missing record (invoice / estimate / payment)
//       'decide' JOE DECIDES: no change proposed
//       'check'  verify only, no change
// Text in «token» is a placeholder for a value kept out of this public file.
// Printed in every run: two records that are never to be treated as rows here.
const NOTE_LINE = 'Note: Morgan-McCane is not a duplicate; Hatley is do-not-contact (no contact action for either).';

const MANIFEST = [
  { row: 1, records: [{ nbd: 'NBD-0267', who: 'R.P.' }], needsJoe: 'Yes: Joe doesn\'t remember the true stage',
    changes: [
      { field: 'stage', current: 'Final Payment (set by the 12/13 write-on-view, per sweep notes; was Estimate Sent)', kind: 'decide',
        proposed: 'Joe confirms the true stage. If paid in full and the job is done: Closed' },
      { field: 'invoices', current: '«inv1» $750 PAID 11/13', kind: 'check', proposed: 'no change (already paid)' },
      { field: 'tasks', current: '"Paid in full - not closed" open since Nov 13', kind: 'decide',
        proposed: 'close it once the stage is confirmed' },
    ] },
  { row: 2, records: [{ nbd: 'NBD-0328', who: 'J. & J.B.' }], needsJoe: 'Yes: confirm the $500 is not paid',
    changes: [
      { field: 'stage', current: 'Installing', kind: 'check', proposed: 'no change' },
      { field: 'invoice 11/3 balanceDue', current: '$0 shown ($3,500 PARTIAL, $3,000 paid)', kind: 'set', proposed: '$500' },
      { field: 'related card: closed J.B. card (same phone; CRM ID not in sources)', current: 'Closed', kind: 'check', proposed: 'keep as history only, no change' },
    ] },
  { row: 3, records: [{ nbd: 'NBD-0323', who: 'L.C.' }], needsJoe: 'Yes: was the $1,250 collected?',
    changes: [
      { field: 'stage / invoice 11/5', current: 'Final Payment; $2,250 PARTIAL, $1,000 paid, $1,250 owed', kind: 'decide',
        proposed: 'If collected: record the $1,250 payment and move to Closed. If not: keep Final Payment with $1,250 owed' },
      { field: 'tasks', current: 'stale reminders', kind: 'decide', proposed: 'clear the stale reminders (Joe picks which)' },
    ] },
  { row: 4, records: [{ nbd: 'NBD-0345', who: 'J.V.' }], needsJoe: 'Yes: actual job status',
    changes: [
      { field: 'stage', current: 'Contract Signed, 35 days', kind: 'decide',
        proposed: 'the actual progress: Installing, Install Done or Final Payment' },
      { field: 'invoice 11/8', current: '$4,400 PARTIAL, $2,200 paid, $2,200 owed', kind: 'check', proposed: 'keep $2,200 owed until paid' },
    ] },
  { row: 5, records: [{ nbd: 'NBD-0128', who: 'V.M.' }], needsJoe: 'Joe\'s OK',
    changes: [
      { field: 'jobValue', current: '$2,000 (stale)', kind: 'set', proposed: '$4,250' },
      { field: 'invoices', current: 'none shown', kind: 'log',
        proposed: 'log «inv5» $4,250, awaiting payment (card link $4,377.50)' },
      { field: 'tasks', current: 'stale reminders Nov 11 and Dec 12', kind: 'set', proposed: 'close both' },
    ] },
  { row: 6, records: [{ nbd: 'NBD-0416', who: 'C.' }], needsJoe: 'Joe\'s OK. Per notes, unverified',
    changes: [
      { field: 'invoices', current: 'none shown (stage Final Payment)', kind: 'log', proposed: 'log «inv6» $800, awaiting payment' },
    ] },
  { row: 7, records: [{ nbd: 'NBD-0415', who: 'B. & K.L.' }], needsJoe: 'Joe\'s OK. Per notes, unverified',
    changes: [
      { field: 'invoices', current: 'none shown (stage Final Payment)', kind: 'log',
        proposed: 'log «inv7» $450 (card amount $463.50), awaiting payment' },
    ] },
  { row: 8, records: [{ nbd: 'NBD-0181', who: 'B.M.' }], needsJoe: 'Joe\'s OK; Joe picks the record to keep. $2,400 per notes, unverified',
    changes: [
      { field: 'invoices', current: 'only a $450 invoice, paid 10/15', kind: 'log',
        proposed: 'log the $2,400 five-repair invoice (sent 12/12, awaiting payment)' },
      { field: 'tasks', current: 'stale "Send final invoice" reminders', kind: 'set', proposed: 'clear them' },
      { field: 'duplicate', current: 'Install Done row plus a duplicate Closed row', kind: 'decide',
        proposed: 'keep one record; merge or archive the other only if Joe picks' },
    ] },
  { row: 9, records: [{ nbd: 'NBD-0223', who: 'T.H. LLC' }], needsJoe: 'Joe\'s OK; Joe confirms whether the second property is lost',
    changes: [
      { field: 'void invoice', current: 'the Dec 10 log says a $4,500 invoice and one other were voided; records now show an $800 invoice PAID 11/3',
        kind: 'check', proposed: 'confirm with Joe which invoice is void before hiding anything. The $2,500 is the lien position per the Dec 10 log' },
      { field: 'invoices', current: 'interior invoice «inv9» dated Dec 11, $0 applied; lien is $2,500 only. Roof $12,500 and debris $800 paid (Oct 26 Zelle). $1,700 add-on undocumented, stays out of the lien',
        kind: 'set', proposed: 'CRM invoices match the $2,500 lien position' },
      { field: 'second property (lost?)', current: 'unclear', kind: 'decide', proposed: 'Joe confirms' },
    ] },
  { row: 10, records: [{ nbd: 'NBD-0337', who: 'D.H.' }], needsJoe: 'Joe\'s OK',
    changes: [
      { field: 'stage', current: 'Final Payment («inv10» $1,600 PAID 11/30)', kind: 'set', proposed: 'Closed' },
      { field: 'jobValue', current: 'blank', kind: 'set', proposed: '$1,600' },
      { field: 'tasks', current: 'stale reminders', kind: 'set', proposed: 'close them' },
    ] },
  { row: 11, records: [{ nbd: 'NBD-0254', who: 'S.P.' }], needsJoe: 'Yes: $900 or $999?',
    changes: [
      { field: 'stage', current: 'Final Payment (11/8 $900 PAID 11/9; CSV note "SOLD $999")', kind: 'decide',
        proposed: 'Closed, after Joe confirms $900 or $999' },
    ] },
  { row: 12, records: [{ nbd: 'NBD-0356', who: 'B.D.' }], needsJoe: 'Joe\'s OK',
    changes: [
      { field: 'stage', current: 'Final Payment (11/8 $3,500 PAID 11/10)', kind: 'set', proposed: 'Closed' },
      { field: 'tasks', current: 'stale collection reminders', kind: 'set', proposed: 'close them' },
    ] },
  { row: 13, records: [
      { nbd: 'NBD-0173', who: 'A.C.', jobValue: '$7,860' }, { nbd: 'NBD-0167', who: 'M.G.', jobValue: '$9,680' },
      { nbd: 'NBD-0126', who: 'D.W.', jobValue: '$2,725' }, { nbd: 'NBD-0316', who: 'J.C.', jobValue: '$2,600' },
      { nbd: 'NBD-0209', who: 'B.S.', jobValue: '$4,000' }, { nbd: 'NBD-0289', who: 'M.J.', jobValue: '$6,600' },
      { nbd: 'NBD-0192', who: 'A.J.', jobValue: '$2,075' }, { nbd: 'NBD-0055', who: 'C.T.', jobValue: '$4,800' },
    ], needsJoe: 'Joe',
    perRecord: true,
    changes: [
      { field: 'estimates', current: 'Est. Sent, no estimate logged (job value {jobValue})', kind: 'log', proposed: 'log the estimate' },
      { field: 'stage', current: 'Est. Sent', kind: 'decide', proposed: 'Lost vs follow-up is Joe\'s call' },
    ] },
  { row: 14, records: [{ nbd: 'NBD-0263', who: 'R.M.' }], needsJoe: 'Yes: was it quoted?',
    changes: [
      { field: 'estimates / stage', current: 'Est. Sent, job value $999, no estimate logged; unclear if quoted', kind: 'decide',
        proposed: 'If quoted, log the estimate; if not, the stage should not be Est. Sent' },
    ] },
  { row: 15, records: [{ nbd: 'NBD-0357', who: 'R.Z.' }], needsJoe: 'Joe. Per notes, unverified',
    changes: [
      { field: 'estimates', current: 'Est. Sent, no estimate logged', kind: 'log', proposed: 'log Rev 1 ($2,500), «est15» Rev 1' },
    ] },
  { row: 16, records: [{ nbd: 'NBD-0388', who: 'T.E.' }], needsJoe: 'Joe confirms the contract was sent',
    changes: [
      { field: 'estimates', current: 'Est. Sent; Estimates section missing from the page', kind: 'check',
        proposed: 'check an estimate exists, then log it' },
    ] },
  { row: 17, records: [{ nbd: 'NBD-0133', who: 'C.H.' }], needsJoe: 'Yes: which house number?',
    changes: [
      { field: 'address', current: 'house number «addr17» (133 vs 135) in doubt', kind: 'decide', proposed: 'correct it once Joe confirms' },
      { field: 'estimates', current: 'Est. Sent, no estimate logged', kind: 'log', proposed: 'log the estimate' },
    ] },
  { row: 18, records: [{ nbd: 'NBD-0185', who: 'B.E.' }], needsJoe: 'Joe\'s OK',
    changes: [
      { field: 'jobValue', current: '$7,500 (CSV note said $5,000; resolved 12/14: the estimate PDF totals $7,500 and no $5,000 appears)',
        kind: 'check', proposed: 'no change: $7,500 is correct' },
      { field: 'estimates', current: 'Est. Sent, no estimate logged', kind: 'log', proposed: 'log estimate «est18»' },
      { field: 'address', current: 'placeholder address', kind: 'set', proposed: '«addr18» (from the estimate PDF, per the 12/14 bug log)' },
    ] },
  { row: 19, records: [{ nbd: 'NBD-0202', who: 'J. & L.G.' }], needsJoe: 'Joe\'s OK',
    changes: [
      { field: 'estimates', current: 'Est. Sent, no estimate logged; job value $8,350', kind: 'log', proposed: 'log the estimate' },
    ] },
  { row: 20, records: [{ nbd: 'NBD-0184', who: 'A.R.' }], needsJoe: 'Joe: status',
    changes: [
      { field: 'jobValue', current: 'blank (stage Contract Signed)', kind: 'set', proposed: 'the total from the Drive estimate (value not in the fix list)' },
      { field: 'stage', current: 'Contract Signed', kind: 'decide', proposed: 'the actual status' },
    ] },
  { row: 21, records: [{ nbd: 'NBD-0017', who: 'L.' }], needsJoe: 'Joe',
    changes: [
      { field: 'lastName', current: 'missing (stage Inspected)', kind: 'decide', proposed: 'add the surname Joe gives' },
    ] },
  { row: 22, records: [{ nbd: 'NBD-0230', who: 'T.J.' }, { nbd: null, who: 'T. / T.W.', key: 'dup-tyler' }], needsJoe: 'Yes',
    changes: [
      { field: 'duplicate', current: 'unverified / possible duplicates', kind: 'decide', proposed: 'check only; no merge without Joe' },
    ] },
];

/* ── helpers ────────────────────────────────────────────────────────────── */

function arg(argv, name) { const i = argv.indexOf(name); return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; }

function loadPrivate(file) {
  if (!file || !fs.existsSync(file)) return { names: {}, tokens: {} };
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { names: j.names || {}, tokens: j.tokens || {} };
}

function fill(text, rec, priv) {
  return String(text)
    .replace(/\{(\w+)\}/g, (m, k) => (rec && rec[k] != null ? rec[k] : m))
    .replace(/«(\w+)»/g, (m, k) => (priv.tokens[k] != null ? priv.tokens[k] : '‹' + k + ': in the fix list, kept out of this public file›'));
}

const money = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '-' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }));

/**
 * A read-only view of a Firestore db: collection(), doc(), where(), limit(),
 * get(). No set / update / add / delete / batch / runTransaction exists on it.
 */
function readOnly(db) {
  const q = (ref) => ({
    where: (f, op, v) => q(ref.where(f, op, v)),
    limit: (n) => q(ref.limit(n)),
    get: () => ref.get(),
  });
  return {
    collection: (name) => q(db.collection(name)),
    doc: (p) => ({ get: () => db.doc(p).get() }),
  };
}

/** Live read of one NBD number: the lead, its invoices, estimates and open tasks. */
async function readLive(rdb, nbd) {
  const leads = await rdb.collection('leads').where('customerId', '==', nbd).limit(5).get();
  const mine = leads.docs.filter((d) => { const x = d.data(); return x.companyId ? x.companyId === NBD : x.userId === NBD; });
  const out = [];
  for (const d of mine) {
    const L = d.data();
    const [inv, est, tasks] = await Promise.all([
      rdb.collection('invoices').where('leadId', '==', d.id).limit(50).get(),
      rdb.collection('estimates').where('leadId', '==', d.id).limit(50).get(),
      rdb.collection('tasks').where('leadId', '==', d.id).limit(100).get(),
    ]);
    out.push({
      id: d.id,
      name: [L.firstName, L.lastName].filter(Boolean).join(' ') || L.name || '',
      stage: L.stage || '', jobValue: L.jobValue, deleted: L.deleted === true,
      lastNameSet: !!L.lastName, hasAddress: !!L.address,
      invoices: inv.docs.map((x) => { const i = x.data(); return { number: i.invoiceNumber || x.id.slice(0, 8), total: i.total, paid: i.amountPaid, balanceDue: i.balanceDue, status: i.status || '' }; }),
      estimates: est.docs.length,
      openTasks: tasks.docs.map((x) => x.data()).filter((t) => t.done !== true && t.status !== 'done' && t.completed !== true)
        .map((t) => String(t.title || t.text || '').slice(0, 50)),
    });
  }
  return out;
}

function liveSummary(l) {
  const inv = l.invoices.length
    ? l.invoices.map((i) => i.number + ' ' + money(i.total) + ' paid ' + money(i.paid) + ' due ' + money(i.balanceDue) + ' ' + i.status).join('; ')
    : 'none';
  return [
    'leads/' + l.id + (l.deleted ? ' (deleted)' : '') + (l.name ? ' · ' + l.name : ''),
    'stage ' + (l.stage || '-') + ' · jobValue ' + money(l.jobValue) + ' · lastName ' + (l.lastNameSet ? 'set' : 'MISSING') + ' · address ' + (l.hasAddress ? 'set' : 'MISSING'),
    'invoices: ' + inv,
    'estimates: ' + l.estimates + ' · open tasks: ' + (l.openTasks.length ? l.openTasks.map((t) => '"' + t + '"').join(', ') : 'none'),
  ];
}

/* ── the report ─────────────────────────────────────────────────────────── */

async function run({ argv = process.argv.slice(2), db = null, print = console.log } = {}) {
  if (argv.includes('--apply') || argv.includes('--write')) {
    print('REFUSED: this script has no apply path. It only prints proposals for Joe to approve' +
      (argv.some((a) => a.startsWith('--approved')) ? ' (--approved does not change that)' : '') +
      '. Approved rows are written by a separate, reviewed change that re-reads each current value first.');
    return { refused: true, exitCode: 1 };
  }
  const offline = argv.includes('--offline');
  const priv = loadPrivate(arg(argv, '--private') || DEFAULT_PRIVATE);
  let rdb = null;
  if (!offline) {
    if (!db) {
      const { initAdmin, getFirestore } = require('./_admin');
      initAdmin({ projectId: PROJECT });
      db = getFirestore();
    }
    rdb = readOnly(db);
  }

  const lines = [];
  const emit = (s) => lines.push(s);
  emit('DATA CORRECTIONS 2026-12-14 · DRY RUN · nothing is written');
  emit(offline ? OFFLINE_LABEL : 'live: current values read from Firestore project ' + PROJECT + ', company ' + NBD.slice(0, 6) + '…');
  emit('Source: CRM master fix list 2026-12-14, section 4 (22 rows). Fix list part C (stale leads / reminders) is Joe\'s call and is not here.');
  emit(NOTE_LINE);
  emit('Kinds: SET = proposed change · LOG = add a missing record · JOE DECIDES = no change until Joe picks · CHECK = verify only');
  emit('');
  const counts = { set: 0, log: 0, decide: 0, check: 0 };
  const rows = [];
  for (const r of MANIFEST) {
    emit('━━ ROW ' + r.row + ' ━━ needs Joe first: ' + r.needsJoe);
    for (const rec of r.records) {
      const label = (rec.nbd || '(no NBD number)') + ' · ' + (priv.names[rec.nbd || rec.key] || rec.who);
      emit('  record ' + label);
      if (!offline && rec.nbd) {
        const live = await readLive(rdb, rec.nbd);
        if (!live.length) emit('    live: NO lead with customerId ' + rec.nbd + ' in this company');
        live.forEach((l) => liveSummary(l).forEach((s) => emit('    live: ' + s)));
        if (live.length > 1) emit('    live: ' + live.length + ' leads carry this number (possible duplicate)');
      } else if (!offline) {
        emit('    live: no NBD number in the fix list; search by name in the CRM');
      }
      if (r.perRecord || rec === r.records[r.records.length - 1]) {
        for (const c of r.changes) {
          counts[c.kind]++;
          const tag = { set: 'SET', log: 'LOG', decide: 'JOE DECIDES', check: 'CHECK' }[c.kind];
          emit('    field    ' + c.field);
          emit('      current  ' + fill(c.current, rec, priv));
          emit('      proposed ' + (c.kind === 'decide' ? 'JOE DECIDES (no change): ' : tag + ': ') + fill(c.proposed, rec, priv));
          rows.push({ row: r.row, nbd: rec.nbd, field: c.field, kind: tag, current: fill(c.current, rec, priv), proposed: fill(c.proposed, rec, priv) });
        }
      }
    }
    emit('');
  }
  emit('TOTAL: ' + MANIFEST.length + ' rows, ' + MANIFEST.reduce((n, r) => n + r.records.length, 0) + ' records, ' +
    (counts.set + counts.log + counts.decide + counts.check) + ' field lines · SET ' + counts.set + ' · LOG ' + counts.log +
    ' · JOE DECIDES ' + counts.decide + ' · CHECK ' + counts.check);
  emit('Nothing was written. To approve, Joe lists the row numbers he OKs; a separate reviewed change applies only those.');

  if (argv.includes('--json')) print(JSON.stringify({ offline, rows, counts }, null, 2));
  else lines.forEach((l) => print(l));
  return { refused: false, exitCode: 0, rows, counts, lines };
}

if (require.main === module) {
  run().then((r) => process.exit(r.exitCode)).catch((e) => { console.error('data-corrections: ' + (e && e.message || e)); process.exit(2); });
}

module.exports = { run, MANIFEST, readOnly, OFFLINE_LABEL, NOTE_LINE };

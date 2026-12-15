#!/usr/bin/env node
/**
 * CRM-001 (2026-12-14): the customer timeline's stage rows.
 *
 * Rita Pate (NBD-0267) showed "Estimate Sent → Final Payment · System" dated
 * the moment the record was opened. The entry came from a board move
 * (crm-pipeline.js _moveJobCard), which wrote {from, to, at, by, drag}: no
 * `timestamp`, no `user`. The timeline read only those two and fell back to
 * new Date() and "System". Nothing was written on view.
 *
 * Pins:
 *   - stage-history-view.js reads timestamp || at, never invents "now", and
 *     labels the actor (never "System");
 *   - the board writer's event carries timestamp + user + by like stage-write;
 *   - the customer page's load path writes no stage, status, job or reminder
 *     (the one write is the customer-ID mint), checked over the source;
 *   - the audit script is read-only.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
function lift(src, name) {
  let start = src.indexOf('async function ' + name + '(');
  if (start === -1) start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  let depth = 0, i = src.indexOf('{', src.indexOf(')', start));
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { i++; break; }
  }
  return src.slice(start, i);
}

(async () => {
  const V = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/stage-history-view.js')).href);

  console.log('\nThe timeline row: time and actor');
  {
    const board = { from: 'estimate_submitted', to: 'final_payment', at: '2026-12-11T15:04:00.000Z', by: 'uidRita1', drag: true };
    const r = V.stageHistoryRow(board, { uid: 'uidJoe' });
    ok('a board move with only `at` reads that time (not "now")', r.timeKnown && r.time.toISOString() === '2026-12-11T15:04:00.000Z');
    ok('…and is never labelled "System"', !/system/i.test(r.desc), r.desc);
    ok('…a teammate\'s uid reads "A teammate", and says it was dragged on the board', r.desc === 'A teammate · dragged on the board', r.desc);
    ok('the signed-in user\'s own move reads "You"', V.stageHistoryActor({ by: 'uidJoe' }, { uid: 'uidJoe' }) === 'You');
    ok('a stored readable label wins', V.stageHistoryActor({ user: 'joe@example.test', by: 'uidJoe' }, { uid: 'uidJoe' }) === 'joe@example.test');
    ok('"unknown" counts as blank', V.stageHistoryActor({ user: 'unknown', byName: 'Joe D' }, {}) === 'Joe D');
    ok('nothing recorded → "Who: not recorded"', V.stageHistoryActor({ from: 'a', to: 'b' }, {}) === 'Who: not recorded');

    const bare = { from: 'new', to: 'contacted' };
    const before = Date.now();
    const rb = V.stageHistoryRow(bare, {});
    ok('an entry with no time stays timeless (never today)', rb.time === null && rb.timeKnown === false);
    ok('…and its text says so', V.stageHistoryTimeText(rb.time) === 'Time not recorded');
    ok('…no Date was made up from the clock', !(rb.time instanceof Date) && Date.now() >= before);

    const ts = { from: 'new', to: 'contacted', timestamp: { seconds: 1765400000 }, at: '2020-01-01T00:00:00Z' };
    ok('timestamp wins over at (Firestore {seconds} too)', V.stageHistoryTime(ts).getTime() === 1765400000 * 1000);
    ok('an unparseable time is null, not Invalid Date', V.stageHistoryTime({ timestamp: 'garbage' }) === null);
  }

  console.log('\nThe board writer (crm-pipeline.js _moveJobCard), run for real');
  {
    const CP = read('docs/pro/js/crm-pipeline.js');
    const rec = { patch: null };
    const sb = {
      window: {
        NBDJobs: {
          cardsFor: (lead, jobs) => jobs.map((j) => Object.assign({}, lead, j, { _jobId: j.id })),
          forLead: () => [{ id: 'j2', stage: 'estimate_submitted' }],
          update: async (lead, jobId, patch) => { rec.patch = patch; },
        },
        normalizeStage: (x) => x, stageRole: () => 'active', arrayUnion: (x) => ({ arrayUnion: x }),
        auth: { currentUser: { uid: 'uidJoe', email: 'joe@example.test', displayName: 'Joe D' } },
      },
      showToast() {}, renderLeads() {}, console, Date,
    };
    vm.createContext(sb);
    vm.runInContext(lift(CP, '_moveJobCard') + '\nglobalThis.__m = _moveJobCard;', sb);
    await sb.__m({ id: 'L1' }, 'j2', 'final_payment', true);
    const ev = rec.patch && rec.patch.stageHistory && rec.patch.stageHistory.arrayUnion;
    ok('a board move writes a stageHistory entry', !!ev, JSON.stringify(rec.patch));
    const e = ev || {};
    ok('…stamped with timestamp (ISO) and the older `at`', typeof e.timestamp === 'string' && !isNaN(Date.parse(e.timestamp)) && e.at === e.timestamp);
    ok('…and user + by + byEmail + byName', e.user === 'joe@example.test' && e.by === 'uidJoe' && e.byEmail === 'joe@example.test' && e.byName === 'Joe D');
    ok('…from → to, and that it was a board drag', e.from === 'estimate_submitted' && e.to === 'final_payment' && e.drag === true && e.via === 'board');
    const r = V.stageHistoryRow(e, { uid: 'uidJoe' });
    ok('the timeline reads it back with the actor and time', r.timeKnown && r.desc === 'joe@example.test · dragged on the board', r.desc);
    const sw = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/stage-write.js')).href).catch(() => null);
    ok('stage-write.js (the other writer) still labels the actor', !!(sw && typeof sw.stageActor === 'function'));
  }

  console.log('\nThe customer page renders the row without inventing a time');
  {
    const boot = read('docs/pro/js/customer-bootstrap.module.js');
    ok('loadTimeline builds stage rows with stageHistoryRow and prints "Time not recorded" for a timeless one',
      /_stageHistoryRow\(h, _shCtx\)[\s\S]*item\.timeUnknown \? _stageHistoryTimeText\(null\)/.test(lift(boot, 'loadTimeline')));
    const sctx = {}; vm.createContext(sctx);
    vm.runInContext(lift(boot, '_sortReportTimeline') + '\nthis.s = _sortReportTimeline;', sctx);
    const out = sctx.s([{ time: new Date(0), timeUnknown: true, title: 'a' }, { time: new Date('2026-12-01'), title: 'b' }]);
    ok('the timeline PDF gets time null (prints —) for a timeless row, dated rows first', out[0].title === 'b' && out[1].time === null);
  }

  console.log('\nNo write on view (customer page load path)');
  {
    const boot = read('docs/pro/js/customer-bootstrap.module.js');
    const a = boot.indexOf('async function loadCustomerData(');
    const region = boot.slice(a, boot.indexOf('\nfunction trackRecentlyViewed(', a));
    const writes = region.match(/\b(updateDoc|setDoc|addDoc|deleteDoc|writeBatch)\s*\(/g) || [];
    ok('loadCustomerData has one doc write, the customer-ID mint (customerId only)', writes.length === 1 && /await updateDoc\(doc\(db, 'leads', id\), \{ customerId: newId \}\)/.test(region), writes.join(','));
    ok('loadTimeline, loadEstimates and the timeline PDF write nothing',
      ['loadTimeline', 'loadEstimates', '_gatherTimelineForReport'].every((n) => { const b = lift(boot, n); return b.length > 100 && !/\b(updateDoc|setDoc|addDoc|deleteDoc|writeBatch|runTransaction|arrayUnion)\s*\(/.test(b); }));
    // The invoice panel runs on every open: run it for several stages with
    // write spies and count the writes.
    const ui = read('docs/pro/js/customer-tasks-ui.js');
    const s0 = ui.indexOf('window.loadInvoices = async function');
    const s1 = ui.indexOf('\n};\n', s0);
    for (const stage of ['estimate_submitted', 'final_payment', 'closed', 'new']) {
      const el = { innerHTML: '' };
      let writes2 = 0;
      const spy = () => { writes2++; return Promise.resolve({}); };
      const lead = { id: 'L1', stage, firstName: 'Rita', userId: 'u1' };
      const inv = stage === 'closed'
        ? [{ id: 'i1', leadId: 'L1', status: 'paid', total: 3500, amountPaid: 3500, balanceDue: 0, payments: [{ amount: 3500 }] }]
        : [{ id: 'i2', leadId: 'L1', status: 'sent', total: 3500, balanceDue: 3500 }];
      const ctx = { console, document: { getElementById: (id) => (id === 'invoiceList' ? el : { innerHTML: '' }), querySelector: () => null }, window: {} };
      Object.assign(ctx.window, {
        auth: { currentUser: { uid: 'u1' } }, db: {}, _userClaims: {}, _customerId: 'L1', _currentLead: lead,
        collection: () => ({}), query: () => ({}), where: () => ({}), doc: () => ({}),
        getDocs: async () => ({ docs: inv.map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) }),
        updateDoc: spy, setDoc: spy, addDoc: spy, deleteDoc: spy,
        nbdTitleCount: () => {},
      });
      vm.createContext(ctx);
      let err = null;
      try { vm.runInContext(ui.slice(s0, s1 + 3), ctx); await ctx.window.loadInvoices('L1'); } catch (e) { err = e; }
      ok('opening a ' + stage + ' customer: the invoice panel renders and writes nothing', !err && el.innerHTML.length > 0 && writes2 === 0, err && err.message);
    }
  }

  console.log('\nThe audit script is read-only (run against a recording fake Firestore)');
  {
    const A = require(path.join(ROOT, 'scripts/audit-stage-history-actors.js'));
    const rows = A.flaggedEntries([
      { from: 'estimate_submitted', to: 'final_payment', at: '2026-12-11T15:04:00Z', by: 'uidRita1234', drag: true },
      { from: 'new', to: 'contacted', timestamp: '2026-12-01T00:00:00Z', user: 'joe@example.test' },
    ]);
    ok('flags the board move with no timestamp/user, not the complete one', rows.length === 1 && rows[0].index === 0 && rows[0].missing.join('+') === 'timestamp+user' && rows[0].boardMove);
    ok('…carries the board time and a cut uid', rows[0].at === '2026-12-11T15:04:00.000Z' && rows[0].by === 'uidRit…');
    const fake = require('./lib/g1-fake-firestore-2026-12-14');
    const { db, writes } = fake.make({
      leads: [{ id: 'L267', data: { customerId: 'NBD-0267', firstName: 'Rita', lastName: 'Pate', stageHistory: [{ from: 'estimate_submitted', to: 'final_payment', at: '2026-12-11T15:04:00Z', by: 'uidRita1234', drag: true }] } }],
      jobs: { L267: [] },
    });
    const logs = [];
    const out = await fake.runMain(path.join(ROOT, 'scripts/audit-stage-history-actors.js'), db, logs, ['--json']);
    ok('main() reads, reports the entry and writes nothing', !out.error && writes.length === 0 && /NBD-0267/.test(logs.join('\n')), (out.error && out.error.message) || JSON.stringify(writes));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });

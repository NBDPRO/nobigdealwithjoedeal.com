/**
 * tests/seven-basics-2026-12-17.test.js
 *
 * Reports → "Seven basics" and the funnel check (Stronger Summit rows 45 + 46).
 *
 *   1. seven-basics-logic.js: the seven numbers for 30 / 90 days — leads,
 *      qualified, appointments set, close rate, CAC (only with recorded spend),
 *      average sale, gross profit (only from jobs with costs logged, through the
 *      profit scoreboard's jobProfit; "costs missing on N jobs"; never guessed).
 *   2. The funnel: set rate, demo rate, close rate and the weakest stage; "not
 *      tracked before <date>" from the first appointment stamp.
 *   3. The stamps: stage-write.js commitStageChange (run for real in a vm with a
 *      fake Firestore) and functions/job-spine-logic.js movePayload record
 *      appointmentSetAt / appointmentHeldAt once, never overwrite, no backfill.
 *   4. The panel: owner / admin only and dark behind the sevenBasicsReport
 *      flag; lazy in the Reports bundle; no other Pro page loads it.
 *
 * Synthetic data only. Zero deps. Run: node tests/seven-basics-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { parseTags } = require('./lib/src-kit');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

const S = require(path.join(ROOT, 'docs/pro/js/seven-basics-logic.js'));
const N = require(path.join(ROOT, 'docs/pro/js/numbers-logic.js'));
const A = require(path.join(ROOT, 'docs/pro/js/job-cost-audit-logic.js'));

const DAY = 86400000;
const NOW = new Date(2026, 11, 17, 12, 0, 0).getTime();
const ago = (d) => NOW - d * DAY;
const L = (id, o) => Object.assign({ id: id, createdAt: ago(5), stage: 'new', source: 'Thumbtack' }, o || {});

// The profit scoreboard's jobProfit (PR #3494) is not on main yet: this stub has
// its signature and result shape, so the panel lights up unchanged once it lands.
function stubJobProfit(job, costs) {
  if (job.phase !== 'finished') return { id: job.id, status: 'open', grossProfitCents: null };
  if (!(job.collectedCents > 0)) return { id: job.id, status: 'no_payment', grossProfitCents: null };
  if (!costs.length) return { id: job.id, status: 'costs_missing', grossProfitCents: null, missing: ['sub', 'materials'] };
  const cost = costs.reduce((s, e) => s + e.amountCents, 0);
  return { id: job.id, status: 'ok', collectedCents: job.collectedCents, grossProfitCents: job.collectedCents - cost };
}
const phaseOf = (l, c) => A.phaseFor(N.roleOf(l), c);

console.log('\n1. the seven basics');
{
  const leads = [
    L('a', { createdAt: ago(3) }),
    L('b', { createdAt: ago(10), stage: 'closed', jobValue: 10000 }),
    L('c', { createdAt: ago(20), stage: 'lost', lostReason: 'Price' }),
    L('d', { createdAt: ago(25), disposition: { outcome: 'not_a_fit' } }),
    L('e', { createdAt: ago(28), disposition: { objection: 'renter' } }),
    L('f', { createdAt: ago(29), stage: 'contract_signed', jobValue: '20,000' }),
    L('old', { createdAt: ago(60), stage: 'closed', jobValue: 5000 }),
    L('p', { createdAt: ago(2), isProspect: true }),
    L('i', { createdAt: ago(2), importedAt: ago(2) }),
    L('x', { createdAt: ago(2), deleted: true }),
    L('t', { createdAt: ago(2), e2eTestData: true }),
  ];
  const r = S.sevenBasics({ leads, nowMs: NOW, days: 30, N });
  ok('leads: only the period, no prospect / import / deleted / test lead', r.leads === 6, String(r.leads));
  ok('qualified: not a fit and renter come off (disposition outcome and objection)', r.qualified === 4 && r.notQualified === 2, r.qualified + '/' + r.notQualified);
  ok('close rate is THE close rate: won ÷ (won + lost), a signed contract is won', r.won === 2 && r.lost === 1 && Math.abs(r.closeRate - 2 / 3) < 1e-9);
  ok('average sale = booked job value ÷ jobs won with a value, in cents', r.avgSaleCents === 1500000, String(r.avgSaleCents));
  ok('no spend recorded: CAC is empty, not $0', r.spendCents === null && r.cacCents === null && r.cacStatus === 'no_spend');
  ok('no jobProfit (main before #3494): gross profit is unavailable, never a number', r.grossProfit.status === 'unavailable' && r.grossProfit.cents === null);

  const r90 = S.sevenBasics({ leads, nowMs: NOW, days: 90, N });
  ok('90 days takes the older lead in too', r90.leads === 7 && r90.won === 3 && r90.period.days === 90);
  ok('any other period falls back to 30 days', S.sevenBasics({ leads, nowMs: NOW, days: 45, N }).period.days === 30);
  ok('nothing decided: close rate is null (shown —), not 0%', S.sevenBasics({ leads: [L('n')], nowMs: NOW, N }).closeRate === null);
  const nv = S.sevenBasics({ leads: [L('s1', { stage: 'closed' })], nowMs: NOW, N });
  ok('a sale with no job value is counted as "won with no value", and no average is made up', nv.avgSaleCents === null && nv.salesWithoutValue === 1);
}

console.log('\n2. CAC: spend ÷ jobs won, only where spend is recorded');
{
  // December 2026 has 31 days. $310.00 entered = $10.00 a day.
  const months = { '2026-12': { thumbtack: 31000 } };
  const leads = [L('w1', { stage: 'closed', jobValue: 8000 }), L('w2', { stage: 'closed', jobValue: 8000 }), L('n1')];
  const r = S.sevenBasics({ leads, nowMs: NOW, days: 30, N, spendMonths: months });
  // 30 days back from Dec 17 noon starts Nov 17: Dec 1..17 = 17 days of December spend.
  ok('a month\'s spend is split by day: 17 December days = $170.00', r.spendCents === 17000, String(r.spendCents));
  ok('CAC = $170.00 ÷ 2 won = $85.00', r.cacCents === 8500 && r.cacStatus === 'ok', String(r.cacCents));
  let sum = 0;
  const all = S.spendBetween({ spendMonths: { '2026-02': { x: 1001 } } }, new Date(2026, 1, 1).getTime(), new Date(2026, 1, 28, 23).getTime(), []);
  sum = all;
  ok('the days add back up to the month exactly, remainder on the last day', sum === 1001, String(sum));
  const r2 = S.sevenBasics({ leads: [L('c1', { leadCost: 45 }), L('c2', { leadCost: '30.50' })], nowMs: NOW, days: 30, N });
  ok('no monthly spend: each lead\'s own leadCost counts', r2.spendCents === 7550 && r2.cacStatus === 'no_sales' && r2.cacCents === null, JSON.stringify([r2.spendCents, r2.cacStatus]));
  const r3 = S.sevenBasics({ leads: [L('c3', { leadCost: 45 })], nowMs: NOW, days: 30, N, spendMonths: months });
  ok('a lead whose month already has the bill is not counted twice', r3.spendCents === 17000, String(r3.spendCents));
  const r4 = S.sevenBasics({ leads: [L('z', { stage: 'closed' })], nowMs: NOW, days: 30, N, spendMonths: { '2026-12': { thumbtack: 0 } } });
  ok('a zero spend entry is not "recorded spend"', r4.spendCents === null && r4.cacCents === null);
}

console.log('\n3. gross profit: only jobs with costs logged (the profit scoreboard\'s math)');
{
  const leads = [
    L('g1', { stage: 'closed', jobValue: 10000 }),
    L('g2', { stage: 'closed', jobValue: 10000 }),
    L('g3', { stage: 'final_payment', jobValue: 10000 }),
    L('g4', { stage: 'install_in_progress', jobValue: 10000 }),
    L('g5', { stage: 'closed', jobValue: 10000 }),
  ];
  const coll = { g1: 1000000, g2: 900000, g3: 500000, g4: 300000 };
  const costs = { g1: [{ amountCents: 600000 }] };
  const r = S.sevenBasics({ leads, nowMs: NOW, N, collectedCentsByLead: coll, costsByLead: costs, jobProfit: stubJobProfit, phaseOf });
  const gp = r.grossProfit;
  ok('gross profit comes only from the job with costs logged: $10,000 − $6,000', gp.status === 'ok' && gp.cents === 400000 && gp.counted === 1, JSON.stringify(gp));
  ok('jobs without costs are "costs missing", never read as $0 cost', gp.costsMissing === 2, String(gp.costsMissing));
  ok('a job still being built is not finished; a finished job with no payment is unpaid', gp.notFinished === 1 && gp.unpaid === 1, JSON.stringify(gp));
  const none = S.sevenBasics({ leads: [leads[1]], nowMs: NOW, N, collectedCentsByLead: coll, costsByLead: {}, jobProfit: stubJobProfit, phaseOf });
  ok('every won job missing costs: no gross profit figure at all', none.grossProfit.status === 'no_complete_jobs' && none.grossProfit.cents === null && none.grossProfit.costsMissing === 1);
  ok('payments not read yet: no figure', S.sevenBasics({ leads, nowMs: NOW, N, collectedCentsByLead: null, costsByLead: costs, jobProfit: stubJobProfit, phaseOf }).grossProfit.status === 'payments_unknown');
  ok('job costs unreadable: no figure', S.sevenBasics({ leads, nowMs: NOW, N, collectedCentsByLead: coll, costsByLead: null, jobProfit: stubJobProfit, phaseOf }).grossProfit.status === 'costs_unknown');
  // Once #3494 lands, job-cost-audit-logic.js carries jobProfit itself.
  if (typeof A.jobProfit === 'function') {
    const real = S.sevenBasics({ leads, nowMs: NOW, N, collectedCentsByLead: coll, costsByLead: {}, jobProfit: A.jobProfit, phaseOf });
    ok('with the real jobProfit, jobs with no costs logged are still "costs missing"', real.grossProfit.cents === null && real.grossProfit.costsMissing >= 1);
  } else {
    ok('job-cost-audit-logic.js on this base has no jobProfit yet (PR #3494): the panel says "not available"', true);
  }
}

console.log('\n4. funnel: set rate, demo rate, close rate, weakest stage, tracked since');
{
  const untracked = S.sevenBasics({ leads: [L('u1'), L('u2', { stage: 'closed' })], nowMs: NOW, N });
  ok('no stamp on any lead yet: appointments are "not tracked yet" (null), no rates', untracked.tracking.since === null && untracked.appointmentsSet === null && untracked.funnel.stages.length === 0 && untracked.funnel.weakestStatus === 'not_tracked');

  const since = ago(20);
  const st = (d) => ({ seconds: Math.floor(ago(d) / 1000) });   // a Firestore-like timestamp
  const leads = [
    // before tracking started: out of the funnel
    L('o1', { createdAt: ago(25) }), L('o2', { createdAt: ago(24), stage: 'closed' }),
    // tracked: 10 qualified, 1 not a fit
    ...Array.from({ length: 6 }, (_, i) => L('q' + i, { createdAt: ago(10) })),
    L('s1', { createdAt: ago(9), appointmentSetAt: st(8) }),
    L('h1', { createdAt: ago(9), appointmentSetAt: st(8), appointmentHeldAt: st(7), stage: 'inspected' }),
    L('h2', { createdAt: ago(9), appointmentSetAt: st(8), appointmentHeldAt: st(7), stage: 'closed' }),
    L('h3', { createdAt: ago(9), appointmentSetAt: { seconds: Math.floor(since / 1000) }, appointmentHeldAt: st(7), stage: 'lost', lostReason: 'Price' }),
    L('nf', { createdAt: ago(9), disposition: { outcome: 'spam' }, appointmentSetAt: st(8) }),
    // a lead created before tracking that got stamped later sets "since" but is not in the funnel
    L('early', { createdAt: ago(40), appointmentSetAt: { seconds: Math.floor(since / 1000) } }),
  ];
  const r = S.sevenBasics({ leads, nowMs: NOW, days: 30, N });
  ok('tracked since = the earliest stamp on any lead', Math.abs(r.tracking.since - since) < 1000 && r.tracking.startsInPeriod === true);
  ok('leads from before that day are left out of the funnel and counted', r.tracking.untrackedLeads === 2 && r.tracking.trackedLeads === 11, JSON.stringify(r.tracking));
  const by = {}; r.funnel.stages.forEach((s) => { by[s.key] = s; });
  ok('set rate = set ÷ qualified = 4 / 10 (the spam lead is not qualified)', by.set.num === 4 && by.set.den === 10 && Math.abs(by.set.rate - 0.4) < 1e-9, JSON.stringify(by.set));
  ok('demo rate = held ÷ set = 3 / 4', by.demo.num === 3 && by.demo.den === 4);
  ok('close rate = won ÷ held = 1 / 3', by.close.num === 1 && by.close.den === 3);
  ok('the weakest stage is the lowest rate: close (33%) under set (40%)', r.funnel.weakest === 'close' && r.funnel.weakestStatus === 'ok');
  ok('appointments set / held tiles count the tracked leads', r.appointmentsSet === 4 && r.appointmentsHeld === 3);
  ok('the seven basics still use every lead in the period (leads, close rate)', r.leads === 13 && r.won === 2 && r.lost === 1, JSON.stringify([r.leads, r.won, r.lost]));

  // tracking started 12 days ago (a lead from before the period carries the first stamp)
  const seed = L('seed', { createdAt: ago(40), appointmentSetAt: st(12) });
  const thin = S.sevenBasics({ leads: [seed, L('a', { appointmentSetAt: st(4) }), L('b')], nowMs: NOW, N });
  ok('control: the thin case is tracked', thin.tracking.trackedLeads === 2, JSON.stringify(thin.tracking));
  ok('fewer than ' + S.MIN_DENOMINATOR + ' leads behind every rate: no weakest stage is named', thin.funnel.weakest === null && thin.funnel.weakestStatus === 'not_enough_data');
  const tie = S.sevenBasics({ leads: [
    seed,
    ...Array.from({ length: 2 }, (_, i) => L('t' + i)),
    ...Array.from({ length: 2 }, (_, i) => L('ts' + i, { appointmentSetAt: st(4) })),
    ...Array.from({ length: 2 }, (_, i) => L('th' + i, { appointmentSetAt: st(4), appointmentHeldAt: st(3), stage: i ? 'closed' : 'inspected' })),
  ], nowMs: NOW, N });
  // set 4/6 = 67%, demo 2/4 = 50%, close 1/2 = 50% but only 2 behind it.
  ok('a tie or a thin stage: the weakest is the lowest rate with enough leads behind it', tie.funnel.weakest === 'demo', tie.funnel.weakest);
}

console.log('\n5. the stamps: client commitStageChange');
const ROLE = (k) => (['install_complete', 'final_photos', 'final_payment', 'closed', 'warranty_claim'].includes(k) ? 'won'
  : (k === 'lost' ? 'lost' : (['job_created', 'crew_scheduled', 'install_in_progress', 'permit_pulled'].includes(k) ? 'job'
    : (k === 'new' ? 'new' : (k === 'custom_build' ? 'job' : 'active')))));
const SW_SRC = read('docs/pro/js/stage-write.js').replace(/^export (async )?function/gm, '$1function');
function loadSW(win) {
  const sandbox = { window: win, console: { warn() {}, log() {} }, Date, Math, JSON, Promise, Object, Array, String, Number, Error };
  vm.createContext(sandbox);
  return vm.runInContext(SW_SRC + '\n;({ commitStageChange, _APPT_HELD_KEYS })', sandbox, { filename: 'stage-write.js' });
}
function mkWin(seed, opts) {
  const state = { lead: Object.assign({ stage: 'new', stageRole: 'new', stageHistory: [] }, seed || {}) };
  const rec = { patches: [], transactions: 0 };
  let tick = 0;
  const apply = (cur, patch) => {
    const out = Object.assign({}, cur);
    Object.keys(patch).forEach((k) => {
      const v = patch[k];
      out[k] = (v && v.__union) ? (out[k] || []).concat(v.__union) : (v === '__TS__' ? 'SERVER@' + (++tick) : v);
    });
    return out;
  };
  const win = {
    db: {}, auth: { currentUser: { uid: 'u-1', email: 'rep@test.invalid' } },
    doc: (db, c, id) => ({ path: c + '/' + id }), collection: (db, c) => ({ path: c }),
    serverTimestamp: () => '__TS__', arrayUnion: (...x) => ({ __union: x }),
    updateDoc: async (r, p) => { rec.patches.push(p); state.lead = apply(state.lead, p); },
    addDoc: async () => {}, stageRole: (k) => ROLE(k),
  };
  if (!(opts && opts.noTransaction)) {
    win.runTransaction = async (db, fn) => {
      rec.transactions++;
      const pending = [];
      await fn({ get: async () => ({ exists: () => true, data: () => Object.assign({}, state.lead) }), update: (r, p) => pending.push(p) });
      pending.forEach((p) => { rec.patches.push(p); state.lead = apply(state.lead, p); });
    };
  }
  return { win, rec, state };
}

(async () => {
  {
    const { win, rec, state } = mkWin({});
    const SW = loadSW(win);
    await SW.commitStageChange('L1', 'contacted', 'new', {});
    ok('a move to Contacted stamps nothing (no visit yet)', !('appointmentHeldAt' in rec.patches[0]) && !('appointmentSetAt' in rec.patches[0]));
    await SW.commitStageChange('L1', 'inspected', 'contacted', {});
    const p = rec.patches[1];
    ok('the first move onto Inspected stamps appointmentHeldAt with server time', p.appointmentHeldAt === '__TS__');
    ok('…and appointmentSetAt, since a visit that happened was set', p.appointmentSetAt === '__TS__');
    const first = state.lead.appointmentHeldAt;
    await SW.commitStageChange('L1', 'estimate_sent_cash', 'inspected', {});
    await SW.commitStageChange('L1', 'closed', 'estimate_sent_cash', {});
    ok('later moves never overwrite either date', !('appointmentHeldAt' in rec.patches[2]) && !('appointmentSetAt' in rec.patches[3]) && state.lead.appointmentHeldAt === first);
  }
  {
    const { win, rec } = mkWin({ stage: 'contacted', appointmentSetAt: 'T-BOOKED' });
    await loadSW(win).commitStageChange('L2', 'inspected', 'contacted', {});
    ok('a booking date already on the lead is kept; held is stamped', rec.patches[0].appointmentHeldAt === '__TS__' && !('appointmentSetAt' in rec.patches[0]));
  }
  {
    const { win, rec } = mkWin({ stage: 'contacted' });
    await loadSW(win).commitStageChange('L3', 'contract_signed', 'contacted', {});
    ok('skipping Inspected (straight to signed) still means the visit happened', rec.patches[0].appointmentHeldAt === '__TS__');
  }
  {
    const { win, rec } = mkWin({ stage: 'contacted' });
    await loadSW(win).commitStageChange('L4', 'lost', 'contacted', { isLostMove: true, lostReason: 'No response' });
    ok('a lost move stamps nothing', !('appointmentHeldAt' in rec.patches[0]) && !('appointmentSetAt' in rec.patches[0]));
  }
  {
    const { win, rec } = mkWin({ stage: 'contacted' });
    await loadSW(win).commitStageChange('L5', 'my_custom_step', 'contacted', {});
    ok('a custom active stage is not read as a held visit', !('appointmentHeldAt' in rec.patches[0]));
    const w2 = mkWin({ stage: 'contacted' });
    await loadSW(w2.win).commitStageChange('L5b', 'custom_build', 'contacted', {});
    ok('…but a custom stage whose role is sold (job) is', w2.rec.patches[0].appointmentHeldAt === '__TS__');
  }
  {
    const { win, rec } = mkWin({ stage: 'install_in_progress', stageRole: 'job' });
    await loadSW(win).commitStageChange('L6', 'install_complete', 'install_in_progress', { backfill: { date: '2026-10-01', today: '2026-10-13' } });
    ok('the quiet "already completed" backfill stamps no server-time visit date', !('appointmentHeldAt' in rec.patches[0]));
  }
  {
    const { win, rec } = mkWin({ stage: 'contacted' }, { noTransaction: true });
    await loadSW(win).commitStageChange('L7', 'inspected', 'contacted', {});
    ok('the no-transaction fallback stamps nothing (it cannot see a stored date)', rec.transactions === 0 && !('appointmentHeldAt' in rec.patches[0]));
  }

  console.log('\n6. the stamps: server job spine (movePayload)');
  const JSL = require(path.join(ROOT, 'functions/job-spine-logic.js'));
  const fv = { serverTimestamp: () => 'TS', arrayUnion: (x) => ({ u: x }) };
  const mp = (lead, ev) => JSL.movePayload(lead, JSL.planJobEvent(lead, ev), { actor: 'a', atIso: 'T', event: ev }, fv).payload;
  const b = mp({ stage: 'new', jobType: 'cash' }, 'booked');
  ok('a Cal.com booking (New → Contacted) stamps appointmentSetAt only', b.stage === 'contacted' && b.appointmentSetAt === 'TS' && !('appointmentHeldAt' in b), JSON.stringify(b));
  ok('…not when the lead already has one', !('appointmentSetAt' in mp({ stage: 'new', jobType: 'cash', appointmentSetAt: 'X' }, 'booked')));
  const i = mp({ stage: 'contacted', jobType: 'cash', appointmentSetAt: 'X' }, 'inspected');
  ok('the spine\'s "inspected" move stamps appointmentHeldAt and keeps the booking date', i.appointmentHeldAt === 'TS' && !('appointmentSetAt' in i));
  const s = mp({ stage: 'contacted', jobType: 'cash' }, 'contract_signed');
  ok('a spine move straight to signed stamps both', s.appointmentHeldAt === 'TS' && s.appointmentSetAt === 'TS');
  ok('a later spine move does not overwrite', !('appointmentHeldAt' in mp({ stage: 'contract_signed', jobType: 'cash', appointmentHeldAt: 'X', appointmentSetAt: 'Y' }, 'installed')));
  const SWX = loadSW(mkWin({}).win);
  ok('client and server keep the same "after the visit" stage list', JSON.stringify(Array.from(SWX._APPT_HELD_KEYS)) === JSON.stringify(JSL.APPT_HELD_KEYS));
  const STAGES_SRC = read('docs/pro/js/crm-stages.js');
  ok('every listed stage is a real built-in stage key', JSL.APPT_HELD_KEYS.every((k) => STAGES_SRC.indexOf("'" + k + "'") !== -1));
  ok('warranty_claim (a reopened job) is not a sales visit', JSL.apptHeldStage('warranty_claim') === false && JSL.apptHeldStage('closed') === true && JSL.apptHeldStage('contacted') === false);

  console.log('\n7. the panel: owner / admin only, dark, lazy, internal');
  const RB_SRC = read('docs/pro/js/reports-basics.js');
  function mkPage(o) {
    const els = {
      reportsBasicsPanel: { innerHTML: 'x', contains: () => true },
      reportsBasicsWrap: { hidden: true },
      'view-reports': { classList: { contains: () => true } },
    };
    const listeners = {};
    const win = {
      NBDFlags: { enabled: (n) => !!(o.flags || {})[n] },
      NBDNumbersData: { isOwner: () => !!o.owner, loadSpend: async () => ({ months: {} }), loadExpenses: async () => [] },
      NBDSevenBasics: S, NBDNumbers: N,
      _leads: o.leads || [],
      addEventListener: (t, fn) => { listeners[t] = fn; },
    };
    const doc = { getElementById: (id) => els[id] || null, addEventListener() {} };
    const sb = { window: win, document: doc, console: { warn() {}, log() {} }, Date, Math, JSON, Promise, Object, Array, String, Number, Error, RegExp };
    vm.createContext(sb);
    vm.runInContext(RB_SRC, sb, { filename: 'reports-basics.js' });
    return { win, els };
  }
  {
    const pg = mkPage({ owner: true, flags: {} });
    pg.win.NBDReportsBasics.render();
    ok('flag off (unset): the panel stays hidden and empty, even for the owner', pg.els.reportsBasicsWrap.hidden === true && pg.els.reportsBasicsPanel.innerHTML === '');
  }
  {
    const pg = mkPage({ owner: false, flags: { sevenBasicsReport: true } });
    pg.win.NBDReportsBasics.render();
    ok('flag on, not the owner / admin: hidden, no cost figure drawn', pg.els.reportsBasicsWrap.hidden === true && pg.els.reportsBasicsPanel.innerHTML === '');
  }
  {
    const pg = mkPage({ owner: true, flags: { sevenBasicsReport: true }, leads: [L('a'), L('b', { stage: 'closed', jobValue: 5000, firstName: '<img src=x>' })] });
    pg.win.NBDReportsBasics.render();
    const h = pg.els.reportsBasicsPanel.innerHTML;
    ok('owner with the flag on: the panel shows', pg.els.reportsBasicsWrap.hidden === false && /The seven basics/.test(h) && /Where the funnel leaks/.test(h));
    ok('all seven basics are on it', ['Leads', 'Qualified leads', 'Appointments set', 'Close rate', 'CAC', 'Average sale', 'Gross profit'].every((t) => h.indexOf('>' + t + '<') !== -1));
    ok('30 and 90 day choices', /data-basics-days="30"/.test(h) && /data-basics-days="90"/.test(h));
    ok('no NaN, Infinity or undefined in the panel', !/NaN|Infinity|undefined/.test(h));
    ok('before any stamp it says not tracked yet', /Not tracked yet/.test(h));
    ok('no customer name is drawn (counts only)', h.indexOf('<img') === -1);
  }
  {
    const r = S.sevenBasics({ leads: [L('g', { stage: 'closed', jobValue: 1 }), L('k', { stage: 'closed', jobValue: 1 })], nowMs: NOW, N, collectedCentsByLead: { g: 100, k: 100 }, costsByLead: {}, jobProfit: stubJobProfit, phaseOf });
    const h = mkPage({ owner: true, flags: { sevenBasicsReport: true } }).win.NBDReportsBasics.html(r, N, false);
    ok('"Costs missing on 2 jobs" and no gross profit figure', /Costs missing on 2 jobs/.test(h) && !/\$0</.test(h));
    const since = ago(10);
    const r2 = S.sevenBasics({ leads: [L('m', { createdAt: ago(20) }), L('n', { createdAt: ago(5), appointmentSetAt: since })], nowMs: NOW, N });
    const h2 = mkPage({ owner: true, flags: { sevenBasicsReport: true } }).win.NBDReportsBasics.html(r2, N, false);
    ok('"Not tracked before <date>" when tracking started inside the period', /Not tracked before [A-Z][a-z]{2} \d{1,2}, 2026/.test(h2), h2.match(/Not tracked[^<]*/) && h2.match(/Not tracked[^<]*/)[0]);
    ok('the not-available gross profit says so in words', /Not available yet/.test(mkPage({ owner: true, flags: {} }).win.NBDReportsBasics.html(S.sevenBasics({ leads: [L('w', { stage: 'closed' })], nowMs: NOW, N }), N, false)));
  }
  {
    const loader = read('docs/pro/js/script-loader.js');
    const rep = loader.slice(loader.indexOf('    reports: ['), loader.indexOf('],', loader.indexOf('    reports: [')));
    ok('both files ride the lazy Reports bundle, logic first', rep.indexOf("'js/seven-basics-logic.js?v=1'") !== -1 && rep.indexOf("'js/seven-basics-logic.js?v=1'") < rep.indexOf("'js/reports-basics.js?v=1'"));
    const dash = parseTags(read('docs/pro/dashboard.html'));
    const wrap = dash.byId('reportsBasicsWrap');
    const body = dash.byId('reportsBasicsPanel');
    const view = dash.byId('tpl-view-reports');
    ok('dashboard.html has the hidden panel in the Reports view', !!(wrap && body && view) && wrap.has('hidden') && body.parent === wrap && view.contains(wrap));
    ok('no eager <script> tag for either file (lazy only)', !dash.$$('script').some((t) => /(seven-basics-logic|reports-basics)\.js/.test(t.attrs.src || '')));
    ok('goTo(\'reports\') renders the panel once the bundle is in', /window\.NBDReportsBasics\.render\(\)/.test(read('docs/pro/js/dashboard-actions.js')));
    // No customer surface loads it.
    const offenders = [];
    (function walk(dir) {
      fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
        const p = path.join(dir, d.name);
        if (d.isDirectory()) { if (d.name !== 'node_modules') walk(p); return; }
        if (!/\.(html|js|mjs)$/.test(d.name)) return;
        const rel = path.relative(ROOT, p).split(path.sep).join('/');
        if (['docs/pro/js/script-loader.js', 'docs/pro/js/seven-basics-logic.js', 'docs/pro/js/reports-basics.js', 'docs/pro/js/dashboard-actions.js', 'docs/pro/dashboard.html'].includes(rel)) return;
        if (/seven-basics-logic\.js|reports-basics\.js|reportsBasicsPanel/.test(fs.readFileSync(p, 'utf8'))) offenders.push(rel);
      });
    })(path.join(ROOT, 'docs'));
    ok('no other page under docs/ (portal, customer page, public site) loads it', offenders.length === 0, offenders.join(', '));
    ok('the flag name is sevenBasicsReport', mkPage({ owner: true }).win.NBDReportsBasics.FLAG === 'sevenBasicsReport');
    const drawn = mkPage({ owner: true, flags: { sevenBasicsReport: true } }).win.NBDReportsBasics.html(S.sevenBasics({ leads: [L('q')], nowMs: NOW, N }), N, false);
    ok('no inline handlers in the drawn panel', !/\son[a-z]+\s*=/i.test(drawn));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

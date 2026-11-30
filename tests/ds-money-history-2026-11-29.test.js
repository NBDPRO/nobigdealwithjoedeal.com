#!/usr/bin/env node
/**
 * tests/ds-money-history-2026-11-29.test.js
 *
 * The money tab, audit 2026-11-29 expansion 5 (docs/pro/daily-success/js/money-logic.js + money-ui.js):
 *   - a saved balance change is kept with its date instead of overwriting the last one (is the debt really falling?)
 *   - bills and cards take a due day; what is due in the next 7 days
 *   - the paycheck plan as a payday tick list
 * and none of it changes the plan's own numbers (integer cents, the same lines). Pure rules by table, then money-ui.js run
 * in a vm through its real handlers: type a new balance, tap Save, tick a line.
 *
 * Run: node tests/ds-money-history-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const M = require(path.join(DS, 'js', 'money-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lastPoint = (h) => (h.length ? h[h.length - 1].c : null);
const base = () => ({
  pay: { amountCents: 150000, freq: 'biweekly' },
  bills: [{ name: 'Rent', monthlyCents: 120000 }, { name: 'Phone', monthlyCents: 8000 }],
  cards: [{ name: 'Apple', balanceCents: 100000, aprPct: 19, minCents: 3500 }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000 }],
  subs: [{ name: 'Netflix', monthlyCents: 1599 }, { name: 'Storage', monthlyCents: 12000, keep: false }],
  saves: [{ name: 'Roth IRA', monthlyCents: 10000 }],
  fund: { balanceCents: 90000, targetCents: 100000 }, bufferWeeklyCents: 7500,
});

console.log('\nA. a due day is a day of the month, or nothing');
[[1, 1], [31, 31], ['15', 15], [' 7 ', 7], [0, 0], [32, 0], [-3, 0], ['1.5', 0], [15.5, 0], ['', 0], [null, 0], [undefined, 0], ['7th', 0], ['abc', 0], [true, 0], [NaN, 0]]
  .forEach(([v, want]) => ok('dueDay(' + JSON.stringify(v) + ') = ' + want, M.dueDay(v) === want, M.dueDay(v)));

console.log('\nB. the store: old plans still load, new fields are never trusted');
{
  const old = M.normalize(base());
  ok('a plan saved before this change loads with empty history, no due days, no payday list', eq(old.hist, { debt: [], fund: [] }) && eq(old.payday, { dk: '', done: [], log: [] }) && old.bills.every((b) => b.dueDay === 0) && old.cards.every((c) => c.dueDay === 0 && eq(c.hist, [])), old);
  const rich = Object.assign(base(), {
    hist: { debt: [{ d: '2026-11-12', c: 400000 }], fund: 'junk' }, payday: { dk: '2026-11-27', done: ['bills', 'bills', 7, '', 'x'.repeat(81), 'extra'], log: [{ d: '2026-11-13', n: 6, of: 7 }, { d: 'nope', n: 1, of: 1 }] },
  });
  rich.bills[0].dueDay = 1; rich.cards[1].dueDay = '15'; rich.cards[1].hist = [{ d: '2026-11-12', c: 300000 }];
  const n = M.normalize(rich);
  ok('due days, history and the payday list survive a normalize', n.bills[0].dueDay === 1 && n.cards[1].dueDay === 15 && eq(n.cards[1].hist, [{ d: '2026-11-12', c: 300000 }]) && eq(n.hist, { debt: [{ d: '2026-11-12', c: 400000 }], fund: [] }), n);
  ok('the payday list: ticks de-duplicated, junk dropped, only real log days', eq(n.payday, { dk: '2026-11-27', done: ['bills', 'extra'], log: [{ d: '2026-11-13', n: 6, of: 7 }] }), n.payday);
  ok('ticks without a start day are dropped', eq(M.normalize({ payday: { done: ['bills'] } }).payday.done, []));
  ok('normalizing twice changes nothing', eq(M.normalize(n), n));
  // the plan's own numbers do not move
  ok('the paycheck plan is byte-identical with and without the new fields', eq(M.plan(rich), M.plan(base())));
  ok('...and so is what the Finance Board reads', eq(M.boardView(rich), M.boardView(base())));
  const pts = M.normHist([{ d: '2026-11-20', c: 5 }, { d: '2026-11-01', c: 9.6 }, { d: '2026-11-20', c: 7 }, { d: '2026-02-30', c: 1 }, { d: '2026-11-02', c: -1 }, { d: '2026-11-03', c: '12' }, { d: '2026-11-04', c: null }, { d: '2026-11-05', c: NaN }, null, { d: '2026-11-06', c: 0 }]);
  ok('history points: real days, whole cents >= 0 (a real 0 is kept), one per day (the last wins), oldest first', eq(pts, [{ d: '2026-11-01', c: 10 }, { d: '2026-11-06', c: 0 }, { d: '2026-11-20', c: 7 }]), pts);
  const many = []; for (let i = 0; i < 450; i++) many.push({ d: M.addDays('2025-01-01', i), c: i });
  ok('a series is capped at its newest 400 points', M.normHist(many).length === 400 && M.normHist(many)[0].c === 50 && M.normHist(many)[399].c === 449);
  ok('junk is an empty series', eq(M.normHist(null), []) && eq(M.normHist('x'), []) && eq(M.normHist({}), []));
}

console.log('\nC. the balances a plan already holds become the first dated points');
{
  const s = M.seedHistory(base(), '2026-11-12', '2026-11-29');
  ok('each card with a balance, the total and the fund get a point on the day the plan was last saved',
    eq(s.cards.map((c) => c.hist), [[{ d: '2026-11-12', c: 100000 }], [{ d: '2026-11-12', c: 300000 }]]) && eq(s.hist, { debt: [{ d: '2026-11-12', c: 400000 }], fund: [{ d: '2026-11-12', c: 90000 }] }), s);
  [['', 'the saved day is unknown'], ['nope', 'the saved day is not a date'], ['2026-11-30', 'the saved day is after today (a clock change)']]
    .forEach(([dk, why]) => ok('nothing is seeded when ' + why, eq(M.seedHistory(base(), dk, '2026-11-29'), M.normalize(base()))));
  ok('a series that already has points is left alone', eq(M.seedHistory(s, '2026-11-20', '2026-11-29'), s));
  const zero = base(); zero.cards[0].balanceCents = 0; zero.fund.balanceCents = 0;
  const z = M.seedHistory(zero, '2026-11-12', '2026-11-29');
  ok('a zero balance starts no series', eq(z.cards[0].hist, []) && eq(z.hist.fund, []) && eq(z.hist.debt, [{ d: '2026-11-12', c: 300000 }]));
}

console.log('\nD. saving a changed balance adds a dated point instead of overwriting the last one');
{
  // the plan was last saved Nov 12; on Nov 29 Chase is edited from $3,000 to $2,650
  const draft = M.seedHistory(base(), '2026-11-12', '2026-11-29');
  draft.cards[1].balanceCents = 265000;
  const saved = M.stampHistory(draft, '2026-11-29');
  ok('Chase keeps the old point and gains today\'s', eq(saved.cards[1].hist, [{ d: '2026-11-12', c: 300000 }, { d: '2026-11-29', c: 265000 }]), saved.cards[1].hist);
  ok('the card that did not change gains nothing', eq(saved.cards[0].hist, [{ d: '2026-11-12', c: 100000 }]));
  ok('the total follows: $4,000 then $3,650', eq(saved.hist.debt, [{ d: '2026-11-12', c: 400000 }, { d: '2026-11-29', c: 365000 }]));
  ok('the fund did not change: no new point', eq(saved.hist.fund, [{ d: '2026-11-12', c: 90000 }]));
  ok('the trend says so: down $350 since Nov 12', eq(M.trend(saved.hist.debt), { startCents: 400000, startDk: '2026-11-12', nowCents: 365000, nowDk: '2026-11-29', deltaCents: -35000, points: 2 }));
  // a second save the same day replaces the day's point
  const again = JSON.parse(JSON.stringify(saved)); again.cards[1].balanceCents = 260000;
  const s2 = M.stampHistory(again, '2026-11-29');
  ok('a second save the same day replaces that day\'s point (one point per day)', eq(s2.cards[1].hist, [{ d: '2026-11-12', c: 300000 }, { d: '2026-11-29', c: 260000 }]) && s2.hist.debt.length === 2 && s2.hist.debt[1].c === 360000);
  ok('saving with nothing changed adds nothing', eq(M.stampHistory(saved, '2026-12-05'), saved));
  // paid off, then removed
  const paid = JSON.parse(JSON.stringify(saved)); paid.cards[0].balanceCents = 0;
  const s3 = M.stampHistory(paid, '2026-12-10');
  ok('a card paid to $0 records the $0', eq(s3.cards[0].hist.slice(-1), [{ d: '2026-12-10', c: 0 }]) && s3.hist.debt.slice(-1)[0].c === 265000);
  const gone = JSON.parse(JSON.stringify(s3)); gone.cards.splice(0, 1);
  const s4 = M.stampHistory(gone, '2026-12-20');
  ok('removing the paid-off card keeps the total\'s history', eq(s4.hist.debt, s3.hist.debt) && s4.cards.length === 1);
  // review fix: a card that still has a balance is taken out of the plan (closed, moved, a duplicate). That is not a payment.
  {
    const two = () => M.seedHistory({ pay: { amountCents: 150000, freq: 'biweekly' }, cards: [{ name: 'A', balanceCents: 500000, aprPct: 20, minCents: 5000 }, { name: 'B', balanceCents: 300000, aprPct: 25, minCents: 5000 }] }, '2026-10-01', '2026-11-29');
    ok('two cards seeded Oct 1: the total starts at $8,000', eq(two().hist.debt, [{ d: '2026-10-01', c: 800000 }]));
    const less = two(); less.cards.splice(1, 1);
    const r = M.stampHistory(less, '2026-11-29');
    ok('removing a card that still owed $3,000 is not $3,000 paid down: the total is rebuilt from the card that is left', eq(r.hist.debt, [{ d: '2026-10-01', c: 500000 }]), r.hist.debt);
    ok('...so there is no trend to brag about and no pace', M.trend(r.hist.debt).deltaCents === 0 && M.trend(r.hist.debt).points === 1 && M.pace(r.hist.debt) === null);
    const pays = JSON.parse(JSON.stringify(r)); pays.cards[0].balanceCents = 450000;
    const r2 = M.stampHistory(pays, '2026-12-15');
    ok('a real payment after that still counts: down $500 since Oct 1', eq(r2.hist.debt, [{ d: '2026-10-01', c: 500000 }, { d: '2026-12-15', c: 450000 }]) && M.trend(r2.hist.debt).deltaCents === -50000);
    // removed in the same save as a payment on the other card
    const both = two(); both.cards.splice(1, 1); both.cards[0].balanceCents = 480000;
    const r3 = M.stampHistory(both, '2026-11-29');
    ok('a card removed in the same save as a $200 payment on the other: down $200, not $3,200', eq(r3.hist.debt, [{ d: '2026-10-01', c: 500000 }, { d: '2026-11-29', c: 480000 }]), r3.hist.debt);
    const none = two(); none.cards = [];
    ok('removing every card leaves no total series (not a drop to $0)', eq(M.stampHistory(none, '2026-11-29').hist.debt, []));
    // a card new to the plan is debt from its first dated balance (never hidden, so a balance transfer nets out)
    const moved = two(); moved.cards[0].balanceCents = 200000; moved.cards.push({ name: 'C', balanceCents: 300000, aprPct: 0, minCents: 3000 });
    ok('a balance moved onto a new card nets to no change in the total', eq(M.stampHistory(moved, '2026-11-29').hist.debt, [{ d: '2026-10-01', c: 800000 }]), M.stampHistory(moved, '2026-11-29').hist.debt);
    // debtSeries on its own
    ok('debtSeries: the sum of each card on each dated day, a day kept only when the total moved', eq(M.debtSeries([{ hist: [{ d: '2026-10-01', c: 500 }, { d: '2026-10-20', c: 400 }] }, { hist: [{ d: '2026-10-10', c: 300 }, { d: '2026-10-20', c: 400 }, { d: '2026-11-01', c: 0 }] }]),
      [{ d: '2026-10-01', c: 500 }, { d: '2026-10-10', c: 800 }, { d: '2026-11-01', c: 400 }]));
    ok('debtSeries: junk and undated cards are an empty series', eq(M.debtSeries(null), []) && eq(M.debtSeries([{ hist: [] }, null, { hist: 'x' }]), []));
    // second review: a card taken out in the same save as a card put in (a balance transfer to a new card and the old one
    // closed, or a row deleted and typed again). The rebuild must not read the new card as debt that appeared today.
    const swap = two(); swap.cards.splice(1, 1); swap.cards.push({ name: 'Citi 0%', balanceCents: 300000, aprPct: 0, minCents: 3000 });
    const rs = M.stampHistory(swap, '2026-11-29');
    ok('old card closed and its $3,000 moved to a new card in one save: no change, not up $3,000', eq(rs.hist.debt, [{ d: '2026-10-01', c: 800000 }]) && M.trend(rs.hist.debt).deltaCents === 0, rs.hist.debt);
    ok('...the new card\'s own history still starts today', eq(rs.cards[1].hist, [{ d: '2026-11-29', c: 300000 }]), rs.cards[1].hist);
    const again = two(); const b = again.cards.splice(1, 1)[0]; again.cards.push({ name: b.name, balanceCents: b.balanceCents, aprPct: b.aprPct, minCents: b.minCents });
    ok('a card deleted and typed in again: no change', eq(M.stampHistory(again, '2026-11-29').hist.debt, [{ d: '2026-10-01', c: 800000 }]), M.stampHistory(again, '2026-11-29').hist.debt);
    const swapPay = two(); swapPay.cards.splice(1, 1); swapPay.cards[0].balanceCents = 480000; swapPay.cards.push({ name: 'Citi 0%', balanceCents: 300000, aprPct: 0, minCents: 3000 });
    ok('the same swap with a $200 payment on the card that stayed: down $200', M.trend(M.stampHistory(swapPay, '2026-11-29').hist.debt).deltaCents === -20000, M.stampHistory(swapPay, '2026-11-29').hist.debt);
    // third review: every old card consolidated onto one new card is a transfer too, and keeps its history (it used to start
    // the total again today, which dropped every dated day before it)
    const allNew = two(); allNew.cards = [{ name: 'Citi 0%', balanceCents: 800000, aprPct: 0, minCents: 8000 }];
    ok('every old card swapped for one new card holding the same total: the history is kept, no change', eq(M.stampHistory(allNew, '2026-11-29').hist.debt, [{ d: '2026-10-01', c: 800000 }]), M.stampHistory(allNew, '2026-11-29').hist.debt);
    ok('debtSeries with a card owed from the start: it counts from the first dated day', eq(M.debtSeries([{ hist: [{ d: '2026-10-01', c: 500 }] }], [{ hist: [{ d: '2026-11-29', c: 300 }] }]), [{ d: '2026-10-01', c: 800 }]));
  }
  // third review: a card taken out keeps the paydown already recorded, and a new card only takes up what was taken out
  {
    // Chase was paid from $5,000 (Oct 1) to $3,000 (Nov 1); Apple $5,000 since Oct 1. The stored total: $10,000 then $8,000.
    const paid = () => M.normalize({ pay: { amountCents: 150000, freq: 'biweekly' },
      cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500, hist: [{ d: '2026-10-01', c: 500000 }] }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, hist: [{ d: '2026-10-01', c: 500000 }, { d: '2026-11-01', c: 300000 }] }],
      hist: { debt: [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }] } });
    const swapTo = (cents, prev) => { const x = paid(); x.cards.splice(1, 1); x.cards.push({ name: 'New', balanceCents: cents, aprPct: 0, minCents: 3000 }); return M.stampHistory(x, '2026-11-29', prev); };
    [[null, 'without the stored plan'], [paid(), 'with the stored plan (what the screen passes)']].forEach(([prev, how]) => {
      const t = swapTo(300000, prev);
      ok('Chase closed and its $3,000 moved to a new card (' + how + '): the $2,000 paid since Oct 1 is kept', eq(t.hist.debt, [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }]) && M.trend(t.hist.debt, '2026-10-01').deltaCents === -200000, t.hist.debt);
      const big = swapTo(900000, prev);
      ok('Chase ($3,000) closed and a $9,000 payment plan added in one save (' + how + '): $10,000 on Oct 1, $14,000 now, up $4,000', eq(big.hist.debt, [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }, { d: '2026-11-29', c: 1400000 }]) && M.trend(big.hist.debt, '2026-10-01').deltaCents === 400000, big.hist.debt);
      const part = swapTo(100000, prev);
      ok('only $1,000 of the $3,000 moved (' + how + '): a third of Chase\'s paydown is kept, the other $2,000 is not read as paid', M.trend(part.hist.debt, '2026-10-01').deltaCents === -66667 && part.hist.debt[part.hist.debt.length - 1].c === 600000, part.hist.debt);
      const gone = paid(); gone.cards.splice(1, 1);
      const g = M.stampHistory(gone, '2026-11-29', prev);
      ok('Chase removed with nothing moved (' + how + '): no change since Oct 1 (not $5,000 down)', M.trend(g.hist.debt, '2026-10-01').deltaCents === 0 && lastPoint(g.hist.debt) === 500000, g.hist.debt);
    });
    // a card that sat in the plan at $0 (undated) gets a balance in the same save: it too can only take up the removed balance
    const zero = paid(); zero.cards.push({ name: 'Discover', balanceCents: 0, aprPct: 22, minCents: 0 });
    const zs = M.stampHistory(zero, '2026-11-01');
    ok('a $0 card in the plan stays undated', eq(zs.cards[2].hist, []) && eq(zs.hist.debt, paid().hist.debt));
    const zt = JSON.parse(JSON.stringify(zs)); zt.cards.splice(1, 1); zt.cards[1].balanceCents = 900000;
    ok('$9,000 typed into that $0 card while Chase ($3,000) is closed: only $3,000 is a transfer, up $4,000 since Oct 1', M.trend(M.stampHistory(zt, '2026-11-29', zs).hist.debt, '2026-10-01').deltaCents === 400000, M.stampHistory(zt, '2026-11-29', zs).hist.debt);
    const zn = JSON.parse(JSON.stringify(zs)); zn.cards[2].balanceCents = 900000;
    ok('...and with nothing closed, the $9,000 is new debt from today: up $7,000 since Oct 1', eq(M.stampHistory(zn, '2026-11-29', zs).hist.debt.slice(-1), [{ d: '2026-11-29', c: 1700000 }]) && M.trend(M.stampHistory(zn, '2026-11-29', zs).hist.debt, '2026-10-01').deltaCents === 700000);
    // a card paid to $0 and removed earlier keeps its payoff when another card is taken out later (the total is not rebuilt)
    const earlier = M.normalize({ pay: { amountCents: 150000, freq: 'biweekly' },
      cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500, hist: [{ d: '2026-10-01', c: 500000 }] }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, hist: [{ d: '2026-10-01', c: 300000 }] }],
      hist: { debt: [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }] } });   // a $2,000 card paid off Nov 1 and removed since
    const later = JSON.parse(JSON.stringify(earlier)); later.cards.splice(1, 1);
    const lr = M.stampHistory(later, '2026-11-29', earlier);
    ok('the $2,000 card paid off and removed earlier stays paid when Chase is taken out later: down $2,000 since Oct 1', eq(lr.hist.debt, [{ d: '2026-10-01', c: 700000 }, { d: '2026-11-01', c: 500000 }]), lr.hist.debt);
    // a stored total that does not add up to the stored plan (another device changed it) is rebuilt from the cards
    const odd = JSON.parse(JSON.stringify(later)); odd.hist.debt = [{ d: '2026-10-01', c: 1234500 }];
    ok('a stored total that does not add up to the stored plan is rebuilt from the cards', eq(M.stampHistory(odd, '2026-11-29', earlier).hist.debt, [{ d: '2026-10-01', c: 500000 }]), M.stampHistory(odd, '2026-11-29', earlier).hist.debt);
  }
  ok('a first save with no known earlier day starts the series today', eq(M.stampHistory(base(), '2026-11-29').hist.debt, [{ d: '2026-11-29', c: 400000 }]));
  ok('a bad "today" stamps nothing', eq(M.stampHistory(draft, 'nope'), M.normalize(draft)));
  ok('the input is not mutated', draft.cards[1].hist.length === 1);
  ok('history does not change the plan', eq(M.plan(saved), M.plan(Object.assign(base(), { cards: [base().cards[0], Object.assign(base().cards[1], { balanceCents: 265000 })] }))));
}

console.log('\nE. trend and real pace');
{
  const h = [{ d: '2026-08-01', c: 500000 }, { d: '2026-09-15', c: 460000 }, { d: '2026-11-01', c: 400000 }, { d: '2026-11-29', c: 380000 }];
  ok('no points: no trend', M.trend([]) === null && M.trend(null) === null);
  ok('one point: where it stands, no change', eq(M.trend([h[0]]), { startCents: 500000, startDk: '2026-08-01', nowCents: 500000, nowDk: '2026-08-01', deltaCents: 0, points: 1 }));
  ok('the whole series by default', M.trend(h).deltaCents === -120000 && M.trend(h).startDk === '2026-08-01');
  [['2026-09-15', 460000, 'a point on that day'], ['2026-10-01', 460000, 'the last point before that day'], ['2026-07-01', 500000, 'before the series: the first point'], ['nope', 500000, 'a bad date: the first point']]
    .forEach(([since, want, label]) => ok('since ' + since + ' starts from ' + label, M.trend(h, since).startCents === want, M.trend(h, since)));
  // pace: measured from the earliest point inside the last 90 days (Sep 15) to Nov 29 = 75 days, $800 down → $320 a month
  const p = M.pace(h);
  ok('pace over the last 90 days: $800 down in 75 days = $320 a month, 12 months to go', eq(p, { perMonthCents: 32000, monthsLeft: 12, days: 75, fromDk: '2026-09-15' }), p);
  [
    [[{ d: '2026-05-01', c: 200000 }, { d: '2026-06-02', c: 180000 }, { d: '2026-11-29', c: 120000 }], { perMonthCents: 10000, monthsLeft: 12, days: 180, fromDk: '2026-06-02' }, 'nothing else in the last 90 days: from the newest older point'],
    [[{ d: '2026-09-15', c: 150000 }, { d: '2026-11-25', c: 90000 }, { d: '2026-11-29', c: 100000 }], { perMonthCents: 20000, monthsLeft: 5, days: 75, fromDk: '2026-09-15' }, 'a point from four days ago is not the baseline'],
    [[{ d: '2026-11-01', c: 100000 }], null, 'one point'],
    [[{ d: '2026-11-20', c: 100000 }, { d: '2026-11-29', c: 90000 }], null, 'two points nine days apart'],
    [[{ d: '2026-11-01', c: 100000 }, { d: '2026-11-15', c: 100000 }], { perMonthCents: 0, monthsLeft: null, days: 14, fromDk: '2026-11-01' }, 'flat for 14 days'],
    [[{ d: '2026-10-30', c: 100000 }, { d: '2026-11-29', c: 115000 }], { perMonthCents: -15000, monthsLeft: null, days: 30, fromDk: '2026-10-30' }, 'rising'],
    [[{ d: '2026-10-30', c: 100000 }, { d: '2026-11-29', c: 0 }], { perMonthCents: 100000, monthsLeft: 0, days: 30, fromDk: '2026-10-30' }, 'paid off'],
    [[{ d: '2026-10-30', c: 100000 }, { d: '2026-11-29', c: 70001 }], { perMonthCents: 29999, monthsLeft: 3, days: 30, fromDk: '2026-10-30' }, 'months to go round up'],
  ].forEach(([hist, want, label]) => ok('pace, ' + label, eq(M.pace(hist), want), M.pace(hist)));
  const plan = M.plan(base());
  [
    [plan, null, /^Plan: debt-free in ~\d+ months\. Two dated balances at least two weeks apart show your real pace\.$/],
    [plan, { perMonthCents: 32000, monthsLeft: 12, days: 75 }, /^Plan: debt-free in ~\d+ months\. Real pace: down about \$320 a month over the last 75 days, ~12 months to go\.$/],
    [plan, { perMonthCents: 32386, monthsLeft: 11, days: 88 }, /Real pace: down about \$324 a month over the last 88 days, ~11 months to go\.$/],   // "about" is to the dollar
    [plan, { perMonthCents: -14949, monthsLeft: null, days: 30 }, /Real pace: up about \$149 a month over the last 30 days\. The debt is growing\.$/],
    [plan, { perMonthCents: 0, monthsLeft: null, days: 14 }, /Real pace: flat over the last 14 days\.$/],
    [plan, { perMonthCents: -15000, monthsLeft: null, days: 30 }, /Real pace: up about \$150 a month over the last 30 days\. The debt is growing\.$/],
    [plan, { perMonthCents: 100000, monthsLeft: 0, days: 30 }, /^Card debt is at \$0\.$/],
    [M.plan(Object.assign(base(), { cards: [] })), null, /^No card debt\.$/],
    [M.plan(Object.assign(base(), { cards: [{ name: 'Z', balanceCents: 1000000, aprPct: 30, minCents: 1000 }], pay: { amountCents: 60000, freq: 'biweekly' } })), { perMonthCents: 5000, monthsLeft: 200, days: 30 }, /^Plan: not paid off at this pace\. Real pace: down about \$50 a month/],
  ].forEach(([pl, pc, re]) => ok('pace line: ' + M.paceLine(pl, pc), re.test(M.paceLine(pl, pc))));
  ok('a missing plan does not throw', M.paceLine(null, null) === 'No card debt.');
}

console.log('\nF. the chart line');
{
  ok('under two points there is no line', M.sparkPoints([], 120, 32) === '' && M.sparkPoints([{ d: '2026-11-01', c: 5 }], 120, 32) === '');
  const pts = M.sparkPoints([{ d: '2026-11-01', c: 400000 }, { d: '2026-11-08', c: 300000 }, { d: '2026-11-29', c: 200000 }], 120, 32).split(' ').map((p) => p.split(',').map(Number));
  ok('x runs by date from 2 to width - 2, y from the top (highest) to the bottom (lowest)', eq(pts[0], [2, 2]) && eq(pts[2], [118, 30]) && pts[1][0] === 31 && pts[1][1] === 16, pts);
  ok('a flat series is a flat line inside the box', M.sparkPoints([{ d: '2026-11-01', c: 7 }, { d: '2026-11-29', c: 7 }], 120, 32) === '2.0,30.0 118.0,30.0');
  ok('only digits, dots, commas and spaces ever come out', /^[0-9., ]+$/.test(M.sparkPoints([{ d: '2026-01-01', c: 0 }, { d: '2026-06-01', c: 99999999 }, { d: '2026-11-29', c: 5 }])));
}

console.log('\nG. the next time a due day comes round');
[
  [15, '2026-11-15', '2026-11-15', 'due today counts'],
  [15, '2026-11-10', '2026-11-15', 'later this month'],
  [15, '2026-11-16', '2026-12-15', 'already past: next month'],
  [31, '2026-11-10', '2026-11-30', 'the 31st in a 30-day month is the 30th'],
  [31, '2026-11-30', '2026-11-30', '...and it is due on that last day'],
  [30, '2026-02-10', '2026-02-28', 'February, not a leap year'],
  [29, '2028-02-10', '2028-02-29', 'February, leap year'],
  [31, '2026-01-31', '2026-01-31', 'the 31st of a 31-day month'],
  [1, '2026-12-15', '2027-01-01', 'December rolls into January'],
  [31, '2026-02-28', '2026-02-28', 'the 31st, on the last day of February'],
  [0, '2026-11-10', '', 'no due day'],
  [40, '2026-11-10', '', 'not a day of the month'],
  [15, 'nope', '', 'a bad today'],
].forEach(([day, today, want, label]) => ok(label + ': day ' + day + ' from ' + today + ' → ' + (want || 'nothing'), M.nextDue(day, today) === want, M.nextDue(day, today)));

console.log('\nH. due in the next 7 days');
{
  const m = base();
  m.bills[0].dueDay = 1;                       // Rent, Dec 1  (in 2 days from Nov 29)
  m.bills[1].dueDay = 7;                       // Phone, Dec 7 (in 8 days: outside)
  m.bills.push({ name: 'Insurance', monthlyCents: 15000, dueDay: 6 });   // Dec 6: in 7 days, the edge
  m.bills.push({ name: 'Water', monthlyCents: 0, dueDay: 29 });          // today, no amount typed
  m.cards[0].dueDay = 3;                       // Apple, minimum $35
  m.cards[1].dueDay = 3;                       // Chase, minimum $90: same day, the bigger one first
  m.cards.push({ name: 'Paid off', balanceCents: 0, minCents: 2500, dueDay: 30 });
  m.cards.push({ name: 'Small', balanceCents: 1200, minCents: 2500, dueDay: 30 });   // owes less than its minimum
  const due = M.dueSoon(m, '2026-11-29');
  ok('today through day 7, soonest first, the larger amount first on a shared day',
    eq(due.map((d) => [d.name, d.kind, d.cents, d.dk, d.inDays]), [['Water', 'bill', 0, '2026-11-29', 0], ['Small', 'card', 1200, '2026-11-30', 1], ['Rent', 'bill', 120000, '2026-12-01', 2], ['Chase', 'card', 9000, '2026-12-03', 4], ['Apple', 'card', 3500, '2026-12-03', 4], ['Insurance', 'bill', 15000, '2026-12-06', 7]]), due);
  ok('a card with no balance owes no minimum', !due.some((d) => d.name === 'Paid off'));
  ok('a card that owes less than its minimum is due what it owes', due.find((d) => d.name === 'Small').cents === 1200);
  ok('day 8 is outside the week', !due.some((d) => d.name === 'Phone') && M.dueSoon(m, '2026-11-29', 8).some((d) => d.name === 'Phone'));
  ok('a window of 0 days is today only', eq(M.dueSoon(m, '2026-11-29', 0).map((d) => d.name), ['Water']));
  ok('each row has its key (kind, name, due date) and is not paid yet', due.every((d) => d.key === d.kind + ':' + d.name + ':' + d.dk && d.paid === false) && due[3].key === 'card:Chase:2026-12-03', due.map((d) => d.key));
  // review fix: a payment can be marked paid, so the reminder ends
  const paid = M.markPaid(m, 'card:Chase:2026-12-03', true, '2026-11-29');
  ok('marking Chase paid for Dec 3 saves its key', eq(paid.paid, ['card:Chase:2026-12-03']));
  ok('...and dueSoon says it is paid; nothing else is', M.dueSoon(paid, '2026-11-29').filter((d) => d.paid).map((d) => d.key).join() === 'card:Chase:2026-12-03');
  ok('next month the same card is due again, unpaid', M.dueSoon(paid, '2026-12-28').some((d) => d.name === 'Chase' && d.dk === '2027-01-03' && !d.paid));
  ok('unmarking it brings the reminder back', eq(M.markPaid(paid, 'card:Chase:2026-12-03', false, '2026-11-29').paid, []));
  ok('marking twice keeps one key', eq(M.markPaid(paid, 'card:Chase:2026-12-03', true, '2026-11-29').paid, ['card:Chase:2026-12-03']));
  ok('marks for due dates more than 40 days back are dropped on the next mark', eq(M.markPaid(paid, 'bill:Rent:2027-01-01', true, '2027-01-12').paid, ['card:Chase:2026-12-03', 'bill:Rent:2027-01-01']) && eq(M.markPaid(paid, 'bill:Rent:2027-01-01', true, '2027-01-13').paid, ['bill:Rent:2027-01-01']));
  ok('the stored marks are never trusted: strings ending in a real day only, de-duplicated, at most 60', eq(M.normalize({ paid: ['bill:A:2026-12-01', 'bill:A:2026-12-01', 'x', 7, null, 'bill:B:2026-02-30', 'y'.repeat(101) + '2026-12-01'] }).paid, ['bill:A:2026-12-01']) && M.normalize({ paid: Array.from({ length: 70 }, (_, i) => 'bill:' + i + ':2026-12-01') }).paid.length === 60);
  ok('a paid mark does not change the plan', eq(M.plan(paid), M.plan(m)));
  ok('no due days: nothing', eq(M.dueSoon(base(), '2026-11-29'), []));
  ok('a bad today: nothing', eq(M.dueSoon(m, 'nope'), []));
}

console.log('\nI. the payday checklist');
{
  const plan = M.plan(base());
  const pd = M.payday(base(), '2026-11-29');
  ok('the list is the plan: the same lines, the same cents, in the same order', eq(pd.items.map((i) => [i.label, i.cents]), plan.lines.map((l) => [l.label, l.cents])) && pd.of === plan.lines.length && pd.done === 0 && pd.dk === '');
  ok('its cents add up to the plan\'s assigned total exactly', pd.items.reduce((s, i) => s + i.cents, 0) === plan.assignedCents);
  ok('each line has its own key (an auto-save by its name)', new Set(pd.items.map((i) => i.key)).size === pd.items.length && eq(pd.items.map((i) => i.key), ['bills', 'minimums', 'subs', 'save:Roth IRA (auto-save)', 'buffer', 'fund', 'extra']), pd.items.map((i) => i.key));
  let m = M.paydayTick(base(), 'bills', true, '2026-11-27');
  ok('the first tick starts the list that day', eq(m.payday, { dk: '2026-11-27', done: ['bills'], log: [] }));
  m = M.paydayTick(m, 'extra', true, '2026-11-29');
  ok('a later tick keeps the start day', eq(m.payday, { dk: '2026-11-27', done: ['bills', 'extra'], log: [] }) && M.payday(m, '2026-11-29').done === 2);
  ok('ticking the same line twice counts once', M.paydayTick(m, 'bills', true, '2026-11-29').payday.done.filter((k) => k === 'bills').length === 1);
  ok('unticking removes it', eq(M.paydayTick(m, 'bills', false, '2026-11-29').payday.done, ['extra']));
  ok('the ticks ride through a normalize (they are part of the saved plan)', eq(M.normalize(m).payday, m.payday));
  ok('a tick for a line the plan no longer has is not counted', M.payday(Object.assign(JSON.parse(JSON.stringify(m)), { cards: [] }), '2026-11-29').done === 1);
  [['weekly', 6, false], ['weekly', 7, true], ['biweekly', 13, false], ['biweekly', 14, true], ['semimonthly', 14, false], ['semimonthly', 15, true], ['monthly', 27, false], ['monthly', 28, true]].forEach(([freq, age, want]) => {
    const x = M.paydayTick(Object.assign(base(), { pay: { amountCents: 150000, freq } }), 'bills', true, '2026-11-01');
    ok(freq + ': a list ' + age + ' days old is ' + (want ? '' : 'not ') + 'behind', M.payday(x, M.addDays('2026-11-01', age)).stale === want);
  });
  ok('a list that was never started is not behind', M.payday(base(), '2026-11-29').stale === false);
  const next = M.paydayStart(m, '2026-12-11');
  ok('the next paycheck: ticks clear, dated today, the old one logged as 2 of 7', eq(next.payday, { dk: '2026-12-11', done: [], log: [{ d: '2026-11-27', n: 2, of: 7 }] }) && eq(M.payday(next, '2026-12-11').last, { d: '2026-11-27', n: 2, of: 7 }), next.payday);
  ok('starting again with nothing ticked logs nothing', eq(M.paydayStart(next, '2026-12-11').payday, next.payday) && eq(M.paydayStart(base(), '2026-12-11').payday, { dk: '2026-12-11', done: [], log: [] }));
  ok('ticking does not change the plan', eq(M.plan(m), plan));
  let exact = true;
  for (let i = 0; i < 200 && exact; i++) {
    const r = (k) => Math.floor(Math.random() * k);
    const x = { pay: { amountCents: 50000 + r(400000), freq: ['weekly', 'biweekly', 'semimonthly', 'monthly'][r(4)] }, bills: [{ name: 'B', monthlyCents: r(200000), dueDay: r(32) }],
      cards: r(2) ? [{ name: 'C', balanceCents: r(900000), aprPct: r(30), minCents: r(20000), dueDay: r(32) }] : [], subs: [{ name: 'S', monthlyCents: r(5000), keep: !!r(2) }],
      saves: r(2) ? [{ name: 'R', monthlyCents: r(50000) }] : [], fund: { balanceCents: r(300000), targetCents: r(500000) }, bufferWeeklyCents: r(20000) };
    const q = M.plan(x), list = M.payday(M.stampHistory(M.seedHistory(x, '2026-11-01', '2026-11-29'), '2026-11-29'), '2026-11-29');
    exact = list.items.reduce((s, it) => s + it.cents, 0) === q.assignedCents && list.items.every((it) => Number.isInteger(it.cents));
  }
  ok('200 random budgets: the tick list is always the plan to the cent, in whole cents', exact);
}

console.log('\nJ. the screen, through its real handlers (money-ui.js in a vm)');
{
  function boot(o) {
    const store = Object.assign({}, o.storage || {});
    const els = {}, handlers = {}, toasts = [];
    const mk = (id) => ({ id: id || '', innerHTML: '', scrollTop: 0, textContent: '', dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, remove() {} });
    const doc = {
      readyState: 'complete', body: { classList: { add() {}, remove() {} }, appendChild(el) { if (el.id) els[el.id] = el; } },
      getElementById: (id) => els[id] || null, querySelector: () => null, querySelectorAll: () => [],
      createElement: () => mk(), addEventListener: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
    };
    const win = { todayKey: () => o.today, toast: (m) => toasts.push(m), toastErr: (m) => toasts.push('ERR ' + m), dsSettingsChanged: (k) => { store[k + '_at'] = String(o.nowMs || 1); } };
    const ctx = { window: win, document: doc, console, JSON, Math, Date, Number, String, Array, Object, Map, Set,
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } };
    win.window = win;
    vm.createContext(ctx);
    ['money-logic.js', 'money-ui.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DS, 'js', f), 'utf8'), ctx, { filename: f }));
    const fire = (ev, target) => (handlers[ev] || []).forEach((fn) => fn({ target, key: target && target.key }));
    const click = (action, extra) => fire('click', { closest: () => ({ dataset: Object.assign({ mnAction: action }, extra || {}) }) });
    // returns what the field's red "not valid" border was set to (null = untouched)
    const type = (field, i, value) => { let bad = null; fire('input', { dataset: { mnField: field, mnI: String(i) }, value, type: 'text', classList: { toggle(c, on) { if (c === 'mn-bad') bad = !!on; } } }); return bad; };
    return { win, store, els, toasts, click, type, fire, plan: () => JSON.parse(store.nbd_ds_money) };
  }
  const NOV12 = new Date(2026, 10, 12, 9, 0, 0).getTime();
  const stored = { nbd_ds_money: JSON.stringify(M.normalize(base())), nbd_ds_money_at: String(NOV12) };

  // the plan was saved Nov 12 (before this change); on Nov 29 he types a new Chase balance and taps Save
  const a = boot({ storage: stored, today: '2026-11-29' });
  a.click('open');
  a.type('cards.balance', 1, '2650');
  a.type('cards.due', 1, '3');
  a.type('bills.due', 0, '1');
  a.click('save');
  const p = a.plan();
  ok('Save keeps the old Chase balance with its date and adds the new one', eq(p.cards[1].hist, [{ d: '2026-11-12', c: 300000 }, { d: '2026-11-29', c: 265000 }]) && p.cards[1].balanceCents === 265000, p.cards[1]);
  ok('...and the total card debt: $4,000 on Nov 12, $3,650 today', eq(p.hist.debt, [{ d: '2026-11-12', c: 400000 }, { d: '2026-11-29', c: 365000 }]));
  ok('the typed due days are saved', p.cards[1].dueDay === 3 && p.bills[0].dueDay === 1);
  ok('the save is stamped for sync', 'nbd_ds_money_at' in a.store && a.toasts.includes('Money plan saved'));
  const card = a.win.NBDMoneyUI.cardHtml();
  ok('the card says the debt is down $350 since Nov 12', /▼ \$350 since Nov 12/.test(card) && /mn-good/.test(card), card);
  ok('the card lists what is due this week with its day', /Due in the next 7 days/.test(card) && /Rent <small>Tue Dec 1<\/small>/.test(card) && /Chase minimum <small>Thu Dec 3<\/small>/.test(card) && /\$1,200/.test(card) && /\$90/.test(card), card);
  // a bad day is not saved as a due day
  const b = boot({ storage: stored, today: '2026-11-29' });
  b.click('open');
  ok('a day that is not 1-31 turns the field red while typing; a real day and an emptied field do not', b.type('bills.due', 0, '15') === false && b.type('bills.due', 0, '') === false && b.type('bills.due', 0, '45') === true && b.type('cards.due', 0, 'x') === true);
  b.click('save');
  ok('a due day that is not 1-31 is saved as none', b.plan().bills[0].dueDay === 0 && b.plan().cards[0].dueDay === 0);
  ok('saving with no balance changed still dates what the plan held (Nov 12), and adds no point for today', eq(b.plan().hist.debt, [{ d: '2026-11-12', c: 400000 }]));
  // opening and cancelling writes nothing
  const c = boot({ storage: stored, today: '2026-11-29' });
  c.click('open'); c.type('cards.balance', 1, '1'); c.click('close');
  ok('Cancel writes nothing', c.store.nbd_ds_money === stored.nbd_ds_money);
  // an account number in a name still blocks the save
  const d = boot({ storage: stored, today: '2026-11-29' });
  d.click('open'); d.type('cards.name', 0, '4111 1111 1111 1111'); d.click('save');
  ok('a card number typed as a name still refuses the save', d.store.nbd_ds_money === stored.nbd_ds_money && d.toasts.some((t) => /Remove the account \/ card number/.test(t)));

  // the tick list
  const e = boot({ storage: { nbd_ds_money: JSON.stringify(p), nbd_ds_money_at: '5' }, today: '2026-11-29' });
  e.click('track');
  const sheet = e.els.mnTrackOverlay.innerHTML;
  ok('the sheet lists the week\'s dues, the plan as ticks and the dated balances', /Rent/.test(sheet) && /Tue Dec 1 · in 2 days/.test(sheet) && (sheet.match(/data-mn-tick=/g) || []).length === M.plan(p).lines.length && /\$3,000 → \$2,650/.test(sheet) && /<polyline/.test(sheet), sheet.slice(0, 600));
  ok('...with the plan\'s estimate next to the real pace', /Plan: debt-free in ~\d+ months\. Real pace: down about \$\d[\d,.]* a month over the last 17 days/.test(sheet), (sheet.match(/Plan:[^<]*/) || [''])[0]);
  e.fire('change', { dataset: { mnTick: 'bills' }, checked: true, closest: () => ({ classList: { toggle() {} } }) });
  ok('a tick is saved at once and starts the list today', eq(e.plan().payday, { dk: '2026-11-29', done: ['bills'], log: [] }));
  ok('the card shows the progress', /Payday &amp; balances · 1\/7/.test(e.win.NBDMoneyUI.cardHtml()));
  e.click('pay-new');
  ok('"Start the next paycheck" with ticks in progress asks once more before clearing', eq(e.plan().payday.done, ['bills']) && /Tap again to clear the ticks/.test(e.els.mnTrackOverlay.innerHTML));
  e.click('pay-new');
  ok('the second tap clears the ticks and logs 1 of 7', eq(e.plan().payday, { dk: '2026-11-29', done: [], log: [{ d: '2026-11-29', n: 1, of: 7 }] }));

  // review fix: a payday tick (or "Start the next paycheck") moves the store's stamp to now. The starting balance must be dated
  // BEFORE that, or the seed lands on today and today's own save replaces it.
  {
    const OCT1 = new Date(2026, 9, 1, 9, 0, 0).getTime(), NOV29 = new Date(2026, 10, 29, 9, 0, 0).getTime();
    const one = () => ({ nbd_ds_money: JSON.stringify(M.normalize(Object.assign(base(), { cards: [{ name: 'Chase', balanceCents: 500000, aprPct: 27.5, minCents: 9000 }] }))), nbd_ds_money_at: String(OCT1) });
    const want = [{ d: '2026-10-01', c: 500000 }, { d: '2026-11-29', c: 450000 }];
    const h = boot({ storage: one(), today: '2026-11-29', nowMs: NOV29 });
    h.click('track');
    h.fire('change', { dataset: { mnTick: 'bills' }, checked: true, closest: () => ({ classList: { toggle() {} } }) });
    ok('the tick moved the stamp to today (the trap this guards)', h.store.nbd_ds_money_at === String(NOV29));
    ok('...and already dated the balance the plan held: Oct 1', eq(h.plan().hist.debt, [{ d: '2026-10-01', c: 500000 }]) && eq(h.plan().cards[0].hist, [{ d: '2026-10-01', c: 500000 }]), h.plan().hist);
    h.click('track-plan'); h.type('cards.balance', 0, '4500'); h.click('save');
    ok('tick first, then a new balance: the Oct 1 start is kept next to today', eq(h.plan().hist.debt, want) && eq(h.plan().cards[0].hist, want), h.plan().hist.debt);
    ok('...so the card can say down $500 since Oct 1', /▼ \$500 since Oct 1/.test(h.win.NBDMoneyUI.cardHtml()), h.win.NBDMoneyUI.cardHtml());
    ok('...and the tick itself survived the save', eq(h.plan().payday.done, ['bills']));
    const k = boot({ storage: one(), today: '2026-11-29', nowMs: NOV29 });
    k.click('track'); k.click('pay-new');
    k.click('track-plan'); k.type('cards.balance', 0, '4500'); k.click('save');
    ok('"Start the next paycheck" first, then a new balance: the same', eq(k.plan().hist.debt, want), k.plan().hist.debt);
    const n = boot({ storage: { nbd_ds_money: one().nbd_ds_money }, today: '2026-11-29', nowMs: NOV29 });
    n.click('track');
    n.fire('change', { dataset: { mnTick: 'bills' }, checked: true, closest: () => ({ classList: { toggle() {} } }) });
    ok('a plan with no save date is not given an invented one by a tick', eq(n.plan().hist.debt, []) && eq(n.plan().cards[0].hist, []));
  }

  // review fix, on the screen: two cards saved Oct 1; on Nov 29 he removes the second one (it still owed $3,000) and saves
  {
    const OCT1 = new Date(2026, 9, 1, 9, 0, 0).getTime(), NOV29 = new Date(2026, 10, 29, 9, 0, 0).getTime();
    const q = boot({ storage: { nbd_ds_money: JSON.stringify(M.normalize(Object.assign(base(), { cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500 }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000 }] }))), nbd_ds_money_at: String(OCT1) }, today: '2026-11-29', nowMs: NOV29 });
    q.click('open'); q.els.mnForm = { innerHTML: '' };   // the form the remove button redraws
    q.click('rm', { mnList: 'cards', mnI: '1' }); q.click('save');
    ok('the removed card is gone and the total is what the remaining card owed on Oct 1', q.plan().cards.length === 1 && eq(q.plan().hist.debt, [{ d: '2026-10-01', c: 500000 }]), q.plan().hist.debt);
    const card = q.win.NBDMoneyUI.cardHtml();
    ok('the Money card does not claim the debt went down', !/▼/.test(card) && !/mn-good/.test(card) && /Cards \$5,000/.test(card), card);
    q.click('track');
    ok('...and the sheet shows no real pace from it', !/Real pace: down/.test(q.els.mnTrackOverlay.innerHTML) && /Two dated balances at least two weeks apart/.test(q.els.mnTrackOverlay.innerHTML));
    // second review, on the screen: he closes Chase and moves its $3,000 to a new 0% card in the same save
    const s = boot({ storage: { nbd_ds_money: JSON.stringify(M.normalize(Object.assign(base(), { cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500 }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000 }] }))), nbd_ds_money_at: String(OCT1) }, today: '2026-11-29', nowMs: NOV29 });
    s.click('open'); s.els.mnForm = { innerHTML: '' };
    s.click('rm', { mnList: 'cards', mnI: '1' }); s.click('add', { mnList: 'cards' });
    s.type('cards.name', 1, 'Citi 0%'); s.type('cards.balance', 1, '3000'); s.type('cards.min', 1, '30'); s.click('save');
    ok('a balance transfer to a new card, the old one closed: the total did not move', s.plan().cards.length === 2 && eq(s.plan().hist.debt, [{ d: '2026-10-01', c: 800000 }]), s.plan().hist.debt);
    const sc = s.win.NBDMoneyUI.cardHtml();
    ok('...so the Money card does not say the debt went up', !/▲/.test(sc) && !/mn-warn/.test(sc) && /Cards \$8,000/.test(sc), sc);
    // third review, on the screen: Chase had been paid from $5,000 to $3,000 before he closed it and moved the $3,000
    const hist = M.normalize(Object.assign(base(), { cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500, hist: [{ d: '2026-10-01', c: 500000 }] }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, hist: [{ d: '2026-10-01', c: 500000 }, { d: '2026-11-01', c: 300000 }] }], hist: { debt: [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }] } }));
    const u = boot({ storage: { nbd_ds_money: JSON.stringify(hist), nbd_ds_money_at: String(NOV29) }, today: '2026-11-29', nowMs: NOV29 });
    ok('before: the Money card says down $2,000 since Oct 1', /▼ \$2,000 since Oct 1/.test(u.win.NBDMoneyUI.cardHtml()), u.win.NBDMoneyUI.cardHtml());
    u.click('open'); u.els.mnForm = { innerHTML: '' };
    u.click('rm', { mnList: 'cards', mnI: '1' }); u.click('add', { mnList: 'cards' });
    u.type('cards.name', 1, 'Citi 0%'); u.type('cards.balance', 1, '3000'); u.click('save');
    ok('after closing Chase and moving its $3,000 to a new card, the $2,000 he paid is still in the saved history', eq(u.plan().hist.debt, [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }]), u.plan().hist.debt);
    ok('...and the Money card still says down $2,000 since Oct 1', /▼ \$2,000 since Oct 1/.test(u.win.NBDMoneyUI.cardHtml()), u.win.NBDMoneyUI.cardHtml());
    // a $2,000 card paid off Nov 1 and removed since; now he removes Chase ($3,000, nothing moved). Save hands over the stored
    // plan, so only Chase is taken out of the stored days and the earlier payoff stays.
    const paidOff = M.normalize(Object.assign(base(), { cards: [{ name: 'Apple', balanceCents: 500000, aprPct: 19, minCents: 3500, hist: [{ d: '2026-10-01', c: 500000 }] }, { name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, hist: [{ d: '2026-10-01', c: 300000 }] }], hist: { debt: [{ d: '2026-10-01', c: 1000000 }, { d: '2026-11-01', c: 800000 }] } }));
    const w = boot({ storage: { nbd_ds_money: JSON.stringify(paidOff), nbd_ds_money_at: String(NOV29) }, today: '2026-11-29', nowMs: NOV29 });
    w.click('open'); w.els.mnForm = { innerHTML: '' };
    w.click('rm', { mnList: 'cards', mnI: '1' }); w.click('save');
    ok('removing Chase later keeps the payoff of the card paid off and removed before it', eq(w.plan().hist.debt, [{ d: '2026-10-01', c: 700000 }, { d: '2026-11-01', c: 500000 }]), w.plan().hist.debt);
  }

  // review fix: a due payment is ticked paid in the sheet, and the reminder ends
  {
    const dueStore = { nbd_ds_money: JSON.stringify(M.normalize(Object.assign(base(), { cards: [{ name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, dueDay: 29 }] }))) };
    const v = boot({ storage: dueStore, today: '2026-11-29' });
    v.click('track');
    const sh = v.els.mnTrackOverlay.innerHTML;
    ok('each due payment in the sheet is a "paid" tick with its own label', /<label class="mn-tick"><input type="checkbox" data-mn-paid="card:Chase:2026-11-29" aria-label="Paid: Chase minimum, due Sun Nov 29">/.test(sh), (sh.match(/<label class="mn-tick"><input type="checkbox" data-mn-paid[^>]*>/) || [''])[0]);
    ok('the card lists it before it is paid', /Chase minimum <small>today<\/small>/.test(v.win.NBDMoneyUI.cardHtml()));
    let rowDone = null;
    v.fire('change', { dataset: { mnPaid: 'card:Chase:2026-11-29' }, checked: true, closest: () => ({ classList: { toggle(c, on) { if (c === 'done') rowDone = on; } } }) });
    ok('ticking it saves the mark at once and strikes the row', eq(v.plan().paid, ['card:Chase:2026-11-29']) && rowDone === true && v.toasts.includes('Marked paid'), v.plan().paid);
    ok('the card no longer lists it', !/Chase minimum/.test(v.win.NBDMoneyUI.cardHtml()) && !/Due in the next 7 days/.test(v.win.NBDMoneyUI.cardHtml()));
    v.click('track');
    ok('the sheet shows it ticked and paid', /data-mn-paid="card:Chase:2026-11-29" checked/.test(v.els.mnTrackOverlay.innerHTML) && /today · paid/.test(v.els.mnTrackOverlay.innerHTML) && /<label class="mn-tick done">/.test(v.els.mnTrackOverlay.innerHTML));
    ok('...and the payday tick list is untouched', eq(v.plan().payday, { dk: '', done: [], log: [] }));
    v.fire('change', { dataset: { mnPaid: 'card:Chase:2026-11-29' }, checked: false, closest: () => ({ classList: { toggle() {} } }) });
    ok('unticking it brings the reminder back', eq(v.plan().paid, []) && /Chase minimum/.test(v.win.NBDMoneyUI.cardHtml()));
  }

  // escaping
  const evil = M.normalize(Object.assign(base(), { bills: [{ name: '<img src=x onerror=1>', monthlyCents: 5000, dueDay: 30 }], cards: [{ name: '"><b>x', balanceCents: 5000, minCents: 500, dueDay: 30, hist: [{ d: '2026-11-01', c: 9000 }, { d: '2026-11-29', c: 5000 }] }] }));
  const f = boot({ storage: { nbd_ds_money: JSON.stringify(evil) }, today: '2026-11-29' });
  f.click('track'); f.click('open');
  const all = f.win.NBDMoneyUI.cardHtml() + f.els.mnTrackOverlay.innerHTML + f.els.mnOverlay.innerHTML;
  ok('typed names reach the card and both sheets escaped', all.indexOf('<img src=x') < 0 && all.indexOf('"><b>x') < 0 && all.indexOf('&lt;img src=x onerror=1&gt;') > 0 && all.indexOf('&quot;&gt;&lt;b&gt;x') > 0);
  // nothing set yet
  const g = boot({ storage: {}, today: '2026-11-29' });
  g.click('track');
  ok('with no plan the sheet explains itself instead of showing empty lists', /Put in your paycheck under Plan my paycheck/.test(g.els.mnTrackOverlay.innerHTML) && /No dated balances yet/.test(g.els.mnTrackOverlay.innerHTML) && /Give a bill or a card a due day/.test(g.els.mnTrackOverlay.innerHTML));
}

console.log('\nJ2. Next-Up warns about a payment due today or tomorrow (onething-logic.js nextUp, opt.due from dueSoon)');
{
  const O = require(path.join(DS, 'js', 'onething-logic.js'));
  const plain = { isToday: true, hour: 13, checkin: 'done', eod: 'link', floors: [], workout: true };
  const due = M.dueSoon(M.normalize(Object.assign(base(), { bills: [{ name: 'Rent', monthlyCents: 120000, dueDay: 30 }], cards: [{ name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, dueDay: 29 }, { name: 'Apple', balanceCents: 100000, aprPct: 19, minCents: 3500, dueDay: 5 }] })), '2026-11-29', 1)
    .map((d) => ({ name: d.name, kind: d.kind, amount: M.fmt(d.cents), inDays: d.inDays }));
  ok('dueSoon(…, 1) gives today and tomorrow only, soonest first', eq(due.map((d) => d.name + ':' + d.inDays), ['Chase:0', 'Rent:1']), due);
  const r = O.nextUp(Object.assign({}, plain, { due }));
  ok('the payment due today is Next-Up, naming the card, the minimum and how many more', r.thing.kind === 'due' && r.thing.title === 'Due today: Chase minimum $90 + 1 more' && r.thing.button === 'Open money', r.thing);
  ok('tomorrow says tomorrow', O.nextUp(Object.assign({}, plain, { due: due.slice(1) })).thing.title === 'Due tomorrow: Rent $1,200');
  ok('in the morning it comes right after the check-in', O.nextUp(Object.assign({}, plain, { hour: 8, checkin: 'ask', weighed: false, due })).queue.slice(0, 2).join() === 'checkin,due');
  ok('in the evening it comes right after the wrap-up', O.nextUp(Object.assign({}, plain, { hour: 19, eod: 'prompt', reviewDue: true, due })).queue.slice(0, 2).join() === 'eod,due');
  ok('nothing due, nothing added (the list is exactly as before)', eq(O.nextUp(Object.assign({}, plain, { due: [] })), O.nextUp(plain)) && eq(O.nextUp(Object.assign({}, plain, { due: 'junk' })), O.nextUp(plain)));
  ok('a payment 2+ days out, or a past day, adds nothing', !O.nextUp(Object.assign({}, plain, { due: [{ name: 'Rent', kind: 'bill', amount: '$1', inDays: 2 }] })).queue.includes('due') && !O.nextUp(Object.assign({}, plain, { isToday: false, due })).queue.includes('due'));
  ok('skipping it moves it to the back like every other item', O.nextUp(Object.assign({}, plain, { floors: [{ id: 't', label: '1 Big Task', met: false }], due, skipped: ['due'] })).thing.kind === 'floor');
  ok('it tells him where to mark it paid', r.thing.sub === 'Pay it, then tick it paid under Payday & balances.', r.thing.sub);
  // review fix: once it is paid it is done, and the day can reach "that's everything"
  const rows = (store) => M.dueSoon(store, '2026-11-29', 1).map((d) => ({ name: d.name, kind: d.kind, amount: M.fmt(d.cents), inDays: d.inDays, paid: d.paid }));
  const one = M.normalize(Object.assign(base(), { bills: [], cards: [{ name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, dueDay: 29 }] }));
  ok('with Chase due today and nothing else left, Next-Up is the payment', O.nextUp(Object.assign({}, plain, { due: rows(one) })).thing.kind === 'due');
  const paidOne = M.markPaid(one, 'card:Chase:2026-11-29', true, '2026-11-29');
  const after = O.nextUp(Object.assign({}, plain, { due: rows(paidOne) }));
  ok('marked paid: it is gone and the day reaches its finished state', after.thing.kind === 'done' && after.left === 0 && !after.queue.includes('due'), after);
  ok('two due, one paid: the other is offered alone', O.nextUp(Object.assign({}, plain, { due: [{ name: 'Chase', kind: 'card', amount: '$90', inDays: 0, paid: true }, { name: 'Rent', kind: 'bill', amount: '$1,200', inDays: 1, paid: false }] })).thing.title === 'Due tomorrow: Rent $1,200');
}

console.log('\nJ3. join 2026-11-29: the real nextup-ui.js passes the due payments to Next-Up and its Go opens Payday & balances');
{
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date(), TK = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  const boot = (money) => {
    const store = new Map([['nbd_ds_money', JSON.stringify(money)]]);
    const opened = [];
    const doc = { readyState: 'complete', addEventListener() {}, querySelector: () => null, getElementById: () => null };
    const win = { document: doc, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
      todayKey: () => TK, getFloors: () => [], addEventListener() {}, NBDMoneyUI: { openTrack: () => opened.push('track') } };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { console, setTimeout, clearTimeout, pages: [], cur: -1 }));
    ['money-logic.js', 'onething-logic.js', 'nextup-ui.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DS, 'js', f), 'utf8'), ctx, { filename: f }));
    return { win, opened };
  };
  const dueToday = M.normalize(Object.assign(base(), { bills: [], cards: [{ name: 'Chase', balanceCents: 300000, aprPct: 27.5, minCents: 9000, dueDay: now.getDate() }] }));
  const a = boot(dueToday);
  const r = a.win.NBDNextUp._compute(TK);
  ok('context() reads the money plan: a card minimum due today is in the list', !!r && r.items.some((t) => t.kind === 'due' && /^Due today: Chase minimum \$90/.test(t.title)), r && r.items.map((t) => t.kind + ':' + t.title).join(' | '));
  a.win.NBDNextUp.go('due');
  ok('its Go opens Payday & balances (openTrack), with no day page open first', a.opened.join() === 'track', a.opened.join());
  const paid = M.markPaid(dueToday, M.dueSoon(dueToday, TK, 1)[0].key, true, TK);
  const b = boot(paid).win.NBDNextUp._compute(TK);
  ok('ticked paid: Next-Up no longer offers it', !!b && !b.items.some((t) => t.kind === 'due'), b && b.items.map((t) => t.kind).join());
}

console.log('\nK. wiring');
{
  const html = fs.readFileSync(path.join(DS, 'index.html'), 'utf8');
  const verOf = (re) => Number((html.match(re) || [0, 0])[1]);   // (named apart from the harness v above, which the pin ratchet would read as file text)
  ok('index.html loads the changed files under new versions (installed copies update)', verOf(/js\/money-logic\.js\?v=(\d+)/) >= 6 && verOf(/js\/money-ui\.js\?v=(\d+)/) >= 7 && verOf(/js\/onething-logic\.js\?v=(\d+)/) >= 4 && verOf(/css\/money\.css\?v=(\d+)/) >= 2);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

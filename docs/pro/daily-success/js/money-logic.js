/**
 * money-logic.js — Jo's operating system, Build 2 (2026-10-02): the money
 * tab's rules. Pure; the screen is money-ui.js. window.NBDMoney +
 * module.exports (tests).
 *
 * A zero-based paycheck plan: every dollar of one paycheck gets a job, in
 * Jo's order — bills, card minimums, kept subscriptions, the weekly spending
 * buffer and auto-saves first; then the emergency fund until it reaches its
 * target; then everything left goes as extra to the highest-APR card
 * (avalanche); with no debt left, the rest is extra savings. A payoff
 * projection shows when each card is gone and the interest it costs.
 *
 * Money is integer cents throughout. Nicknames only: a name holding 6+
 * digits in a row (an account or card number) is refused.
 *
 * 2026-11-29 (audit expansion 5), all inside the same store (nbd_ds_money),
 * so it syncs and exports with the plan:
 *   - Dated balance history. Saving a changed balance adds a point
 *     { d: 'YYYY-MM-DD', c: cents } instead of only overwriting the number:
 *     per card (cards[i].hist), total card debt (hist.debt) and the emergency
 *     fund (hist.fund). One point per day; the day's last save wins.
 *     trend() / pace() say whether the debt is really falling. When a card
 *     that still had a balance is taken out of the plan, its part is taken out
 *     of the stored days too (unless a card new in the same save took that
 *     balance up), so that never reads as debt paid down, and the paydown
 *     already recorded is kept (stampHistory).
 *   - Due days. A bill or a card may carry dueDay (1-31, 0 = none);
 *     dueSoon() lists what is due in the next 7 days. A payment can be marked
 *     paid for its due date (paid: [dueKey], markPaid), so a reminder ends.
 *   - Payday checklist. The plan's lines as a tick list for the current
 *     paycheck (payday: { dk, done: [line keys], log }).
 */
(function () {
  'use strict';
  const PERIODS = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  const FREQ_LABEL = { weekly: 'every week', biweekly: 'every 2 weeks', semimonthly: 'twice a month', monthly: 'once a month' };

  const cents = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
  const toCents = (dollars) => { const n = parseFloat(String(dollars == null ? '' : dollars).replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
  const fmt = (c) => { const n = Math.round(Number(c) || 0); const s = Math.abs(n) / 100; return (n < 0 ? '−$' : '$') + s.toLocaleString('en-US', { minimumFractionDigits: s % 1 ? 2 : 0, maximumFractionDigits: 2 }); };

  /** Nicknames only — never an account or card number. */
  function badName(name) { return /\d{6,}/.test(String(name || '').replace(/[\s-]/g, '')); }
  function cleanName(name) { return String(name || '').trim().slice(0, 40); }

  /** Monthly cents → cents per paycheck (and back). */
  function perPeriod(monthlyCents, freq) { const p = PERIODS[freq] || 26; return Math.round(cents(monthlyCents) * 12 / p); }
  function perMonth(periodCents, freq) { const p = PERIODS[freq] || 26; return Math.round((Number(periodCents) || 0) * p / 12); }

  // ── dates: history points, due days, the payday list ───────────────────
  function isDk(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    if (!m) return false;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }
  const toDate = (dk) => { const [y, m, d] = String(dk).split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDk = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (dk, n) => { const d = toDate(dk); d.setDate(d.getDate() + n); return fmtDk(d); };
  const daysBetween = (a, b) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);   // rounded: a DST day is 23 or 25 h
  /** A day of the month, 1-31; anything else is 0 (no due day). */
  const dueDay = (v) => { const n = Number(String(v == null ? '' : v).trim() || NaN); return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 0; };

  const HIST_MAX = 400;
  /** History points [{ d, c }]: real days only, whole cents >= 0, one per day (the last stored wins), oldest first. */
  function normHist(a) {
    const byDay = new Map();
    (Array.isArray(a) ? a : []).forEach((p) => { if (p && isDk(p.d) && typeof p.c === 'number' && Number.isFinite(p.c) && p.c >= 0) byDay.set(p.d, Math.round(p.c)); });
    return [...byDay.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).slice(-HIST_MAX).map(([d, c]) => ({ d, c }));
  }
  function normPayday(p) {
    const x = p && typeof p === 'object' ? p : {};
    const dk = isDk(x.dk) ? x.dk : '';
    const done = dk ? [...new Set((Array.isArray(x.done) ? x.done : []).filter((k) => typeof k === 'string' && k && k.length <= 80))].slice(0, 60) : [];
    const byDay = new Map();
    (Array.isArray(x.log) ? x.log : []).forEach((l) => { if (l && isDk(l.d)) byDay.set(l.d, { d: l.d, n: cents(l.n), of: cents(l.of) }); });
    return { dk, done, log: [...byDay.values()].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-26) };
  }

  // Due payments marked paid: one key per payment and due date (dueKey), newest last.
  function normPaid(a) { return [...new Set((Array.isArray(a) ? a : []).filter((k) => typeof k === 'string' && k.length <= 100 && isDk(k.slice(-10))))].slice(-60); }

  /** Normalize whatever is stored (never trust shape). */
  function normalize(m) {
    const x = m && typeof m === 'object' ? m : {};
    const list = (a, f) => (Array.isArray(a) ? a : []).map(f).filter(Boolean).slice(0, 40);
    // A row counts once it has a name or an amount (typed in either order);
    // a name holding an account / card number never does.
    const keep = (r, amt) => r && !badName(r.name) && (cleanName(r.name) || cents(amt) > 0);
    const nm = (r) => cleanName(r.name) || 'Unnamed';
    return {
      pay: { amountCents: cents(x.pay && x.pay.amountCents), freq: PERIODS[x.pay && x.pay.freq] ? x.pay.freq : 'biweekly' },
      bills: list(x.bills, (b) => (keep(b, b && b.monthlyCents) ? { name: nm(b), monthlyCents: cents(b.monthlyCents), dueDay: dueDay(b.dueDay) } : null)),
      cards: list(x.cards, (c) => (keep(c, c && c.balanceCents) ? { name: nm(c), balanceCents: cents(c.balanceCents), aprPct: Math.max(0, Math.min(99, Number(c.aprPct) || 0)), minCents: cents(c.minCents), dueDay: dueDay(c.dueDay), hist: normHist(c.hist) } : null)),
      subs: list(x.subs, (s) => (keep(s, s && s.monthlyCents) ? { name: nm(s), monthlyCents: cents(s.monthlyCents), keep: s.keep !== false } : null)),
      saves: list(x.saves, (s) => (keep(s, s && s.monthlyCents) ? { name: nm(s), monthlyCents: cents(s.monthlyCents) } : null)),
      fund: { balanceCents: cents(x.fund && x.fund.balanceCents), targetCents: cents(x.fund && x.fund.targetCents) },
      bufferWeeklyCents: cents(x.bufferWeeklyCents),
      hist: { debt: normHist(x.hist && x.hist.debt), fund: normHist(x.hist && x.hist.fund) },
      payday: normPayday(x.payday),
      paid: normPaid(x.paid),
    };
  }

  /**
   * Payoff projection (avalanche): every month each card pays its minimum,
   * the extra (plus any freed-up minimums) goes to the highest-APR card left.
   * { cards:[{name, months, interestCents}], months, interestCents, capped }
   */
  // extra: a number (the same extra every month) or fn(month) → extra that month.
  function payoff(cards, extra) {
    const cs = (cards || []).filter((c) => c.balanceCents > 0).map((c) => ({ name: c.name, bal: c.balanceCents, apr: c.aprPct, min: c.minCents, months: null, interest: 0 }));
    if (!cs.length) return { cards: [], months: 0, interestCents: 0, capped: false };
    let month = 0, totalInterest = 0;
    const mins = cs.reduce((s, c) => s + c.min, 0);
    const extraFor = typeof extra === 'function' ? extra : () => Math.max(0, extra || 0);
    while (cs.some((c) => c.bal > 0) && month < 600) {
      month++;
      const budget = mins + Math.max(0, extraFor(month) || 0);
      cs.forEach((c) => { if (c.bal > 0) { const i = Math.round(c.bal * c.apr / 100 / 12); c.bal += i; c.interest += i; totalInterest += i; } });
      let pool = budget;
      cs.forEach((c) => { if (c.bal > 0) { const p = Math.min(c.min, c.bal, pool); c.bal -= p; pool -= p; } });
      cs.filter((c) => c.bal > 0).sort((a, b) => b.apr - a.apr || a.bal - b.bal).forEach((c) => { const p = Math.min(c.bal, pool); c.bal -= p; pool -= p; });
      cs.forEach((c) => { if (c.bal <= 0 && c.months == null) c.months = month; });
    }
    const capped = cs.some((c) => c.bal > 0);
    return { cards: cs.map((c) => ({ name: c.name, months: c.months, interestCents: c.interest })), months: capped ? null : month, interestCents: totalInterest, capped };
  }

  /**
   * The paycheck plan. lines sum to the paycheck exactly (zero-based) unless
   * the fixed costs are bigger than the paycheck (shortCents > 0).
   */
  function plan(raw) {
    const m = normalize(raw);
    const f = m.pay.freq;
    const pay = m.pay.amountCents;
    const lines = [];
    const add = (label, c, kind) => { if (c > 0) lines.push({ label, cents: c, kind }); };
    const bills = m.bills.reduce((s, b) => s + b.monthlyCents, 0);
    const mins = m.cards.filter((c) => c.balanceCents > 0).reduce((s, c) => s + Math.min(c.minCents, c.balanceCents), 0);
    const subs = m.subs.filter((s) => s.keep).reduce((s, x) => s + x.monthlyCents, 0);
    const saves = m.saves.reduce((s, x) => s + x.monthlyCents, 0);
    const buffer = Math.round(m.bufferWeeklyCents * 52 / (PERIODS[f]));
    add('Bills', perPeriod(bills, f), 'bills');
    add('Card minimums', perPeriod(mins, f), 'minimums');
    add('Subscriptions you kept', perPeriod(subs, f), 'subs');
    m.saves.forEach((s) => add(s.name + ' (auto-save)', perPeriod(s.monthlyCents, f), 'save'));
    add('Spending buffer', buffer, 'buffer');
    const fixed = lines.reduce((s, l) => s + l.cents, 0);
    let left = pay - fixed;
    const short = left < 0 ? -left : 0;
    left = Math.max(0, left);
    const fundGap = Math.max(0, m.fund.targetCents - m.fund.balanceCents);
    const toFund = Math.min(left, fundGap);
    add('Emergency fund', toFund, 'fund');
    left -= toFund;
    const debts = m.cards.filter((c) => c.balanceCents > 0).sort((a, b) => b.aprPct - a.aprPct || a.balanceCents - b.balanceCents);
    let extraToCards = 0;
    if (debts.length && left > 0) { extraToCards = left; add('Extra to ' + debts[0].name + ' (' + debts[0].aprPct + '% APR, highest)', left, 'extra'); left = 0; }
    if (left > 0) { add('Extra savings', left, 'savings'); left = 0; }
    const cut = m.subs.filter((s) => !s.keep).reduce((s, x) => s + x.monthlyCents, 0);
    // Month by month: the leftover first fills the emergency fund, then all
    // of it goes to the cards — so the debt-free date isn't understated.
    const leftMonthly = perMonth(Math.max(0, pay - fixed), f);
    let fundNeed = fundGap;
    const proj = payoff(m.cards, () => { const toF = Math.min(leftMonthly, fundNeed); fundNeed -= toF; return leftMonthly - toF; });
    return {
      freq: f, freqLabel: FREQ_LABEL[f], payCents: pay, lines, shortCents: short,
      assignedCents: lines.reduce((s, l) => s + l.cents, 0),
      fund: { balanceCents: m.fund.balanceCents, targetCents: m.fund.targetCents, pct: m.fund.targetCents ? Math.min(1, m.fund.balanceCents / m.fund.targetCents) : null,
        paychecksToTarget: fundGap && toFund ? Math.ceil(fundGap / toFund) : (fundGap ? null : 0) },
      debt: { totalCents: debts.reduce((s, c) => s + c.balanceCents, 0), order: debts.map((c) => c.name), payoff: proj },
      cutSavedMonthlyCents: cut,
      monthly: { incomeCents: perMonth(pay, f), billsCents: bills, subsCents: subs, minimumsCents: mins },
    };
  }

  /** What the Finance Board reads (userSettings.dsMoney → my_money). Totals + plan, no account data. */
  function boardView(raw) {
    const m = normalize(raw);
    const p = plan(m);
    return {
      paycheck: fmt(p.payCents) + ' ' + p.freqLabel,
      plan: p.lines.map((l) => ({ line: l.label, amount: fmt(l.cents) })),
      short_by: p.shortCents ? fmt(p.shortCents) : null,
      emergency_fund: { balance: fmt(p.fund.balanceCents), target: fmt(p.fund.targetCents), paychecks_to_target: p.fund.paychecksToTarget },
      cards: m.cards.map((c) => ({ card: c.name, balance: fmt(c.balanceCents), apr_pct: c.aprPct, minimum: fmt(c.minCents) })),
      payoff: { debt_free_months: p.debt.payoff.months, interest_to_pay: fmt(p.debt.payoff.interestCents), order: p.debt.order, per_card: p.debt.payoff.cards.map((c) => ({ card: c.name, months: c.months })) },
      subscriptions: m.subs.map((s) => ({ name: s.name, monthly: fmt(s.monthlyCents), keep: s.keep })),
      monthly: { income: fmt(p.monthly.incomeCents), bills: fmt(p.monthly.billsCents), subscriptions: fmt(p.monthly.subsCents), card_minimums: fmt(p.monthly.minimumsCents) },
    };
  }

  // ── dated balance history ──────────────────────────────────────────────
  const totalDebt = (m) => m.cards.reduce((s, c) => s + c.balanceCents, 0);
  // The day's point is added (or replaced) only when the value differs from the last point; a series starts once there is a balance.
  function pointFor(hist, value, dk) {
    const h = normHist(hist), last = h[h.length - 1];
    if (last ? last.c === value : value <= 0) return h;
    return normHist(h.filter((p) => p.d !== dk).concat([{ d: dk, c: value }]));
  }
  /**
   * Total card debt over time, built only from the cards that are in the plan NOW: on each dated day, the sum of what
   * each of them owed that day (its last point on or before it; nothing before its first). The same cards are compared
   * from start to finish, so a card taken out of the plan (closed, moved, a duplicate) is not read as debt paid down.
   * A day is kept only when the total moved. [] with no dated card.
   * fromStart: cards counted as owing their first dated balance from the first day the other cards were dated. stampHistory
   * no longer uses it (it backdated a new card's whole balance, however large); it rebases the stored total instead.
   */
  function debtSeries(cards, fromStart) {
    const hists = (list) => (Array.isArray(list) ? list : []).map((c) => normHist(c && c.hist)).filter((h) => h.length);
    const cs = hists(cards);
    const start = cs.length ? cs.reduce((a, h) => (h[0].d < a ? h[0].d : a), cs[0][0].d) : '';
    hists(fromStart).forEach((h) => { cs.push(start && start < h[0].d ? [{ d: start, c: h[0].c }].concat(h) : h); });
    if (!cs.length) return [];
    const days = [...new Set(cs.reduce((a, h) => a.concat(h.map((p) => p.d)), []))].sort();
    const out = [];
    days.forEach((d) => {
      const c = cs.reduce((s, h) => { let v = 0; h.forEach((p) => { if (p.d <= d) v = p.c; }); return s + v; }, 0);
      if (!out.length || out[out.length - 1].c !== c) out.push({ d, c });
    });
    return normHist(out);
  }
  /**
   * Before the first dated save: the balances the plan already holds become the starting points, dated the day the plan
   * was last saved (savedDk, from the store's own stamp). Nothing is seeded when that day is unknown or after today, and
   * a series that already has points is never touched.
   */
  function seedHistory(raw, savedDk, todayDk) {
    const m = normalize(raw);
    if (!isDk(savedDk) || !isDk(todayDk) || savedDk > todayDk) return m;
    m.cards.forEach((c) => { if (!c.hist.length && c.balanceCents > 0) c.hist = [{ d: savedDk, c: c.balanceCents }]; });
    if (!m.hist.debt.length && totalDebt(m) > 0) m.hist.debt = [{ d: savedDk, c: totalDebt(m) }];
    if (!m.hist.fund.length && m.fund.balanceCents > 0) m.hist.fund = [{ d: savedDk, c: m.fund.balanceCents }];
    return m;
  }
  const valueOn = (h, d) => { let v = 0; h.forEach((p) => { if (p.d <= d) v = p.c; }); return v; };   // the last point on or before d
  const lastC = (h) => (h.length ? h[h.length - 1].c : 0);
  /**
   * On save: every balance that changed since its last point gets a point dated today.
   * prev (optional): the stored plan before this edit, so the cards taken out in this save are known with their own history.
   */
  function stampHistory(raw, todayDk, prev) {
    const m = normalize(raw);
    if (!isDk(todayDk)) return m;
    // The stored total is kept and carried on. A card paid to $0 and then removed still adds up, so the payoff it earned
    // stays. A card taken out while it still owed money is not a payment: that part of the total is taken out of the stored
    // days too (rebased), and every other day, real paydown included, is kept. Its balance may have gone to a card that is
    // new to the plan in the same save (a balance transfer, or a row typed again): up to what was taken out, that new
    // balance carries the old card's history on, and nets out. Anything a new card holds beyond that is new debt from today.
    // A card with no dated balance yet (new to the plan, or one that sat at $0) can only ever take up the removed balance.
    const kept = m.cards.filter((c) => c.hist.length).map((c) => c.hist);   // before today's points
    const freshCents = m.cards.reduce((s, c) => s + (c.hist.length ? 0 : c.balanceCents), 0);
    const stored = m.hist.debt, last = stored[stored.length - 1];
    const dated = kept.reduce((s, h) => s + lastC(h), 0);
    let removed = null;   // the dated histories taken out in this save; null = the stored total cannot be trusted
    if (last && prev) {
      const left = kept.map((h) => JSON.stringify(h));
      removed = normalize(prev).cards.map((c) => c.hist).filter((h) => { if (!h.length) return false; const i = left.indexOf(JSON.stringify(h)); if (i < 0) return true; left.splice(i, 1); return false; });
      if (left.length || last.c !== dated + removed.reduce((s, h) => s + lastC(h), 0)) removed = null;
    } else if (last && last.c >= dated) {
      // no earlier plan given: what the stored total held beyond the cards that are left, day by day
      const days = [...new Set(stored.concat(...kept).map((p) => p.d))].sort();
      removed = last.c > dated ? [normHist(days.map((d) => ({ d, c: Math.max(0, valueOn(stored, d) - kept.reduce((s, h) => s + valueOn(h, d), 0)) })))] : [];
    }
    m.cards.forEach((c) => { c.hist = pointFor(c.hist, c.balanceCents, todayDk); });
    let debt;
    if (!removed) debt = debtSeries(m.cards);
    else {
      const owing = removed.filter((h) => lastC(h) > 0), owed = owing.reduce((s, h) => s + lastC(h), 0);
      let base = stored;
      if (owed) {
        const drop = 1 - Math.min(freshCents, owed) / owed;   // the share of the removed balance that did not go to a new card
        const days = [...new Set(stored.concat(...owing).map((p) => p.d))].sort();
        base = [];
        days.forEach((d) => {
          const c = Math.max(0, valueOn(stored, d) - Math.round(owing.reduce((s, h) => s + valueOn(h, d), 0) * drop));
          if (base.length ? base[base.length - 1].c !== c : c > 0) base.push({ d, c });
        });
      }
      debt = pointFor(base, totalDebt(m), todayDk);
    }
    m.hist = { debt, fund: pointFor(m.hist.fund, m.fund.balanceCents, todayDk) };
    return m;
  }
  /**
   * Where a series started and where it is. With sinceDk the start is what the balance was on that day (the last point on
   * or before it), else the first point. { startCents, startDk, nowCents, nowDk, deltaCents (< 0 = down), points } or null.
   */
  function trend(hist, sinceDk) {
    const h = normHist(hist);
    if (!h.length) return null;
    let start = h[0];
    if (isDk(sinceDk)) { const before = h.filter((p) => p.d <= sinceDk); if (before.length) start = before[before.length - 1]; }
    const now = h[h.length - 1];
    return { startCents: start.c, startDk: start.d, nowCents: now.c, nowDk: now.d, deltaCents: now.c - start.c, points: h.length };
  }
  /**
   * The real pace of a debt, to set against the plan's estimate: cents paid down per 30 days, measured between two dated
   * balances and nothing assumed in between. From the earliest point of the last 90 days that is at least 14 days old
   * (a shorter gap says nothing yet); with none in that window, from the newest older point. null without such a pair.
   * { perMonthCents (> 0 = falling), monthsLeft (null when it is not falling), days, fromDk }
   */
  function pace(hist) {
    const h = normHist(hist);
    if (h.length < 2) return null;
    const now = h[h.length - 1];
    const old = h.filter((p) => daysBetween(p.d, now.d) >= 14);
    if (!old.length) return null;
    const recent = old.filter((p) => p.d >= addDays(now.d, -90));
    const start = recent.length ? recent[0] : old[old.length - 1];
    const days = daysBetween(start.d, now.d);
    const perMonth = Math.round((start.c - now.c) * 30 / days);
    return { perMonthCents: perMonth, monthsLeft: now.c === 0 ? 0 : (perMonth > 0 ? Math.ceil(now.c / perMonth) : null), days, fromDk: start.d };
  }
  /** One sentence: the plan's estimate next to the real pace (p = plan(), pc = pace(hist.debt) or null). */
  function paceLine(p, pc) {
    const debt = p && p.debt ? p.debt : { totalCents: 0, payoff: {} };
    const est = !debt.totalCents ? '' : debt.payoff.capped ? 'Plan: not paid off at this pace.' : 'Plan: debt-free in ~' + debt.payoff.months + ' month' + (debt.payoff.months === 1 ? '' : 's') + '.';
    const say = (real) => (est ? est + ' ' : '') + real;
    const about = (c) => fmt(Math.round(Math.abs(c) / 100) * 100);   // "about": to the dollar
    if (!pc) return debt.totalCents ? say('Two dated balances at least two weeks apart show your real pace.') : 'No card debt.';
    if (pc.monthsLeft === 0) return 'Card debt is at $0.';
    if (pc.perMonthCents > 0) return say('Real pace: down about ' + about(pc.perMonthCents) + ' a month over the last ' + pc.days + ' days, ~' + pc.monthsLeft + ' month' + (pc.monthsLeft === 1 ? '' : 's') + ' to go.');
    if (pc.perMonthCents === 0) return say('Real pace: flat over the last ' + pc.days + ' days.');
    return say('Real pace: up about ' + about(pc.perMonthCents) + ' a month over the last ' + pc.days + ' days. The debt is growing.');
  }
  /** A series as "x,y x,y ..." for an SVG polyline: x by date, y by value, in a w x h box. '' under two points. */
  function sparkPoints(hist, w, h) {
    const pts = normHist(hist);
    if (pts.length < 2) return '';
    const W = w || 160, H = h || 36;
    const span = Math.max(1, daysBetween(pts[0].d, pts[pts.length - 1].d));   // whole days, so a daylight-saving change does not bend the line
    const lo = Math.min.apply(null, pts.map((p) => p.c)), range = (Math.max.apply(null, pts.map((p) => p.c)) - lo) || 1;
    return pts.map((p) => (daysBetween(pts[0].d, p.d) / span * (W - 4) + 2).toFixed(1) + ',' + (H - 2 - (p.c - lo) / range * (H - 4)).toFixed(1)).join(' ');
  }

  // ── due days ───────────────────────────────────────────────────────────
  /** The next day, today included, a monthly due day falls on. A 31 in a 30-day month is the 30th. '' with no due day. */
  function nextDue(day, todayDk) {
    const d = dueDay(day);
    if (!d || !isDk(todayDk)) return '';
    const t = toDate(todayDk);
    for (let i = 0; i < 2; i++) {
      const last = new Date(t.getFullYear(), t.getMonth() + i + 1, 0).getDate();
      const dk = fmtDk(new Date(t.getFullYear(), t.getMonth() + i, Math.min(d, last)));
      if (dk >= todayDk) return dk;
    }
    return '';
  }
  /**
   * What is due from today through `days` days out (7 unless given): each bill with a due day, and the minimum on each
   * card that still has a balance. [{ kind: 'bill' | 'card', name, cents, dk, inDays, key, paid }], soonest first.
   * paid: it was marked paid for that due date (markPaid); next month's date is a new key, so it comes back unpaid.
   */
  function dueSoon(raw, todayDk, days) {
    const m = normalize(raw), n = Number.isFinite(days) && days >= 0 ? days : 7;
    if (!isDk(todayDk)) return [];
    const out = [];
    const add = (kind, name, c, day) => {
      const dk = nextDue(day, todayDk);
      if (!dk) return;
      const inDays = daysBetween(todayDk, dk);
      const key = dueKey(kind, name, dk);
      if (inDays <= n) out.push({ kind, name, cents: c, dk, inDays, key, paid: m.paid.indexOf(key) >= 0 });
    };
    m.bills.forEach((b) => add('bill', b.name, b.monthlyCents, b.dueDay));
    m.cards.forEach((c) => { if (c.balanceCents > 0) add('card', c.name, Math.min(c.minCents, c.balanceCents), c.dueDay); });
    return out.sort((a, b) => a.inDays - b.inDays || b.cents - a.cents || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** One payment on one due date: 'card:Chase:2026-12-03'. */
  function dueKey(kind, name, dk) { return String(kind) + ':' + String(name) + ':' + String(dk); }
  /**
   * Mark a due payment paid (or not). Only a key whose due date is a real day is kept; marks for due dates more than 40
   * days before todayDk are dropped, so the list stays small.
   */
  function markPaid(raw, key, on, todayDk) {
    const m = normalize(raw), k = String(key == null ? '' : key);
    const floor = isDk(todayDk) ? addDays(todayDk, -40) : '';
    const paid = m.paid.filter((x) => x !== k && x.slice(-10) >= floor);
    if (on) paid.push(k);
    m.paid = normPaid(paid);
    return m;
  }

  // ── payday checklist ───────────────────────────────────────────────────
  const PAY_DAYS = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 28 };
  const lineKey = (l) => (l.kind === 'save' ? 'save:' + l.label : l.kind);
  /**
   * The paycheck plan as a tick list: the same lines and cents as plan().
   * { dk (the day this list was started, '' = not started), items: [{ key, label, cents, kind, done }], done, of,
   *   stale (older than one pay period), payCents, freqLabel, shortCents, last (the list before this one: { d, n, of } or null) }
   */
  function payday(raw, todayDk) {
    const m = normalize(raw), p = plan(m);
    const items = p.lines.map((l) => ({ key: lineKey(l), label: l.label, cents: l.cents, kind: l.kind, done: m.payday.done.indexOf(lineKey(l)) >= 0 }));
    const age = m.payday.dk && isDk(todayDk) ? daysBetween(m.payday.dk, todayDk) : 0;
    return { dk: m.payday.dk, items, done: items.filter((i) => i.done).length, of: items.length, stale: !!m.payday.dk && age >= (PAY_DAYS[m.pay.freq] || 14),
      payCents: p.payCents, freqLabel: p.freqLabel, shortCents: p.shortCents, last: m.payday.log.length ? m.payday.log[m.payday.log.length - 1] : null };
  }
  /** Tick or untick one line. The first tick starts the list on todayDk. */
  function paydayTick(raw, key, on, todayDk) {
    const m = normalize(raw);
    const done = m.payday.done.filter((k) => k !== key);
    if (on) done.push(String(key));
    m.payday = normPayday({ dk: m.payday.dk || todayDk, done, log: m.payday.log });
    return m;
  }
  /** The next paycheck: a list that had ticks goes in the log (how many of how many), the ticks clear, the list is dated today. */
  function paydayStart(raw, todayDk) {
    const m = normalize(raw), cur = payday(m, todayDk);
    const log = m.payday.log.slice();
    if (m.payday.dk && cur.done > 0) log.push({ d: m.payday.dk, n: cur.done, of: cur.of });
    m.payday = normPayday({ dk: isDk(todayDk) ? todayDk : '', done: [], log });
    return m;
  }

  const api = { PERIODS, FREQ_LABEL, toCents, fmt, badName, perPeriod, perMonth, normalize, payoff, plan, boardView,
    isDk, addDays, daysBetween, dueDay, normHist, debtSeries, seedHistory, stampHistory, trend, pace, paceLine, sparkPoints, nextDue, dueSoon, dueKey, markPaid, payday, paydayTick, paydayStart };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.NBDMoney = api;
})();

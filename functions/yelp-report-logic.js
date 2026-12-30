'use strict';
/**
 * yelp-report-logic.js — the Yelp part of the owner's Monday money email (2026-12-29, J-100): last week and
 * the Yelp Boost period so far, side by side, through the end of March 2027. The last one is the final review.
 *
 * Pure: monday-money.js reads, monday-money-logic.js puts this in the email. Nothing is worked out a second way:
 *   - what is a Yelp lead, and the cost per lead   lead-cost-average.js
 *   - spend by day                                 weekly-logic.js dayShare (the Weekly tab)
 *   - signed, lost                                 stage-roles.js; dated by leaderboard-aggregate-logic.js saleDateMs
 *   - collected                                    agent-mcp-logic.js paymentsOf
 *   - margin                                       the finished jobs monday-money-logic.js margins() already worked out
 *
 * Boost credit is free ad money: reported on its own line, never in spend, cost per lead or profit.
 * A read that failed is said, never shown as 0. OWNER ONLY. Money in cents.
 */
const WL = require('./weekly-logic');
const Cost = require('./lead-cost-average');
const AM = require('./agent-mcp-logic');
const SR = require('./stage-roles');
const Jobs = require('./jobs-logic');
const Board = require('./leaderboard-aggregate-logic');
const { moneyValue } = require('./customer-estimate-rows');

const KEY = 'yelp';
const PERIOD = Object.freeze({ from: '2027-01-01', to: '2027-03-31' });
const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);
const money = WL.fmtDollars;
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];

// Stages that only come after an estimate went out (stage-roles.js keys).
const ESTIMATED = new Set(['estimate_submitted', 'supplement_requested', 'supplement_approved', 'estimate_sent_cash', 'negotiating', 'prequal_sent', 'loan_approved']);
const estimatedStage = (s) => ESTIMATED.has(SR.canonicalStageKey(s));
function gotEstimate(l) {
  return !!(AM.ms(l.lastSharedAt) || AM.ms(l.estimateSentAt)) || SR.isSale(l) || estimatedStage(l._stageKey || l.stage)
    || (Array.isArray(l.stageHistory) && l.stageHistory.some((h) => h && estimatedStage(h.to)));
}
function median(list) {
  if (!list.length) return null;
  const s = list.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function minutesText(m) {
  if (m < 1) return 'under a minute';
  if (m < 90) return plural(Math.round(m), 'minute');
  if (m < 2880) return (Math.round(m / 6) / 10) + ' hours';
  return (Math.round(m / 144) / 10) + ' days';
}
function spendOver(map, from, to) {
  let sum = 0; const missing = [];
  for (let d = from; d <= to; d = WL.addDays(d, 1)) {
    const v = Number(((map || {})[d.slice(0, 7)] || {})[KEY]);
    if (v > 0) sum += WL.dayShare(v, d);
    else if (missing.indexOf(d.slice(0, 7)) < 0) missing.push(d.slice(0, 7));
  }
  return { cents: sum, missing };
}

/** One column: every figure for from..to (days in the company's zone, both included). */
function column(c, from, to) {
  const start = WL.toMs(from, c.tz), end = WL.toMs(WL.addDays(to, 1), c.tz) - 1;
  const within = (ms) => !!ms && ms >= start && ms <= end;
  const reqs = c.requests.filter((r) => within(r.ms));
  const fresh = reqs.filter((r) => !r.repeat);
  const out = {
    from, to, counted: reqs.length, repeat: reqs.length - fresh.length, leads: reqs.length,
    spend: c.spendRead ? spendOver(c.spend.months, from, to) : null,
    credit: c.spendRead ? spendOver(c.spend.credits, from, to).cents : null,
    // One person can ask twice in a week: a customer is one estimate and one loss, however many requests.
    people: new Set(reqs.map((r) => r.lead.id)).size,
  };
  const who = [...new Map(reqs.map((r) => [r.lead.id, r.lead])).values()];
  // A past customer's card may have had its estimate years ago, so only new cards count here.
  out.fresh = fresh.length;
  out.estimated = fresh.filter((r) => gotEstimate(r.lead)).length;
  out.lost = who.filter((l) => SR.isLost(l)).length;

  const answered = [];
  out.noReply = 0;
  fresh.forEach((r) => {
    const at = WL.toMs(r.lead.firstRespondedAt, c.tz);
    if (at != null && at >= r.ms) answered.push((at - r.ms) / 60000);
    else if (at == null) out.noReply++;
  });
  out.answered = answered.length;
  out.medianMinutes = median(answered);

  const signed = c.sales.filter((s) => within(s.ms));
  out.signed = signed.length;
  out.signedCents = signed.reduce((s, x) => s + x.cents, 0);
  out.signedRepeat = signed.filter((x) => x.repeat).length;
  out.collectedCents = c.payments ? c.payments.filter((p) => within(p.ms)).reduce((s, p) => s + p.cents, 0) : null;

  if (!c.finished) out.margin = null;
  else {
    const done = c.finished.filter((j) => within(j.doneMs)), full = done.filter((j) => j.status === 'ok');
    const got = full.reduce((s, j) => s + j.collectedCents, 0), gp = full.reduce((s, j) => s + j.grossProfitCents, 0);
    out.margin = { finished: done.length, full: full.length, collectedCents: got, profitCents: gp, gmPct: got > 0 ? Math.round(gp / got * 1000) / 10 : null };
  }
  const rows = c.alerts && c.alerts.filter((a) => within(AM.ms(a.createdAt)));
  out.failures = rows ? { refused: rows.filter((a) => a.reason === 'refused').length, lost: rows.filter((a) => a.kind === 'delivery-failure' && a.reason !== 'refused').length,
    unalerted: rows.filter((a) => a.kind === 'lead-alert-watchdog').length } : null;
  return out;
}

/**
 * inp: monday-money-logic.js build()'s input, plus spendDoc { months, credits, leadCounts } | null and
 * deliveryAlerts [alert_outbox rows] | null (null = could not be read).
 * finished: every finished job from margins(), or null. Answers null outside the Boost period.
 */
function build(inp, week, finished) {
  if (week.to < PERIOD.from || week.from > PERIOD.to) return null;
  const tz = inp.tz, spend = inp.spendDoc || { months: inp.spendMonths || {} }, leads = AM.activeLeads(inp.leads);
  const all = Cost.requests(leads, KEY, tz);
  const since = new Map();                                      // a past customer's card -> their first Yelp request
  all.filter((r) => r.repeat).forEach((r) => { if (!Cost.isFrom(r.lead, KEY)) since.set(r.lead.id, Math.min(since.get(r.lead.id) || Infinity, r.ms)); });
  const mine = (id, ms) => { const f = since.get(id); return f === undefined ? null : ms >= f; };
  const own = new Set(leads.filter((l) => Cost.isFrom(l, KEY)).map((l) => l.id));

  const sales = [], firstSale = new Map();
  Jobs.jobRecords(leads, inp.jobsByLead).forEach((rec) => {
    if (rec.isProspect || !SR.isSale(rec)) return;
    const ms = Board.saleDateMs(rec);
    if (!ms || !(own.has(rec.id) || mine(rec.id, ms))) return;
    sales.push({ ms, cents: cents(moneyValue(rec.jobValue)), repeat: !own.has(rec.id) });
    if (!own.has(rec.id)) firstSale.set(rec.id, Math.min(firstSale.get(rec.id) || Infinity, ms));
  });
  // Money from a past customer is Yelp's only from the job they signed after asking on Yelp.
  const counts = (id, ms) => own.has(id) || (firstSale.has(id) && ms >= firstSale.get(id));
  const payments = inp.invoices == null ? null : [];
  (inp.invoices || []).forEach((inv) => {
    if (!inv || !inv.leadId || inv.deleted === true || inv.e2eTestData) return;
    AM.paymentsOf(inv).forEach((p) => { const ms = AM.ms(p.at); if (counts(inv.leadId, ms)) payments.push({ ms, cents: cents(p.amount) }); });
  });
  const c = {
    tz, spend, spendRead: inp.spendDoc !== null && inp.spendMonths != null, requests: all, sales, payments,
    finished: finished ? finished.filter((j) => counts(j.id, j.doneMs)) : null,
    alerts: Array.isArray(inp.deliveryAlerts) ? inp.deliveryAlerts.filter((a) => a && (a.collection === 'yelp_leads' || /^yelp_leads__/.test(String(a.leadId || '')))) : null,
  };
  const final = week.to >= PERIOD.to, to = final ? PERIOD.to : week.to;
  const total = column(c, PERIOD.from, to);
  // Priced as of the end of the period: a month still running then is priced on its days so far.
  const asOf = Math.min(inp.nowMs, WL.toMs(WL.addDays(to, 1), tz) - 1);
  const months = c.spendRead ? Cost.months({ leads, spend, key: KEY, nowMs: asOf, tz }).filter((m) => m.month >= PERIOD.from.slice(0, 7) && m.month <= to.slice(0, 7)) : null;
  // Yelp's own count is for whole months, so it only corrects the total, never one week.
  if (months) total.leads = Math.max(total.counted, months.reduce((s, m) => s + m.leads, 0));
  return { week: column(c, week.from, week.to), total, months, final };
}

// ── the words ───────────────────────────────────────────────────────────
function monthCost(m) {
  const n = monthName(m.month);
  if (m.status === 'final') return n + ' ' + money(m.perLeadCents);
  if (m.status === 'provisional') return n + ' ' + money(m.perLeadCents) + ' so far (provisional)';
  if (m.status === 'carried') return n + ' about ' + money(m.perLeadCents) + ' (provisional, ' + monthName(m.from) + '\'s average until ' + (m.noLeads ? 'a lead comes in' : n + '\'s bill is typed in') + ')';
  return n + ' not known yet: ' + (m.noLeads ? 'no leads to split the bill over' : 'type in the bill');
}
const spendWords = (s) => (!s ? 'could not be read' : !s.cents && s.missing.length ? 'not typed in' : money(s.cents) + (s.missing.length ? ' (' + s.missing.map(monthName).join(' and ') + ' not typed in)' : ''));
const failWords = (f) => {
  if (!f) return 'could not be read';
  const bits = [f.lost ? plural(f.lost, 'lead') + ' that did not get saved' : '', f.unalerted ? plural(f.unalerted, 'lead') + ' whose first alert did not go through' : '',
    f.refused ? 'refused deliveries on ' + plural(f.refused, 'day') : ''].filter(Boolean);
  return bits.length ? bits.join(', ') : 'none';
};
const marginWords = (m) => {
  if (!m) return 'could not be read';
  if (!m.finished) return 'no jobs finished';
  if (!m.full) return plural(m.finished, 'job') + ' finished, costs not all logged';
  return m.gmPct.toFixed(1) + '% on ' + plural(m.full, 'job') + (m.finished > m.full ? ' (' + (m.finished - m.full) + ' more with costs missing)' : '');
};

/** { title, rows: [[left, right]], note } for the email, or null. */
function section(d) {
  if (!d) return null;
  const w = d.week, t = d.total, two = (f) => (d.final ? f(t) : 'Last week ' + f(w) + ' · since Jan 1 ' + f(t));
  const rows = [
    ['Spend (cash)', two((x) => spendWords(x.spend))],
    ['Boost credit used', two((x) => (x.credit == null ? 'could not be read' : x.credit ? money(x.credit) : 'not typed in'))],
    ['Leads', two((x) => String(x.leads) + (x.repeat ? ' (' + x.repeat + ' from past customers)' : '') + (x.leads > x.counted ? ', ' + x.counted + ' of them in NBD Pro' : ''))],
    ['Cost per lead', d.months ? d.months.map(monthCost).join('. ') : 'could not be read'],
    ['Got an estimate', two((x) => (x.fresh ? x.estimated + ' of ' + x.fresh + ' new customers (' + Math.round(x.estimated / x.fresh * 100) + '%)' : 'no new customers'))],
    ['Jobs signed', two((x) => (x.signed ? x.signed + ' (' + money(x.signedCents) + ')' : '0'))],
    ['Cost per signed job', t.spend == null ? 'could not be read' : !t.spend.cents ? 'needs the spend typed in' : t.signed ? money(Math.round(t.spend.cents / t.signed)) + ' since Jan 1' + (t.spend.missing.length ? ', at least' : '') : 'no jobs signed yet'],
    ['Collected', two((x) => (x.collectedCents == null ? 'could not be read' : money(x.collectedCents)))],
    ['Gross margin', two((x) => marginWords(x.margin)) + '. Target: 50% or more.'],
    ['First reply', two((x) => (x.answered ? minutesText(x.medianMinutes) + ' (middle of ' + x.answered + ')' : 'none logged') + (x.noReply ? ', ' + x.noReply + ' with no reply logged' : ''))],
    ['Lost', two((x) => String(x.lost))],
    ['Failed deliveries', two((x) => failWords(x.failures))],
  ];
  const m = t.margin;
  if (m && m.full && t.spend && t.spend.cents && !t.spend.missing.length) {
    const left = m.profitCents - t.spend.cents;
    rows.splice(9, 0, ['Return on spend', money(m.profitCents) + ' gross profit on finished jobs, less ' + money(t.spend.cents) + ' spend, is ' + money(left) + ' since Jan 1 (' + Math.round(left / t.spend.cents * 100) + '%)']);
  }
  return {
    title: d.final ? 'Yelp Boost final review, Jan 1 to Mar 31' : 'Yelp, last week and since Jan 1',
    rows,
    note: 'Counts every Yelp card, confirmed or not, and past customers who asked again on Yelp. Boost credit is free, so it is not in the spend, the cost per lead or the return. '
      + 'Jobs signed lately aren\'t finished, so the return starts low. Net margin isn\'t shown because overhead isn\'t split by lead source. Replies count only when they are logged in NBD Pro.',
  };
}

module.exports = { PERIOD, build, section };

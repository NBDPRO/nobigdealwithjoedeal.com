'use strict';
/**
 * monday-money-logic.js — the pure rules behind the owner's Monday money email
 * (2026-12-27, J-058; functions/monday-money.js reads and sends).
 *
 * Four things, for the Monday to Sunday that just ended, in the company's zone:
 *   1. lead spend by source, with that week's leads;
 *   2. jobs won by source;
 *   3. the margin of each job finished that week, and every finished job that
 *      has no margin because its costs are missing;
 *   4. unpaid balances, as of now.
 *
 * NOTHING here is worked out a second way. Each figure comes from the rule its
 * own screen uses, so the email and the screens agree:
 *   - spend + leads   weekly-logic.js weekReport (the Weekly tab), by the owner's
 *                     CONFIRMED source; spend is what the owner typed for the month,
 *                     split by day.
 *   - lead prices     a source with no month typed falls back to the prices its own
 *                     leads carry (Thumbtack sends one with each lead), the rule of
 *                     docs/pro/js/numbers-logic.js spendBySource. Always labelled.
 *   - jobs won        stage-roles.js isSale on jobs-logic.js jobRecords, dated by
 *                     leaderboard-aggregate-logic.js saleDateMs (the Team screen).
 *   - margins         job-cost-audit-logic.js jobProfit (the profit scoreboard; the
 *                     file is a byte-identical copy of the docs/pro/js one).
 *   - unpaid          invoice-owed.js owedDollarsOf + ky-insurance-law.js
 *                     invoiceOverdue (Money's A/R), a linked copy counted once.
 *
 *   - Yelp           yelp-report-logic.js, a section of its own from January through
 *                     March 2027 (the Boost period; J-100).
 *
 * A read that failed is null and the email SAYS so. Never $0 for "could not read",
 * never a margin for a job with a cost missing.
 *
 * OWNER ONLY: spend, cost and margin. Money in cents. Pure: no I/O.
 */
const WL = require('./weekly-logic');
const D = require('./owner-weekly-digest-logic');
const AM = require('./agent-mcp-logic');
const SR = require('./stage-roles');
const Jobs = require('./jobs-logic');
const Board = require('./leaderboard-aggregate-logic');
const Audit = require('./job-cost-audit-logic');
const Owed = require('./invoice-owed');
const KyLaw = require('./ky-insurance-law');
const { moneyValue } = require('./customer-estimate-rows');
const Yelp = require('./yelp-report-logic');

// confirmedSource -> the key(s) its ad spend is typed under: a copy of
// docs/pro/js/lead-source-fixer.js SPEND_KEY (pinned equal by tests/monday-money-2026-12-27.test.js).
const SPEND_KEY = { yelp: 'yelp', thumbtack_paid: 'thumbtack', angi_homeadvisor: ['angi', 'homeadvisor'],
  meta_ads: 'facebook', nextdoor: 'nextdoor', google_lsa: 'google_lsa', direct_mail: 'direct_mail' };
const spendKeysOf = (k) => (Object.prototype.hasOwnProperty.call(SPEND_KEY, k) ? [].concat(SPEND_KEY[k]) : null);
// Shown every week, even with nothing in it: a missing Yelp bill is the thing to notice.
const ALWAYS_SHOWN = ['thumbtack_paid', 'yelp'];
const LABEL = new Map(D.SOURCES.map((s) => [s.key, s.label]));
const labelOf = (k) => LABEL.get(k) || 'Source not picked yet';
const isSourceKey = (k) => typeof k === 'string' && LABEL.has(k);
const sourceKeyOf = (l) => { const k = D.sourceOf(l && l.confirmedSource); return isSourceKey(k) ? k : 'unconfirmed'; };

const MAX_ROWS = 10; // per list; the rest is a "+N more" line
const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);
const money = WL.fmtDollars;
const spendKey = (source) => String(source == null ? '' : source).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
function nameOf(l, inv) {
  const n = l ? AM.minimalLead(l).name : '';
  return String(n || (inv && inv.customerName) || (l && String(l.address || '').split(',')[0]) || 'Customer').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Customer';
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
const shortDay = (ymd) => MONTHS[Number(ymd.slice(5, 7)) - 1].slice(0, 3) + ' ' + Number(ymd.slice(8, 10));
function weekLabel(w) {
  return shortDay(w.from) + ' to ' + (w.from.slice(0, 7) === w.to.slice(0, 7) ? String(Number(w.to.slice(8, 10))) : shortDay(w.to));
}

/**
 * Linked invoices that are a second copy of another live invoice on the same customer with the same number.
 * The rule of docs/pro/js/external-invoice.js shadowedExternalIds (the test runs both on the same invoices).
 */
const DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
const numberKey = (n) => String(n == null ? '' : n).trim().replace(/^#\s*/, '').replace(/\s+/g, ' ').toUpperCase().slice(0, 40);
function shadowedExternalIds(invoices) {
  const live = (invoices || []).filter((i) => i && i.deleted !== true && !i.deletedAt && !DEAD[String(i.status || '').toLowerCase()] && i.leadId);
  const seen = new Set(), out = new Set();
  live.filter((i) => i.source !== 'external').forEach((i) => {
    const filed = i.paper && typeof i.paper === 'object' && i.paper.invoice;
    [i.externalNumber, i.invoiceNumber, i.nbdInvoiceNumber, i.stripeInvoiceNumber, filed && filed.instanceId]
      .forEach((n) => { const k = numberKey(n); if (k) seen.add(i.leadId + '|' + k); });
  });
  live.filter((i) => i.source === 'external' && i.id).forEach((i) => {
    const k = numberKey(i.externalNumber || i.invoiceNumber);
    if (!k) return;
    if (seen.has(i.leadId + '|' + k)) out.add(i.id); else seen.add(i.leadId + '|' + k);
  });
  return out;
}

/** Spend, leads and wins by source for the week. */
function bySource(inp, week) {
  const leads = AM.activeLeads(inp.leads);
  const rep = WL.weekReport({ leads, jobsByLead: inp.jobsByLead || {}, spendMonths: inp.spendMonths || {}, spendKeyOf: spendKeysOf,
    sourceKeys: D.SOURCES.map((s) => s.key), isSourceKey, sourceOf: D.sourceOf, nowMs: inp.nowMs, tz: inp.tz, weekStart: week.from });
  const rows = new Map();
  const row = (k) => { if (!rows.has(k)) rows.set(k, { key: k, label: labelOf(k), leads: 0, won: 0, wonCents: 0, spend: null }); return rows.get(k); };
  ALWAYS_SHOWN.forEach(row);
  rep.rows.forEach((r) => { row(r.source).leads = r.leads; });

  // Won = the sale date falls in the week. One record per job, so a repeat customer's second job counts.
  Jobs.jobRecords(leads, inp.jobsByLead).forEach((rec) => {
    if (!SR.isSale(rec)) return;
    const t = Board.saleDateMs(rec);
    if (!t || t < week.startMs || t > week.endMs) return;
    const r = row(sourceKeyOf(rec));
    r.won++; r.wonCents += cents(moneyValue(rec.jobValue));
  });

  const months = [...new Set([week.from.slice(0, 7), week.to.slice(0, 7)])];
  const reported = new Map(rep.rows.map((r) => [r.source, r]));
  const inWeek = leads.filter((l) => {
    if (l.isProspect || l.importedAt != null || l.meter === 'import') return false;
    const t = WL.toMs(l.createdAt, inp.tz);
    return t != null && t >= week.startMs && t <= week.endMs;
  });
  rows.forEach((r) => {
    const keys = spendKeysOf(r.key);
    if (!keys) return;                                            // not a paid source
    if (inp.spendMonths == null) { r.spend = { basis: 'unread', cents: null }; return; }
    const rr = reported.get(r.key) || {};
    if (rr.spendCents != null) { r.spend = { basis: 'typed', cents: rr.spendCents }; return; }
    if ((rr.spendMissingMonths || []).length) { r.spend = { basis: 'part', cents: rr.spendPartialCents, missing: rr.spendMissingMonths }; return; }
    const priced = inWeek.filter((l) => keys.indexOf(spendKey(l.source)) !== -1);
    const withPrice = priced.filter((l) => cents(moneyValue(l.leadCost)) > 0);
    if (withPrice.length) {
      r.spend = { basis: 'leads', cents: withPrice.reduce((s, l) => s + cents(moneyValue(l.leadCost)), 0), priced: withPrice.length, unpriced: priced.length - withPrice.length };
    } else r.spend = { basis: 'none', cents: null, missing: months };
  });
  const list = [...rows.values()].sort((a, b) => (a.key === 'unconfirmed') - (b.key === 'unconfirmed')
    || ((b.spend && b.spend.cents) || 0) - ((a.spend && a.spend.cents) || 0) || b.won - a.won || b.leads - a.leads || (a.label < b.label ? -1 : 1));
  const sum = (f) => list.reduce((s, r) => s + f(r), 0);
  return {
    rows: list, leads: rep.total.leads, won: sum((r) => r.won), wonCents: sum((r) => r.wonCents),
    spendCents: sum((r) => (r.spend && r.spend.cents) || 0),
    spendComplete: list.every((r) => !r.spend || r.spend.basis === 'typed' || (r.spend.basis === 'leads' && !r.spend.unpriced)),
  };
}

/** Unpaid invoices by customer, biggest first. null when invoices could not be read. */
function unpaid(inp) {
  if (inp.invoices == null) return null;
  const byId = new Map((inp.leads || []).filter((l) => l && l.id).map((l) => [l.id, l]));
  const shadowed = shadowedExternalIds(inp.invoices);
  const now = new Date(inp.nowMs), people = new Map();
  inp.invoices.forEach((inv) => {
    if (!inv || inv.e2eTestData || shadowed.has(inv.id)) return;
    const c = cents(Owed.owedDollarsOf(inv));
    if (c <= 0) return;
    const lead = byId.get(inv.leadId) || null;
    const st = KyLaw.invoiceOverdue(inv, lead, now, inp.tz);
    const k = inv.leadId || 'invoice:' + inv.id;
    const p = people.get(k) || { leadId: inv.leadId || null, name: nameOf(lead, inv), cents: 0, days: 0, held: false };
    p.cents += c;
    if (st.overdue) p.days = Math.max(p.days, st.days);
    if (st.held) p.held = true;
    people.set(k, p);
  });
  const rows = [...people.values()].sort((a, b) => b.cents - a.cents || (a.name < b.name ? -1 : 1));
  const late = rows.filter((r) => r.days > 0);
  return { rows, cents: rows.reduce((s, r) => s + r.cents, 0), late: late.length };
}

/** The margins. null when payments or job costs could not be read. */
function margins(inp, week, owedRows) {
  if (inp.invoices == null || inp.expenses == null) return null;
  const collected = {}, costs = {}, owedBy = new Map((owedRows || []).map((r) => [r.leadId, r.cents]));
  inp.invoices.forEach((inv) => {
    if (!inv || !inv.leadId || inv.deleted === true || inv.e2eTestData) return;
    AM.paymentsOf(inv).forEach((p) => { collected[inv.leadId] = (collected[inv.leadId] || 0) + cents(p.amount); });
  });
  inp.expenses.forEach((e) => { if (e && e.leadId) (costs[e.leadId] = costs[e.leadId] || []).push(e); });
  const jobs = [];
  AM.activeLeads(inp.leads).forEach((l) => {
    if (l.isProspect || !SR.isSale(l)) return;
    const c = Math.max(0, collected[l.id] || 0);
    const p = Audit.jobProfit({ id: l.id, collectedCents: c, phase: Audit.phaseFor(SR.roleFor(l), c), audit: l.costAudit }, costs[l.id] || []);
    if (p.status === 'open') return;                              // not finished yet
    // Never updatedAt: an edit to an old job does not finish it again.
    const done = AM.ms(l.completedAt) || AM.ms(l.installCompletedAt) || AM.ms(l.stageStartedAt);
    jobs.push(Object.assign(p, { name: nameOf(l), owedCents: owedBy.get(l.id) || 0, doneMs: done, thisWeek: done >= week.startMs && done <= week.endMs }));
  });
  const big = (a, b) => b.collectedCents - a.collectedCents || (a.name < b.name ? -1 : 1);
  const recent = jobs.filter((j) => j.thisWeek).sort(big), full = recent.filter((j) => j.status === 'ok');
  const got = full.reduce((s, j) => s + j.collectedCents, 0), profit = full.reduce((s, j) => s + j.grossProfitCents, 0);
  return {
    recent, counted: full.length, collectedCents: got, profitCents: profit,
    gmPct: got > 0 ? Math.round(profit / got * 1000) / 10 : null, band: full.length ? Audit.gmBand(profit, got) : null,
    missing: jobs.filter((j) => j.status === 'costs_missing').sort(big), all: jobs,
  };
}

/**
 * inp: { leads, jobsByLead|null, invoices|null, expenses|null, spendMonths|null, nowMs, tz,
 *        spendDoc|null, deliveryAlerts|null (the Yelp section only) }
 *   null = that read failed (leads must be read: without them there is no email).
 */
function build(inp) {
  const i = Object.assign({}, inp, { tz: AM.validTimeZone(inp.tz) ? inp.tz : WL.DEFAULT_TZ });
  const last = D.lastWeek(AM.dayInZone(i.nowMs, i.tz));
  const week = WL.weekBounds(last.from, i.tz);
  const sources = bySource(i, week), owed = unpaid(i), done = margins(i, week, owed && owed.rows);
  return { week, sources, owed, margins: done, yelp: Yelp.build(i, week, done && done.all), jobsUnread: i.jobsByLead == null };
}

// ── the words ───────────────────────────────────────────────────────────
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const joinMonths = (l) => l.map(monthName).join(' and ');
const BAND = { target: 'on target', under: 'under target', red: 'low', danger: 'very low' };

function spendText(s) {
  if (!s) return 'No ad spend';
  if (s.basis === 'unread') return 'Could not read';
  if (s.basis === 'typed') return money(s.cents);
  if (s.basis === 'part') return money(s.cents) + ' so far, ' + joinMonths(s.missing) + ' not typed in';
  if (s.basis === 'leads') return money(s.cents) + ' from lead prices' + (s.unpriced ? ' (' + plural(s.unpriced, 'lead') + ' with no price)' : '');
  return joinMonths(s.missing) + ' not typed in';
}
function jobText(j) {
  if (j.status === 'costs_missing') return 'No margin: ' + j.missingText + ' not logged';
  if (j.status === 'no_payment') return 'No margin: nothing collected yet';
  return j.gmPct.toFixed(1) + '%, ' + BAND[j.band] + '. ' + money(j.grossProfitCents) + ' profit on ' + money(j.collectedCents) + ' collected'
    + (j.estimated ? ', with an estimated cost' : '') + (j.owedCents ? '. Still owes ' + money(j.owedCents) : '');
}
function owedText(r) {
  return money(r.cents) + (r.days ? ', ' + plural(r.days, 'day') + ' late' : '') + (r.held ? ', on a Kentucky hold, so don\'t ask for payment yet' : '');
}
function capped(rows, map) {
  const out = rows.slice(0, MAX_ROWS).map(map);
  if (rows.length > MAX_ROWS) out.push(['+ ' + (rows.length - MAX_ROWS) + ' more in NBD Pro', '']);
  return out;
}

/** What the owner has to do for next week's numbers to be whole. */
function toDo(d) {
  const out = [];
  const typeIn = d.sources.rows.filter((r) => r.spend && (r.spend.basis === 'none' || r.spend.basis === 'part'));
  if (typeIn.length) out.push('Type in ' + typeIn.map((r) => r.label.replace(/ \(.*\)$/, '') + '\'s spend for ' + joinMonths(r.spend.missing)).join(', and ') + ': Where customers came from, then Weekly.');
  const un = d.sources.rows.find((r) => r.key === 'unconfirmed');
  if (un && (un.leads || un.won)) {
    const what = [un.leads ? plural(un.leads, 'lead') : '', un.won ? plural(un.won, 'won job') : ''].filter(Boolean).join(' and ');
    out.push('Pick a source for ' + what + ': Where customers came from.');
  }
  if (d.margins && d.margins.missing.length) out.push('Log the missing costs on ' + plural(d.margins.missing.length, 'finished job') + ': the Job cost auditor in Expenses.');
  return out;
}

/** The email as plain blocks: { subject, lead, todo[], sections[{ title, note, rows[[left, right]] }] }. */
function view(d) {
  const s = d.sources, m = d.margins, o = d.owed, when = weekLabel(d.week);
  const spent = s.spendCents || s.spendComplete ? 'You spent ' + (s.spendComplete ? '' : 'at least ') + money(s.spendCents) + ' on leads' : 'Your lead spend isn\'t in yet';
  const lead = spent + ', won ' + plural(s.won, 'job') + (o ? ' and are owed ' + money(o.cents) + '.' : '. Unpaid balances could not be read.');
  const sections = [];
  sections.push({
    title: 'Lead spend and jobs won, by source',
    rows: s.rows.map((r) => [r.label, [r.key === 'unconfirmed' ? '' : spendText(r.spend), plural(r.leads, 'lead'), r.won ? plural(r.won, 'job') + ' won (' + money(r.wonCents) + ' signed)' : 'no jobs won'].filter(Boolean).join(' · ')]),
    note: 'Signed is the job\'s value, not money collected. Lead prices don\'t take off Thumbtack refunds.' + (d.jobsUnread ? ' Repeat customers\' extra jobs could not be read, so wins may be low.' : ''),
  });
  const yelp = Yelp.section(d.yelp);
  if (yelp) sections.push(yelp);
  if (!m) sections.push({ title: 'Margins on jobs finished last week', rows: [], note: 'Payments or job costs could not be read, so no margin is shown. This is not $0.' });
  else {
    sections.push({
      title: 'Margins on jobs finished last week',
      rows: capped(m.recent, (j) => [j.name, jobText(j)]),
      note: !m.recent.length ? 'No jobs were marked finished last week.'
        : m.counted ? 'Together: ' + m.gmPct.toFixed(1) + '%, ' + money(m.profitCents) + ' profit on ' + money(m.collectedCents) + ' collected, from ' + plural(m.counted, 'job') + ' with every cost in.' : 'None of them has every cost in, so there is no total.',
    });
    if (m.missing.length) sections.push({
      title: 'Finished jobs with no margin yet (' + m.missing.length + ')',
      rows: capped(m.missing, (j) => [j.name, money(j.collectedCents) + ' collected, missing ' + j.missingText]),
      note: 'A job shows a margin once its costs are logged, or marked not needed.',
    });
  }
  if (!o) sections.push({ title: 'Unpaid balances', rows: [], note: 'Invoices could not be read. This is not $0.' });
  else sections.push({
    title: 'Unpaid balances (' + money(o.cents) + ')',
    rows: capped(o.rows, (r) => [r.name, owedText(r)]),
    note: o.rows.length ? (o.late ? plural(o.late, 'customer is', 'customers are') + ' past the due date.' : 'Nobody is past the due date.') : 'Nobody owes you money on an invoice.',
  });
  return { subject: 'Monday money, ' + when, when, lead, todo: toDo(d), sections };
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FOOT = 'Sent only to you by NBD Pro. It has your costs and margins, so don\'t forward it.';

function render(d) {
  const v = view(d);
  const h2 = (t) => `<h2 style="font-size:16px;margin:26px 0 6px;color:#1a3057;border-bottom:2px solid #BD5728;padding-bottom:4px">${esc(t)}</h2>`;
  const table = (rows) => rows.length ? `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([l, r]) =>
    `<tr><td style="padding:8px 8px 8px 0;border-bottom:1px solid #e5e7eb;vertical-align:top;font-weight:700;color:#14181F;width:38%">${esc(l)}</td><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;vertical-align:top;color:#374151">${esc(r)}</td></tr>`).join('')}</table>` : '';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(v.subject)}</title></head>
<body style="font-family:'Barlow','Segoe UI',Roboto,Arial,sans-serif;line-height:1.45;background:#f5f5f5;margin:0;color:#14181F">
<div style="max-width:640px;margin:0 auto;background:#fff">
<div style="background:#1a3057;color:#fff;padding:20px"><div style="font-size:22px;font-weight:700">Monday money</div><div style="font-size:14px;margin-top:2px">${esc(v.when)}</div></div>
<div style="padding:18px 20px 24px"><p style="font-size:17px;font-weight:700;margin:0">${esc(v.lead)}</p>
${v.todo.length ? `<div style="background:#eef2f7;border-radius:8px;padding:12px 14px;margin-top:14px;font-size:14px"><div style="font-weight:700;margin-bottom:4px">To fill the gaps</div><ul style="margin:0;padding-left:18px">${v.todo.map((t) => `<li style="margin:4px 0">${esc(t)}</li>`).join('')}</ul></div>` : ''}
${v.sections.map((s) => h2(s.title) + table(s.rows) + (s.note ? `<p style="font-size:13px;color:#4C4C4D;margin:8px 0 0">${esc(s.note)}</p>` : '')).join('\n')}
<p style="font-size:12px;color:#4C4C4D;margin:28px 0 0">${esc(FOOT)}</p></div></div></body></html>`;
  const text = ['Monday money, ' + v.when, '', v.lead, ''].concat(v.todo.length ? ['TO FILL THE GAPS'].concat(v.todo.map((t) => '- ' + t), '') : [],
    ...v.sections.map((s) => [s.title.toUpperCase()].concat(s.rows.map(([l, r]) => '- ' + l + (r ? ': ' + r : '')), s.note ? [s.note] : [], '')), FOOT).join('\n');
  return { subject: v.subject, html, text };
}

module.exports = { SPEND_KEY, ALWAYS_SHOWN, spendKeysOf, shadowedExternalIds, build, view, render };

'use strict';
/**
 * year-end-package-logic.js: the figures and the sheets of the CPA year-end package (flag
 * cpaYearEndPackage, J-086, 2026-12-27). Pure: no reads, no writes. functions/year-end-package.js gathers.
 *
 * It adds no second version of a figure NBD Pro already has:
 *   - collected      agent-mcp-logic.js paymentsOf, each payment on its own date (Money's "Collected")
 *   - costs          amount + sales tax, a credit subtracts (Money's "Spent"; a sheet ties the two together)
 *   - job profit     job-cost-audit-logic.js jobProfit: no margin for a job with a cost missing
 *   - subs           the payee rules of the sub paperwork tracker, the 1099 limits and pre-tax total of Money
 *   - Stripe         the ledger rules of the Stripe card (stripe-ledger-ui-logic.js monthTotals)
 *
 * THE RULE: what NBD Pro does not know is said, never shown as $0 and never guessed. Not tax advice: every
 * tax line is a suggestion the CPA confirms.
 *
 * PRIVACY: no phone, email, street address, note, card digits or tax ID goes into the file. scrub() takes a
 * number like that out of a name somebody typed it into. A W-9 shows as on file, asked for or missing.
 */
const AM = require('./agent-mcp-logic');
const SR = require('./stage-roles');
const Audit = require('./job-cost-audit-logic');
const Zone = require('./leaderboard-aggregate-logic');
const { shadowedExternalIds } = require('./monday-money-logic');

// ── the category map ────────────────────────────────────────────────────
// key, label (docs/pro/js/expense-config.js; a test pins both), the Schedule C line it USUALLY goes on
// (line names and numbers from the IRS 2026 draft form), and what the CPA has to decide. A line number moves
// between years, so the name is always printed with it.
const CATS = [
  ['lead_acquisition', 'Lead / Acquisition Cost', 'Advertising', '8', ''],
  ['marketing', 'Marketing & Advertising', 'Advertising', '8', ''],
  ['vehicle_fuel', 'Vehicle & Fuel', 'Car and truck expenses', '9', 'Actual vehicle costs or the mileage rate for a vehicle, not both.'],
  ['subcontractor', 'Subcontractor', 'Contract labor', '11', ''],
  ['insurance', 'Insurance', 'Insurance (other than health)', '15', 'Health insurance goes somewhere else on the return.'],
  ['professional_admin', 'Professional & Admin', 'Legal and professional services', '17', ''],
  ['office_supplies', 'Office & Supplies', 'Office expense', '18', ''],
  ['equipment_dumpster', 'Equipment & Dumpster', 'Rent or lease: vehicles, machinery and equipment', '20a', 'Rentals and dumpsters are mixed here.'],
  ['materials', 'Materials', 'Supplies', '22', 'Supplies, or cost of goods sold in Part III.'],
  ['disposal', 'Disposal / Tear-off', 'Supplies', '22', 'Dump fees: supplies or other expenses.'],
  ['tools_small_equipment', 'Tools & Small Equipment', 'Supplies', '22', 'A large tool may need to be depreciated (line 13).'],
  ['permits_fees', 'Permits & Fees', 'Taxes and licenses', '23', ''],
  ['phone_internet', 'Phone & Internet', 'Utilities', '25', 'Only the business share counts.'],
  ['direct_labor', 'Direct Labor (crew)', 'Wages', '26', 'Wages if they are employees, contract labor (line 11) if they are not.'],
  ['software', 'Software & Subscriptions', 'Other expenses', '27b', ''],
  ['other_direct', 'Other job cost', 'Other expenses', '27b', ''],
].map(([key, label, line, no, ask]) => ({ key, label, line, no, ask }));
const CAT = new Map(CATS.map((c, i) => [c.key, Object.assign({ order: i }, c)]));
const NO_LINE = { line: 'No tax line picked', no: '', order: 99, ask: 'NBD Pro has no category for these. They need one before they go on a return.' };
const lineText = (c) => (c.no ? c.line + ' (line ' + c.no + ')' : c.line);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PAID_FROM = { business_credit_card: 'Business credit card', business_debit_card: 'Business debit card', personal_card: 'Personal card', cash: 'Cash', atm: 'ATM withdrawal', check: 'Check', other: 'Other' };
const SUB_CATS = ['subcontractor', 'direct_labor'];             // the two Money's 1099 worklist adds up
const CORP = /^(s_corp|c_corp|s corporation|c corporation)$/i;
const CLASS_LABEL = { individual: 'Individual / sole proprietor', partnership: 'Partnership', llc: 'LLC (not taxed as a corporation)', attorney: 'Attorney / law firm', c_corp: 'C corporation', s_corp: 'S corporation', materials_only: 'Materials only' };
const UNKNOWN_PAYEE = /\b(payee unknown|unknown payee|unknown|unidentified|cash withdrawal|atm withdrawal)\b/i;
const NOT_BILLED = new Set(['void', 'voided', 'cancelled', 'canceled', 'uncollectible']); // Money's owed rule, less paid and draft
/** 1099-NEC limit in cents: Money's thresholdCents (a test pins it). */
const limitCents = (year) => ({ 2024: 60000, 2025: 60000, 2026: 200000 }[year] || 200000);

// ── small readers ───────────────────────────────────────────────────────
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
const cents = (dollars) => Math.round((parseFloat(dollars) || 0) * 100);
const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const usd = (c) => (c < 0 ? '-' : '') + '$' + Math.floor(Math.abs(c) / 100).toString().replace(/\B(?=(\d{3})+$)/g, ',') + '.' + String(Math.abs(c) % 100).padStart(2, '0');
const longDay = (d) => MONTHS[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8)) + ', ' + d.slice(0, 4);
const whole = (c) => usd(c).replace(/\.00$/, '');

const GONE = '[number left out]';
/** Free text on its way into the file: anything shaped like a tax ID, card, account, phone or email comes out. */
function scrub(v, n) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 400)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email left out]')
    .replace(/\d(?:[ .-]?\d){12,18}/g, GONE)
    .replace(/(?<!\d)\d{3}[ .-]\d{2}[ .-]\d{4}(?!\d)/g, GONE)
    .replace(/(?<!\d)\d{2}[ -]\d{7}(?!\d)/g, GONE)
    .replace(/(?:\+?1[ .-]?)?\(?(?<!\d)\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)/g, GONE)
    .replace(/\d{9,}/g, GONE).slice(0, n || 80);
}
/** The company's calendar day of a stored date. A plain 'YYYY-MM-DD' is that day, never UTC midnight. */
function dayOf(v, tz) {
  if (typeof v === 'string') { const m = /^(\d{4}-\d{2}-\d{2})$/.exec(v.trim()); if (m) return m[1]; }
  const ms = Zone.toMs(v);
  return ms ? Zone.ymdInZone(ms, tz) : '';
}
/** One cost, tax included, a credit negative. Money's rule (expenseCentsOf). */
function costOf(e) {
  const base = e.amountCents != null && e.amountCents !== '' ? int(e.amountCents) : cents(e.amount);
  const sign = e.entryType === 'credit' ? -1 : 1;
  return { pre: sign * base, tax: sign * int(e.taxCents), total: sign * (base + int(e.taxCents)) };
}

// ── payees: the rules of docs/pro/js/sub-paperwork-logic.js (a test runs both on the same names) ──
const SUFFIX = { llc: 1, inc: 1, co: 1, corp: 1, company: 1, ltd: 1 };
function payeeKey(name) {
  const t = String(name == null ? '' : name).toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/&/g, ' and ').replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  while (t.length > 1 && SUFFIX[t[t.length - 1]]) t.pop();
  return t.join(' ');
}
const rosterKeys = (r) => [r.name, r.legalName].concat(Array.isArray(r.aliases) ? r.aliases : []).map(payeeKey).filter(Boolean);
function resolveSub(e, roster) {
  if (e.subId) { const hit = roster.find((r) => r.id === e.subId); if (hit) return hit; }
  const k = payeeKey(e.supplier);
  return k ? roster.find((r) => rosterKeys(r).includes(k)) || null : null;
}
/** card | direct (cash, check, Zelle, ATM) | unknown. How a payment was made decides who reports it. */
function howPaid(e) {
  const m = String(e.paymentMethod || '').toLowerCase();
  if (m === 'cash' || m === 'check' || m === 'zelle') return 'direct';
  if (/^(business_credit_card|business_debit_card|personal_card)$/.test(e.paidFrom || '')) return 'card';
  return /^(cash|atm|check)$/.test(e.paidFrom || '') ? 'direct' : 'unknown';
}
const METHOD = { cash: 'Cash', check: 'Check', zelle: 'Zelle', other: 'Other' };
/** The one word for how a cost was paid. Zelle has no "paid from" of its own, so the method wins there. */
const paidLabel = (e) => { const m = METHOD[String(e.paymentMethod || '').toLowerCase()]; return m === 'Zelle' ? m : PAID_FROM[e.paidFrom] || m || 'Not said'; };
const hasReceipt = (e) => !!(e.receiptStoragePath || e.receiptUrl || e.receiptPath || e.receiptDocRef || (Array.isArray(e.attachments) && e.attachments.length) || (Array.isArray(e.proofPaths) && e.proofPaths.length));

/**
 * inp: { company: { name, legalName }, year, nowMs, tz, leads, invoices, expenses, subs, suppliers,
 *        stripe | null, spendMonths | null, imports | null }      null = that read failed, and the file says so
 */
function build(inp) {
  const { year, tz } = inp, y = String(year), today = Zone.ymdInZone(inp.nowMs, tz);
  const inYear = (d) => d.slice(0, 4) === y;
  const leads = new Map((inp.leads || []).filter((l) => l && l.id && !l.e2eTestData).map((l) => [l.id, l]));
  const testLead = new Set((inp.leads || []).filter((l) => l && l.e2eTestData).map((l) => l.id));
  const nameOf = (id) => {
    const l = id && leads.get(id);
    if (!l) return id ? 'Customer no longer in NBD Pro' : '';
    return (scrub(AM.minimalLead(l).name) || 'Customer with no name') + (l.deleted === true ? ' (deleted)' : '');
  };

  // ── money in ──
  const invoices = (inp.invoices || []).filter((i) => i && i.deleted !== true && !i.e2eTestData && !testLead.has(i.leadId));
  const shadow = shadowedExternalIds(invoices);
  const paid = [], undated = [], twice = [];
  invoices.forEach((inv) => {
    const list = AM.paymentsOf(inv).map((p) => ({ cents: cents(p.amount), day: dayOf(p.at, tz), refund: p.refund === true, leadId: inv.leadId || '', inv }));
    list.forEach((p) => { if (p.day) paid.push(p); });
    const dated = sum(list.filter((p) => !p.refund && p.day), (p) => p.cents);
    const looseCents = sum((Array.isArray(inv.payments) ? inv.payments : []).filter((p) => p && parseFloat(p.amount) && p.at == null && p.date == null), (p) => cents(p.amount));
    const loose = looseCents !== 0, status = String(inv.status || '').toLowerCase();
    // Voiding sets the balance to 0 with nothing paid, and an unpaid invoice may never have recorded a balance.
    // On those, only a payment somebody typed in is a payment.
    const typedOnly = NOT_BILLED.has(status) || (inv.balanceDue == null && status !== 'paid');
    const got = typedOnly ? dated + Math.max(0, looseCents) : Math.max(0, cents(inv.total) - cents(inv.balanceDue || 0));
    if (got - dated >= 1 && (loose || !list.some((p) => !p.refund && p.day))) undated.push({ inv, cents: got - dated });
    if (shadow.has(inv.id) && list.some((p) => p.day && inYear(p.day))) twice.push({ inv, cents: sum(list.filter((p) => inYear(p.day)), (p) => p.cents) });
  });
  const inc = paid.filter((p) => inYear(p.day));
  const months = MONTHS.map((label, i) => {
    const k = y + '-' + String(i + 1).padStart(2, '0');
    return { k, label, future: k > today.slice(0, 7), in: sum(inc.filter((p) => !p.refund && p.day.startsWith(k)), (p) => p.cents), refunds: sum(inc.filter((p) => p.refund && p.day.startsWith(k)), (p) => p.cents), costs: 0, costRows: 0 };
  });
  const income = { in: sum(months, (m) => m.in), refunds: sum(months, (m) => m.refunds) };
  income.net = income.in + income.refunds;

  // ── money out ──
  const live = (inp.expenses || []).filter((e) => e && e.deleted !== true && !e.e2eTestData && !testLead.has(e.leadId)).map((e) => {
    const c = costOf(e), cat = CAT.get(e.category) || null;
    return { e, id: e.id, day: dayOf(e.date, tz), payee: scrub(e.supplier || e.vendor), cat, catLabel: cat ? cat.label : e.category === 'mileage' ? 'Mileage' : 'No category', leadId: e.leadId || '', direct: e.costType === 'direct', pre: c.pre, tax: c.tax, total: c.total };
  }).filter((r) => r.total !== 0 || r.pre !== 0);
  const noDate = live.filter((r) => !r.day), dated = live.filter((r) => inYear(r.day));
  const estimated = dated.filter((r) => r.e.estimated === true), mileage = dated.filter((r) => r.e.estimated !== true && r.e.category === 'mileage');
  const costs = dated.filter((r) => r.e.estimated !== true && r.e.category !== 'mileage').sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.payee < b.payee ? -1 : 1));
  const total = sum(costs, (r) => r.total);
  costs.forEach((r) => {
    const m = months[Number(r.day.slice(5, 7)) - 1]; m.costs += r.total; m.costRows += 1;
    const no = [];
    if (r.direct && !r.leadId && !r.e.jobId && r.e.notJobCost !== true) no.push('no job');
    if (!r.payee || UNKNOWN_PAYEE.test(r.payee)) no.push('payee not known');
    if (!r.cat) no.push('no category');
    if (!r.e.paidFrom && !r.e.paymentMethod) no.push('how it was paid');
    if (r.leadId && (!leads.has(r.leadId) || leads.get(r.leadId).deleted === true)) no.push('customer was deleted');
    if (r.e.needsReview === true) no.push('marked to check');
    if (!hasReceipt(r.e)) no.push('no receipt');
    r.missing = no;
  });
  const lacking = (what) => costs.filter((r) => r.missing.includes(what));

  // by category, then by tax line
  const byCat = new Map();
  costs.forEach((r) => {
    const k = r.cat ? r.cat.key : 'none';
    const c = byCat.get(k) || Object.assign({ key: k, count: 0, pre: 0, tax: 0, total: 0 }, r.cat ? CAT.get(k) : Object.assign({ label: 'No category' }, NO_LINE));
    c.count += 1; c.pre += r.pre; c.tax += r.tax; c.total += r.total; byCat.set(k, c);
  });
  const cats = [...byCat.values()].sort((a, b) => a.order - b.order);
  const byLine = [];
  cats.forEach((c) => { let l = byLine.find((x) => x.text === lineText(c)); if (!l) byLine.push(l = { text: lineText(c), count: 0, total: 0, from: [] }); l.count += c.count; l.total += c.total; l.from.push(c.label); });
  const byPaid = new Map();
  costs.forEach((r) => {
    const k = paidLabel(r.e);
    const o = byPaid.get(k) || { label: k, count: 0, total: 0 }; o.count += 1; o.total += r.total; byPaid.set(k, o);
  });

  // ── jobs ──
  const costsBy = new Map(), collected = new Map(), work = new Map();
  live.forEach((r) => { if (r.leadId) costsBy.set(r.leadId, (costsBy.get(r.leadId) || []).concat(r.e)); });
  paid.forEach((p) => { if (p.leadId) collected.set(p.leadId, (collected.get(p.leadId) || 0) + p.cents); });
  const job = (id) => { if (!work.has(id)) work.set(id, { id, in: 0, materials: 0, subs: 0, lead: 0, other: 0 }); return work.get(id); };
  inc.forEach((p) => { if (p.leadId) job(p.leadId).in += p.cents; });
  costs.forEach((r) => {
    if (!r.direct || !r.leadId) return;
    const k = Audit.kindOf(r.e);
    job(r.leadId)[r.e.category === 'lead_acquisition' ? 'lead' : k === 'materials' ? 'materials' : k === 'sub' || k === 'labor' ? 'subs' : 'other'] += r.total;
  });
  const jobs = [...work.values()].map((j) => {
    const l = leads.get(j.id) || null, all = Math.max(0, collected.get(j.id) || 0), role = l ? SR.roleFor(l) : '';
    const p = Audit.jobProfit({ id: j.id, collectedCents: all, phase: l ? Audit.phaseFor(role, all) : null, audit: l && l.costAudit }, costsBy.get(j.id) || []);
    const typed = l ? ['materialCost', 'laborCost', 'miscCosts'].some((f) => cents(l[f]) > 0) : false;
    return Object.assign(j, { name: nameOf(j.id), costs: j.materials + j.subs + j.lead + j.other, profit: p, typedOnly: typed && !(costsBy.get(j.id) || []).length,
      state: !l ? 'Not known' : role === 'won' ? 'Finished' : role === 'lost' ? 'Lost' : role === 'job' ? 'Being built' : 'Not finished',
      note: p.status === 'costs_missing' ? 'No profit shown: ' + p.missingText + ' not logged' : p.status === 'no_payment' ? 'No profit shown: nothing collected yet' : p.status === 'open' ? 'Not finished, so no profit yet' : p.estimated ? 'Includes an estimated cost' : '' });
  }).sort((a, b) => b.in - a.in || b.costs - a.costs || (a.name < b.name ? -1 : 1));
  const short = jobs.filter((j) => j.profit.status === 'costs_missing');
  const noJob = costs.filter((r) => r.direct && !r.leadId), overhead = costs.filter((r) => !r.direct);

  // ── subs ──
  const roster = (inp.subs || []).filter((s) => s && s.id && s.deleted !== true), groups = new Map(), limit = limitCents(year);
  const suppliers = (inp.suppliers || []).filter((s) => s && s.deleted !== true);
  costs.filter((r) => SUB_CATS.includes(r.e.category)).forEach((r) => {
    const s = resolveSub(r.e, roster), unknown = !s && r.missing.includes('payee not known'), k = s ? 'sub:' + s.id : unknown ? 'unknown' : 'name:' + payeeKey(r.e.supplier);
    const g = groups.get(k) || { sub: s, unknown, payee: r.payee, count: 0, service: 0, tax: 0, card: 0, direct: 0, unsaid: 0, unsaidCount: 0, crew: 0 };
    const how = howPaid(r.e);
    g.count += 1; g.service += r.pre; g.tax += r.tax; g[how === 'unknown' ? 'unsaid' : how] += r.pre;
    if (how === 'unknown') g.unsaidCount += 1;
    if (r.e.category === 'direct_labor') g.crew += r.pre;
    groups.set(k, g);
  });
  const subs = [...groups.values()].map((g) => {
    const names = new Set(g.sub ? rosterKeys(g.sub) : [payeeKey(g.payee)]);
    const sup = g.unknown ? null : suppliers.find((s) => [s.displayName, s.legalName].some((n) => n && names.has(payeeKey(n)))) || null;
    const w9s = [g.sub && g.sub.w9Status, sup && sup.w9Status];
    const w9 = g.unknown ? 'Not known' : w9s.some((w) => /^(on_file|received|verified)$/.test(w || '')) ? 'On file' : w9s.includes('requested') ? 'Asked for, not in' : 'Missing';
    const kind = scrub((g.sub && g.sub.entityType) || (sup && (CLASS_LABEL[sup.taxClassification] || sup.taxClassification)) || '', 50);
    const counts = g.direct + g.unsaid, over = counts >= limit;
    const say = g.unknown ? 'No name, so nobody can be sent a form'
      : !over ? (g.service >= limit ? 'Over ' + whole(limit) + ' only with card payments, which the card company reports' : 'Under ' + whole(limit))
        : g.direct >= limit ? 'At or over ' + whole(limit) + ': likely needs a 1099-NEC' : 'Could be over ' + whole(limit) + ': some payments don\'t say how they were paid';
    const notes = [];
    if (over && CORP.test(kind)) notes.push('Listed as a corporation, which often needs no form');
    if (g.crew) notes.push('Logged as crew labor: the CPA decides wages or contract labor');
    if (!g.sub && !g.unknown) notes.push('Not on the subs list');
    if (g.unsaidCount) notes.push(plural(g.unsaidCount, 'payment') + ' with no way of paying');
    return Object.assign(g, { w9, kind, over: over && !g.unknown, say, notes, name: g.unknown ? 'Payee not known' : scrub((g.sub && (g.sub.legalName || g.sub.name)) || (sup && sup.legalName) || g.payee) || 'Payee not known', known: g.sub && scrub(g.sub.name) });
  }).sort((a, b) => b.service - a.service || (a.name < b.name ? -1 : 1));
  const noW9 = subs.filter((s) => !s.unknown && s.w9 !== 'On file' && s.service > 0);

  // ── Stripe ──
  let stripe = null;
  if (inp.stripe) {
    const rows = inp.stripe.map((r) => Object.assign({ day: dayOf(r.atMs, tz) }, r)).filter((r) => inYear(r.day));
    const by = MONTHS.map((label, i) => {
      const k = y + '-' + String(i + 1).padStart(2, '0'), m = rows.filter((r) => r.day.startsWith(k));
      const ch = m.filter((r) => r.kind === 'charge' && r.status === 'succeeded' && int(r.amountCents) > 0), abs = (r) => Math.abs(int(r.amountCents));
      return { label, future: k > today.slice(0, 7), count: ch.length, gross: sum(ch, abs), fees: sum(ch, (r) => int(r.feeCents)), noFee: ch.filter((r) => r.feeCents == null).length, onTop: sum(ch, (r) => int(r.cardSurchargeCents)),
        refunds: sum(m.filter((r) => r.kind === 'refund' && r.status !== 'failed' && r.status !== 'canceled'), abs), lost: sum(m.filter((r) => r.kind === 'dispute' && r.status === 'lost'), abs),
        payouts: sum(m.filter((r) => r.kind === 'payout' && r.status === 'paid'), (r) => int(r.amountCents)) };
    });
    const t = {}; ['count', 'gross', 'fees', 'noFee', 'onTop', 'refunds', 'lost', 'payouts'].forEach((k) => { t[k] = sum(by, (m) => m[k]); });
    stripe = { by, t, review: rows.filter((r) => r.needsReview === true && r.kind !== 'platform_subscription'), open: rows.filter((r) => r.kind === 'dispute' && r.status !== 'lost' && r.status !== 'won') };
  }
  const stripeLogged = costs.filter((r) => payeeKey(r.payee).split(' ')[0] === 'stripe');

  // ── ads ──
  let ads = null;
  if (inp.spendMonths) ads = Object.keys(inp.spendMonths).filter((k) => k.startsWith(y)).reduce((t, k) => t + Object.values(inp.spendMonths[k] || {}).reduce((a, v) => a + Math.max(0, int(v)), 0), 0);
  const adCosts = sum(costs.filter((r) => ['marketing', 'lead_acquisition'].includes(r.e.category)), (r) => r.total);

  return { company: { name: scrub(inp.company && inp.company.name), legalName: scrub(inp.company && inp.company.legalName) }, year, today, open: today.slice(0, 4) <= y, months, income, undated, twice, costs, total, cats, byLine, byPaid: [...byPaid.values()].sort((a, b) => b.total - a.total), estimated, mileage, noDate, lacking,
    jobs, short, noJob, overhead, subs, noW9, limit, stripe, stripeLogged, ads, adCosts, imports: inp.imports, loose: inc.filter((p) => !p.leadId), quiet: months.filter((m) => !m.future && !m.costRows), typedOnly: jobs.filter((j) => j.typedOnly), nameOf };
}

// ── what is still missing: one list, read by the screen and the file ────
function gaps(d) {
  const out = [], tot = (rows, f) => sum(rows, f || ((r) => r.total));
  const add = (key, n, what, amount, why) => { if (n) out.push({ key, n, what, cents: amount == null ? null : amount, why }); };
  const cost = (key, label, words, why) => { const r = d.lacking(label); add(key, r.length, plural(r.length, 'cost') + ' ' + words, tot(r), why); };
  cost('no_job', 'no job', 'with no job', 'In the total, but not in any job\'s profit.');
  cost('payee', 'payee not known', 'with no payee', 'Nothing to match to a person, a W-9 or a 1099.');
  cost('category', 'no category', 'with no category', 'No tax line until someone picks a category.');
  add('w9', d.noW9.length, plural(d.noW9.length, 'sub') + ' with no W-9 on file', sum(d.noW9, (s) => s.service), 'You need the W-9 before a 1099 can go out.');
  add('short', d.short.length, plural(d.short.length, 'finished job') + ' with a cost missing', null, 'No profit is shown until the cost is logged.');
  cost('paid', 'how it was paid', 'with no way of paying', 'Card payments don\'t count toward a 1099. Cash, checks and Zelle do.');
  add('undated', d.undated.length, plural(d.undated.length, 'invoice') + ' with a payment that has no date', sum(d.undated, (u) => u.cents), 'NBD Pro can\'t tell which year it belongs to, so it is not in this file\'s income.');
  add('twice', d.twice.length, plural(d.twice.length, 'invoice') + ' that may be counted twice', sum(d.twice, (u) => u.cents), 'A linked invoice and an NBD Pro invoice share a number, and both have payments.');
  add('loose', d.loose.length, plural(d.loose.length, 'payment') + ' with no customer', sum(d.loose, (p) => p.cents), 'Counted as income, but not in any job\'s profit.');
  if (d.stripe) {
    add('stripe', d.stripe.review.length, plural(d.stripe.review.length, 'Stripe payment') + ' still to match', sum(d.stripe.review, (r) => Math.abs(int(r.amountCents))), 'It may not be on an invoice yet, so it may not be in the income.');
    add('fee', d.stripe.t.noFee, plural(d.stripe.t.noFee, 'Stripe charge') + ' with no fee known', null, 'The Stripe fee total is too low without it.');
    add('dispute', d.stripe.open.length, plural(d.stripe.open.length, 'card dispute') + ' still open', sum(d.stripe.open, (r) => Math.abs(int(r.amountCents))), 'It is not taken off anything here until it is settled.');
  }
  cost('check', 'marked to check', 'marked to check', 'Someone asked for a second look.');
  cost('gone', 'customer was deleted', 'on a deleted customer', 'The cost counts, but the job it was for is gone.');
  add('noDate', d.noDate.length, plural(d.noDate.length, 'cost') + ' with no date', tot(d.noDate), 'NBD Pro can\'t tell which year it belongs to, so it is not in this file\'s totals.');
  add('typed', d.typedOnly.length, plural(d.typedOnly.length, 'job') + ' with costs typed on the job only', null, 'Not in the cost list, so not in this file.');
  add('estimated', d.estimated.length, plural(d.estimated.length, 'estimated cost', 'estimated costs'), tot(d.estimated), 'Never paid, so left out of the totals.');
  if (d.ads != null && d.ads > d.adCosts) add('ads', 1, 'Ad spend typed in is more than the ad costs logged', d.ads - d.adCosts, usd(d.ads) + ' typed on the lead spend screen, ' + usd(d.adCosts) + ' logged as costs. The difference may be bills that were never logged.');
  add('quiet', d.quiet.length, plural(d.quiet.length, 'month') + ' with no costs at all', null, 'Nothing is logged for ' + d.quiet.map((m) => m.label).join(', ') + '. Those costs are probably not loaded yet.');
  cost('receipt', 'no receipt', 'with no receipt', 'Counted. Your CPA may ask for the receipt.');
  return out;
}
const unread = (d) => [d.stripe ? '' : 'Stripe payments and fees', d.ads == null ? 'ad spend' : '', d.imports ? '' : 'the list of loaded cost files'].filter(Boolean);

/** What the CPA has to decide. NBD Pro suggests, it never picks. */
function questions(d) {
  const has = (k) => d.cats.some((c) => c.key === k), q = [];
  q.push(['Which return', 'The tax lines here are named after Schedule C, which fits an owner filing as a sole proprietor or a single-member LLC. If the business files another return, use the category names instead.']);
  q.push(['Cash or accrual', 'Everything is on the day money moved: payments when they came in, costs on the date logged. Unpaid invoices are not income here.']);
  if (has('materials')) q.push(['Materials', 'Shown as supplies. Should they be cost of goods sold instead?']);
  if (has('direct_labor')) q.push(['Crew labor', usd(sum(d.cats.filter((c) => c.key === 'direct_labor'), (c) => c.total)) + ' is logged as crew labor and shown as wages. If the crew are subs, it is contract labor and their 1099s matter.']);
  if (has('tools_small_equipment')) q.push(['Tools', 'Shown as supplies. Does anything need to be depreciated?']);
  if (has('equipment_dumpster') || has('disposal')) q.push(['Dumpsters and dump fees', 'Rental, supplies or other expenses?']);
  if (has('vehicle_fuel') || d.mileage.length) q.push(['Vehicles', d.mileage.length ? 'Both fuel or vehicle costs (' + usd(sum(d.cats.filter((c) => c.key === 'vehicle_fuel'), (c) => c.total)) + ') and mileage (' + usd(sum(d.mileage, (r) => r.total)) + ') may be here. Only one method counts for each vehicle, and mileage is not in the cost total.' : 'Shown as actual costs. Is the mileage rate better?']);
  if (d.stripe && d.stripe.t.fees) q.push(['Stripe fees', usd(d.stripe.t.fees) + ' in card fees is NOT in the cost total. Commissions and fees (line 10) or other expenses?' + (d.stripeLogged.length ? ' ' + plural(d.stripeLogged.length, 'cost') + ' paid to Stripe is also in the cost list, so check that it is not counted twice.' : '')]);
  if (d.stripe && d.stripe.t.onTop) q.push(['Card fees customers paid', usd(d.stripe.t.onTop) + ' was added on top of jobs for paying by card. It is in the Stripe total and not in the income collected.']);
  if (d.stripe && d.stripe.t.gross) q.push(['Form 1099-K', 'If Stripe sends one, it shows the full amount charged, before refunds and fees. Compare it with the Stripe sheet.']);
  if (d.byPaid.some((p) => p.label === 'Personal card')) q.push(['Paid with a personal card', usd(d.byPaid.find((p) => p.label === 'Personal card').total) + ' of business costs went on a personal card. How should these be recorded?']);
  if (d.subs.length) q.push(['1099 forms', 'NBD Pro uses ' + whole(d.limit) + ' for ' + d.year + ' and leaves out card payments. Confirm the limit, who needs a form and the due date.']);
  q.push(['Sales tax paid', 'Sales tax paid to suppliers is part of each cost and is also shown apart.']);
  q.push(['Not in NBD Pro', 'Bank interest, loan payments, owner draws, home office, health insurance and equipment bought in earlier years are not in this file.']);
  q.push(['Format', 'Is this spreadsheet the right format, or do you want something else?']);
  return q;
}

// ── the workbook ────────────────────────────────────────────────────────
const $ = (v, s) => ({ v, f: 'money', s }), N = (v, s) => ({ v, f: 'int', s }), P = (v) => ({ v, f: 'pct' }), D = (v) => ({ v, f: 'date' });
const T = (v) => ({ v, s: 'title' }), H = (list) => list.map((v) => ({ v, s: 'head' })), B = (v) => ({ v, s: 'bold' }), I = (v) => ({ v, s: 'note' }), W = (v) => ({ v, s: 'warn' }), F = (v) => ({ v, s: 'flow' }), R = (v) => ({ v, s: 'flag' }), Z = (v) => ({ v, s: 'total' });

function sheets(d) {
  const g = gaps(d), y = d.year, who = d.company.legalName || d.company.name || 'Your company', net = d.income.net - d.total, bad = unread(d);
  const spent = d.total + sum(d.mileage, (r) => r.total) + sum(d.estimated, (r) => r.total);

  const start = [
    [T(who + ': ' + y + ' year-end package')],
    [I('Draft for the CPA, made from NBD Pro on ' + longDay(d.today) + '. It is not a tax return and not tax advice.')],
    d.open ? [R(y + ' is not over yet. Make this file again after December 31.')] : [I('Covers January 1 to December 31, ' + y + '.')],
    [],
    H(['The year at a glance', 'Amount', 'What it is', '']),
    ['Payments collected', $(d.income.in), F('Money customers paid, on the day it came in')],
    ['Refunds given', $(d.income.refunds), F('Money sent back to customers')],
    [B('Collected, after refunds'), $(d.income.net, 'bold'), ''],
    ['Costs logged', $(d.total), F('Sales tax included, supplier credits taken off')],
    [Z('Collected less costs logged'), $(net, 'total'), Z(g.length ? 'NOT the profit yet' : 'Before the CPA'), Z(g.length ? 'See Still missing below' : '')],
    ['Stripe fees', d.stripe ? $(d.stripe.t.fees) : 'Could not be read', F('Not in the costs above')],
    [],
    H(['Still missing', 'How many', 'What it means', '']),
  ];
  if (bad.length) start.push([W('Could not be read just now'), '', R(bad.join(', ') + '. Make the file again.')]);
  g.forEach((x) => start.push([x.what, N(x.n), F(x.why)]));
  if (!g.length) start.push(['Nothing that NBD Pro can see', '', '']);
  start.push([W('Costs that were never loaded'), W('Not known'), R('NBD Pro can\'t see the bank, so it can\'t tell what was never typed in or loaded.')], ['', '', R('Compare the costs with the bank and card statements.')]);
  start.push([], H(['Month', 'Collected, after refunds', 'Costs logged']));
  d.months.forEach((m) => start.push(m.future ? [m.label, 'Not here yet', ''] : [m.label, $(m.in + m.refunds), m.costRows ? $(m.costs) : W('No costs logged')]));
  start.push([Z('Year'), $(d.income.net, 'total'), $(d.total, 'total')]);
  start.push([], H(['How this ties to the Money page', 'Amount', '', '']), ['Costs logged in this file', $(d.total), ''],
    ['Mileage at the standard rate', $(sum(d.mileage, (r) => r.total)), F('No cash was paid, so it is left out above')], ['Estimated costs', $(sum(d.estimated, (r) => r.total)), F('Never paid, so left out above')],
    [Z('Compare with Spent on the Money page'), $(spent, 'total'), Z(''), F('Money shows whole dollars')]);
  start.push([], [I('Tax ID numbers, card numbers, phone numbers and emails are left out of this file on purpose. Get tax ID numbers from the W-9 itself.')]);

  const lines = [
    [T('Costs by tax line, ' + y)], [I('The tax line is a suggestion. The CPA confirms every one.')], [],
    H(['Suggested tax line', 'Costs', 'Total', 'Categories', '', '']),
  ];
  d.byLine.forEach((l) => lines.push([l.text, N(l.count), $(l.total), F(l.from.join(', '))]));
  lines.push([Z('Costs logged'), N(d.costs.length, 'total'), $(d.total, 'total')]);
  lines.push([], H(['Category in NBD Pro', 'Costs', 'Before sales tax', 'Sales tax', 'Total', 'Suggested tax line', 'CPA to confirm']));
  d.cats.forEach((c) => lines.push([c.label, N(c.count), $(c.pre), $(c.tax), $(c.total), lineText(c), c.ask || '']));
  lines.push([Z('Costs logged'), N(d.costs.length, 'total'), $(sum(d.cats, (c) => c.pre), 'total'), $(sum(d.cats, (c) => c.tax), 'total'), $(d.total, 'total'), Z(''), Z('')]);
  lines.push([], H(['Not in the total above', '', 'Amount', '', '', '']));
  lines.push(['Stripe fees', '', d.stripe ? $(d.stripe.t.fees) : 'Could not be read', F('Commissions and fees (line 10), CPA to confirm')]);
  if (d.mileage.length) lines.push(['Mileage: ' + (Math.round(sum(d.mileage, (r) => parseFloat(r.e.miles) || 0) * 10) / 10).toLocaleString('en-US') + ' miles', N(d.mileage.length), $(sum(d.mileage, (r) => r.total)), F('Car and truck expenses (line 9), if the mileage rate is used')]);
  lines.push([], H(['How it was paid', 'Costs', 'Total']));
  d.byPaid.forEach((p) => lines.push([p.label, N(p.count), $(p.total)]));

  const jobs = [
    [T('Job profit, ' + y)], [I('One row for each customer with money in or out during ' + y + '. Profit covers the whole job, all years, and shows only when the job is finished and no cost is missing.')], [],
    H(['Customer', 'Job', 'Collected in ' + y, 'Materials', 'Subs and crew', 'Lead fees', 'Other job costs', 'Job costs in ' + y, 'Collected, whole job', 'Costs, whole job', 'Profit, whole job', 'Margin', 'What is missing']),
  ];
  d.jobs.forEach((j) => {
    const p = j.profit, okay = p.status === 'ok';
    jobs.push([j.name, j.state, $(j.in), $(j.materials), $(j.subs), $(j.lead), $(j.other), $(j.costs), $(p.collectedCents), $(p.costCents), okay ? $(p.grossProfitCents) : 'Not known', okay ? P(p.gmPct) : '', j.note ? (p.status === 'costs_missing' ? W(j.note) : j.note) : '']);
  });
  const S = (f) => $(sum(d.jobs, f), 'total');
  jobs.push([Z('All jobs'), Z(''), S((j) => j.in), S((j) => j.materials), S((j) => j.subs), S((j) => j.lead), S((j) => j.other), S((j) => j.costs), Z(''), Z(''), Z(''), Z(''), Z('')]);
  jobs.push(['Payments with no customer', '', $(sum(d.loose, (p) => p.cents))], ['Job costs with no customer', '', '', '', '', '', '', $(sum(d.noJob, (r) => r.total))], ['Overhead, not for one job', '', '', '', '', '', '', $(sum(d.overhead, (r) => r.total))]);
  jobs.push([Z('Same totals as the first sheet'), Z(''), $(d.income.net, 'total'), Z(''), Z(''), Z(''), Z(''), $(d.total, 'total')]);
  jobs.push([], [I('Lead fees are not part of a job\'s profit here, the same as in NBD Pro. They are advertising.')]);

  const subs = [
    [T('Paid to subs and crew, ' + y)], [I('Only payments logged in NBD Pro. Cash that was never logged is not here. No tax ID numbers are in this file.')], [],
    H(['Name for the form', 'Name in NBD Pro', 'Type of business', 'W-9', 'Payments', 'Paid for work', 'Cash, check or Zelle', 'By card', 'Not said how', '1099-NEC check', 'Notes']),
  ];
  d.subs.forEach((s) => subs.push([s.name, s.known || (s.unknown ? '' : s.payee), s.kind || 'Not known', s.w9 === 'On file' ? s.w9 : W(s.w9), N(s.count), $(s.service), $(s.direct), $(s.card), $(s.unsaid), s.over ? B(s.say) : s.say, s.notes.join('. ')]));
  if (!d.subs.length) subs.push(['No sub or crew payments are logged for ' + y + '.']);
  subs.push([Z('Total'), Z(''), Z(''), Z(''), N(sum(d.subs, (s) => s.count), 'total'), $(sum(d.subs, (s) => s.service), 'total'), $(sum(d.subs, (s) => s.direct), 'total'), $(sum(d.subs, (s) => s.card), 'total'), $(sum(d.subs, (s) => s.unsaid), 'total'), Z(''), Z('')]);
  subs.push([], [I('The check compares cash, check, Zelle and "not said how" with ' + whole(d.limit) + ', the ' + y + ' limit NBD Pro uses. Card payments are left out because the card company reports those. Sales tax is left out.')], [I('The CPA confirms the limit, who needs a form and when it is due.')]);

  const card = [[T('Stripe, ' + y)], [I('Card and bank payments through Stripe, by month. These are part of the payments collected, not extra income.')], []];
  if (!d.stripe) card.push([R('Stripe could not be read just now, so nothing is shown. Make the file again.')]);
  else if (!d.stripe.t.count && !d.stripe.t.payouts && !d.stripe.t.refunds) card.push(['No Stripe payments are in NBD Pro for ' + y + '.']);
  else {
    card.push(H(['Month', 'Payments', 'Charged', 'Refunded', 'Disputes lost', 'Stripe fees', 'Left after those', 'Paid out to the bank']));
    d.stripe.by.forEach((m) => card.push(m.future ? [m.label, 'Not here yet'] : [m.label, N(m.count), $(m.gross), $(-m.refunds), $(-m.lost), $(-m.fees), $(m.gross - m.refunds - m.lost - m.fees), $(m.payouts)]));
    const t = d.stripe.t;
    card.push([Z('Year'), N(t.count, 'total'), $(t.gross, 'total'), $(-t.refunds, 'total'), $(-t.lost, 'total'), $(-t.fees, 'total'), $(t.gross - t.refunds - t.lost - t.fees, 'total'), $(t.payouts, 'total')]);
    card.push([], [I('Payouts land days after a charge, so a month\'s payouts won\'t match that month\'s charges.')]);
    if (t.onTop) card.push([I(usd(t.onTop) + ' of the charged amount is a card fee customers paid on top of the job. It is not in the payments collected.')]);
    if (t.noFee) card.push([R(plural(t.noFee, 'charge') + ' with no fee known, so the fee total is too low.')]);
  }

  const miss = [[T('Still missing, ' + y)], [I('Fix these in NBD Pro, then make the file again.')], [], H(['What', 'Date', 'Who', 'Amount', 'Customer', 'What to fix'])];
  if (d.quiet.length) miss.push([W('Months with no costs'), '', '', '', '', d.quiet.map((m) => m.label).join(', ')]);
  d.noW9.forEach((s) => miss.push(['Sub', '', s.name, $(s.service), '', 'W-9 ' + (s.w9 === 'Missing' ? 'is missing' : 'was asked for and is not in') + (s.over ? '. Likely needs a 1099' : '')]));
  d.short.forEach((j) => miss.push(['Finished job', '', '', '', j.name, 'Log the ' + j.profit.missingText]));
  d.typedOnly.forEach((j) => miss.push(['Job', '', '', '', j.name, 'Costs are typed on the job only. Log them as costs']));
  d.undated.forEach((u) => miss.push(['Payment', '', '', $(u.cents), d.nameOf(u.inv.leadId), 'Put a date on it']));
  d.twice.forEach((u) => miss.push(['Invoice', '', '', $(u.cents), d.nameOf(u.inv.leadId), 'Same number as another invoice, and both have payments']));
  d.loose.forEach((p) => miss.push(['Payment', D(p.day), '', $(p.cents), '', 'Pick the customer']));
  if (d.stripe) { d.stripe.review.forEach((r) => miss.push(['Stripe', D(r.day), '', $(int(r.amountCents)), r.match && r.match.leadId ? d.nameOf(r.match.leadId) : '', 'Match it to an invoice'])); d.stripe.open.forEach((r) => miss.push(['Card dispute', D(r.day), '', $(-Math.abs(int(r.amountCents))), '', 'Still open'])); }
  d.noDate.forEach((r) => miss.push(['Cost', '', r.payee, $(r.total), d.nameOf(r.leadId), 'Put a date on it']));
  // Receipts alone come last: the cost still counts.
  const fix = (r) => r.missing.join(', '), only = (r) => r.missing.length === 1 && r.missing[0] === 'no receipt';
  d.costs.filter((r) => r.missing.length && !only(r)).concat(d.costs.filter(only)).forEach((r) => miss.push(['Cost', D(r.day), r.payee || 'Not known', $(r.total), d.nameOf(r.leadId), fix(r)]));
  if (miss.length === 4) miss.push(['Nothing that NBD Pro can see']);
  miss.push([], H(['Cost files loaded into NBD Pro', 'Loaded on', '', 'Total', 'Costs', '']));
  if (!d.imports) miss.push([W('Could not be read just now')]);
  else if (!d.imports.length) miss.push(['None. If a cost file was waiting to be loaded, its costs are not in here.']);
  else d.imports.forEach((b) => miss.push([scrub(b.fileName, 60) || 'Cost file', D(b.day), '', $(b.netCents), N(b.count), b.undone ? 'Undone, so not counted' : '']));

  const all = [[T('Every cost, ' + y)], [I('What the totals are made of. Voided costs, estimates and mileage are not here.')], [],
    H(['Date', 'Paid to', 'Category', 'Suggested tax line', 'Before sales tax', 'Sales tax', 'Total', 'Job or overhead', 'Customer', 'Paid from', 'Receipt', 'What is missing'])];
  d.costs.forEach((r) => all.push([D(r.day), r.payee || 'Not known', r.catLabel, lineText(r.cat || NO_LINE), $(r.pre), $(r.tax), $(r.total), r.direct ? 'Job' : 'Overhead', d.nameOf(r.leadId), paidLabel(r.e), hasReceipt(r.e) ? 'Yes' : 'No', r.missing.filter((m) => m !== 'no receipt').join(', ')]));
  if (!d.costs.length) all.push(['No costs are logged for ' + y + '.']);
  all.push([Z('Total'), Z(''), Z(''), Z(''), $(sum(d.costs, (r) => r.pre), 'total'), $(sum(d.costs, (r) => r.tax), 'total'), $(d.total, 'total'), Z(''), Z(''), Z(''), Z(''), Z('')]);

  const ask = [[T('For the CPA to confirm')], [I('NBD Pro suggests and never decides. Write the answer in the last column.')], [], H(['Subject', 'What to decide', 'Answer'])];
  questions(d).forEach(([a, b]) => ask.push([B(a), { v: b, s: '' }, '']));

  return [
    { name: 'Start here', cols: [44, 22, 24, 62], rows: start },
    { name: 'Costs by tax line', cols: [50, 10, 18, 13, 15, 50, 50], rows: lines },
    { name: 'Job profit', cols: [28, 13, 15, 14, 14, 12, 14, 15, 15, 15, 15, 10, 42], freeze: 4, rows: jobs },
    { name: 'Subs and 1099s', cols: [30, 28, 24, 16, 10, 15, 16, 14, 14, 36, 40], freeze: 4, rows: subs },
    { name: 'Stripe', cols: [16, 12, 15, 14, 15, 14, 17, 20], rows: card },
    { name: 'Still missing', cols: [30, 13, 30, 14, 28, 46], freeze: 4, rows: miss },
    { name: 'For the CPA', cols: [28, 90, 40], rows: ask },
    { name: 'Every cost', cols: [12, 30, 24, 38, 14, 12, 14, 12, 26, 20, 9, 34], freeze: 4, rows: all },
  ];
}

/** What the screen shows before the download. */
function summary(d) {
  return { year: d.year, open: d.open, collectedCents: d.income.net, costCents: d.total, netCents: d.income.net - d.total, stripeFeeCents: d.stripe ? d.stripe.t.fees : null, costs: d.costs.length, jobs: d.jobs.length,
    subs: d.subs.filter((s) => !s.unknown).length, likely1099: d.subs.filter((s) => s.over).length, unread: unread(d), gaps: gaps(d).map(({ key, n, what, cents: c, why }) => ({ key, n, what, cents: c, why })) };
}

module.exports = { build, sheets, summary, gaps, questions, scrub, dayOf, costOf, payeeKey, resolveSub, howPaid, limitCents, lineText, CATS, PAID_FROM, SUB_CATS, paidLabel };

/**
 * supplier-bills.js: a supplier's bill beside the order it is for (flag supplierBillCheck, off unless it
 * is switched on; 2026-12-29).
 *
 * On the customer page, a job with a material order gets one panel per supplier: what was ordered, what the
 * supplier's bills on this job come to (the receipts already filed under Expenses), and in plain words
 * anything billed that is more than the order. It flags:
 *   - more than was ordered, counting every bill from that supplier on the job together;
 *   - a line that costs more than 2% over the order, with the difference in dollars;
 *   - something on the bill that was never on the order;
 *   - a whole bill more than 2% over, when that is all there is to compare.
 * When none of the bill's lines can be matched to the order it compares the totals and says so. Sales tax and
 * delivery fees are shown apart and are never an overcharge.
 *
 * IT ONLY FLAGS. It never changes an expense, pays, or sends anything.
 *
 * PRICES are for the owner and company admins. Anyone else who can read the job's bills gets the counts and
 * no dollar amount (check() is told `money: false` and leaves the cents out). What an order should cost lives
 * in companies/{tenant}/orderPrices/{lead}_{job}, never on the order, and firestore.rules lets only the owner
 * and company admins read it. A line with no price typed uses the estimate's own material cost, and says so.
 * What someone typed off a bill, and which order line each bill line is, are in companies/{tenant}/billChecks/
 * {expense}: same readers.
 *
 * Where a bill's lines come from, best first: typed here, kept on the expense by an import (Home Depot,
 * Lowe's), or read by the receipt inbox (words and amounts, and a count only when the line starts with one).
 *
 * Loaded by production.js on the customer page, only with the flag on. The top half is pure and
 * require()-able: tests/supplier-bills-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'supplierBillCheck';
  const OVER = 0.02;                       // more than 2% over is said
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const words = (v) => str(v).toLowerCase().replace(/['’]/g, '').replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const norm = (v) => words(v).join(' ');
  const num = (v) => { const n = Number(str(v).replace(/[$,]/g, '')); return Number.isFinite(n) ? n : 0; };
  const round2 = (n) => Math.round(n * 100) / 100;
  const cents = (v) => Math.round(num(v) * 100);
  const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const jobOf = (l) => { const j = str(l && l.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : 'j1'; };
  const amount = (q, unit) => q + (str(unit) ? ' ' + str(unit) : '');
  const lineKey = (i) => norm(i && i.unit) + '|' + norm(i && i.name);

  // ── whose bill is it ───────────────────────────────────────────────────
  const COMMON = new Set(['the', 'and', 'co', 'inc', 'llc', 'corp', 'company', 'supply', 'supplies', 'supplier', 'building', 'products', 'distribution', 'distributors', 'distributing', 'roofing', 'materials', 'wholesale', 'store', 'of']);
  const nameWords = (v) => words(v).filter((w) => !COMMON.has(w) && !/^\d+$/.test(w));
  /** "ABC Supply" and "ABC SUPPLY CO #123" are one supplier; "QXO (Beacon)" is also "Beacon". */
  function sameSupplier(a, b) {
    const x = nameWords(a), y = nameWords(b);
    if (!x.length || !y.length) return !!norm(a) && norm(a) === norm(b);
    return x.some((w) => y.indexOf(w) !== -1);
  }

  // ── which order line is a bill line ────────────────────────────────────
  const FEE = /\b(deliver(y|ies|ed)?|freight|shipping|fuel (surcharge|charge)|handling|roof ?top|conveyor|boom( truck)?|drop charge|trip charge)\b/i;
  const TAX = /\b(sales |state |county )?tax(es)?\b/i;
  const UNITS = new Set(['ea', 'each', 'bdl', 'bdls', 'bundle', 'bundles', 'bd', 'rl', 'rls', 'roll', 'rolls', 'pc', 'pcs', 'piece', 'pieces', 'sq', 'square', 'squares', 'lf', 'ft', 'foot', 'in', 'inch', 'bx', 'box', 'boxes', 'ct', 'tube', 'tubes', 'sheet', 'sheets', 'x', 'with', 'per', 'for', 'a']);
  const goods = (v) => Array.from(new Set(words(v).filter((w) => !UNITS.has(w)).map((w) => (/^[a-z]{4,}s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w))));
  /** 0 to 1: how much of the shorter name is in the other. Two sizes that differ are two products. */
  function likeness(a, b) {
    const x = goods(a), y = goods(b), n = (l) => l.filter((w) => /^\d+$/.test(w));
    if (!x.length || !y.length) return 0;
    const both = x.filter((w) => y.indexOf(w) !== -1), nx = n(x), ny = n(y);
    if (nx.length && ny.length && !nx.some((w) => ny.indexOf(w) !== -1)) return 0;
    const real = both.filter((w) => !/^\d+$/.test(w)).length, short = Math.min(x.length, y.length);
    return real >= 2 || (real === 1 && short === 1) ? both.length / short : 0;
  }
  /** The one order line this is, or null: a tie is not an answer. */
  function pickLine(desc, lines) {
    let best = null, at = 0, tie = false;
    lines.forEach((l) => { const s = likeness(desc, l.name); if (s > at) { best = l; at = s; tie = false; } else if (s === at && s > 0) tie = true; });
    return at >= 0.6 && !tie ? best : null;
  }

  // ── one bill, in one shape ─────────────────────────────────────────────
  /** "40 BDL Ridge cap" → 40. A size ("3 in pipe boot") is not a count. */
  function leadCount(desc) { const m = /^\s*(\d+(?:\.\d+)?)\s*(?:x|ea|each|bdls?|bundles?|rls?|rolls?|pcs?|pieces?|sq|squares?|bx|box(?:es)?|tubes?|sheets?)\b/i.exec(str(desc)); return m ? Number(m[1]) : 0; }
  /**
   * An expense, what was typed for it and what the inbox read → { id, supplier, date, netCents, taxCents, feeCents,
   * lines: [{ desc, unit, qty (0 = not known), cents (null = not known), to }], typed }. A credit counts against.
   */
  function billOf(e, typed, read) {
    const sign = e.entryType === 'credit' ? -1 : 1, t = typed || {}, pairs = t.pairs || {};
    let lines;
    if (Array.isArray(t.lines) && t.lines.length) lines = t.lines.map((l) => ({ desc: str(l.name), unit: str(l.unit), qty: num(l.qty), cents: Number.isInteger(l.cents) ? l.cents : null, to: str(l.to) }));
    else if (Array.isArray(e.items) && e.items.length) lines = e.items.map((i) => ({ desc: str(i.desc || i.name), unit: '', qty: num(i.qty), cents: num(i.unitCents) > 0 ? Math.round(num(i.qty) * num(i.unitCents)) : null, to: '' }));
    else lines = ((read && read.lineItems) || []).map((i) => ({ desc: str(i.description), unit: '', qty: leadCount(i.description), cents: Number.isInteger(i.amountCents) ? i.amountCents : null, to: '' }));
    let fee = Math.max(0, num(t.feeCents)), tax = Math.max(0, num(e.taxCents));
    const kept = [];
    lines.forEach((l, i) => {
      if (!l.desc) return;
      const to = l.to || str(pairs[i]);
      if (!to && TAX.test(l.desc) && l.cents !== null && l.cents === tax) return;      // the tax, printed as a line
      if (!to && FEE.test(l.desc) && l.cents !== null) { fee += l.cents; return; }
      kept.push({ n: i, desc: l.desc, unit: l.unit, qty: sign * l.qty, cents: l.cents === null ? null : sign * l.cents, to });
    });
    return { id: str(e.id), supplier: str(e.supplier), date: e.date, netCents: sign * num(e.amountCents), taxCents: sign * tax, feeCents: sign * fee, lines: kept, typed: !!(t.lines && t.lines.length) };
  }

  /**
   * The order's lines with what each should cost: [{ key, name, unit, qty, cents, basis }].
   * basis: 'quote' (typed here) | 'estimate' (the estimate's material cost) | ''.
   * priced: [{ name, unit, qty, cents }]; est: [{ code, name, buyQty, cost }] from materials-list.js, in dollars.
   */
  function orderLines(orders, priced, est) {
    const by = {};
    orders.forEach((o) => (o.items || []).forEach((i) => {
      if (!i || !(num(i.qty) > 0) || !str(i.name)) return;
      const k = lineKey(i), l = by[k] = by[k] || { key: k, name: str(i.name), unit: str(i.unit), code: str(i.code), qty: 0, cents: null, basis: '' };
      l.qty = round2(l.qty + num(i.qty));
    }));
    return Object.keys(by).map((k) => {
      const l = by[k], p = (priced || []).find((x) => lineKey(x) === k && num(x.qty) > 0 && Number.isInteger(x.cents));
      const e = !p && (est || []).find((x) => num(x.buyQty) > 0 && num(x.cost) > 0 && (l.code ? str(x.code) === l.code : norm(x.name) === norm(l.name)) && norm(x.buyUnit) === norm(l.unit));
      if (p) { l.cents = Math.round(p.cents * l.qty / num(p.qty)); l.basis = 'quote'; }
      else if (e) { l.cents = Math.round(num(e.cost) * 100 * l.qty / num(e.buyQty)); l.basis = 'estimate'; }
      return l;
    });
  }

  const over = (billed, want) => billed > want && billed - want > want * OVER;

  /**
   * One supplier's bills against its orders. o: { store, orders, bills (billOf), priced, est, money }.
   * → { store, mode: 'lines' | 'totals' | 'none', lines, extra, flags, notes, netCents, goodsCents, taxCents, feeCents, orderCents }
   * With money false every amount is left out of the answer, not only off the screen.
   */
  function check(o) {
    const lines = orderLines(o.orders, o.money ? o.priced : null, o.money ? o.est : null), got = {}, extra = [];
    lines.forEach((l) => { got[l.key] = { qty: 0, cents: 0, known: true, counted: true, any: false }; });
    let read = 0, matched = 0;
    (o.bills || []).forEach((b) => b.lines.forEach((x) => {
      read++;
      const l = x.to === 'none' ? null : lines.find((y) => y.key === x.to) || pickLine(x.desc, lines);
      if (!l && (x.qty < 0 || x.cents < 0)) return;   // a return or a discount is not something never ordered
      if (!l) { extra.push({ bill: b.id, n: x.n, desc: x.desc, qty: x.qty, unit: x.unit, cents: x.cents }); return; }
      matched++;
      const g = got[l.key];
      g.any = true; g.qty = round2(g.qty + x.qty);
      if (!x.qty || (x.unit && norm(x.unit) !== norm(l.unit))) g.counted = false;
      if (x.cents === null) g.known = false; else g.cents += x.cents;
    }));
    const sum = (k) => (o.bills || []).reduce((a, b) => a + b[k], 0);
    const netCents = sum('netCents'), feeCents = sum('feeCents'), taxCents = sum('taxCents'), goodsCents = netCents - feeCents;
    const priced = lines.length > 0 && lines.every((l) => l.cents !== null), orderCents = priced ? lines.reduce((a, l) => a + l.cents, 0) : null;
    const mode = !(o.bills || []).length ? 'none' : matched ? 'lines' : 'totals';
    const flags = [], notes = [];
    const say = (text, c) => flags.push(o.money ? { text, cents: c === undefined ? null : c } : { text });

    const table = lines.map((l) => {
      const g = got[l.key], r = { key: l.key, name: l.name, unit: l.unit, ordered: l.qty, billed: g.any && g.counted ? g.qty : null, onBill: g.any };
      if (mode !== 'lines' || !g.any) return r;
      const more = g.counted ? round2(g.qty - l.qty) : 0, sure = o.money && g.known;
      if (more > 0) say(l.name + ': billed for ' + amount(g.qty, l.unit) + ', ordered ' + amount(l.qty, '') + '. That is ' + amount(more, '') + ' more' + (sure && g.qty ? ', about ' + money(Math.round(g.cents * more / g.qty)) : '') + '.', sure && g.qty ? Math.round(g.cents * more / g.qty) : undefined);
      if (sure && l.cents !== null) {
        const want = g.counted ? Math.round(l.cents * g.qty / l.qty) : l.cents, against = l.basis === 'quote' ? 'the price on the order' : 'the estimate\'s material cost';
        if (over(g.cents, want)) say(l.name + ': billed ' + money(g.cents) + (g.counted ? ' for ' + amount(g.qty, l.unit) : '') + '. At ' + against + ' it is ' + money(want) + '. That is ' + money(g.cents - want) + ' more.', g.cents - want);
      }
      return Object.assign(r, sure ? { cents: g.cents } : {});
    });
    if (mode === 'lines') extra.forEach((x) => say('Never ordered: ' + (x.qty ? Math.abs(x.qty) + ' ' : '') + x.desc + (o.money && x.cents !== null ? ', ' + money(x.cents) : '') + '.', x.cents === null ? undefined : x.cents));
    if (mode === 'totals') {
      notes.push(read ? 'None of the lines on this bill could be matched to the order, so only the totals are compared.' : 'This bill has no lines to read, so only the totals are compared.');
      if (!o.money) notes.push('The owner or an admin can compare the totals.');
      else if (orderCents === null) notes.push('Type what the supplier quoted under Order prices to compare them.');
    }
    if (o.money && orderCents !== null && mode !== 'none' && over(goodsCents, orderCents)) say('In all: billed ' + money(goodsCents) + ' before tax and delivery. The order comes to ' + money(orderCents) + '. That is ' + money(goodsCents - orderCents) + ' more.', goodsCents - orderCents);
    if (o.money && mode !== 'none' && lines.some((l) => l.basis === 'estimate')) notes.push('Where no supplier price is typed, the estimate\'s own material cost is used. It can be off by more than the bill is.');
    const out = { store: o.store, mode, lines: table, extra: extra.map((x) => (o.money ? x : { bill: x.bill, n: x.n, desc: x.desc, qty: x.qty, unit: x.unit })), flags, notes };
    return o.money ? Object.assign(out, { goodsCents, feeCents, taxCents, orderCents }) : out;
  }

  /** A job's orders and bills → one group per supplier ordered from, and the bills that are from somewhere else. */
  function groups(orders, bills) {
    const out = [];
    (orders || []).forEach((o) => {
      if (!o || o.deleted || o.status === 'cancelled' || !(o.items || []).length || !str(o.store)) return;
      const g = out.find((x) => sameSupplier(x.store, o.store));
      if (g) g.orders.push(o); else out.push({ store: str(o.store), orders: [o], bills: [] });
    });
    const other = [];
    (bills || []).forEach((b) => { const g = out.find((x) => sameSupplier(x.store, b.supplier)); if (g) g.bills.push(b); else other.push(b); });
    return { groups: out, other };
  }
  /** Is this expense a supplier's bill on this job? */
  const isBill = (e, leadId, jobId) => !!e && e.deleted !== true && e.leadId === leadId && (!e.jobId || e.jobId === jobId) && e.category === 'materials';

  /** The typed form → { ok, lines, feeCents } or { ok: false, message }. */
  function cleanTyped(form) {
    const lines = [];
    for (const l of (form && form.lines) || []) {
      const name = str(l.name).slice(0, 120), qty = round2(num(l.qty)), typed = str(l.amount), c = cents(typed);
      if (!name || (!qty && !typed)) continue;
      if (qty < 0 || c < 0 || c > 100000000) return { ok: false, message: 'Check the numbers for "' + name + '".' };
      lines.push({ name, unit: str(l.unit).slice(0, 30), qty, cents: typed ? c : null, to: str(l.to).slice(0, 200) || 'none' });
    }
    const fee = cents(form && form.fee);
    if (fee < 0) return { ok: false, message: 'Check the delivery fee.' };
    if (!lines.length) return { ok: false, message: 'Type at least one line from the bill.' };
    return { ok: true, lines: lines.slice(0, 60), feeCents: fee };
  }

  const api = { FLAG, sameSupplier, likeness, pickLine, leadCount, billOf, orderLines, check, groups, isBill, cleanTyped, lineKey, money };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDSupplierBills) return;

  // ═══ the panel ═══════════════════════════════════════════════════════
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const claims = () => root._userClaims || {};
  const uid = () => (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const canRead = () => !!uid() && claims().role !== 'viewer';
  // The owner side, as firestore.rules plAdmin: a solo owner, or a company admin.
  const isOwnerSide = () => canRead() && (claims().role === 'company_admin' || (tenant() === uid() && ['', 'admin'].indexOf(claims().role || '') !== -1));
  const now = () => (typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date());
  const S = { lead: '', bills: null, typed: {}, reads: {}, priced: [], est: [], open: '', form: null, said: '', busy: false, failed: false, seq: 0 };
  const priceId = () => cp().leadId + '_' + jobOf(cp().lead);
  const typedOf = (id) => S.typed[id] || {};

  async function load() {
    const id = cp().leadId, job = jobOf(cp().lead), w = root, seq = ++S.seq;
    const staff = ['company_admin', 'manager', 'admin'].indexOf(claims().role) !== -1 && claims().companyId;
    let bills = [], failed = false;
    const typed = {}, reads = {};
    try {
      const snap = await w.getDocs(w.query(w.collection(w.db, 'expenses'), staff ? w.where('companyId', '==', claims().companyId) : w.where('userId', '==', uid()), w.where('leadId', '==', id)));
      snap.forEach((d) => { const e = Object.assign({}, d.data(), { id: d.id }); if (isBill(e, id, job)) bills.push(e); });
    } catch (e) { failed = true; console.warn('[supplier-bills] bills not loaded', e && e.code); }
    let priced = [], est = [];
    const quiet = async (work) => { try { await work(); } catch (_) { /* not theirs to read, or not there: the check goes on without it */ } };
    if (isOwnerSide()) {
      await quiet(async () => { const s = await w.getDoc(w.doc(w.db, 'companies', tenant(), 'orderPrices', priceId())); if (s.exists()) priced = s.data().lines || []; });
      await Promise.all(bills.map((b) => quiet(async () => { const s = await w.getDoc(w.doc(w.db, 'companies', tenant(), 'billChecks', b.id)); if (s.exists()) typed[b.id] = s.data(); })));
      if (w.NBDMaterials && bills.length && (await w.NBDMaterials.ready())) {
        const R = w.NBDCustomerEstimateRows, l = cp().lead || {}, all = (w._customerEstimates || []).filter((e) => e && !e.deleted);
        const e = all.find((x) => x.id === l.primaryEstimateId) || all.find((x) => R && R.hasSignedPrice(x)) || all[0];
        if (e) est = [].concat.apply([], w.NBDMaterials.buildList((R && R.hasSignedPrice(e) ? R.signedView(e) || e : e).rows || []).groups.map((g) => g.items));
      }
    }
    await Promise.all(bills.filter((b) => b.inboxId && !(b.items || []).length).map((b) => quiet(async () => { const s = await w.getDoc(w.doc(w.db, 'receipt_inbox', b.inboxId)); if (s.exists()) reads[b.id] = s.data().read; })));
    if (seq !== S.seq || cp().leadId !== id) return;
    Object.assign(S, { bills, typed, reads, priced, est, failed });
    render();
  }

  const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost pr-small') + '" data-sb-act="' + act + '"' + (extra || '') + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
  const field = (label, name, value, extra, wide) => '<label class="pr-field' + (wide ? ' pr-field-wide' : '') + '">' + label + '<input data-sb="' + name + '" value="' + esc(value) + '" ' + (extra || 'type="text"') + '></label>';
  const MONEY_IN = 'type="text" inputmode="decimal" autocomplete="off" maxlength="14"';
  function dayOf(d) {
    const t = d && typeof d.toDate === 'function' ? d.toDate() : d && typeof d.seconds === 'number' ? new Date(d.seconds * 1000) : d ? new Date(d) : null;
    return t && !isNaN(t.getTime()) ? t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
  }

  function billHtml(b, g) {
    const own = isOwnerSide();
    let h = '<div class="sb-bill"><span>Bill' + (dayOf(b.date) ? ' ' + esc(dayOf(b.date)) : '') + (own ? ', ' + esc(money(b.netCents)) + ' before tax' : '') + (b.typed ? ', lines typed in' : b.lines.length ? '' : ', no lines') + '</span>'
      + (own ? btn('type', b.typed ? 'Change its lines' : 'Type its lines', '', ' data-sb-bill="' + esc(b.id) + '"') : '') + '</div>';
    if (S.open === 'type:' + b.id && S.form) {
      h += '<div class="pr-edit"><div class="pr-h">What does the bill say?</div><div class="pr-muted">Copy the count and the amount for each line. Leave out what is not on this bill. This changes no expense.</div>'
        + S.form.lines.map((l, i) => '<div class="sb-line">' + (l.to ? '<div class="sb-name"><b>' + esc(l.name) + '</b></div>' : field('Not on the order', 'line.' + i + '.name', l.name, 'type="text" maxlength="120"')) + field(esc(l.unit || 'How many'), 'line.' + i + '.qty', l.qty, 'type="number" min="0" step="any" inputmode="decimal"') + field('Amount', 'line.' + i + '.amount', l.amount, MONEY_IN) + '</div>').join('')
        + '<div class="pr-row">' + btn('type-more', '+ Something not on the order') + '</div>' + field('Delivery or other fees', 'fee', S.form.fee, MONEY_IN)
        + btn('save-type', 'Save', 'btn-orange pr-save', ' data-sb-bill="' + esc(b.id) + '"') + btn('close', 'Cancel') + '</div>';
    }
    return h;
  }
  function groupHtml(g, i) {
    const own = isOwnerSide(), c = check({ store: g.store, orders: g.orders, bills: g.bills, priced: S.priced, est: S.est, money: own }), lines = orderLines(g.orders, own ? S.priced : null, null);
    let h = '<div class="sb-group"><div class="sb-head"><b>' + esc(g.store) + '</b><span class="sb-state ' + (c.flags.length ? 'sb-look' : c.mode === 'none' ? '' : 'sb-fine') + '">' + (c.mode === 'none' ? 'No bill yet' : c.flags.length ? c.flags.length + (c.flags.length === 1 ? ' thing to look at' : ' things to look at') : c.mode === 'totals' && !(own && c.orderCents !== null) ? 'Not compared' : 'Nothing over the order') + '</span></div>';
    if (c.flags.length) h += '<ul class="sb-flags">' + c.flags.map((f) => '<li>' + esc(f.text) + '</li>').join('') + '</ul>';
    h += c.notes.map((n) => '<div class="pr-muted">' + esc(n) + '</div>').join('');
    if (own && c.mode !== 'none') h += '<div class="pr-muted">Materials ' + esc(money(c.goodsCents)) + (c.orderCents !== null ? ' of ' + esc(money(c.orderCents)) + ' ordered' : '') + '. Apart from that: sales tax ' + esc(money(c.taxCents)) + ', delivery and fees ' + esc(money(c.feeCents)) + '.</div>';
    if (own && c.mode === 'lines' && c.extra.length) {
      h += '<div class="sb-pairs">' + c.extra.filter((x) => !typedOf(x.bill).lines).map((x) => '<label class="pr-field pr-field-wide">"' + esc(x.desc) + '" on the bill is<select data-sb-pair="' + esc(x.bill) + '" data-sb-n="' + x.n + '"><option value="none">not on the order</option>' + lines.map((l) => '<option value="' + esc(l.key) + '">' + esc(l.name) + '</option>').join('') + '</select></label>').join('') + '</div>';
    }
    h += g.bills.map((b) => billHtml(b, g)).join('');
    if (own) {
      if (S.open === 'prices:' + i && S.form) h += '<div class="pr-edit"><div class="pr-h">Order prices</div><div class="pr-muted">What the supplier quoted for each whole line, before tax. Only the owner and admins can open these.</div>'
        + S.form.lines.map((l, n) => '<div class="sb-line"><div class="sb-name"><b>' + esc(l.name) + '</b><div class="pr-muted">' + esc(amount(l.qty, l.unit)) + '</div></div>' + field('Price for the line', 'price.' + n + '.amount', l.amount, MONEY_IN) + '</div>').join('')
        + btn('save-prices', 'Save prices', 'btn-orange pr-save') + btn('close', 'Cancel') + '</div>';
      else h += '<div class="pr-row">' + btn('prices', lines.some((l) => l.basis === 'quote') ? 'Order prices ✓' : 'Order prices', '', ' data-sb-group="' + i + '"') + '</div>';
    }
    return h + '</div>';
  }
  const billsOf = () => (S.bills || []).map((e) => billOf(e, S.typed[e.id], S.reads[e.id]));

  function render() {
    const host = $('profitPanel') || $('productionPanel'), c = cp();
    let el = $('supplierBills');
    if (!host || !host.parentNode || !c.lead) return;
    if (S.lead !== c.leadId) { Object.assign(S, { lead: c.leadId, bills: null, typed: {}, reads: {}, priced: [], est: [], open: '', form: null, said: '', failed: false }); load(); }
    const all = groups(c.orders, billsOf());
    if (!on() || !canRead() || !all.groups.length) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel'; el.id = 'supplierBills';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    const at = doc.activeElement, name = at && el.contains(at) ? at.getAttribute('data-sb') : '';
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Supplier bills</div></div>'
      + '<div class="pr-muted">Each supplier\'s bills on this job beside what was ordered. This only points things out: it changes no expense and pays nothing.</div>'
      + (S.bills === null ? '<div class="pr-muted">Loading the bills…</div>' : S.failed ? '<div class="pr-warn">The bills did not load. Refresh the page to try again.</div>' : all.groups.map(groupHtml).join('')
        + (all.other.length ? '<div class="pr-muted">Not checked: ' + all.other.length + (all.other.length === 1 ? ' materials bill' : ' materials bills') + ' from a supplier with no order on this job (' + esc(Array.from(new Set(all.other.map((b) => b.supplier || 'no name'))).join(', ')) + ').</div>' : ''))
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
    if (name) { const back = el.querySelector('[data-sb="' + name + '"]'); if (back) back.focus(); }
  }

  const stamp = () => ({ updatedAt: now(), updatedBy: uid() });
  const saveCheck = async (id, data) => {
    const d = Object.assign({ lines: [], feeCents: 0, pairs: {} }, typedOf(id), data, stamp());
    await root.setDoc(root.doc(root.db, 'companies', tenant(), 'billChecks', id), { lines: d.lines, feeCents: d.feeCents, pairs: d.pairs, updatedAt: d.updatedAt, updatedBy: d.updatedBy });
    S.typed[id] = d;
  };
  const ACTS = {
    close: () => { S.open = ''; S.form = null; },
    prices(t) {
      const g = groups(cp().orders, []).groups[t.dataset.sbGroup];
      S.open = 'prices:' + t.dataset.sbGroup;
      S.form = { lines: orderLines(g.orders, S.priced, null).map((l) => ({ name: l.name, unit: l.unit, qty: l.qty, amount: l.cents === null ? '' : (l.cents / 100).toFixed(2) })) };
    },
    async 'save-prices'() {
      const mine = [];
      for (const l of S.form.lines) {
        if (!str(l.amount)) continue;
        const c = cents(l.amount);
        if (!(c > 0) || c > 100000000) return 'Check the price for "' + l.name + '".';
        mine.push({ name: l.name.slice(0, 120), unit: l.unit.slice(0, 30), qty: l.qty, cents: c });
      }
      const keys = S.form.lines.map(lineKey), lines = S.priced.filter((p) => keys.indexOf(lineKey(p)) === -1).concat(mine).slice(0, 200);
      await root.setDoc(root.doc(root.db, 'companies', tenant(), 'orderPrices', priceId()), Object.assign({ leadId: cp().leadId, lines }, stamp()));
      S.priced = lines; ACTS.close(); toast('Order prices saved ✓', 'success');
    },
    type(t) {
      const id = t.dataset.sbBill, b = billsOf().find((x) => x.id === id), had = typedOf(id), g = groups(cp().orders, billsOf()).groups.find((x) => x.bills.some((y) => y.id === id));
      if (!b || !g) return;
      const prev = (k) => ((had.lines || []).find((l) => l.to === k) || {}), row = (l) => ({ amount: Number.isInteger(l.cents) ? (l.cents / 100).toFixed(2) : '', qty: l.qty || '' });
      S.open = 'type:' + id;
      S.form = { fee: had.feeCents ? (had.feeCents / 100).toFixed(2) : '', lines: orderLines(g.orders, null, null).map((l) => Object.assign({ name: l.name, unit: l.unit, to: l.key }, row(prev(l.key)))).concat((had.lines || []).filter((l) => l.to === 'none').map((l) => Object.assign({ name: l.name, unit: l.unit, to: '' }, row(l)))) };
    },
    'type-more': () => { S.form.lines.push({ name: '', unit: '', to: '', qty: '', amount: '' }); },
    async 'save-type'(t) {
      const r = cleanTyped(S.form);
      if (!r.ok) return r.message;
      await saveCheck(t.dataset.sbBill, { lines: r.lines, feeCents: r.feeCents });
      ACTS.close(); toast('Saved. The expense is not changed.', 'success');
    },
  };
  /** One press at a time. A press that fails says so and leaves what was typed. */
  async function run(work) {
    if (S.busy || !isOwnerSide()) return;
    const lead = cp().leadId;
    S.busy = true; S.said = '';
    let said = '';
    try { said = (await work()) || ''; } catch (e) { said = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; }
    S.busy = false;
    if (S.lead === lead) S.said = said;
    render();
  }
  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-sb-act]'), act = t && ACTS[t.dataset.sbAct];
    if (act) run(() => act(t));
  });
  doc.addEventListener('input', (ev) => {
    const t = ev.target, k = t && t.dataset && t.dataset.sb, p = k && k.split('.');
    if (!k || !S.form || !t.closest('#supplierBills')) return;
    if (p.length === 3) S.form.lines[p[1]][p[2]] = t.value; else S.form[k] = t.value;
  });
  doc.addEventListener('change', (ev) => {
    const t = ev.target, id = t && t.dataset && t.dataset.sbPair;
    if (id) run(() => saveCheck(id, { pairs: Object.assign({}, typedOf(id).pairs, { [t.dataset.sbN]: t.value }) }));
  });

  // production.js draws its strip when a job's orders change: check again after it.
  const L = root.NBDProductionLogic, strip = L.stripSteps;
  let queued = false;
  L.stripSteps = function () {
    if (!queued && on()) { queued = true; root.setTimeout(() => { queued = false; if (!S.busy) render(); }, 0); }
    return strip.apply(this, arguments);
  };
  root.addEventListener('nbd:data-refreshed', () => { if ($('supplierBills')) load(); });

  root.NBDSupplierBills = Object.assign({ render, reload: load, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/supplier-bills.css?v=1');
  render();
})(typeof window !== 'undefined' ? window : null);

'use strict';
/**
 * bank-feed-logic.js: what a bank line means (J-089, 2026-12-28). Pure, no I/O.
 *
 *   payeeOf(text)                    "POS DEBIT SAMPLE STORE 0042 OH" -> { vendor, paidFrom|'' }
 *   guesses(expenses)                payee -> the category its last costs used
 *   review(docs, ctx)                stored bank lines -> { rows, moneyIn, skipped, takenBack } for the review screen
 *
 * Rows come out in the shape expense-import-logic.js reads, so the bank feed and the cost file share one set of
 * duplicate rules and one save. Money in is never a cost: it is a refund only when the payee is one the
 * company already pays, or when the owner says so, and a refund found here is always asked about.
 */
const L = require('./expense-import-logic');

const REF = 'bank:';
const TRANSFER = /\b(transfer (to|from)|online transfer|payment to .*\bcard\b|(crd|card|credit card) (autopay|epay|pmt|payment)|(autopay|epay|payment) .*\b(crd|card)\b|savings|sweep)\b/i;

function payeeOf(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  let m;
  if ((m = /^check\s*(?:paid\s*)?#?\s*(\d{1,6})?\b/i.exec(s)) && !/^check card/i.test(s)) return { vendor: 'Check' + (m[1] ? ' ' + m[1] : '') + ' (payee unknown)', paidFrom: 'check' };
  if (/\batm\b.*\bwithdr|\bcash withdr|\bwithdrawal\b.*\batm\b/i.test(s)) return { vendor: 'Cash withdrawal (payee unknown)', paidFrom: 'atm' };
  if ((m = /^zelle (?:payment )?(?:to|from) (.+)$/i.exec(s))) return { vendor: m[1].replace(/\s+(?=\S*\d)\S+/g, '').replace(/•+/g, '').trim(), paidFrom: 'other' };
  if ((m = /orig co name:\s*(.+?)\s*(?=orig id:|desc date:|co entry|$)/i.exec(s))) return { vendor: m[1].trim(), paidFrom: 'other' };
  const v = s.replace(/^(recurring )?(pos (debit|purchase)|(debit )?card purchase|check card purchase|purchase)( with pin)?( authorized on)?\s+/i, '').replace(/^\d\d\/\d\d\s+/, '')
    .replace(/^(sq|tst|sp|py|pp|paypal)\s*\*\s*/i, '');
  // A store number and what follows it (city, state, card digits) differ from visit to visit; the name doesn't.
  const cut = v.replace(/\s+(#\s*\d+|\d{3,}|•••).*$/, '').replace(/ ending in$/i, '').trim();
  return { vendor: (/[a-z]{2}/i.test(cut) ? cut : v).slice(0, L.LIMIT.vendor), paidFrom: '' };
}

/** The category a payee's newest costs agree on. Two different answers in the last three = no guess. */
function guesses(expenses) {
  const by = {};
  expenses.filter((e) => e.deleted !== true && e.entryType !== 'credit' && L.CATEGORY_TYPE[e.category] && e.category !== 'mileage')
    .forEach((e) => { const k = L.vendorKey(e.supplier); if (k) (by[k] = by[k] || []).push(e); });
  const out = {};
  Object.keys(by).forEach((k) => {
    const last = by[k].sort((a, b) => b.ms - a.ms).slice(0, 3);
    // A materials bill filed as overhead is a one-off, not a rule.
    if (last.every((e) => e.category === last[0].category && L.CATEGORY_TYPE[e.category] === e.costType)) out[k] = last[0].category;
  });
  return out;
}

/**
 * docs: [{ id, accountId, ref, date, cents, text, status, refund }]
 * ctx: { expenses: [{ supplier, category, costType, entryType, deleted, externalRef, ms }], paidFrom: { accountId: key } }
 */
function review(docs, ctx) {
  const guess = guesses(ctx.expenses), paid = {}, known = {};
  ctx.expenses.forEach((e) => {
    if (e.deleted === true) return; // an undone import: the bank line is waiting again
    if (e.externalRef) paid[L.refKey(e.externalRef)] = true;
    const k = L.vendorKey(e.supplier); if (k) known[k] = true;
  });
  // The bank can take a posted line back. It stops waiting; if it was saved as a cost, the owner has to hear about it.
  const takenBack = docs.filter((d) => d.void === true && paid[L.refKey(d.ref)]).map((d) => ({ ref: d.ref, date: d.date, cents: d.cents, vendor: payeeOf(d.text).vendor || d.text }));
  const items = docs.filter((d) => ctx.paidFrom[d.accountId] && d.void !== true && !paid[L.refKey(d.ref)]).map((d) => Object.assign({ p: payeeOf(d.text) }, d))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1));
  items.forEach((d) => { if (d.cents < 0 && d.status !== 'skipped') known[L.vendorKey(d.p.vendor)] = true; });
  const brief = (d) => ({ ref: d.ref, date: d.date, cents: d.cents, vendor: d.p.vendor || d.text });
  const rows = [], moneyIn = [], skipped = [];
  items.forEach((d) => {
    if (d.status === 'skipped') return void skipped.push(brief(d));
    const out = d.cents < 0, k = L.vendorKey(d.p.vendor), transfer = TRANSFER.test(d.text), unknown = /payee unknown/.test(d.p.vendor);
    if (!out && !d.refund && (transfer || unknown || !known[k])) return void moneyIn.push(brief(d));
    rows.push({ line: rows.length + 1, job: '', vendor: d.p.vendor, date: d.date, cents: Math.abs(d.cents), taxCents: 0, category: guess[k] || '', categoryText: '', costType: '',
      paidFrom: d.p.paidFrom || ctx.paidFrom[d.accountId], entryType: out ? 'cost' : 'credit', receiptUrl: '', note: ('Bank: ' + d.text).slice(0, L.LIMIT.note),
      creditRef: '', reason: '', relatedExpenseId: '', relatedRef: '', ref: d.ref, hint: '', flipped: false, errors: [],
      flagged: transfer ? 'This looks like a transfer or a card payment. The purchases on that card are the costs, not the payment' : !out && !d.refund ? 'Money in from someone you also pay. Is it a refund?' : '' });
  });
  return { rows, moneyIn: moneyIn.reverse(), skipped: skipped.reverse(), takenBack };
}

module.exports = { REF, payeeOf, guesses, review };

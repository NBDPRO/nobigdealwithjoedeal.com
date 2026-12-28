'use strict';
/**
 * bank-provider-stripe.js: the ONE file that knows Stripe Financial Connections (J-089, 2026-12-28). bank-feed.js
 * calls only the names exported here, so another provider is a new file with the same names:
 *
 *   ID, LABEL, MAX_BACK_DAYS
 *   holder(id, about, io, lost)      -> the id the bank links hang on (kept in the feed record; not a secret); lost = one deleted there
 *   start(holderId, io)              -> { clientSecret, live }   opens one sign-in, in the browser, once
 *   accounts(holderId, io)           -> [{ id, name, bank, kind, asleep }]
 *   transactions(id, { since, after }, io) -> { state, list: [{ id, ts, cents, text, void }], cursor, unread, foreign }
 *                                       state: 'ready' | 'reading' | 'failed' | 'asleep'; list is empty unless ready
 *   unwatch(id, io)                  stops the daily read of an account the owner took out
 *   revoke(holderId, ids, io)        -> { revoked, steps[] }
 *
 * READ ONLY BY WHAT IT ASKS FOR: the one permission requested is `transactions`. Without `payment_method` Stripe
 * hands over no account or routing number and can't move money on the link; without `balances` and `ownership` it hands
 * over neither. No session made here is a payment, a setup or a checkout, and nothing here touches one.
 *
 * io.stripe is the SDK client. It holds the only secret (STRIPE_SECRET_KEY, Secret Manager). A linked
 * account's id is useless without it, so there is no bank token to keep.
 * Docs: https://docs.stripe.com/financial-connections/other-data-powered-products and .../transactions
 */
const PERMISSIONS = ['transactions'];
const MAX_PAGES = 60; // 100 a page

/** An error whose message is safe to show the owner. */
class ProviderError extends Error { constructor(code, message) { super(message); this.code = code; } }

/** Any run of 5 or more digits could be an account, routing or card number, so none is kept. */
const noNumbers = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\d(?:[ -]?\d){4,}/g, '•••').replace(/\s+/g, ' ').trim();

/** Stripe's own message can name ids and request details, so the owner gets ours. */
async function ask(work, refused) {
  try { return await work(); } catch (e) {
    if (e instanceof ProviderError) throw e;
    const t = String((e && e.type) || '');
    if (/Authentication|Permission/.test(t)) throw new ProviderError('failed-precondition', "Stripe didn't let NBD Pro in. The key on the server may not include Financial Connections.");
    if (/InvalidRequest/.test(t)) throw Object.assign(new ProviderError('failed-precondition', refused || "Stripe refused that. Nothing changed."), { missing: e.code === 'resource_missing' });
    throw new ProviderError('unavailable', 'Stripe did not answer. Try again in a few minutes.');
  }
}
const FC = (io) => io.stripe.financialConnections;

/** A Stripe customer that is not a customer: it stands for the company itself, and only the bank links hang on it. */
async function holder(id, about, io, lost) {
  if (id) return id;
  const c = await ask(() => io.stripe.customers.create({ name: 'NBD Pro bank feed (not a customer)', description: 'Holds the read-only bank link for the business. Do not charge.', metadata: { nbd_use: 'bank_feed', companyId: about } },
    { idempotencyKey: 'bank-feed-holder-' + about + (lost ? '-after-' + lost : '') }));
  return c.id;
}
async function start(holderId, io) {
  const s = await ask(() => FC(io).sessions.create({ account_holder: { type: 'customer', customer: holderId }, permissions: PERMISSIONS }),
    'Stripe would not open the bank sign-in. Check in Stripe that the Financial Connections registration is approved.');
  return { clientSecret: s.client_secret, live: s.livemode === true };
}

async function all(list, params) {
  const out = [];
  for (let n = 0; n < MAX_PAGES; n++) {
    const p = await ask(() => list(Object.assign({ limit: 100 }, params, out.length ? { starting_after: out[out.length - 1].id } : {})));
    out.push(...p.data);
    if (!p.has_more || !p.data.length) return { data: out, whole: true };
  }
  return { data: out, whole: false };
}
const linked = async (holderId, io) => (await all((p) => FC(io).accounts.list(p), { account_holder: { customer: holderId } })).data.filter((a) => a.status !== 'disconnected');

async function accounts(holderId, io) {
  const mine = await linked(holderId, io), name = (a) => noNumbers(a.display_name).slice(0, 60) || 'Account';
  const key = (a) => name(a) + '|' + a.institution_name;
  // The last four digits are shown only to tell two accounts with the same name apart.
  return mine.slice(0, 50).map((a) => ({ id: a.id, name: name(a) + (/^\d{4}$/.test(a.last4 || '') && mine.filter((b) => key(b) === key(a)).length > 1 ? ' ending ' + a.last4 : ''), bank: noNumbers(a.institution_name).slice(0, 80),
    kind: a.category === 'credit' ? 'business_credit_card' : 'business_debit_card', asleep: a.status !== 'active' }));
}

/** since = unix seconds. after = the cursor of the last read: Stripe then sends only lines that are new or changed. */
async function transactions(id, { since, after }, io) {
  const none = (state) => ({ state, list: [], cursor: after || '', unread: 0, foreign: 0 });
  let a = await ask(() => FC(io).accounts.retrieve(id));
  if (a.status !== 'active') return none('asleep');
  // The first read of a picked account, and only then, starts Stripe's daily one. It takes Stripe a moment.
  if (!(a.subscriptions || []).includes('transactions')) a = await ask(() => FC(io).accounts.subscribe(id, { features: ['transactions'] }));
  const r = a.transaction_refresh;
  if (!r || r.status === 'pending') return none('reading');
  if (r.status !== 'succeeded') return none('failed');
  const got = await all((p) => FC(io).transactions.list(p), Object.assign({ account: id, transacted_at: { gte: since } }, after ? { transaction_refresh: { after } } : {}));
  const out = Object.assign(none('ready'), { cursor: got.whole ? r.id : after || '' });
  got.data.forEach((t) => {
    if (t.status === 'pending') return; // it can still change or vanish; it comes back once posted
    if (String(t.currency).toLowerCase() !== 'usd') { out.foreign++; return; }
    if (!t.id || !Number.isSafeInteger(t.amount) || !Number.isInteger(t.transacted_at) || !['posted', 'void'].includes(t.status)) { out.unread++; return; }
    if (t.amount) out.list.push({ id: t.id, ts: t.transacted_at, cents: t.amount, text: noNumbers(t.description).slice(0, 300), void: t.status === 'void' });
  });
  return out;
}
const unwatch = (id, io) => ask(() => FC(io).accounts.unsubscribe(id, { features: ['transactions'] }));

/** Every account under the holder is let go, the ones never picked and the ones asleep too. */
async function revoke(holderId, ids, io) {
  const found = !holderId ? [] : io.stripe ? await linked(holderId, io).then((l) => l.map((a) => a.id), () => null) : null;
  const each = await Promise.all([...new Set((found || []).concat(io.stripe ? ids : []))].map((id) => ask(() => FC(io).accounts.disconnect(id)).then((a) => a.status === 'disconnected', (e) => e.missing === true)));
  const revoked = found !== null && each.every(Boolean);
  return { revoked, steps: (revoked ? [] : ['Stripe did not confirm that it let the bank go. In your Stripe dashboard, open Financial Connections and disconnect the account there.'])
    .concat(["On your bank's site, open the list of linked apps and remove Stripe too.", 'Stripe keeps what it has already read. To have that erased, ask Stripe support.']) };
}

module.exports = { ID: 'stripe', LABEL: 'Stripe', MAX_BACK_DAYS: 180, holder, start, accounts, transactions, unwatch, revoke, ProviderError, noNumbers };

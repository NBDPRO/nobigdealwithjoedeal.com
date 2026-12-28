/**
 * tests/lib/fake-stripe.js: a stand-in for the Stripe SDK's Financial Connections calls, for bank-feed-2026-12-28 and
 * its screen test. Every bank, account, payee and amount is made up. It answers in the shapes of Stripe's API reference,
 * and anything the feed has no business calling (a payment, a setup, a balance refresh) is not here, so it would throw.
 */
'use strict';
const at = (ymd) => Date.parse(ymd + 'T12:00:00Z') / 1000;
const err = (type, code) => Object.assign(new Error('raw words from Stripe with req_MADEUP and acct_MADEUP'), { type, code });
const CLIENT_SECRET = 'fcsess_client_secret_MADEUP';
const PK = 'pk_live_MADEUPmadeup0001';

/** accounts: [{ id, display_name, category, last4, transactions: [{ id, day, cents, description, status, currency }] }] = what the bank shares. */
function fakeStripe(o) {
  const F = Object.assign({ live: true, calls: [], page: 100, accounts: [], linked: [], customers: 0, refresh: 1, state: 'succeeded' }, o);
  const log = (name, params) => { F.calls.push({ name, params: JSON.parse(JSON.stringify(params === undefined ? null : params)) }); if (F.down) throw err('StripeConnectionError'); };
  const find = (id) => { const a = F.linked.find((x) => x.id === id); if (!a) throw err('StripeInvalidRequestError', 'resource_missing'); return a; };
  const shape = (a) => ({ id: a.id, object: 'financial_connections.account', account_holder: { type: 'customer', customer: a.holder }, balance: null, category: a.category || 'cash', display_name: a.display_name, institution_name: 'Sample Bank', last4: a.last4 || '6789',
    livemode: F.live, permissions: a.permissions, status: a.status || 'active', subscriptions: a.subscribed ? ['transactions'] : [], transaction_refresh: a.subscribed ? { id: 'fctxnref_' + String(F.refresh).padStart(4, '0'), status: F.state } : null });
  const list = (all, p) => { const from = p.starting_after ? all.findIndex((x) => x.id === p.starting_after) + 1 : 0, n = Math.min(p.limit || 10, F.page); return { object: 'list', data: all.slice(from, from + n), has_more: from + n < all.length }; };
  /** What the owner does in Stripe's window: every account the bank shares is linked to the session's holder. */
  F.signIn = (ids) => F.accounts.filter((a) => !ids || ids.includes(a.id)).forEach((a) => { const had = F.linked.find((x) => x.id === a.id); if (had) return void (had.status = 'active'); a.holder = F.session.account_holder.customer; a.permissions = F.session.permissions; a.status = 'active'; F.linked.push(a); });
  F.stripe = {
    customers: { create: async (p, opt) => { log('customers.create', p); F.idem = opt.idempotencyKey; return { id: 'cus_MADEUP' + (++F.customers) }; } },
    financialConnections: {
      sessions: { create: async (p) => { log('sessions.create', p); if (F.refuse) throw F.refuse; if (F.gone === p.account_holder.customer) throw err('StripeInvalidRequestError', 'resource_missing'); F.session = p; return { id: 'fcsess_MADEUP', client_secret: CLIENT_SECRET, livemode: F.live }; } },
      accounts: {
        list: async (p) => { log('accounts.list', p); return list(F.linked.filter((a) => a.holder === p.account_holder.customer).map(shape), p); },
        retrieve: async (id) => { log('accounts.retrieve', id); return shape(find(id)); },
        subscribe: async (id, p) => { log('accounts.subscribe', [id, p]); const a = find(id); a.subscribed = true; if (F.slow) F.state = 'pending'; return shape(a); },
        unsubscribe: async (id, p) => { log('accounts.unsubscribe', [id, p]); const a = find(id); a.subscribed = false; return shape(a); },
        disconnect: async (id) => { log('accounts.disconnect', id); if (F.stuck) throw err('StripeAPIError'); const a = find(id); a.status = 'disconnected'; a.subscribed = false; return shape(a); },
      },
      transactions: { list: async (p) => {
        log('transactions.list', p);
        const after = p.transaction_refresh && p.transaction_refresh.after;
        return list(find(p.account).transactions.map((t) => ({ id: t.id, object: 'financial_connections.transaction', account: p.account, amount: t.cents, currency: t.currency || 'usd', description: t.description, livemode: F.live, status: t.status || 'posted', transacted_at: t.ts || at(t.day), transaction_refresh: 'fctxnref_' + String(t.refresh || 1).padStart(4, '0') }))
          .filter((t) => t.transacted_at >= p.transacted_at.gte && (!after || t.transaction_refresh > after)), p);
      } },
    },
  };
  F.count = (name) => F.calls.filter((c) => c.name === name).length;
  return F;
}
module.exports = { fakeStripe, err, at, CLIENT_SECRET, PK };

/**
 * tests/lib/fake-simplefin.js: a stand-in for the SimpleFIN server, for bank-feed-2026-12-28 and its screen test.
 * Every bank, account, payee and amount is made up. It answers a fetch() call the way the published protocol says.
 */
'use strict';
const BASE = 'https://beta-bridge.simplefin.org/simplefin';
const USER = 'made-up-user', PASS = 'made-up-pass';
const token = (url) => Buffer.from(url || BASE + '/claim/MADE-UP-TOKEN').toString('base64');
const at = (ymd) => Date.parse(ymd + 'T12:00:00Z') / 1000;
const res = (status, text) => ({ status, ok: status >= 200 && status < 300, text: async () => text });

function fakeSimplefin(o) {
  const F = Object.assign({ claimed: false, calls: [], errlist: [], status: 200, accounts: [] }, o);
  F.fetch = async (url, init) => {
    F.calls.push({ url: String(url), init });
    if (F.down) throw new Error('connect failed for ' + url);
    const u = new URL(url);
    if (init.method === 'POST') {
      if (F.claimed) return res(403, 'Forbidden');
      F.claimed = true;
      return res(200, F.access || 'https://' + USER + ':' + PASS + '@beta-bridge.simplefin.org/simplefin\n');
    }
    if (F.status !== 200) return res(F.status, 'no');
    if (init.headers.Authorization !== 'Basic ' + Buffer.from(USER + ':' + PASS).toString('base64')) return res(403, 'Forbidden');
    const q = u.searchParams, ids = q.getAll('account'), from = +q.get('start-date'), to = +q.get('end-date');
    const accounts = F.accounts.filter((a) => !ids.length || ids.includes(a.id)).map((a) => Object.assign({}, a, { balance: '98765.43', 'balance-date': at('2026-12-01'), currency: a.currency || 'USD',
      transactions: q.get('balances-only') ? undefined : a.transactions.filter((t) => t.posted >= from && t.posted < to) }));
    return res(200, F.raw || JSON.stringify({ errlist: F.errlist, connections: [{ conn_id: 'c1', name: 'Sample Bank', org_id: 'o', sfin_url: BASE }], accounts }));
  };
  return F;
}
module.exports = { fakeSimplefin, token, at, BASE, USER, PASS };

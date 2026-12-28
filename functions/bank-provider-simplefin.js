'use strict';
/**
 * bank-provider-simplefin.js: the ONE file that knows SimpleFIN (J-089, 2026-12-28). bank-feed.js calls
 * only the names exported here, so another provider (Stripe Financial Connections, Plaid) is a new file
 * with the same names:
 *
 *   ID, LABEL
 *   claim(setupToken, io)                     one-time setup token -> the access secret (a string)
 *   accounts(secret, io)                      -> { accounts: [{ id, name, bank }], notices, complete }
 *   transactions(secret, { ids, from, to }, io) -> { transactions: [{ id, accountId, ts, cents, text }], notices, complete }
 *   revoke(secret, io)                        -> { revoked, steps[] }  steps = what the owner still does by hand
 *   MAX_DAYS                                  the longest span one transactions() call may ask for
 *
 * Read only by design: SimpleFIN has no call that moves money, and this file makes GET calls only (plus the
 * one POST that trades the setup token). Balances and account numbers are never returned, kept or logged.
 *
 * The secret is an address with a user name and password in it. It goes only to SimpleFIN's own hosts, over
 * https, in a header; a redirect is refused, so it can't be carried anywhere else.
 * Spec: https://www.simplefin.org/protocol.html  Limits: https://beta-bridge.simplefin.org/info/developers
 */
const { parseMoney } = require('./expense-import-logic');

const HOSTS = new Set(['bridge.simplefin.org', 'beta-bridge.simplefin.org']);
const TIMEOUT_MS = 25000, MAX_BODY = 8 * 1024 * 1024;

/** An error whose message is safe to show the owner. */
class ProviderError extends Error { constructor(code, message) { super(message); this.code = code; } }

function ownUrl(v) {
  let u;
  try { u = new URL(String(v || '').trim()); } catch (_) { return null; }
  return u.protocol === 'https:' && HOSTS.has(u.hostname) && !u.port && !u.search && !u.hash ? u : null;
}
async function send(url, init, io) {
  let res;
  try { res = await (io && io.fetch ? io.fetch : fetch)(url, Object.assign({ redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }, init)); }
  catch (_) { throw new ProviderError('unavailable', 'SimpleFIN did not answer. Try again in a few minutes.'); } // the cause can carry the address: drop it
  return res;
}
async function body(res) {
  const t = await res.text();
  if (t.length > MAX_BODY) throw new ProviderError('unavailable', 'SimpleFIN sent more than NBD Pro can read at once.');
  return t;
}
/** Any run of 5 or more digits could be an account, routing or card number, so none is kept. */
const noNumbers = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\d(?:[ -]?\d){4,}/g, '•••').replace(/\s+/g, ' ').trim();

async function claim(setupToken, io) {
  const token = String(setupToken || '').replace(/\s+/g, '');
  const u = /^[A-Za-z0-9+/_=-]{20,2000}$/.test(token) ? ownUrl(Buffer.from(token, 'base64').toString('utf8')) : null;
  if (!u) throw new ProviderError('invalid-argument', "That isn't a SimpleFIN setup token. Copy the whole token and paste it again.");
  const res = await send(u.href, { method: 'POST', headers: { 'Content-Length': '0' } }, io);
  if (res.status === 403) throw new ProviderError('failed-precondition', "That setup token was already used. If it wasn't you, turn it off on SimpleFIN's site. Then make a new one.");
  if (!res.ok) throw new ProviderError('unavailable', 'SimpleFIN did not accept the setup token just now. Try again in a few minutes.');
  const access = (await body(res)).trim(), a = access.length <= 2000 && ownUrl(access);
  if (!a || !a.username || !a.password) throw new ProviderError('unavailable', "SimpleFIN's answer could not be read. Turn that token off on its site and make a new one.");
  return a.href;
}

async function read(secret, params, io) {
  const u = ownUrl(secret);
  if (!u) throw new ProviderError('failed-precondition', 'The saved bank connection is not usable. Disconnect, then connect again.');
  const auth = Buffer.from(decodeURIComponent(u.username) + ':' + decodeURIComponent(u.password)).toString('base64');
  const url = 'https://' + u.hostname + u.pathname.replace(/\/+$/, '') + '/accounts?' + params;
  const res = await send(url, { method: 'GET', headers: { Authorization: 'Basic ' + auth, Accept: 'application/json' } }, io);
  if (res.status === 402) throw new ProviderError('failed-precondition', 'SimpleFIN says the subscription needs a payment. Renew it on its site.');
  if (res.status === 403 || res.status === 401) throw new ProviderError('failed-precondition', 'SimpleFIN no longer lets NBD Pro in. Disconnect here, then connect again with a new setup token.');
  if (!res.ok) throw new ProviderError('unavailable', 'SimpleFIN is not answering right now. Try again later.');
  let d;
  try { d = JSON.parse(await body(res)); } catch (e) { if (e instanceof ProviderError) throw e; d = null; }
  if (!d || typeof d !== 'object' || !Array.isArray(d.accounts)) throw new ProviderError('unavailable', "SimpleFIN's answer could not be read. Try again later.");
  // Version 2 sends errlist [{ code, msg }], version 1 sends errors ["..."]. SimpleFIN asks apps to show them.
  const errs = (Array.isArray(d.errlist) ? d.errlist : Array.isArray(d.errors) ? d.errors : []).map((e) => (typeof e === 'string' ? { code: '', msg: e } : e || {}));
  return { d, notices: [...new Set(errs.map((e) => noNumbers(e.msg).slice(0, 200)).filter(Boolean))].slice(0, 5), complete: !errs.length };
}
const bankOf = (a, d) => { const c = (Array.isArray(d.connections) ? d.connections : []).find((x) => x && x.conn_id === a.conn_id); return (c && c.name) || (a.org && (a.org.name || a.org.domain)) || ''; };
const usable = (a) => a && a.id != null && String(a.id).length <= 200;

async function accounts(secret, io) {
  const { d, notices, complete } = await read(secret, 'version=2&balances-only=1', io);
  return { accounts: d.accounts.filter(usable).slice(0, 50).map((a) => ({ id: String(a.id), name: noNumbers(a.name).slice(0, 80) || 'Account', bank: noNumbers(bankOf(a, d)).slice(0, 80) })), notices, complete };
}

/** from / to are unix seconds; `to` is not included. Posted transactions only: pending ones change. */
async function transactions(secret, { ids, from, to }, io) {
  const q = new URLSearchParams({ version: '2', 'start-date': String(from), 'end-date': String(to) });
  ids.forEach((id) => q.append('account', id));
  const r = await read(secret, q.toString(), io), out = [];
  let unread = 0;
  r.d.accounts.filter((a) => usable(a) && ids.includes(String(a.id))).forEach((a) => {
    if (a.currency && String(a.currency).toUpperCase() !== 'USD') { r.notices.push('An account that is not in US dollars was left out.'); return; }
    (Array.isArray(a.transactions) ? a.transactions : []).forEach((t) => {
      if (!t || t.pending === true) return;
      const m = parseMoney(t.amount), ts = Number(t.posted);
      if (t.id == null || !m || !Number.isInteger(ts) || ts <= 0) { unread++; return; }
      if (!m.cents) return;
      out.push({ id: String(t.id), accountId: String(a.id), ts, cents: m.negative ? -m.cents : m.cents, text: noNumbers(t.description || t.payee).slice(0, 300) });
    });
  });
  if (unread) r.notices.push(unread + (unread === 1 ? ' transaction' : ' transactions') + ' could not be read. Check the account for anything missing.');
  return { transactions: out, notices: r.notices, complete: r.complete };
}

/** SimpleFIN has no call that switches a token off, so the last step is the owner's, and it is said plainly. */
async function revoke() {
  return { revoked: false, steps: [
    "Sign in to SimpleFIN and turn off the token you made for NBD Pro. SimpleFIN only lets you do this on its own site.",
    "On your bank's site, open the list of linked apps and stop sharing with the connection you made for SimpleFIN.",
  ] };
}

module.exports = { ID: 'simplefin', LABEL: 'SimpleFIN', MAX_DAYS: 89, claim, accounts, transactions, revoke, ProviderError, noNumbers };

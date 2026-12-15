#!/usr/bin/env node
/**
 * tests/estimate-kept-drafts-survive-signout-2026-12-15.test.js — unsaved estimate drafts kept on a phone
 * come back when the SAME person signs in again, and nobody else ever sees them (owner decision 2026-12-15).
 *
 * Today the sign-out button itself never purges anything: the purge of nbd_* keys runs at the NEXT person's
 * sign-in, when the last signed-in account differs. So "A signs out, A signs in" already kept the drafts, and
 * "A, then B, then A" on a shared phone lost them at B's sign-in. This pins the whole route with the code that
 * ships: the real purge and the real account-switch block (tests/lib/auth-purge-lift.js), on a plain store.
 *
 * What is kept is one key, nbd_v2_kept_drafts_v1: a list of { id, uid, keptAt, label, wasSaved, draft }.
 * Entries older than 30 days, or with no owner, are dropped at every purge, so the drafts of someone who never
 * comes back do not sit on a shared phone for ever. Every reader of the list filters by uid (the builder's own
 * suite, tests/estimate-new-is-new-2026-12-10.test.js sections 18 and 18a, pins that).
 * Invented names only.
 *
 * Run: node tests/estimate-kept-drafts-survive-signout-2026-12-15.test.js
 */
'use strict';
const { purge, signIn } = require('./lib/auth-purge-lift');

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); failed++; fails.push(label); }
}

const KEY = 'nbd_v2_kept_drafts_v1';
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const entry = (id, uid, ageDays, extra) => Object.assign({ id, uid, keptAt: now - ageDays * DAY, label: 'Wendy Walkin', wasSaved: false, draft: { customer: { name: 'Wendy Walkin' } } }, extra || {});
const ids = (store) => { try { return JSON.parse(store[KEY]).map((k) => k.id).join(','); } catch (_) { return 'unreadable'; } };

console.log('\n1. the key survives the purge, for the person it belongs to and for everyone else\'s sign-in');
{
  const store = { [KEY]: JSON.stringify([entry('a1', 'u1', 1)]), nbd_last_uid: 'u1', 'nbd-theme': 'dark' };
  purge(store);
  ok('the purge keeps the kept-drafts key', KEY in store && ids(store) === 'a1', Object.keys(store));
}
{
  const store = { [KEY]: JSON.stringify([entry('a1', 'u1', 1)]), nbd_last_uid: 'u1' };
  signIn(store, 'u1');
  ok('A signs out and A signs in again: the draft is there', ids(store) === 'a1', ids(store));
}
{
  const store = { [KEY]: JSON.stringify([entry('a1', 'u1', 1)]), nbd_last_uid: 'u1' };
  signIn(store, 'u2');
  ok('A, then B signs in on the same phone: A\'s draft is still stored (the purge ran, last uid is now B)', store.nbd_last_uid === 'u2' && ids(store) === 'a1', [store.nbd_last_uid, ids(store)]);
  signIn(store, 'u1');
  ok('...and A signing in again after B finds it (A, B, A)', store.nbd_last_uid === 'u1' && ids(store) === 'a1', [store.nbd_last_uid, ids(store)]);
  signIn(store, 'u3');
  signIn(store, 'u2');
  signIn(store, 'u1');
  ok('...through a third and fourth person as well', ids(store) === 'a1', ids(store));
}
{
  const store = { [KEY]: JSON.stringify([entry('a1', 'u1', 1), entry('b1', 'u2', 2)]), nbd_last_uid: 'u1' };
  signIn(store, 'u2');
  ok('two people\'s drafts side by side are both kept (each reader filters by owner)', ids(store) === 'a1,b1', ids(store));
}

console.log('\n2. drafts of someone who never comes back are not kept for ever (30 days), and an entry with no owner is not kept at all');
{
  const store = { [KEY]: JSON.stringify([entry('d1', 'u1', 1), entry('d31', 'u1', 31), entry('d29b', 'u2', 29), entry('noowner', '', 1), entry('nouid', undefined, 1), entry('nodate', 'u1', 1, { keptAt: undefined })]), nbd_last_uid: 'u1' };
  purge(store);
  ok('1 day and 29 days stay (either person); 31 days, no owner and no date go', ids(store) === 'd1,d29b', ids(store));
}
{
  const store = { [KEY]: JSON.stringify([entry('old', 'u1', 40), entry('older', 'u2', 90)]), nbd_last_uid: 'u1' };
  purge(store);
  ok('when every entry is too old the key goes', !(KEY in store), Object.keys(store));
}
{
  const store = { [KEY]: '[]', nbd_last_uid: 'u1' };
  purge(store);
  ok('an empty list is not kept as a key', !(KEY in store), Object.keys(store));
}
{
  const a = { [KEY]: 'not json at all', nbd_last_uid: 'u1' };
  const b = { [KEY]: JSON.stringify({ not: 'a list' }), nbd_last_uid: 'u1' };
  const c = { [KEY]: JSON.stringify([null, 5, 'x']), nbd_last_uid: 'u1' };
  purge(a); purge(b); purge(c);
  ok('unreadable text, a value that is not a list, and a list of junk are removed, not kept', !(KEY in a) && !(KEY in b) && !(KEY in c), [Object.keys(a), Object.keys(b), Object.keys(c)]);
}
{
  const store = { nbd_last_uid: 'u1' };
  let threw = null;
  try { purge(store); } catch (e) { threw = e; }
  ok('no key at all: no key, no error', !threw && !(KEY in store), String(threw));
}
{
  const text = JSON.stringify([entry('a1', 'u1', 1), entry('b1', 'u2', 3)], null, 1);
  const store = { [KEY]: text, nbd_last_uid: 'u1' };
  purge(store);
  ok('nothing to drop: the stored text is left exactly as it was (no rewrite)', store[KEY] === text);
}
{
  const store = { [KEY]: JSON.stringify([entry('a1', 'u1', 1)]), nbd_last_uid: 'u1' };
  purge(store);
  purge(store);
  ok('running the purge twice changes nothing more', ids(store) === 'a1', ids(store));
}

console.log('\n3. everything else the purge cleared before is still cleared');
{
  const store = {
    [KEY]: JSON.stringify([entry('a1', 'u1', 1)]), nbd_last_uid: 'u1', 'nbd-theme': 'dark',
    nbd_leads_cache: '[{"name":"Someone"}]', nbd_v2_draft_v1: '{"customer":{"name":"Wendy Walkin"}}', nbd_company_profile: '{}', 'nav-collapsed': '1',
  };
  purge(store);
  ok('cached customer data and the one autosave slot are still wiped', !('nbd_leads_cache' in store) && !('nbd_v2_draft_v1' in store) && !('nbd_company_profile' in store) && !('nav-collapsed' in store), Object.keys(store));
  ok('looks and the last-signed-in id are still kept', store['nbd-theme'] === 'dark' && store.nbd_last_uid === 'u1');
}

console.log('\n──────────────────────────────────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
